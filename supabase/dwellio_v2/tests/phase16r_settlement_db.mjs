import {PGlite} from '@electric-sql/pglite'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const db=new PGlite()
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const sql=readFileSync(new URL('../phase16r.sql',import.meta.url),'utf8')
const q=async(s,args=[])=>(await db.query(s,args)).rows
const preview=async()=> (await q('select public.preview_move_out_invoice($1) as value',[id(4)]))[0].value
try{
 await db.exec(`
 create role anon;create role authenticated;
 create schema auth;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create table public.organization_members(organization_id uuid,user_id uuid,status text,role text);
 create table public.leases(id uuid,organization_id uuid,tenant_id uuid,unit_id uuid,status text,deposit_amount numeric,deleted_at timestamp);
 create table public.tenants(id uuid,organization_id uuid,deleted_at timestamp);
 create table public.move_out_inspections(id uuid,lease_id uuid,tenant_id uuid,unit_id uuid,organization_id uuid,status text);
 create table public.move_out_inspection_bills(inspection_id uuid,amount numeric);
 create table public.invoices(id uuid,lease_id uuid,tenant_id uuid,invoice_type text,status text,outstanding_amount numeric,invoice_number text,issued_at timestamptz);
 create table public.invoice_lines(invoice_id uuid,amount numeric,is_receivable boolean);
 create table public.security_deposits(id uuid,tenant_id uuid,lease_id uuid,amount numeric,status text);
 create table public.deposit_allocations(security_deposit_id uuid,invoice_id uuid,amount numeric);
 create table public.move_out_settlements(lease_id uuid,inspection_id uuid,invoice_id uuid);
 create table public.fixture_payments(invoice_id uuid,amount numeric);
 create function public.move_out_inspection_matches_property(uuid,uuid,uuid,uuid) returns boolean language sql stable as $$select true$$;
 create function public.calculate_invoice_balance(uuid) returns table(total_paid numeric) language sql stable as $$select coalesce(sum(amount),0) from public.fixture_payments where invoice_id=$1$$;
 create function public.process_move_out_invoice(uuid) returns jsonb language plpgsql as $$begin raise exception 'posting must never be called by preview';end$$;
 create function public.apply_deposit_deduction(uuid,uuid,numeric,text) returns void language plpgsql as $$begin raise exception 'no writes';end$$;
 create function public.refresh_invoice_balance(uuid) returns void language plpgsql as $$begin raise exception 'no writes';end$$;
 insert into public.organization_members values ('${id(1)}','${id(9)}','active','owner');
 insert into public.tenants values ('${id(2)}','${id(1)}',null);
 insert into public.leases values ('${id(3)}','${id(1)}','${id(2)}','${id(5)}','active',12000,null);
 insert into public.move_out_inspections values ('${id(4)}','${id(3)}','${id(2)}','${id(5)}','${id(1)}','completed');
 insert into public.move_out_inspection_bills values ('${id(4)}',2400),('${id(4)}',600);
 insert into public.invoices values ('${id(6)}','${id(3)}','${id(2)}','rent','issued',2000,'OLD1',now());
 insert into public.invoice_lines values ('${id(6)}',2500,true),('${id(6)}',1000,false);
 insert into public.fixture_payments values ('${id(6)}',500);
 insert into public.security_deposits values ('${id(7)}','${id(2)}','${id(3)}',12000,'held');
 `)
 await db.exec(sql)
 await assert.rejects(preview,/Authentication required/)
 await db.exec(`set request.jwt.claim.sub='${id(10)}';set role authenticated;`)
 await assert.rejects(preview,/Inspection unavailable/)
 await db.exec(`reset role; set request.jwt.claim.sub='${id(9)}';set role authenticated;`)
 let data=await preview()
 assert.equal(data.status,'ready')
 assert.deepEqual(data.figures,{arrears_total:2000,inspection_total:3000,additional_total:0,deposit_held:12000,deposit_applied:5000,tenant_payable:0,deposit_refundable:7000})
 await db.exec("reset role;update public.move_out_inspections set status='pending';")
 assert.match((await preview()).issues.join(' '),/Complete/)
 await db.exec("update public.move_out_inspections set status='completed';update public.security_deposits set amount=1000;")
 assert.equal((await preview()).status,'blocked')
 await db.exec("update public.leases set deposit_amount=1000;")
 data=await preview();assert.equal(data.figures.tenant_payable,4000);assert.equal(data.figures.deposit_refundable,0)
 await db.exec("update public.invoices set outstanding_amount=2100;")
 assert.match((await preview()).issues.join(' '),/reconciliation/)
 await db.exec("update public.invoices set outstanding_amount=2000;update public.security_deposits set status='refunded';")
 assert.match((await preview()).issues.join(' '),/not marked as held/)
 await db.exec("update public.security_deposits set status='held';")
 await db.exec(`insert into public.deposit_allocations values ('${id(7)}','${id(6)}',1);`)
 assert.equal((await preview()).status,'blocked')
 await db.exec("delete from public.deposit_allocations;delete from public.security_deposits;")
 assert.equal((await preview()).status,'blocked')
 await db.exec("update public.leases set deposit_amount=0;")
 assert.equal((await preview()).figures.tenant_payable,5000)
 await db.exec(`insert into public.invoices values ('${id(8)}','${id(3)}','${id(2)}','move_out','issued',0,'FINAL1',now());`)
 assert.match((await preview()).issues[0],/Existing move-out/)
 await db.exec(`insert into public.move_out_settlements values ('${id(3)}','${id(4)}','${id(8)}'); update public.leases set status='terminated';`)
 data=await preview();assert.equal(data.status,'processed');assert.equal(data.invoice_number,'FINAL1')
 assert.equal((await q('select count(*)::int n from public.invoices'))[0].n,2)
 assert.equal((await q('select count(*)::int n from public.move_out_settlements'))[0].n,1)
 await db.exec('set role anon');await assert.rejects(preview,/permission denied/)
 console.log('Phase 16R DB: permissions, reconciliation, deposit checks, refundable/owing, prior issue, and read-only verification passed.')
}finally{await db.close()}
