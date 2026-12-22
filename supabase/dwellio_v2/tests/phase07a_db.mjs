import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
const read = file => readFileSync(new URL(file,import.meta.url),'utf8');
const id = n => '00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const hash='$argon2id$v=19$m=19456,t=2,p=1$'+'A'.repeat(22)+'$'+'B'.repeat(43);
const q=async(s,a=[])=>(await db.query(s,a)).rows;
const one=async(s,a=[])=>(await q(s,a))[0];
const run=(s,a=[])=>db.query(s,a);
const rpc=async(name,args)=>(await one('select public.dwellio_v2_'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') as data',args)).data;
const role=async name=>{await db.exec('reset role');if(name!=='postgres')await db.exec('set role '+name)};
const reject=(f,code)=>assert.rejects(f,e=>e.code===code);
let passed=0;
const test=async(name,f)=>{await f();console.log('PASS',name);passed++};
const contact={full_name:'Fixture Contact',relationship:'Sibling',phone:'0700000001'};
const person={full_name:'Fixture Tenant',email:'',phone:'0700000000',identification_type:'national_id',identification_number:'FIX123',date_of_birth:''};
const lease=(unit,dates={})=>({unit_id:id(unit),start_date:'2020-01-01',end_date:'2099-01-01',rent_amount:15000,deposit_amount:15000,due_day:5,grace_period_days:3,billing_frequency:'monthly',notes:'Fixture note',...dates});
const onboard=(owner,org,unit,username,personOverrides={},leaseOverrides={},passwordHash=hash)=>rpc('admin_onboard_tenant',[id(owner),id(org),{...person,...personOverrides},contact,lease(unit,leaseOverrides),username,passwordHash]);
async function seed(owner,org,property,building,floor,units){
  await run('insert into public.organizations(id,name,slug,created_by) values($1,$2,$3,$4)',[id(org),'Fixture Org '+org,'fixture-'+org,id(owner)]);
  await run("insert into public.organization_members(organization_id,user_id,role,status) values($1,$2,'owner','active')",[id(org),id(owner)]);
  await run('insert into public.properties(id,organization_id,name) values($1,$2,$3)',[id(property),id(org),'Fixture Property '+org]);
  await run('insert into public.buildings(id,property_id,name) values($1,$2,$3)',[id(building),id(property),'Fixture Building']);
  await run('insert into public.floors(id,building_id,name,floor_number) values($1,$2,$3,1)',[id(floor),id(building),'Fixture Floor']);
  for(const unit of units)await run('insert into public.units(id,floor_id,property_id,name,"position") values($1,$2,$3,$4,$5)',[id(unit),id(floor),id(property),'U'+unit,unit]);
}
let A,B,routeA,routeB,testRoute,liveChannel=id(901),providerAccount=id(900);
const requestRoute=(actor,property,mode='live',type='PAYBILL',shortcode='123456',account='RENT001')=>
 rpc('request_palpluss_route',[id(actor),id(property),mode,type,shortcode,account]);
const approve=(route,channel=liveChannel,account=providerAccount,type='PAYBILL',shortcode='123456',number='RENT001',evidence='FIXTURE-OWNERSHIP')=>
 rpc('approve_palpluss_route',[route.route_id,channel,account,type,shortcode,number,evidence]);
try {
 await db.exec(read('./baseline.sql'));
 await db.exec('alter table auth.users add column email_confirmed_at timestamptz default now()');
 for(let n of [1,2,3]){await run('insert into auth.users(id,email) values($1,$2)',[id(n),'fixture'+n+'@example.test']);await run('insert into public.profiles(id,full_name) values($1,$2)',[id(n),'Fixture '+n]);}
 await db.exec(read('./phase04_fixture.sql'));await db.exec(read('./phase05_fixture.sql'));
 for(const p of ['02','03','04','05'])await db.exec(read('../phase'+p+'.sql'));
 await seed(1,10,50,60,70,[40]);await seed(2,11,51,61,71,[41]);
 await run("insert into public.organization_members(organization_id,user_id,role,status) values($1,$2,'manager','active')",[id(10),id(3)]);

 await db.exec(read('../phase06a.sql'));await db.exec(read('../phase06b1.sql'));await db.exec(read('../phase06b2.sql'));await db.exec(read('../phase06c.sql'));
 await run('insert into dwellio_private.payment_operators(user_id) values($1)',[id(3)]);
 await db.exec(read('../phase07a.sql'));
 await role('service_role');
 A=await onboard(1,10,40,'fixture-a');B=await onboard(2,11,41,'fixture-b');
 routeA=await requestRoute(1,50);await approve(routeA);
 routeB=await requestRoute(2,51,'live','TILL_NUMBER','345678',null);
 await approve(routeB,id(902),providerAccount,'TILL_NUMBER','345678',null);
 testRoute=await requestRoute(1,50,'test');await approve(testRoute,null,null);
 await role('postgres');
 async function invoice(n,acct,unit){
   await run("insert into public.invoices(id,lease_id,unit_id,tenant_id,invoice_number,invoice_type,billing_period_start,billing_period_end,current_charges,total_payable,outstanding_amount) values($1,$2,$3,$4,$5,'regular','2025-12-01','2025-12-31',1500,1500,1500)",[id(n),acct.lease_id,id(unit),acct.tenant_id,'FIX-'+n]);
   await run("insert into public.invoice_lines(invoice_id,line_type,description,amount,is_receivable) values($1,'rent','Rent',1500,true)",[id(n)]);
 }
 await invoice(100,A,40);await invoice(101,B,41);
 const attempt=async (n,tx,org,property,acct,invoice,route,mode,status)=>{
  await run(`insert into dwellio_private.palpluss_attempts(id,organization_id,property_id,tenant_id,authorized_session_id,authorized_credential_version,route_id,mode,request_key,account_reference,phone_number,amount,destination_type,shortcode,destination_account_number,provider_channel_id,provider_account_id,provider_transaction_id,status)
  select $1,$2,$3,$4,$5,$5,r.id,r.mode,$6,$7,'254712345678',1500,r.destination_type,r.shortcode,r.account_number,r.provider_channel_id,r.provider_account_id,$8,$9 from dwellio_private.palpluss_routes r where r.id=$10`,[id(n),id(org),id(property),acct.tenant_id,id(invoice),id(n+1000),'DW'+n.toString(16).toUpperCase().padStart(10,'0'),tx===null?null:id(tx),status,route.route_id]);
 };
 await attempt(200,950,10,50,A,100,routeA,'live','failed');
 await attempt(201,951,11,51,B,101,routeB,'live','failed');
 await attempt(202,952,10,50,A,100,testRoute,'test','failed');
 await attempt(203,953,10,50,A,100,routeA,'live','pending');
 await attempt(204,null,10,50,A,100,routeA,'live','failed');
 const before={invoices:await q('select * from public.invoices order by id'),payments:await q('select * from public.payments'),profiles:await q('select * from public.profiles order by id'),auth:await q('select * from auth.users order by id')};
 await role('service_role');
 const entry=(n,tx,amount,category='charge',createdAt='2025-11-30T21:00:00Z',entryType=category==='charge'?'STK_FEE':'STK_FEE_REFUND')=>({id:id(n),transactionId:tx===null?null:id(tx),wallet:'service',category,direction:category==='charge'?'DEBIT':'CREDIT',amount,entryType,currency:'KES',createdAt});
 const imp=(actor,entries)=>rpc('import_usage_page',[id(actor),JSON.stringify(entries)]);
 const preview=(actor,org,month='2025-12-01')=>rpc('usage_preview',[id(actor),id(org),month]);
 const review=actor=>rpc('usage_review',[id(actor)]);
 const charge=entry(701,950,2.75), other=entry(702,951,4.2);
 await test('wallet tables and service RPCs inaccessible to browsers',async()=>{
  for(const r of ['anon','authenticated']){await role(r);await reject(()=>imp(3,[charge]),'42501');await reject(()=>preview(1,10),'42501');await reject(()=>review(3),'42501');await reject(()=>q('select * from dwellio_private.palpluss_usage_events'),'42501');}
  await role('service_role');await reject(()=>q('select * from dwellio_private.palpluss_usage_events'),'42501');
 });
 await test('only operators import/review, only authorized organization owners see their preview',async()=>{
  await reject(()=>imp(1,[charge]),'PT403');await reject(()=>review(1),'PT403');await reject(()=>preview(2,10),'PT403');await reject(()=>preview(3,10),'PT403');await reject(()=>preview(1,10,'2025-12-02'),'PT400');
 });
 await test('exact fee amount, Nairobi calendar and cross-landlord isolation',async()=>{
  assert.deepEqual(await imp(3,[charge,other]),{imported:2,duplicates:0});
  assert.equal((await preview(1,10)).net,2.75);assert.equal((await preview(2,11)).net,4.2);
  assert.equal((await preview(1,10,'2025-11-01')).net,0);
 });
 await test('duplicate fee evidence no-op; conflicting replay rolls back whole page',async()=>{
  assert.deepEqual(await imp(3,[charge]),{imported:0,duplicates:1});
  await reject(()=>imp(3,[entry(700,950,1),{...charge,amount:3.75}]),'PT409');
  assert.equal((await preview(1,10)).net,2.75);
 });
 await test('refund is a separate credit in its actual month, without rewriting old charges',async()=>{
  await imp(3,[entry(703,950,1.25,'refund','2025-12-31T21:00:00Z')]);
  const dec=await preview(1,10),jan=await preview(1,10,'2026-01-01');
  assert.equal(dec.net,2.75);assert.equal(jan.net,-1.25);assert.equal(jan.refunds,1.25);
 });
 await test('unmatched and pending evidence held, test fees excluded',async()=>{
  await imp(3,[entry(704,952,5),entry(705,953,6),entry(706,954,7),entry(707,null,8)]);
  let r=await review(3);assert.equal(r.counts.non_live,1);assert.equal(r.counts.attempt_review,1);assert.equal(r.counts.unmatched,2);assert.equal((await preview(1,10)).net,2.75);
  await role('postgres');await run("update dwellio_private.palpluss_attempts set status='failed' where id=$1",[id(203)]);await run('update dwellio_private.palpluss_attempts set provider_transaction_id=$1 where id=$2',[id(954),id(204)]);await role('service_role');
  assert.equal((await preview(1,10)).net,15.75);
 });
 await test('refund before charge and excess refund are never taken as available credit',async()=>{
  await imp(3,[entry(708,951,5,'refund')]);assert.equal((await preview(2,11)).net,0);assert.equal((await review(3)).counts.refund_without_charge,2);
  await imp(3,[entry(709,951,1)]);assert.equal((await preview(2,11)).net,.2);
 });
 await test('unknown charge types quarantined; invalid money or direction rejected',async()=>{
  await imp(3,[entry(710,951,1,'charge','2025-12-01T00:00:00Z','B2C_FEE')]);
  assert.equal((await preview(2,11)).net,0);assert.equal((await review(3)).counts.unknown_charge_type,4);
  await reject(()=>imp(3,[entry(711,950,1.234)]),'PT400');
  await reject(()=>imp(3,[{...entry(711,950,1),direction:'CREDIT'}]),'PT400');
  await reject(()=>imp(3,[{...entry(711,950,1),wallet:'b2c'}]),'PT400');
 });
 await test('rent ledger, profiles and Auth remain exactly unchanged',async()=>{
  await role('postgres');assert.deepEqual(await q('select * from public.invoices order by id'),before.invoices);assert.deepEqual(await q('select * from public.payments'),before.payments);assert.deepEqual(await q('select * from public.profiles order by id'),before.profiles);assert.deepEqual(await q('select * from auth.users order by id'),before.auth);
 });
 console.log('TOTAL',passed,'PASSED');
}catch(e){console.error('FAIL',e.message,e.code,e.detail,e.where,e.stack);process.exitCode=1;}finally{await db.close()}
