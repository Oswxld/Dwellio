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
const oldReserve=(tok,invoice,amount,phone,key,mode='live')=>rpc('reserve_palpluss_attempt',[token(tok),id(invoice),amount,phone,id(key),mode]);
const reserve=async(tok,property,amount,phone,key,mode='live')=>{
 const proof=await rpc('begin_palpluss_payment',[token(tok)]);
 assert.equal(proof.allowed,true);
 return rpc('reserve_palpluss_rent',[token(tok),proof.credential_version,id(property),amount,phone,id(key),mode]);
};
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
     await reject(()=>oldReserve(1,100,100,'0712345678',801),'42501');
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

 await db.exec('reset role'); await db.exec(read('../phase06b1.sql')); await db.exec(read('../phase06b2.sql')); await role('service_role');
 routeA=await requestRoute(1,50); await approve(routeA);
 routeB=await requestRoute(2,51,'live','TILL_NUMBER','345678',null);
 await approve(routeB,id(902),providerAccount,'TILL_NUMBER','345678',null);
 testRoute=await requestRoute(1,50,'test');await approve(testRoute,null,null);
 await role('postgres');
 // An older invoice on a different property belongs to the same tenant.
 await run("insert into public.properties(id,organization_id,name) values($1,$2,'Prior property')",[id(52),id(10)]);
 await run("insert into public.buildings(id,property_id,name) values($1,$2,'Prior building')",[id(62),id(52)]);
 await run("insert into public.floors(id,building_id,name,floor_number) values($1,$2,'Prior floor',1)",[id(72),id(62)]);
 await run('insert into public.units(id,floor_id,property_id,name,"position") values($1,$2,$3,$4,1)',[id(42),id(72),id(52),'Prior unit']);
 await run("insert into public.leases(id,organization_id,tenant_id,unit_id,start_date,end_date,rent_amount,due_day,status,created_by) values($1,$2,$3,$4,'2019-01-01','2019-12-31',1500,5,'expired',$5)",[id(105),id(10),A.tenant_id,id(42),id(1)]);
 await invoice(102,{...A,lease_id:id(105)},42);
 await invoice(103,A,40);await invoice(104,A,40);
 await run("update public.invoice_lines set amount=300 where invoice_id=$1",[id(103)]);
 await run("update public.invoice_lines set amount=100 where invoice_id=$1",[id(104)]);
 await run("update public.invoices set outstanding_amount=300,due_date='2021-01-01' where id=$1",[id(103)]);
 await run("update public.invoices set outstanding_amount=100,due_date='2022-01-01' where id=$1",[id(104)]);
 await run("update public.invoices set due_date='2026-12-25' where id=$1",[id(100)]);
 await run("update public.invoices set due_date='2020-01-01' where id=$1",[id(102)]);
 await role('service_role');
 const claim=(a,mode='live')=>rpc('claim_palpluss_attempt',[a.attempt_id,mode]);
 const finish=(a,tx,mode='live',err=null,def=false)=>rpc('finish_palpluss_dispatch',[a.attempt_id,mode,tx,err,def]);
 const eventWork=(event,mode='live')=>rpc('palpluss_event_work',[event,mode]);
 const settle=(event,tx,mode='live')=>rpc('settle_palpluss_event',[event,mode,tx]);
 const getRow=async a=>{await role('postgres');const v=await one('select * from dwellio_private.palpluss_attempts where id=$1',[a.attempt_id]);await role('service_role');return v;};
 const makeTx=(a,txn,mode='live',status='SUCCESS',receipt=null)=>({id:id(txn),providerAccountId:a.provider_account_id,channelId:a.provider_channel_id,mode,type:'STK',currency:'KES',phone:a.phone_number,reference:a.account_reference,amount:a.amount,status,resultCode:status==='SUCCESS'?'0':'1032',receipt,providerCheckoutId:'checkout-1',providerRequestId:'request-1'});
 const ev=async(event,tx,receipt='ABC123XYZ0',overrides={})=>rpc('ingest_palpluss_webhook',[event,tx.id,tx.mode,'transaction.'+tx.status.toLowerCase(),
   {event:'transaction.updated',event_type:'transaction.'+tx.status.toLowerCase(),livemode:tx.mode==='live',transaction:{id:tx.id,type:'STK',tenant_id:tx.providerAccountId,channel_id:tx.channelId,status:tx.status,currency:'KES',phone_number:tx.phone,external_reference:tx.reference,amount:tx.amount,mpesa_receipt:receipt,result_code:tx.resultCode,provider_checkout_id:tx.providerCheckoutId,provider_request_id:tx.providerRequestId,...overrides}},'c'.repeat(64)]);
 const count=async()=>{await role('postgres');let n=(await one('select count(*)::int n from public.payments')).n;await role('service_role');return n};
 const outstanding=async i=>{await role('postgres');let n=Number((await one('select outstanding_amount from public.invoices where id=$1',[id(i)])).outstanding_amount);await role('service_role');return n};
 let a,tx,b,bt,testA,testTx;
 await test('service only dispatch claim and settlement',async()=>{
   for(const r of ['anon','authenticated']){await role(r);await reject(()=>claim({attempt_id:id(803)}),'42501');await reject(()=>finish({attempt_id:id(803)},null),'42501');await reject(()=>eventWork('x'),'42501');await reject(()=>settle('x',{}),'42501');}
   await role('service_role');
 });
 await test('summary scopes property totals; foreign property and direct browser RPC denied',async()=>{
   const result=await rpc('palpluss_rent_summary',[token(2),'live']);
   assert.deepEqual(result.properties.map(p=>[p.property_id,Number(p.outstanding_amount),p.route_ready]).sort(),[[id(50),1900,true],[id(52),1500,false]].sort());
   assert.equal((await rpc('palpluss_rent_summary',[token(4),'live'])).properties.length,1);
   const proof=await rpc('begin_palpluss_payment',[token(2)]);
   await reject(()=>rpc('reserve_palpluss_rent',[token(2),proof.credential_version,id(51),500,'0712345678',id(799),'live']),'PT404');
   await reject(()=>rpc('reserve_palpluss_rent',[token(2),id(999),id(50),500,'0712345678',id(799),'live']),'PT401');
   await reject(()=>rpc('reserve_palpluss_rent',[token(2),proof.credential_version,id(50),1901,'0712345678',id(799),'live']),'PT409');
   for(const r of ['anon','authenticated']){await role(r);await reject(()=>rpc('palpluss_rent_summary',[token(2),'live']),'42501');await reject(()=>rpc('begin_palpluss_payment',[token(2)]),'42501');await reject(()=>rpc('reserve_palpluss_rent',[token(2),proof.credential_version,id(50),500,'0712345678',id(799),'live']),'42501');}
   await role('service_role');
 });
 await test('only one dispatch claim; wrong mode cannot claim',async()=>{
   a=await reserve(2,50,500,'0712345678',801);assert.equal(await claim(a,'test'),null);
   const row=await claim(a);assert.equal(row.status,'submitting');assert.equal(await claim(a),null);
   tx=makeTx(row,950);assert.equal((await finish(a,{...tx,status:'PENDING'})).status,'pending');
   assert.equal(await claim(a),null);assert.equal(await count(),0);
 });
 await test('authenticated lookup alone cannot post; signed callback must be stored',async()=>{
   assert.equal((await settle('missing',tx)).outcome,'no_work');assert.equal(await count(),0);assert.equal(await outstanding(100),1500);
 });
 await test('signed event and provider pending status keep inbox open',async()=>{
   await ev('success1',tx);
   assert.equal((await eventWork('success1')).attempt_id,a.attempt_id);
   assert.equal((await settle('success1',{...tx,status:'PENDING'})).outcome,'awaiting_provider');assert.equal(await count(),0);
 });
 await test('both evidence sources allocate oldest first across same-property invoices only',async()=>{
   const result=await settle('success1',tx);assert.equal(result.outcome,'confirmed');assert.equal(await count(),1);
   assert.equal(await outstanding(100),1400);assert.equal(await outstanding(102),1500);assert.equal(await outstanding(101),1500);assert.equal(await outstanding(103),0);assert.equal(await outstanding(104),0);
   assert.equal((await settle('success1',tx)).outcome,'no_work');
   await ev('success-repeat',tx);assert.equal((await settle('success-repeat',tx)).outcome,'already_settled');assert.equal(await count(),1);
   await role('postgres');const splits=await q('select p.reference,p.palpluss_attempt_id,a.invoice_id,a.amount from public.payments p join public.payment_allocations a on p.id=a.payment_id order by a.invoice_id');assert.equal(splits.length,3);assert.ok(splits.every(p=>p.reference==='ABC123XYZ0'&&p.palpluss_attempt_id===a.attempt_id));assert.deepEqual(splits.map(p=>[p.invoice_id,Number(p.amount)]),[[id(100),100],[id(103),300],[id(104),100]]);await role('service_role');
 });
 await test('managed status exposes receipt and split allocations only to owning tenant',async()=>{
   const status=await rpc('palpluss_rent_status',[token(2),a.attempt_id,'live']);
   assert.equal(status.receipt,'ABC123XYZ0');assert.equal(status.allocations.length,3);assert.equal(status.allocations.reduce((n,p)=>n+Number(p.amount),0),500);
   assert.ok(!('phone_number' in status));assert.ok(!('provider_channel_id' in status));assert.ok(!('request_key' in status));
   await reject(()=>rpc('palpluss_rent_status',[token(4),a.attempt_id,'live']),'PT404');
   await reject(()=>rpc('palpluss_rent_status',[token(2),a.attempt_id,'test']),'PT404');
 });
 await test('direct cross-invoice allocation, repeat allocation and mutation of linked receipt are rejected',async()=>{
   await role('postgres');
   const p=await one('select id from public.payments where palpluss_attempt_id=$1',[a.attempt_id]);
   await reject(()=>run('insert into public.payment_allocations(payment_id,invoice_id,amount) values($1,$2,1)',[p.id,id(102)]),'P0001');
   await reject(()=>run('insert into public.payment_allocations(payment_id,invoice_id,amount) values($1,$2,500)',[p.id,id(100)]),'P0001');
   await reject(()=>run("update public.payments set reference='OTHER123' where id=$1",[p.id]),'P0001');
   await reject(()=>run('delete from public.payment_allocations where payment_id=$1',[p.id]),'P0001');
   await reject(()=>run("insert into public.payments(tenant_id,amount,payment_method,status,reference) values($1,500,'mpesa','completed','abc123xyz0')",[A.tenant_id]),'23505');
   await role('service_role');
 });
 await test('signed reversal only opens audited review and preserves receipt history',async()=>{
   const rev={...tx,status:'REVERSED',resultCode:'1'};await ev('reverse1',rev);
   await settle('reverse1',rev);assert.equal((await getRow(a)).status,'reversal_review');assert.equal(await count(),1);assert.equal(await outstanding(100),1400);
 });
 await test('lost initiation response retrievable by signed reference but wrong route rejected',async()=>{
   b=await reserve(4,51,500,'0712345679',801);const row=await claim(b);bt=makeTx(row,951);
   assert.equal((await finish(b,null,'live','NETWORK_OUTCOME_UNKNOWN',false)).status,'needs_review');
   await ev('wrong-route',bt,'DEF123XYZ0');assert.equal((await settle('wrong-route',{...bt,channelId:id(999)})).outcome,'needs_review');assert.equal(await count(),1);
 });
 await test('valid late evidence recovers an ambiguous response without duplicate STK',async()=>{
   await ev('recovery',bt,'DEF123XYZ0');assert.equal((await settle('recovery',bt)).outcome,'confirmed');assert.equal(await count(),2);assert.equal(await outstanding(101),1000);
 });
 await test('test success stays out of live financial ledger',async()=>{
   testA=await reserve(2,50,200,'0712345678',801,'test');const row=await claim(testA,'test');testTx=makeTx(row,952,'test');
   await finish(testA,testTx,'test');await ev('test-success',testTx,'TEST123456');
   assert.equal((await settle('test-success',testTx,'test')).outcome,'test_succeeded');assert.equal(await count(),2);assert.equal(await outstanding(100),1400);
 });
 await test('terminal failure only releases attempt after both matching sources agree',async()=>{
   const n=await reserve(4,51,100,'0712345679',802);const row=await claim(n);const t=makeTx(row,953,'live','CANCELLED');
   await finish(n,{...t,status:'PENDING'});await ev('cancelled',t,null);
   assert.equal((await settle('cancelled',t)).outcome,'cancelled');assert.equal(await count(),2);
   await ev('cancelled-repeat',t,null);assert.equal((await settle('cancelled-repeat',t)).outcome,'already_settled');assert.equal((await getRow(n)).status,'cancelled');
 });
 await test('receipt reuse cannot create a second payment',async()=>{
   const n=await reserve(2,50,200,'0712345681',803);const row=await claim(n);const t=makeTx(row,954);
   await finish(n,t);await ev('duplicate-receipt',t,'ABC123XYZ0');
   assert.equal((await settle('duplicate-receipt',t)).outcome,'needs_review');assert.equal((await getRow(n)).review_reason,'RECEIPT_ALREADY_RECORDED');assert.equal(await count(),2);
 });
 await test('changed balance is held for review, not applied to other invoices',async()=>{
   const n=await reserve(4,51,500,'0712345680',803);const row=await claim(n);const t=makeTx(row,955);
   await finish(n,t);
   await role('postgres');await run('update public.invoices set outstanding_amount=100 where id=$1',[id(101)]);await role('service_role');
   await ev('changed-balance',t,'GHI123XYZ0');assert.equal((await settle('changed-balance',t)).outcome,'needs_review');assert.equal((await getRow(n)).review_reason,'PROPERTY_BALANCE_CHANGED');assert.equal(await count(),2);
 });
 await test('stale reservation cannot send a prompt; no ledger activity',async()=>{
   await role('postgres');await run("delete from dwellio_private.auth_rate_limits where bucket like 'palpluss-tenant:%' or bucket like 'password-change:%'");await role('service_role');
   const n=await reserve(2,50,100,'0712345682',804,'test');assert.equal(n.created,true);
   await role('postgres');await run("update dwellio_private.palpluss_attempts set created_at=now()-interval '3 minutes' where id=$1",[n.attempt_id]);await role('service_role');
   assert.equal(await claim(n,'test'),null);assert.equal((await getRow(n)).status,'expired');assert.equal(await count(),2);
 });
 await test('revoked tenant session cannot dispatch a reserved payment',async()=>{
   const n=await reserve(2,50,100,'0712345683',805,'test');assert.equal(n.created,true);
   await rpc('logout',[token(2)]);
   assert.equal(await claim(n,'test'),null);assert.equal((await getRow(n)).status,'expired');assert.equal(await count(),2);
 });
 await test('existing manual allocation path and profiles remain intact',async()=>{
   await role('postgres');
   await run("insert into public.payments(tenant_id,amount,payment_method,status,reference) values($1,100,'cash','completed','FIX-CASH')",[A.tenant_id]);
   assert.equal(Number((await one('select outstanding_amount from public.invoices where id=$1',[id(102)])).outstanding_amount),1400);
   assert.deepEqual(await q('select * from public.profiles order by id'),profiles);
   assert.deepEqual(await q('select * from auth.users order by id'),auth);
 });
 console.log('TOTAL',passed,'PASSED');
}catch(e){console.error('FAIL',e.message,e.code,e.detail,e.where,e.stack);process.exitCode=1;}finally{await db.close()}
