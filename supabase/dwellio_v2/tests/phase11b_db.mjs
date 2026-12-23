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
 for(const [owner,org] of [[1,10],[2,11],[4,12],[5,13]]){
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
 console.log('TOTAL',passed,'PASSED')
}catch(e){console.error(e.message,e.code,e.detail,e.where,e.stack);process.exitCode=1}finally{await db.close()}
