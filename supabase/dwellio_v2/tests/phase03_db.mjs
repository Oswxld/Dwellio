import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
let passed=0;
const baseline = readFileSync(new URL('./baseline.sql', import.meta.url), 'utf8');
const phase02=readFileSync(new URL('../phase02.sql', import.meta.url),'utf8');
const phase03=readFileSync(new URL('../phase03.sql',import.meta.url),'utf8');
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
const credentialHash=(ch)=>'$argon2id$v=19$m=19456,t=2,p=1$'+'A'.repeat(22)+'$'+ch.repeat(43);
const hashA=credentialHash('B'), hashB=credentialHash('C'), hashC=credentialHash('D');
const token=n=>n.toString(16).padStart(64,'0');
const service=async()=>role('service_role');
const rpc=async(fn,args=[])=>{const params=args.map((_,i)=>'$'+(i+1)).join(','); return (await one('select public.dwellio_v2_'+fn+'('+params+') as value',args)).value;};
const provision=(owner,tenant,username,hash=hashA)=>rpc('admin_credentials',[id(owner),id(tenant),'provision',username,hash]);
const admin=(owner,tenant,action,hash=null)=>rpc('admin_credentials',[id(owner),id(tenant),action,null,hash]);
let aProof,bProof;
try{
 console.log((await one('select version()')).version);
 await db.exec(baseline);
 await db.exec('alter table auth.users add column email_confirmed_at timestamptz default now()');
 await seedIdentity();await db.exec(phase02);
 await seedOrg(10,1,20,30,40,50,60,70,80,90,100,'FIX-001');
 await seedOrg(11,2,21,31,41,51,61,71,81,91,101,'FIX-002');
 await run("update public.tenants set user_id=$1,email='synthetic3@example.test' where id=$2",[id(3),id(20)]);
 await test('Phase 03 migration applies with profile/auth row counts preserved',async()=>{
  await db.exec(phase03);
  assert.equal((await one('select count(*)::int as n from public.profiles')).n,3);
  assert.equal((await one('select count(*)::int as n from auth.users')).n,3);
 });
 await test('browser roles cannot invoke service-only RPCs or read private hashes',async()=>{
  for(const name of ['anon','authenticated']){
   await role(name,name==='authenticated'?id(1):'');
   await denies(()=>rpc('begin_login',['fixture-10','james']),/permission denied|42501/i);
   await denies(()=>provision(1,20,'james'),/permission denied|42501/i);
   await denies(()=>rpc('issue_session',[id(20),id(10),id(99),token(1)]),/permission denied|42501/i);
   await denies(()=>rpc('tenant_portal',[token(1)]),/permission denied|42501/i);
   await denies(()=>q('select password_hash from dwellio_private.tenant_credentials'),/permission denied|42501/i);
  }
  await role('postgres');
 });
 await test('administrator cannot provision a tenant in another organization',async()=>{
  await service();
  await denies(()=>provision(1,21,'james'),/Not authorized|PT403/i);
  await denies(()=>provision(3,20,'james'),/Not authorized|PT403/i);
 });
 await test('authorized provision unlinks legacy Auth while preserving profiles',async()=>{
  const a=await provision(1,20,'James');
  const b=await provision(2,21,'james');
  assert.equal(a.username,'james');assert.equal(b.username,'james');
  assert.equal(a.must_change_password,true);assert.equal(a.managed_auth_enabled,true);
  assert.ok(!('password_hash' in a));
  await role('postgres');
  const t=await one('select managed_auth_enabled,user_id,email from public.tenants where id=$1',[id(20)]);
  assert.deepEqual(t,{managed_auth_enabled:true,user_id:null,email:'synthetic3@example.test'});
  assert.equal((await one('select count(*)::int as n from public.profiles')).n,3);
  assert.equal((await one('select count(*)::int as n from auth.users')).n,3);
 });
 await test('verified legacy email cannot reclaim a managed tenant',async()=>{
  await role('authenticated',id(3));
  const c=await one('select public.claim_tenant_account() as value');
  assert.equal(c.value.status,'not_registered');
  await role('postgres');
  await denies(()=>run('update public.tenants set user_id=$1 where id=$2',[id(3),id(20)]),/check constraint|23514/i);
 });
 await test('direct browser cannot flip the managed-auth flag even with tenant table update permission',async()=>{
  await db.exec('grant select,update on public.tenants to authenticated; create policy fixture_direct_admin_update on public.tenants for update to authenticated using (true) with check(true); create policy fixture_direct_admin_read on public.tenants for select to authenticated using(true); alter table public.tenants enable row level security;');
  await role('authenticated',id(1));
  await denies(()=>run('update public.tenants set managed_auth_enabled=false where id=$1',[id(20)]),/Use managed credential provisioning|42501/i);
  await role('postgres');
 });
 await test('organization code disambiguates identical usernames',async()=>{
  await service();
  aProof=(await rpc('begin_login',['FIXTURE-10','JAMES'])).credential;
  bProof=(await rpc('begin_login',['fixture-11','james'])).credential;
  assert.equal(aProof.tenant_id,id(20));assert.equal(bProof.tenant_id,id(21));
  assert.equal(aProof.organization_id,id(10));assert.equal(bProof.organization_id,id(11));
  const no=(await rpc('begin_login',['fixture-10','nonexistent']));assert.equal(no.allowed,true);assert.equal(no.credential,null);
 });
 await test('per-account login limits persist in database and do not depend on account existence',async()=>{
  for(let i=0;i<4;i++) assert.equal((await rpc('begin_login',['fixture-10','nonexistent'])).allowed,true);
  const blocked=await rpc('begin_login',['fixture-10','nonexistent']);assert.equal(blocked.allowed,false);assert.equal(blocked.retry_after_seconds,900);
 });
 await test('initial session must change temporary password before portal',async()=>{
  const s=await rpc('issue_session',[aProof.tenant_id,aProof.organization_id,aProof.credential_version,token(1)]);
  assert.equal(s.must_change_password,true);assert.equal(s.tenant_id,id(20));assert.ok(!('password_hash'in s));
  await denies(()=>rpc('tenant_portal',[token(1)]),/Change temporary password|PT403/i);
  await denies(()=>rpc('tenant_invoices',[token(1),50,0]),/Change temporary password|PT403/i);
 });
 await test('mismatched tenant/org and stale password proof cannot issue a session',async()=>{
  await denies(()=>rpc('issue_session',[id(20),id(11),aProof.credential_version,token(2)]),/Invalid credentials|PT401/i);
  await denies(()=>rpc('issue_session',[id(20),id(10),id(999),token(2)]),/Invalid credentials|PT401/i);
 });
 await test('password change rotates token, invalidates other sessions and clears first-login restriction',async()=>{
  await rpc('issue_session',[id(20),id(10),aProof.credential_version,token(2)]);
  const proof=await rpc('begin_password_change',[token(1)]);
  assert.equal(proof.password_hash,hashA);
  await denies(()=>rpc('change_password',[token(1),id(999),hashB,token(3)]),/Session invalid|PT401/i);
  const changed=await rpc('change_password',[token(1),proof.credential_version,hashB,token(3)]);
  assert.equal(changed.must_change_password,false);
  for(const n of [1,2]) await denies(()=>rpc('session',[token(n)]),/Session invalid|PT401/i);
  await denies(()=>rpc('issue_session',[id(20),id(10),aProof.credential_version,token(4)]),/Invalid credentials|PT401/i);
  assert.equal((await rpc('session',[token(3)])).tenant_id,id(20));
 });
 await test('portal and invoice data is scoped only to session tenant/organization',async()=>{
  const portal=await rpc('tenant_portal',[token(3)]);assert.equal(portal.tenant.id,id(20));assert.equal(portal.organization.id,id(10));assert.equal(Number(portal.outstanding_balance),1000);
  const invoices=await rpc('tenant_invoices',[token(3),50,0]);
  assert.deepEqual(invoices.map(x=>x.id),[id(100)]);
  const detail=await rpc('tenant_invoice_detail',[token(3),id(100)]);assert.equal(detail.invoice.id,id(100));assert.equal(detail.lines.length,2);
  await denies(()=>rpc('tenant_invoice_detail',[token(3),id(101)]),/Invoice not found|PT404/i);
  await denies(()=>rpc('tenant_invoice_detail',[token(3),id(999)]),/Invoice not found|PT404/i);
 });
 await test('rotation revokes old token and preserves absolute expiry',async()=>{
  const old=await rpc('session',[token(3)]);
  const rotated=await rpc('rotate_session',[token(3),token(4)]);
  assert.equal(rotated.expires_at,old.expires_at);
  await denies(()=>rpc('session',[token(3)]),/Session invalid|PT401/i);
  assert.equal((await rpc('session',[token(4)])).tenant_id,id(20));
 });
 await test('logout revokes only presented token; expired sessions denied',async()=>{
  await rpc('logout',[token(4)]);await rpc('logout',[token(4)]);
  await denies(()=>rpc('session',[token(4)]),/Session invalid|PT401/i);
  const p=(await rpc('begin_login',['fixture-10','james'])).credential;
  await rpc('issue_session',[id(20),id(10),p.credential_version,token(5)]);
  await role('postgres');
  await run("update dwellio_private.tenant_sessions set created_at=now()-interval '2 hours',expires_at=now()-interval '1 hour' where token_hash=decode($1,'hex')",[token(5)]);
  await service();
  await denies(()=>rpc('tenant_portal',[token(5)]),/Session invalid|PT401/i);
 });
 await test('reset atomically invalidates sessions and login proofs; reactivation is explicit',async()=>{
  const p=(await rpc('begin_login',['fixture-10','james'])).credential;
  await rpc('issue_session',[id(20),id(10),p.credential_version,token(6)]);
  const reset=await admin(1,20,'reset',hashC);
  assert.equal(reset.must_change_password,true);
  await denies(()=>rpc('session',[token(6)]),/Session invalid|PT401/i);
  await denies(()=>rpc('issue_session',[id(20),id(10),p.credential_version,token(7)]),/Invalid credentials|PT401/i);
  const q1=(await rpc('begin_login',['fixture-10','james'])).credential;
  await rpc('issue_session',[id(20),id(10),q1.credential_version,token(7)]);
  await admin(1,20,'suspend');
  await denies(()=>rpc('session',[token(7)]),/Session invalid|PT401/i);
  assert.equal((await rpc('begin_login',['fixture-10','james'])).credential,null);
  const disabledReset=await admin(1,20,'reset',hashB);
  assert.equal(disabledReset.is_active,false);
  const active=await admin(1,20,'activate');assert.equal(active.is_active,true);
 });
 await test('tenant or organization status disables even a previously valid session',async()=>{
  const b=await rpc('issue_session',[id(21),id(11),bProof.credential_version,token(8)]);
  assert.equal(b.tenant_id,id(21));
  await role('postgres');
  await run('update public.organizations set deleted_at=now() where id=$1',[id(11)]);
  await service();
  await denies(()=>rpc('session',[token(8)]),/Session invalid|PT401/i);
 });
 await test('admin audit events have precise actor IDs; no raw credential/session secret in audit',async()=>{
  await role('postgres');
  const rows=await q("select actor_id,actor_tenant_id,action,metadata from public.audit_logs where entity_type='tenant_credentials'");
  assert.ok(rows.some(x=>x.actor_id===id(1)&&x.action==='managed_tenant_provision'));
  assert.ok(rows.some(x=>x.actor_tenant_id===id(20)&&x.action==='tenant_password_changed'));
  assert.ok(rows.every(x=>x.metadata===null));
 });
 console.log('TOTAL',passed,'PASSED');
}catch(e){console.error('TEST RUN STOPPED',e.message,e.code,e.detail,e.where);process.exitCode=1;}
finally{await db.close();}
