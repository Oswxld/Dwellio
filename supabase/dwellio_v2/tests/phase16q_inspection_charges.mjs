// Stitch 16: render and transport fixtures, no live tenant data or mutations.
import assert from 'node:assert/strict'
import React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {createServer} from 'vite'
process.env.VITE_SUPABASE_URL='https://fixture.supabase.example'
process.env.VITE_SUPABASE_ANON_KEY='fixture-key'
const server=await createServer({server:{middlewareMode:true,hmr:false},appType:'custom'})
const fetchBefore=globalThis.fetch
try{
 const {ChargeLedger,InspectionProgress,parseRepairAmount,inspectionTimestamp,projectedChargeSubtotal,RepairChargeRemovalSummary}=await server.ssrLoadModule('/src/features/tenants/components/MoveOutInspectionViews.tsx')
 const noop=()=>{}
 const inspection={id:'inspection',status:'pending',completed_at:null}
 const charges=[{id:'a',inspection_id:'inspection',title:'Repainting',description:'North wall',amount:2400},{id:'b',inspection_id:'inspection',title:'Cleaning',description:'Kitchen',amount:600}]
 const render=(C,props)=>renderToStaticMarkup(React.createElement(C,props))
 const ledger=(overrides={})=>render(ChargeLedger,{charges,inspection,busy:false,onAdd:noop,onEdit:noop,onRemove:noop,onComplete:noop,onReview:noop,...overrides})
 let html=ledger()
 assert.match(html,/KSh 3,000.00/);assert.match(html,/Edit Repainting/);assert.match(html,/Remove Cleaning/);assert.match(html,/Complete inspection/);assert.doesNotMatch(html,/Review settlement/)
 html=ledger({charges:[]});assert.match(html,/No repair charges added/);assert.match(html,/zero deductions/);assert.match(html,/KSh 0.00/);assert.match(html,/Complete inspection/)
 html=ledger({inspection:{...inspection,status:'completed',completed_at:'2026-12-24T12:00:00+03:00'}})
 assert.match(html,/read-only/);assert.match(html,/24 Dec 2026/);assert.match(html,/KSh 3,000.00/);assert.match(html,/Review settlement/);assert.doesNotMatch(html,/Add charge|Edit Repainting|Remove Cleaning|Complete inspection/)
 html=ledger({charges:[],inspection:{...inspection,status:'completed'}});assert.match(html,/zero repair deductions/);assert.doesNotMatch(html,/Add charge/)
 html=ledger({busy:true});assert.match(html,/disabled=""[^>]*aria-label="Edit Repainting"/)
 for(const [value,expected] of [['2,400.00',2400],['0.01',.01],[' 10.5 ',10.5],['12000',12000],['-250',null],['0',null],['',null],['1,2',null],['1e3',null],['1.001',null],['Infinity',null],['1.2.3',null]])assert.equal(parseRepairAmount(value),expected,value)
 assert.equal(projectedChargeSubtotal(charges,'a'),600)
 assert.equal(projectedChargeSubtotal([{id:'a',amount:.1},{id:'b',amount:.2}]),.3)
 html=render(RepairChargeRemovalSummary,{charges,charge:charges[0],tenantName:'Fixture Resident'})
 assert.match(html,/Updated subtotal/);assert.match(html,/KSh 600.00/);assert.match(html,/KSh 2,400.00/)
 assert.match(html,/Fixture Resident/)
 assert.equal(inspectionTimestamp('2026-12-24T22:30:00Z',true),'25 Dec 2026 · 01:30 EAT')
 assert.equal(inspectionTimestamp('bad value'),null)
 const progress=render(InspectionProgress,{step:2,started:true,complete:false,processed:false,busy:false,onStep:noop})
 assert.match(progress,/aria-label="Charges" aria-current="step"/);assert.match(progress,/aria-label="Settlement"[^>]*disabled=""/)
 const done=render(InspectionProgress,{step:3,started:true,complete:true,processed:false,busy:false,onStep:noop})
 assert.match(done,/aria-label="Settlement" aria-current="step"/)
 const repo=await server.ssrLoadModule('/src/features/tenants/data/moveOutRepository.ts')
 const {supabase}=await server.ssrLoadModule('/src/lib/supabase.ts')
 supabase.auth.getUser=async()=>({data:{user:{id:'operator'}},error:null})
 const req=[]
 let deleted=true
 globalThis.fetch=async (input,init)=>{
   const url=new URL(typeof input==='string'?input:input.url??input.toString())
   assert.equal(url.hostname,'fixture.supabase.example')
   const table=url.pathname.split('/').pop()
   req.push({table,method:init.method,body:init.body?JSON.parse(init.body):null,q:url.searchParams})
   return new Response(JSON.stringify(init.method==='DELETE'?(deleted?[{id:'a'}]:[]):init.method==='PATCH'?[{id:'inspection'}]:[]),{status:200,headers:{'Content-Type':'application/json'}})
 }
 await repo.beginMoveOutInspection({organizationId:'org',leaseId:'lease',tenantId:'tenant',unitId:'unit',date:'2026-12-24',notes:'  Key returned  '})
 assert.deepEqual(req[0].body,{organization_id:'org',lease_id:'lease',tenant_id:'tenant',unit_id:'unit',inspection_date:'2026-12-24T12:00:00+03:00',inspected_by:'operator',notes:'Key returned'})
 await repo.updateMoveOutInspection('inspection',{status:'completed'})
 assert.equal(req[1].q.get('status'),'eq.pending');assert.equal(req[1].body.status,'completed')
 await repo.removeMoveOutCharge('a');assert.equal(req[2].q.get('id'),'eq.a');assert.equal(req[2].q.get('select'),'id')
 deleted=false;await assert.rejects(repo.removeMoveOutCharge('a'),/can no longer be removed/)
 await assert.rejects(repo.addMoveOutCharge('inspection','Invalid',-250,null),/greater than zero/)
 assert.equal(req.length,4)
 const persisted={id:'inspection',status:'pending',created_at:'2026-12-24T10:00:00Z',updated_at:'2026-12-24T22:30:00Z'}
 globalThis.fetch=async(input)=>{
  const url=new URL(typeof input==='string'?input:input.url??input.toString())
  const table=url.pathname.split('/').pop()
  if(table==='move_out_inspections'){
    assert.equal(url.searchParams.get('lease_id'),'eq.lease')
    assert.match(url.searchParams.get('select'),/created_at,updated_at/)
  }
  return new Response(JSON.stringify(table==='move_out_inspections'?[persisted]:[]),{headers:{'Content-Type':'application/json'}})
 }
 const workspace=await repo.fetchMoveOutWorkspace('lease')
 assert.equal(workspace.inspection.created_at,persisted.created_at)
 assert.equal(workspace.inspection.updated_at,persisted.updated_at)
 console.log('Phase 16Q: inspection progress, zero/positive charges, locked ledger, amount parsing and scoped fixture writes passed.')
}finally{globalThis.fetch=fetchBefore;await server.close()}
