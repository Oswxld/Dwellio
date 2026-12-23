import assert from 'node:assert/strict'

export async function revenueCases({db,read,id,q,rpc,role,test,reject,snap,today}){
 await role('postgres')
 await db.exec(read('../phase13b.sql'))
 const month=today.slice(0,7)+'-01'
 const login=async n=>{await role('authenticated');await q("select set_config('request.jwt.claim.sub',$1,false)",[id(n)])}
 const report=(m=month)=>rpc('meridian_revenue',m)
 const compare=(entries,filter='all',offset=0,m=month)=>rpc('meridian_compare',m,JSON.stringify(entries),filter,offset)
 const line=(reference,amount)=>({reference,amount})
 for(const [reference,value,time] of [['FEBEND',44.5,'2024-02-29T20:59:59Z'],['MARSTART',56.25,'2024-02-29T21:00:00Z'],['USAGE001',80.35,new Date().toISOString()]]){
  await q(`insert into dwellio_private.usage_receipts(organization_id,reference,amount,received_at,recorded_by,verification_reference)
   values($1,$2,$3,$4,$5,'FIXTURE')`,[id(10),reference,value,time,id(2)])
 }
 // A receipt on the last Nairobi day of January is reversed after local midnight.
 const earlier=(await q(`insert into meridian_billing.subscription_invoices
  (subscription_id,product_code,plan_version_id,period_start,period_end,amount,issued_by,issued_at)
  select a.subscription_id,'dwellio',p.id,'2023-01-15','2023-02-15',p.monthly_amount,$1,'2023-01-15T08:00:00Z'
  from dwellio_private.meridian_subscription_accounts a cross join meridian_billing.plan_versions p
  where a.organization_id=$2 and p.plan_code='fixture' and p.version=1 returning id`,[id(1),id(10)]))[0].id
 const paid=(await q("select meridian_billing.record_receipt($1,'JAN2023',500,'2023-01-31T20:59:59Z',$2,'FIXTURE') id",[earlier,id(1)]))[0].id
 await q("select meridian_billing.record_reversal($1,'FEB2023','2023-01-31T21:00:00Z',$2,'FIXTURE')",[paid,id(1)])
 const before=await snap()
 await test('anonymous, service, landlord, operator and disabled admin cannot view collections',async()=>{
  for(const r of ['anon','service_role']){
   await role(r);await reject(()=>report(),'42501');await reject(()=>compare([]),'42501')
  }
  for(const n of [1,2,3]){
   await login(n);await reject(()=>report(),'PT403');await reject(()=>compare([]),'PT403')
  }
  await login(4)
  await reject(()=>q('select * from dwellio_private.meridian_cash_entries'),'42501')
  await reject(()=>report('2024-02-02'),'PT400')
  await reject(()=>report('2099-01-01'),'PT400')
 })
 await test('cash ledger excludes rent and pending attempts, includes partial payments and subtracts a reversal once',async()=>{
  const {trend,plans,metrics}=await report()
  assert.equal(trend.length,6)
  assert.deepEqual(trend.at(-1),{month,subscriptions:2700,reversals:300,usage:80.35,net:2480.35,entries:9})
  assert.equal(metrics.as_of,today)
  assert.equal(metrics.active,2);assert.equal(metrics.monthly_value,1000)
  assert.equal(plans.reduce((n,p)=>n+p.active,0),metrics.active)
  assert.equal(plans.reduce((n,p)=>n+p.due,0),metrics.due)
  assert.ok(metrics.unpaid>0)
 })
 await test('Nairobi midnight, leap day, prior months and a zero month',async()=>{
  const {trend}=await report('2024-03-01')
  assert.equal(trend.at(-1).usage,56.25);assert.equal(trend.at(-2).usage,44.5)
  assert.equal(trend.at(-3).net,0)
  const d=await compare([line('marstart','56.25')],'exceptions',0,'2024-03-01')
  assert.equal(d.matched,1);assert.equal(d.exceptions,0);assert.equal(d.total,0)
 })
 await test('a later reversal leaves prior coverage intact and can produce a negative collection month',async()=>{
  const jan=await report('2023-01-01'),feb=await report('2023-02-01')
  assert.equal(jan.metrics.active,1);assert.equal(jan.metrics.monthly_value,500)
  assert.equal(jan.trend.at(-1).net,500);assert.equal(feb.trend.at(-1).net,-500)
  assert.equal((await compare([line('FEB2023','-500')],'all',0,'2023-02-01')).matched,1)
 })
 await test('manual statement comparison detects duplicates, missing entries and signed differences without posting',async()=>{
  const entries=[line(' FIXTURE702 ','500.00'),line('rev1350','-300'),line('USAGE001','80.36'),
   line('PART1350','200'),line('part1350','200'),line('UNKNOWN','5.12')]
  const out=await compare(entries)
  assert.equal(out.matched,2);assert.equal(out.exceptions,8)
  assert.equal(out.statement_net,685.48);assert.equal(out.ledger_net,2480.35)
  const status=r=>out.rows.find(x=>x.reference===r)?.status
  assert.equal(status('USAGE001'),'mismatch')
  assert.equal(status('PART1350'),'duplicate')
  assert.equal(status('UNKNOWN'),'statement_only')
  assert.equal(status('PAST1350'),'ledger_only')
  assert.equal(status('FIX-RENT-1308'),undefined)
  assert.equal((await compare(entries,'matched')).rows.length,2)
  assert.equal((await compare(entries,'exceptions',25)).rows.length,0)
  const exact=out.rows.filter(x=>x.amount!==null).map(x=>line(x.reference,String(x.amount)))
  assert.equal((await compare(exact)).exceptions,0)
  assert.ok(!JSON.stringify(out).match(/phone_number|provider_channel|verification_reference|payload/))
 })
 await test('malformed lines and oversize reports rejected with ledger unchanged',async()=>{
  for(const invalid of [line('ABCD','0'),line('ABCD','12.111'),line('BAD','12'),line('ABCD',3),{...line('ABCD','5'),phone:'x'}])
   await reject(()=>compare([invalid]),'PT400')
  await reject(()=>compare(Array(2001).fill(line('ABCD','1'))),'PT400')
  await reject(()=>compare([],'invalid'),'PT400')
  await role('postgres')
  assert.deepEqual(await snap(),before)
 })
}
