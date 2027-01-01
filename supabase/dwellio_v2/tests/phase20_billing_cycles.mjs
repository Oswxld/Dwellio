// Run from the project root. No credentials or network requests required.
import assert from 'node:assert/strict'
import {createServer} from 'vite'
import React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
process.env.VITE_SUPABASE_URL='https://fixture.supabase.example'
process.env.VITE_SUPABASE_ANON_KEY='fixture'
const original=globalThis.fetch
const fixtures={
  properties:[{id:'p',organization_id:'org',units:[{status:'occupied'},{status:'vacant'}]}],
  units:[{id:'u',name:'A03'}],
  tenants:[{id:'t',full_name:'Grace'}],
  bill_drafts:[{id:'d',unit_id:'u',tenant_id:'t',current_charges:2000,previous_balance:400,total_payable:2400,status:'approved'}],
  invoices:[{id:'i',bill_draft_id:'d',invoice_number:'INV-A03',total_payable:2400,paid_amount:800,outstanding_amount:1600}],
  bill_charges:[{id:'c',description:'Rent',amount:2000}],
  payment_allocations:[{id:'a',amount:800,payments:{payment_method:'cash',reference:'REF',paid_at:'2026-11-20'}}]
}
globalThis.fetch=async(input,init)=>{
  const url=new URL(input.url??input)
  assert.equal(url.hostname,'fixture.supabase.example')
  assert.equal(init?.method??'GET','GET')
  const table=url.pathname.split('/').pop()
  assert.ok(Object.hasOwn(fixtures,table),'Unexpected history read '+table)
  if(table==='properties')assert.equal(url.searchParams.get('organization_id'),'eq.org')
  if(table==='payment_allocations')assert.equal(url.searchParams.get('payments.status'),'eq.completed')
  return Response.json(fixtures[table])
}
const server=await createServer({server:{middlewareMode:true,hmr:false},appType:'custom'})
try{
  const repo=await server.ssrLoadModule('/src/features/billing/data/billingRepository.ts')
  const {default:History}=await server.ssrLoadModule('/src/features/billing/components/BillingHistory.tsx')
  const [property]=await repo.fetchBillingProperties('org')
  assert.equal(property.unitCount,2)
  assert.equal(property.occupied,1)
  const history=await repo.fetchCycleHistory({id:'nov',property_id:'p'})
  assert.equal(history.invoices[0].total_paid,800)
  const detail=await repo.fetchHistoricalInvoice(history.invoices[0])
  assert.equal(detail.receipts[0].reference,'REF')
  const render=({drafts,invoices})=>renderToStaticMarkup(React.createElement(History,{
    dashboard:{drafts},invoices,month:'November 2026',current:'December 2026',previous:'October 2026'
  }))
  const html=render(history)
  for(const label of ['INV-A03','Part-paid','Grace','View invoice','2,400.00'])assert.ok(html.includes(label))
  assert.doesNotMatch(html,/Send invoice|Generate drafts|Edit service/)
  assert.match(render({drafts:history.drafts,invoices:[]}),/Unit A03/)
  assert.match(render({drafts:[],invoices:[]}),/No records for November 2026/)
  console.log('PASS Phase 20 billing scope, occupancy, historical records, payments and read-only actions')
}finally{
  globalThis.fetch=original
  await server.close()
}
