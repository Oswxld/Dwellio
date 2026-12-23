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
 await db.exec(read('../phase08a.sql'));await run('insert into dwellio_private.payment_operators(user_id) values($1)',[id(3)]);await role('service_role');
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
 const lookup=(owner,org,ref)=>rpc('rent_reversal_lookup',[id(owner),id(org),ref]);
 const reverse=(owner,org,payment,ref,at,proof='Fixture receiving account statement')=>rpc('record_rent_reversal',[id(owner),id(org),payment,ref,at,proof]);
 async function pay(tok,property,amount,key,txn,receipt){
  const a=await reserve(tok,property,amount,'0712345'+String(txn),key);assert.equal(a.created,true);const row=await claim(a);assert.ok(row);const t=makeTx(row,txn,'live','SUCCESS',receipt);
  await finish(a,{...t,status:'PENDING'});await ev('success-'+txn,t,receipt);
  const result=await settle('success-'+txn,t);assert.equal(result.outcome,'confirmed');return {a,t,payment:result.payment_id};
 }
 let first,second,foreign,recordedAt,before;
 await test('browser role cannot access reversal tables or invoke RPC',async()=>{
  for(const r of ['anon','authenticated']){await role(r);await reject(()=>lookup(1,10,'ABC123XYZ0'),'42501');await reject(()=>reverse(1,10,id(999),'REV12345',new Date().toISOString()),'42501');await reject(()=>q('select * from dwellio_private.rent_payment_reversals'),'42501')}
  await role('service_role');await reject(()=>q('select * from dwellio_private.rent_payment_reversals'),'42501');
 });
 await test('realistically verified split rent payment, second payment, separate landlord',async()=>{
  first=await pay(2,50,500,801,950,'ABC123XYZ0');second=await pay(2,50,300,802,951,'DEF123XYZ0');foreign=await pay(4,51,500,803,952,'GHI123XYZ0');
  assert.equal(await outstanding(103),0);assert.equal(await outstanding(104),0);assert.equal(await outstanding(100),1100);assert.equal(await outstanding(102),1500);assert.equal(await outstanding(101),1000);
  const p=await lookup(1,10,'abc123xyz0');assert.equal(p.payment_id,first.payment);assert.equal(p.amount,500);assert.equal(p.allocations.length,3);assert.equal(p.reversed,false);
  recordedAt=new Date().toISOString();
 });
 await test('only receiving organization owner/admin can search or deduct; operator is not landlord admin',async()=>{
  await reject(()=>lookup(2,10,'ABC123XYZ0'),'PT403');await reject(()=>lookup(3,10,'ABC123XYZ0'),'PT403');
  await reject(()=>lookup(2,11,'ABC123XYZ0'),'PT404');await reject(()=>reverse(2,11,first.payment,'REV12345',recordedAt),'PT404');
  await reject(()=>reverse(3,10,first.payment,'REV12345',recordedAt),'PT403');
  await reject(()=>reverse(1,10,first.payment,'REV12345','2020-01-01T00:00:00Z'),'PT400');await reject(()=>reverse(1,10,first.payment,'ABC123XYZ0',recordedAt),'PT409');
 });
 await test('provider reversal notification alone opens review and does not reopen debt',async()=>{
  const rev={...first.t,status:'REVERSED',resultCode:'1'};await ev('suspected-reversal',rev,'ABC123XYZ0');await settle('suspected-reversal',rev);
  assert.equal((await getRow(first.a)).status,'reversal_review');assert.equal(await outstanding(100),1100);
  assert.equal((await lookup(1,10,'ABC123XYZ0')).reversed,false);
 });
 await test('full owner deduction preserves original receipt and restores only original invoice amounts',async()=>{
  await role('postgres');
  before={payments:await q('select * from public.payments order by id'),allocations:await q('select * from public.payment_allocations order by id'),lines:await q('select * from public.invoice_lines order by id')};
  await role('service_role');
  const res=await reverse(1,10,first.payment,'REV12345',recordedAt);
  assert.equal(res.amount,500);assert.equal(res.already_recorded,false);
  assert.equal(await outstanding(103),300);assert.equal(await outstanding(104),100);assert.equal(await outstanding(100),1200);assert.equal(await outstanding(102),1500);assert.equal(await outstanding(101),1000);
  assert.equal((await lookup(1,10,'ABC123XYZ0')).reversal_reference,'REV12345');
  await role('postgres');assert.deepEqual(await q('select * from public.payments order by id'),before.payments);assert.deepEqual(await q('select * from public.payment_allocations order by id'),before.allocations);assert.deepEqual(await q('select * from public.invoice_lines order by id'),before.lines);
  assert.equal(Number((await one('select paid_amount from public.invoices where id=$1',[id(100)])).paid_amount),300);
  const m=await one('select public.process_move_out_invoice($1) x',[id(100)]);assert.equal(m.x.paid,300);
  assert.equal((await one("select count(*)::int n from public.audit_logs where action='landlord_recorded_rent_reversal'")).n,1);
  await role('service_role');
 });
 await test('deduction replay idempotent; different reference or another payment cannot reuse receipt',async()=>{
  const res=await reverse(1,10,first.payment,'rev12345',recordedAt);assert.equal(res.already_recorded,true);
  await reject(()=>reverse(1,10,first.payment,'OTHERREV1',recordedAt),'PT409');await reject(()=>reverse(1,10,second.payment,'REV12345',recordedAt),'PT409');
  await reject(()=>reverse(2,11,foreign.payment,'REV12345',recordedAt),'PT409');
  assert.equal(await outstanding(103),300);assert.equal(await outstanding(100),1200);
 });
 await test('tenant receipt shows original allocations and derived reversed status with net payment correctly reported',async()=>{
  const status=await rpc('palpluss_rent_status',[token(2),first.a.attempt_id,'live']);assert.equal(status.status,'rent_reversed');assert.equal(status.receipt,'ABC123XYZ0');assert.equal(status.allocations.length,3);
  const detail=await rpc('tenant_invoice_detail',[token(2),id(100)]);assert.equal(detail.invoice.total_paid,300);assert.equal(detail.invoice.outstanding_amount,1200);
  assert.equal(detail.payments.find(p=>p.payment_id===first.payment).net_amount,0);assert.equal(detail.payments.find(p=>p.payment_id===first.payment).amount_allocated,100);
  assert.equal(detail.payments.find(p=>p.payment_id===first.payment).reversed,true);await reject(()=>rpc('tenant_invoice_detail',[token(4),id(100)]),'PT404');
  const summary=await rpc('palpluss_rent_summary',[token(2),'live']);assert.equal(summary.properties.find(p=>p.property_id===id(50)).outstanding_amount,1600);
 });
 await test('subsequent payment repays reopened arrears oldest-first; original receipt replay cannot double post',async()=>{
  const next=await pay(2,50,400,804,953,'JKL123XYZ0');
  assert.equal(await outstanding(103),0);assert.equal(await outstanding(104),0);assert.equal(await outstanding(100),1200);
  await ev('repeat-old-success',first.t,'ABC123XYZ0');assert.equal((await settle('repeat-old-success',first.t)).outcome,'already_settled');
  assert.equal(await outstanding(100),1200);assert.equal(await count(),4);
  assert.equal((await rpc('palpluss_rent_status',[token(2),next.a.attempt_id,'live'])).status,'confirmed');
 });
 await test('usage billing, profiles and Auth untouched; new reversal record inaccessible to service table mutations',async()=>{
  await reject(()=>run('delete from dwellio_private.rent_payment_reversals'),'42501');await role('postgres');
  assert.deepEqual(await q('select * from public.profiles order by id'),profiles);assert.deepEqual(await q('select * from auth.users order by id'),auth);
  assert.equal((await one('select count(*)::int n from dwellio_private.usage_statements')).n,0);assert.equal((await one('select count(*)::int n from dwellio_private.usage_receipts')).n,0);
  assert.equal((await one('select count(*)::int n from dwellio_private.rent_payment_reversals')).n,1);await reject(()=>run('delete from dwellio_private.rent_payment_reversals'),'P0001');
 });
 console.log('TOTAL',passed,'PASSED');
}catch(e){console.error('FAIL',e.message,e.code,e.detail,e.where,e.stack);process.exitCode=1;}finally{await db.close()}
