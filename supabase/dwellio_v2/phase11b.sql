-- Phase 11B1: dedicated Meridian subscription routing and one-shot STK journal.
-- No production dispatch endpoint, no subscription receipt/activation.
begin;
alter table dwellio_private.subscription_checkout_settings add column subscription_payment_enabled boolean not null default false;
alter table dwellio_private.meridian_subscription_accounts add constraint meridian_org_contract_unique unique(organization_id,subscription_id);
alter table meridian_billing.subscription_invoices add constraint meridian_invoice_contract_unique unique(id,subscription_id);

-- Merchant shortcode/channel claims belong to either rent or Meridian.
-- Same-family reuse remains possible; claims are permanent to avoid routing
-- subscriptions to a historical landlord receiving account.
create table dwellio_private.meridian_destination_claims (
 claim_key text primary key,
 is_subscription boolean not null
);
alter table dwellio_private.meridian_destination_claims enable row level security;
revoke all on dwellio_private.meridian_destination_claims from public,anon,authenticated,service_role;
lock table dwellio_private.palpluss_routes in share row exclusive mode;
insert into dwellio_private.meridian_destination_claims(claim_key,is_subscription)
 select key,false from (
 select 'destination:'||destination_type||':'||shortcode key from dwellio_private.palpluss_routes where mode='live'
 union select 'channel:'||provider_channel_id::text from dwellio_private.palpluss_routes where mode='live' and provider_channel_id is not null
 ) keys;

create table dwellio_private.meridian_subscription_destinations (
 id uuid primary key default gen_random_uuid(),
 destination_type text not null check(destination_type in ('PAYBILL','TILL_NUMBER')),
 shortcode text not null check(shortcode ~ '^[0-9]{5,10}$'),
 account_number text,
 provider_channel_id uuid not null unique,
 provider_account_id uuid not null,
 active boolean not null default false,
 verified_by uuid not null references auth.users(id) on delete restrict,
 verification_reference text not null check(length(trim(verification_reference)) between 4 and 200),
 verified_at timestamptz not null default clock_timestamp(),
 check((destination_type='PAYBILL' and account_number is not null and length(trim(account_number)) between 1 and 64)
 or (destination_type='TILL_NUMBER' and account_number is null))
);
create unique index meridian_one_active_subscription_destination on dwellio_private.meridian_subscription_destinations(active) where active;
alter table dwellio_private.meridian_subscription_destinations enable row level security;
revoke all on dwellio_private.meridian_subscription_destinations from public,anon,authenticated,service_role;

create function dwellio_private.claim_subscription_destination()
returns trigger language plpgsql security definer set search_path='' as $$
declare sub boolean; k text; existing boolean;
begin
 if tg_table_schema<>'dwellio_private' then raise exception 'Unknown destination registry'; end if;
 if tg_table_name='palpluss_routes' then
  if new.mode<>'live' then return new; end if;
  sub:=false;
 elsif tg_table_name='meridian_subscription_destinations' then sub:=true;
 else raise exception 'Unknown destination registry'; end if;
 for k in select key from (values ('destination:'||new.destination_type||':'||new.shortcode),
 ('channel:'||new.provider_channel_id::text)) as v(key) where key is not null order by key
 loop
  insert into dwellio_private.meridian_destination_claims as c(claim_key,is_subscription) values(k,sub)
   on conflict(claim_key) do update set is_subscription=c.is_subscription returning c.is_subscription into existing;
  if existing is distinct from sub then raise exception 'Destination belongs to a different payment flow' using errcode='PT409'; end if;
 end loop;
 return new;
end $$;
create trigger guard_subscription_destination_claim before insert or update of destination_type,shortcode,provider_channel_id,mode
 on dwellio_private.palpluss_routes for each row execute function dwellio_private.claim_subscription_destination();
create trigger guard_meridian_destination_claim before insert or update of destination_type,shortcode,provider_channel_id
 on dwellio_private.meridian_subscription_destinations for each row execute function dwellio_private.claim_subscription_destination();
revoke all on function dwellio_private.claim_subscription_destination() from public,anon,authenticated,service_role;

-- Only a database owner may provision a channel from independently verified
-- Meridian ownership evidence. The Edge rechecks actual live channel identity
-- before every POST. Registration/rotation UI belongs to the admin phase.
create function dwellio_private.configure_meridian_subscription_destination(p_type text,p_shortcode text,p_account text,
 p_channel uuid,p_provider_account uuid,p_actor uuid,p_evidence text)
returns uuid language plpgsql set search_path='' as $$
declare result uuid;
begin
 if p_type is null or p_type not in ('PAYBILL','TILL_NUMBER') or p_shortcode is null or p_shortcode !~ '^[0-9]{5,10}$'
 or (p_type='PAYBILL' and coalesce(length(trim(p_account)),0) not between 1 and 64)
 or (p_type='TILL_NUMBER' and p_account is not null) or p_channel is null or p_provider_account is null
 or coalesce(length(trim(p_evidence)),0) not between 4 and 200
 then raise exception 'Invalid verified Meridian destination' using errcode='PT400'; end if;
 insert into dwellio_private.meridian_subscription_destinations(destination_type,shortcode,account_number,provider_channel_id,provider_account_id,active,verified_by,verification_reference)
 values(p_type,p_shortcode,trim(p_account),p_channel,p_provider_account,true,p_actor,trim(p_evidence)) returning id into result;
 return result;
end $$;
revoke all on function dwellio_private.configure_meridian_subscription_destination(text,text,text,uuid,uuid,uuid,text) from public,anon,authenticated,service_role;

create table dwellio_private.subscription_payment_attempts (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null,
 subscription_id uuid not null,
 invoice_id uuid not null,
 destination_id uuid not null references dwellio_private.meridian_subscription_destinations(id) on delete restrict,
 requested_by uuid not null references auth.users(id) on delete restrict,
 request_key uuid not null,
 account_reference text not null unique check(account_reference ~ '^MS[0-9A-F]{10}$'),
 phone_number text not null check(phone_number ~ '^254[17][0-9]{8}$'),
 amount integer not null check(amount between 1 and 150000),
 currency text not null default 'KES' check(currency='KES'),
 mode text not null default 'live' check(mode='live'),
 destination_type text not null check(destination_type in ('PAYBILL','TILL_NUMBER')),
 shortcode text not null,
 destination_account_number text,
 provider_channel_id uuid not null,
 provider_account_id uuid not null,
 provider_transaction_id uuid unique,
 status text not null default 'reserved' check(status in ('reserved','submitting','pending','needs_review','rejected')),
 provider_error text,
 created_at timestamptz not null default clock_timestamp(),
 updated_at timestamptz not null default clock_timestamp(),
 foreign key(organization_id,subscription_id) references dwellio_private.meridian_subscription_accounts(organization_id,subscription_id) on delete restrict,
 foreign key(invoice_id,subscription_id) references meridian_billing.subscription_invoices(id,subscription_id) on delete restrict,
 unique(organization_id,request_key)
);
create unique index meridian_one_unresolved_subscription_attempt on dwellio_private.subscription_payment_attempts(invoice_id)
 where status in ('reserved','submitting','pending','needs_review');
alter table dwellio_private.subscription_payment_attempts enable row level security;
revoke all on dwellio_private.subscription_payment_attempts from public,anon,authenticated,service_role;

create function dwellio_private.subscription_attempt_public(a dwellio_private.subscription_payment_attempts)
returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('attempt_id',a.id,'invoice_id',a.invoice_id,'status',a.status,'amount',a.amount,'currency',a.currency,'created_at',a.created_at)
$$;
revoke all on function dwellio_private.subscription_attempt_public(dwellio_private.subscription_payment_attempts) from public,anon,authenticated,service_role;

create function public.dwellio_v2_subscription_reserve_payment(p_actor_id uuid,p_org uuid,p_invoice uuid,p_phone text,p_request_key uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare i meridian_billing.subscription_invoices%rowtype; a dwellio_private.subscription_payment_attempts%rowtype;
 d dwellio_private.meridian_subscription_destinations%rowtype; n numeric; ref text;
begin
 perform dwellio_private.require_payment_owner(p_actor_id,p_org);
 perform 1 from dwellio_private.subscription_checkout_settings where singleton and initial_invoice_enabled and subscription_payment_enabled for share;
 if not found then raise exception 'Subscription payment disabled' using errcode='PT503'; end if;
 if p_phone is null or p_phone !~ '^254[17][0-9]{8}$' or p_request_key is null then raise exception 'Invalid payment request' using errcode='PT400'; end if;
 select inv.* into i from dwellio_private.meridian_subscription_accounts s
 join meridian_billing.subscription_invoices inv on inv.subscription_id=s.subscription_id
 where s.organization_id=p_org and inv.id=p_invoice and inv.product_code='dwellio';
 if not found then raise exception 'Invoice unavailable' using errcode='PT404'; end if;
 update meridian_billing.subscriptions set revision=revision+1 where id=i.subscription_id;
 select * into a from dwellio_private.subscription_payment_attempts where organization_id=p_org and request_key=p_request_key;
 if found then
  if (a.invoice_id,a.phone_number) is distinct from (i.id,p_phone) then raise exception 'Request key conflict' using errcode='PT409'; end if;
  return dwellio_private.subscription_attempt_public(a);
 end if;
 if exists(select 1 from dwellio_private.subscription_payment_attempts where invoice_id=i.id and status in ('reserved','submitting','pending','needs_review'))
 then raise exception 'Payment attempt unresolved' using errcode='PT409'; end if;
 -- Staged first-invoice policy: never collect an old invoice that would
 -- shorten the paid period. Later phase must resolve expiry/reissue policy.
 if i.period_start<>(now() at time zone 'Africa/Nairobi')::date then raise exception 'Payment period requires review' using errcode='PT409'; end if;
 n:=i.amount-meridian_billing.invoice_paid(i.id);
 if n<1 or n>150000 or n<>trunc(n) then raise exception 'Invalid outstanding whole-KES amount' using errcode='PT409'; end if;
 select * into d from dwellio_private.meridian_subscription_destinations where active for share;
 if not found then raise exception 'Verified Meridian destination unavailable' using errcode='PT503'; end if;
 -- Reference namespace distinct from rent's DW prefix; regenerate on rare collision.
 loop
  ref:='MS'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,10));
  begin
   insert into dwellio_private.subscription_payment_attempts(organization_id,subscription_id,invoice_id,destination_id,requested_by,request_key,account_reference,phone_number,amount,destination_type,shortcode,destination_account_number,provider_channel_id,provider_account_id)
   values(p_org,i.subscription_id,i.id,d.id,p_actor_id,p_request_key,ref,p_phone,n::integer,d.destination_type,d.shortcode,d.account_number,d.provider_channel_id,d.provider_account_id)
   returning * into a;
   exit;
  exception when unique_violation then
   if not exists(select 1 from dwellio_private.subscription_payment_attempts where account_reference=ref) then raise; end if;
  end;
 end loop;
 return dwellio_private.subscription_attempt_public(a);
end $$;

create function public.dwellio_v2_subscription_claim_payment(p_actor_id uuid,p_attempt_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a dwellio_private.subscription_payment_attempts%rowtype; d dwellio_private.meridian_subscription_destinations%rowtype;
 i meridian_billing.subscription_invoices%rowtype;
begin
 select * into a from dwellio_private.subscription_payment_attempts where id=p_attempt_id;
 if not found then raise exception 'Attempt unavailable' using errcode='PT404'; end if;
 perform dwellio_private.require_payment_owner(p_actor_id,a.organization_id);
 perform 1 from dwellio_private.subscription_checkout_settings where singleton and initial_invoice_enabled and subscription_payment_enabled for share;
 if not found then raise exception 'Subscription payment disabled' using errcode='PT503'; end if;
 update meridian_billing.subscriptions set revision=revision+1 where id=a.subscription_id;
 select * into a from dwellio_private.subscription_payment_attempts where id=p_attempt_id for update;
 if a.status<>'reserved' then return null; end if;
 select * into i from meridian_billing.subscription_invoices where id=a.invoice_id;
 select * into d from dwellio_private.meridian_subscription_destinations where id=a.destination_id and active for share;
 if not found or (d.destination_type,d.shortcode,d.account_number,d.provider_channel_id,d.provider_account_id)
 is distinct from (a.destination_type,a.shortcode,a.destination_account_number,a.provider_channel_id,a.provider_account_id)
 or i.period_start<>(now() at time zone 'Africa/Nairobi')::date or i.amount-meridian_billing.invoice_paid(i.id)<>a.amount
 then
  update dwellio_private.subscription_payment_attempts set status='rejected',updated_at=clock_timestamp(),provider_error='RESERVATION_CHANGED' where id=a.id;
  return null;
 end if;
 update dwellio_private.subscription_payment_attempts set status='submitting',updated_at=clock_timestamp() where id=a.id returning * into a;
 return to_jsonb(a);
end $$;

-- This only records the dispatch outcome. Even a SUCCESS response to POST
-- is not settlement. A later independently verified callback/query is needed.
create function public.dwellio_v2_subscription_finish_payment(p_attempt_id uuid,p_transaction jsonb,p_error text,p_definite_rejection boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a dwellio_private.subscription_payment_attempts%rowtype; tx uuid; next_status text;
begin
 select * into a from dwellio_private.subscription_payment_attempts where id=p_attempt_id for update;
 if not found then raise exception 'Attempt unavailable' using errcode='PT404'; end if;
 if a.status<>'submitting' then return dwellio_private.subscription_attempt_public(a); end if;
 if p_transaction is null then
  next_status:=case when p_definite_rejection is true then 'rejected' else 'needs_review' end;
  update dwellio_private.subscription_payment_attempts set status=next_status,provider_error=left(coalesce(p_error,'SUBMISSION_UNVERIFIED'),80),updated_at=clock_timestamp()
   where id=a.id returning * into a;
 else
  -- Defensive validation of the server's normalized provider response.
  if coalesce(p_transaction->>'id','') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
   or p_transaction->>'mode' is distinct from 'live' or p_transaction->>'type' is distinct from 'STK'
   or p_transaction->>'channelId' is distinct from a.provider_channel_id::text
   or p_transaction->>'providerAccountId' is distinct from a.provider_account_id::text
   or p_transaction->>'reference' is distinct from a.account_reference or p_transaction->>'phone' is distinct from a.phone_number
   or p_transaction->>'currency' is distinct from 'KES' or p_transaction->'amount' is distinct from to_jsonb(a.amount)
   or coalesce(p_transaction->>'status','') not in ('PENDING','PROCESSING','SUCCESS','FAILED','CANCELLED','EXPIRED','REVERSED')
   or upper(coalesce(p_transaction->>'receipt','')) like 'TEST%'
  then
   update dwellio_private.subscription_payment_attempts set status='needs_review',provider_error='TRANSACTION_MISMATCH',updated_at=clock_timestamp()
    where id=a.id returning * into a;
  else
   tx:=(p_transaction->>'id')::uuid;
   if exists(select 1 from dwellio_private.palpluss_attempts where provider_transaction_id=tx)
   or exists(select 1 from dwellio_private.subscription_payment_attempts where provider_transaction_id=tx and id<>a.id)
   then
    update dwellio_private.subscription_payment_attempts set status='needs_review',provider_error='TRANSACTION_ALREADY_LINKED',updated_at=clock_timestamp()
     where id=a.id returning * into a;
   else
    begin
     update dwellio_private.subscription_payment_attempts set status='pending',provider_transaction_id=tx,updated_at=clock_timestamp()
      where id=a.id returning * into a;
    exception when unique_violation then
     update dwellio_private.subscription_payment_attempts set status='needs_review',provider_error='TRANSACTION_ALREADY_LINKED',updated_at=clock_timestamp()
      where id=a.id returning * into a;
    end;
   end if;
  end if;
 end if;
 return dwellio_private.subscription_attempt_public(a);
end $$;

create function public.dwellio_v2_subscription_payment_status(p_actor_id uuid,p_org uuid,p_attempt_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare a dwellio_private.subscription_payment_attempts%rowtype;
begin
 perform dwellio_private.require_payment_owner(p_actor_id,p_org);
 select * into a from dwellio_private.subscription_payment_attempts where id=p_attempt_id and organization_id=p_org;
 if not found then raise exception 'Attempt unavailable' using errcode='PT404'; end if;
 return dwellio_private.subscription_attempt_public(a);
end $$;
revoke all on function public.dwellio_v2_subscription_reserve_payment(uuid,uuid,uuid,text,uuid),
 public.dwellio_v2_subscription_claim_payment(uuid,uuid),public.dwellio_v2_subscription_finish_payment(uuid,jsonb,text,boolean),
 public.dwellio_v2_subscription_payment_status(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.dwellio_v2_subscription_reserve_payment(uuid,uuid,uuid,text,uuid),
 public.dwellio_v2_subscription_claim_payment(uuid,uuid),public.dwellio_v2_subscription_finish_payment(uuid,jsonb,text,boolean),
 public.dwellio_v2_subscription_payment_status(uuid,uuid,uuid) to service_role;
commit;
