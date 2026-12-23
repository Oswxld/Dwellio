import assert from 'node:assert/strict'
export async function annualCases({db,read,id,q,rpc,role,test,reject,snap,today}){
 await role('postgres')
 await db.exec(read('../phase15b.sql'))
 const before=await snap()
 const login=async n=>{await role('authenticated');await q("select set_config('request.jwt.claim.sub',$1,false)",[id(n)])}
 const year=Number(today.slice(0,4))
 const annual=(y,p=null)=>rpc('annual_cash',id(10),y,p)
 await test('annual report rejects anonymous, manager, other organization, foreign property and future requests',async()=>{
  await role('anon');await reject(()=>annual(year),'42501')
  for(const n of [2,3]){await login(n);await reject(()=>annual(year),'PT403')}
  await login(1)
  await reject(()=>annual(year,id(1307)),'PT403')
  await reject(()=>annual(year+1),'PT400')
 })
 await test('annual categories include corrections once, ignore voids and unpaid months, isolate property',async()=>{
  const r=await annual(2024,id(20))
  assert.equal(r.months.length,12)
  assert.equal(r.months[0].spent,16500.5)
  assert.equal(r.months[1].spent,0)
  assert.equal(r.totals.spent,16500.5)
  assert.deepEqual(r.categories,[{category:'Staff',spent:14500.5},{category:'Repairs',spent:2000}])
  assert.equal((await annual(2024,id(1300))).totals.spent,0)
 })
 await test('monthly and year-to-date reports reconcile by property and portfolio, including unassigned receipts',async()=>{
  for(const property of [null,id(20)]){
   const report=await annual(year,property)
   assert.equal(report.through,today)
   assert.equal(report.months.length,Number(today.slice(5,7)))
   for(const m of report.months){
    const r=await rpc('expense_report',id(10),m.period)
    const scope=r.properties.filter(p=>!property||p.id===property)
    const unassigned=property?0:r.unassigned
    assert.equal(m.unassigned,unassigned)
    for(const k of ['gross','reversed','spent','net']){
     const sum=scope.reduce((s,p)=>s+p[k],k==='gross'||k==='net'?unassigned:0)
     assert.equal(m[k],Number(sum.toFixed(2)))
    }
   }
   assert.equal(report.totals.net,Number(report.months.reduce((s,m)=>s+m.net,0).toFixed(2)))
  }
  await role('postgres')
  assert.deepEqual(await snap(),before)
 })
}
