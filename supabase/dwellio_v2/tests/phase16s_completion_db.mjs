import {PGlite} from '@electric-sql/pglite'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const db=new PGlite()
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const q=async(s,args=[])=>(await db.query(s,args)).rows
const preview=async()=> (await q('select public.preview_move_out_sms($1) value',[id(4)]))[0].value
const claim=async()=> (await q("select public.claim_move_out_sms_delivery($1,'production',$2) value",[id(4),id(9)]))[0].value
try{
 await db.exec(`
 create role anon;create role authenticated;create role service_role;
 create schema auth;create schema dwellio_private;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create table public.organization_members(organization_id uuid,user_id uuid,status text,role text);
 create table public.organizations(id uuid,name text,status text,deleted_at timestamptz);
 create table public.leases(id uuid,organization_id uuid,tenant_id uuid,unit_id uuid);
 create table public.tenants(id uuid,organization_id uuid,phone text,deleted_at timestamptz);
 create table public.properties(id uuid,organization_id uuid,name text);
 create table public.buildings(id uuid,property_id uuid);
 create table public.floors(id uuid,building_id uuid);
 create table public.units(id uuid,floor_id uuid,name text);
 create table public.invoices(id uuid,lease_id uuid,tenant_id uuid,unit_id uuid,invoice_type text,status text,invoice_number text);
 create table public.move_out_settlements(id uuid,lease_id uuid,invoice_id uuid,arrears_total numeric,inspection_total numeric,additional_total numeric,deposit_held numeric,deposit_applied numeric,tenant_payable numeric,deposit_refundable numeric);
 create table public.move_out_sms_deliveries(invoice_id uuid primary key,phone text,message_snapshot text,status text,environment text,attempt_count int default 1,provider_message_id text,provider_status text,provider_cost numeric,error_message text,accepted_at timestamptz,attempted_at timestamptz default now(),updated_at timestamptz default now());
 insert into public.organization_members values ('${id(1)}','${id(9)}','active','owner');
 insert into public.organizations values ('${id(1)}','SKL Homes','active',null);
 insert into public.tenants values ('${id(2)}','${id(1)}','0712345418',null);
 insert into public.leases values ('${id(3)}','${id(1)}','${id(2)}','${id(5)}');
 insert into public.invoices values ('${id(4)}','${id(3)}','${id(2)}','${id(5)}','move_out','issued','FMO-2026-12-004');
 insert into public.properties values ('${id(6)}','${id(1)}','Ridge Court');
 insert into public.buildings values ('${id(7)}','${id(6)}');
 insert into public.floors values ('${id(8)}','${id(7)}');
 insert into public.units values ('${id(5)}','${id(8)}','B04');
 insert into public.move_out_settlements values ('${id(10)}','${id(3)}','${id(4)}',4000,3000,0,12000,7000,0,5000);
 `)
 const phase14=readFileSync(new URL('../phase14a.sql',import.meta.url),'utf8')
 await db.exec(phase14.slice(phase14.indexOf('create function dwellio_private.sms_phone('),phase14.indexOf('-- Poll committed records.')))
 await db.exec(readFileSync(new URL('../phase16s.sql',import.meta.url),'utf8'))
 await db.exec(`set request.jwt.claim.sub='${id(11)}';set role authenticated;`)
 await assert.rejects(preview,/Final settlement unavailable/)
 await db.exec(`reset role;set request.jwt.claim.sub='${id(9)}';set role authenticated;`)
 const p=await preview()
 assert.equal(p.recipient_mask,'+254 7•• ••• 418')
 assert.equal(p.message,'SKL Homes: Final statement FMO-2026-12-004 for Ridge Court B04 is ready. Payable: KSh 0.00. Refundable deposit: KSh 5000.00.')
 assert.equal(p.can_send,true)
 await assert.rejects(claim,/permission denied/)
 await db.exec('reset role;')
 assert.equal((await q('select count(*)::int n from public.move_out_sms_deliveries'))[0].n,0)
 const c=await claim();assert.equal(c.message,p.message);assert.equal(c.phone,'+254712345418')
 assert.equal((await claim()).reason,'already_sending')
 await db.exec("update public.move_out_sms_deliveries set status='unknown';")
 assert.equal((await claim()).reason,'already_unknown')
 await db.exec("update public.move_out_sms_deliveries set status='failed';")
 assert.equal((await claim()).claimed,true)
 assert.equal((await q('select attempt_count from public.move_out_sms_deliveries'))[0].attempt_count,2)
 await db.exec("update public.move_out_sms_deliveries set status='accepted';")
 assert.equal((await claim()).reason,'already_accepted')
 await db.exec("update public.tenants set phone='invalid';")
 assert.equal((await preview()).can_send,false)
 await db.exec("update public.organizations set name=repeat('X',250);")
 assert.match((await preview()).message,/^Dwellio:/); assert.ok((await preview()).message.length<=160)
 await db.exec("update public.invoices set status='void';")
 await assert.rejects(preview,/Final settlement unavailable/)
 console.log('Phase 16S SQL: scoped read-only preview, exact claim payload, masked number, one segment, invalid phone, blocked duplicate/unknown, explicit failed retry, and void protection passed.')
}finally{await db.close()}
