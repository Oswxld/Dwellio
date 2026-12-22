import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
const read = file => readFileSync(new URL(file,import.meta.url),'utf8');
const id = n => '00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const token=n=>n.toString(16).padStart(64,'0');
const hash='$argon2id$v=19$m=19456,t=2,p=1$'+'A'.repeat(22)+'$'+'B'.repeat(43);
const hash2='$argon2id$v=19$m=19456,t=2,p=1$'+'A'.repeat(22)+'$'+'C'.repeat(43);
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
async function login(account,n) {
  const a=(await rpc('begin_login',[account.organization_code,account.username])).credential;
  await rpc('issue_session',[a.tenant_id,a.organization_id,a.credential_version,token(n)]);
  return a;
}
async function change(n,m) {
  const proof=await rpc('begin_password_change',[token(n)]);
  await rpc('change_password',[token(n),proof.credential_version,hash2,token(m)]);
}
let A,B,routeA,routeB,attemptA,testRoute,liveChannel=id(901),providerAccount=id(900);
const requestRoute=(actor,property,mode='live',type='PAYBILL',shortcode='123456',account='RENT001')=>
 rpc('request_palpluss_route',[id(actor),id(property),mode,type,shortcode,account]);
const approve=(route,channel=liveChannel,account=providerAccount,type='PAYBILL',shortcode='123456',number='RENT001',evidence='FIXTURE-OWNERSHIP')=>
 rpc('approve_palpluss_route',[route.route_id,channel,account,type,shortcode,number,evidence]);
const reserve=(tok,invoice,amount,phone,key,mode='live')=>rpc('reserve_palpluss_attempt',[token(tok),id(invoice),amount,phone,id(key),mode]);
const payload={event:"transaction.updated",event_type:"transaction.success",transaction:{id:id(950),type:"STK",status:"SUCCESS",amount:1500,currency:"KES",phone_number:"254712345678",mpesa_receipt:"FIXTURE123"}};
const inbox=(eventId,mode='live',data=payload,digest='a'.repeat(64))=>rpc('ingest_palpluss_webhook',[eventId,id(950),mode,"transaction.success",data,digest]);
try {
 await db.exec(read('./baseline.sql'));
 await db.exec('alter table auth.users add column email_confirmed_at timestamptz default now()');
 for(let n of [1,2,3]){await run('insert into auth.users(id,email) values($1,$2)',[id(n),'fixture'+n+'@example.test']);await run('insert into public.profiles(id,full_name) values($1,$2)',[id(n),'Fixture '+n]);}
 await db.exec(read('./phase04_fixture.sql'));await db.exec(read('./phase05_fixture.sql'));
 for(const p of ['02','03','04','05'])await db.exec(read('../phase'+p+'.sql'));
 await seed(1,10,50,60,70,[40]);await seed(2,11,51,61,71,[41]);
 await run("insert into public.organization_members(organization_id,user_id,role,status) values($1,$2,'manager','active')",[id(10),id(3)]);
 const profiles=await q('select * from public.profiles order by id');
 const auth=await q('select * from auth.users order by id');
 await test('phase06a adds private payment foundation without changing profiles or financial ledger',async()=>{
   await db.exec(read('../phase06a.sql'));
   assert.deepEqual(await q('select * from public.profiles order by id'),profiles);
   assert.equal((await one('select count(*)::int n from public.payments')).n,0);
 });
 await test('browser roles cannot approve destinations, create intents or inject callbacks',async()=>{
   for(const r of ['anon','authenticated']){
     await role(r);
     await reject(()=>requestRoute(1,50),'42501');
     await reject(()=>approve({route_id:id(910)}),'42501');
     await reject(()=>reserve(1,100,100,'0712345678',801),'42501');
     await reject(()=>inbox('forged'),'42501');
     await reject(()=>q('select * from dwellio_private.palpluss_webhook_inbox'),'42501');
   }
 });
 await role('service_role');A=await onboard(1,10,40,'james');B=await onboard(2,11,41,'james');
 await login(A,1);await change(1,2);await login(B,3);await change(3,4);
 await rpc('tenant_respond_lease',[token(2),A.lease_id,'accept']);await rpc('tenant_respond_lease',[token(4),B.lease_id,'accept']);
 await role('postgres');
 async function invoice(n,acct,unit){
   await run("insert into public.invoices(id,lease_id,unit_id,tenant_id,invoice_number,invoice_type,billing_period_start,billing_period_end,current_charges,total_payable,outstanding_amount) values($1,$2,$3,$4,$5,'regular','2026-12-01','2026-12-31',1500,1500,1500)",[id(n),acct.lease_id,id(unit),acct.tenant_id,'FIX-'+n]);
   await run("insert into public.invoice_lines(invoice_id,line_type,description,amount,is_receivable) values($1,'rent','Rent',1500,true)",[id(n)]);
 }
 await invoice(100,A,40);await invoice(101,B,41);await role('service_role');
 await test('only owner/admin can request own destination; no unverified fallback',async()=>{
   await reject(()=>requestRoute(1,51),'PT403');
   await reject(()=>requestRoute(3,50),'PT403');
   await reject(()=>requestRoute(1,50,'live','PAYBILL','123456',null),'PT400');
   routeA=await requestRoute(1,50);
   assert.equal(routeA.status,'pending');
   await reject(()=>reserve(2,100,100,'0712345678',801),'PT409');
 });
 await test('live approval requires matching verification and explicit provider channel/account',async()=>{
   await reject(()=>approve(routeA,null,providerAccount),'PT400');
   await reject(()=>approve(routeA,liveChannel,providerAccount,'PAYBILL','987654'),'PT400');
   assert.equal((await approve(routeA)).status,'approved');
   routeB=await requestRoute(2,51,'live','TILL_NUMBER','345678',null);
   await reject(()=>approve(routeB,liveChannel,providerAccount,'TILL_NUMBER','345678',null),'PT409');
   assert.equal((await approve(routeB,id(902),providerAccount,'TILL_NUMBER','345678',null)).status,'approved');
 });
 await test('same receiving account cannot be approved across orgs under another provider channel ID',async()=>{
   const duplicate=await requestRoute(2,51);
   await reject(()=>approve(duplicate,id(904)),'PT409');
 });
 await test('test route never stores live channel and does not unlock live checkout on another mode',async()=>{
   testRoute=await requestRoute(1,50,'test');
   await reject(()=>approve(testRoute,liveChannel,providerAccount),'PT400');
   assert.equal((await approve(testRoute,null,null)).status,'approved');
 });
 await test('intent derives tenant, property, and route from session invoice; rejects foreign invoice and excessive amount',async()=>{
   await reject(()=>reserve(2,101,500,'0712345678',800),'PT404');
   await reject(()=>reserve(2,100,1501,'0712345678',801),'PT409');
   await reject(()=>reserve(2,100,500,'12345',801),'PT400');
   attemptA=await reserve(2,100,500,'+254712345678',801);
   assert.equal(attemptA.status,'reserved');assert.equal(attemptA.created,true);
   await role('postgres');
   const a=await one('select tenant_id,property_id,organization_id,provider_channel_id,phone_number,amount,mode,shortcode,account_reference from dwellio_private.palpluss_attempts where id=$1',[attemptA.attempt_id]);
   assert.deepEqual({tenant:a.tenant_id,property:a.property_id,org:a.organization_id,channel:a.provider_channel_id,phone:a.phone_number,amount:a.amount,mode:a.mode,shortcode:a.shortcode},
    {tenant:A.tenant_id,property:id(50),org:id(10),channel:liveChannel,phone:'254712345678',amount:500,mode:'live',shortcode:'123456'});
   assert.match(a.account_reference,/^DW[0-9A-F]{10}$/);
   await role('service_role');
 });
 await test('same idempotency key returns original intent, conflicting reuse and another active prompt blocked',async()=>{
   const replay=await reserve(2,100,500,'0712345678',801);assert.equal(replay.attempt_id,attemptA.attempt_id);assert.equal(replay.created,false);
   await reject(()=>reserve(2,100,501,'0712345678',801),'PT409');
   await reject(()=>reserve(2,100,500,'0712345678',802),'PT409');
   const b=await reserve(4,101,500,'0712345679',801);assert.equal(b.created,true);
 });
 await test('cannot switch an approved destination while unresolved attempt exists; original snapshot remains',async()=>{
   const next=await requestRoute(1,50,'live','PAYBILL','999999','NEWRENT');
   await reject(()=>approve(next,id(903),providerAccount,'PAYBILL','999999','NEWRENT'),'PT409');
   await role('postgres');assert.equal((await one('select status from dwellio_private.palpluss_routes where id=$1',[routeA.route_id])).status,'approved');
   await role('service_role');
 });
 await test('test intent has independent mode, never carries live channel',async()=>{
   const testAttempt=await reserve(2,100,500,'0712345678',801,'test');assert.equal(testAttempt.created,true);
   await role('postgres');
   const a=await one('select mode,provider_channel_id from dwellio_private.palpluss_attempts where id=$1',[testAttempt.attempt_id]);
   assert.deepEqual(a,{mode:'test',provider_channel_id:null});await role('service_role');
 });
 await test('signed-ingest RPC stores event idempotently, rejects conflicting digest and cross-mode evidence',async()=>{
   assert.deepEqual(await inbox('event1'),{accepted:true,duplicate:false});
   assert.deepEqual(await inbox('event1'),{accepted:true,duplicate:true});
   await reject(()=>inbox('event1','live',payload,'b'.repeat(64)),'PT409');
   await reject(()=>inbox('event2','live',{...payload,livemode:false}),'PT400');
   await reject(()=>inbox('event2','test',payload),'PT400');
   assert.equal((await inbox('event2','test',{...payload,livemode:false})).accepted,true);
 });
 await test('callback/intent does not post payments, allocate invoices, or touch Auth/profiles',async()=>{
   await role('postgres');
   assert.equal((await one('select count(*)::int n from public.payments')).n,0);
   assert.equal((await one('select count(*)::int n from public.payment_allocations')).n,0);
   assert.equal(Number((await one('select outstanding_amount from public.invoices where id=$1',[id(100)])).outstanding_amount),1500);
   assert.deepEqual(await q('select * from public.profiles order by id'),profiles);
   assert.deepEqual(await q('select * from auth.users order by id'),auth);
 });
 console.log('TOTAL',passed,'PASSED');
}catch(e){console.error('FAIL',e.message,e.code,e.detail,e.where);process.exitCode=1;}finally{await db.close()}
