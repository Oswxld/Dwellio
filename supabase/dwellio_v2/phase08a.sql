-- Phase 08A: landlord-recorded full reversal of verified live PalPluss rent.
-- This is an accounting deduction ONLY. Never sends or refunds money.
begin;
create table dwellio_private.rent_payment_reversals (
 id uuid primary key default gen_random_uuid(),
 payment_id uuid not null unique references public.payments(id) on delete restrict,
 organization_id uuid not null references public.organizations(id) on delete restrict,
 tenant_id uuid not null,
 property_id uuid not null,
 amount numeric(12,2) not null check(amount>0),
 currency text not null default 'KES' check(currency='KES'),
 reversal_reference text not null unique check(reversal_reference ~ '^[A-Z0-9][A-Z0-9._/-]{3,79}$'),
 reversed_at timestamptz not null,
 recorded_at timestamptz not null default clock_timestamp(),
 recorded_by uuid not null references auth.users(id) on delete restrict,
 verification_reference text not null check(length(trim(verification_reference)) between 4 and 200),
 foreign key(tenant_id,organization_id) references public.tenants(id,organization_id) on delete restrict,
 foreign key(property_id,organization_id) references public.properties(id,organization_id) on delete restrict
);
create index rent_reversals_org_idx on dwellio_private.rent_payment_reversals(organization_id,recorded_at desc);
alter table dwellio_private.rent_payment_reversals enable row level security;
revoke all on dwellio_private.rent_payment_reversals from public,anon,authenticated,service_role;
create function dwellio_private.guard_rent_reversal_history() returns trigger
language plpgsql set search_path='' as $$
begin
 raise exception 'Recorded rent reversal history is immutable';
end $$;
revoke all on function dwellio_private.guard_rent_reversal_history() from public,anon,authenticated,service_role;
create trigger guard_rent_reversal_history before update or delete on dwellio_private.rent_payment_reversals
 for each row execute function dwellio_private.guard_rent_reversal_history();

-- The original payment and allocations remain the immutable gross history.
-- A confirmed full reversal excludes those original allocations from net paid.
-- Nothing is added to invoice receivables, deposits or usage statements.
create or replace function public.calculate_invoice_balance(p_invoice_id uuid)
returns table(total_receivable numeric,total_paid numeric,total_deposit_applied numeric,total_credits numeric,total_debits numeric,outstanding numeric)
language plpgsql security definer set search_path='' as $$
begin
 return query with receivables as (
  select coalesce(sum(il.amount),0) amount from public.invoice_lines il where il.invoice_id=p_invoice_id and il.is_receivable=true
 ), net_payments as (
  select coalesce(sum(pa.amount),0) amount from public.payment_allocations pa where pa.invoice_id=p_invoice_id
  and not exists(select 1 from dwellio_private.rent_payment_reversals r where r.payment_id=pa.payment_id)
 ), deposits as (
  select coalesce(sum(da.amount),0) amount from public.deposit_allocations da where da.invoice_id=p_invoice_id
 ), credits as (
  select coalesce(sum(a.amount),0) amount from public.account_adjustments a where a.invoice_id=p_invoice_id and a.type='credit' and a.status='active'
 ), debits as (
  select coalesce(sum(a.amount),0) amount from public.account_adjustments a where a.invoice_id=p_invoice_id and a.type='debit' and a.status='active'
 )
 select receivables.amount,net_payments.amount,deposits.amount,credits.amount,debits.amount,
 greatest(receivables.amount-net_payments.amount-deposits.amount-credits.amount+debits.amount,0)
 from receivables,net_payments,deposits,credits,debits;
end $$;
revoke all on function public.calculate_invoice_balance(uuid) from public,anon,authenticated;
grant execute on function public.calculate_invoice_balance(uuid) to service_role;

-- A scoped exact receipt lookup, not an arbitrary amount or free-text tenant
-- lookup. Resolve only recorded, fully verified live PalPluss rent payments.
create function public.dwellio_v2_rent_reversal_lookup(p_actor_id uuid,p_org uuid,p_reference text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb; ref text:=upper(trim(p_reference));
begin
 perform dwellio_private.require_payment_owner(p_actor_id,p_org);
 if ref is null or ref !~ '^[A-Z0-9]{6,32}$' then raise exception 'Invalid original M-Pesa receipt' using errcode='PT400'; end if;
 select jsonb_build_object('payment_id',p.id,'reference',p.reference,'amount',p.amount,'paid_at',p.paid_at,
  'tenant_name',t.full_name,'property_name',pr.name,'reversed',r.id is not null,'reversal_reference',r.reversal_reference,
  'reversed_at',r.reversed_at,'allocations',coalesce((select jsonb_agg(jsonb_build_object('invoice_id',i.id,'invoice_number',i.invoice_number,
  'amount',pa.amount,'outstanding',i.outstanding_amount) order by i.due_date nulls last,i.issued_at,i.created_at,i.id)
  from public.payment_allocations pa join public.invoices i on i.id=pa.invoice_id where pa.payment_id=p.id),'[]'::jsonb))
 into result from public.payments p join dwellio_private.palpluss_attempts a on a.id=p.palpluss_attempt_id
 join public.tenants t on t.id=a.tenant_id and t.organization_id=p_org
 join public.properties pr on pr.id=a.property_id and pr.organization_id=p_org
 left join dwellio_private.rent_payment_reversals r on r.payment_id=p.id
 where a.organization_id=p_org and a.mode='live' and a.status in ('confirmed','reversal_review')
 and p.status='completed' and p.payment_method='mpesa' and p.tenant_id=a.tenant_id
 and p.amount=a.amount and p.reference=a.receipt and upper(trim(p.reference))=ref;
 if result is null then raise exception 'Verified rent receipt not found' using errcode='PT404'; end if;
 return result;
end $$;

-- The actor is verified by Edge Auth, then membership is checked again in SQL.
-- Full externally verified reversals only. No provider calls, no operator-role
-- bypass, no arbitrary debit, no user-supplied amount or allocation selection.
create function public.dwellio_v2_record_rent_reversal(p_actor_id uuid,p_org uuid,p_payment_id uuid,
 p_reversal_reference text,p_reversed_at timestamptz,p_verification_reference text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare p public.payments%rowtype; a dwellio_private.palpluss_attempts%rowtype;
 r dwellio_private.rent_payment_reversals%rowtype; ref text:=upper(trim(p_reversal_reference));
 v_sum numeric; v_count bigint; v_valid bigint; item record; current_balance numeric;
begin
 perform dwellio_private.require_payment_owner(p_actor_id,p_org);
 if ref is null or ref !~ '^[A-Z0-9][A-Z0-9._/-]{3,79}$'
 or p_reversed_at is null or not isfinite(p_reversed_at) or p_reversed_at>clock_timestamp()
 or coalesce(length(trim(p_verification_reference)),0) not between 4 and 200 then
  raise exception 'Invalid verified reversal details' using errcode='PT400'; end if;
 select p0.* into p from public.payments p0 join dwellio_private.palpluss_attempts a0 on a0.id=p0.palpluss_attempt_id
 where p0.id=p_payment_id and a0.organization_id=p_org and a0.mode='live' and a0.status in ('confirmed','reversal_review')
 and p0.status='completed' and p0.payment_method='mpesa' and p0.tenant_id=a0.tenant_id and p0.amount=a0.amount
 and p0.reference=a0.receipt;
 if not found then raise exception 'Verified rent receipt not found' using errcode='PT404'; end if;
 select * into strict a from dwellio_private.palpluss_attempts where id=p.palpluss_attempt_id;
 if p.paid_at is null or p_reversed_at<p.paid_at then raise exception 'Reversal predates recorded payment' using errcode='PT400'; end if;

 -- Same tenant lock used by oldest-first rent allocation. This serializes
 -- deduction and subsequent payments, without locking another landlord.
 perform pg_advisory_xact_lock(hashtextextended('dwellio-payments:'||p.tenant_id::text,0));
 perform pg_advisory_xact_lock(hashtextextended('dwellio-rent-reversal:'||ref,0));
 select * into r from dwellio_private.rent_payment_reversals where payment_id=p.id;
 if found then
  if (r.organization_id,r.reversal_reference,r.reversed_at) is distinct from (p_org,ref,p_reversed_at)
   then raise exception 'Payment already reversed; prior history is immutable' using errcode='PT409'; end if;
  return jsonb_build_object('reversal_id',r.id,'already_recorded',true,'amount',r.amount);
 end if;
 if exists(select 1 from dwellio_private.rent_payment_reversals where reversal_reference=ref)
 or exists(select 1 from public.payments where upper(trim(reference))=ref)
 or exists(select 1 from dwellio_private.usage_receipts where reference=ref)
 then raise exception 'Reference already used' using errcode='PT409'; end if;

 -- No allocation may be missing, void, foreign or inconsistent. Only the
 -- original full allocation total can be restored; never rewrite it.
 perform 1 from public.invoices i join public.payment_allocations pa on pa.invoice_id=i.id
 where pa.payment_id=p.id order by i.id for update of i;
 select coalesce(sum(pa.amount),0),count(*),count(i.id)
 into v_sum,v_count,v_valid from public.payment_allocations pa
 left join dwellio_private.palpluss_property_invoices(a.tenant_id,a.organization_id,a.property_id) i on i.id=pa.invoice_id
 where pa.payment_id=p.id;
 if v_count=0 or v_valid<>v_count or v_sum<>p.amount then raise exception 'Original allocations need reconciliation' using errcode='PT409'; end if;
 for item in select i.id,i.outstanding_amount from public.invoices i join public.payment_allocations pa on pa.invoice_id=i.id
  where pa.payment_id=p.id order by i.id loop
  select outstanding into current_balance from public.calculate_invoice_balance(item.id);
  if item.outstanding_amount is distinct from current_balance then raise exception 'Invoice balance requires reconciliation' using errcode='PT409'; end if;
 end loop;
 insert into dwellio_private.rent_payment_reversals(payment_id,organization_id,tenant_id,property_id,amount,reversal_reference,reversed_at,recorded_by,verification_reference)
 values(p.id,p_org,a.tenant_id,a.property_id,p.amount,ref,p_reversed_at,p_actor_id,trim(p_verification_reference)) returning * into r;
 for item in select pa.invoice_id from public.payment_allocations pa where pa.payment_id=p.id order by pa.invoice_id loop
  perform public.refresh_invoice_balance(item.invoice_id);
 end loop;
 insert into public.audit_logs(organization_id,actor_id,entity_type,entity_id,action,metadata)
 values(p_org,p_actor_id,'rent_payment_reversal',r.id,'landlord_recorded_rent_reversal',
 jsonb_build_object('payment_id',p.id,'property_id',a.property_id,'amount',p.amount,'reversal_reference',ref));
 return jsonb_build_object('reversal_id',r.id,'already_recorded',false,'amount',p.amount);
exception when unique_violation then raise exception 'Reversal reference or payment already used' using errcode='PT409';
end $$;

-- Scoped contribution details for tenant/landlord reporting. Gross allocation
-- is historical; net paid is zero for a fully reversed payment.
create or replace function public.dwellio_v2_tenant_invoice_detail(p_token_hash text,p_invoice_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v record; v_invoice jsonb; v_lines jsonb; v_charges jsonb; v_payments jsonb; v_sources jsonb; v_totals jsonb;
begin
 select * into v from dwellio_private.require_portal_session(p_token_hash);
 v_invoice:=dwellio_private.portal_invoice_json(p_invoice_id,v.tenant_id,v.organization_id);
 if v_invoice is null then raise exception 'Invoice not found' using errcode='PT404'; end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',il.id,'type',il.line_type,'description',il.description,'amount',il.amount,
 'is_receivable',il.is_receivable,'quantity',il.quantity,'unit_rate',il.unit_rate) order by il.created_at,il.id),'[]'::jsonb)
 into v_lines from public.invoice_lines il where il.invoice_id=p_invoice_id;
 select coalesce(jsonb_agg(jsonb_build_object('id',il.id,'charge_type',il.line_type,'description',il.description,'amount',il.amount,
 'quantity',il.quantity,'unit_rate',il.unit_rate,'details','[]'::jsonb) order by il.created_at,il.id),'[]'::jsonb)
 into v_charges from public.invoice_lines il where il.invoice_id=p_invoice_id and il.line_type not in ('carried_forward','deposit_deduction','credit') and il.is_receivable;
 select coalesce(jsonb_agg(jsonb_build_object('source_invoice_id',src.id,'invoice_number',src.invoice_number,
 'period_start',src.billing_period_start,'amount',sources.amount) order by src.billing_period_start desc,src.id),'[]'::jsonb)
 into v_sources from (select s.source_invoice_id,sum(s.amount) amount from public.invoice_line_sources s
 join public.invoice_lines il on il.id=s.invoice_line_id where il.invoice_id=p_invoice_id and il.line_type='carried_forward'
 group by s.source_invoice_id) sources join dwellio_private.scoped_invoices(v.tenant_id,v.organization_id) src on src.id=sources.source_invoice_id;
 select coalesce(jsonb_agg(jsonb_build_object('payment_id',p.id,'amount_allocated',pa.amount,'reference',p.reference,
 'method',p.payment_method,'paid_at',p.paid_at,'reversed',r.id is not null,'reversed_at',r.reversed_at,
 'reversal_reference',r.reversal_reference,'net_amount',case when r.id is null then pa.amount else 0 end)
 order by p.paid_at,p.id),'[]'::jsonb) into v_payments
 from public.payment_allocations pa join public.payments p on p.id=pa.payment_id
 left join dwellio_private.rent_payment_reversals r on r.payment_id=p.id and r.organization_id=v.organization_id
 where pa.invoice_id=p_invoice_id and p.tenant_id=v.tenant_id and p.status='completed';
 select to_jsonb(t) into v_totals from public.calculate_invoice_balance(p_invoice_id) t;
 return jsonb_build_object('invoice',v_invoice,'balance_breakdown',v_totals,'lines',v_lines,
 'charges',v_charges,'balance_sources',v_sources,'payments',v_payments);
end $$;

-- The rent ledger's derived status does not modify PalPluss's actual status.
create or replace function dwellio_private.palpluss_attempt_public(a dwellio_private.palpluss_attempts)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('attempt_id',a.id,'property_id',a.property_id,'mode',a.mode,
 'status',case when exists(select 1 from public.payments p join dwellio_private.rent_payment_reversals r on r.payment_id=p.id where p.palpluss_attempt_id=a.id)
 then 'rent_reversed' when a.status='reserved' and a.created_at<now()-interval '2 minutes' then 'expired' else a.status end,
 'amount',a.amount,'created_at',a.created_at,'settled_at',a.settled_at,
 'receipt',case when a.status in ('confirmed','reversal_review','test_succeeded') then a.receipt else null end,
 'allocations',coalesce((select jsonb_agg(jsonb_build_object('invoice_id',i.id,'invoice_number',i.invoice_number,'amount',pa.amount)
 order by i.due_date nulls last,i.issued_at,i.created_at,i.id) from public.payments p
 join public.payment_allocations pa on pa.payment_id=p.id join public.invoices i on i.id=pa.invoice_id
 where p.palpluss_attempt_id=a.id and p.tenant_id=a.tenant_id),'[]'::jsonb))
$$;

-- Move-out validation in the deployed repo explicitly summed gross payment
-- allocations. Use the same net calculation instead, preserving every other
-- validation. If the real definition differs, fail staged preflight rather
-- than guessing. Some isolated fixtures do not install the move-out RPC.
do $$ declare f regprocedure:=to_regprocedure('public.process_move_out_invoice(uuid)'); src text; patched text;
begin
 if f is not null then
  src:=pg_get_functiondef(f);
  patched:=regexp_replace(src,
   'select[[:space:]]+coalesce\(sum\(pa.amount\),0\)[[:space:]]+into[[:space:]]+v_payments[[:space:]]+from[[:space:]]+public.payment_allocations[[:space:]]+pa[[:space:]]+join[[:space:]]+public.payments[[:space:]]+p[[:space:]]+on[[:space:]]+p.id=pa.payment_id[[:space:]]+where[[:space:]]+pa.invoice_id=v_source.id[[:space:]]+and[[:space:]]+p.status=''completed'';',
   'select total_paid into v_payments from public.calculate_invoice_balance(v_source.id);','i');
  if patched=src then raise exception 'Move-out payment calculation differs from staged source; review required'; end if;
  execute patched;
 end if;
end $$;
revoke all on function public.dwellio_v2_rent_reversal_lookup(uuid,uuid,text),
 public.dwellio_v2_record_rent_reversal(uuid,uuid,uuid,text,timestamptz,text),
 public.dwellio_v2_tenant_invoice_detail(text,uuid),dwellio_private.palpluss_attempt_public(dwellio_private.palpluss_attempts)
 from public,anon,authenticated;
grant execute on function public.dwellio_v2_rent_reversal_lookup(uuid,uuid,text),
 public.dwellio_v2_record_rent_reversal(uuid,uuid,uuid,text,timestamptz,text),
 public.dwellio_v2_tenant_invoice_detail(text,uuid) to service_role;
commit;
