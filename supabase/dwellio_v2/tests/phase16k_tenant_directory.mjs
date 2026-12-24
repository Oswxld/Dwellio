// Read-only mock Supabase and static rendering; no live tenant data is used.
import assert from 'node:assert/strict'
import {createServer} from 'vite'
import React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {MemoryRouter} from 'react-router-dom'

process.env.VITE_SUPABASE_URL='https://fixture.supabase.example'
process.env.VITE_SUPABASE_ANON_KEY='fixture-public-key'
let empty=false,fail=false
const tenant=(id,name)=>({id,full_name:name,phone:'+254712345218',email:id+'@example.invalid',identification_type:'national_id',date_of_birth:null,status:'active',user_id:null,created_at:'2026-01-01'})
const tenants=[tenant('active','Amina'),tenant('former','Samuel'),tenant('upcoming','Daniel'),tenant('notice','Lucy'),tenant('unknown','Faith'),tenant('zero','Brian')]
const lease=(id,status,unit_id)=>({id:'l-'+id,tenant_id:id,unit_id,start_date:'2026-01-01',end_date:'2099-12-31',notice_date:null,move_out_date:null,rent_amount:12000,deposit_amount:0,due_day:5,grace_period_days:0,billing_frequency:'monthly',status})
const leases=[lease('active','active','u12'),lease('former','terminated','u2'),lease('upcoming','not_moved_in_yet','u5'),lease('notice','notice_given','u7'),lease('unknown','pending_acceptance','u9'),lease('zero','active','u1')]
const props=[{id:'p1',name:'SKL Plaza'},{id:'p2',name:'Ridge Court'},{id:'p3',name:'Vacant Property'}]
const units=[['u12','A12','f1'],['u2','R02','f2'],['u5','A05','f1'],['u7','R07','f2'],['u9','A09','f1'],['u1','A01','f1']].map(([id,name,floor_id])=>({id,name,floor_id}))
const invoice=(id,amount,prev=0)=>({id:'i-'+id,lease_id:'l-'+id,tenant_id:id,invoice_number:'inv-'+id,invoice_type:'rent',billing_period_start:'2026-12-01',billing_period_end:'2026-12-31',current_charges:amount,previous_balance:prev,total_payable:amount,paid_amount:0,outstanding_amount:amount,status:'issued',due_date:'2026-12-05'})
const invoices=[invoice('active',16000),invoice('former',6200),invoice('upcoming',12000),invoice('notice',4800),invoice('unknown',5000,100)]
const request={id:'r1',lease_id:'l-notice',tenant_id:'notice',proposed_move_out_date:'2027-01-01',status:'pending',reason:null,submitted_at:'2026-12-01',reviewed_at:null,decision_reason:null}
const calls=[]
const oldFetch=globalThis.fetch
globalThis.fetch=async(input,init)=>{
  const url=new URL(typeof input==='string'?input:input.url??input.toString())
  assert.equal(url.hostname,'fixture.supabase.example')
  assert.equal(init?.method??'GET','GET')
  const table=url.pathname.split('/').pop(),q=url.searchParams
  calls.push(table)
  let result,status=200
  switch(table){
    case 'organizations':assert.equal(q.get('id'),'eq.org');result={name:'SKL Homes'};break
    case 'properties':
      assert.equal(q.get('organization_id'),'eq.org')
      result=q.has('id')?props.slice(0,2):props
      break
    case 'tenants':assert.equal(q.get('organization_id'),'eq.org');result=empty?[]:tenants;if(fail){status=503;result={message:'Fixture unavailable'}}break
    case 'leases':assert.equal(q.get('organization_id'),'eq.org');result=leases;break
    case 'tenant_emergency_contacts':assert.equal(q.get('organization_id'),'eq.org');result=[];break
    case 'invoices':assert.match(q.get('tenant_id'),/in\./);result=invoices;break
    case 'units':result=units;break
    case 'floors':result=[{id:'f1',name:'Ground',building_id:'b1'},{id:'f2',name:'First floor',building_id:'b2'}];break
    case 'buildings':result=[{id:'b1',name:'Block A',property_id:'p1'},{id:'b2',name:'Block R',property_id:'p2'}];break
    case 'move_out_requests':result=[request];break
    case 'invoice_lines':result=[];break
    default:throw Error('Unexpected request '+table)
  }
  return new Response(JSON.stringify(result),{status,headers:{'Content-Type':'application/json'}})
}
const server=await createServer({server:{middlewareMode:true,hmr:false},appType:'custom'})
try{
  const repo=await server.ssrLoadModule('/src/features/tenants/data/tenantManagementRepository.ts')
  const {defaultDirectoryFilters:defaults,filterDirectory,filterCount,maskedPhone}=await server.ssrLoadModule('/src/features/tenants/data/tenantDirectoryFilters.ts')
  const {ResidentRow,DirectoryEmpty,DirectoryLoadError,directoryAttention}=await server.ssrLoadModule('/src/features/tenants/components/TenantDirectoryView.tsx')
  const data=await repo.fetchTenantDirectory('org'),people=data.profiles
  assert.equal(data.organizationName,'SKL Homes');assert.equal(data.properties.length,3)
  assert.ok(Number.isFinite(Date.parse(data.loadedAt)))
  assert.equal(people.find(p=>p.tenant.id==='unknown').balance,null)
  const ids=(filters={},query='')=>filterDirectory(people,query,{...defaults,...filters}).map(p=>p.tenant.id)
  assert.deepEqual(ids({hasBalance:true,sort:'balance'}),['active','upcoming','former','notice'])
  assert.deepEqual(ids({hasBalance:true,status:'former'}),['former'])
  assert.deepEqual(filterDirectory([{...people[0],leases:[]}],'',{...defaults,status:'former'}),[])
  assert.deepEqual(ids({hasBalance:true,status:'not_moved_in_yet'}),['upcoming'])
  assert.deepEqual(ids({hasBalance:true,status:'notice_given',property:'p1'}),[])
  assert.deepEqual(ids({property:'p3'}),[])
  assert.deepEqual(ids({hasBalance:true,status:'pending'}),[])
  assert.deepEqual(ids({},'C19'),[])
  assert.deepEqual(ids({},'A12'),['active'])
  assert.equal(ids({},'712 345 218').length,6)
  assert.equal(ids({},'samuel').length,1)
  assert.equal(ids({sort:'balance'}).at(-1),'unknown')
  assert.equal(filterCount({...defaults,property:'p1',status:'active',hasBalance:true,sort:'balance'}),3)
  assert.equal(filterDirectory(people,'',defaults).length,6)
  assert.equal(maskedPhone('+254 712 345 218'),'+254 7•• ••• 218')
  const attention=directoryAttention(people)
  assert.equal(attention.requests.length,1);assert.match(attention.requests[0].href,/view=requests/)
  assert.equal(attention.other.length,2)
  assert.equal(directoryAttention(people.filter(p=>p.tenant.id==='active')).other.length,0)
  const render=(Component,props)=>renderToStaticMarkup(React.createElement(MemoryRouter,null,React.createElement(Component,props)))
  let html=render(ResidentRow,{profile:people.find(p=>p.tenant.id==='former')})
  assert.match(html,/Former tenant/);assert.match(html,/KSh 6,200.00/);assert.match(html,/R02/);assert.doesNotMatch(html,/254712345218/)
  html=render(ResidentRow,{profile:people.find(p=>p.tenant.id==='notice')})
  assert.match(html,/\/tenants\/notice\?view=requests/);assert.match(html,/Notice given/)
  html=render(ResidentRow,{profile:people.find(p=>p.tenant.id==='unknown')})
  assert.match(html,/Unavailable/);assert.doesNotMatch(html,/KSh 0.00/)
  html=render(DirectoryEmpty,{organizationName:data.organizationName,canCreate:true})
  assert.match(html,/No tenants in SKL Homes yet/);assert.match(html,/href="\/tenants\/new"/)
  assert.doesNotMatch(render(DirectoryEmpty,{organizationName:data.organizationName,canCreate:false}),/href="\/tenants\/new"/)
  assert.match(render(DirectoryLoadError,{onRetry(){}}),/Try again/)
  empty=true;calls.length=0
  const emptyData=await repo.fetchTenantDirectory('org')
  assert.equal(emptyData.profiles.length,0);assert.equal(emptyData.properties.length,3)
  assert(!calls.includes('invoices'))
  fail=true;await assert.rejects(()=>repo.fetchTenantDirectory('org'))
  console.log('Phase 16K: tenant directory metadata, orthogonal balance/status/property filters, search, sorting, attention, masked contact, empty/error rendering passed.')
}finally{
  globalThis.fetch=oldFetch
  await server.close()
}
