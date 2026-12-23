-- Phase 09B: shared, read-only tenant account statement and dated activity.
begin;
create function dwellio_private.tenant_statement(p_tenant uuid,p_org uuid,p_month date,p_limit integer,p_offset integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_today date:=(now() at time zone 'Africa/Nairobi')::date;
 v_start timestamptz; v_end timestamptz; result jsonb;
begin
 if p_limit is null or p_limit not between 1 and 50 or p_offset is null or p_offset not between 0 and 100000
 or (p_month is not null and (not isfinite(p_month) or p_month<date '2000-01-01' or
 p_month>date_trunc('month',v_today::timestamp)::date or extract(day from p_month)<>1))
 then raise exception 'Invalid statement period or page' using errcode='PT400'; end if;
 if p_month is not null then
  v_start:=p_month::timestamp at time zone 'Africa/Nairobi';
  v_end:=(p_month+interval '1 month') at time zone 'Africa/Nairobi';
 end if;
 with tenant as materialized (
  select id,full_name from public.tenants where id=p_tenant and organization_id=p_org
 ), all_invoices as materialized (
  select i.id,i.invoice_number,i.status,i.issued_at,i.created_at,i.due_date,i.outstanding_amount,i.previous_balance,
   p.name property_name,u.name unit_name,i.billing_period_start
  from tenant t join public.invoices i on i.tenant_id=t.id
  join public.leases l on l.id=i.lease_id and l.tenant_id=t.id and l.unit_id=i.unit_id and l.organization_id=p_org
  join public.units u on u.id=i.unit_id join public.floors f on f.id=u.floor_id
  join public.buildings b on b.id=f.building_id join public.properties p on p.id=b.property_id and p.organization_id=p_org
 ), invoices as materialized (
  select * from all_invoices where status<>'void'
 ), payment_rows as materialized (
  select p.id,p.amount,p.payment_method,p.reference,coalesce(p.paid_at,p.received_at) paid_at,
   r.id reversal_id,r.amount reversal_amount,r.reversal_reference,r.reversed_at
  from tenant t join public.payments p on p.tenant_id=t.id and p.status='completed'
  left join dwellio_private.rent_payment_reversals r on r.payment_id=p.id and r.tenant_id=t.id and r.organization_id=p_org
 ), alloc as materialized (
  select a.id,a.payment_id,a.invoice_id,a.amount,a.allocated_at,
   i.invoice_number,i.property_name,i.unit_name,i.status,i.due_date,i.issued_at,i.created_at invoice_created_at
  from payment_rows p join public.payment_allocations a on a.payment_id=p.id
  join all_invoices i on i.id=a.invoice_id
 ), payment_totals as (
  select p.id,p.amount,p.payment_method,p.reference,p.paid_at,p.reversal_id,p.reversal_amount,p.reversal_reference,p.reversed_at,
  count(a.id) allocation_count,coalesce(sum(a.amount) filter(where a.status<>'void'),0) valid_allocated
  from payment_rows p left join alloc a on a.payment_id=p.id
  group by p.id,p.amount,p.payment_method,p.reference,p.paid_at,p.reversal_id,p.reversal_amount,p.reversal_reference,p.reversed_at
 ), line_totals as (
  select i.id,coalesce(sum(l.amount) filter(where l.is_receivable),0) receivable
  from invoices i left join public.invoice_lines l on l.invoice_id=i.id group by i.id
 ), adjustment_rows as materialized (
  select a.id,a.invoice_id,a.type,a.amount,a.created_at
  from invoices i join public.account_adjustments a on a.invoice_id=i.id and a.tenant_id=p_tenant
  where a.status='active' and a.type in ('credit','debit')
 ), adjustment_totals as (
  select invoice_id,coalesce(sum(amount) filter(where type='credit'),0) credits,
   coalesce(sum(amount) filter(where type='debit'),0) debits from adjustment_rows group by invoice_id
 ), deposit_rows as materialized (
  select a.id,a.invoice_id,a.amount,a.allocated_at from invoices i
  join public.deposit_allocations a on a.invoice_id=i.id
  join public.security_deposits d on d.id=a.security_deposit_id and d.tenant_id=p_tenant
  join public.leases l on l.id=d.lease_id and l.tenant_id=p_tenant and l.organization_id=p_org
 ), deposit_totals as (
  select invoice_id,sum(amount) applied from deposit_rows group by invoice_id
 ), net_allocations as (
  select a.invoice_id,sum(a.amount) collected from alloc a join payment_rows p on p.id=a.payment_id
  where a.status<>'void' and p.reversal_id is null group by a.invoice_id
 ), detail as materialized (
  select i.*,coalesce(lt.receivable,0) receivable,coalesce(ad.debits,0) debits,coalesce(ad.credits,0) credits,
   coalesce(d.applied,0) deposits,coalesce(n.collected,0) collected,
   greatest(coalesce(lt.receivable,0)+coalesce(ad.debits,0)-coalesce(ad.credits,0)-coalesce(d.applied,0),0) expected
  from invoices i left join line_totals lt on lt.id=i.id left join adjustment_totals ad on ad.invoice_id=i.id
  left join deposit_totals d on d.invoice_id=i.id left join net_allocations n on n.invoice_id=i.id
 ), invoice_totals as (
  select count(*) invoice_count,coalesce(sum(receivable+debits),0) assessed,coalesce(sum(credits),0) credits,
   coalesce(sum(deposits),0) deposits,coalesce(sum(expected),0) expected,coalesce(sum(collected),0) allocated_net,
   coalesce(sum(outstanding_amount),0) outstanding,coalesce(sum(outstanding_amount) filter(where due_date<v_today),0) arrears,
   coalesce(sum(outstanding_amount) filter(where due_date is null),0) undated_outstanding,
   count(*) filter(where outstanding_amount is distinct from greatest(expected-collected,0)) balance_mismatch_count
  from detail
 ), cash_totals as (
  select coalesce(sum(amount),0) cash_received,coalesce(sum(reversal_amount),0) cash_reversed,
   coalesce(sum(greatest(amount-valid_allocated,0)) filter(where reversal_id is null),0) unapplied_cash
  from payment_totals
 ), events as (
  select i.id,'invoice'::text kind,i.issued_at occurred_at,i.receivable amount,i.invoice_number reference,i.id invoice_id,
   i.property_name,i.unit_name,jsonb_build_object('status',i.status,'billing_period_start',i.billing_period_start,'due_date',i.due_date,
    'carried_forward',i.previous_balance,'debits',i.debits,'credits',i.credits,'deposits',i.deposits,'net_allocated',i.collected,'outstanding',i.outstanding_amount) details
  from detail i
  union all
  select a.id,a.type,a.created_at,a.amount,i.invoice_number,i.id,i.property_name,i.unit_name,'{}'::jsonb
  from adjustment_rows a join invoices i on i.id=a.invoice_id
  union all
  select d.id,'deposit',d.allocated_at,d.amount,i.invoice_number,i.id,i.property_name,i.unit_name,'{}'::jsonb
  from deposit_rows d join invoices i on i.id=d.invoice_id
  union all
  select p.id,'payment',p.paid_at,p.amount,p.reference,null::uuid,null::text,null::text,
   jsonb_build_object('method',p.payment_method,'reversed',p.reversal_id is not null,'reversed_at',p.reversed_at,
    'net_amount',case when p.reversal_id is null then p.amount else 0 end,'allocated_gross',p.valid_allocated,
    'allocation_count',p.allocation_count,'unapplied',case when p.reversal_id is null then greatest(p.amount-p.valid_allocated,0) else 0 end)
  from payment_totals p
  union all
  select p.reversal_id,'reversal',p.reversed_at,p.reversal_amount,p.reversal_reference,null::uuid,null::text,null::text,
   jsonb_build_object('original_payment_id',p.id,'original_receipt',p.reference)
  from payment_totals p where p.reversal_id is not null
 ), filtered as materialized (
  select * from events where p_month is null or (occurred_at>=v_start and occurred_at<v_end)
 ), page as (
  select * from filtered order by occurred_at desc,kind,id limit p_limit offset p_offset
 ), rendered as (
  select e.*,case when e.kind='payment' then
    e.details||jsonb_build_object('allocations',coalesce((select jsonb_agg(to_jsonb(a) order by a.due_date nulls last,a.issued_at,a.invoice_created_at,a.invoice_id,a.id) from
     (select a.id,a.invoice_id,a.invoice_number,a.property_name,a.unit_name,a.amount,a.allocated_at,a.status,a.due_date,a.issued_at,a.invoice_created_at
      from alloc a where a.payment_id=e.id order by a.due_date nulls last,a.issued_at,a.invoice_created_at,a.invoice_id,a.id limit 50)a),'[]'::jsonb))
   else e.details end event_details
  from page e
 )
 select jsonb_build_object('tenant_id',t.id,'organization_id',p_org,'tenant_name',t.full_name,'as_of',v_today,'currency','KES',
  'period_start',p_month,'limit',p_limit,'offset',p_offset,'activity_count',(select count(*) from filtered),
  'summary',to_jsonb(i)||to_jsonb(c)||jsonb_build_object('cash_net',c.cash_received-c.cash_reversed),
  'entries',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'kind',e.kind,'occurred_at',e.occurred_at,'amount',e.amount,
   'reference',e.reference,'invoice_id',e.invoice_id,'property_name',e.property_name,'unit_name',e.unit_name,'details',e.event_details)
   order by e.occurred_at desc,e.kind,e.id) from rendered e),'[]'::jsonb))
 into result from tenant t cross join invoice_totals i cross join cash_totals c;
 if result is null then raise exception 'Tenant not found' using errcode='PT404'; end if;
 return result;
end $$;

-- Tenant scope comes only from the current password-changed, non-revoked
-- managed session. Landlord scope comes only from an independently verified
-- Auth actor and current organization membership.
create function public.dwellio_v2_tenant_statement(p_token_hash text,p_month date default null,p_limit integer default 25,p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v record;
begin
 select * into v from dwellio_private.require_portal_session(p_token_hash);
 return dwellio_private.tenant_statement(v.tenant_id,v.organization_id,p_month,p_limit,p_offset);
end $$;
create function public.dwellio_v2_landlord_tenant_statement(p_actor_id uuid,p_org uuid,p_tenant_id uuid,p_month date default null,p_limit integer default 25,p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not exists(select 1 from public.organization_members m join public.organizations o on o.id=m.organization_id
 where m.user_id=p_actor_id and m.organization_id=p_org and m.status='active' and m.role in ('owner','admin','manager')
 and o.status='active' and o.deleted_at is null) then raise exception 'Access denied' using errcode='PT403'; end if;
 return dwellio_private.tenant_statement(p_tenant_id,p_org,p_month,p_limit,p_offset);
end $$;
revoke all on function dwellio_private.tenant_statement(uuid,uuid,date,integer,integer) from public,anon,authenticated,service_role;
revoke all on function public.dwellio_v2_tenant_statement(text,date,integer,integer),public.dwellio_v2_landlord_tenant_statement(uuid,uuid,uuid,date,integer,integer) from public,anon,authenticated;
grant execute on function public.dwellio_v2_tenant_statement(text,date,integer,integer),public.dwellio_v2_landlord_tenant_statement(uuid,uuid,uuid,date,integer,integer) to service_role;
commit;
