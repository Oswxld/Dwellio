import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
let passed=0;
const baseline = readFileSync(new URL('./baseline.sql', import.meta.url), 'utf8');
const migration = readFileSync(new URL('../phase02.sql', import.meta.url), 'utf8');
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const q = async (sql,args=[]) => (await db.query(sql,args)).rows;
const run = (sql,args=[]) => db.query(sql,args);
async function test(name, body) {
  try { await body(); passed++; console.log('PASS',name); }
  catch (error) { console.error('FAIL',name,error.message,error.code,error.detail,error.where); throw error; }
}
async function denies(fn, expected) {
  await assert.rejects(fn, e => expected.test(e.message + ' ' + e.code), 'operation must fail with expected database error');
}
async function role(name,actor='') {
  await db.exec('reset role;');
  await run("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role',$2,false)",[actor,name]);
  if (name!=='postgres') await db.exec('set role '+name);
}
async function one(sql,args=[]) { return (await q(sql,args))[0]; }
async function seedIdentity() {
  for (let n of [1,2,3]) {
    await run('insert into auth.users(id,email) values($1,$2)',[id(n),'synthetic'+n+'@example.test']);
    await run('insert into public.profiles(id,full_name) values($1,$2)',[id(n),'Fixture '+n]);
  }
}
async function seedOrg(org,owner,tenant,lease,unit,property,building,floor,cycle,draft,invoice,number) {
  await run('insert into public.organizations(id,name,slug,created_by) values($1,$2,$3,$4)',[id(org),'Fixture Org '+org,'fixture-'+org,id(owner)]);
  await run("insert into public.organization_members(organization_id,user_id,role,status) values($1,$2,'owner','active')",[id(org),id(owner)]);
  await run("insert into public.tenants(id,organization_id,full_name,phone,identification_type,identification_number) values($1,$2,$3,'0700000000','national_id',$4)",[id(tenant),id(org),'Fixture Tenant '+tenant,'FIX'+tenant]);
  await run('insert into public.properties(id,organization_id,name) values($1,$2,$3)',[id(property),id(org),'Fixture Property '+org]);
  await run('insert into public.buildings(id,property_id,name) values($1,$2,$3)',[id(building),id(property),'Fixture Building']);
  await run('insert into public.floors(id,building_id,name,floor_number) values($1,$2,$3,1)',[id(floor),id(building),'Fixture Floor']);
  await run('insert into public.units(id,floor_id,property_id,name,"position") values($1,$2,$3,$4,1)',[id(unit),id(floor),id(property),'U'+unit]);
  await run("insert into public.leases(id,organization_id,tenant_id,unit_id,start_date,end_date,rent_amount,deposit_amount,due_day,created_by) values($1,$2,$3,$4,'2026-01-01','2027-01-01',1000,1000,1,$5)",[id(lease),id(org),id(tenant),id(unit),id(owner)]);
  await run("insert into public.billing_cycles(id,property_id,period_start,period_end,created_by) values($1,$2,'2026-12-01','2026-12-31',$3)",[id(cycle),id(property),id(owner)]);
  await run("insert into public.bill_drafts(id,billing_cycle_id,lease_id,unit_id,tenant_id,current_charges,total_payable) values($1,$2,$3,$4,$5,1000,1000)",[id(draft),id(cycle),id(lease),id(unit),id(tenant)]);
  await run("insert into public.invoices(id,bill_draft_id,lease_id,unit_id,tenant_id,invoice_number,invoice_type,billing_period_start,billing_period_end,current_charges,previous_balance,total_payable,outstanding_amount) values($1,$2,$3,$4,$5,$6,'regular','2026-12-01','2026-12-31',1000,200,1200,1000)",[id(invoice),id(draft),id(lease),id(unit),id(tenant),number]);
  await run("insert into public.invoice_lines(invoice_id,line_type,description,amount,is_receivable) values($1,'rent','Rent',1000,true),($1,'carried_forward','Prior balance display',200,false)",[id(invoice)]);
}
try {
  console.log((await one('select version()')).version);
  await db.exec(baseline);
  await seedIdentity();
  // A live migration must stop if legacy rows appeared after the audit.
  await run("insert into public.payments(tenant_id,amount,payment_method,status) values($1,1,'cash','pending')",[id(1)]);
  await test('legacy financial rows stop the migration atomically',async()=>{
    await denies(()=>db.exec(migration),/legacy financial rows exist/i);
    await db.exec('rollback');
    assert.equal((await one('select count(*)::int as n from public.payments')).n,1);
    assert.equal((await one("select to_regnamespace('dwellio_private') is null as missing")).missing,true);
  });
  await run('delete from public.payments');
  await test('phase 2 applies with no deletion of profiles',async()=>{
    await db.exec(migration);
    assert.equal((await one('select count(*)::int as n from public.profiles')).n,3);
    assert.equal((await one("select is_nullable from information_schema.columns where table_schema='public' and table_name='tenants' and column_name='email'")).is_nullable,'YES');
  });
  await seedOrg(10,1,20,30,40,50,60,70,80,90,100,'FIX-001');
  await seedOrg(11,2,21,31,41,51,61,71,81,91,101,'FIX-002');
  await run("insert into public.tenants(id,organization_id,user_id,full_name,email,phone,identification_type,identification_number) values($1,$2,$3,'Legacy Fixture','legacy@example.test','0700000000','national_id','LEGACY')",[id(22),id(10),id(3)]);
  await test('managed tenant has neither email nor Auth profile',async()=>{
    const x=await one("select email,user_id,exists(select 1 from public.profiles p where p.id=t.id) as has_profile from public.tenants t where t.id=$1",[id(20)]);
    assert.deepEqual(x,{email:null,user_id:null,has_profile:false});
  });
  const hash='$argon2id$v=19$m=65536,t=3,p=1$TESTFIXTUREONLY$'+'A'.repeat(43);
  await test('same username in separate organizations works',async()=>{
    await run("insert into dwellio_private.tenant_credentials(tenant_id,organization_id,username,password_hash) values($1,$2,'fixture.user',$3),($4,$5,'fixture.user',$3)",[id(20),id(10),hash,id(21),id(11)]);
  });
  await test('duplicate username within organization is rejected',async()=>{
    await denies(()=>run("insert into dwellio_private.tenant_credentials(tenant_id,organization_id,username,password_hash) values($1,$2,'fixture.user',$3)",[id(22),id(10),hash]),/duplicate key|23505/i);
  });
  await test('cross-organization credentials are rejected',async()=>{
    await denies(()=>run("insert into dwellio_private.tenant_credentials(tenant_id,organization_id,username,password_hash) values($1,$2,'fixture.legacy',$3)",[id(22),id(11),hash]),/foreign key|23503/i);
  });
  await test('plaintext and malformed username rejected',async()=>{
    await denies(()=>run("insert into dwellio_private.tenant_credentials(tenant_id,organization_id,username,password_hash) values($1,$2,'fixture.legacy','plaintext')",[id(22),id(10)]),/check constraint|23514/i);
    await denies(()=>run("insert into dwellio_private.tenant_credentials(tenant_id,organization_id,username,password_hash) values($1,$2,'UPPER CASE',$3)",[id(22),id(10),hash]),/check constraint|23514/i);
  });
  await test('session token digest and organization are constrained',async()=>{
    await run("insert into dwellio_private.tenant_sessions(tenant_id,organization_id,token_hash,expires_at) values($1,$2,decode(repeat('ab',32),'hex'),now()+interval '1 hour')",[id(20),id(10)]);
    await denies(()=>run("insert into dwellio_private.tenant_sessions(tenant_id,organization_id,token_hash,expires_at) values($1,$2,decode('ab','hex'),now()+interval '1 hour')",[id(20),id(10)]),/23514|check constraint/i);
    await denies(()=>run("insert into dwellio_private.tenant_sessions(tenant_id,organization_id,token_hash,expires_at) values($1,$2,decode(repeat('cd',32),'hex'),now()+interval '1 hour')",[id(20),id(11)]),/23503|foreign key/i);
  });
  await test('neither browser role can read credential or session tables',async()=>{
    for(const r of ['anon','authenticated']){
      await role(r,r==='authenticated'?id(1):'');
      await denies(()=>q('select * from dwellio_private.tenant_credentials'),/permission denied|42501/i);
      await denies(()=>q('select * from dwellio_private.tenant_sessions'),/permission denied|42501/i);
    }
    await role('postgres');
  });
  await test('cross-tenant lease and financial relationship rejected',async()=>{
    await denies(()=>run("insert into public.security_deposits(lease_id,tenant_id,amount) values($1,$2,1000)",[id(30),id(21)]),/foreign key|23503/i);
    await denies(()=>run("insert into public.account_adjustments(tenant_id,bill_draft_id,invoice_id,type,amount,reason) values($1,$2,$3,'credit',10,'Fixture')",[id(21),id(90),id(100)]),/foreign key|23503/i);
    await denies(()=>run("update public.leases set tenant_id=$1 where id=$2",[id(21),id(30)]),/foreign key|23503/i);
  });
  await test('only explicit invoice adjustment affects balance; no double-counted prior balance',async()=>{
    await run("insert into public.account_adjustments(tenant_id,bill_draft_id,invoice_id,type,amount,reason) values($1,$2,$3,'credit',100,'Fixture invoice credit'),($1,$2,null,'credit',50,'Fixture draft credit')",[id(20),id(90),id(100)]);
    await run('select public.refresh_invoice_balance($1)',[id(100)]);
    assert.equal(Number((await one('select outstanding_amount from public.invoices where id=$1',[id(100)])).outstanding_amount),900);
  });
  await test('unauthenticated payment and internal ledger RPCs are blocked',async()=>{
    await role('anon');
    await denies(()=>q("select public.record_payment($1,300,'cash','DENIED')",[id(20)]),/permission denied|42501/i);
    await denies(()=>q('select public.get_tenant_outstanding_balance($1)',[id(20)]),/permission denied|42501/i);
    await denies(()=>q('select public.allocate_payment($1,$2,1)',[id(999),id(100)]),/permission denied|42501/i);
    await role('postgres');
  });
  await test('manager cannot post across organization boundaries',async()=>{
    await role('authenticated',id(1));
    await denies(()=>q("select public.record_payment($1,300,'cash','CROSS')",[id(21)]),/not authorized|42501/i);
    await denies(()=>q('select public.get_tenant_outstanding_balance($1)',[id(21)]),/not authorized|42501/i);
    await role('postgres');
  });
  await test('authorized manual payment auto-allocates and writes actor audit',async()=>{
    await role('authenticated',id(1));
    const result=await one("select public.record_payment($1,300,'cash','FIX-MANUAL-1') as id",[id(20)]);
    assert.ok(result.id);
    assert.equal(Number((await one('select public.get_tenant_outstanding_balance($1) as balance',[id(20)])).balance),600);
    await denies(()=>q('select public.allocate_payment($1,$2,1)',[result.id,id(100)]),/permission denied|42501/i);
    await role('postgres');
    assert.equal((await one("select count(*)::int as n from public.audit_logs where entity_id=$1 and actor_id=$2 and action='manual_payment_recorded'",[result.id,id(1)])).n,1);
    assert.equal(Number((await one('select sum(amount) as n from public.payment_allocations where payment_id=$1',[result.id])).n),300);
    assert.equal(Number((await one('select outstanding_amount from public.invoices where id=$1',[id(101)])).outstanding_amount),1000);
  });
  await test('duplicate payment reference does not book funds twice',async()=>{
    await role('authenticated',id(1));
    await denies(()=>q("select public.record_payment($1,300,'cash','FIX-MANUAL-1')",[id(20)]),/reference already exists|23505/i);
    await role('postgres');
    assert.equal((await one("select count(*)::int as n from public.payments where reference='FIX-MANUAL-1'")).n,1);
  });
  await test('deposit authorization, cross-tenant deduction and refund ceiling',async()=>{
    await run("insert into public.security_deposits(id,lease_id,tenant_id,amount) values($1,$2,$3,500)",[id(200),id(30),id(20)]);
    await role('authenticated',id(2));
    await denies(()=>q("select public.refund_security_deposit($1,100,'Cross org')",[id(200)]),/not found|42501/i);
    await role('authenticated',id(1));
    await denies(()=>q("select public.apply_deposit_deduction($1,$2,100,'Wrong invoice')",[id(200),id(101)]),/invoice not eligible/i);
    await run("select public.refund_security_deposit($1,200,'Fixture refund')",[id(200)]);
    await denies(()=>q("select public.apply_deposit_deduction($1,$2,301,'Excess')",[id(200),id(100)]),/remaining deposit/i);
    await run("select public.apply_deposit_deduction($1,$2,100,'Fixture deduction')",[id(200),id(100)]);
    await role('postgres');
    assert.equal(Number((await one('select outstanding_amount from public.invoices where id=$1',[id(100)])).outstanding_amount),500);
  });
  await test('renewal requests protected from anonymous and write access',async()=>{
    const x=await one("select relrowsecurity,has_table_privilege('anon',oid,'select') as anon_read,has_table_privilege('authenticated',oid,'insert') as user_insert from pg_class where oid='public.lease_renewal_requests'::regclass");
    assert.deepEqual(x,{relrowsecurity:true,anon_read:false,user_insert:false});
  });
  const attempt=id(300), receipt='FIXTEST12345';
  const callback={Body:{stkCallback:{CheckoutRequestID:'FIX-CHECKOUT',MerchantRequestID:'FIX-MERCHANT',ResultCode:0,CallbackMetadata:{Item:[{Name:'Amount',Value:100},{Name:'PhoneNumber',Value:'254700000000'},{Name:'MpesaReceiptNumber',Value:receipt}]}}}};
  const statusQuery={CheckoutRequestID:'FIX-CHECKOUT',MerchantRequestID:'FIX-MERCHANT',ResponseCode:'0',ResultCode:'0'};
  await run("insert into public.mpesa_property_settings(property_id,organization_id,paybill_shortcode,setup_status) values($1,$2,'123456','sandbox_ready')",[id(50),id(10)]);
  await run("insert into public.mpesa_stk_requests(id,organization_id,property_id,tenant_id,paybill_shortcode,account_reference,phone_number,amount,status,checkout_request_id,merchant_request_id,mpesa_receipt,callback_result_code,callback_payload,verification_status,stk_query_response_code,stk_query_result_code,stk_query_payload) values($1,$2,$3,$4,'123456','U40','254700000000',100,'callback_received','FIX-CHECKOUT','FIX-MERCHANT',$5,0,$6::jsonb,'query_matched','0',0,$7::jsonb)",[attempt,id(10),id(50),id(20),receipt,JSON.stringify(callback),JSON.stringify(statusQuery)]);
  await test('untrusted browser cannot finalize M-Pesa payment',async()=>{
    await role('authenticated',id(1));
    await denies(()=>q('select public.finalize_query_matched_mpesa_stk($1)',[attempt]),/Service role required/i);
    await role('postgres');
  });
  await test('verified synthetic M-Pesa settlement books and allocates atomically without Auth identity',async()=>{
    await role('service_role');
    const r=await one('select public.finalize_query_matched_mpesa_stk($1) as result',[attempt]);
    assert.equal(r.result.status,'confirmed');
    const again=await one('select public.finalize_query_matched_mpesa_stk($1) as result',[attempt]);
    assert.equal(again.result.status,'already_confirmed');
    assert.equal(again.result.payment_id,r.result.payment_id);
    await role('postgres');
    assert.equal((await one('select count(*)::int as n from public.payments where reference=$1',[receipt])).n,1);
    assert.equal(Number((await one('select outstanding_amount from public.invoices where id=$1',[id(100)])).outstanding_amount),400);
  });
  console.log('TOTAL',passed,'PASSED');
} catch(e) { console.error('TEST RUN STOPPED',e.message,e.code,e.detail,e.where); process.exitCode=1; }
finally{await db.close();}
