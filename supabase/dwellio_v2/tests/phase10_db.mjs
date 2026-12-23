import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const db=new PGlite(),read=p=>readFileSync(new URL(p,import.meta.url),'utf8')
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const q=async(s,a=[])=>(await db.query(s,a)).rows
const invoke=async(name,args)=>(await q('select '+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') data',args))[0].data
const core=(name,...args)=>invoke('meridian_billing.'+name,args)
const rpc=(actor,org)=>invoke('public.dwellio_v2_subscription_account',[id(actor),id(org)])
const bind=(actor,org)=>invoke('dwellio_private.ensure_meridian_subscription',[id(actor),id(org)])
const role=async name=>{await db.exec('reset role');if(name!=='postgres')await db.exec('set role '+name)}
const reject=(f,code)=>assert.rejects(f,e=>e.code===code)
let passed=0
const test=async(name,f)=>{await f();console.log('PASS',name);passed++}
const day=async(offset=0)=>(await q("select (((now() at time zone 'Africa/Nairobi')::date+$1::int)::text) d",[offset]))[0].d
const timestamp=async()=>(await q("select clock_timestamp()::text t"))[0].t
let subA,subB,plan1,plan2,otherPlan,invoiceA,invoiceB,futureA,receiptA,receiptB,refTime,reversalTime
const operator=id(3),plan=(product,code,amount)=>core('publish_plan',product,code,'Fixture '+code,amount,operator)
const issue=(sub,plan,start,end)=>core('issue_invoice',sub,plan,start,end,operator)
const receipt=(invoice,ref,amount,at)=>core('record_receipt',invoice,ref,amount,at,operator,'VERIFIED-FIXTURE')
const reversal=(original,ref,at)=>core('record_reversal',original,ref,at,operator,'VERIFIED-FIXTURE-REV')
const summary=s=>core('subscription_summary',s)
try{
 await db.exec(read('./baseline.sql'))
 await db.exec('alter table auth.users add column email_confirmed_at timestamptz default now()')
 for(const n of [1,2,3,4]){
  await q('insert into auth.users(id,email) values($1,$2)',[id(n),'fixture'+n+'@example.test'])
  await q('insert into public.profiles(id,full_name) values($1,$2)',[id(n),'Fixture '+n])
 }
 await db.exec(read('./phase04_fixture.sql'));await db.exec(read('./phase05_fixture.sql'))
 for(const p of ['02','03','04','05','06a','06b1','06b2','06c','07a','07b','08a','08b','08c','08d','09a','09b','09c'])await db.exec(read('../phase'+p+'.sql'))
 for(const [owner,org] of [[1,10],[2,11],[4,12]]){
  await q('insert into public.organizations(id,name,slug,created_by) values($1,$2,$3,$4)',[id(org),'Fixture '+org,'fixture-'+org,id(owner)])
  await q("insert into public.organization_members(organization_id,user_id,role,status) values($1,$2,'owner','active')",[id(org),id(owner)])
 }
 await q("insert into public.organization_members(organization_id,user_id,role,status) values($1,$2,'manager','active')",[id(10),id(3)])
 await q("insert into dwellio_private.payment_operators(user_id) values($1)",[id(3)])
 const snap=async()=>Promise.all(['public.profiles','auth.users','public.invoices','public.payments','public.tenant_service_subscriptions','dwellio_private.usage_statements','dwellio_private.usage_receipts'].map(t=>q('select * from '+t+' order by id')))
 // Synthetic preexisting references exercise migration backfill; no real data.
 await q("insert into public.properties(id,organization_id,name) values($1,$2,'Fixture Property')",[id(20),id(10)])
 await q("insert into public.tenants(id,organization_id,full_name,phone,identification_type,identification_number) values($1,$2,'Fixture Tenant','0700000000','national_id','FIX-10')",[id(21),id(10)])
 await q("insert into public.payments(id,tenant_id,amount,payment_method,status,reference,paid_at) values($1,$2,100,'mpesa','completed','Old-Rent-Ref',now())",[id(22),id(21)])
 await q("insert into dwellio_private.rent_payment_reversals(payment_id,organization_id,tenant_id,property_id,amount,reversal_reference,reversed_at,recorded_by,verification_reference) values($1,$2,$3,$4,100,'OLD-RENT-REV',now(),$5,'FIXTURE')",[id(22),id(10),id(21),id(20),id(1)])
 await q("insert into dwellio_private.usage_receipts(organization_id,reference,amount,received_at,recorded_by,verification_reference) values($1,'OLD-USAGE-REF',2,now(),$2,'FIXTURE')",[id(10),operator])
 const before=await snap()
 const start=await day(-1),end=await day(29),nextEnd=await day(59),pastStart=await day(-31)
 await test('migration preserves existing accounts and ledgers; only Dwellio seeded without real prices',async()=>{
  await db.exec(read('../phase10.sql'))
  assert.deepEqual(await snap(),before)
  assert.deepEqual(await q('select code from meridian_billing.products'),[{code:'dwellio'}])
  assert.equal((await q('select * from meridian_billing.plan_versions')).length,0)
  assert.equal((await q('select count(*)::int n from dwellio_private.meridian_reference_claims'))[0].n,3)
 })
 await test('browser and service roles cannot post or directly read private billing tables',async()=>{
  for(const r of ['anon','authenticated','service_role']){
   await role(r)
   await reject(()=>q('select * from meridian_billing.payment_events'),'42501')
   await reject(()=>core('ensure_subscription','dwellio',id(10)),'42501')
   await reject(()=>bind(1,10),'42501')
   if(r!=='service_role')await reject(()=>rpc(1,10),'42501')
  }
  assert.equal((await rpc(1,10)).status,'not_started')
  await reject(()=>rpc(2,10),'PT403');await reject(()=>rpc(3,10),'PT403')
  await role('postgres')
 })
 await test('Dwellio binding verifies ownership and cannot duplicate or bind another product',async()=>{
  await reject(()=>bind(2,10),'PT403');await reject(()=>bind(3,10),'PT403')
  subA=await bind(1,10);subB=await bind(2,11)
  assert.equal(await bind(1,10),subA);assert.notEqual(subA,subB)
  // Fixture second product proves generic contract and plan scope.
  await q("insert into meridian_billing.products(code,name) values('fixture_school','Fixture school')")
  const other=await core('ensure_subscription','fixture_school',id(10))
  assert.notEqual(other,subA)
  await reject(()=>q("insert into dwellio_private.meridian_subscription_accounts(organization_id,subscription_id) values($1,$2)",[id(12),other]),'23503')
  otherPlan=await plan('fixture_school','standard',300)
 })
 await test('plan pricing exact; immutable issued invoice and idempotent replay',async()=>{
  for(const amount of [0,-1,10.005,'NaN'])await reject(()=>plan('dwellio','standard',amount),'PT400')
  plan1=await plan('dwellio','standard',100)
  invoiceA=await issue(subA,plan1,start,end)
  assert.equal(await issue(subA,plan1,start,end),invoiceA)
  plan2=await plan('dwellio','standard',150)
  assert.equal(await issue(subA,plan1,start,end),invoiceA)
  await reject(()=>issue(subA,plan2,start,end),'PT409')
  invoiceB=await issue(subB,plan2,start,end)
  assert.equal((await summary(subA)).current_period.amount,100)
  assert.equal((await summary(subB)).current_period.amount,150)
  await reject(()=>q('update meridian_billing.plan_versions set monthly_amount=1 where id=$1',[plan1]),'PT409')
  await reject(()=>q('delete from meridian_billing.subscription_invoices where id=$1',[invoiceA]),'PT409')
 })
 await test('invalid, cross-product and overlapping cycles blocked; adjacent renewal allowed',async()=>{
  await reject(()=>issue(subA,otherPlan,end,nextEnd),'PT404')
  await reject(async()=>issue(subA,plan2,await day(0),await day(30)),'PT409')
  await reject(async()=>issue(subA,plan2,end,await day(30)),'PT400')
  futureA=await issue(subA,plan2,end,nextEnd)
  assert.equal((await summary(subA)).latest_invoice.id,futureA)
  assert.equal((await summary(subA)).current_period.id,invoiceA)
 })
 await test('partial receipts do not grant coverage; only exact fully paid net enables current-period flag',async()=>{
  refTime=await timestamp()
  receiptA=await receipt(invoiceA,'fixture-receipt-1',40,refTime)
  assert.equal(await receipt(invoiceA,'FIXTURE-RECEIPT-1',40,refTime),receiptA)
  let a=await summary(subA);assert.equal(a.current_period.paid,40);assert.equal(a.has_paid_current_period,false)
  await reject(()=>receipt(invoiceA,'FIXTURE-RECEIPT-1',41,refTime),'PT409')
  await reject(()=>receipt(invoiceB,'FIXTURE-RECEIPT-1',40,refTime),'PT409')
  await reject(()=>receipt(invoiceA,'FIXTURE-EXCESS',61,refTime),'PT409')
  await reject(()=>receipt(invoiceA,'FIXTURE-FUTURE',1,'2199-01-01T00:00:00Z'),'PT400')
  await reject(()=>receipt(invoiceA,'FIXTURE-FRACTION',1.001,refTime),'PT400')
  receiptB=await receipt(invoiceA,'FIXTURE-RECEIPT-2',60,await timestamp())
  a=await summary(subA);assert.equal(a.status,'paid');assert.equal(a.has_paid_current_period,true);assert.equal(a.current_period.paid,100)
  assert.equal((await summary(subB)).has_paid_current_period,false)
 })
 await test('cross-ledger references reserved bidirectionally without changing prior financial history',async()=>{
  const at=await timestamp()
  for(const ref of ['old-rent-ref','old-usage-ref','old-rent-rev'])await reject(()=>receipt(invoiceB,ref,1,at),'PT409')
  await reject(()=>q("insert into public.payments(tenant_id,amount,payment_method,status,reference) values($1,1,'mpesa','pending','Fixture-Receipt-1')",[id(21)]),'PT409')
  await reject(()=>q("update public.payments set reference='FIXTURE-RECEIPT-2' where id=$1",[id(22)]),'PT409')
  await reject(()=>q("insert into dwellio_private.usage_receipts(organization_id,reference,amount,received_at,recorded_by,verification_reference) values($1,'FIXTURE-RECEIPT-1',1,now(),$2,'FIXTURE')",[id(10),operator]),'PT409')
  await reject(()=>q("insert into dwellio_private.rent_payment_reversals(payment_id,organization_id,tenant_id,property_id,amount,reversal_reference,reversed_at,recorded_by,verification_reference) values($1,$2,$3,$4,100,'FIXTURE-RECEIPT-2',now(),$5,'FIXTURE')",[id(22),id(10),id(21),id(20),id(1)]),'PT409')
  // Successful non-conflicting old-ledger writes still work; rollback fixture
  // transaction to keep the original-ledger snapshot identical at the end.
  await db.exec('begin')
  try{
   await q("insert into public.payments(tenant_id,amount,payment_method,status,reference) values($1,1,'mpesa','pending','NEW-RENT-REF')",[id(21)])
   await q("insert into dwellio_private.usage_receipts(organization_id,reference,amount,received_at,recorded_by,verification_reference) values($1,'NEW-USAGE-REF',1,now(),$2,'FIXTURE')",[id(10),operator])
   await reject(()=>receipt(invoiceB,'new-rent-ref',1,at),'PT409')
  } finally{await db.exec('rollback')}
  assert.equal((await q("select count(*)::int n from dwellio_private.meridian_reference_claims where reference in ('NEW-RENT-REF','NEW-USAGE-REF')"))[0].n,0)
 })
 await test('prepayment for the next period never grants present coverage to another invoice',async()=>{
  await receipt(futureA,'FIXTURE-FUTURE-PAYMENT',150,await timestamp())
  const before=await summary(subA)
  assert.equal(before.latest_invoice.paid,150);assert.equal(before.current_period.paid,100)
  assert.equal((await summary(subB)).status,'payment_required')
 })
 await test('full reversal is appended, original preserved, access flag recalculates; replays and uniqueness safe',async()=>{
  reversalTime=await timestamp()
  const rev=await reversal(receiptA,'fixture-reversal-1',reversalTime)
  assert.equal(await reversal(receiptA,'FIXTURE-REVERSAL-1',reversalTime),rev)
  await reject(()=>reversal(receiptA,'FIXTURE-REVERSAL-2',reversalTime),'PT409')
  await reject(()=>reversal(receiptB,'FIXTURE-RECEIPT-1',reversalTime),'PT409')
  await reject(()=>reversal(receiptB,'FIXTURE-EARLY','2000-01-01T00:00:00Z'),'PT400')
  await reject(async()=>receipt(invoiceB,'FIXTURE-REVERSAL-1',20,await timestamp()),'PT409')
  assert.equal((await q('select amount from meridian_billing.payment_events where id=$1',[receiptA]))[0].amount,'40.00')
  const a=await summary(subA);assert.equal(a.current_period.paid,60);assert.equal(a.has_paid_current_period,false)
  assert.equal(a.latest_invoice.paid,150)
  await reject(()=>q('update meridian_billing.payment_events set amount=1 where id=$1',[receiptA]),'PT409')
  await receipt(invoiceA,'FIXTURE-REPLACEMENT',40,await timestamp());assert.equal((await summary(subA)).has_paid_current_period,true)
 })
 await test('expired paid invoices and future-only paid periods never imply current coverage',async()=>{
  const c=await bind(4,12)
  const past=await issue(c,plan2,pastStart,start)
  // The interval ends before today's Nairobi date. A received payment after
  // expiry remains money recorded against that period, not a new period.
  await receipt(past,'FIXTURE-EXPIRED',150,await timestamp())
  assert.equal((await summary(c)).status,'expired');assert.equal((await summary(c)).has_paid_current_period,false)
  const next=await issue(c,plan2,end,nextEnd)
  await receipt(next,'FIXTURE-SCHEDULED',150,await timestamp())
  assert.equal((await summary(c)).status,'scheduled');assert.equal((await summary(c)).has_paid_current_period,false)
 })
 await test('service read is scoped, safe, read-only and does not touch rent, usage or profiles',async()=>{
  await role('service_role');const a=await rpc(1,10);assert.equal(a.organization_id,id(10));assert.equal(a.current_period.id,invoiceA)
  assert.equal(a.has_paid_current_period,true);assert.ok(!JSON.stringify(a).includes('VERIFIED-FIXTURE'))
  await reject(()=>rpc(2,10),'PT403')
  await role('postgres')
  assert.deepEqual(await snap(),before)
 })
 console.log('TOTAL',passed,'PASSED')
}catch(e){console.error(e.message,e.code,e.detail,e.where,e.stack);process.exitCode=1}finally{await db.close()}
