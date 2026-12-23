import assert from 'node:assert/strict'
export async function expenseCases({db,read,id,q,rpc,role,test,reject,snap,today}){
 await role('postgres')
 const before=await snap()
 await db.exec(read('../phase15a.sql'))
 const login=async n=>{await role('authenticated');await q("select set_config('request.jwt.claim.sub',$1,false)",[id(n)])}
 const jan='2024-01-01',feb='2024-02-01',mar='2024-03-01'
 const report=m=>rpc('expense_report',id(10),m)
 const action=(type,n,m,...rest)=>rpc('expense_action',id(10),type,id(n),m,...rest)
 const create=(prop=20,amount=15000)=>action('create',1600,jan,id(prop),'Caretaker','Staff',amount,'2024-01-31',true)
 const pay=(n,date='2024-02-02')=>action('pay',1600,jan,null,null,null,14500.50,null,null,id(n),date,'Transfer')
 const plaza=r=>r.properties.find(p=>p.id===id(20))
 await test('expense actions require active owner/admin and matching property',async()=>{
  await role('anon');await reject(()=>report(jan),'42501')
  for(const n of [2,3]){await login(n);await reject(()=>report(jan),'PT403');await reject(()=>create(),'PT403')}
  await login(1);await reject(()=>q('select * from dwellio_private.expenses'),'42501')
  await reject(()=>create(1307),'PT403')
  await reject(()=>create(20,0.001),'PT400')
  await reject(()=>create(20,-1),'PT400')
 })
 await test('recurrence clamps at month end, returns to original day and never creates cash',async()=>{
  await create();await create()
  assert.equal((await report(jan)).due.length,1)
  assert.equal((await report(feb)).due[0].due_on,'2024-02-29')
  assert.equal((await report('2025-02-01')).due[0].due_on,'2025-02-28')
  assert.equal((await report(mar)).due[0].due_on,'2024-03-31')
  assert.equal(plaza(await report(jan)).spent,0)
  assert.equal(plaza(await report(mar)).oldest,jan)
 })
 await test('one-time paid cost, late monthly payment, duplicate and future payment protection',async()=>{
  await action('create',1601,jan,id(20),'Roof','Repairs',2000,'2024-01-01',false,id(1602),jan,'Receipt')
  assert.equal((await report(feb)).due.length,1)
  await reject(()=>pay(1603,'2100-01-01'),'PT400')
  await pay(1603);await pay(1603);await reject(()=>pay(1604),'PT409')
  assert.equal(plaza(await report(jan)).spent,2000)
  assert.equal(plaza(await report(feb)).spent,14500.5)
  assert.equal(plaza(await report(mar)).oldest,feb)
  assert.equal(plaza(await report(feb)).net,plaza(await report(feb)).gross-plaza(await report(feb)).reversed-14500.5)
  assert.equal((await report(jan)).due.find(x=>x.id===id(1600)).actual,14500.5)
 })
 await test('stop preserves prior months, void retains history, corrected payment restores cash total',async()=>{
  await reject(()=>action('stop',1600,jan),'PT409')
  await action('stop',1600,mar)
  assert.equal((await report(mar)).due.length,0)
  assert.equal((await report(feb)).due.length,1)
  await action('void',1600,jan,null,null,null,null,null,null,id(1603),null,'Wrong date')
  assert.equal(plaza(await report(feb)).spent,0)
  assert.equal(plaza(await report(mar)).oldest,jan)
  assert.equal((await report(feb)).payments[0].reason,'Wrong date')
  await pay(1604,jan)
  assert.equal(plaza(await report(jan)).spent,16500.5)
 })
 await test('same receipt and reversal totals as dashboard without changing existing ledger',async()=>{
  const month=today.slice(0,7)+'-01'
  const r=await report(month)
  await role('postgres')
  const d=await rpc('financial_dashboard',id(1),id(10),month)
  assert.ok(d.cash_received>0)
  assert.equal(r.properties.reduce((s,p)=>s+p.gross,r.unassigned),d.cash_received)
  assert.equal(r.properties.reduce((s,p)=>s+p.reversed,0),d.cash_reversed)
  assert.deepEqual(await snap(),before)
 })
}
