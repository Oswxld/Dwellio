import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
const read = file => readFileSync(new URL(file,import.meta.url),'utf8');
const id = n => '00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const hash='$argon2id$v=19$m=19456,t=2,p=1$'+'A'.repeat(22)+'$'+'B'.repeat(43);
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
let A,B,routeA,routeB,testRoute,liveChannel=id(901),providerAccount=id(900);
const requestRoute=(actor,property,mode='live',type='PAYBILL',shortcode='123456',account='RENT001')=>
 rpc('request_palpluss_route',[id(actor),id(property),mode,type,shortcode,account]);
const approve=(route,channel=liveChannel,account=providerAccount,type='PAYBILL',shortcode='123456',number='RENT001',evidence='FIXTURE-OWNERSHIP')=>
 rpc('approve_palpluss_route',[route.route_id,channel,account,type,shortcode,number,evidence]);
try {
 await db.exec(read('./baseline.sql'));
 await db.exec('alter table auth.users add column email_confirmed_at timestamptz default now()');
 for(let n of [1,2,3]){await run('insert into auth.users(id,email) values($1,$2)',[id(n),'fixture'+n+'@example.test']);await run('insert into public.profiles(id,full_name) values($1,$2)',[id(n),'Fixture '+n]);}
 await db.exec(read('./phase04_fixture.sql'));await db.exec(read('./phase05_fixture.sql'));
 for(const p of ['02','03','04','05'])await db.exec(read('../phase'+p+'.sql'));
 await seed(1,10,50,60,70,[40]);await seed(2,11,51,61,71,[41]);
 await run("insert into public.organization_members(organization_id,user_id,role,status) values($1,$2,'manager','active')",[id(10),id(3)]);

 await db.exec(read('../phase06a.sql'));await db.exec(read('../phase06b1.sql'));await db.exec(read('../phase06b2.sql'));await db.exec(read('../phase06c.sql'));
 await run('insert into dwellio_private.payment_operators(user_id) values($1)',[id(3)]);
 await db.exec(read('../phase07a.sql'));await db.exec(read('../phase07b.sql'));
 await role('service_role');
 A=await onboard(1,10,40,'fixture-a');B=await onboard(2,11,41,'fixture-b');
 routeA=await requestRoute(1,50);await approve(routeA);
 routeB=await requestRoute(2,51,'live','TILL_NUMBER','345678',null);
 await approve(routeB,id(902),providerAccount,'TILL_NUMBER','345678',null);
 testRoute=await requestRoute(1,50,'test');await approve(testRoute,null,null);
 await role('postgres');
 async function invoice(n,acct,unit){
   await run("insert into public.invoices(id,lease_id,unit_id,tenant_id,invoice_number,invoice_type,billing_period_start,billing_period_end,current_charges,total_payable,outstanding_amount) values($1,$2,$3,$4,$5,'regular','2025-12-01','2025-12-31',1500,1500,1500)",[id(n),acct.lease_id,id(unit),acct.tenant_id,'FIX-'+n]);
   await run("insert into public.invoice_lines(invoice_id,line_type,description,amount,is_receivable) values($1,'rent','Rent',1500,true)",[id(n)]);
 }
 await invoice(100,A,40);await invoice(101,B,41);
 const attempt=async (n,tx,org,property,acct,invoice,route,mode,status)=>{
  await run(`insert into dwellio_private.palpluss_attempts(id,organization_id,property_id,tenant_id,authorized_session_id,authorized_credential_version,route_id,mode,request_key,account_reference,phone_number,amount,destination_type,shortcode,destination_account_number,provider_channel_id,provider_account_id,provider_transaction_id,status)
  select $1,$2,$3,$4,$5,$5,r.id,r.mode,$6,$7,'254712345678',1500,r.destination_type,r.shortcode,r.account_number,r.provider_channel_id,r.provider_account_id,$8,$9 from dwellio_private.palpluss_routes r where r.id=$10`,[id(n),id(org),id(property),acct.tenant_id,id(invoice),id(n+1000),'DW'+n.toString(16).toUpperCase().padStart(10,'0'),tx===null?null:id(tx),status,route.route_id]);
 };
 await attempt(200,950,10,50,A,100,routeA,'live','failed');
 await attempt(201,951,11,51,B,101,routeB,'live','failed');
 await attempt(202,952,10,50,A,100,testRoute,'test','failed');
 await attempt(203,953,10,50,A,100,routeA,'live','pending');
 await attempt(204,null,10,50,A,100,routeA,'live','failed');
 const before={invoices:await q('select * from public.invoices order by id'),payments:await q('select * from public.payments'),profiles:await q('select * from public.profiles order by id'),auth:await q('select * from auth.users order by id')};
 await role('service_role');
 const entry=(n,tx,amount,category='charge',createdAt='2025-11-30T21:00:00Z',entryType=category==='charge'?'STK_FEE':'STK_FEE_REFUND')=>({id:id(n),transactionId:tx===null?null:id(tx),wallet:'service',category,direction:category==='charge'?'DEBIT':'CREDIT',amount,entryType,currency:'KES',createdAt});
 const imp=(actor,entries)=>rpc('import_usage_page',[id(actor),JSON.stringify(entries)]);
 const preview=(actor,org,month='2025-12-01')=>rpc('usage_preview',[id(actor),id(org),month]);
 const review=actor=>rpc('usage_review',[id(actor)]);
 const charge=entry(701,950,2.75), other=entry(702,951,4.2);
 const begin=actor=>rpc('usage_scan_begin',[id(actor)]);
 const work=(actor,s)=>rpc('usage_scan_work',[id(actor),s]);
 const record=(actor,s,count,cursor,next,entries)=>rpc('usage_scan_record',[id(actor),s,count,cursor,next,JSON.stringify(entries)]);
 const issue=(actor,org,month,scan,verification='Fixture reconciliation evidence')=>rpc('issue_usage_statement',[id(actor),id(org),month,scan,verification]);
 const account=(actor,org)=>rpc('usage_account',[id(actor),id(org)]);
 const detail=(actor,org,statement,offset=0)=>rpc('usage_statement_detail',[id(actor),id(org),statement,offset]);
 const receipt=(actor,org,ref,amount,received='2026-01-02T09:00:00Z')=>rpc('record_usage_receipt',[id(actor),id(org),ref,amount,received,'Meridian independently verified receipt']);
 const overview=actor=>rpc('usage_ops_overview',[id(actor),'Fixture Org']);
 let scan,dec,jan,feb,org2;
 const refund=entry(703,950,1.25,'refund','2025-12-31T21:00:00Z');
 const late=entry(704,950,1,'charge','2025-12-10T00:00:00Z');
 const freshScan=async(entries)=>{
  const s=await begin(3);const out=await record(3,s.scan_id,s.page_count,null,null,entries);
  assert.equal(out.state,'complete');return s.scan_id;
 };
 await test('private tables and all statement/scan/receipt RPCs unavailable to browser roles',async()=>{
  for(const r of ['anon','authenticated']){
   await role(r);await reject(()=>begin(3),'42501');await reject(()=>issue(3,10,'2025-12-01',id(999)),'42501');
   await reject(()=>account(1,10),'42501');await reject(()=>receipt(3,10,'USAGE-123',1),'42501');await reject(()=>overview(3),'42501');
   await reject(()=>q('select * from dwellio_private.usage_statements'),'42501');
  }
  await role('service_role');await reject(()=>q('select * from dwellio_private.usage_receipts'),'42501');
  await reject(()=>begin(1),'PT403');await reject(()=>overview(1),'PT403');await reject(()=>account(2,10),'PT403');
 });
 await test('scan resumes same cursor and cannot complete via skipped, stale or cyclic pages',async()=>{
  scan=(await begin(3)).scan_id;assert.equal((await begin(3)).scan_id,scan);
  assert.deepEqual(await work(3,scan),{page_count:0,cursor:null});
  await reject(()=>record(3,scan,1,'fake',null,[charge]),'PT409');
  assert.equal((await record(3,scan,0,null,'cursor-a',[charge])).state,'running');
  await reject(()=>issue(3,10,'2025-12-01',scan),'PT409');
  await reject(()=>record(3,scan,0,null,null,[charge]),'PT409');
  await reject(()=>record(3,scan,1,'cursor-a','cursor-a',[other]),'PT409');
  assert.equal((await record(3,scan,1,'cursor-a',null,[other,refund])).state,'complete');
  await reject(()=>work(3,scan),'PT409');
  assert.equal((await overview(3)).scan.state,'complete');
 });
 await test('issue only closed months with recent completed scan, explicit verification and organization scope',async()=>{
  await reject(()=>issue(1,10,'2025-12-01',scan),'PT403');
  await reject(()=>issue(3,10,'2199-01-01',scan),'PT409');
  await reject(()=>issue(3,10,'2025-12-01',scan,'x'),'PT400');
  await reject(()=>issue(3,10,'2025-12-01',id(999)),'PT409');
  dec=await issue(3,10,'2025-12-01',scan);assert.equal(dec.charges,2.75);assert.equal(dec.refunds,0);assert.equal(dec.closing_balance,2.75);
  org2=await issue(3,11,'2025-12-01',scan);assert.equal(org2.closing_balance,4.2);
  const a=await account(1,10);assert.equal(a.outstanding,2.75);assert.equal(a.statements.length,1);
  assert.equal((await account(2,11)).outstanding,4.2);await reject(()=>detail(2,10,dec.statement_id),'PT403');await reject(()=>detail(2,11,dec.statement_id),'PT404');
  assert.equal((await detail(1,10,dec.statement_id)).lines.length,1);
 });
 await test('statement replay is idempotent, months ordered, and direct edits blocked',async()=>{
  assert.deepEqual(await issue(3,10,'2025-12-01',scan),{statement_id:dec.statement_id,already_issued:true});
  await reject(()=>issue(3,10,'2026-02-01',scan),'PT409');
  await reject(()=>run('update dwellio_private.usage_statements set charges=0'),'42501');
 });
 await test('receipt independently verified by operations; partial payment and duplicate reference handling',async()=>{
  await reject(()=>receipt(1,10,'FEE-12345',1),'PT403');await reject(()=>receipt(3,10,'FEE-12345',1.001),'PT400');
  const r=await receipt(3,10,'FEE-12345',2);assert.equal(r.already_recorded,false);
  assert.equal((await account(1,10)).outstanding,.75);
  assert.deepEqual(await receipt(3,10,'fee-12345',2),{receipt_id:r.receipt_id,already_recorded:true});
  await reject(()=>receipt(3,11,'FEE-12345',2),'PT409');await reject(()=>receipt(3,10,'FEE-12345',2.1),'PT409');
  assert.equal((await account(1,10)).receipts.length,1);
 });
 await test('late evidence invalidates old scan; appears once on next statement, original dates retained',async()=>{
  await imp(3,[late]);await reject(()=>issue(3,10,'2026-01-01',scan),'PT409');
  scan=await freshScan([charge,other,refund,late]);
  jan=await issue(3,10,'2026-01-01',scan);assert.equal(jan.charges,1);assert.equal(jan.refunds,1.25);assert.equal(jan.closing_balance,.5);
  const a=await account(1,10);assert.equal(a.balance,.5);assert.equal(a.statements[1].closing_balance,2.75);
  const lines=await detail(1,10,jan.statement_id);assert.equal(lines.line_count,2);
  assert.ok(lines.lines.some(l=>l.wallet_entry_id===late.id&&l.occurred_at.startsWith('2025-12-10')));
 });
 await test('unknown provider item prevents issuance, not guessed or lost',async()=>{
  const orphan=entry(707,954,.5,'charge','2026-02-01T09:00:00Z');
  scan=await freshScan([charge,other,refund,late,orphan]);await reject(()=>issue(3,10,'2026-02-01',scan),'PT409');
  // Existing verified transaction identity becomes available, with no manual reassignment.
  await role('postgres');await run('update dwellio_private.palpluss_attempts set provider_transaction_id=$1 where id=$2',[id(954),id(204)]);await role('service_role');
  feb=await issue(3,10,'2026-02-01',scan);assert.equal(feb.charges,.5);assert.equal(feb.refunds,0);assert.equal(feb.closing_balance,1);
 });
 await test('refund and verified overpayment become credit without duplicate bill or mutable history',async()=>{
  await receipt(3,10,'FEE-ABCDE',2.5);const a=await account(1,10);assert.equal(a.outstanding,0);assert.equal(a.credit,1.5);
  const mar=await issue(3,10,'2026-03-01',scan);assert.equal(mar.charges,0);assert.equal(mar.refunds,0);assert.equal(mar.closing_balance,-1.5);
  assert.equal((await account(1,10)).credit,1.5);
 });
 await test('scan age and post-period coverage enforced',async()=>{
  await role('postgres');await run("update dwellio_private.usage_scans set completed_at=now()-interval '2 days' where id=$1",[scan]);await role('service_role');
  await reject(()=>issue(3,10,'2026-04-01',scan),'PT409');
 });
 await test('rent, invoices, profiles and Auth remain unchanged',async()=>{
  await role('postgres');assert.deepEqual(await q('select * from public.invoices order by id'),before.invoices);assert.deepEqual(await q('select * from public.payments'),before.payments);assert.deepEqual(await q('select * from public.profiles order by id'),before.profiles);assert.deepEqual(await q('select * from auth.users order by id'),before.auth);
 });
 console.log('TOTAL',passed,'PASSED');
}catch(e){console.error('FAIL',e.message,e.code,e.detail,e.where,e.stack);process.exitCode=1;}finally{await db.close()}
