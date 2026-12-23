-- New Dwellio offers only. Historical versions retain their fixed prices.
begin;
create table dwellio_private.tenant_rates(
 plan_id uuid primary key references meridian_billing.plan_versions(id)
);
alter table dwellio_private.tenant_rates enable row level security;
revoke all on dwellio_private.tenant_rates from public,anon,authenticated,service_role;
alter table meridian_billing.subscription_invoices add column tenant_count integer,
 add column tenant_rate integer,
 add constraint tenant_quote check ((tenant_count is null and tenant_rate is null) or
 (tenant_count is not null and tenant_rate is not null and tenant_count>0 and tenant_rate between 20 and 30
 and amount=tenant_count::numeric*tenant_rate and amount<=150000));

create function dwellio_private.billable_count(org uuid) returns integer language sql stable set search_path='' as $$
 select count(*)::integer from public.tenants where organization_id=org and status='active' and deleted_at is null
$$;

create function dwellio_private.price_subscription() returns trigger language plpgsql set search_path='' as $$
begin
 if exists(select from dwellio_private.tenant_rates where plan_id=new.plan_version_id) then
  select dwellio_private.billable_count(s.customer_id),v.monthly_amount into new.tenant_count,new.tenant_rate
   from meridian_billing.subscriptions s join meridian_billing.plan_versions v on v.id=new.plan_version_id
   where s.id=new.subscription_id;
  new.amount:=new.tenant_count::numeric*new.tenant_rate;
  if new.amount not between 1 and 150000 then raise exception 'Tenant total outside payment range' using errcode='PT409'; end if;
 end if;
 return new;
end $$;
create trigger snapshot_tenant_price before insert on meridian_billing.subscription_invoices
 for each row execute function dwellio_private.price_subscription();
revoke all on function dwellio_private.billable_count(uuid),dwellio_private.price_subscription() from public,anon,authenticated,service_role;

create or replace function public.dwellio_v2_meridian_plan(p_action text,p_code text,p_name text,p_amount integer,p_expected uuid,p_reason text,p_confirmed boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid:=dwellio_private.require_meridian_admin(); prev meridian_billing.plan_offers%rowtype;
 plan uuid; updated jsonb;
begin
 if p_confirmed is not true or p_action is null or p_action not in ('publish','withdraw') or p_code is null or p_code !~ '^[a-z][a-z0-9_]{1,39}$'
  or coalesce(length(trim(p_reason)),0) not between 4 and 200
 then raise exception 'Invalid plan request' using errcode='PT400'; end if;
 perform pg_advisory_xact_lock(hashtextextended('meridian-plan:dwellio:'||p_code,0));
 select * into prev from meridian_billing.plan_offers where product_code='dwellio' and plan_code=p_code for update;
 if prev.revision is distinct from p_expected then raise exception 'Plan changed. Refresh and review.' using errcode='PT409'; end if;
 if p_action='publish' then
  if p_amount is null or p_amount not between 20 and 30 or coalesce(length(trim(p_name)),0) not between 1 and 120
  then raise exception 'Use a plan name and a whole KES amount between 20 and 30' using errcode='PT400'; end if;
  plan:=meridian_billing.publish_plan('dwellio',p_code,p_name,p_amount,actor);
  insert into dwellio_private.tenant_rates values(plan);
 else
  if prev.available is not true or p_name is not null or p_amount is not null
  then raise exception 'No active offer to withdraw' using errcode='PT409'; end if;
  plan:=prev.plan_version_id;
 end if;
 perform meridian_billing.set_plan_offer(plan,p_action='publish',actor);
 select to_jsonb(o) into updated from meridian_billing.plan_offers o where product_code='dwellio' and plan_code=p_code;
 insert into dwellio_private.meridian_admin_events(actor_id,action,target,prior,result,reason)
 values(actor,p_action,p_code,case when prev.revision is not null then to_jsonb(prev) end,updated,trim(p_reason));
 return plan;
end $$;

create or replace function public.dwellio_v2_meridian_dashboard(p_filter text,p_search text,p_offset integer)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=dwellio_private.require_meridian_admin(); result jsonb; offers jsonb; history jsonb;
 today date:=(now() at time zone 'Africa/Nairobi')::date;
begin
 if p_filter is null or p_filter not in ('all','paid','expired','review','limited','grace','unpaid')
  or p_search is null or length(p_search)>100 or p_offset is null or p_offset<0
 then raise exception 'Invalid dashboard filters' using errcode='PT400'; end if;
 with reviews as (
  select distinct on (a.organization_id) a.organization_id,a.id,a.invoice_id,a.amount,a.created_at,
   coalesce((select e.review_reason from dwellio_private.subscription_webhook_inbox e
     where e.payload#>>'{transaction,external_reference}'=a.account_reference and e.review_reason is not null
     order by e.received_at desc,e.event_id limit 1),'UNVERIFIED_SUBMISSION') as reason
  from dwellio_private.subscription_payment_attempts a
  where a.status='needs_review' or exists(select 1 from dwellio_private.subscription_webhook_inbox e
   where e.payload#>>'{transaction,external_reference}'=a.account_reference and e.review_reason is not null)
  order by a.organization_id,a.created_at desc,a.id
 ), accounts as materialized (
  select o.id,o.name,o.slug,o.setup_completed and o.status='active' as ready,
   coalesce(p.enabled,false) as enabled,coalesce(p.grace_days,7) as grace_days,p.revision,
   dwellio_private.subscription_access(o.id)->>'state' as access_state,
   r.organization_id is not null as review,to_jsonb(r) as latest_review,
   i.id as invoice_id,i.period_end,i.amount,i.paid,v.name as plan_name,
   case when i.id is null then 'not_started' when i.period_end<=today then 'expired'
    when i.paid=i.amount then 'paid' else 'unpaid' end as billing_state
  from public.organizations o
  left join dwellio_private.meridian_subscription_accounts a on a.organization_id=o.id
  left join dwellio_private.subscription_access_policies p on p.organization_id=o.id
  left join reviews r on r.organization_id=o.id
  left join lateral (
   select b.*,meridian_billing.invoice_paid(b.id) as paid from meridian_billing.subscription_invoices b
   where b.subscription_id=a.subscription_id and b.period_start<=today order by b.period_start desc limit 1
  ) i on true
  left join meridian_billing.plan_versions v on v.id=i.plan_version_id
  where o.deleted_at is null and o.status<>'deleted'
 ), matching as (
  select * from accounts where (p_filter='all' or p_filter=billing_state or access_state=p_filter or (p_filter='review' and review))
   and strpos(lower(name||' '||slug),lower(trim(p_search)))>0
 ), page as (select * from matching order by lower(name),id limit 20 offset p_offset)
 select jsonb_build_object('counts',jsonb_build_object('all',count(*),'paid',count(*) filter(where billing_state='paid'),
 'expired',count(*) filter(where billing_state='expired'),'review',count(*) filter(where review),
 'limited',count(*) filter(where access_state='limited'),'grace',count(*) filter(where access_state='grace'),
 'unpaid',count(*) filter(where billing_state='unpaid')),
 'total',(select count(*) from matching),'rows',coalesce((select jsonb_agg(to_jsonb(page) order by lower(name),id) from page),'[]'::jsonb))
 into result from accounts;
 select coalesce(jsonb_agg(jsonb_build_object('code',o.plan_code,'name',v.name,'amount',v.monthly_amount,'per_tenant',exists(select from dwellio_private.tenant_rates where plan_id=v.id),
  'version',v.version,'available',o.available,'revision',o.revision) order by o.plan_code),'[]'::jsonb)
 into offers from meridian_billing.plan_offers o join meridian_billing.plan_versions v on v.id=o.plan_version_id where o.product_code='dwellio';
 select coalesce(jsonb_agg(to_jsonb(h) order by h.occurred_at desc,h.id),'[]'::jsonb) into history from (
  select e.id,e.action,e.target,e.reason,e.actor_id,e.occurred_at from dwellio_private.meridian_admin_events e
  order by e.occurred_at desc,e.id limit 20
 ) h;
 return result||jsonb_build_object('offers',offers,'history',history,'payment_operator',public.dwellio_v2_payment_ops_access(actor));
end $$;

create or replace function public.dwellio_v2_subscription_catalog(p_actor_id uuid,p_org uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare n integer; acct jsonb; plans jsonb; enabled boolean; today date:=(now() at time zone 'Africa/Nairobi')::date;
begin
 -- Existing adapter checks active owner/admin membership independently.
 acct:=public.dwellio_v2_subscription_account(p_actor_id,p_org);
 n:=dwellio_private.billable_count(p_org);
 select coalesce(jsonb_agg(jsonb_build_object('id',v.id,'plan_code',v.plan_code,'name',v.name,'version',v.version,
  'tenant_count',case when r.plan_id is not null then n end,
  'tenant_rate',case when r.plan_id is not null then v.monthly_amount end,
  'monthly_amount',v.monthly_amount*case when r.plan_id is null then 1 else n end,'currency',v.currency) order by v.monthly_amount,v.plan_code),'[]'::jsonb)
 into plans from meridian_billing.plan_offers o join meridian_billing.plan_versions v
 on v.id=o.plan_version_id and v.product_code=o.product_code and v.plan_code=o.plan_code
 left join dwellio_private.tenant_rates r on r.plan_id=v.id
 where o.product_code='dwellio' and o.available;
 select initial_invoice_enabled into enabled from dwellio_private.subscription_checkout_settings where singleton;
 return jsonb_build_object('organization_id',p_org,'account',acct,'plans',plans,
  'invoice_enabled',coalesce(enabled,false),'can_issue_initial_invoice',coalesce(enabled,false)
   and acct->>'latest_invoice' is null and jsonb_array_length(plans)>0,
  'proposed_start',today,'proposed_end',(today+interval '1 month')::date);
end $$;

alter function public.dwellio_v2_subscription_issue_initial(uuid,uuid,uuid,date) set schema dwellio_private;
revoke all on function dwellio_private.dwellio_v2_subscription_issue_initial(uuid,uuid,uuid,date) from public,anon,authenticated,service_role;
create function public.dwellio_v2_subscription_issue_initial(p_actor_id uuid,p_org uuid,p_plan uuid,p_expected_start date,p_expected_tenants integer default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 result:=dwellio_private.dwellio_v2_subscription_issue_initial(p_actor_id,p_org,p_plan,p_expected_start);
 if not exists(select from meridian_billing.subscription_invoices where id=(result->>'invoice_id')::uuid
  and tenant_count is not distinct from p_expected_tenants)
 then raise exception 'Tenant count changed. Refresh and confirm the new total.' using errcode='PT409'; end if;
 return result;
end $$;
revoke all on function public.dwellio_v2_subscription_issue_initial(uuid,uuid,uuid,date,integer) from public,anon,authenticated;
grant execute on function public.dwellio_v2_subscription_issue_initial(uuid,uuid,uuid,date,integer) to service_role;

alter function public.dwellio_v2_subscription_renew(uuid,uuid,uuid,uuid,date) set schema dwellio_private;
revoke all on function dwellio_private.dwellio_v2_subscription_renew(uuid,uuid,uuid,uuid,date) from public,anon,authenticated,service_role;
create function public.dwellio_v2_subscription_renew(p_actor_id uuid,p_org uuid,p_previous uuid,p_plan uuid,p_expected_start date,p_expected_tenants integer default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 result:=dwellio_private.dwellio_v2_subscription_renew(p_actor_id,p_org,p_previous,p_plan,p_expected_start);
 if not exists(select from meridian_billing.subscription_invoices where id=(result->>'invoice_id')::uuid
  and tenant_count is not distinct from p_expected_tenants)
 then raise exception 'Tenant count changed. Refresh and confirm the new total.' using errcode='PT409'; end if;
 return result;
end $$;
revoke all on function public.dwellio_v2_subscription_renew(uuid,uuid,uuid,uuid,date,integer) from public,anon,authenticated;
grant execute on function public.dwellio_v2_subscription_renew(uuid,uuid,uuid,uuid,date,integer) to service_role;

create table dwellio_private.billing_schedules(
 organization_id uuid primary key references public.organizations(id),
 day_number integer not null check(day_number between 1 and 31),
 actor uuid not null references auth.users(id)
);
alter table dwellio_private.billing_schedules enable row level security;
revoke all on dwellio_private.billing_schedules from public,anon,authenticated,service_role;

create function public.dwellio_v2_billing_schedule(p_org uuid,p_day integer default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor_id uuid:=auth.uid(); first_day date:=date_trunc('month',now() at time zone 'Africa/Nairobi')::date;
begin
 perform dwellio_private.require_payment_owner(actor_id,p_org);
 if p_day=0 then
  delete from dwellio_private.billing_schedules where organization_id=p_org;
 elsif p_day between 1 and 31 then
  insert into dwellio_private.billing_schedules values(p_org,p_day,actor_id)
   on conflict(organization_id) do update set day_number=p_day,actor=actor_id;
 elsif p_day is not null then raise exception 'Invalid day' using errcode='PT400';
 end if;
 return jsonb_build_object('day',coalesce((select day_number from dwellio_private.billing_schedules where organization_id=p_org),0),
  'drafts',(select count(*) from public.billing_cycles c join public.properties p on p.id=c.property_id
   where p.organization_id=p_org and p.status='active' and p.deleted_at is null and c.period_start=first_day and c.status='draft'));
end $$;
revoke all on function public.dwellio_v2_billing_schedule(uuid,integer) from public,anon,service_role;
grant execute on function public.dwellio_v2_billing_schedule(uuid,integer) to authenticated;

create function dwellio_private.open_monthly_drafts() returns integer language plpgsql set search_path='' as $$
declare today date:=(now() at time zone 'Africa/Nairobi')::date;
 first_day date:=date_trunc('month',today)::date;
 last_day date:=(first_day+interval '1 month - 1 day')::date;
 total integer;
begin
 insert into public.billing_cycles(property_id,period_start,period_end,status,created_by)
 select p.id,first_day,last_day,'draft',s.actor from dwellio_private.billing_schedules s
 join public.organizations o on o.id=s.organization_id and o.status='active' and o.deleted_at is null
 join public.organization_members m on m.organization_id=o.id and m.user_id=s.actor and m.status='active' and m.role in ('owner','admin')
 join public.properties p on p.organization_id=o.id and p.status='active' and p.deleted_at is null
 where today>=least(first_day+(s.day_number-1),last_day)
 and dwellio_private.subscription_access(o.id)->>'state'<>'limited'
 and not exists(select from public.billing_cycles c where c.property_id=p.id and c.period_start=first_day)
 on conflict(property_id,period_start,period_end) do nothing;
 get diagnostics total=row_count;
 return total;
end $$;
revoke all on function dwellio_private.open_monthly_drafts() from public,anon,authenticated,service_role;
commit;
