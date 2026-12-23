import {PGlite} from '@electric-sql/pglite'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const db=new PGlite(),read=p=>readFileSync(new URL(p,import.meta.url),'utf8')
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const q=async(s,a=[])=>(await db.query(s,a)).rows
const invoke=async(name,args)=>(await q('select '+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') data',args))[0].data
const rpc=(name,...args)=>invoke('public.dwellio_v2_'+name,args)
const core=(name,...args)=>invoke('meridian_billing.'+name,args)
const role=async name=>{await db.exec('reset role');if(name!=='postgres')await db.exec('set role '+name)}
const reject=(f,code)=>assert.rejects(f,e=>e.code===code)
let passed=0
const test=async(name,f)=>{await f();console.log('PASS',name);passed++}
const cfg=(code,channel)=>invoke('dwellio_private.configure_meridian_subscription_destination',['PAYBILL',code,'MERIDIAN',id(channel),id(501),id(3),'FIXTURE-OWNERSHIP'])
const reserve=(owner,org,invoice,key,phone='254712345678')=>rpc('subscription_reserve_payment',id(owner),id(org),invoice,phone,id(key))
const claim=(owner,attempt)=>rpc('subscription_claim_payment',id(owner),attempt)
const finish=(attempt,tx=null,error=null,definite=false)=>rpc('subscription_finish_payment',attempt,tx,error,definite)
const status=(owner,org,attempt)=>rpc('subscription_payment_status',id(owner),id(org),attempt)
const response=(a,n)=>({id:id(n),mode:'live',type:'STK',channelId:a.provider_channel_id,providerAccountId:a.provider_account_id,reference:a.account_reference,phone:a.phone_number,currency:'KES',amount:a.amount,status:'SUCCESS',receipt:'FIXTURE-RECEIPT'})
let first,second,third,fractional,plan,a,b,c
try{
 await db.exec(read('./baseline.sql'))
 await db.exec('alter table auth.users add column email_confirmed_at timestamptz default now()')
 for(const n of [1,2,3,4,5]){
  await q('insert into auth.users(id,email) values($1,$2)',[id(n),'fixture'+n+'@example.test'])
  await q('insert into public.profiles(id,full_name) values($1,$2)',[id(n),'Fixture '+n])
 }
 await db.exec(read('./phase04_fixture.sql'));await db.exec(read('./phase05_fixture.sql'))
 for(const p of ['02','03','04','05','06a','06b1','06b2','06c','07a','07b','08a','08b','08c','08d','09a','09b','09c','10','11a'])await db.exec(read('../phase'+p+'.sql'))
 for(const [owner,org] of [[1,10],[2,11],[4,12],[5,13],[1,14]]){
  await q('insert into public.organizations(id,name,slug,created_by) values($1,$2,$3,$4)',[id(org),'Fixture '+org,'fixture-'+org,id(owner)])
  await q("insert into public.organization_members(organization_id,user_id,role,status) values($1,$2,'owner','active')",[id(org),id(owner)])
 }
 await q("insert into public.organization_members(organization_id,user_id,role,status) values($1,$2,'manager','active')",[id(10),id(3)])
 await q("insert into public.properties(id,organization_id,name) values($1,$2,'Fixture Property')",[id(20),id(10)])
 await q("insert into public.properties(id,organization_id,name) values($1,$2,'Fixture Property 2')",[id(21),id(11)])
 await q("insert into dwellio_private.palpluss_routes(property_id,organization_id,mode,destination_type,shortcode,account_number,provider_channel_id,requested_by) values($1,$2,'live','PAYBILL','111111','RENT',$3,$4)",[id(20),id(10),id(500),id(1)])
 plan=await core('publish_plan','dwellio','fixture','Fixture Plan',500,id(3))
 const fp=await core('publish_plan','dwellio','fractional','Fixture Fractional',500.25,id(3))
 await core('set_plan_offer',plan,true,id(3));await core('set_plan_offer',fp,true,id(3))
 await q('update dwellio_private.subscription_checkout_settings set initial_invoice_enabled=true')
 const today=(await q("select (now() at time zone 'Africa/Nairobi')::date::text d"))[0].d
 const issue=async(o,g,p)=>(await rpc('subscription_issue_initial',id(o),id(g),p,today)).invoice_id
 first=await issue(1,10,plan);second=await issue(2,11,plan);third=await issue(4,12,plan);fractional=await issue(5,13,fp)
 const snap=async()=>Promise.all(['public.profiles','auth.users','public.invoices','public.payments','public.tenant_service_subscriptions','dwellio_private.usage_statements','dwellio_private.usage_receipts','meridian_billing.subscription_invoices','meridian_billing.payment_events'].map(t=>q('select * from '+t+' order by id')))
 const before=await snap()
 await db.exec(read('../phase11b.sql'))
 await test('sending defaults off and all private tables/configuration protected',async()=>{
  for(const r of ['anon','authenticated','service_role']){
   await role(r);await reject(()=>cfg('222222',502),'42501');await reject(()=>q('select * from dwellio_private.subscription_payment_attempts'),'42501')
   if(r!=='service_role')await reject(()=>reserve(1,10,first,601),'42501')
  }
  await reject(()=>reserve(1,10,first,601),'PT503');await role('postgres')
 })
 await test('Meridian cannot claim historical landlord shortcode or channel; landlord cannot claim Meridian route',async()=>{
  await reject(()=>cfg('111111',502),'PT409');await reject(()=>cfg('222222',500),'PT409')
  await cfg('222222',502)
  await role('service_role')
  await reject(()=>rpc('request_palpluss_route',id(2),id(21),'live','PAYBILL','222222','OTHER'),'PT409')
  await role('postgres')
  await reject(()=>q("update dwellio_private.palpluss_routes set provider_channel_id=$1 where property_id=$2",[id(502),id(20)]),'PT409')
  await q('update dwellio_private.subscription_checkout_settings set subscription_payment_enabled=true')
 })
 await test('reserve uses scoped invoice, server amount and dedicated channel; retry idempotent and one unresolved',async()=>{
  await role('service_role')
  await reject(()=>reserve(2,10,first,601),'PT403')
  await reject(()=>reserve(2,11,first,601),'PT404')
  await reject(()=>reserve(5,13,fractional,601),'PT409')
  a=await reserve(1,10,first,601)
  assert.equal(a.status,'reserved');assert.equal(a.amount,500)
  assert.deepEqual(await reserve(1,10,first,601),a)
  await reject(()=>reserve(1,10,first,601,'254711111111'),'PT409')
  await reject(()=>reserve(1,10,first,602),'PT409')
  await reject(()=>status(2,11,a.attempt_id),'PT404')
 })
 await test('one claim only; mismatched provider response stays unresolved',async()=>{
  await reject(()=>claim(2,a.attempt_id),'PT403')
  const saved=await claim(1,a.attempt_id);assert.equal(saved.status,'submitting');assert.equal(saved.provider_channel_id,id(502));assert.match(saved.account_reference,/^MS[0-9A-F]{10}$/)
  assert.equal(await claim(1,a.attempt_id),null)
  const result=await finish(a.attempt_id,{...response(saved,701),channelId:id(500)})
  assert.equal(result.status,'needs_review')
  await reject(()=>reserve(1,10,first,603),'PT409')
 })
 await test('matching POST success is only pending, never receipt/activation',async()=>{
  b=await reserve(2,11,second,610)
  const saved=await claim(2,b.attempt_id)
  assert.equal((await finish(b.attempt_id,response(saved,702))).status,'pending')
  assert.equal((await finish(b.attempt_id,response(saved,702))).status,'pending')
  const acc=await rpc('subscription_account',id(2),id(11));assert.equal(acc.has_paid_current_period,false);assert.equal(acc.current_period.paid,0)
  await reject(()=>reserve(2,11,second,611),'PT409')
 })
 await test('definite rejection allows a new request; ambiguous submission blocks replacement',async()=>{
  c=await reserve(4,12,third,620)
  await claim(4,c.attempt_id)
  assert.equal((await finish(c.attempt_id,null,'PRE_DISPATCH_REJECTED',true)).status,'rejected')
  assert.equal((await reserve(4,12,third,620)).attempt_id,c.attempt_id)
  const retry=await reserve(4,12,third,621);await claim(4,retry.attempt_id)
  assert.equal((await finish(retry.attempt_id,null,'NETWORK_UNKNOWN',false)).status,'needs_review')
  await reject(()=>reserve(4,12,third,622),'PT409')
  await role('postgres')
  assert.deepEqual(await snap(),before)
 })
 if(process.argv.includes('--settlement')){
  await db.exec(read('../phase11c.sql'))
  const bRow=(await q('select * from dwellio_private.subscription_payment_attempts where id=$1',[b.attempt_id]))[0]
  const aRow=(await q('select * from dwellio_private.subscription_payment_attempts where id=$1',[a.attempt_id]))[0]
  const cb=(row,n,receipt,event='transaction.success')=>({event:'transaction.updated',event_type:event,livemode:true,transaction:{id:id(n),type:'STK',status:event.split('.')[1].toUpperCase(),amount:row.amount,currency:'KES',tenant_id:row.provider_account_id,channel_id:row.provider_channel_id,external_reference:row.account_reference,phone_number:row.phone_number,mpesa_receipt:receipt,result_code:'0'}})
  const ingest=(name,payload,mode='live')=>rpc('subscription_ingest_event',name,payload.transaction.id,mode,payload.event_type,payload,'a'.repeat(64))
  const settle=(name,tx)=>rpc('subscription_settle_event',name,tx)
  const good=cb(bRow,702,'FIXTURE702'),proof={...response(bRow,702),receipt:'FIXTURE702',resultCode:'0'}
  await test('subscription inbox service-only, ignores test/rent, stores matching event once',async()=>{
   for(const r of ['anon','authenticated']){await role(r);await reject(()=>ingest('evt-good',good),'42501')}
   await role('service_role')
   assert.equal((await ingest('evt-test',good,'test')).outcome,'ignored')
   assert.equal((await ingest('evt-rent',{...good,transaction:{...good.transaction,external_reference:'DW123456789A'}})).outcome,'ignored')
   assert.equal((await ingest('evt-good',good)).outcome,'stored')
   assert.equal((await ingest('evt-good',good)).outcome,'stored')
   await reject(()=>ingest('evt-good',{...good,transaction:{...good.transaction,amount:499}}),'PT409')
   assert.equal((await rpc('subscription_event_work','evt-good')).transaction_id,id(702))
   assert.equal((await settle('evt-good',proof)).outcome,'settlement_not_configured')
   await role('postgres')
   await q('update dwellio_private.subscription_checkout_settings set settlement_actor_id=$1',[id(3)])
  })
  await test('mismatched query cannot settle; authenticated fresh success records exactly one Meridian receipt',async()=>{
   await role('service_role')
   const bad=cb(aRow,701,'FIXTURE701')
   await ingest('evt-bad',bad)
   assert.equal((await settle('evt-bad',{...response(aRow,701),receipt:'FIXTURE701',resultCode:'0',channelId:id(500)})).outcome,'needs_review')
   assert.equal((await settle('evt-good',{...proof,status:'PENDING'})).outcome,'awaiting_provider')
   assert.equal((await settle('evt-good',proof)).outcome,'confirmed')
   assert.equal((await settle('evt-good',proof)).outcome,'no_work')
   await ingest('evt-good-duplicate',good)
   assert.equal((await settle('evt-good-duplicate',proof)).outcome,'duplicate')
   assert.equal((await rpc('subscription_account',id(2),id(11))).has_paid_current_period,true)
   assert.equal((await rpc('subscription_account',id(1),id(10))).has_paid_current_period,false)
   await role('postgres')
   assert.equal((await q('select count(*)::int n from meridian_billing.payment_events'))[0].n,1)
  })
  await test('reversal callback preserves receipt and flags review; transaction fees are Meridian overhead',async()=>{
   await role('service_role')
   const reversed=cb(bRow,702,'FIXTURE702','transaction.reversed')
   await ingest('evt-reversed',reversed)
   assert.equal((await settle('evt-reversed',{...proof,status:'REVERSED'})).outcome,'needs_review')
   await role('postgres')
   assert.equal((await q('select count(*)::int n from meridian_billing.payment_events'))[0].n,1)
   await q("insert into dwellio_private.palpluss_usage_events(wallet_entry_id,provider_transaction_id,entry_type,category,direction,currency,amount,occurred_at) values($1,$2,'STK_FEE','charge','DEBIT','KES',2.5,now())",[id(900),id(702)])
   const fee=(await q('select attribution,organization_id from dwellio_private.palpluss_usage_classification where wallet_entry_id=$1',[id(900)]))[0]
   assert.equal(fee.attribution,'meridian_overhead');assert.equal(fee.organization_id,null)
   const after=await snap()
   // Only the new subscription ledger receives a payment.
   assert.deepEqual(after.slice(0,8),before.slice(0,8))
  })
 }
 if(process.argv.includes('--checkout')){
  if(!process.argv.includes('--settlement'))throw Error('Run with --settlement --checkout')
  await db.exec(read('../phase11d.sql'))
  const invoice=await issue(1,14,plan)
  const view=(actor=1,org=14)=>rpc('subscription_checkout_view',id(actor),id(org))
  const start=(key,due=500,actor=1,org=14,phone='254712345678')=>rpc('subscription_start_checkout',id(actor),id(org),invoice,phone,id(key),due)
  await test('checkout scope, readiness and stale balance checks',async()=>{
   for(const r of ['anon','authenticated']){
    await role(r);await reject(()=>view(),'42501');await reject(()=>start(800),'42501')
   }
   await role('service_role')
   await reject(()=>view(2,14),'PT403');await reject(()=>start(800,500,2,11),'PT404')
   assert.equal((await view()).checkout.state,'ready')
   assert.equal((await view(2,11)).checkout.state,'review')
   assert.equal((await view(5,13)).checkout.state,'amount_review')
   await reject(()=>start(800,499),'PT409')
   await role('postgres');await q('update dwellio_private.subscription_checkout_settings set settlement_actor_id=null')
   await role('service_role');assert.equal((await view()).checkout.state,'disabled');await reject(()=>start(800),'PT503')
   await role('postgres');await q('update dwellio_private.subscription_checkout_settings set settlement_actor_id=$1',[id(3)])
  })
  await test('reserve and single claim are atomic, readback is safe across reloads and replays',async()=>{
   await role('service_role')
   const x=await start(801);assert.equal(x.claim.status,'submitting');assert.equal(x.claim.amount,500)
   const v=await view();assert.equal(v.checkout.state,'pending');assert.equal(v.checkout.attempt.attempt_id,x.claim.id)
   for(const secret of ['phone_number','provider_channel_id','destination_account_number','provider_account_id','request_key'])assert.ok(!JSON.stringify(v).includes(secret))
   assert.equal((await start(801)).claim,null)
   await reject(()=>start(801,500,1,14,'254700000000'),'PT409');await reject(()=>start(802),'PT409')
   await finish(x.claim.id,null,'REJECTED',true)
   assert.equal((await view()).checkout.state,'retry')
   const y=await start(803);await finish(y.claim.id,null,'NETWORK_UNKNOWN',false)
   assert.equal((await view()).checkout.state,'review')
   await reject(()=>start(804),'PT409')
  })
  if(process.argv.includes('--renewal')||process.argv.includes('--access')){
   const {renewalCases}=await import('./phase12a_cases.mjs')
   await renewalCases({db,read,id,q,invoke,core,rpc,role,test,reject,today,plan,fp,first,view,response})
   if(process.argv.includes('--access')){
    const {accessCases}=await import('./phase12b_cases.mjs')
    await accessCases({db,read,id,q,invoke,core,rpc,role,test,reject,today,plan,snap})
    if(process.argv.includes('--admin')){
     const {adminCases}=await import('./phase13a_cases.mjs')
     await adminCases({db,read,id,q,rpc,role,test,reject,snap})
     if(process.argv.includes('--revenue')){
      const {revenueCases}=await import('./phase13b_cases.mjs')
      await revenueCases({db,read,id,q,rpc,role,test,reject,snap,today})
      if(process.argv.includes('--sms')){
       const {smsCases}=await import('./phase14a_cases.mjs')
       await smsCases({db,read,id,q,rpc,role,test,reject,snap,today})
       if(process.argv.includes("--automation")){const {automationCases}=await import("./phase14b_cases.mjs");await automationCases({db,read,id,q,rpc,role,test,reject,snap,today})}
       if(process.argv.includes("--expenses")){const {expenseCases}=await import("./phase15a_cases.mjs");await expenseCases({db,read,id,q,rpc,role,test,reject,snap,today})}
       if(process.argv.includes("--annual")){const {annualCases}=await import("./phase15b_cases.mjs");await annualCases({db,read,id,q,rpc,role,test,reject,snap,today})}
      }
     }
    }
   }
  }
 }
 console.log('TOTAL',passed,'PASSED')
}catch(e){console.error(e.message,e.code,e.detail,e.where,e.stack);process.exitCode=1}finally{await db.close()}
