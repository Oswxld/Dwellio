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

 await db.exec('reset role'); await db.exec(read('../phase06b1.sql')); await db.exec(read('../phase06b2.sql'));await db.exec(read('../phase06c.sql'));await db.exec(read('../phase07a.sql'));await db.exec(read('../phase07b.sql'));
 // Fixture reproduces only the exact move-out gross allocation query, not
 // the complete live move-out workflow, so the staged patch can be exercised.
 await db.exec(`create function public.process_move_out_invoice(p_inspection_id uuid) returns jsonb language plpgsql as $$ declare v_source record; v_payments numeric; begin
 select id into v_source from public.invoices where id=p_inspection_id;
 select coalesce(sum(pa.amount),0) into v_payments
 from public.payment_allocations pa
 join public.payments p on p.id=pa.payment_id
 where pa.invoice_id=v_source.id and p.status='completed';
 return jsonb_build_object('paid',v_payments); end $$;`);
 await db.exec(read('../phase08a.sql'));await db.exec(read('../phase08b.sql'));await db.exec(read('../phase08c.sql'));await run('insert into dwellio_private.payment_operators(user_id) values($1)',[id(3)]);await role('service_role');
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
 const begin=(actor,attempt,txn=null)=>rpc('exception_begin',[id(actor),attempt.attempt_id,txn]);
 const verify=(actor,c,tx)=>rpc('exception_verify',[id(actor),c.check_id,tx]);
 const queue=(actor,org)=>rpc('exception_owner_queue',[id(actor),id(org)]);
 const work=(actor,org,c)=>rpc('exception_owner_work',[id(actor),id(org),c.check_id]);
 const confirm=(actor,org,c,receipt,tx)=>rpc('exception_confirm',[id(actor),id(org),c.check_id,receipt,'Verified receiving-account statement',tx]);
 const age=async a=>{await role('postgres');await run("update dwellio_private.palpluss_attempts set created_at=now()-interval '6 minutes' where id=$1",[a.attempt_id]);await role('service_role')};
 const ageCheck=async a=>{await role('postgres');await run("update dwellio_private.rent_exception_checks set started_at=now()-interval '31 seconds' where attempt_id=$1",[a.attempt_id]);await role('service_role')};
 let first,tx1,c1,foreign,tx2,c2;
 await test('exceptional RPCs and tables unavailable directly to browser, operator cannot bypass owner',async()=>{
  for(const r of ['anon','authenticated']){await role(r);await reject(()=>queue(1,10),'42501');await reject(()=>begin(3,{attempt_id:id(999)}),'42501');await reject(()=>confirm(1,10,{check_id:id(999)},'RECEIPTABC',{}),'42501')}
  await role('service_role');await reject(()=>queue(3,10),'PT403');await reject(()=>begin(1,{attempt_id:id(999)}),'PT403');await reject(()=>q('select * from dwellio_private.rent_exception_checks'),'42501');
 });
 await test('known ID, mandatory callback waiting window, no mismatched or unsuccessful candidate accepted',async()=>{
  first=await reserve(2,50,500,'0712345678',801);const row=await claim(first);tx1=makeTx(row,950,'live','SUCCESS',null);
  await finish(first,{...tx1,status:'PENDING'});await reject(()=>begin(3,first),'PT409');await age(first);
  await reject(()=>begin(3,first,id(999)),'PT409');c1=await begin(3,first);
  assert.equal((await verify(3,c1,{...tx1,status:'FAILED'})).status,'rejected');assert.equal(await count(),0);
  await ageCheck(first);c1=await begin(3,first);assert.equal((await verify(3,c1,{...tx1,channelId:id(999)})).status,'rejected');assert.equal(await count(),0);
  await ageCheck(first);c1=await begin(3,first);assert.equal((await verify(3,c1,tx1)).status,'verified');assert.equal(await count(),0);
 });
 await test('provider evidence alone cannot post rent, receiving owner only and independent actual receipt required',async()=>{
  assert.equal((await queue(1,10)).length,1);assert.equal((await queue(2,11)).length,0);
  await reject(()=>work(2,11,c1),'PT404');await reject(()=>confirm(3,10,c1,'RECEIPT123',tx1),'PT403');
  await reject(()=>confirm(2,11,c1,'RECEIPT123',tx1),'PT404');await reject(()=>confirm(1,10,c1,'TEST12345',tx1),'PT400');
  assert.equal((await work(1,10,c1)).transaction_id,tx1.id);
  await reject(()=>confirm(1,10,c1,'RECEIPT123',{...tx1,receipt:'DIFFERENT1'}),'PT409');assert.equal(await count(),0);
 });
 await test('owner and fresh GET settle exactly once with distinct exceptional proof; oldest first',async()=>{
  const p=await confirm(1,10,c1,'RECEIPT123',tx1);assert.equal(p.already_recorded,false);assert.equal(await count(),1);
  assert.equal((await confirm(1,10,c1,'RECEIPT123',tx1)).already_recorded,true);
  assert.deepEqual(await work(1,10,c1),{check_id:c1.check_id,already_recorded:true,receipt:'RECEIPT123',payment_id:p.payment_id});
  await reject(()=>confirm(1,10,c1,'RECEIPT456',tx1),'PT409');
  assert.equal(await outstanding(103),0);assert.equal(await outstanding(104),0);assert.equal(await outstanding(100),1400);assert.equal(await outstanding(102),1500);
  const a=await getRow(first);assert.equal(a.status,'confirmed');assert.equal(a.settlement_event_id,null);assert.ok(a.settlement_exception_id);
  assert.equal((await queue(1,10)).length,0);
 });
 await test('genuine late callback cannot double post exceptional receipt',async()=>{
  await ev('late-signed',tx1,'RECEIPT123');assert.equal((await settle('late-signed',tx1)).outcome,'already_settled');assert.equal(await count(),1);
 });
 await test('unknown ID can be investigated only with exact provider identity; signed callback takes precedence',async()=>{
  foreign=await reserve(4,51,500,'0712345679',802);const row=await claim(foreign);tx2=makeTx(row,951,'live','SUCCESS','FOREIGN123');
  await finish(foreign,null,'live','NETWORK_OUTCOME_UNKNOWN',false);await age(foreign);
  await reject(()=>begin(3,foreign),'PT409');c2=await begin(3,foreign,id(951));
  assert.equal((await verify(3,c2,tx2)).status,'verified');assert.equal(await count(),1);
  await reject(()=>confirm(2,11,c2,'RECEIPT123',tx2),'PT409');
  await ev('arrived-while-reviewing',tx2,'FOREIGN123');
  await reject(()=>confirm(2,11,c2,'FOREIGN123',tx2),'PT409');assert.equal(await count(),1);
  assert.equal((await settle('arrived-while-reviewing',tx2)).outcome,'confirmed');assert.equal(await count(),2);
 });
 await test('no profiles, auth, usage or reversal mutation',async()=>{
  await role('postgres');assert.deepEqual(await q('select * from public.profiles order by id'),profiles);assert.deepEqual(await q('select * from auth.users order by id'),auth);
  assert.equal((await one('select count(*)::int n from dwellio_private.rent_exception_confirmations')).n,1);
  assert.equal((await one('select count(*)::int n from dwellio_private.usage_statements')).n,0);
 });
 console.log('TOTAL',passed,'PASSED');
}catch(e){console.error('FAIL',e.message,e.code,e.detail,e.where,e.stack);process.exitCode=1;}finally{await db.close()}
