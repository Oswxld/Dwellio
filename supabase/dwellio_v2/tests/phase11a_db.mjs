import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const db=new PGlite(),read=p=>readFileSync(new URL(p,import.meta.url),'utf8')
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const q=async(s,a=[])=>(await db.query(s,a)).rows
const invoke=async(name,args)=>(await q('select '+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') data',args))[0].data
const core=(name,...args)=>invoke('meridian_billing.'+name,args)
const catalog=(actor,org)=>invoke('public.dwellio_v2_subscription_catalog',[id(actor),id(org)])
const issue=(actor,org,plan,start)=>invoke('public.dwellio_v2_subscription_issue_initial',[id(actor),id(org),plan,start])
const role=async name=>{await db.exec('reset role');if(name!=='postgres')await db.exec('set role '+name)}
const reject=(f,code)=>assert.rejects(f,e=>e.code===code)
let passed=0
const test=async(name,f)=>{await f();console.log('PASS',name);passed++}
let plan1,plan2,otherPlan,hidden,first
const actor=id(3)
const publish=(product,code,amount)=>core('publish_plan',product,code,'Fixture '+code,amount,actor)
const offer=(plan,enabled=true)=>core('set_plan_offer',plan,enabled,actor)
try{
 await db.exec(read('./baseline.sql'))
 await db.exec('alter table auth.users add column email_confirmed_at timestamptz default now()')
 for(const n of [1,2,3,4]){
  await q('insert into auth.users(id,email) values($1,$2)',[id(n),'fixture'+n+'@example.test'])
  await q('insert into public.profiles(id,full_name) values($1,$2)',[id(n),'Fixture '+n])
 }
 await db.exec(read('./phase04_fixture.sql'));await db.exec(read('./phase05_fixture.sql'))
 for(const p of ['02','03','04','05','06a','06b1','06b2','06c','07a','07b','08a','08b','08c','08d','09a','09b','09c','10'])await db.exec(read('../phase'+p+'.sql'))
 for(const [owner,org] of [[1,10],[2,11],[4,12]]){
  await q('insert into public.organizations(id,name,slug,created_by) values($1,$2,$3,$4)',[id(org),'Fixture '+org,'fixture-'+org,id(owner)])
  await q("insert into public.organization_members(organization_id,user_id,role,status) values($1,$2,'owner','active')",[id(org),id(owner)])
 }
 await q("insert into public.organization_members(organization_id,user_id,role,status) values($1,$2,'manager','active')",[id(10),id(3)])
 await q("insert into dwellio_private.payment_operators(user_id) values($1)",[id(3)])
 const snap=async()=>Promise.all(['public.profiles','auth.users','public.invoices','public.payments','public.tenant_service_subscriptions','dwellio_private.usage_statements','dwellio_private.usage_receipts','dwellio_private.meridian_reference_claims'].map(t=>q('select * from '+t)))
 const before=await snap()
 await db.exec(read('../phase11a.sql'))
 const today=(await q("select (now() at time zone 'Africa/Nairobi')::date::text d"))[0].d
 const end=(await q("select ((now() at time zone 'Africa/Nairobi')::date+interval '1 month')::date::text d"))[0].d
 await test('fresh migration offers no prices or invoices and the independent database gate defaults off',async()=>{
  await role('service_role')
  const c=await catalog(1,10);assert.deepEqual(c.plans,[]);assert.equal(c.invoice_enabled,false);assert.equal(c.can_issue_initial_invoice,false);assert.equal(c.account.status,'not_started')
  await reject(()=>issue(1,10,id(9),today),'PT503')
  await role('postgres')
  assert.equal((await q('select count(*)::int n from meridian_billing.subscriptions'))[0].n,0)
 })
 await test('only trusted database owner may publish offers; owner/admin catalog scope remains restricted',async()=>{
  for(const r of ['anon','authenticated','service_role']){
   await role(r);await reject(()=>offer(id(9)),'42501');await reject(()=>q('select * from meridian_billing.plan_offers'),'42501')
   await reject(()=>q('update dwellio_private.subscription_checkout_settings set initial_invoice_enabled=true'),'42501')
   if(r!=='service_role'){await reject(()=>catalog(1,10),'42501');await reject(()=>issue(1,10,id(9),today),'42501')}
  }
  await reject(()=>catalog(2,10),'PT403');await reject(()=>catalog(3,10),'PT403');await reject(()=>issue(2,10,id(9),today),'PT403')
  await role('postgres')
 })
 await test('only explicitly offered versions for Dwellio appear; no silent price publication or other product offers',async()=>{
  plan1=await publish('dwellio','standard',100)
  hidden=await publish('dwellio','hidden',200)
  await q("insert into meridian_billing.products(code,name) values('fixture_school','Fixture School')")
  otherPlan=await publish('fixture_school','standard',80)
  await offer(plan1);await offer(otherPlan)
  plan2=await publish('dwellio','standard',150)
  await role('service_role')
  const c=await catalog(1,10);assert.equal(c.plans.length,1);assert.equal(c.plans[0].id,plan1);assert.equal(c.plans[0].monthly_amount,100)
  await role('postgres')
 })
 await test('catalog changes preserve versioned price; database rejects stale date/hidden/cross-product offer and rolls back binding',async()=>{
  await offer(plan2)
  await reject(()=>offer(plan1,false),'PT409')
  await q('update dwellio_private.subscription_checkout_settings set initial_invoice_enabled=true')
  await role('service_role')
  const c=await catalog(1,10);assert.equal(c.plans[0].id,plan2);assert.equal(c.plans[0].monthly_amount,150);assert.equal(c.can_issue_initial_invoice,true)
  for(const p of [plan1,hidden,otherPlan])await reject(()=>issue(1,10,p,today),'PT409')
  await reject(()=>issue(1,10,plan2,'2000-01-01'),'PT409')
  await role('postgres')
  assert.equal((await q('select count(*)::int n from meridian_billing.subscriptions'))[0].n,0)
 })
 await test('first invoice uses exact approved price and Nairobi billing dates; same retry idempotent, no collection or activation',async()=>{
  await role('service_role')
  first=await issue(1,10,plan2,today)
  assert.equal(first.already_issued,false)
  assert.deepEqual(await issue(1,10,plan2,today),{invoice_id:first.invoice_id,already_issued:true})
  const c=await catalog(1,10)
  assert.equal(c.account.latest_invoice.id,first.invoice_id);assert.equal(c.account.current_period.amount,150);assert.equal(c.account.current_period.paid,0)
  assert.equal(c.account.current_period.period_start,today);assert.equal(c.account.current_period.period_end,end);assert.equal(c.account.has_paid_current_period,false)
  assert.equal(c.can_issue_initial_invoice,false)
  await reject(()=>issue(1,10,plan1,today),'PT409')
  await reject(()=>issue(1,10,plan2,'2000-01-01'),'PT409')
  assert.equal((await catalog(2,11)).account.latest_invoice,null)
  await role('postgres')
 })
 await test('withdrawing a plan preserves original invoice; no new invoices from withdrawn plans',async()=>{
  await offer(plan2,false)
  await role('service_role')
  assert.deepEqual((await catalog(1,10)).plans,[])
  assert.equal((await catalog(1,10)).account.current_period.amount,150)
  assert.deepEqual(await issue(1,10,plan2,today),{invoice_id:first.invoice_id,already_issued:true})
  await reject(()=>issue(2,11,plan2,today),'PT409')
  await role('postgres')
  assert.equal((await q('select count(*)::int n from meridian_billing.subscription_invoices'))[0].n,1)
  assert.equal((await q('select count(*)::int n from meridian_billing.payment_events'))[0].n,0)
  assert.deepEqual(await snap(),before)
 })
 console.log('TOTAL',passed,'PASSED')
}catch(e){console.error(e.message,e.code,e.detail,e.where,e.stack);process.exitCode=1}finally{await db.close()}
