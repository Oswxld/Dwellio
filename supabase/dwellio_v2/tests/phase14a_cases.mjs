import assert from 'node:assert/strict'
export async function smsCases({db,read,id,q,rpc,role,test,reject,snap,today}){
 await role('postgres')
 await db.exec(`create or replace function public.can_manage_property(uuid) returns boolean language sql as 'select false';
  create or replace function public.is_org_admin(uuid) returns boolean language sql as 'select false';`)
 for(const path of ['../../invoice_sms_delivery.sql','../../move_out_sms_v1.sql','../phase14a.sql'])await db.exec(read(path))
 const login=async n=>{await role('authenticated');await q("select set_config('request.jwt.claim.sub',$1,false)",[id(n)])}
 const opts=(a=null,b=null)=>rpc('sms_options',id(10),a,b)
 const claim=(kind,source,env='production',actor=null)=>rpc('sms_claim',kind,source,env,actor)
 const work=()=>rpc('sms_work','production')
 const finish=(a,state)=>rpc('sms_finish',a.delivery,state,'FIXTURE','KES 0.60')
 const monthly=(env='production',n=1)=>claim('invoice',id(1403),env,id(n))
 const profiles=(await snap())[0]
 await test('SMS settings require the owner or admin and browser roles cannot submit messages',async()=>{
  for(const n of [2,3]){await login(n);await reject(()=>opts(true,true),'PT403')}
  await login(1)
  assert.deepEqual(await opts(),{receipts:false,reminders:false,accepted:0,uncertain:0,failed:0})
  await reject(()=>monthly(),'42501');await reject(()=>work(),'42501')
  await reject(()=>q('select * from dwellio_private.tenant_sms_log'),'42501')
  await role('postgres')
  await q('update dwellio_private.subscription_access_policies set enabled=false where organization_id=$1',[id(10)])
  await q('update public.invoices set due_date=$1,phone=$2 where id=$3',[today,'0711111111',id(1308)])
  const lease=(await q('select lease_id from public.invoices where id=$1',[id(1308)]))[0].lease_id
  await q("insert into public.billing_cycles(id,property_id,period_start,period_end,status,created_by) values($1,$2,current_date,current_date+30,'invoiced',$3)",[id(1401),id(20),id(1)])
  await q("insert into public.bill_drafts(id,billing_cycle_id,lease_id,unit_id,tenant_id,current_charges,total_payable) values($1,$2,$3,$4,$5,2500,2500)",[id(1402),id(1401),lease,id(1303),id(1304)])
  await q(`insert into public.invoices(id,bill_draft_id,lease_id,unit_id,tenant_id,invoice_number,invoice_type,billing_period_start,
    billing_period_end,current_charges,total_payable,outstanding_amount,phone)
    values($1,$2,$3,$4,$5,'INV-1403','regular',current_date,current_date+30,2500,2500,2500,'0711111111')`,[id(1403),id(1402),lease,id(1303),id(1304)])
  await role('service_role')
  await reject(()=>q("select public.claim_unified_invoice_sms_delivery($1,'production',$2)",[id(1403),id(1)]),'42501')
  assert.equal((await monthly()).claimed,false)
  await role('postgres');await q('update dwellio_private.tenant_sms_config set rate_kes=0.60')
  assert.match((await monthly()).reason,/paid subscription/)
  const invoice=(await rpc('subscription_account',id(1),id(10))).current_period
  await q("select meridian_billing.record_receipt($1,'SMS14PAID',$2,clock_timestamp(),$3,'FIXTURE')",[invoice.id,invoice.amount,id(3)])
  await role('service_role')
  assert.equal((await monthly('production',2)).claimed,false)
  assert.deepEqual(await work(),[])
 })
 let payment
 await test('only new rent receipts and unpaid invoices due today qualify, with fresh preferences',async()=>{
  await login(1);await opts(true,true)
  payment=(await q("select public.record_payment($1,1000,'cash','FIX-1404') id",[id(1304)]))[0].id
  await role('service_role')
  assert.deepEqual(await work(),[{kind:'receipt',source_id:payment},{kind:'reminder',source_id:id(1308)}])
  await login(1);await opts(true,false)
  await role('service_role');assert.equal((await claim('reminder',id(1308))).claimed,false)
  await login(1);await opts(true,true);await role('service_role')
  const a=await claim('receipt',payment)
  assert.equal(a.phone,'+254711111111');assert.match(a.message,/1000.00/);assert.ok(a.message.length<=160)
  await finish(a,'unknown');await finish(a,'accepted')
  assert.equal((await claim('receipt',payment)).claimed,false)
  const r=await claim('reminder',id(1308));assert.match(r.message,/6000.00/)
  await finish(r,'accepted')
  assert.deepEqual(await work(),[])
 })
 await test('monthly SMS shares the KSh 2 budget, keeps delivery status and prevents retries after acceptance',async()=>{
  const m=await monthly()
  assert.match(m.message,/INV-1403 total KSh 2500/);assert.ok(m.message.length<=160)
  await finish(m,'accepted')
  await login(1);const stats=await opts()
  assert.equal(stats.accepted,2);assert.equal(stats.uncertain,1)
  const next=(await q("select public.record_payment($1,100,'cash','FIX-1405') id",[id(1304)]))[0].id
  await role('service_role')
  assert.equal((await claim('receipt',next)).reason,'Monthly included SMS limit reached')
  assert.deepEqual(await work(),[])
  assert.equal((await monthly()).claimed,false)
  await role('postgres')
  assert.equal((await q('select status from public.invoice_sms_deliveries where invoice_id=$1',[id(1403)]))[0].status,'accepted')
  assert.equal(Number((await q('select sum(rate_kes) cost from dwellio_private.tenant_sms_log'))[0].cost),1.8)
  assert.deepEqual((await snap())[0],profiles)
 })

 await test('move-out summary is one segment, independent of sandbox budget and detailed inspection notes',async()=>{
  const lease=(await q('select lease_id from public.invoices where id=$1',[id(1308)]))[0].lease_id
  await q(`insert into public.move_out_inspections(id,lease_id,unit_id,tenant_id,organization_id)
    values($1,$2,$3,$4,$5)`,[id(1420),lease,id(1303),id(1304),id(10)])
  await q(`insert into public.invoices(id,lease_id,unit_id,tenant_id,invoice_number,invoice_type,billing_period_start,
    billing_period_end,current_charges,total_payable,outstanding_amount,phone)
    values($1,$2,$3,$4,'MOVE1421','move_out',current_date,current_date+1,100,100,100,'0711111111')`,[id(1421),lease,id(1303),id(1304)])
  await q(`insert into public.move_out_settlements(invoice_id,lease_id,inspection_id,arrears_total,inspection_total,
    deposit_held,deposit_applied,tenant_payable,deposit_refundable) values($1,$2,$3,0,100,500,100,0,400)`,[id(1421),lease,id(1420)])
  await role('service_role')
  const m=await claim('invoice',id(1421),'sandbox',id(1))
  assert.equal(m.claimed,true);assert.match(m.message,/Refundable deposit KSh 400.00/);assert.ok(m.message.length<=160)
  await finish(m,'accepted')
  await role('postgres')
  assert.equal((await q('select message_snapshot from public.move_out_sms_deliveries where invoice_id=$1',[id(1421)]))[0].message_snapshot,m.message)
 })
}
