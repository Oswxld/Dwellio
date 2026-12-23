-- Phase 10: provider-neutral monthly Meridian subscription ledger.
-- This is a staged component, not a collection endpoint or access gate.
begin;
create schema meridian_billing;
revoke all on schema meridian_billing from public,anon,authenticated,service_role;

create table meridian_billing.products (
 code text primary key check(code ~ '^[a-z][a-z0-9_]{1,39}$'),
 name text not null check(length(trim(name)) between 1 and 120)
);
insert into meridian_billing.products(code,name) values('dwellio','Dwellio');

-- Each published version is a new immutable row. No real pricing is seeded.
create table meridian_billing.plan_versions (
 id uuid primary key default gen_random_uuid(),
 product_code text not null references meridian_billing.products(code) on delete restrict,
 plan_code text not null check(plan_code ~ '^[a-z][a-z0-9_]{1,39}$'),
 version integer not null check(version>0),
 name text not null check(length(trim(name)) between 1 and 120),
 monthly_amount numeric(14,2) not null check(monthly_amount>0 and monthly_amount<1000000000000),
 currency text not null default 'KES' check(currency='KES'),
 created_by uuid not null references auth.users(id) on delete restrict,
 created_at timestamptz not null default clock_timestamp(),
 unique(product_code,plan_code,version),
 unique(id,product_code)
);
-- A product/customer pair has one contract. Customer IDs can come from each
-- product's domain; adapter bindings enforce that product's membership and FK.
create table meridian_billing.subscriptions (
 id uuid primary key default gen_random_uuid(),
 product_code text not null references meridian_billing.products(code) on delete restrict,
 customer_id uuid not null,
 created_at timestamptz not null default clock_timestamp(),
 revision bigint not null default 0 check(revision>=0),
 unique(product_code,customer_id),
 unique(id,product_code),
 unique(id,product_code,customer_id)
);
create table meridian_billing.subscription_invoices (
 id uuid primary key default gen_random_uuid(),
 subscription_id uuid not null,
 product_code text not null,
 plan_version_id uuid not null,
 period_start date not null,
 period_end date not null,
 amount numeric(14,2) not null check(amount>0 and amount<1000000000000),
 currency text not null default 'KES' check(currency='KES'),
 issued_by uuid not null references auth.users(id) on delete restrict,
 issued_at timestamptz not null default clock_timestamp(),
 -- Half-open monthly windows; 28–31 days accommodate month-end anchors.
 -- The orchestration layer will define the renewal anchor and due policy.
 check(isfinite(period_start) and isfinite(period_end)
   and period_start>=date '2000-01-01' and period_end-period_start between 28 and 31),
 foreign key(subscription_id,product_code) references meridian_billing.subscriptions(id,product_code) on delete restrict,
 foreign key(plan_version_id,product_code) references meridian_billing.plan_versions(id,product_code) on delete restrict,
 unique(subscription_id,period_start)
);
-- A receipt is only verified money received by Meridian. A full reversal is
-- a second immutable event; no original receipt or invoice gets overwritten.
create table meridian_billing.payment_events (
 id uuid primary key default gen_random_uuid(),
 invoice_id uuid not null references meridian_billing.subscription_invoices(id) on delete restrict,
 kind text not null check(kind in ('receipt','reversal')),
 reference text not null unique check(reference ~ '^[A-Z0-9][A-Z0-9._/-]{3,79}$'),
 amount numeric(14,2) not null check(amount>0 and amount<1000000000000),
 currency text not null default 'KES' check(currency='KES'),
 reversal_of uuid,
 occurred_at timestamptz not null check(isfinite(occurred_at)),
 verified_by uuid not null references auth.users(id) on delete restrict,
 verification_reference text not null check(length(trim(verification_reference)) between 4 and 200),
 recorded_at timestamptz not null default clock_timestamp(),
 check((kind='receipt' and reversal_of is null) or (kind='reversal' and reversal_of is not null)),
 unique(id,invoice_id),
 unique(reversal_of),
 foreign key(reversal_of,invoice_id) references meridian_billing.payment_events(id,invoice_id) on delete restrict
);
create index subscription_invoice_period_idx on meridian_billing.subscription_invoices(subscription_id,period_end);
create index subscription_payment_events_invoice_idx on meridian_billing.payment_events(invoice_id,occurred_at,id);
-- Dwellio-specific binding protects organisation references without embedding
-- Dwellio's schema into the reusable Meridian component.
create table dwellio_private.meridian_subscription_accounts (
 organization_id uuid primary key references public.organizations(id) on delete restrict,
 subscription_id uuid not null unique,
 product_code text not null default 'dwellio' check(product_code='dwellio'),
 foreign key(subscription_id,product_code,organization_id) references meridian_billing.subscriptions(id,product_code,customer_id) on delete restrict
);
alter table dwellio_private.meridian_subscription_accounts enable row level security;
revoke all on dwellio_private.meridian_subscription_accounts from public,anon,authenticated,service_role;
do $$ declare t text; begin
 foreach t in array array['products','plan_versions','subscriptions','subscription_invoices','payment_events'] loop
  execute format('alter table meridian_billing.%I enable row level security',t);
  execute format('revoke all on meridian_billing.%I from public,anon,authenticated,service_role',t);
 end loop;
end $$;

-- Reject accidental destructive changes even from privileged application
-- routines; corrections must be expressed with new ledger events/versions.
create function meridian_billing.reject_history_edit()
returns trigger language plpgsql set search_path='' as $$
begin
 raise exception 'Meridian billing history is immutable' using errcode='PT409';
end $$;
create trigger immutable_meridian_plan before update or delete on meridian_billing.plan_versions
 for each row execute function meridian_billing.reject_history_edit();
create trigger immutable_meridian_invoice before update or delete on meridian_billing.subscription_invoices
 for each row execute function meridian_billing.reject_history_edit();
create trigger immutable_meridian_event before update or delete on meridian_billing.payment_events
 for each row execute function meridian_billing.reject_history_edit();

-- Dwellio integration: a durable reference claim prevents one normalized
-- receipt from crossing between Meridian subscriptions and existing ledgers.
-- Preserve legacy conflicts within the old ledger family: this migration is
-- not a historical reconciliation and never edits existing financial rows.
create table dwellio_private.meridian_reference_claims (
 reference text primary key check(reference ~ '^[A-Z0-9][A-Z0-9._/-]{3,79}$'),
 is_subscription boolean not null
);
alter table dwellio_private.meridian_reference_claims enable row level security;
revoke all on dwellio_private.meridian_reference_claims from public,anon,authenticated,service_role;
-- Hold writers only during the staged migration so no reference is missed
-- between backfill and trigger installation.
lock table public.payments, dwellio_private.usage_receipts, dwellio_private.rent_payment_reversals in share row exclusive mode;
insert into dwellio_private.meridian_reference_claims(reference,is_subscription)
 select ref,false from (
  select upper(trim(reference)) ref from public.payments
  union select upper(trim(reference)) from dwellio_private.usage_receipts
  union select upper(trim(reversal_reference)) from dwellio_private.rent_payment_reversals
 ) refs where ref ~ '^[A-Z0-9][A-Z0-9._/-]{3,79}$';

create function dwellio_private.claim_meridian_reference()
returns trigger language plpgsql security definer set search_path='' as $$
declare ref text; is_sub boolean:=false; claimed boolean;
begin
 if tg_table_schema='meridian_billing' and tg_table_name='payment_events' then
  ref:=upper(trim(new.reference)); is_sub:=true;
 elsif (tg_table_schema='public' and tg_table_name='payments')
  or (tg_table_schema='dwellio_private' and tg_table_name='usage_receipts') then
  ref:=upper(trim(new.reference));
 elsif tg_table_schema='dwellio_private' and tg_table_name='rent_payment_reversals' then
  ref:=upper(trim(new.reversal_reference));
 else raise exception 'Unsupported receipt ledger';
 end if;
 -- Arbitrary legacy free-text references outside the subscription receipt
 -- format cannot conflict with a valid subscription reference.
 if ref is null or ref !~ '^[A-Z0-9][A-Z0-9._/-]{3,79}$' then return new; end if;
 -- A unique key arbitrates concurrent insertions in either direction.
 -- Never release a claim merely because a reference is edited or deleted.
 insert into dwellio_private.meridian_reference_claims as c(reference,is_subscription)
 values(ref,is_sub) on conflict(reference) do update set is_subscription=c.is_subscription
 returning c.is_subscription into claimed;
 if claimed is distinct from is_sub then
  raise exception 'Reference already assigned to a different payment ledger' using errcode='PT409';
 end if;
 return new;
end $$;
create trigger guard_meridian_subscription_reference before insert on meridian_billing.payment_events
 for each row execute function dwellio_private.claim_meridian_reference();
create trigger guard_meridian_rent_reference before insert or update of reference on public.payments
 for each row execute function dwellio_private.claim_meridian_reference();
create trigger guard_meridian_usage_reference before insert or update of reference on dwellio_private.usage_receipts
 for each row execute function dwellio_private.claim_meridian_reference();
create trigger guard_meridian_reversal_reference before insert or update of reversal_reference on dwellio_private.rent_payment_reversals
 for each row execute function dwellio_private.claim_meridian_reference();
revoke all on function dwellio_private.claim_meridian_reference() from public,anon,authenticated,service_role;

-- Owner-only routines, NOT callable by the service role or a browser.
-- A future verified adapter will call them after authenticating/authorizing
-- the correct actor, destination and provider evidence.
create function meridian_billing.publish_plan(p_product text,p_code text,p_name text,p_monthly numeric,p_actor uuid)
returns uuid language plpgsql set search_path='' as $$
declare n integer; result uuid;
begin
 if p_product is null or p_code is null or p_code !~ '^[a-z][a-z0-9_]{1,39}$'
 or coalesce(length(trim(p_name)),0) not between 1 and 120
 or p_monthly is null or p_monthly<=0 or p_monthly>=1000000000000 or p_monthly<>round(p_monthly,2)
 then raise exception 'Invalid plan' using errcode='PT400'; end if;
 perform pg_advisory_xact_lock(hashtextextended('meridian-plan:'||p_product||':'||p_code,0));
 select coalesce(max(version),0)+1 into n from meridian_billing.plan_versions where product_code=p_product and plan_code=p_code;
 insert into meridian_billing.plan_versions(product_code,plan_code,version,name,monthly_amount,created_by)
 values(p_product,p_code,n,trim(p_name),p_monthly,p_actor) returning id into result;
 return result;
end $$;

create function meridian_billing.ensure_subscription(p_product text,p_customer uuid)
returns uuid language plpgsql set search_path='' as $$
declare result uuid;
begin
 if p_customer is null or p_product is null then raise exception 'Invalid customer' using errcode='PT400'; end if;
 insert into meridian_billing.subscriptions(product_code,customer_id) values(p_product,p_customer)
 on conflict(product_code,customer_id) do nothing;
 select id into strict result from meridian_billing.subscriptions where product_code=p_product and customer_id=p_customer;
 return result;
end $$;

create function dwellio_private.ensure_meridian_subscription(p_actor uuid,p_org uuid)
returns uuid language plpgsql set search_path='' as $$
declare result uuid;
begin
 perform dwellio_private.require_payment_owner(p_actor,p_org);
 result:=meridian_billing.ensure_subscription('dwellio',p_org);
 insert into dwellio_private.meridian_subscription_accounts(organization_id,subscription_id) values(p_org,result)
 on conflict(organization_id) do nothing;
 return result;
end $$;

create function meridian_billing.issue_invoice(p_subscription uuid,p_plan uuid,p_start date,p_end date,p_actor uuid)
returns uuid language plpgsql set search_path='' as $$
declare s meridian_billing.subscriptions%rowtype; v meridian_billing.plan_versions%rowtype; i meridian_billing.subscription_invoices%rowtype;
begin
 if p_start is null or p_end is null or not isfinite(p_start) or not isfinite(p_end)
 or p_start<date '2000-01-01' or p_end-p_start not between 28 and 31
 then raise exception 'Invalid monthly period' using errcode='PT400'; end if;
 -- A real row update serializes invoice issuance and receipt changes for
 -- this contract, including overlapping-window checks under concurrency.
 update meridian_billing.subscriptions set revision=revision+1 where id=p_subscription returning * into s;
 if not found then raise exception 'Unknown subscription' using errcode='PT404'; end if;
 select * into i from meridian_billing.subscription_invoices where subscription_id=s.id and period_start=p_start;
 if found then
  if (i.plan_version_id,i.period_end) is distinct from (p_plan,p_end) then raise exception 'Invoice period already issued' using errcode='PT409'; end if;
  return i.id;
 end if;
 select * into v from meridian_billing.plan_versions where id=p_plan and product_code=s.product_code;
 if not found then raise exception 'Plan unavailable for product' using errcode='PT404'; end if;
 -- A trusted adapter explicitly chooses the applicable published version.
 -- Grandfathering and renewal-pricing policy are not imposed by the ledger.
 if exists(select 1 from meridian_billing.subscription_invoices where subscription_id=s.id
  and period_start<p_end and period_end>p_start) then raise exception 'Overlapping subscription period' using errcode='PT409'; end if;
 insert into meridian_billing.subscription_invoices(subscription_id,product_code,plan_version_id,period_start,period_end,amount,issued_by)
 values(s.id,s.product_code,v.id,p_start,p_end,v.monthly_amount,p_actor) returning * into i;
 return i.id;
end $$;

-- One authoritative net calculation per invoice; a reversal reduces the
-- receipt balance but never extends or rewrites a billing period.
create function meridian_billing.invoice_paid(p_invoice uuid)
returns numeric language sql stable set search_path='' as $$
 select coalesce(sum(case when kind='receipt' then amount else -amount end),0)
 from meridian_billing.payment_events where invoice_id=p_invoice
$$;

-- Internal posting primitive only. The production adapter must prove actual
-- receipt by Meridian. The Dwellio adapter reference guard above protects
-- this database's existing payment ledgers in both directions.
create function meridian_billing.record_receipt(p_invoice uuid,p_reference text,p_amount numeric,p_received timestamptz,p_actor uuid,p_evidence text)
returns uuid language plpgsql set search_path='' as $$
declare ref text:=upper(trim(p_reference)); i meridian_billing.subscription_invoices%rowtype; e meridian_billing.payment_events%rowtype;
begin
 if ref is null or ref !~ '^[A-Z0-9][A-Z0-9._/-]{3,79}$'
 or p_amount is null or p_amount<=0 or p_amount>=1000000000000 or p_amount<>round(p_amount,2)
 or p_received is null or not isfinite(p_received) or p_received>clock_timestamp()
 or coalesce(length(trim(p_evidence)),0) not between 4 and 200
 then raise exception 'Invalid verified receipt' using errcode='PT400'; end if;
 select * into i from meridian_billing.subscription_invoices where id=p_invoice;
 if not found then raise exception 'Invoice unavailable' using errcode='PT404'; end if;
 update meridian_billing.subscriptions set revision=revision+1 where id=i.subscription_id;
 perform pg_advisory_xact_lock(hashtextextended('meridian-receipt:'||ref,0));
 select * into e from meridian_billing.payment_events where reference=ref;
 if found then
  if (e.invoice_id,e.kind,e.amount,e.occurred_at) is distinct from (i.id,'receipt'::text,p_amount,p_received) then
   raise exception 'Receipt reference already assigned' using errcode='PT409'; end if;
  return e.id;
 end if;
 if p_received<i.issued_at then raise exception 'Receipt predates issued invoice' using errcode='PT400'; end if;
 if p_amount>i.amount-meridian_billing.invoice_paid(i.id) then
  raise exception 'Excess or duplicate collection requires reconciliation' using errcode='PT409'; end if;
 insert into meridian_billing.payment_events(invoice_id,kind,reference,amount,occurred_at,verified_by,verification_reference)
 values(i.id,'receipt',ref,p_amount,p_received,p_actor,trim(p_evidence)) returning * into e;
 return e.id;
end $$;

create function meridian_billing.record_reversal(p_receipt uuid,p_reference text,p_reversed timestamptz,p_actor uuid,p_evidence text)
returns uuid language plpgsql set search_path='' as $$
declare ref text:=upper(trim(p_reference)); r meridian_billing.payment_events%rowtype; e meridian_billing.payment_events%rowtype; s uuid;
begin
 if ref is null or ref !~ '^[A-Z0-9][A-Z0-9._/-]{3,79}$'
 or p_reversed is null or not isfinite(p_reversed) or p_reversed>clock_timestamp()
 or coalesce(length(trim(p_evidence)),0) not between 4 and 200
 then raise exception 'Invalid verified reversal' using errcode='PT400'; end if;
 select * into r from meridian_billing.payment_events where id=p_receipt and kind='receipt';
 if not found then raise exception 'Original receipt unavailable' using errcode='PT404'; end if;
 select subscription_id into strict s from meridian_billing.subscription_invoices where id=r.invoice_id;
 update meridian_billing.subscriptions set revision=revision+1 where id=s;
 perform pg_advisory_xact_lock(hashtextextended('meridian-receipt:'||ref,0));
 select * into e from meridian_billing.payment_events where reference=ref;
 if found then
  if (e.reversal_of,e.kind,e.occurred_at) is distinct from (r.id,'reversal'::text,p_reversed) then
   raise exception 'Reversal reference already assigned' using errcode='PT409'; end if;
  return e.id;
 end if;
 if p_reversed<r.occurred_at then raise exception 'Reversal predates receipt' using errcode='PT400'; end if;
 if exists(select 1 from meridian_billing.payment_events where reversal_of=r.id) then
  raise exception 'Receipt already reversed' using errcode='PT409'; end if;
 insert into meridian_billing.payment_events(invoice_id,kind,reference,amount,reversal_of,occurred_at,verified_by,verification_reference)
 values(r.invoice_id,'reversal',ref,r.amount,r.id,p_reversed,p_actor,trim(p_evidence)) returning * into e;
 return e.id;
end $$;

-- No policy decision on blocking users, grace periods or auto-renewal. This
-- simply tells orchestration whether there is a fully paid period today.
create function meridian_billing.subscription_summary(p_subscription uuid)
returns jsonb language sql stable set search_path='' as $$
 with today as (select (now() at time zone 'Africa/Nairobi')::date d),
 i as (
  select i.id,i.period_start,i.period_end,i.amount,i.currency,i.plan_version_id,p.name plan_name,p.plan_code,p.version plan_version,
  meridian_billing.invoice_paid(i.id) paid
  from meridian_billing.subscription_invoices i join meridian_billing.plan_versions p on p.id=i.plan_version_id
  where i.subscription_id=p_subscription
 ), current_period as (
  select * from i cross join today where period_start<=d and period_end>d
 ), latest as (
  select * from i order by period_start desc limit 1
 )
 select jsonb_build_object('subscription_id',s.id,'product_code',s.product_code,'currency','KES',
  'as_of',(select d from today),'current_period',(select to_jsonb(c)-'d' from current_period c),
  'latest_invoice',(select to_jsonb(l) from latest l),
  'has_paid_current_period',coalesce((select paid=amount from current_period),false),
  'status',case when exists(select 1 from current_period where paid=amount) then 'paid'
   when exists(select 1 from current_period) then 'payment_required'
   when exists(select 1 from i where period_start>(select d from today) and paid=amount) then 'scheduled'
   when exists(select 1 from i where period_end<=(select d from today)) then 'expired'
   else 'not_started' end)
 from meridian_billing.subscriptions s where s.id=p_subscription
$$;

-- Read-only Dwellio adapter for next phase. Current coverage is information
-- only; existing application access is deliberately unaffected.
create function public.dwellio_v2_subscription_account(p_actor_id uuid,p_org uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare sid uuid; summary jsonb;
begin
 perform dwellio_private.require_payment_owner(p_actor_id,p_org);
 select subscription_id into sid from dwellio_private.meridian_subscription_accounts where organization_id=p_org;
 if sid is null then
  summary:=jsonb_build_object('subscription_id',null,'product_code','dwellio','currency','KES',
   'as_of',(now() at time zone 'Africa/Nairobi')::date,'current_period',null,'latest_invoice',null,
   'has_paid_current_period',false,'status','not_started');
 else
  summary:=meridian_billing.subscription_summary(sid);
 end if;
 return summary||jsonb_build_object('organization_id',p_org);
end $$;

revoke all on all functions in schema meridian_billing from public,anon,authenticated,service_role;
revoke all on function dwellio_private.ensure_meridian_subscription(uuid,uuid) from public,anon,authenticated,service_role;
revoke all on function public.dwellio_v2_subscription_account(uuid,uuid) from public,anon,authenticated;
grant execute on function public.dwellio_v2_subscription_account(uuid,uuid) to service_role;
commit;
