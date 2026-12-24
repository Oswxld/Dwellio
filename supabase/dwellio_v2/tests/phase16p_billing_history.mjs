// Read-only fixture coverage: invoice source trace, ledger summary and activity presentation.
import assert from 'node:assert/strict'
import React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {createServer} from 'vite'
import {MemoryRouter} from 'react-router-dom'
process.env.VITE_SUPABASE_URL='https://fixture.supabase.example'
process.env.VITE_SUPABASE_ANON_KEY='fixture-key'
const org='org',tenant='fixture'
const oldInvoice={id:'nov',lease_id:'lease',tenant_id:tenant,invoice_number:'INV-NOV',invoice_type:'rent',billing_period_start:'2026-11-01',billing_period_end:'2026-11-30',current_charges:12800,previous_balance:0,total_payable:12800,paid_amount:9600,outstanding_amount:3200,status:'partially_paid',due_date:'2026-11-05',issued_at:'2026-11-01',carriedFrom:[]}
const newInvoice={...oldInvoice,id:'dec',invoice_number:'INV-DEC',billing_period_start:'2026-12-01',billing_period_end:'2026-12-31',due_date:'2026-12-05',issued_at:'2026-12-01',current_charges:12800,previous_balance:3200,total_payable:16000,paid_amount:0,outstanding_amount:12800,status:'overdue',carriedFrom:[{source_invoice_id:'nov',invoice_number:'INV-NOV',amount:3200,informational:true}],chargeLines:[{description:'Rent',amount:12000},{description:'Water',amount:800}]}
const profile={tenant:{id:tenant,full_name:'Fixture Resident'},balance:16000,balanceIssue:null,invoices:[newInvoice,oldInvoice]}
const totals={invoice_count:12,assessed:153600,credits:2000,deposits:0,expected:151600,allocated_net:135600,outstanding:16000,arrears:16000,undated_outstanding:0,balance_mismatch_count:0,cash_received:140400,cash_reversed:4800,cash_net:135600,unapplied_cash:0}
const statement={tenant_id:tenant,tenant_name:'Fixture Resident',organization_id:org,as_of:'2026-12-24',currency:'KES',period_start:null,limit:6,offset:0,activity_count:14,summary:totals,entries:[]}
const payment={id:'p',kind:'payment',occurred_at:'2026-12-24T11:02:00Z',amount:5000,reference:'RECEIPT-914',invoice_id:null,property_name:null,unit_name:null,details:{method:'mpesa',reversed:false,net_amount:5000,allocated_gross:5000,allocation_count:2,unapplied:0,allocations:[{id:'a1',invoice_id:'nov',invoice_number:'INV-NOV',property_name:'Fixture Plaza',unit_name:'A12',amount:3200,allocated_at:'2026-12-24T11:02:00Z',status:'paid'},{id:'a2',invoice_id:'dec',invoice_number:'INV-DEC',property_name:'Fixture Plaza',unit_name:'A12',amount:1800,allocated_at:'2026-12-24T11:02:00Z',status:'partially_paid'}]}}
const reversal={...payment,id:'r',kind:'reversal',amount:4800,reference:'REV-1',details:{original_payment_id:'p',original_receipt:'ORIGINAL-1'}}
const oldFetch=globalThis.fetch
const server=await createServer({server:{middlewareMode:true,hmr:false},appType:'custom'})
try{
 const h=await server.ssrLoadModule('/src/features/tenants/components/ResidentInvoiceHistory.tsx')
 const s=await server.ssrLoadModule('/src/features/finance/AccountStatementPanel.tsx')
 const render=(C,props)=>renderToStaticMarkup(React.createElement(MemoryRouter,null,React.createElement(C,props)))
 assert.equal(h.carriedBalanceEquation(profile).total,16000)
 assert.equal(h.carriedBalanceEquation({...profile,balance:19200}),null)
 assert.equal(h.carriedBalanceEquation({...profile,balanceIssue:'Missing link'}),null)
 assert.equal(h.carriedBalanceEquation({...profile,invoices:[{...newInvoice,carriedFrom:[{...newInvoice.carriedFrom[0],informational:false}]},oldInvoice]}),null)
 let html=render(h.InvoiceHistory,{profile})
 assert.match(html,/Why recorded outstanding is KSh 16,000.00/)
 assert.match(html,/Brought-forward amounts are not added twice/)
 assert.match(html,/View INV-NOV/)
 assert.match(html,/Rent KSh 12,000.00 \+ Water KSh 800.00/)
 assert.match(html,/Recorded invoice outstanding/)
 assert.doesNotMatch(render(h.InvoiceHistory,{profile,statementOutstanding:11000}),/Why recorded outstanding/)
 assert.match(render(h.InvoiceHistory,{profile,statementOutstanding:11000}),/refreshed statement differ/)
 const clean=render(s.StatementSummaryCard,{statement})
 const filtered=render(s.StatementSummaryCard,{statement:{...statement,period_start:'2026-11-01',activity_count:4}})
 assert.equal(clean,filtered) // filtering does not change all-time summary
 assert.match(clean,/KSh 135,600.00/);assert.match(clean,/Ledger reconciled/)
 const warnings={...totals,balance_mismatch_count:1,unapplied_cash:1200,undated_outstanding:800}
 assert.equal(s.statementWarnings(warnings).length,3)
 html=render(s.StatementSummaryCard,{statement:{...statement,summary:warnings}})
 assert.match(html,/Unreconciled records \(1 invoice\)/);assert.match(html,/Unapplied cash: KSh 1,200.00/);assert.match(html,/Undated balances detected/);assert.match(html,/Needs review/);assert.doesNotMatch(html,/Ledger reconciled/)
 const zero=Object.fromEntries(Object.keys(totals).map(k=>[k,0]))
 assert(s.isBlankStatement({...statement,activity_count:0,summary:zero}))
 assert(!s.isBlankStatement({...statement,period_start:'2026-11-01',activity_count:0,summary:zero}))
 assert(!s.isBlankStatement({...statement,activity_count:0,summary:totals}))
 assert.match(render(s.StatementBlank,{name:'Fixture Resident',onRefresh(){}}),/No billing records yet/)
 html=render(s.StatementEntryCard,{e:payment,tenant:false,initialExpanded:true})
 assert.match(html,/Cash receipt/);assert.match(html,/\+ KSh 5,000.00/);assert.match(html,/14:02 EAT/);assert.match(html,/Original payment allocations/);assert.match(html,/INV-NOV/);assert.match(html,/KSh 3,200.00/);assert.match(html,/INV-DEC/);assert.match(html,/KSh 1,800.00/)
 html=render(s.StatementEntryCard,{e:{...payment,amount:4800,details:{...payment.details,reversed:true,net_amount:0}},tenant:false,initialExpanded:true})
 assert.match(html,/Original retained · Reversed/);assert.match(html,/\+ KSh 4,800.00/);assert.match(html,/net receipt KSh 0.00/)
 html=render(s.StatementEntryCard,{e:reversal,tenant:false})
 assert.match(html,/− KSh 4,800.00/);assert.match(html,/Original receipt: ORIGINAL-1/)
 assert.match(render(s.StatementEntryCard,{e:{...reversal,kind:'credit',details:{}},tenant:false}),/Non-cash/)
 const repo=await server.ssrLoadModule('/src/features/tenants/data/tenantManagementRepository.ts')
 const statementRepo=await server.ssrLoadModule('/src/features/finance/statementRepository.ts')
 const {supabase}=await server.ssrLoadModule('/src/lib/supabase.ts')
 supabase.auth.getSession=async()=>({data:{session:{access_token:'fixture-token'}},error:null})
 let wrongScope=false,missingSource=false
 const requests=[]
 globalThis.fetch=async(input,init)=>{
   const url=new URL(typeof input==='string'?input:input.url??input.toString())
   assert.equal(url.hostname,'fixture.supabase.example')
   const table=url.pathname.split('/').pop(),q=url.searchParams
   let result
   if(table==='dwellio-payment-settings'){
     assert.equal(init.method,'POST');const args=JSON.parse(init.body)
     assert.equal(args.action,'landlord_tenant_statement');assert.equal(args.organization_id,org);assert.equal(args.tenant_id,tenant)
     assert.equal(args.limit,6);assert.equal(args.month,'2026-11-01');assert.equal(args.offset,6)
     result={statement:{...statement,organization_id:wrongScope?'other':org,period_start:args.month,offset:args.offset,entries:[payment]}}
   }else{
     assert.equal(init?.method??'GET','GET');requests.push(table)
     switch(table){
       case 'organizations':result={name:'Fixture Homes'};break
       case 'properties':result=[];break
       case 'tenants':assert.equal(q.get('organization_id'),'eq.org');assert.equal(q.get('id'),'eq.fixture');result=q.get('select')==='identification_number'?{identification_number:'123456'}:[{id:tenant,full_name:'Fixture'}];break
       case 'leases':case 'tenant_emergency_contacts':result=[];break
       case 'invoices':assert.equal(q.get('tenant_id'),'in.(fixture)');result=[newInvoice,oldInvoice];break
       case 'invoice_lines':assert.match(q.get('select'),/is_receivable.*line_type.*description.*amount/);result=[{id:'line',invoice_id:'dec',is_receivable:false,line_type:'carried_forward',description:'Prior invoice',amount:3200},{id:'rent',invoice_id:'dec',is_receivable:true,line_type:'rent',description:'Rent',amount:12000},{id:'water',invoice_id:'dec',is_receivable:true,line_type:'service',description:'Water',amount:800}];break
       case 'invoice_line_sources':result=[{invoice_line_id:'line',source_invoice_id:missingSource?'missing':'nov',amount:3200}];break
       default:throw Error('Unexpected fixture request '+table)
     }
   }
   return new Response(JSON.stringify(result),{headers:{'Content-Type':'application/json'}})
 }
 const loaded=(await repo.fetchTenantDirectory(org,tenant)).profiles[0]
 assert.equal(loaded.balance,16000)
 assert.deepEqual(loaded.invoices[0].carriedFrom,[{invoice_number:'INV-NOV',amount:3200,source_invoice_id:'nov',informational:true}])
 assert.equal(loaded.invoices[0].chargeLines.length,2)
 missingSource=true
 assert.equal((await repo.fetchTenantDirectory(org,tenant)).profiles[0].balance,null)
 const result=await statementRepo.fetchAccountStatement({mode:'landlord',organizationId:org,tenantId:tenant},'2026-11',6,6)
 assert.equal(result.summary.outstanding,16000);assert.equal(result.offset,6)
 wrongScope=true
 await assert.rejects(statementRepo.fetchAccountStatement({mode:'landlord',organizationId:org,tenantId:tenant},'2026-11',6,6),/inconsistent/)
 console.log('PASS Stitch 15: non-duplicated source trace, dated summary, independent filter totals, warning/blank states, signed cash/non-cash, allocation and reversal audit')
}finally{globalThis.fetch=oldFetch;await server.close()}
