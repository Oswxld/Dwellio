// Read-only mocked Supabase and server rendered Stitch 13 components.
import assert from 'node:assert/strict'
import {createServer} from 'vite'
import React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {MemoryRouter} from 'react-router-dom'
process.env.VITE_SUPABASE_URL='https://fixture.supabase.example'
process.env.VITE_SUPABASE_ANON_KEY='fixture-key'
const tenant={id:'resident',full_name:'Fixture Resident',email:'resident@example.invalid',phone:'+254712345218',identification_type:'national_id',date_of_birth:null,status:'active',user_id:null,created_at:'2025-01-01'}
const rawLease=(id,status,start_date,end_date)=>({id,tenant_id:'resident',unit_id:'unit',start_date,end_date,notice_date:null,move_out_date:null,rent_amount:12000,deposit_amount:12000,due_day:5,grace_period_days:3,billing_frequency:'monthly',status})
const active=rawLease('new','active','2026-01-01','2026-12-31')
const past=rawLease('old','terminated','2024-01-01','2025-12-31')
const proposal=rawLease('proposal','pending_confirmation','2027-01-01','2027-12-31')
const declined=rawLease('declined','declined','2023-01-01','2023-12-31')
const notice={id:'notice',lease_id:'new',tenant_id:'resident',proposed_move_out_date:'2027-01-31',status:'pending',reason:null,submitted_at:'2026-12-20T21:30:00Z',reviewed_at:null,decision_reason:null}
const invoice={id:'invoice',lease_id:'new',tenant_id:'resident',invoice_number:'INV1',invoice_type:'rent',billing_period_start:'2026-12-01',billing_period_end:'2026-12-31',current_charges:16000,previous_balance:0,total_payable:16000,paid_amount:0,outstanding_amount:16000,status:'overdue',due_date:'2026-12-05'}
const calls=[]
let noTenant=false,denyIdentity=false
const originalFetch=globalThis.fetch
globalThis.fetch=async(input,init)=>{
 const url=new URL(typeof input==='string'?input:input.url??input.toString())
 assert.equal(url.hostname,'fixture.supabase.example')
 assert.equal(init?.method??'GET','GET')
 const table=url.pathname.split('/').pop(),q=url.searchParams
 calls.push({table,select:q.get('select'),id:q.get('id'),tenant_id:q.get('tenant_id')})
 let data,status=200
 switch(table){
  case 'organizations':data={name:'Fixture Homes'};break
  case 'properties':assert.equal(q.get('organization_id'),'eq.org');data=[{id:'property',name:'Fixture Plaza'}];break
  case 'tenants':
   assert.equal(q.get('organization_id'),'eq.org')
   if(q.get('select')==='identification_number'){assert.equal(q.get('id'),'eq.resident');data={identification_number:'PRIVATE-3821'};if(denyIdentity){data={message:'Denied'};status=403}}
   else data=noTenant?[]:[tenant]
   break
  case 'leases':assert.equal(q.get('organization_id'),'eq.org');data=[past,active,proposal,declined];break
  case 'tenant_emergency_contacts':assert.equal(q.get('organization_id'),'eq.org');data=[{tenant_id:'resident',full_name:'Fixture Contact',relationship:'Sibling',phone:'+254712345219'}];break
  case 'invoices':assert.equal(q.get('tenant_id'),'in.(resident)');data=[invoice];break
  case 'units':data=[{id:'unit',name:'A12',floor_id:'floor'}];break
  case 'floors':data=[{id:'floor',name:'Second floor',building_id:'building'}];break
  case 'buildings':data=[{id:'building',name:'Block A',property_id:'property'}];break
  case 'move_out_requests':data=[notice];break
  case 'invoice_lines':data=[];break
  default:throw Error('Unexpected request '+table)
 }
 return new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}})
}
const server=await createServer({server:{middlewareMode:true,hmr:false},appType:'custom'})
try{
 const repo=await server.ssrLoadModule('/src/features/tenants/data/tenantManagementRepository.ts')
 const presentation=await server.ssrLoadModule('/src/features/tenants/data/tenantProfilePresentation.ts')
 const {ResidentHeader,ResidentLeaseDetails,ResidentHistory,ResidentOverview,ResidentUnavailable}=await server.ssrLoadModule('/src/features/tenants/components/ResidentProfileSections.tsx')
 const {default:TenantProfileView}=await server.ssrLoadModule('/src/features/tenants/components/TenantProfileView.tsx')
 const directory=await repo.fetchTenantDirectory('org')
 assert(!calls.some(c=>c.select==='identification_number'))
 assert.equal(directory.profiles[0].maskedIdentification,undefined)
 calls.length=0
 const data=await repo.fetchTenantDirectory('org','resident'), p=data.profiles[0]
 assert.equal(p.maskedIdentification,'••••21')
 assert(!JSON.stringify(p).includes('PRIVATE-3821'))
 assert(calls.some(c=>c.table==='tenants'&&c.id==='eq.resident'&&c.select!=='identification_number'))
 assert(calls.some(c=>c.table==='leases'&&c.tenant_id==='eq.resident'))
 assert(calls.some(c=>c.table==='tenant_emergency_contacts'&&c.tenant_id==='eq.resident'))
 denyIdentity=true;assert.equal((await repo.fetchTenantDirectory('org','resident')).profiles[0].maskedIdentification,undefined);denyIdentity=false
 noTenant=true;calls.length=0;assert.equal((await repo.fetchTenantDirectory('org','resident')).profiles.length,0);assert(!calls.some(c=>c.select==='identification_number'||c.table==='leases'));noTenant=false
 const {current,history,lastEnded}=presentation.residentTenancies(p)
 assert.equal(current.id,'new');assert.deepEqual(history.map(l=>l.id),['new','old']);assert.equal(lastEnded.id,'old')
 const former={...p,leases:[lastEnded],requests:[],balance:0}
 const pending={...p,leases:p.leases.filter(l=>l.id==='proposal'),requests:[],balance:0}
 const rejected={...p,leases:p.leases.filter(l=>l.id==='declined')}
 assert.equal(presentation.residentTenancies(former).current,null)
 assert.equal(presentation.residentTenancies(pending).current.id,'proposal')
 assert.equal(presentation.residentTenancies(pending).history.length,0)
 assert.equal(presentation.residentTenancies(rejected).history.length,0)
 assert.equal(presentation.residentTenancies(rejected).lastEnded,null)
 assert.deepEqual(presentation.tenancyProgress(current,'2026-12-24'),{total:365,elapsed:358,remaining:7,percent:98,before:false,ended:false,today:'2026-12-24'})
 assert.equal(presentation.tenancyProgress(current,'2025-12-31').percent,0)
 assert.equal(presentation.tenancyProgress(current,'2027-01-01').percent,100)
 assert.equal(presentation.tenancyProgress({...current,start_date:'2027-01-01'},'2026-12-24'),null)
 assert.equal(presentation.noticeForLease(p,current).id,'notice')
 assert.equal(presentation.noticeForLease(p,lastEnded),null)
 assert.equal(presentation.maskIdentification('12'),'••')
 assert.equal(presentation.maskIdentification(''),null)
 const activity=presentation.residentActivity(p,[{id:'payment',kind:'payment',occurred_at:'2026-11-04T08:00:00Z',amount:12000,details:{reversed:false}}])
 assert.deepEqual(activity.map(a=>a.id),['notice:notice','invoice:invoice','ledger:payment'])
 assert.match(activity[0].detail,/21 Dec 2026/)
 assert.match(activity[1].detail,/Due 5 Dec 2026/)
 assert.equal(presentation.residentActivity(p,[{id:'payment',kind:'payment',occurred_at:'2026-12-22',amount:12000,details:{reversed:true}}])[0].title,'Payment recorded · reversed')
 const render=(C,props,url='/tenants/resident')=>renderToStaticMarkup(React.createElement(MemoryRouter,{initialEntries:[url]},React.createElement(C,props)))
 let html=render(ResidentHeader,{profile:former,lease:null,former:true,tab:'lease',onEdit(){},onTab(){}})
 assert.match(html,/Former tenant/);assert.match(html,/No active unit assignment/);assert.match(html,/KSh 0.00/)
 assert.doesNotMatch(html,/KSh 12,000|A12|31 Dec 2025/)
 assert.equal((html.match(/<option/g)||[]).length,6)
 assert.match(html,/view=lease" aria-current="page"|aria-current="page" href="[^"]*view=lease/)
 html=render(ResidentHeader,{profile:{...p,balance:null},lease:current,former:false,tab:'invoices',onEdit(){},onTab(){}})
 assert.match(html,/Outstanding/);assert.match(html,/Unavailable/);assert.match(html,/View billing/)
 html=render(ResidentLeaseDetails,{profile:p,lease:current,today:'2026-12-24',onHistory(){}})
 assert.match(html,/358 of 365 days elapsed/);assert.match(html,/aria-valuenow="98"/);assert.match(html,/Pending review/);assert.match(html,/31 Jan 2027/)
 assert.match(render(ResidentLeaseDetails,{profile:former,lease:null,onHistory(){}}),/No current tenancy/)
 html=render(ResidentHistory,{profile:p})
 assert.equal((html.match(/rp-history-row/g)||[]).length,2);assert.doesNotMatch(html,/2027|2023/);assert.match(html,/Completed/)
 html=render(ResidentHistory,{profile:pending});assert.match(html,/No tenancy history yet/);assert.doesNotMatch(html,/rp-history-row/)
 html=render(ResidentOverview,{profile:p,organizationId:'org',lease:current,onEdit(){},onReview(){}})
 assert.match(html,/Review notice/);assert.match(html,/Emergency contact/);assert.match(html,/••••21/);assert.match(html,/Portal username/);assert.match(html,/Tenant portal access/);assert.doesNotMatch(html,/PRIVATE-3821/)
 html=render(ResidentUnavailable,{organizationName:'Fixture Homes'});assert.match(html,/Tenant record unavailable/);assert.match(html,/Fixture Homes/);assert.doesNotMatch(html,/Fixture Resident/);assert.match(html,/href="\/tenants"/)
 html=render(ResidentUnavailable,{onRetry(){}});assert.match(html,/Retry/)
 html=render(TenantProfileView,{organizationId:'org',profile:former,onRefresh(){}},'/tenants/resident?view=lease')
 assert.match(html,/No current tenancy/);assert.doesNotMatch(html,/Current lease terms/)
 console.log('PASS: scoped profile reads, masked ID, current vs historical lease, Nairobi date/progress, real activity, notice, all Stitch 13 states and six-tab navigation')
}finally{globalThis.fetch=originalFetch;await server.close()}
