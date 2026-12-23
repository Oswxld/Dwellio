import assert from 'node:assert/strict'
export async function renewalCases({db,read,id,q,invoke,core,rpc,role,test,reject,today,plan,fp,first,view,response}){
 await role('postgres')
 await db.exec(read('../phase12a.sql'))
 const historical=async(org,days)=>{
  await q('insert into public.organizations(id,name,slug,created_by) values($1,$2,$3,$4)',[id(org),'Fixture '+org,'fixture-'+org,id(1)])
  await q("insert into public.organization_members(organization_id,user_id,role,status) values($1,$2,'owner','active')",[id(org),id(1)])
  const sid=await invoke('dwellio_private.ensure_meridian_subscription',[id(1),id(org)])
  const dates=(await q("select ($1::date-$2::int)::text start,($1::date-$2::int+30)::text finish",[today,days]))[0]
  return core('issue_invoice',sid,plan,dates.start,dates.finish,id(1))
 }
 const paid=await historical(15,40),partial=await historical(16,30),empty=await historical(17,30)
 const delayed=await historical(18,1),late=await historical(19,31)
 for(const [invoice,amount,ref] of [[paid,500,'OLDPAID'],[partial,200,'PARTIAL']]){
  await q("select meridian_billing.record_receipt($1,$2,$3,clock_timestamp(),$4,'FIXTURE')",[invoice,ref,amount,id(3)])
 }
 const renew=(org=15,previous=paid,p=plan,date=today,actor=1)=>rpc('subscription_renew',id(actor),id(org),previous,p,date)
 const recheck=(org,a,actor=1)=>rpc('subscription_recheck_work',id(actor),id(org),a)
 await test('renewal is off by default and direct browser roles cannot issue or recheck',async()=>{
  assert.equal((await view(1,15)).can_renew,false)
  await reject(()=>renew(),'PT503')
  for(const r of ['anon','authenticated']){
   await role(r);await reject(()=>renew(),'42501');await reject(()=>recheck(15,id(901)),'42501')
   await reject(()=>view(1,15),'42501')
  }
  await role('postgres');await q('update dwellio_private.subscription_checkout_settings set renewal_enabled=true')
 })
 await test('active, partial, cross-organization, stale dates and withdrawn offers are rejected',async()=>{
  await role('service_role')
  await reject(()=>renew(10,first),'PT409')
  assert.equal((await view(1,16)).renewal_review,true)
  await reject(()=>renew(16,partial),'PT409')
  await reject(()=>renew(15,partial),'PT404')
  await reject(()=>renew(15,paid,plan,today,2),'PT403')
  await reject(()=>renew(15,paid,plan,'2001-01-01'),'PT409')
  await role('postgres');await core('set_plan_offer',plan,false,id(3))
  await reject(()=>renew(),'PT409')
  await core('set_plan_offer',plan,true,id(3))
 })
 await test('manual renewal starts today once, preserves old receipts and requires separate payment',async()=>{
  await role('service_role')
  const old=await view(1,15)
  assert.equal(old.can_renew,true);assert.equal(old.account.status,'expired')
  const fresh=await renew()
  assert.equal(fresh.already_issued,false)
  assert.deepEqual(await renew(),{...fresh,already_issued:true})
  await reject(()=>renew(15,paid,fp),'PT409')
  const now=await view(1,15)
  assert.equal(now.can_renew,false);assert.equal(now.account.current_period.period_start,today)
  assert.equal(now.account.current_period.period_end,old.proposed_end)
  assert.equal(now.account.has_paid_current_period,false);assert.equal(now.checkout.state,'ready')
  assert.equal((await view(1,17)).can_renew,true)
  assert.equal((await renew(17,empty)).already_issued,false)
  await role('postgres')
  assert.equal(Number(await core('invoice_paid',paid)),500)
  assert.equal((await q('select count(*)::int n from dwellio_private.subscription_payment_attempts where invoice_id=$1',[fresh.invoice_id]))[0].n,0)
 })
 await test('renewal checkout claims exactly once and uses the new invoice balance',async()=>{
  await role('service_role')
  const v=await view(1,15),invoice=v.account.current_period.id
  const pay=(target,amount)=>rpc('subscription_start_checkout',id(1),id(15),target,'254712345678',id(1210),amount)
  await reject(()=>pay(paid,500),'PT409')
  await reject(()=>pay(invoice,499),'PT409')
  const r=await pay(invoice,500)
  assert.equal(r.claim.invoice_id,invoice);assert.equal(r.claim.amount,500)
  assert.equal((await pay(invoice,500)).claim,null)
  assert.equal((await view(1,15)).checkout.state,'pending')
  await role('postgres')
 })
 for(const [org,invoice,outcome] of [[18,delayed,'confirmed'],[19,late,'needs_review']]){
  await test('delayed signed payment for organization '+org+' becomes '+outcome,async()=>{
   await role('postgres')
   const n=910+org,evt='evt-'+org,ref='FIXTURE'+n
   const a=(await q(`insert into dwellio_private.subscription_payment_attempts
    (organization_id,subscription_id,invoice_id,destination_id,requested_by,request_key,account_reference,phone_number,amount,
     destination_type,shortcode,destination_account_number,provider_channel_id,provider_account_id,provider_transaction_id,status,created_at)
    select $1,i.subscription_id,i.id,d.id,$3,$4,$5,'254712345678',500,d.destination_type,d.shortcode,d.account_number,
     d.provider_channel_id,d.provider_account_id,$6,'pending',(i.period_start+time '13:00') at time zone 'Africa/Nairobi'
    from meridian_billing.subscription_invoices i cross join dwellio_private.meridian_subscription_destinations d
    where i.id=$2 and d.active returning *`,[id(org),invoice,id(1),id(n+100),'MS12345678'+org,id(n)]))[0]
   const tx={...response(a,n),receipt:ref,resultCode:'0'}
   const payload={event:'transaction.updated',event_type:'transaction.success',livemode:true,transaction:{
    id:id(n),type:'STK',status:'SUCCESS',amount:500,currency:'KES',tenant_id:a.provider_account_id,channel_id:a.provider_channel_id,
    external_reference:a.account_reference,phone_number:a.phone_number,mpesa_receipt:ref,result_code:'0'}}
   await role('service_role')
   assert.equal(await recheck(org,a.id),null)
   await rpc('subscription_ingest_event',evt,id(n),'live',payload.event_type,payload,'b'.repeat(64))
   assert.equal(await recheck(15,a.id),null)
   await reject(()=>recheck(org,a.id,2),'PT403')
   assert.equal((await view(1,org)).can_recheck,true)
   assert.deepEqual(await recheck(org,a.id),{event_id:evt,transaction_id:id(n)})
   if(org===19)await reject(()=>renew(19,late),'PT409')
   assert.equal((await rpc('subscription_settle_event',evt,{...tx,status:'PROCESSING'})).outcome,'awaiting_provider')
   assert.equal((await rpc('subscription_settle_event',evt,tx)).outcome,outcome)
   assert.equal((await rpc('subscription_settle_event',evt,tx)).outcome,'no_work')
   assert.equal(await recheck(org,a.id),null)
   const v=await view(1,org)
   assert.equal(v.account.has_paid_current_period,org===18);assert.equal(v.can_renew,false);assert.equal(v.can_recheck,false)
   assert.equal(v.checkout.state,org===18?'paid':'review')
  })
 }
}
