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
let A,B,C;
try{
 await db.exec(read('./baseline.sql'));
 await db.exec('alter table auth.users add column email_confirmed_at timestamptz default now()');
 for(let n of [1,2,3]){await run('insert into auth.users(id,email) values($1,$2)',[id(n),'fixture'+n+'@example.test']);await run('insert into public.profiles(id,full_name) values($1,$2)',[id(n),'Fixture '+n]);}
 await db.exec(read('./phase04_fixture.sql'));
 await db.exec(read('../phase02.sql'));
 await db.exec(read('../phase03.sql'));
 await seed(1,10,50,60,70,[40,42,43,44,45,46]);
 await seed(2,11,51,61,71,[41,47]);
 const profiles=await q('select * from public.profiles order by id');
 const auth=await q('select * from auth.users order by id');
 await test('phase04 applies and does not change profiles or auth users',async()=>{
   await db.exec(read('../phase04.sql'));
   assert.deepEqual(await q('select * from public.profiles order by id'),profiles);
   assert.deepEqual(await q('select * from auth.users order by id'),auth);
 });
 await db.exec(read('../phase16l.sql'));
 await test('browser roles cannot use service-only onboarding or response RPCs',async()=>{
   for(const r of ['anon','authenticated']){
     await role(r);
     await reject(()=>rpc('admin_onboarding_access',[id(1),id(10)]),'42501');
     await reject(()=>rpc('admin_username_available',[id(1),id(10),'james']),'42501');
     await reject(()=>onboard(1,10,40,'james'),'42501');
     await reject(()=>rpc('tenant_respond_lease',[token(1),id(30),'accept']),'42501');
     await reject(()=>q('select public.create_tenant_with_lease($1,$2,$3,$4)',[id(10),person,contact,lease(40)]),'42501');
   }
 });
 await role('service_role');
 await test('verified actor cannot onboard into other organizations or hijack units',async()=>{
   await reject(()=>onboard(1,11,41,'james'),'PT403');
   await reject(()=>onboard(3,10,40,'james'),'PT403');
   await reject(()=>onboard(1,10,41,'james'),'PT404');
 });
 await test('username preflight permits only authorised organisation members and validates input',async()=>{
   assert.deepEqual(await rpc('admin_username_available',[id(1),id(10),' JAMES ']),{available:true});
   await reject(()=>rpc('admin_username_available',[id(1),id(11),'james']),'PT403');
   await reject(()=>rpc('admin_username_available',[id(3),id(10),'james']),'PT403');
   await reject(()=>rpc('admin_username_available',[id(1),id(10),'!bad']),'22023');
 });
 await test('managed tenant with no email creates tenant, emergency contact, lease and credentials atomically',async()=>{
   A=await onboard(1,10,40,'JAMES');
   assert.equal(A.organization_code,'fixture-10');assert.equal(A.username,'james');assert.equal(A.unit_status,'reserved');
   assert.equal(A.lease_status,'pending_confirmation');assert.ok(!('password_hash' in A));
   await role('postgres');
   const t=await one('select email,user_id,managed_auth_enabled from public.tenants where id=$1',[A.tenant_id]);
   assert.deepEqual(t,{email:null,user_id:null,managed_auth_enabled:true});
   assert.equal((await one('select status from public.units where id=$1',[id(40)])).status,'reserved');
   assert.equal((await one('select count(*)::int n from public.tenant_emergency_contacts where tenant_id=$1',[A.tenant_id])).n,1);
   const cred=await one('select username,must_change_password,password_hash from dwellio_private.tenant_credentials where tenant_id=$1',[A.tenant_id]);
   assert.deepEqual(cred,{username:'james',must_change_password:true,password_hash:hash});
   assert.equal((await one('select actor_id from public.lease_events where lease_id=$1',[A.lease_id])).actor_id,id(1));
   await role('service_role');
 });
 await test('username preflight detects reserved credentials only within their organisation',async()=>{
   assert.deepEqual(await rpc('admin_username_available',[id(1),id(10),'JAMES']),{available:false});
   assert.deepEqual(await rpc('admin_username_available',[id(2),id(11),'james']),{available:true});
   await role('postgres');
   await run('update dwellio_private.tenant_credentials set is_active=false where tenant_id=$1',[A.tenant_id]);
   await role('service_role');
   assert.deepEqual(await rpc('admin_username_available',[id(1),id(10),'james']),{available:false});
   await role('postgres');
   await run('update dwellio_private.tenant_credentials set is_active=true where tenant_id=$1',[A.tenant_id]);
   await role('service_role');
 });
 await test('matching Auth email remains contact-only; same username across organizations is allowed',async()=>{
   B=await onboard(2,11,41,'james',{email:'fixture3@example.test'});
   await role('postgres');
   const t=await one('select email,user_id from public.tenants where id=$1',[B.tenant_id]);
   assert.deepEqual(t,{email:'fixture3@example.test',user_id:null});
   await role('service_role');
 });
 await test('duplicate username rolls back tenant, contact, lease and reservation',async()=>{
   await reject(()=>onboard(1,10,42,'james'),'23505');
   await role('postgres');
   assert.equal((await one('select status from public.units where id=$1',[id(42)])).status,'vacant');
   for(const table of ['tenants','leases','tenant_emergency_contacts','dwellio_private.tenant_credentials']){
     const qualified=table.includes('.')?table:'public.'+table;
     assert.equal((await one('select count(*)::int n from '+qualified)).n,2);
   }
   await role('service_role');
 });
 await test('occupied or reserved unit, invalid financial/date or credential details fail safely',async()=>{
   await reject(()=>onboard(1,10,40,'other'),'PT409');
   await reject(()=>onboard(1,10,43,'other',{}, {rent_amount:-1}),'PT400');
   await reject(()=>onboard(1,10,43,'other',{}, {due_day:32}),'PT400');
   await reject(()=>onboard(1,10,43,'other',{}, {end_date:'2020-01-01'}),'PT400');
   await reject(()=>onboard(1,10,43,'other',{}, {rent_amount:'NaN'}),'PT400');
   await reject(()=>onboard(1,10,43,'other',{}, {},'plaintext'),'PT400');
   await reject(()=>onboard(1,10,43,'other',{email:'bad'}),'PT400');
 });
 await test('temporary-password session cannot accept a lease, tenant cannot respond to someone else’s lease',async()=>{
   await login(A,1);await login(B,2);
   await reject(()=>rpc('tenant_respond_lease',[token(1),A.lease_id,'accept']),'PT403');
   await change(1,3);await change(2,4);
   await reject(()=>rpc('tenant_respond_lease',[token(3),B.lease_id,'accept']),'PT404');
   await reject(()=>rpc('tenant_respond_lease',[token(3),A.lease_id,'bad']),'PT400');
 });
 await test('accept an in-progress lease with tenant actor and occupied unit, deny repeat',async()=>{
   const result=await rpc('tenant_respond_lease',[token(3),A.lease_id,'accept']);
   assert.equal(result.status,'active');
   await reject(()=>rpc('tenant_respond_lease',[token(3),A.lease_id,'accept']),'PT409');
   await role('postgres');
   const l=await one('select accepted_by,accepted_by_tenant_id,accepted_at,status from public.leases where id=$1',[A.lease_id]);
   assert.equal(l.accepted_by,null);assert.equal(l.accepted_by_tenant_id,A.tenant_id);assert.ok(l.accepted_at);
   assert.equal((await one('select status from public.units where id=$1',[id(40)])).status,'occupied');
   assert.equal((await one("select actor_tenant_id from public.lease_events where lease_id=$1 and event_type='accepted'",[A.lease_id])).actor_tenant_id,A.tenant_id);
   await role('service_role');
 });
 await test('decline releases unit and preserves declined audit record',async()=>{
   assert.equal((await rpc('tenant_respond_lease',[token(4),B.lease_id,'decline'])).status,'declined');
   await role('postgres');
   assert.equal((await one('select status from public.units where id=$1',[id(41)])).status,'vacant');
   assert.ok((await one('select declined_at from public.leases where id=$1',[B.lease_id])).declined_at);
   await role('service_role');
 });
 await test('future lease acceptance remains reserved, records tenant and acceptance date',async()=>{
   C=await onboard(1,10,42,'future',{}, {start_date:'2098-01-01',end_date:'2099-01-01'});
   await login(C,5);await change(5,6);
   assert.equal((await rpc('tenant_respond_lease',[token(6),C.lease_id,'accept'])).status,'not_moved_in_yet');
   await role('postgres');
   assert.equal((await one('select status from public.units where id=$1',[id(42)])).status,'reserved');
   await role('service_role');
 });
 await test('profile and auth contents are unchanged after all onboarding and tenant operations',async()=>{
   await role('postgres');
   assert.deepEqual(await q('select * from public.profiles order by id'),profiles);
   assert.deepEqual(await q('select * from auth.users order by id'),auth);
 });
 console.log('TOTAL',passed,'PASSED');
}catch(e){console.error('FAIL',e.message,e.code,e.detail,e.where);process.exitCode=1;}finally{await db.close()}

