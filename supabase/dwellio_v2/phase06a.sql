-- Phase 06A: PalPluss direct-to-landlord routing, intent and webhook inbox.
-- Foundation only. Apply after Phase 05; do not activate live checkout until
-- verified settlement and the matching tenant/landlord UX are complete.
begin;

-- The existing Daraja tables, financial triggers and records are NOT changed.
-- Bind each approved destination to the actual property and organization.
alter table public.properties add constraint dwellio_v2_property_org_unique unique(id,organization_id);

create table dwellio_private.palpluss_routes (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null,
  organization_id uuid not null,
  mode text not null check(mode in ('test','live')),
  destination_type text not null check(destination_type in ('PAYBILL','TILL_NUMBER')),
  shortcode text not null check(shortcode ~ '^[0-9]{5,10}$'),
  account_number text,
  provider_channel_id uuid,
  provider_account_id uuid,
  status text not null default 'pending' check(status in ('pending','approved','disabled')),
  requested_by uuid not null references auth.users(id) on delete restrict,
  requested_at timestamptz not null default now(),
  approved_at timestamptz,
  verification_reference text,
  disabled_at timestamptz,
  foreign key(property_id,organization_id) references public.properties(id,organization_id) on delete restrict,
  unique(id,property_id,organization_id,mode),
  check ((destination_type='PAYBILL' and account_number is not null and length(trim(account_number)) between 1 and 64)
      or (destination_type='TILL_NUMBER' and account_number is null)),
  check (approved_at is null or length(trim(verification_reference)) between 4 and 200),
  check (status<>'approved' or (approved_at is not null and verification_reference is not null
    and (mode='test' or (provider_channel_id is not null and provider_account_id is not null)))),
  check (status<>'disabled' or disabled_at is not null)
);
create unique index palpluss_one_approved_route_per_property_mode
  on dwellio_private.palpluss_routes(property_id,mode) where status='approved';
create unique index palpluss_one_pending_route_per_property_mode
  on dwellio_private.palpluss_routes(property_id,mode) where status='pending';

-- A snapshot of the exact routing/amount is created before calling PalPluss.
-- The invoice foreign key plus tenant+organization scope prevents a tenant
-- paying against another account. Pending and unverified attempts are NOT money.
create table dwellio_private.palpluss_attempts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  property_id uuid not null,
  tenant_id uuid not null,
  invoice_id uuid not null references public.invoices(id) on delete restrict,
  route_id uuid not null,
  mode text not null check(mode in ('test','live')),
  request_key uuid not null,
  account_reference text not null unique check(account_reference ~ '^DW[0-9A-F]{10}$'),
  phone_number text not null check(phone_number ~ '^254[17][0-9]{8}$'),
  amount integer not null check(amount between 1 and 150000),
  currency text not null default 'KES' check(currency='KES'),
  destination_type text not null check(destination_type in ('PAYBILL','TILL_NUMBER')),
  shortcode text not null,
  destination_account_number text,
  provider_channel_id uuid,
  provider_account_id uuid,
  provider_transaction_id uuid unique,
  status text not null default 'reserved' check(status in ('reserved','submitting','pending','needs_review','failed','cancelled','expired','test_succeeded')),
  provider_response jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key(tenant_id,organization_id) references public.tenants(id,organization_id) on delete restrict,
  foreign key(route_id,property_id,organization_id,mode) references dwellio_private.palpluss_routes(id,property_id,organization_id,mode) on delete restrict,
  unique(tenant_id,mode,request_key),
  check(mode='test' or (provider_channel_id is not null and provider_account_id is not null)),
  check(status<>'test_succeeded' or mode='test')
);
-- Strictly one unresolved attempt per tenant/property/mode; timeouts do not
-- silently free the lock because money may still arrive later.
create unique index palpluss_one_unresolved_attempt
  on dwellio_private.palpluss_attempts(tenant_id,property_id,mode)
  where status in ('reserved','submitting','pending','needs_review');
create index palpluss_attempts_tenant_created_idx on dwellio_private.palpluss_attempts(tenant_id,created_at desc);

create table dwellio_private.palpluss_webhook_inbox (
  event_id text primary key check(length(event_id) between 1 and 160),
  transaction_id uuid not null,
  mode text not null check(mode in ('test','live')),
  event_type text not null check(event_type in ('transaction.success','transaction.failed','transaction.cancelled','transaction.expired','transaction.reversed')),
  payload jsonb not null check(jsonb_typeof(payload)='object'),
  payload_sha256 text not null check(payload_sha256 ~ '^[0-9a-f]{64}$'),
  received_at timestamptz not null default now(),
  processed_at timestamptz
);
create index palpluss_webhook_unprocessed_idx on dwellio_private.palpluss_webhook_inbox(received_at) where processed_at is null;
create index palpluss_webhook_transaction_idx on dwellio_private.palpluss_webhook_inbox(transaction_id);

alter table dwellio_private.palpluss_routes enable row level security;
alter table dwellio_private.palpluss_attempts enable row level security;
alter table dwellio_private.palpluss_webhook_inbox enable row level security;
revoke all on dwellio_private.palpluss_routes,dwellio_private.palpluss_attempts,dwellio_private.palpluss_webhook_inbox from public,anon,authenticated;
-- All mutations go through guarded service RPCs. In particular don't grant
-- table mutation to browser roles or expose unrestricted route approval.

-- A verified owner/admin requests a route. Manager/staff may not change the
-- rent destination. A pending change cannot replace the current approved one.
create function public.dwellio_v2_request_palpluss_route(p_actor_id uuid,p_property_id uuid,
  p_mode text,p_destination_type text,p_shortcode text,p_account_number text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_org uuid; v_route uuid; v_shortcode text:=trim(p_shortcode); v_account text:=nullif(trim(p_account_number),'');
begin
  select p.organization_id into v_org from public.properties p
    join public.organizations o on o.id=p.organization_id
    join public.organization_members m on m.organization_id=o.id
    where p.id=p_property_id and p.deleted_at is null and p.status='active'
      and o.deleted_at is null and o.status='active'
      and m.user_id=p_actor_id and m.status='active' and m.role in ('owner','admin')
    for update of p;
  if not found then raise exception 'Not authorized for destination setup' using errcode='PT403'; end if;
  if p_mode is null or p_mode not in ('test','live') or p_destination_type is null or p_destination_type not in ('PAYBILL','TILL_NUMBER')
    or v_shortcode is null or v_shortcode !~ '^[0-9]{5,10}$'
    or (p_destination_type='PAYBILL' and (v_account is null or length(v_account)>64))
    or (p_destination_type='TILL_NUMBER' and v_account is not null)
    then raise exception 'Invalid destination' using errcode='PT400'; end if;
  if exists(select 1 from dwellio_private.palpluss_routes where property_id=p_property_id and mode=p_mode and status='pending') then
    raise exception 'A destination request is already pending' using errcode='PT409';
  end if;
  insert into dwellio_private.palpluss_routes(property_id,organization_id,mode,destination_type,shortcode,account_number,requested_by)
    values(p_property_id,v_org,p_mode,p_destination_type,v_shortcode,v_account,p_actor_id) returning id into v_route;
  insert into public.audit_logs(organization_id,actor_id,entity_type,entity_id,action)
    values(v_org,p_actor_id,'payment_destination',v_route,'palpluss_route_requested');
  return jsonb_build_object('route_id',v_route,'status','pending','mode',p_mode);
end $$;

-- Platform operations only: no landlord-facing Edge route may expose this RPC.
-- Operations must independently verify ownership/authority over the shortcode
-- and confirm the PalPluss channel metadata. A provider channel existing under
-- Meridian's key alone is not evidence of landlord ownership.
create function public.dwellio_v2_approve_palpluss_route(p_route_id uuid,p_channel_id uuid,
  p_provider_account_id uuid,p_verified_type text,p_verified_shortcode text,p_verified_account_number text,
  p_verification_reference text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r dwellio_private.palpluss_routes%rowtype; v_property uuid;
begin
  select property_id into v_property from dwellio_private.palpluss_routes where id=p_route_id;
  if not found then raise exception 'Destination not found' using errcode='PT404'; end if;
  perform 1 from public.properties p where p.id=v_property and p.deleted_at is null and p.status='active' for update;
  if not found then raise exception 'Property unavailable' using errcode='PT409'; end if;
  select * into r from dwellio_private.palpluss_routes where id=p_route_id for update;
  if r.status<>'pending' then raise exception 'Destination request is not pending' using errcode='PT409'; end if;
  if (r.mode='live' and (p_channel_id is null or p_provider_account_id is null))
    or (r.mode='test' and (p_channel_id is not null or p_provider_account_id is not null))
    or p_verified_type is distinct from r.destination_type or trim(p_verified_shortcode) is distinct from r.shortcode
    or nullif(trim(p_verified_account_number),'') is distinct from r.account_number
    or coalesce(length(trim(p_verification_reference)),0) not between 4 and 200
    then raise exception 'Verified destination details do not match request' using errcode='PT400'; end if;
  if r.mode='live' then
    -- A shared Paybill is valid within one landlord organization; it must not
    -- be accidentally approved for another organization at the same time.
    perform pg_advisory_xact_lock(hashtextextended('palpluss-channel:'||p_channel_id::text,0));
    perform pg_advisory_xact_lock(hashtextextended('palpluss-destination:'||r.destination_type||':'||r.shortcode||':'||coalesce(r.account_number,''),0));
    if exists(select 1 from dwellio_private.palpluss_routes x where x.organization_id<>r.organization_id and x.status='approved'
      and x.mode='live' and (x.provider_channel_id=p_channel_id or
        (x.destination_type=r.destination_type and x.shortcode=r.shortcode and x.account_number is not distinct from r.account_number))) then
      raise exception 'Destination is already assigned to another organization' using errcode='PT409';
    end if;
  end if;
  -- Existing attempts continue to reference the historical immutable route;
  -- don't switch destinations while an unresolved attempt exists.
  if exists(select 1 from dwellio_private.palpluss_attempts a where a.property_id=r.property_id and a.mode=r.mode
    and a.status in ('reserved','submitting','pending','needs_review')) then
    raise exception 'Resolve pending payment attempts before switching destination' using errcode='PT409';
  end if;
  update dwellio_private.palpluss_routes set status='disabled',disabled_at=now()
    where property_id=r.property_id and mode=r.mode and status='approved';
  update dwellio_private.palpluss_routes set status='approved',provider_channel_id=p_channel_id,
    provider_account_id=p_provider_account_id,approved_at=now(),verification_reference=trim(p_verification_reference) where id=r.id;
  insert into public.audit_logs(organization_id,entity_type,entity_id,action)
    values(r.organization_id,'payment_destination',r.id,'palpluss_route_approved');
  return jsonb_build_object('route_id',r.id,'status','approved','mode',r.mode);
end $$;

-- Reserve an intent for one specific issued invoice. Requests never accept a
-- caller-supplied tenant, organization, amount due, property or channel ID.
-- p_mode is selected by the trusted Edge configuration, not by the browser.
create function public.dwellio_v2_reserve_palpluss_attempt(p_token_hash text,p_invoice_id uuid,
  p_amount integer,p_phone text,p_request_key uuid,p_mode text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v record; r dwellio_private.palpluss_routes%rowtype; a dwellio_private.palpluss_attempts%rowtype;
  v_property uuid; v_due numeric; v_ref text; v_phone text:=trim(p_phone);
begin
  select * into v from dwellio_private.require_portal_session(p_token_hash);
  if p_mode is null or p_mode not in ('test','live') or p_request_key is null or p_amount is null or p_amount not between 1 and 150000 then
    raise exception 'Invalid payment request' using errcode='PT400';
  end if;
  if v_phone ~ '^0[17][0-9]{8}$' then v_phone:='254'||substring(v_phone from 2); end if;
  if v_phone ~ '^\+254[17][0-9]{8}$' then v_phone:=substring(v_phone from 2); end if;
  if v_phone is null or v_phone !~ '^254[17][0-9]{8}$' then raise exception 'Invalid Kenyan phone' using errcode='PT400'; end if;
  perform pg_advisory_xact_lock(hashtextextended('palpluss:'||v.tenant_id::text,0));
  select * into a from dwellio_private.palpluss_attempts where tenant_id=v.tenant_id and mode=p_mode and request_key=p_request_key;
  if found then
    if a.invoice_id is distinct from p_invoice_id or a.amount is distinct from p_amount or a.phone_number is distinct from v_phone then
      raise exception 'Request key already used for different payment details' using errcode='PT409';
    end if;
    return jsonb_build_object('attempt_id',a.id,'status',a.status,'created',false);
  end if;
  select p.id into v_property from dwellio_private.scoped_invoices(v.tenant_id,v.organization_id) i
    join public.units u on u.id=i.unit_id join public.floors f on f.id=u.floor_id
    join public.buildings b on b.id=f.building_id join public.properties p on p.id=b.property_id
    where i.id=p_invoice_id and p.deleted_at is null and p.status='active';
  if not found then raise exception 'Invoice unavailable' using errcode='PT404'; end if;
  -- Serialize against destination changes before locking invoice and intent.
  perform 1 from public.properties where id=v_property and organization_id=v.organization_id and deleted_at is null and status='active' for share;
  if not found then raise exception 'Property unavailable' using errcode='PT404'; end if;
  select outstanding_amount into v_due from public.invoices where id=p_invoice_id and tenant_id=v.tenant_id and status<>'void' for update;
  if not found or v_due<p_amount then raise exception 'Amount exceeds invoice outstanding' using errcode='PT409'; end if;
  select * into r from dwellio_private.palpluss_routes where property_id=v_property and organization_id=v.organization_id and mode=p_mode and status='approved';
  if not found then raise exception 'Payment destination not verified' using errcode='PT409'; end if;
  if exists(select 1 from dwellio_private.palpluss_attempts where tenant_id=v.tenant_id and property_id=v_property and mode=p_mode
    and status in ('reserved','submitting','pending','needs_review')) then raise exception 'Another payment is still being reconciled' using errcode='PT409'; end if;
  -- Enforce limits even before the gateway contacts the provider.
  if not dwellio_private.admit_attempt('palpluss-tenant:'||v.tenant_id::text,3,interval '15 minutes')
    or not dwellio_private.admit_attempt('palpluss-phone:'||encode(sha256(convert_to(v_phone,'UTF8')),'hex'),2,interval '1 minute') then
    return jsonb_build_object('allowed',false,'retry_after_seconds',900);
  end if;
  v_ref:='DW'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,10));
  insert into dwellio_private.palpluss_attempts(organization_id,property_id,tenant_id,invoice_id,route_id,mode,request_key,
    account_reference,phone_number,amount,destination_type,shortcode,destination_account_number,provider_channel_id,provider_account_id)
    values(v.organization_id,v_property,v.tenant_id,p_invoice_id,r.id,p_mode,p_request_key,
      v_ref,v_phone,p_amount,r.destination_type,r.shortcode,r.account_number,r.provider_channel_id,r.provider_account_id)
    returning * into a;
  return jsonb_build_object('attempt_id',a.id,'status',a.status,'created',true);
end $$;

-- The verified webhook is durably stored before acknowledgment. This phase
-- deliberately does not post a payment or mark an invoice paid from a callback.
create function public.dwellio_v2_ingest_palpluss_webhook(p_event_id text,p_transaction_id uuid,p_mode text,
  p_event_type text,p_payload jsonb,p_payload_sha256 text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_digest text;
begin
  if coalesce(length(p_event_id),0) not between 1 and 160 or p_transaction_id is null
    or p_mode is null or p_mode not in ('test','live') or p_event_type is null
    or p_event_type not in ('transaction.success','transaction.failed','transaction.cancelled','transaction.expired','transaction.reversed')
    or jsonb_typeof(p_payload) is distinct from 'object'
    or lower(p_payload #>> '{transaction,id}') is distinct from p_transaction_id::text
    or p_payload->>'event_type' is distinct from p_event_type
    or p_payload_sha256 is null or p_payload_sha256 !~ '^[0-9a-f]{64}$'
    or (p_mode='test' and coalesce(p_payload->>'livemode',p_payload#>>'{transaction,livemode}') is distinct from 'false')
    or (p_mode='live' and ('false' in (p_payload->>'livemode',p_payload#>>'{transaction,livemode}')))
    then raise exception 'Invalid callback evidence' using errcode='PT400'; end if;
  insert into dwellio_private.palpluss_webhook_inbox(event_id,transaction_id,mode,event_type,payload,payload_sha256)
    values(p_event_id,p_transaction_id,p_mode,p_event_type,p_payload,p_payload_sha256) on conflict(event_id) do nothing;
  if found then return jsonb_build_object('accepted',true,'duplicate',false); end if;
  select payload_sha256 into v_digest from dwellio_private.palpluss_webhook_inbox where event_id=p_event_id;
  if v_digest is distinct from p_payload_sha256 then raise exception 'Callback ID conflict' using errcode='PT409'; end if;
  return jsonb_build_object('accepted',true,'duplicate',true);
end $$;

revoke all on function public.dwellio_v2_request_palpluss_route(uuid,uuid,text,text,text,text),
  public.dwellio_v2_approve_palpluss_route(uuid,uuid,uuid,text,text,text,text),
  public.dwellio_v2_reserve_palpluss_attempt(text,uuid,integer,text,uuid,text),
  public.dwellio_v2_ingest_palpluss_webhook(text,uuid,text,text,jsonb,text) from public,anon,authenticated;
grant execute on function public.dwellio_v2_request_palpluss_route(uuid,uuid,text,text,text,text),
  public.dwellio_v2_approve_palpluss_route(uuid,uuid,uuid,text,text,text,text),
  public.dwellio_v2_reserve_palpluss_attempt(text,uuid,integer,text,uuid,text),
  public.dwellio_v2_ingest_palpluss_webhook(text,uuid,text,text,jsonb,text) to service_role;

commit;
