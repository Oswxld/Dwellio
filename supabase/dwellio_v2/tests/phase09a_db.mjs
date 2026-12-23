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
 await db.exec(read('../phase08a.sql'));await db.exec(read('../phase08b.sql'));await db.exec(read('../phase08c.sql'));await db.exec(read('../phase08d.sql'));await run('insert into dwellio_private.payment_operators(user_id) values($1)',[id(3)]);await role('service_role');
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


 await role('postgres');await db.exec(read('../phase09a.sql'));
 const month=(await one("select date_trunc('month',now() at time zone 'Africa/Nairobi')::date::text m")).m;
 const prev=(await one("select ($1::date-interval '1 month')::date::text m",[month])).m;
 const report=(actor,org=10,m=month)=>rpc('financial_dashboard',[actor===null?null:id(actor),id(org),m]);
 await run("update public.invoices set billing_period_start=$1,billing_period_end=($1::date+interval '1 month - 1 day')::date,due_date=(now() at time zone 'Africa/Nairobi')::date+1 where id in ($2,$3)",[month,id(100),id(101)]);
 await run("update public.invoices set billing_period_start=$1,billing_period_end=($1::date+interval '1 month - 1 day')::date,due_date=($1::date+interval '1 month - 1 day')::date where id in ($2,$3,$4)",[prev,id(102),id(103),id(104)]);
 // Keep oldest-first order deterministic and the dormant property visible for debt.
 await run("update public.invoices set due_date=$2::date-2 where id=$1",[id(102),prev]);
 await run("update public.invoices set due_date=$2::date-1 where id=$1",[id(103),prev]);
 await run("update public.properties set status='inactive' where id=$1",[id(52)]);
 await run("insert into public.invoice_lines(invoice_id,line_type,description,amount,is_receivable) values($1,'carried_forward','Prior balance display only',400,false)",[id(100)]);
 await run("update public.invoices set previous_balance=400,total_payable=1900 where id=$1",[id(100)]);
 await invoice(106,A,40);await run("update public.invoices set status='void' where id=$1",[id(106)]);
 await run("insert into public.organization_members(organization_id,user_id,role,status) values($1,$2,'staff','active')",[id(10),id(2)]);
 await role('service_role');
 await test('service-only, verified membership, manager permitted and staff/cross-organization denied',async()=>{
  for(const r of ['anon','authenticated']){await role(r);await reject(()=>report(1),'42501')}
  await role('service_role');await reject(()=>report(2),'PT403');await reject(()=>report(3,11),'PT403');await reject(()=>report(null),'PT403');
  await reject(()=>report(1,10,'2099-01-01'),'PT400');await reject(()=>report(1,10,month.slice(0,7)+'-02'),'PT400');
  assert.deepEqual(await report(1),await report(3));
  assert.equal((await report(2,11)).expected,1500);
 });
 await test('unpaid prior invoices and inactive property included once; void/carry-forward excluded',async()=>{
  const r=await report(1);
  assert.equal(r.invoice_count,1);assert.equal(r.expected,1500);assert.equal(r.assessed,1500);assert.equal(r.collected,0);
  assert.equal(r.outstanding,1500);assert.equal(r.total_outstanding,3400);assert.equal(r.arrears,1900);
  assert.equal(r.properties.length,2);assert.equal(r.properties.find(p=>p.property_id===id(52)).archived,true);
  assert.equal(r.cash_received,0);assert.equal(r.collection_rate,0);assert.equal(r.balance_mismatch_count,0);
  const empty=await report(1,10,'2000-01-01');assert.equal(empty.expected,0);assert.equal(empty.collection_rate,null);assert.equal(empty.arrears,1900);
 });
 let paid;
 await test('split live rent is counted once as cash, allocations attributed to their invoice periods',async()=>{
  const a=await reserve(2,50,500,'0712345678',801);const row=await claim(a),tx=makeTx(row,950,'live','SUCCESS','REPORT123');
  await finish(a,{...tx,status:'PENDING'});await ev('report-success',tx,'REPORT123');
  paid=(await settle('report-success',tx)).payment_id;
  const r=await report(1),old=await report(1,10,prev);
  assert.equal(r.cash_received,500);assert.equal(r.receipt_count,1);assert.equal(r.collected,100);assert.equal(r.outstanding,1400);assert.equal(r.arrears,1500);
  assert.equal(old.collected,400);assert.equal(old.cash_received,0);assert.equal(old.expected,1900);
  assert.equal(r.collection_rate,6.67);assert.equal(r.balance_mismatch_count,0);
 });
 await test('credits, debits and deposits change cash target but never masquerade as rent receipts',async()=>{
  await role('postgres');
  await run("insert into public.account_adjustments(tenant_id,invoice_id,type,amount,reason) values($1,$2,'credit',200,'Fixture credit'),($1,$2,'debit',50,'Fixture debit')",[A.tenant_id,id(100)]);
  const d=await one("insert into public.security_deposits(lease_id,tenant_id,amount) values($1,$2,500) on conflict(lease_id) do update set amount=500 returning id",[A.lease_id,A.tenant_id]);
  await run("insert into public.deposit_allocations(security_deposit_id,invoice_id,amount) values($1,$2,100)",[d.id,id(100)]);
  await run('select public.refresh_invoice_balance($1)',[id(100)]);
  const b=await one('select * from public.calculate_invoice_balance($1)',[id(100)]);
  await role('service_role');const r=await report(1);
  assert.equal(r.assessed,1550);assert.equal(r.credits,200);assert.equal(r.deposits,100);assert.equal(r.expected,1250);
  assert.equal(r.collected,100);assert.equal(r.outstanding,1150);assert.equal(r.outstanding,Number(b.outstanding));assert.equal(r.collection_rate,8);
  assert.equal(r.cash_received,500);assert.equal(r.balance_mismatch_count,0);
 });
 await test('landlord full deduction preserves gross history and reopens balances in the correct periods',async()=>{
  await rpc('record_rent_reversal',[id(1),id(10),paid,'REPORTREV123',new Date().toISOString(),'Fixture verified receiving statement']);
  const r=await report(1),old=await report(1,10,prev);
  assert.equal(r.cash_received,500);assert.equal(r.cash_reversed,500);assert.equal(r.cash_net,0);assert.equal(r.reversal_count,1);
  assert.equal(r.collected,0);assert.equal(r.outstanding,1250);assert.equal(r.collection_rate,0);assert.equal(r.arrears,1900);
  assert.equal(old.collected,0);assert.equal(old.outstanding,1900);
  assert.equal(r.balance_mismatch_count,0);
 });
 await test('calendar boundary uses Kenya midnight; prior-month and pending receipts never distort current cash',async()=>{
  await role('postgres');
  // Actual date boundary via manual recorded payments; each allocates normally.
  await run("insert into public.payments(tenant_id,amount,payment_method,status,reference,paid_at) values($1,100,'cash','completed','NBOBOUNDARY1',$2::date::timestamp at time zone 'Africa/Nairobi'),($1,200,'cash','completed','NBOBOUNDARY2',($2::date::timestamp at time zone 'Africa/Nairobi')-interval '1 second'),($1,900,'cash','pending','UNPAIDREPORT',now())",[A.tenant_id,month]);
  await role('service_role');
  const r=await report(1),old=await report(1,10,prev);
  assert.equal(r.cash_received,600);assert.equal(r.cash_reversed,500);assert.equal(r.cash_net,100);
  assert.equal(old.cash_received,200);assert.equal(old.cash_net,200);
  assert.equal(r.receipt_count,2);assert.equal(r.collected,0);assert.equal(r.arrears,1600);
  assert.equal((await report(2,11)).cash_received,0);
 });
 await test('later-month reversal deducts only in reversal month without changing original receipt month',async()=>{
  const a=await reserve(2,50,50,'0712345678',802);const row=await claim(a),tx=makeTx(row,951,'live','SUCCESS','REPORTLATE123');
  await finish(a,{...tx,status:'PENDING'});await ev('report-late-success',tx,'REPORTLATE123');
  // Seed a historical verified receipt in the isolated fixture with its original
  // paid_at date. Do not bypass or mutate the immutable payment history.
  await role('postgres');
  await run("update dwellio_private.palpluss_attempts set status='confirmed',receipt=$2,settled_at=($3::date::timestamp at time zone 'Africa/Nairobi')-interval '1 day',settlement_event_id='report-late-success',settlement_query=$4 where id=$1",[a.attempt_id,tx.receipt,month,tx]);
  const payment=(await one("insert into public.payments(tenant_id,amount,payment_method,status,reference,paid_at,palpluss_attempt_id) values($1,50,'mpesa','completed',$2,($3::date::timestamp at time zone 'Africa/Nairobi')-interval '1 day',$4) returning id",[A.tenant_id,tx.receipt,month,a.attempt_id])).id;
  await role('service_role');
  await rpc('record_rent_reversal',[id(1),id(10),payment,'REPORTLATE-REV',new Date().toISOString(),'Fixture receiving statement']);
  const r=await report(1),old=await report(1,10,prev);
  assert.equal(r.cash_received,600);assert.equal(r.cash_reversed,550);assert.equal(r.cash_net,50);
  assert.equal(old.cash_received,250);assert.equal(old.cash_reversed,0);assert.equal(old.cash_net,250);
 });
 await test('balance inconsistencies are visible rather than falsely reporting a percentage',async()=>{
  await role('postgres');await run('update public.invoices set outstanding_amount=1234 where id=$1',[id(100)]);await role('service_role');
  const r=await report(1);assert.equal(r.balance_mismatch_count,1);assert.equal(r.collection_rate,null);
  assert.equal(r.properties.find(p=>p.property_id===id(50)).collection_rate,null);
 });
 await test('report is read-only, totals sum to property rows; profiles and auth unchanged',async()=>{
  await role('postgres');const before=await q('select * from public.invoices order by id');const beforePayments=await q('select * from public.payments order by id');await role('service_role');
  const r=await report(1);for(const key of ['expected','collected','outstanding','arrears','total_outstanding'])assert.equal(r[key],r.properties.reduce((s,p)=>s+p[key],0));
  await role('postgres');assert.deepEqual(await q('select * from public.invoices order by id'),before);assert.deepEqual(await q('select * from public.payments order by id'),beforePayments);
  assert.deepEqual(await q('select * from public.profiles order by id'),profiles);assert.deepEqual(await q('select * from auth.users order by id'),auth);
 });
 console.log('TOTAL',passed,'PASSED');
}catch(e){console.error('FAIL',e.message,e.code,e.detail,e.where,e.stack);process.exitCode=1;}finally{await db.close()}
