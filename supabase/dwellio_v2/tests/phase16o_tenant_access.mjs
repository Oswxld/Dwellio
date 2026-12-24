import assert from 'node:assert/strict'
import {createServer} from 'vite'
import React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
process.env.VITE_SUPABASE_URL='https://fixture.supabase.example'
process.env.VITE_SUPABASE_ANON_KEY='fixture-key'
let response=[],calls=0
const old=globalThis.fetch
globalThis.fetch=async(input,init)=>{
  const url=new URL(typeof input==='string'?input:input.url??input.toString())
  assert.equal(url.hostname,'fixture.supabase.example')
  assert.equal(init.method,'PATCH')
  assert.equal(url.pathname,'/rest/v1/tenants')
  assert.equal(url.searchParams.get('id'),'eq.resident')
  assert.equal(url.searchParams.get('organization_id'),'eq.org')
  assert.equal(url.searchParams.get('deleted_at'),'is.null')
  assert.equal(url.searchParams.get('select'),'id,full_name,email,phone')
  assert.deepEqual(JSON.parse(init.body),{full_name:'Fixture Person',email:null,phone:'+254712345218'})
  calls++
  return new Response(JSON.stringify(response),{headers:{'Content-Type':'application/json'}})
}
const server=await createServer({server:{middlewareMode:true,hmr:false},appType:'custom'})
try{
  const v=await server.ssrLoadModule('/src/features/tenants/data/tenantContactValidation.ts')
  const repo=await server.ssrLoadModule('/src/features/tenants/data/tenantManagementRepository.ts')
  const c=await server.ssrLoadModule('/src/features/tenants/components/TenantContactSheet.tsx')
  const p=await server.ssrLoadModule('/src/features/tenants/components/TenantAccountPanel.tsx')
  const render=(C,props)=>renderToStaticMarkup(React.createElement(C,props))
  const raw={full_name:' Fixture Person ',email:' ',phone:'0712 345 218'}
  assert.deepEqual(v.validateTenantContact(raw),{})
  assert.deepEqual(v.normalizeTenantContact(raw),{full_name:'Fixture Person',email:null,phone:'+254712345218'})
  assert.equal(Object.keys(v.validateTenantContact({full_name:'A',email:'abc',phone:'123'})).length,3)
  assert.throws(()=>v.normalizeTenantContact({...raw,phone:'0201234567'}))
  await assert.rejects(repo.updateTenantContactDetails('org','resident',{...raw,phone:'123'}));assert.equal(calls,0)
  await assert.rejects(repo.updateTenantContactDetails('org','resident',raw),/permissions/)
  response=[{id:'different',full_name:'Fixture Person',email:null,phone:'+254712345218'}]
  await assert.rejects(repo.updateTenantContactDetails('org','resident',raw),/verified/)
  response=[{id:'resident',full_name:'Fixture Person',email:null,phone:'+254712345218'}]
  assert.deepEqual(await repo.updateTenantContactDetails('org','resident',raw),{full_name:'Fixture Person',email:null,phone:'+254712345218'})
  let html=render(c.ContactFields,{value:raw,errors:{phone:'Invalid phone'},busy:true,onChange(){}})
  assert.match(html,/Identification and lease terms will stay the same/);assert.match(html,/Invalid phone/);assert.match(html,/aria-invalid="true"/);assert.equal((html.match(/ disabled=""/g)||[]).length,3)
  const account={tenant_id:'resident',organization_id:'org',managed_auth_enabled:true,username:'fixture.name',is_active:true,must_change_password:false,login_locked:false}
  for(const [a,state,allowed] of [[account,'active',['reset','revoke_sessions','suspend']],[{...account,must_change_password:true},'pending',['reset','suspend']],[{...account,login_locked:true},'locked',['reset','suspend']],[{...account,is_active:false,login_locked:true},'suspended',['activate']],[{...account,username:null},'unprovisioned',['provision']]]){
    assert.equal(p.portalState(a),state);assert.deepEqual(p.portalActions(state),allowed)
    html=render(p.PortalIdentity,{account:a,code:'fixture-homes'})
    assert.match(html,/Access status/)
    html=render(p.PortalControls,{state,username:'',error:'',busy:false,onAction(){},onUsername(){}})
    if(state==='suspended'){assert.match(html,/Reactivate login/);assert.match(html,/disabled=""\>Reset password/)}
    if(state==='pending'||state==='locked')assert.doesNotMatch(html,/Sign out all sessions/)
    if(state==='unprovisioned')assert.match(html,/No email is required/)
  }
  html=render(p.SensitiveActionConfirmation,{action:'suspend',resident:'Fixture Person',username:'fixture.name',unit:'A12'});assert.match(html,/Tenancy, billing and unit assignment records remain unchanged/)
  html=render(p.SensitiveActionConfirmation,{action:'reset',resident:'Fixture Person',username:'fixture.name',unit:'A12'});assert.match(html,/existing portal sessions are revoked/)
  const receipt={organization_code:'fixture-homes',username:'fixture.name',temporary_password:'TEST-ONLY-SECRET'}
  const props={receipt,revealed:false,copied:false,copyError:false,onReveal(){},onCopy(){}}
  assert.doesNotMatch(render(p.PortalReceipt,props),/TEST-ONLY-SECRET/)
  assert.match(render(p.PortalReceipt,{...props,revealed:true}),/TEST-ONLY-SECRET/)
  assert.match(render(p.PortalReceipt,{...props,copied:true}),/Copied login details/)
  assert.doesNotMatch(render(p.PortalFailure,{denied:true,resident:'Fixture Person',uncertain:false,onRetry(){},onClose(){}}),/>Retry</)
  assert.match(render(p.PortalFailure,{denied:false,resident:'Fixture Person',uncertain:true,onRetry(){},onClose(){}}),/Reload its status before repeating/)
  console.log('Phase 16O: contact validation, scoped mocked saves, portal state/action gates, confirmation, masked receipt and load failures passed.')
}finally{await server.close();globalThis.fetch=old}
