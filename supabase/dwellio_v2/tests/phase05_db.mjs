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
let A,B;
try {
 await db.exec(read('./baseline.sql'));
 await db.exec('alter table auth.users add column email_confirmed_at timestamptz default now()');
 for(let n of [1,2,3]){await run('insert into auth.users(id,email) values($1,$2)',[id(n),'fixture'+n+'@example.test']);await run('insert into public.profiles(id,full_name) values($1,$2)',[id(n),'Fixture '+n]);}
 await db.exec(read('./phase04_fixture.sql'));
 await db.exec(read('./phase05_fixture.sql'));
 await db.exec(read('../phase02.sql'));await db.exec(read('../phase03.sql'));await db.exec(read('../phase04.sql'));
 await seed(1,10,50,60,70,[40]);await seed(2,11,51,61,71,[41]);
 const profiles=await q('select * from public.profiles order by id');
 const auth=await q('select * from auth.users order by id');
 await test('Phase 05 migration applies with protected Auth and profiles unchanged',async()=>{
   await db.exec(read('../phase05.sql'));
   assert.deepEqual(await q('select * from public.profiles order by id'),profiles);
 });
 await test('browser roles cannot call managed data endpoints or old email claim',async()=>{
   for(const r of ['anon','authenticated']){
     await role(r);
     await reject(()=>rpc('tenant_portal',[token(1)]),'42501');
     await reject(()=>rpc('tenant_move_out_requests',[token(1),id(30)]),'42501');
     await reject(()=>rpc('tenant_submit_move_out',[token(1),id(30),'2098-01-01','']),'42501');
     await reject(()=>q('select public.claim_tenant_account()'),'42501');
   }
 });
 await role('service_role');
 A=await onboard(1,10,40,'james'); B=await onboard(2,11,41,'james');
 await test('temporary session cannot read portal data before password change, new session replaces it',async()=>{
   await login(A,1);await reject(()=>rpc('tenant_portal',[token(1)]),'PT403');
   await change(1,2);
   await reject(()=>rpc('tenant_portal',[token(1)]),'PT401');
   assert.equal((await rpc('session',[token(2)])).must_change_password,false);
   await login(B,3);await change(3,4);
 });
 await test('portal snapshot preserves optional contact fields, masks identification, and scopes organization',async()=>{
   const portal=await rpc('tenant_portal',[token(2)]);
   assert.equal(portal.tenant.id,A.tenant_id); assert.equal(portal.tenant.email,null);
   assert.equal(portal.tenant.identification_type,'national_id');
   assert.equal(portal.tenant.masked_identification_number,'••••23');
   assert.equal(portal.emergency_contact.full_name,contact.full_name);
   assert.equal(portal.organization.slug,'fixture-10');assert.equal(portal.lease.id,A.lease_id);
   assert.equal(portal.lease.billing_frequency,'monthly');assert.equal(portal.lease.grace_period_days,3);
   assert.equal((await rpc('tenant_portal',[token(4)])).organization.slug,'fixture-11');
 });
 await test('scoped lease acceptance works after first PIN setup',async()=>{
   await reject(()=>rpc('tenant_respond_lease',[token(2),B.lease_id,'accept']),'PT404');
   assert.equal((await rpc('tenant_respond_lease',[token(2),A.lease_id,'accept'])).status,'active');
   assert.equal((await rpc('tenant_respond_lease',[token(4),B.lease_id,'accept'])).status,'active');
 });
 await role('postgres');
 async function invoice(n,acct,unit,period,total,previous=0,type='regular'){
   await run("insert into public.invoices(id,lease_id,unit_id,tenant_id,invoice_number,invoice_type,billing_period_start,billing_period_end,current_charges,previous_balance,total_payable,outstanding_amount) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$9)",
     [id(n),acct.lease_id,id(unit),acct.tenant_id,'TEST-'+n,type,period,period.slice(0,8)+'28',total,previous,total+previous]);
   await run("insert into public.invoice_lines(id,invoice_id,line_type,description,amount,is_receivable,quantity,unit_rate) values($1,$2,'rent','Issued rent',$3,true,1,$3)",[id(n+100),id(n),total]);
 }
 await invoice(100,A,40,'2026-11-01',1000);await invoice(101,A,40,'2026-12-01',1000,200);await invoice(102,B,41,'2026-12-01',800);
 await invoice(103,A,40,'2027-01-01',500,0,'move_out');
 await run("insert into public.invoice_lines(id,invoice_id,line_type,description,amount,is_receivable) values($1,$2,'carried_forward','Prior balance',200,false)",[id(204),id(101)]);
 await run('insert into public.invoice_line_sources(invoice_line_id,source_invoice_id,amount) values($1,$2,150),($1,$3,50)',[id(204),id(100),id(102)]);
 await role('service_role');
 await test('managed invoice list uses issued values, includes move-out invoices and excludes foreign invoice',async()=>{
   const list=await rpc('tenant_invoices',[token(2),100,0]);
   assert.deepEqual(list.map(i=>i.id).sort(),[id(100),id(101),id(103)]);
   assert.ok(list.some(i=>i.invoice_type==='move_out'));
   const line=list.find(i=>i.id===id(101));assert.equal(Number(line.total_receivable),1000);assert.equal(Number(line.previous_balance),200);
   const page=await rpc('tenant_invoices',[token(2),1,0]);assert.equal(page.length,1);
   assert.equal(Number((await rpc('tenant_portal',[token(2)])).outstanding_balance),2500);
 });
 await test('invoice detail uses issued line and actual ledger totals, hides cross-tenant source',async()=>{
   const detail=await rpc('tenant_invoice_detail',[token(2),id(101)]);
   assert.equal(detail.invoice.tenant_name,person.full_name);assert.equal(detail.invoice.property_name,'Fixture Property 10');
   assert.equal(detail.charges.length,1);assert.equal(detail.charges[0].description,'Issued rent');
   assert.equal(Number(detail.invoice.total_receivable),1000);
   assert.deepEqual(detail.balance_sources.map(s=>s.source_invoice_id),[id(100)]);
   assert.equal(Number(detail.balance_sources[0].amount),150);
   await reject(()=>rpc('tenant_invoice_detail',[token(2),id(102)]),'PT404');
 });
 await test('managed move-out request scoped, landlord notified, duplicate denied and existing review visible',async()=>{
   await reject(()=>rpc('tenant_submit_move_out',[token(2),B.lease_id,'2098-01-01','']),'PT404');
   await reject(()=>rpc('tenant_submit_move_out',[token(2),A.lease_id,'2000-01-01','']),'PT400');
   const r=await rpc('tenant_submit_move_out',[token(2),A.lease_id,'2098-01-01','Fixture reason']);
   await reject(()=>rpc('tenant_submit_move_out',[token(2),A.lease_id,'2098-01-01','duplicate']),'PT409');
   await reject(()=>rpc('tenant_move_out_requests',[token(4),A.lease_id]),'PT404');
   assert.equal((await rpc('tenant_move_out_requests',[token(2),A.lease_id]))[0].status,'pending');
   await role('postgres');
   assert.equal((await one('select status from public.leases where id=$1',[A.lease_id])).status,'active');
   assert.deepEqual(await q('select user_id from public.notifications where reference_id=$1',[r.request_id]),[{user_id:id(1)}]);
   await run("select set_config('request.jwt.claim.sub',$1,false)",[id(1)]);
   await one("select public.review_move_out_request($1,'accepted',null)",[r.request_id]);
   await role('service_role');
   assert.equal((await rpc('tenant_move_out_requests',[token(2),A.lease_id]))[0].status,'accepted');
   assert.equal((await rpc('tenant_portal',[token(2)])).lease.status,'notice_given');
 });
 await test('login burst throttle and persistent ten-proof lock across rolling windows',async()=>{
   await role('postgres');
   await run("update dwellio_private.auth_rate_limits set window_started_at=now()-interval '1 day'");
   await role('service_role');
   for(let n=0;n<5;n++) assert.ok((await rpc('begin_login',['fixture-10','james'])).credential);
   assert.equal((await rpc('begin_login',['fixture-10','james'])).allowed,false);
   await role('postgres');await run("update dwellio_private.auth_rate_limits set window_started_at=now()-interval '1 day'");
   await role('service_role');for(let n=0;n<5;n++) assert.ok((await rpc('begin_login',['fixture-10','james'])).credential);
   await role('postgres');await run("update dwellio_private.auth_rate_limits set window_started_at=now()-interval '1 day'");
   await role('service_role');
   assert.equal((await rpc('begin_login',['fixture-10','james'])).credential,null);
   assert.equal((await rpc('admin_credentials',[id(1),A.tenant_id,'status',null,null])).login_locked,true);
   assert.ok((await rpc('begin_login',['fixture-11','james'])).credential);
 });
 await test('authorized reset unlocks account and revokes old token, successful proof resets count',async()=>{
   await reject(()=>rpc('admin_credentials',[id(2),A.tenant_id,'reset',null,hash]),'PT403');
   const result=await rpc('admin_credentials',[id(1),A.tenant_id,'reset',null,hash]);assert.equal(result.login_locked,false);
   await reject(()=>rpc('session',[token(2)]),'PT401');
   await login(A,5);
   await role('postgres');assert.equal((await one('select login_attempts from dwellio_private.tenant_credentials where tenant_id=$1',[A.tenant_id])).login_attempts,0);
   await role('service_role');await change(5,6);
   assert.equal((await rpc('session',[token(6)])).must_change_password,false);
 });
 await test('landlord revocation immediately blocks data and Auth/profile contents remain unchanged',async()=>{
   await rpc('admin_credentials',[id(1),A.tenant_id,'revoke_sessions',null,null]);
   await reject(()=>rpc('tenant_portal',[token(6)]),'PT401');
   await role('postgres');
   assert.deepEqual(await q('select * from public.profiles order by id'),profiles);
   assert.deepEqual(await q('select * from auth.users order by id'),auth);
 });
 console.log('TOTAL',passed,'PASSED');
}catch(e){console.error('FAIL',e.message,e.code,e.detail,e.where);process.exitCode=1;}finally{await db.close()}
