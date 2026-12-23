-- Meridian administration for Dwellio. No admins are enrolled by this migration.
begin;
create table dwellio_private.meridian_admins (
 user_id uuid primary key references auth.users(id) on delete cascade,
 enabled boolean not null default false
);
create table dwellio_private.meridian_admin_events (
 id uuid primary key default gen_random_uuid(),
 actor_id uuid not null references auth.users(id) on delete restrict,
 occurred_at timestamptz not null default clock_timestamp(),
 action text not null check(action in ('publish','withdraw','access')),
 target text not null,
 prior jsonb, result jsonb not null,
 reason text not null check(length(trim(reason)) between 4 and 200)
);
create index meridian_events_recent on dwellio_private.meridian_admin_events(occurred_at desc,id);
create trigger immutable_admin_history before update or delete on dwellio_private.meridian_admin_events
 for each row execute function meridian_billing.reject_history_edit();
alter table dwellio_private.meridian_admins enable row level security;
alter table dwellio_private.meridian_admin_events enable row level security;
revoke all on dwellio_private.meridian_admins,dwellio_private.meridian_admin_events from public,anon,authenticated,service_role;

create function dwellio_private.require_meridian_admin()
returns uuid language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=auth.uid();
begin
 if not exists(select 1 from dwellio_private.meridian_admins m join auth.users u on u.id=m.user_id
  where m.user_id=actor and m.enabled and u.email_confirmed_at is not null)
 then raise exception 'Meridian administrator access required' using errcode='PT403'; end if;
 return actor;
end $$;
revoke all on function dwellio_private.require_meridian_admin() from public,anon,authenticated,service_role;

-- The same version token protects plan availability changes and price changes.
alter table meridian_billing.plan_offers add column revision uuid not null default gen_random_uuid();
alter table dwellio_private.subscription_access_policies add column revision uuid not null default gen_random_uuid();
create function dwellio_private.mark_admin_revision() returns trigger language plpgsql set search_path='' as $$
begin new.revision:=gen_random_uuid(); return new; end $$;
revoke all on function dwellio_private.mark_admin_revision() from public,anon,authenticated,service_role;
create trigger offer_revision before update on meridian_billing.plan_offers
 for each row execute function dwellio_private.mark_admin_revision();
create trigger access_revision before update on dwellio_private.subscription_access_policies
 for each row execute function dwellio_private.mark_admin_revision();

create function public.dwellio_v2_meridian_plan(p_action text,p_code text,p_name text,p_amount integer,p_expected uuid,p_reason text,p_confirmed boolean)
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
  if p_amount is null or p_amount not between 1 and 150000 or coalesce(length(trim(p_name)),0) not between 1 and 120
  then raise exception 'Use a plan name and a whole KES amount between 1 and 150000' using errcode='PT400'; end if;
  plan:=meridian_billing.publish_plan('dwellio',p_code,p_name,p_amount,actor);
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

create function public.dwellio_v2_meridian_policy(p_org uuid,p_enabled boolean,p_days integer,p_expected uuid,p_reason text,p_confirmed boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=dwellio_private.require_meridian_admin(); prev dwellio_private.subscription_access_policies%rowtype;
 updated dwellio_private.subscription_access_policies%rowtype; ready boolean;
begin
 if p_confirmed is not true or p_enabled is null or p_days is null or p_days not between 0 and 90 or coalesce(length(trim(p_reason)),0) not between 4 and 200
 then raise exception 'Specify grace days and a reason' using errcode='PT400'; end if;
 select setup_completed and status='active' into ready from public.organizations where id=p_org and deleted_at is null for update;
 if not found then raise exception 'Organization unavailable' using errcode='PT404'; end if;
 if p_enabled and ready is not true then raise exception 'Complete workspace setup before enabling enforcement' using errcode='PT409'; end if;
 select * into prev from dwellio_private.subscription_access_policies where organization_id=p_org for update;
 if prev.revision is distinct from p_expected then raise exception 'Policy changed. Refresh and review.' using errcode='PT409'; end if;
 insert into dwellio_private.subscription_access_policies(organization_id,enabled,grace_days)
 values(p_org,p_enabled,p_days) on conflict(organization_id) do update set enabled=excluded.enabled,grace_days=excluded.grace_days
 returning * into updated;
 insert into dwellio_private.meridian_admin_events(actor_id,action,target,prior,result,reason)
 values(actor,'access',p_org::text,case when prev.revision is not null then to_jsonb(prev) end,to_jsonb(updated),trim(p_reason));
 return dwellio_private.subscription_access(p_org);
end $$;

create function public.dwellio_v2_meridian_dashboard(p_filter text,p_search text,p_offset integer)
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
 select coalesce(jsonb_agg(jsonb_build_object('code',o.plan_code,'name',v.name,'amount',v.monthly_amount,
  'version',v.version,'available',o.available,'revision',o.revision) order by o.plan_code),'[]'::jsonb)
 into offers from meridian_billing.plan_offers o join meridian_billing.plan_versions v on v.id=o.plan_version_id where o.product_code='dwellio';
 select coalesce(jsonb_agg(to_jsonb(h) order by h.occurred_at desc,h.id),'[]'::jsonb) into history from (
  select e.id,e.action,e.target,e.reason,e.actor_id,e.occurred_at from dwellio_private.meridian_admin_events e
  order by e.occurred_at desc,e.id limit 20
 ) h;
 return result||jsonb_build_object('offers',offers,'history',history,'payment_operator',public.dwellio_v2_payment_ops_access(actor));
end $$;

revoke all on function public.dwellio_v2_meridian_plan(text,text,text,integer,uuid,text,boolean),
 public.dwellio_v2_meridian_policy(uuid,boolean,integer,uuid,text,boolean),
 public.dwellio_v2_meridian_dashboard(text,text,integer) from public,anon,authenticated,service_role;
grant execute on function public.dwellio_v2_meridian_plan(text,text,text,integer,uuid,text,boolean),
 public.dwellio_v2_meridian_policy(uuid,boolean,integer,uuid,text,boolean),
 public.dwellio_v2_meridian_dashboard(text,text,integer) to authenticated;
commit;
