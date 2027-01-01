import assert from 'node:assert/strict'
import React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {createServer} from 'vite'
process.env.VITE_SUPABASE_URL='https://fixture.supabase.example'
process.env.VITE_SUPABASE_ANON_KEY='fixture-key'
const server=await createServer({server:{middlewareMode:true,hmr:false},appType:'custom'})
try{
 const {indicativeFigures,SettlementWorksheet,ProcessInvoiceView,LockedStatement,AlreadyProcessed}=await server.ssrLoadModule('/src/features/tenants/components/MoveOutSettlementViews.tsx')
 const {validSettlementFigures,fetchMoveOutVerification}=await server.ssrLoadModule('/src/features/tenants/data/moveOutRepository.ts')
 const noop=()=>{},charges=[{id:'a',title:'Repainting',amount:2400},{id:'b',title:'Cleaning',amount:600}]
 const render=(C,props)=>renderToStaticMarkup(React.createElement(C,props))
 const figures=indicativeFigures(2000,3000,12000)
 assert.equal(figures.deposit_refundable,7000);assert.equal(figures.tenant_payable,0)
 assert.equal(indicativeFigures(null,3000,12000).deposit_applied,null)
 assert.equal(indicativeFigures(2000,3000,1000).tenant_payable,4000)
 assert.equal(validSettlementFigures(figures),true);assert.equal(validSettlementFigures({...figures,deposit_refundable:1}),false)
 let html=render(SettlementWorksheet,{figures,charges,busy:false,onContinue:noop})
 assert.match(html,/Indicative only/);assert.match(html,/Potential deposit refundable/);assert.match(html,/KSh 7,000.00/);assert.match(html,/KSh 0.00/)
 const ready={status:'ready',figures,verified_at:'2026-12-25T00:00:00Z'}
 const process=(overrides={})=>render(ProcessInvoiceView,{verification:ready,loading:false,error:'',interrupted:false,complete:true,completedAt:'2026-12-24T10:00:00Z',charges,busy:false,ack:true,onAck:noop,onBack:noop,onCharges:noop,onRetry:noop,onProcess:noop,onLocked:noop,...overrides})
 html=process();assert.match(html,/All checks passed/);assert.match(html,/Held deposit verified/);assert.doesNotMatch(html,/<button[^>]*disabled=""[^>]*><span[^>]*>verified/)
 html=process({charges:[charges[0]]})
 assert.match(html,/Inspection totals changed/)
 assert.doesNotMatch(html,/All checks passed/)
 assert.match(html,/disabled=""[^>]*><span[^>]*>verified/)
 html=process({verification:null,interrupted:true,error:'Ledger unavailable'})
 assert.match(html,/Ledger unavailable/)
 assert.doesNotMatch(html,/Process final move-out invoice/)
 html=process({verification:{status:'blocked',issues:['Deposit unavailable']},complete:false});assert.match(html,/Go to charges/);assert.match(html,/Retry verification/);assert.match(html,/disabled=""[^>]*><span[^>]*>verified/)
 html=process({verification:null,interrupted:true});assert.match(html,/Processing interrupted/);assert.match(html,/Check existing record &amp; retry/)
 html=process({verification:{status:'processed',invoice_id:'i',invoice_number:'FMO-01',issued_at:'2026-12-24T10:00:00Z'}});assert.match(html,/Final invoice already processed/);assert.match(html,/FMO-01/)
 html=render(LockedStatement,{number:'FMO-01',issuedAt:'2026-12-24T10:00:00Z',figures,charges,onContinue:noop,onBack:noop});assert.match(html,/Official locked statement/);assert.match(html,/No automatic payout/)
 html=render(LockedStatement,{number:'FMO-02',issuedAt:null,figures:indicativeFigures(2000,3000,1000),charges,onContinue:noop,onBack:noop});assert.match(html,/Outstanding balance remains on the ledger/);assert.match(html,/KSh 4,000.00/)
 html=render(AlreadyProcessed,{number:'FMO-03',issuedAt:null,onView:noop,onBack:noop});assert.match(html,/View locked statement/);assert.match(html,/Duplicate processing is blocked/)
 const oldFetch=globalThis.fetch
 try{
 const scope={inspectionId:'inspection',leaseId:'lease',tenantId:'tenant',organizationId:'org'}
 let payload={...ready,inspection_id:'inspection',lease_id:'lease',tenant_id:'tenant',organization_id:'org'}
 globalThis.fetch=async(input,init)=>{assert.match(String(input),/preview_move_out_invoice/);assert.deepEqual(JSON.parse(init.body),{p_inspection_id:'inspection'});return new Response(JSON.stringify(payload),{headers:{'Content-Type':'application/json'}})}
 assert.equal((await fetchMoveOutVerification(scope)).status,'ready')
 payload={...payload,lease_id:'wrong'};await assert.rejects(fetchMoveOutVerification(scope),/did not match/)
 }finally{globalThis.fetch=oldFetch}
 console.log('Phase 16R UI: indicative, ready, blocked, interrupted, prior issue, locked refund/owing and scoped verification passed.')
}finally{await server.close()}
