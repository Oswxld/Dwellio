-- Included tenant SMS. Stage after 13B and the two existing SMS delivery schemas.
begin;
create table dwellio_private.tenant_sms_config (
 singleton boolean primary key default true check(singleton),
 -- Set to the verified all-in upper bound per single SMS across networks.
 rate_kes numeric(7,4) check(rate_kes>0 and rate_kes<=2)
);
insert into dwellio_private.tenant_sms_config default values;
create table dwellio_private.tenant_sms_options (
 organization_id uuid primary key references public.organizations(id),
 receipts_since timestamptz, reminders boolean not null default false,
 updated_by uuid not null references auth.users(id), updated_at timestamptz not null default now()
);
create table dwellio_private.tenant_sms_log (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null,tenant_id uuid not null,
 foreign key(tenant_id,organization_id) references public.tenants(id,organization_id),
 kind text not null check(kind in ('monthly','move_out','receipt','reminder')),
 source_id uuid not null,environment text not null check(environment in ('sandbox','production')),
 actor_id uuid references auth.users(id),month date not null,rate_kes numeric(7,4) not null,
 state text not null default 'sending' check(state in ('sending','accepted','failed','unknown')),
 attempted_at timestamptz not null default clock_timestamp(),provider_id text,provider_cost text
);
create unique index sms_one_submission on dwellio_private.tenant_sms_log(environment,kind,source_id)
 where state<>'failed';
create index sms_tenant_cost on dwellio_private.tenant_sms_log(tenant_id,month,environment);
create index sms_org_usage on dwellio_private.tenant_sms_log(organization_id,month);
alter table dwellio_private.tenant_sms_config enable row level security;
alter table dwellio_private.tenant_sms_options enable row level security;
alter table dwellio_private.tenant_sms_log enable row level security;
revoke all on dwellio_private.tenant_sms_config,dwellio_private.tenant_sms_options,dwellio_private.tenant_sms_log from public,anon,authenticated,service_role;

create function public.dwellio_v2_sms_options(p_org uuid,p_receipts boolean default null,p_reminders boolean default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); opts dwellio_private.tenant_sms_options%rowtype; stats jsonb;
begin
 perform dwellio_private.require_payment_owner(actor,p_org);
 if (p_receipts is null)<>(p_reminders is null) then raise exception 'Specify both preferences' using errcode='PT400'; end if;
 if p_receipts is not null then
  insert into dwellio_private.tenant_sms_options as o(organization_id,receipts_since,reminders,updated_by)
  values(p_org,case when p_receipts then clock_timestamp() end,p_reminders,actor)
  on conflict(organization_id) do update set receipts_since=case when p_receipts then coalesce(o.receipts_since,excluded.receipts_since) end,
    reminders=excluded.reminders,updated_by=actor,updated_at=clock_timestamp();
 end if;
 select * into opts from dwellio_private.tenant_sms_options where organization_id=p_org;
 select jsonb_build_object('accepted',count(*) filter(where state='accepted'),
  'uncertain',count(*) filter(where state in ('sending','unknown')),'failed',count(*) filter(where state='failed'))
 into stats from dwellio_private.tenant_sms_log where organization_id=p_org and environment='production'
  and month=date_trunc('month',now() at time zone 'Africa/Nairobi')::date;
 return stats||jsonb_build_object('receipts',opts.receipts_since is not null,'reminders',coalesce(opts.reminders,false));
end $$;
revoke all on function public.dwellio_v2_sms_options(uuid,boolean,boolean) from public,anon,authenticated,service_role;
grant execute on function public.dwellio_v2_sms_options(uuid,boolean,boolean) to authenticated;

-- Replace the long move-out SMS with a compact summary from the same settlement.
create or replace function public.claim_move_out_sms_delivery(
  p_invoice_id uuid, p_environment text, p_actor_id uuid
) returns jsonb
language plpgsql security definer set search_path = ''
as $claim$
declare
  v record;
  v_message text;
  v_phone text;
  v_claimed uuid;
  v_status text;
begin
  if p_environment not in ('sandbox','production') then
    raise exception 'Unsupported SMS environment';
  end if;
  select i.id, i.invoice_number, i.status::text as invoice_status,
         i.invoice_type::text as invoice_type,
         l.organization_id, t.full_name, t.phone as tenant_phone,
         p.name as property_name, u.name as unit_name,
         s.id as settlement_id, s.arrears_total, s.inspection_total,
         s.additional_total, s.deposit_held, s.deposit_applied,
         s.tenant_payable, s.deposit_refundable
    into v
    from public.invoices i
    join public.move_out_settlements s on s.invoice_id = i.id
    join public.leases l on l.id = s.lease_id and l.id = i.lease_id
    join public.tenants t on t.id = l.tenant_id and t.id = i.tenant_id
    join public.units u on u.id = l.unit_id and u.id = i.unit_id
    join public.floors f on f.id = u.floor_id
    join public.buildings b on b.id = f.building_id
    join public.properties p on p.id = b.property_id and p.organization_id = l.organization_id
   where i.id = p_invoice_id
   for update of i;
  if not found then raise exception 'Final move-out settlement not found'; end if;
  if v.invoice_type <> 'move_out' or v.invoice_status = 'void' then
    raise exception 'Only a finalized non-void move-out invoice can be sent';
  end if;
  if not exists (
    select 1 from public.organization_members om
    where om.organization_id = v.organization_id and om.user_id = p_actor_id
      and om.status = 'active' and om.role in ('owner','admin','manager')
  ) then raise exception 'Not authorized to send this move-out statement'; end if;

  v_phone := nullif(btrim(v.tenant_phone), '');
  if v_phone is null then
    return jsonb_build_object('claimed',false,'reason','missing_phone');
  end if;

  v_message:='Dwellio move-out: Amount owed KSh '||v.tenant_payable||
   '. Refundable deposit KSh '||v.deposit_refundable||'. Contact management for the full statement.';
  insert into public.move_out_sms_deliveries(
    invoice_id,phone,message_snapshot,status,environment
  ) values (v.id,v_phone,v_message,'sending',p_environment)
  on conflict(invoice_id) do update
    set phone=excluded.phone,message_snapshot=excluded.message_snapshot,
      status='sending',environment=excluded.environment,
      attempt_count=public.move_out_sms_deliveries.attempt_count+1,
      provider_message_id=null,provider_status=null,provider_cost=null,
      error_message=null,accepted_at=null,attempted_at=now(),updated_at=now()
    where public.move_out_sms_deliveries.status = 'failed'
  returning invoice_id into v_claimed;

  if v_claimed is null then
    select status into v_status from public.move_out_sms_deliveries
      where invoice_id = p_invoice_id;
    return jsonb_build_object('claimed',false,'reason','already_' ||
      coalesce(v_status,'processed'));
  end if;

  return jsonb_build_object(
    'claimed',true,'invoice_id',v.id,'phone',v_phone,'message',v_message
  );
end;
$claim$;
-- Only the metered wrapper may claim an invoice from the Edge.
revoke execute on function public.claim_move_out_sms_delivery(uuid,text,uuid),
 public.claim_invoice_sms_delivery(uuid,text,uuid),public.claim_unified_invoice_sms_delivery(uuid,text,uuid)
 from public,anon,authenticated,service_role;

create function dwellio_private.sms_phone(raw text)
returns text language sql immutable set search_path='' as $$
 select case when n ~ '^(0|[+]?254)[17][0-9]{8}$' then '+254'||right(n,9) end
 from (select regexp_replace(raw,'[[:space:]()-]','','g') n) v
$$;

-- Poll committed records. No notification trigger can abort a rent payment.
create view dwellio_private.sms_events as
select 'receipt'::text kind,p.id source_id,t.id tenant_id,t.organization_id,t.phone,
 'Dwellio: Payment of KSh '||p.amount||' received. Sign in to your tenant portal for your statement.' as message,p.received_at as priority
from public.payments p join public.tenants t on t.id=p.tenant_id
join dwellio_private.tenant_sms_options s on s.organization_id=t.organization_id
where p.status='completed' and t.deleted_at is null and t.status='active'
 and p.created_at>=s.receipts_since and p.received_at>=s.receipts_since and p.received_at between now()-interval '24 hours' and now()
 and not exists(select 1 from dwellio_private.rent_payment_reversals r where r.payment_id=p.id)
union all
select 'reminder',i.id,t.id,t.organization_id,t.phone,
 'Dwellio: Your invoice is due today. KSh '||balance.outstanding||' outstanding. Check your tenant portal before paying.',i.issued_at
from public.invoices i join public.tenants t on t.id=i.tenant_id
join public.leases l on l.id=i.lease_id and l.tenant_id=t.id and l.organization_id=t.organization_id
join dwellio_private.tenant_sms_options s on s.organization_id=t.organization_id
cross join lateral public.calculate_invoice_balance(i.id) balance
where balance.outstanding>0 and s.reminders and i.invoice_type='regular' and i.status in ('issued','partially_paid','overdue')
 and i.due_date=(now() at time zone 'Africa/Nairobi')::date and i.outstanding_amount>0
 and t.status='active' and t.deleted_at is null and l.status in ('active','notice_given') and l.deleted_at is null
 and dwellio_private.sms_phone(i.phone)=dwellio_private.sms_phone(t.phone);
revoke all on dwellio_private.sms_events from public,anon,authenticated,service_role;
revoke all on function dwellio_private.sms_phone(text) from public,anon,authenticated,service_role;
create index tenant_sms_recent_payments on public.payments(received_at) where status='completed';
create index tenant_sms_due_invoices on public.invoices(due_date) where invoice_type='regular' and outstanding_amount>0;

-- A paid current period qualifies even if access restrictions are disabled.
create function dwellio_private.sms_covered(p_org uuid)
returns boolean language sql stable set search_path='' as $$
 select dwellio_private.subscription_access(p_org)->>'state'='grace' or exists(
  select 1 from dwellio_private.meridian_subscription_accounts a
  join meridian_billing.subscription_invoices i on i.subscription_id=a.subscription_id
  where a.organization_id=p_org and (now() at time zone 'Africa/Nairobi')::date between i.period_start and i.period_end-1
  and meridian_billing.invoice_paid(i.id)=i.amount)
$$;
revoke all on function dwellio_private.sms_covered(uuid) from public,anon,authenticated,service_role;

create function public.dwellio_v2_sms_work(p_env text)
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(to_jsonb(candidates)),'[]'::jsonb) from (
  select e.kind,e.source_id from dwellio_private.sms_events e
  join public.organizations o on o.id=e.organization_id and o.deleted_at is null and o.status='active'
  cross join dwellio_private.tenant_sms_config cfg
  where p_env in ('production','sandbox') and (p_env='sandbox' or cfg.rate_kes is not null)
   and (p_env='sandbox' or dwellio_private.sms_covered(e.organization_id))
   and dwellio_private.sms_phone(e.phone) is not null
   and not exists(select 1 from dwellio_private.tenant_sms_log a
    where a.kind=e.kind and a.source_id=e.source_id and a.environment=p_env)
   and (select coalesce(sum(a.rate_kes),0) from dwellio_private.tenant_sms_log a
    where a.tenant_id=e.tenant_id and a.environment=p_env and a.month=date_trunc('month',now() at time zone 'Africa/Nairobi')::date)
     +coalesce(cfg.rate_kes,0.60)<=2
  order by e.kind,e.priority,e.source_id limit 10
 ) candidates
$$;

create function public.dwellio_v2_sms_claim(p_kind text,p_source uuid,p_env text,p_actor uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare org uuid; tenant uuid; phone text; body text; v_kind text; claim jsonb; rate numeric;
 month_start date:=date_trunc('month',now() at time zone 'Africa/Nairobi')::date; delivery uuid;
begin
 if p_env is null or p_env not in ('production','sandbox') then raise exception 'Invalid SMS environment'; end if;
 if p_kind='invoice' and p_actor is not null then
  select t.organization_id,t.id,case when i.invoice_type='move_out' then 'move_out' else 'monthly' end,
   dwellio_private.sms_phone(t.phone) into org,tenant,v_kind,phone
  from public.invoices i join public.tenants t on t.id=i.tenant_id
  join public.leases l on l.id=i.lease_id and l.tenant_id=t.id and l.organization_id=t.organization_id
  where i.id=p_source and t.deleted_at is null and exists(select 1 from public.organization_members m
    where m.organization_id=t.organization_id and m.user_id=p_actor and m.status='active' and m.role in ('owner','admin','manager'))
  for update of i;
 elsif p_kind in ('receipt','reminder') and p_actor is null then
  select e.organization_id,e.tenant_id,e.kind,dwellio_private.sms_phone(e.phone),e.message into org,tenant,v_kind,phone,body
   from dwellio_private.sms_events e where e.kind=p_kind and e.source_id=p_source;
 end if;
 if org is null or not exists(select 1 from public.organizations where id=org and status='active' and deleted_at is null)
 then return jsonb_build_object('claimed',false,'reason','Unavailable or no longer eligible'); end if;
 if p_env='production' and not dwellio_private.sms_covered(org) then
  return jsonb_build_object('claimed',false,'reason','SMS requires a paid subscription or grace period');
 end if;
 if phone is null then return jsonb_build_object('claimed',false,'reason','Invalid tenant phone'); end if;
 select coalesce(rate_kes,case when p_env='sandbox' then 0.60 end) into rate from dwellio_private.tenant_sms_config where singleton;
 if rate is null then return jsonb_build_object('claimed',false,'reason','SMS rate not configured'); end if;
 perform pg_advisory_xact_lock(hashtextextended('tenant-sms:'||tenant::text,0));
 if exists(select 1 from dwellio_private.tenant_sms_log a where a.source_id=p_source and a.kind=v_kind
   and a.environment=p_env and (a.state<>'failed' or p_actor is null))
 then return jsonb_build_object('claimed',false,'reason','Already submitted'); end if;
 if (select coalesce(sum(a.rate_kes),0) from dwellio_private.tenant_sms_log a
   where a.tenant_id=tenant and a.month=month_start and a.environment=p_env)+rate>2
 then return jsonb_build_object('claimed',false,'reason','Monthly included SMS limit reached'); end if;
 if p_kind='invoice' then
  claim:=public.claim_unified_invoice_sms_delivery(p_source,p_env,p_actor);
  if (claim->>'claimed')::boolean is not true then return claim; end if;
  if dwellio_private.sms_phone(claim->>'phone') is distinct from phone or claim->>'sms_type' is distinct from v_kind
  then raise exception 'Invoice phone or type changed' using errcode='PT409'; end if;
  if v_kind='move_out' then body:=claim->>'message';
  else
   body:='Dwellio: Invoice '||case when claim->>'invoice_number' ~ '^[A-Za-z0-9./_-]{1,32}$'
    then (claim->>'invoice_number')||' ' else '' end||'total KSh '||(claim->>'total_receivable')||'.'
    ||coalesce(' Due '||(claim->>'due_date')||'.','')||' Check your tenant portal for details.';
  end if;
 end if;
 if body is null or length(body)>160 or body !~ '^[A-Za-z0-9 ./,:_-]+$' then raise exception 'Invalid SMS summary'; end if;
 insert into dwellio_private.tenant_sms_log(organization_id,tenant_id,kind,source_id,environment,actor_id,month,rate_kes)
 values(org,tenant,v_kind,p_source,p_env,p_actor,month_start,rate) returning id into delivery;
 return jsonb_build_object('claimed',true,'delivery',delivery,'phone',phone,'message',body);
end $$;

create function public.dwellio_v2_sms_finish(p_delivery uuid,p_state text,p_provider_id text,p_cost text)
returns void language plpgsql security definer set search_path='' as $$
declare a dwellio_private.tenant_sms_log%rowtype; accepted timestamptz; detail text;
begin
 if p_state is null or p_state not in ('accepted','failed','unknown') then raise exception 'Invalid SMS outcome'; end if;
 update dwellio_private.tenant_sms_log set state=p_state,provider_id=left(p_provider_id,160),provider_cost=left(p_cost,60)
  where id=p_delivery and state='sending' returning * into a;
 if not found then return; end if;
 accepted:=case when p_state='accepted' then clock_timestamp() end;
 detail:=case when p_state='unknown' then 'Check provider before any retry' when p_state='failed' then 'SMS rejected' end;
 if a.kind='monthly' then
  update public.invoice_sms_deliveries set status=p_state,provider_message_id=a.provider_id,provider_status=p_state,
   cost=a.provider_cost,error_message=detail,accepted_at=accepted,updated_at=clock_timestamp()
   where invoice_id=a.source_id and status='sending' and environment=a.environment;
 elsif a.kind='move_out' then
  update public.move_out_sms_deliveries set status=p_state,provider_message_id=a.provider_id,provider_status=p_state,
   provider_cost=a.provider_cost,error_message=detail,accepted_at=accepted,updated_at=clock_timestamp()
   where invoice_id=a.source_id and status='sending' and environment=a.environment;
 end if;
end $$;
revoke all on function public.dwellio_v2_sms_claim(text,uuid,text,uuid),public.dwellio_v2_sms_work(text),
 public.dwellio_v2_sms_finish(uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.dwellio_v2_sms_claim(text,uuid,text,uuid),public.dwellio_v2_sms_work(text),
 public.dwellio_v2_sms_finish(uuid,text,text,text) to service_role;
commit;
