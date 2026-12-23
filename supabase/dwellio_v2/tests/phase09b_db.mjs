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


 await role('postgres');await db.exec(read('../phase09a.sql'));await db.exec(read('../phase09b.sql'));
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

 const tenantStatement=(tok,m=null,limit=25,offset=0)=>rpc('tenant_statement',[token(tok),m,limit,offset]);
 const landlordStatement=(actor,org,tenant,m=null,limit=25,offset=0)=>rpc('landlord_tenant_statement',[id(actor),id(org),tenant,m,limit,offset]);
 const own=(m=null,limit=25,offset=0)=>tenantStatement(2,m,limit,offset);
 const admin=(m=null,limit=25,offset=0)=>landlordStatement(1,10,A.tenant_id,m,limit,offset);
 await test('both statement RPCs are service-only; tenant scope from live session and landlord scope from membership',async()=>{
  for(const r of ['anon','authenticated']){await role(r);await reject(()=>own(),'42501');await reject(()=>admin(),'42501')}
  await role('service_role');await reject(()=>tenantStatement(1),'PT401');await reject(()=>tenantStatement(99),'PT401');
  await reject(()=>landlordStatement(2,10,A.tenant_id),'PT403');
  await reject(()=>landlordStatement(1,10,B.tenant_id),'PT404');
  await reject(()=>landlordStatement(3,11,B.tenant_id),'PT403');
  assert.deepEqual(await own(),await admin());assert.deepEqual(await own(),await landlordStatement(3,10,A.tenant_id));
  assert.equal((await tenantStatement(4)).tenant_id,B.tenant_id);
  await role('postgres');await run('update dwellio_private.tenant_credentials set must_change_password=true where tenant_id=$1',[A.tenant_id]);
  await role('service_role');await reject(()=>own(),'PT403');await role('postgres');await run('update dwellio_private.tenant_credentials set must_change_password=false where tenant_id=$1',[A.tenant_id]);await role('service_role');
 });
 await test('initial balance matches landlord dashboard and includes old property once; no carried-forward duplication',async()=>{
  let r=await own();assert.equal(r.summary.invoice_count,4);assert.equal(r.summary.assessed,3400);assert.equal(r.summary.outstanding,3400);assert.equal(r.summary.arrears,1900);
  assert.equal(r.summary.outstanding,(await report(1)).total_outstanding);assert.equal(r.summary.cash_received,0);assert.equal(r.summary.balance_mismatch_count,0);
  assert.equal(r.entries.length,4);assert.equal(r.entries.find(e=>e.id===id(100)).amount,1500);
  assert.equal(r.entries.find(e=>e.id===id(100)).details.carried_forward,400);
  assert.ok(!r.entries.some(e=>e.id===id(106)));
  assert.ok((await tenantStatement(4)).entries.every(e=>e.id===id(101)));
 });
 let paid;
 await test('single receipt shows three oldest-first invoice allocations with property and unit scope',async()=>{
  const a=await reserve(2,50,500,'0712345678',801);const row=await claim(a),tx=makeTx(row,950,'live','SUCCESS','STMT12345');
  await finish(a,{...tx,status:'PENDING'});await ev('stmt-success',tx,'STMT12345');
  paid=(await settle('stmt-success',tx)).payment_id;
  const r=await own();assert.deepEqual(r,await admin());assert.equal(r.summary.cash_received,500);assert.equal(r.summary.allocated_net,500);
  assert.equal(r.summary.outstanding,2900);assert.equal(r.summary.arrears,1500);
  const p=r.entries.find(e=>e.kind==='payment');assert.equal(p.id,paid);assert.equal(p.amount,500);
  assert.equal(p.details.allocation_count,3);assert.deepEqual(p.details.allocations.map(a=>a.invoice_id),[id(103),id(104),id(100)]);
  assert.deepEqual(p.details.allocations.map(a=>a.amount),[300,100,100]);assert.ok(p.details.allocations.every(a=>a.property_name==='Fixture Property 10'));
  assert.equal(r.entries.filter(e=>e.kind==='payment').length,1);
 });
 await test('credit, debit and deposit activity is explicit, not treated as additional receipts',async()=>{
  await role('postgres');
  await run("insert into public.account_adjustments(tenant_id,invoice_id,type,amount,reason) values($1,$2,'credit',200,'Private landlord note'),($1,$2,'debit',50,'Private landlord note')",[A.tenant_id,id(100)]);
  await run("insert into public.account_adjustments(tenant_id,type,amount,reason) values($1,'credit',999,'Draft-only fixture')",[A.tenant_id]);
  const d=await one("insert into public.security_deposits(lease_id,tenant_id,amount) values($1,$2,500) on conflict(lease_id) do update set amount=500 returning id",[A.lease_id,A.tenant_id]);
  await run("insert into public.deposit_allocations(security_deposit_id,invoice_id,amount) values($1,$2,100)",[d.id,id(100)]);
  await run('select public.refresh_invoice_balance($1)',[id(100)]);
  await role('service_role');const r=await own();
  assert.equal(r.summary.assessed,3450);assert.equal(r.summary.credits,200);assert.equal(r.summary.deposits,100);assert.equal(r.summary.expected,3150);
  assert.equal(r.summary.cash_received,500);assert.equal(r.summary.outstanding,2650);assert.equal(r.summary.balance_mismatch_count,0);
  for(const [kind,amount] of [['credit',200],['debit',50],['deposit',100]])assert.equal(r.entries.find(e=>e.kind===kind).amount,amount);
  assert.ok(!JSON.stringify(r).includes('Private landlord note'));assert.equal(r.summary.outstanding,(await report(1)).total_outstanding);
 });
 await test('landlord recorded reversal creates separate dated event and preserves original allocation evidence',async()=>{
  await rpc('record_rent_reversal',[id(1),id(10),paid,'STMT-REV123',new Date().toISOString(),'Private receiving account evidence']);
  const r=await own();assert.deepEqual(r,await admin());assert.equal(r.summary.cash_received,500);assert.equal(r.summary.cash_reversed,500);
  assert.equal(r.summary.cash_net,0);assert.equal(r.summary.allocated_net,0);assert.equal(r.summary.outstanding,3150);assert.equal(r.summary.arrears,1900);
  const p=r.entries.find(e=>e.id===paid);assert.equal(p.details.reversed,true);assert.equal(p.details.net_amount,0);
  assert.deepEqual(p.details.allocations.map(a=>a.amount),[300,100,100]);
  const rev=r.entries.find(e=>e.kind==='reversal');assert.equal(rev.reference,'STMT-REV123');assert.equal(rev.details.original_receipt,'STMT12345');assert.equal(rev.amount,500);
  assert.ok(!JSON.stringify(r).includes('Private receiving account evidence'));assert.equal(r.summary.outstanding,(await report(1)).total_outstanding);
 });
 await test('period filters use Nairobi dates, stable nonoverlapping pages, unchanged current totals',async()=>{
  await role('postgres');await run("insert into public.payments(tenant_id,amount,payment_method,status,reference,paid_at) values($1,100,'cash','completed','STMTBOUNDARY1',$2::date::timestamp at time zone 'Africa/Nairobi'),($1,200,'cash','completed','STMTBOUNDARY2',($2::date::timestamp at time zone 'Africa/Nairobi')-interval '1 second'),($1,999,'cash','pending','STMTPENDING',now())",[A.tenant_id,month]);await role('service_role');
  const all=await own(),r=await own(month),old=await own(prev);
  assert.deepEqual(r.summary,all.summary);assert.deepEqual(old.summary,all.summary);
  assert.ok(r.entries.some(e=>e.reference==='STMTBOUNDARY1'));assert.ok(!r.entries.some(e=>e.reference==='STMTBOUNDARY2'));
  assert.ok(old.entries.some(e=>e.reference==='STMTBOUNDARY2'));assert.ok(!all.entries.some(e=>e.reference==='STMTPENDING'));
  assert.equal(all.summary.cash_received,800);assert.equal(all.summary.cash_net,300);assert.equal(all.summary.allocated_net,300);
  const a=await own(null,2,0),b=await own(null,2,2);assert.equal(a.activity_count,all.entries.length);assert.equal(a.entries.length,2);assert.equal(b.entries.length,2);
  assert.deepEqual([...a.entries,...b.entries],all.entries.slice(0,4));
  await reject(()=>own('2099-01-01'),'PT400');await reject(()=>own(null,51),'PT400');await reject(()=>own(null,25,-1),'PT400');
 });
 await test('unapplied completed receipts are not automatically subtracted from invoices; mismatch visible',async()=>{
  await role('postgres');await run("insert into public.payments(tenant_id,amount,payment_method,status,reference,paid_at) values($1,4000,'cash','completed','STMTEXCESS',now())",[A.tenant_id]);await role('service_role');
  const r=await own();assert.equal(r.summary.outstanding,0);assert.equal(r.summary.unapplied_cash,1150);
  assert.equal(r.summary.cash_net,4300);assert.equal(r.summary.allocated_net,3150);
  await role('postgres');await run('update public.invoices set outstanding_amount=10 where id=$1',[id(100)]);await role('service_role');
  const bad=await own();assert.equal(bad.summary.outstanding,10);assert.equal(bad.summary.balance_mismatch_count,1);
 });
 await test('statement reads leave payments, invoices, profiles and Auth rows unchanged',async()=>{
  await role('postgres');const p=await q('select * from public.payments order by id'),i=await q('select * from public.invoices order by id');
  await role('service_role');await own();await admin();await role('postgres');
  assert.deepEqual(await q('select * from public.payments order by id'),p);assert.deepEqual(await q('select * from public.invoices order by id'),i);
  assert.deepEqual(await q('select * from public.profiles order by id'),profiles);assert.deepEqual(await q('select * from auth.users order by id'),auth);
 });
 console.log('TOTAL',passed,'PASSED');
}catch(e){console.error('FAIL',e.message,e.code,e.detail,e.where,e.stack);process.exitCode=1;}finally{await db.close()}
