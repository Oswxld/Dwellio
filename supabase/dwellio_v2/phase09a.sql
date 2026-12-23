-- Phase 09A: read-only landlord financial dashboard from canonical rent records.
begin;
create function public.dwellio_v2_financial_dashboard(p_actor_id uuid,p_org uuid,p_month date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_today date:=(now() at time zone 'Africa/Nairobi')::date;
 v_next date; v_start_at timestamptz; v_end_at timestamptz; result jsonb;
begin
 -- Only called through the service RPC after Edge verifies the user's JWT.
 -- Owner/admin/manager authorization mirrors the previous dashboard roles.
 if not exists(select 1 from public.organization_members m join public.organizations o on o.id=m.organization_id
   where m.user_id=p_actor_id and m.organization_id=p_org and m.status='active' and m.role in ('owner','admin','manager')
   and o.status='active' and o.deleted_at is null) then
  raise exception 'Financial dashboard access denied' using errcode='PT403';
 end if;
 if p_month is null or not isfinite(p_month) or p_month<date '2000-01-01' or p_month>date_trunc('month',v_today::timestamp)::date
    or extract(day from p_month)<>1 then raise exception 'Select a valid billing month' using errcode='PT400'; end if;
 v_next:=(p_month+interval '1 month')::date;
 v_start_at:=p_month::timestamp at time zone 'Africa/Nairobi';
 v_end_at:=v_next::timestamp at time zone 'Africa/Nairobi';

 -- One SQL statement: no separate cached financial summary table. Receivable
 -- lines deliberately exclude non-receivable carried-forward balances.
 with scoped as materialized (
  select i.id,i.tenant_id,i.billing_period_start,i.due_date,i.outstanding_amount,p.id property_id
  from public.invoices i
  join public.leases l on l.id=i.lease_id and l.tenant_id=i.tenant_id and l.unit_id=i.unit_id and l.organization_id=p_org
  join public.tenants t on t.id=i.tenant_id and t.organization_id=p_org
  join public.units u on u.id=i.unit_id join public.floors f on f.id=u.floor_id
  join public.buildings b on b.id=f.building_id join public.properties p on p.id=b.property_id and p.organization_id=p_org
  where i.status<>'void'
 ), cohort as materialized (
  select * from scoped where billing_period_start>=p_month and billing_period_start<v_next
 ), lines as (
  select il.invoice_id,sum(il.amount) assessed from cohort c join public.invoice_lines il on il.invoice_id=c.id
  where il.is_receivable group by il.invoice_id
 ), adjustments as (
  select a.invoice_id,coalesce(sum(a.amount) filter(where a.type='credit'),0) credits,
   coalesce(sum(a.amount) filter(where a.type='debit'),0) debits
  from cohort c join public.account_adjustments a on a.invoice_id=c.id and a.tenant_id=c.tenant_id and a.status='active'
  group by a.invoice_id
 ), deposits as (
  select da.invoice_id,sum(da.amount) applied from cohort c
  join public.deposit_allocations da on da.invoice_id=c.id
  join public.security_deposits d on d.id=da.security_deposit_id and d.tenant_id=c.tenant_id
  join public.leases l on l.id=d.lease_id and l.tenant_id=c.tenant_id and l.organization_id=p_org
  group by da.invoice_id
 ), allocations as (
  select pa.invoice_id,sum(pa.amount) collected from cohort c join public.payment_allocations pa on pa.invoice_id=c.id
  join public.payments p on p.id=pa.payment_id and p.tenant_id=c.tenant_id and p.status='completed'
  where not exists(select 1 from dwellio_private.rent_payment_reversals r where r.payment_id=p.id)
  group by pa.invoice_id
 ), detail as (
  select c.*,coalesce(l.assessed,0)+coalesce(a.debits,0) assessed,
   coalesce(a.credits,0) credits,coalesce(d.applied,0) deposits,coalesce(pa.collected,0) collected,
   greatest(coalesce(l.assessed,0)+coalesce(a.debits,0)-coalesce(a.credits,0)-coalesce(d.applied,0),0) expected
  from cohort c left join lines l on l.invoice_id=c.id left join adjustments a on a.invoice_id=c.id
  left join deposits d on d.invoice_id=c.id left join allocations pa on pa.invoice_id=c.id
 ), month_rollup as (
  select property_id,count(*) invoice_count,sum(assessed) assessed,sum(credits) credits,sum(deposits) deposits,
   sum(expected) expected,sum(collected) collected,sum(least(greatest(collected,0),expected)) credited_cash,
   sum(outstanding_amount) outstanding,
   count(*) filter(where outstanding_amount is distinct from greatest(expected-collected,0)) mismatch_count
  from detail group by property_id
 ), balances as (
  select property_id,sum(outstanding_amount) total_outstanding,
   coalesce(sum(outstanding_amount) filter(where due_date<v_today),0) arrears,
   coalesce(sum(outstanding_amount) filter(where due_date is null),0) undated_outstanding
  from scoped group by property_id
 ), properties as (
  select p.id property_id,p.name property_name,(p.status<>'active' or p.deleted_at is not null) archived,
   coalesce(m.invoice_count,0) invoice_count,coalesce(m.assessed,0) assessed,coalesce(m.credits,0) credits,coalesce(m.deposits,0) deposits,
   coalesce(m.expected,0) expected,coalesce(m.collected,0) collected,coalesce(m.credited_cash,0) credited_cash,
   coalesce(m.outstanding,0) outstanding,coalesce(m.mismatch_count,0) mismatch_count,
   coalesce(b.total_outstanding,0) total_outstanding,coalesce(b.arrears,0) arrears,coalesce(b.undated_outstanding,0) undated_outstanding
  from public.properties p left join month_rollup m on m.property_id=p.id left join balances b on b.property_id=p.id
  where p.organization_id=p_org and ((p.status='active' and p.deleted_at is null) or m.invoice_count>0 or b.total_outstanding>0)
 ), totals as (
  select coalesce(sum(invoice_count),0) invoice_count,coalesce(sum(assessed),0) assessed,coalesce(sum(credits),0) credits,
   coalesce(sum(deposits),0) deposits,coalesce(sum(expected),0) expected,coalesce(sum(collected),0) collected,
   coalesce(sum(credited_cash),0) credited_cash,coalesce(sum(outstanding),0) outstanding,coalesce(sum(mismatch_count),0) mismatch_count,
   coalesce(sum(total_outstanding),0) total_outstanding,coalesce(sum(arrears),0) arrears,coalesce(sum(undated_outstanding),0) undated_outstanding
  from properties
 ), received as (
  -- Receipt amount once, regardless of how many invoices received allocations.
  -- Historical gross receipts include owner-recorded reversals; deduction is
  -- reported separately in the calendar month the reversal actually occurred.
  select coalesce(sum(p.amount),0) gross,count(*) receipt_count
  from public.payments p join public.tenants t on t.id=p.tenant_id and t.organization_id=p_org
  where p.status='completed' and coalesce(p.paid_at,p.received_at)>=v_start_at and coalesce(p.paid_at,p.received_at)<v_end_at
 ), reversed as (
  select coalesce(sum(r.amount),0) amount,count(*) reversal_count
  from dwellio_private.rent_payment_reversals r where r.organization_id=p_org and r.reversed_at>=v_start_at and r.reversed_at<v_end_at
 )
 select jsonb_build_object('organization_id',p_org,'period_start',p_month,'as_of',v_today,'currency','KES',
  'invoice_count',t.invoice_count,'assessed',t.assessed,'credits',t.credits,'deposits',t.deposits,
  'expected',t.expected,'collected',t.collected,'outstanding',t.outstanding,
  'collection_rate',case when t.expected>0 and t.mismatch_count=0 then round(100*t.credited_cash/t.expected,2) else null end,
  'balance_mismatch_count',t.mismatch_count,'total_outstanding',t.total_outstanding,'arrears',t.arrears,'undated_outstanding',t.undated_outstanding,
  'cash_received',rc.gross,'cash_reversed',rv.amount,'cash_net',rc.gross-rv.amount,'receipt_count',rc.receipt_count,'reversal_count',rv.reversal_count,
  'properties',coalesce((select jsonb_agg(jsonb_build_object('property_id',p.property_id,'property_name',p.property_name,'archived',p.archived,
   'invoice_count',p.invoice_count,'expected',p.expected,'collected',p.collected,'outstanding',p.outstanding,'arrears',p.arrears,
   'total_outstanding',p.total_outstanding,'balance_mismatch_count',p.mismatch_count,
   'collection_rate',case when p.expected>0 and p.mismatch_count=0 then round(100*p.credited_cash/p.expected,2) else null end)
   order by p.property_name,p.property_id) from properties p),'[]'::jsonb))
 into result from totals t cross join received rc cross join reversed rv;
 return result;
end $$;
revoke all on function public.dwellio_v2_financial_dashboard(uuid,uuid,date) from public,anon,authenticated;
grant execute on function public.dwellio_v2_financial_dashboard(uuid,uuid,date) to service_role;
commit;
