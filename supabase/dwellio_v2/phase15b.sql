-- Cash basis. Sum at source, retaining numeric precision. One snapshot per report.
begin;
create function public.dwellio_v2_annual_cash(p_org uuid,p_year integer,p_property uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 today date:=(now() at time zone 'Africa/Nairobi')::date;
 first_day date; after_year date; start_at timestamptz; end_at timestamptz; result jsonb;
begin
 perform dwellio_private.require_payment_owner(auth.uid(),p_org);
 if p_year is null or p_year not between 2000 and extract(year from today)
 then raise exception 'Select a current or previous year' using errcode='PT400'; end if;
 if p_property is not null and not exists(select from public.properties where organization_id=p_org and id=p_property)
 then raise exception 'Property unavailable' using errcode='PT403'; end if;
 first_day:=make_date(p_year,1,1);
 after_year:=least(make_date(p_year+1,1,1),today+1);
 start_at:=first_day::timestamp at time zone 'Africa/Nairobi';
 end_at:=after_year::timestamp at time zone 'Africa/Nairobi';
 with months as (
  select m::date as period from generate_series(first_day::timestamp,(after_year-1)::timestamp,interval '1 month') m
 ), receipts as materialized (
  select p.id,p.tenant_id,p.amount,date_trunc('month',coalesce(p.paid_at,p.received_at) at time zone 'Africa/Nairobi')::date period
  from public.payments p join public.tenants t on t.id=p.tenant_id
  where t.organization_id=p_org and p.status='completed'
   and coalesce(p.paid_at,p.received_at)>=start_at and coalesce(p.paid_at,p.received_at)<end_at
 ), gross as (
  select period,sum(amount) amount from receipts group by period
 ), allocated as (
  select r.period,sum(a.amount) amount from receipts r
  join public.payment_allocations a on a.payment_id=r.id
  join public.invoices i on i.id=a.invoice_id and i.tenant_id=r.tenant_id
  join public.leases l on l.id=i.lease_id and l.organization_id=p_org and l.unit_id=i.unit_id and l.tenant_id=i.tenant_id
  join public.units u on u.id=i.unit_id join public.floors f on f.id=u.floor_id
  join public.buildings b on b.id=f.building_id join public.properties pr on pr.id=b.property_id and pr.organization_id=p_org
  where p_property is null or pr.id=p_property group by r.period
 ), reversals as (
  select date_trunc('month',reversed_at at time zone 'Africa/Nairobi')::date period,sum(amount) amount
  from dwellio_private.rent_payment_reversals
  where organization_id=p_org and (p_property is null or property_id=p_property)
   and reversed_at>=start_at and reversed_at<end_at group by 1
 ), costs as materialized (
  select date_trunc('month',a.paid_on::timestamp)::date period,e.category,sum(a.amount) amount
  from dwellio_private.expense_payments a join dwellio_private.expenses e on e.id=a.expense_id
  left join dwellio_private.expense_voids v on v.payment_id=a.id
  where e.organization_id=p_org and (p_property is null or e.property_id=p_property)
    and v.payment_id is null and a.paid_on>=first_day and a.paid_on<after_year group by 1,2
 ), monthly as (
  select m.period,coalesce(case when p_property is null then g.amount else a.amount end,0) gross,
   case when p_property is null then coalesce(g.amount,0)-coalesce(a.amount,0) else 0 end unassigned,
   coalesce(r.amount,0) reversed,coalesce(c.amount,0) spent
  from months m left join gross g using(period) left join allocated a using(period)
  left join reversals r using(period) left join (select period,sum(amount) amount from costs group by period) c using(period)
 ), rows as (
  select *,gross-reversed-spent net from monthly
 ), categories as (
  select category,sum(amount) spent from costs group by category
 )
 select jsonb_build_object('organization_id',p_org,'property_id',p_property,'year',p_year,'through',after_year-1,
  'properties',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name) order by name,id)
   from public.properties where organization_id=p_org),'[]'),
  'months',jsonb_agg(r order by period),
  'totals',jsonb_build_object('gross',sum(gross),'unassigned',sum(unassigned),'reversed',sum(reversed),'spent',sum(spent),'net',sum(net)),
  'categories',coalesce((select jsonb_agg(c order by spent desc,category) from categories c),'[]'))
 into result from rows r;
 return result;
end $$;
revoke all on function public.dwellio_v2_annual_cash(uuid,integer,uuid) from public,anon,service_role;
grant execute on function public.dwellio_v2_annual_cash(uuid,integer,uuid) to authenticated;
commit;
