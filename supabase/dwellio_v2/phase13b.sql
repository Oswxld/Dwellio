-- Dwellio collections and statement comparison. Read-only, admin-only.
begin;
create index meridian_payment_month_idx on meridian_billing.payment_events(occurred_at);
create index meridian_usage_month_idx on dwellio_private.usage_receipts(received_at);

-- Limit to Dwellio's subscription bindings and Meridian usage receipts.
-- A wallet fee, tenant payment, prompt or callback is never a collection.
create view dwellio_private.meridian_cash_entries as
select e.reference,e.occurred_at,e.invoice_id,a.organization_id,
 case when e.kind='receipt' then 'subscription' else 'reversal' end as source,
 case when e.kind='receipt' then e.amount else -e.amount end as amount
from meridian_billing.payment_events e
join meridian_billing.subscription_invoices i on i.id=e.invoice_id
join dwellio_private.meridian_subscription_accounts a on a.subscription_id=i.subscription_id
where i.product_code='dwellio'
union all
select u.reference,u.received_at,null::uuid,u.organization_id,'usage',u.amount
from dwellio_private.usage_receipts u;
revoke all on dwellio_private.meridian_cash_entries from public,anon,authenticated,service_role;

create function public.dwellio_v2_meridian_revenue(p_month date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare today date:=(now() at time zone 'Africa/Nairobi')::date; finish date; cutoff timestamptz;
 trend jsonb; plans jsonb; metrics jsonb;
begin
 perform dwellio_private.require_meridian_admin();
 if p_month is null or not isfinite(p_month) or p_month<date '2000-01-01' or p_month>today or extract(day from p_month)<>1
 then raise exception 'Choose a valid Nairobi billing month' using errcode='PT400'; end if;
 finish:=(p_month+interval '1 month')::date;
 cutoff:=least(now(),finish::timestamp at time zone 'Africa/Nairobi');
 with months as (
  select (p_month-n*interval '1 month')::date as month from generate_series(0,5) n
 ), totals as (
  select date_trunc('month',occurred_at at time zone 'Africa/Nairobi')::date as month,
   sum(amount) filter(where source='subscription') as subscriptions,
   -sum(amount) filter(where source='reversal') as reversals,
   sum(amount) filter(where source='usage') as usage, sum(amount) as net,count(*) as entries
  from dwellio_private.meridian_cash_entries
  where occurred_at>=(p_month-interval '5 months') at time zone 'Africa/Nairobi' and occurred_at<cutoff
  group by 1
 )
 select jsonb_agg(jsonb_build_object('month',m.month,'subscriptions',coalesce(t.subscriptions,0),
  'reversals',coalesce(t.reversals,0),'usage',coalesce(t.usage,0),'net',coalesce(t.net,0),
  'entries',coalesce(t.entries,0)) order by m.month) into trend
 from months m left join totals t using(month);

 -- Snapshot coverage as of the end of the selected month or today. Later
 -- reversal events affect their own month and subsequent coverage only.
 with coverage as (
  select a.organization_id,i.id,i.amount,v.plan_code,v.name,v.version,
    coalesce(sum(case when e.kind='receipt' then e.amount else -e.amount end),0) as paid
  from dwellio_private.meridian_subscription_accounts a
  join meridian_billing.subscription_invoices i on i.subscription_id=a.subscription_id
  join meridian_billing.plan_versions v on v.id=i.plan_version_id
  left join meridian_billing.payment_events e on e.invoice_id=i.id and e.occurred_at<cutoff
  where i.period_start<=least(today,finish-1) and i.period_end>least(today,finish-1) and i.issued_at<cutoff
  group by a.organization_id,i.id,v.plan_code,v.name,v.version
 ), mix as (
  select plan_code,name,version,count(*) as accounts,count(*) filter(where paid=amount) as active,
   sum(amount-paid) as due,coalesce(sum(amount) filter(where paid=amount),0) as monthly_value
  from coverage group by plan_code,name,version
 )
 select coalesce(jsonb_agg(to_jsonb(mix) order by monthly_value desc,plan_code,version),'[]'::jsonb),
 jsonb_build_object('as_of',least(today,finish-1),'active',coalesce(sum(active),0),
  'unpaid',coalesce(sum(accounts-active),0),'due',coalesce(sum(due),0),'monthly_value',coalesce(sum(monthly_value),0))
 into plans,metrics from mix;
 return jsonb_build_object('trend',trend,'plans',plans,'metrics',metrics);
end $$;

-- Compare a complete statement for one Nairobi month. Amounts are signed
-- decimal strings to avoid floating point equality and silent rounding.
create function public.dwellio_v2_meridian_compare(p_month date,p_entries jsonb,p_filter text,p_offset integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb; today date:=(now() at time zone 'Africa/Nairobi')::date;
begin
 perform dwellio_private.require_meridian_admin();
 if p_month is null or not isfinite(p_month) or p_month<date '2000-01-01' or p_month>today or extract(day from p_month)<>1
  or p_offset is null or p_offset<0 or p_filter is null or p_filter not in ('all','exceptions','matched')
  or jsonb_typeof(p_entries) is distinct from 'array'
 then raise exception 'Invalid comparison' using errcode='PT400'; end if;
 if jsonb_array_length(p_entries)>2000 or exists (
  select 1 from jsonb_array_elements(p_entries) x
  where jsonb_typeof(x)<>'object' or jsonb_typeof(x->'reference') is distinct from 'string'
   or jsonb_typeof(x->'amount') is distinct from 'string'
   or upper(trim(x->>'reference')) !~ '^[A-Z0-9][A-Z0-9._/-]{3,79}$'
   or x->>'amount' !~ '^-?[0-9]{1,12}([.][0-9]{1,2})?$'
   or x->>'amount' ~ '^-?0+([.]0+)?$'
   or (x-'reference'-'amount')<>'{}'::jsonb
 ) then raise exception 'Invalid statement line or statement exceeds 2000 rows' using errcode='PT400'; end if;
 with statement_rows as (
  select upper(trim(x->>'reference')) as reference,count(*) as copies,
   case when count(*)=1 then min((x->>'amount')::numeric) end as stated
  from jsonb_array_elements(p_entries) x group by 1
 ), ledger as (
  select c.reference,c.source,c.amount,c.invoice_id,o.name as organization,c.occurred_at
  from dwellio_private.meridian_cash_entries c join public.organizations o on o.id=c.organization_id
  where c.occurred_at>=p_month::timestamp at time zone 'Africa/Nairobi'
   and c.occurred_at<least(now(),(p_month+interval '1 month') at time zone 'Africa/Nairobi')
 ), compared as (
  select reference,s.copies,s.stated,l.amount,l.source,l.organization,l.invoice_id,l.occurred_at,
   case when s.copies>1 then 'duplicate' when l.amount is null then 'statement_only'
    when s.stated is null then 'ledger_only' when l.amount<>s.stated then 'mismatch' else 'matched' end as status
  from ledger l full join statement_rows s using(reference)
 ), filtered as (
  select * from compared where p_filter='all' or (p_filter='exceptions' and status<>'matched')
   or (p_filter='matched' and status='matched')
 ), page as (select * from filtered order by status,reference limit 25 offset p_offset)
 select jsonb_build_object('matched',count(*) filter(where status='matched'),
  'exceptions',count(*) filter(where status<>'matched'),'ledger_net',coalesce(sum(amount),0),
  'statement_net',(select coalesce(sum((x->>'amount')::numeric),0) from jsonb_array_elements(p_entries) x),
  'total',(select count(*) from filtered),
  'rows',coalesce((select jsonb_agg(to_jsonb(page) order by status,reference) from page),'[]'::jsonb))
 into result from compared;
 return result;
end $$;
revoke all on function public.dwellio_v2_meridian_revenue(date),public.dwellio_v2_meridian_compare(date,jsonb,text,integer)
 from public,anon,authenticated,service_role;
grant execute on function public.dwellio_v2_meridian_revenue(date),public.dwellio_v2_meridian_compare(date,jsonb,text,integer)
 to authenticated;
commit;
