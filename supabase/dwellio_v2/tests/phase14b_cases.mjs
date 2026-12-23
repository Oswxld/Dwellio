import assert from 'node:assert/strict'
export async function automationCases({db,read,id,q,rpc,role,test,reject,snap,today}){
 await role('postgres')
 const before=(await snap())[0]
 await db.exec(read('../phase14b.sql'))
 const login=async n=>{await role('authenticated');await q("select set_config('request.jwt.claim.sub',$1,false)",[id(n)])}
 const org=id(1500),owner=id(1)
 await q("insert into public.organizations(id,name,slug,created_by) values($1,'Monthly','monthly',$2)",[org,owner])
 await q("insert into public.organization_members(organization_id,user_id,role,status) values($1,$2,'owner','active')",[org,owner])
 await q("insert into public.properties(id,organization_id,name) values($1,$2,'Plaza')",[id(1501),org])
 const add=n=>q("insert into public.tenants(organization_id,full_name,phone,identification_type,identification_number) values($1,'Test','0712345678','national_id',$2)",[org,'NEW-'+n])
 const publish=n=>rpc('meridian_plan','publish','starter','Starter',n,null,'Monthly rate',true)
 let plan
 const issue=n=>rpc('subscription_issue_initial',owner,org,plan,today,n)
 await test('per-tenant plan snapshots the confirmed quote and rejects stale or empty totals',async()=>{
  await login(4)
  await reject(()=>publish(19),'PT400')
  plan=await publish(25)
  assert.ok((await rpc('meridian_dashboard','all','',0)).offers.find(o=>o.code==='starter').per_tenant)
  await role('service_role')
  await reject(()=>issue(null),'PT409')
  await role('postgres');await add(1);await add(2)
  await role('service_role')
  const quote=(await rpc('subscription_checkout_view',owner,org)).plans.find(p=>p.id===plan)
  assert.equal(quote.monthly_amount,50);assert.equal(quote.tenant_count,2)
  await reject(()=>issue(1),'PT409')
  const invoice=await issue(2)
  assert.equal(invoice.already_issued,false)
  await role('postgres');await add(3)
  assert.equal(Number((await q('select amount from meridian_billing.subscription_invoices where id=$1',[invoice.invoice_id]))[0].amount),50)
  await role('service_role');assert.equal((await issue(2)).already_issued,true)
 })
 await test('owner-only draft automation is optional, repeat safe and scoped to the current month',async()=>{
  const schedule=day=>rpc('billing_schedule',org,day)
  const run=()=>q('select dwellio_private.open_monthly_drafts() n')
  await login(2);await reject(()=>schedule(1),'PT403')
  await login(1);await reject(()=>run(),'42501');await reject(()=>schedule(32),'PT400')
  assert.equal((await schedule(null)).day,0)
  await schedule(1)
  await role('postgres');assert.equal((await run())[0].n,1);assert.equal((await run())[0].n,0)
  await login(1);assert.deepEqual(await schedule(0),{day:0,drafts:1})
  await role('postgres');assert.deepEqual((await snap())[0],before)
 })
}
