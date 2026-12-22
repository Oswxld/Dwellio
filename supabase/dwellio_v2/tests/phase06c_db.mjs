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

 await db.exec(read('../phase06a.sql'));await db.exec(read('../phase06b1.sql'));await db.exec(read('../phase06b2.sql'));await db.exec(read('../phase06c.sql'));
 await run('insert into dwellio_private.payment_operators(user_id) values($1)',[id(3)]);
 await run("insert into public.properties(id,organization_id,name) values($1,$2,'Second property')",[id(52),id(10)]);
 await role('service_role');
 const submit=(actor,property,type='PAYBILL',shortcode='123456',account='RENT')=>rpc('submit_payment_destination',[id(actor),id(property),type,shortcode,account,'Fixture Merchant']);
 const list=(actor,org)=>rpc('landlord_payment_routes',[id(actor),id(org)]);
 const queue=actor=>rpc('payment_ops_queue',[id(actor)]);
 const begin=(actor,route)=>rpc('begin_channel_registration',[id(actor),route.route_id,'Verified evidence reference']);
 const outcome=(actor,route,state,approval=null,channel=null,account=null,type=null,shortcode=null,number=null)=>rpc('channel_registration_outcome',[id(actor),route.route_id,state,approval,channel,account,type,shortcode,number]);
 const activate=(actor,route)=>rpc('activate_registered_channel',[id(actor),route.route_id]);
 const assign=(actor,property,route)=>rpc('assign_payment_destination',[id(actor),id(property),route.route_id]);
 let a,b,c,second,replace;
 await test('browser cannot call privileged gateway RPCs directly',async()=>{
  for(const r of ['anon','authenticated']){await role(r);await reject(()=>list(1,10),'42501');await reject(()=>submit(1,50),'42501');await reject(()=>queue(3),'42501');}
  await role('service_role');
 });
 await test('landlord owner only, organization scoped and pending until verified',async()=>{
  await reject(()=>submit(2,50),'PT403');await reject(()=>submit(3,50),'PT403');await reject(()=>list(2,10),'PT403');
  a=await submit(1,50);assert.equal(a.status,'pending');const rows=await list(1,10);
  assert.equal(rows.length,2);assert.equal(rows.find(p=>p.property_id===id(50)).routes[0].merchant_name,'Fixture Merchant');
  await reject(()=>submit(1,50),'PT409');
 });
 await test('only deliberately appointed platform operator can review all organizations',async()=>{
  await reject(()=>queue(1),'PT403'); await reject(()=>begin(1,a),'PT403');
  assert.equal(await rpc('payment_ops_access',[id(3)]),true);assert.equal((await queue(3)).length,1);
  await reject(()=>activate(3,a),'PT409');
 });
 await test('durable one-sender registration and exact matching provider evidence',async()=>{
  const claim=await begin(3,a);assert.equal(claim.shortcode,'123456');await reject(()=>begin(3,a),'PT409');
  await reject(()=>outcome(3,a,'registered',null,id(901),id(900),'PAYBILL','999999','RENT'),'PT400');
  await outcome(3,a,'registered',null,id(901),id(900),'PAYBILL','123456','RENT');
  assert.equal((await activate(3,a)).status,'approved');assert.equal((await queue(3)).length,0);
 });
 await test('assignment reuses verified destination within organization; cross-org blocked',async()=>{
  await reject(()=>assign(2,51,a),'PT404');second=await assign(1,52,a);assert.equal(second.status,'approved');
  await role('postgres');
  assert.equal((await one('select provider_channel_id from dwellio_private.palpluss_routes where id=$1',[second.route_id])).provider_channel_id,id(901));
  await role('service_role');
 });
 await test('other organization cannot claim same destination; rejection safely closes request',async()=>{
  b=await submit(2,51);await reject(()=>begin(3,b),'PT409');
  assert.equal((await rpc('reject_payment_destination',[id(3),b.route_id])).status,'rejected');
 });
 await test('replacement keeps previous active; provider approval pending or unknown is not active',async()=>{
  replace=await submit(1,50,'TILL_NUMBER','345678',null);
  await begin(3,replace);await outcome(3,replace,'provider_pending',id(909));
  await reject(()=>activate(3,replace),'PT409');
  await reject(()=>rpc('reject_payment_destination',[id(3),replace.route_id]),'PT409');
  await outcome(3,replace,'needs_review');
  const s=await rpc('channel_review_snapshot',[id(3),replace.route_id]);assert.equal(s.type,'TILL_NUMBER');
  assert.equal((await list(1,10)).find(p=>p.property_id===id(50)).routes.filter(r=>r.status==='approved').length,1);
  await outcome(3,replace,'registered',null,id(902),id(900),'TILL_NUMBER','345678',null);await activate(3,replace);
  const routes=(await list(1,10)).find(p=>p.property_id===id(50)).routes;assert.equal(routes.filter(r=>r.status==='approved').length,1);assert.equal(routes.find(r=>r.status==='approved').type,'TILL_NUMBER');
 });
 await test('no payments or profiles/Auth data changed',async()=>{
  await role('postgres');assert.equal((await one('select count(*)::int n from public.payments')).n,0);
  assert.deepEqual(await q('select * from public.profiles order by id'),profiles);assert.deepEqual(await q('select * from auth.users order by id'),auth);
 });
 console.log('TOTAL',passed,'PASSED');
}catch(e){console.error('FAIL',e.message,e.code,e.detail,e.where,e.stack);process.exitCode=1;}finally{await db.close()}
