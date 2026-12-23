-- Phase 11B2: separate signed subscription inbox and verified settlement.
begin;
alter table dwellio_private.subscription_checkout_settings add column settlement_actor_id uuid references auth.users(id) on delete restrict;
create table dwellio_private.subscription_webhook_inbox(
 event_id text primary key check(event_id ~ '^[A-Za-z0-9._:-]{1,160}$'),
 transaction_id uuid not null,
 event_type text not null check(event_type in ('transaction.success','transaction.failed','transaction.cancelled','transaction.expired','transaction.reversed')),
 payload jsonb not null check(jsonb_typeof(payload)='object'),
 payload_sha256 text not null check(payload_sha256 ~ '^[0-9a-f]{64}$'),
 received_at timestamptz not null default clock_timestamp(),
 processed_at timestamptz,
 review_reason text
);
alter table dwellio_private.subscription_webhook_inbox enable row level security;
revoke all on dwellio_private.subscription_webhook_inbox from public,anon,authenticated,service_role;
alter table dwellio_private.subscription_payment_attempts drop constraint subscription_payment_attempts_status_check,
 add constraint subscription_payment_attempts_status_check check(status in ('reserved','submitting','pending','needs_review','rejected','confirmed')),
 add column receipt_event_id uuid unique references meridian_billing.payment_events(id) on delete restrict,
 add column settlement_event_id text references dwellio_private.subscription_webhook_inbox(event_id) on delete restrict,
 add constraint subscription_confirmation_evidence check(status<>'confirmed' or
 (receipt_event_id is not null and settlement_event_id is not null and provider_transaction_id is not null));

-- Durable provider transaction ownership supports concurrent matching across
-- rent and subscription ledgers. Retain original claims even after edits.
create table dwellio_private.meridian_provider_transaction_claims(
 transaction_id uuid primary key,is_subscription boolean not null
);
alter table dwellio_private.meridian_provider_transaction_claims enable row level security;
revoke all on dwellio_private.meridian_provider_transaction_claims from public,anon,authenticated,service_role;
lock table dwellio_private.palpluss_attempts,dwellio_private.subscription_payment_attempts in share row exclusive mode;
insert into dwellio_private.meridian_provider_transaction_claims
 select provider_transaction_id,false from dwellio_private.palpluss_attempts where provider_transaction_id is not null
 union all select provider_transaction_id,true from dwellio_private.subscription_payment_attempts where provider_transaction_id is not null;
create function dwellio_private.claim_meridian_provider_transaction()
returns trigger language plpgsql security definer set search_path='' as $$
declare subscription boolean; existing boolean;
begin
 if new.provider_transaction_id is null then return new; end if;
 subscription:=tg_table_name='subscription_payment_attempts';
 insert into dwellio_private.meridian_provider_transaction_claims as c values(new.provider_transaction_id,subscription)
 on conflict(transaction_id) do update set is_subscription=c.is_subscription returning c.is_subscription into existing;
 if existing is distinct from subscription then raise exception 'Provider transaction belongs to another ledger' using errcode='PT409'; end if;
 return new;
end $$;
create trigger claim_rent_provider_transaction before insert or update of provider_transaction_id on dwellio_private.palpluss_attempts
 for each row execute function dwellio_private.claim_meridian_provider_transaction();
create trigger claim_subscription_provider_transaction before insert or update of provider_transaction_id on dwellio_private.subscription_payment_attempts
 for each row execute function dwellio_private.claim_meridian_provider_transaction();
revoke all on function dwellio_private.claim_meridian_provider_transaction() from public,anon,authenticated,service_role;

create function public.dwellio_v2_subscription_ingest_event(p_event_id text,p_transaction_id uuid,p_mode text,p_event_type text,p_payload jsonb,p_payload_hash text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare e dwellio_private.subscription_webhook_inbox%rowtype; tx jsonb:=p_payload->'transaction';
begin
 if p_mode is distinct from 'live' or coalesce(tx->>'external_reference','') !~ '^MS[0-9A-F]{10}$' then
  return jsonb_build_object('outcome','ignored'); end if;
 if p_event_id is null or p_event_id !~ '^[A-Za-z0-9._:-]{1,160}$' or p_payload_hash is null or p_payload_hash !~ '^[0-9a-f]{64}$'
 or p_event_type is null or p_event_type not in ('transaction.success','transaction.failed','transaction.cancelled','transaction.expired','transaction.reversed')
 or p_payload->>'event' is distinct from 'transaction.updated' or p_payload->>'event_type' is distinct from p_event_type
 or tx->>'id' is distinct from p_transaction_id::text or tx->>'type' is distinct from 'STK'
 or tx->>'status' is distinct from upper(split_part(p_event_type,'.',2))
 or tx->>'currency' is distinct from 'KES' or p_payload->>'livemode'='false' or tx->>'livemode'='false'
 then raise exception 'Invalid subscription event' using errcode='PT400'; end if;
 insert into dwellio_private.subscription_webhook_inbox(event_id,transaction_id,event_type,payload,payload_sha256)
 values(p_event_id,p_transaction_id,p_event_type,p_payload,p_payload_hash) on conflict(event_id) do nothing;
 select * into strict e from dwellio_private.subscription_webhook_inbox where event_id=p_event_id;
 if (e.transaction_id,e.event_type,e.payload_sha256,e.payload) is distinct from (p_transaction_id,p_event_type,p_payload_hash,p_payload)
 then raise exception 'Conflicting subscription callback' using errcode='PT409'; end if;
 return jsonb_build_object('outcome','stored');
end $$;

create function public.dwellio_v2_subscription_event_work(p_event_id text)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('event_id',e.event_id,'transaction_id',e.transaction_id)
 from dwellio_private.subscription_webhook_inbox e join dwellio_private.subscription_payment_attempts a
 on a.account_reference=e.payload#>>'{transaction,external_reference}'
 where e.event_id=p_event_id and e.processed_at is null
$$;

create function public.dwellio_v2_subscription_settle_event(p_event_id text,p_query jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare e dwellio_private.subscription_webhook_inbox%rowtype; a dwellio_private.subscription_payment_attempts%rowtype;
 i meridian_billing.subscription_invoices%rowtype; tx jsonb; reason text; ref text; paid_ref text; verifier uuid; receipt_id uuid;
 terminal text; t timestamptz:=clock_timestamp();
begin
 select * into e from dwellio_private.subscription_webhook_inbox where event_id=p_event_id;
 if not found or e.processed_at is not null then return jsonb_build_object('outcome','no_work'); end if;
 select * into a from dwellio_private.subscription_payment_attempts where account_reference=e.payload#>>'{transaction,external_reference}';
 if not found then return jsonb_build_object('outcome','unmatched'); end if;
 update meridian_billing.subscriptions set revision=revision+1 where id=a.subscription_id;
 select * into a from dwellio_private.subscription_payment_attempts where id=a.id for update;
 select * into e from dwellio_private.subscription_webhook_inbox where event_id=p_event_id for update;
 if e.processed_at is not null then return jsonb_build_object('outcome','no_work'); end if;
 tx:=e.payload->'transaction'; terminal:=upper(split_part(e.event_type,'.',2)); ref:=upper(trim(tx->>'mpesa_receipt'));
 if p_query->>'id' is distinct from e.transaction_id::text
 or (a.provider_transaction_id is not null and a.provider_transaction_id<>e.transaction_id)
 or p_query->>'mode' is distinct from 'live' or p_query->>'type' is distinct from 'STK'
 or p_query->>'providerAccountId' is distinct from a.provider_account_id::text
 or p_query->>'channelId' is distinct from a.provider_channel_id::text
 or p_query->>'currency' is distinct from 'KES' or p_query->'amount' is distinct from to_jsonb(a.amount)
 or p_query->>'reference' is distinct from a.account_reference or p_query->>'phone' is distinct from a.phone_number
 or tx->>'tenant_id' is distinct from a.provider_account_id::text
 or (tx->>'channel_id' is not null and tx->>'channel_id' is distinct from a.provider_channel_id::text)
 or tx->>'phone_number' is distinct from a.phone_number or tx->'amount' is distinct from to_jsonb(a.amount)
 then reason:='IDENTITY_MISMATCH';
 elsif p_query->>'status' in ('PENDING','PROCESSING') then return jsonb_build_object('outcome','awaiting_provider');
 elsif p_query->>'status' is distinct from terminal then reason:='TERMINAL_CONFLICT';
 elsif terminal<>'SUCCESS' then reason:='TERMINAL_REQUIRES_REVIEW';
 elsif coalesce(ref,'') !~ '^[A-Z0-9]{6,32}$' or ref like 'TEST%' or upper(trim(p_query->>'receipt')) is distinct from ref
 or p_query->>'resultCode' is distinct from '0' or tx->>'result_code' is distinct from '0'
 then reason:='RECEIPT_UNVERIFIED';
 end if;
 if a.status='confirmed' then
  select reference into paid_ref from meridian_billing.payment_events where id=a.receipt_event_id;
  if reason is null and paid_ref is distinct from ref then reason:='RECEIPT_CONFLICT'; end if;
  update dwellio_private.subscription_webhook_inbox set processed_at=t,review_reason=reason where event_id=e.event_id;
  return jsonb_build_object('outcome',case when reason is null then 'duplicate' else 'needs_review' end);
 end if;
 if reason is null and a.status not in ('submitting','pending','needs_review') then reason:='ATTEMPT_NOT_DISPATCHED'; end if;
 if reason is null then
  select * into i from meridian_billing.subscription_invoices where id=a.invoice_id;
  select settlement_actor_id into verifier from dwellio_private.subscription_checkout_settings where singleton;
  if verifier is null then return jsonb_build_object('outcome','settlement_not_configured'); end if;
  -- No late funding of a shorter initial period before the renewal/deadline policy is implemented.
  if i.period_start<>(t at time zone 'Africa/Nairobi')::date or i.amount-meridian_billing.invoice_paid(i.id)<>a.amount
  then reason:='PERIOD_OR_BALANCE_CHANGED'; end if;
 end if;
 if reason is null then
  begin
   -- Claim the verified provider ID and write the receipt in one atomic subtransaction.
   update dwellio_private.subscription_payment_attempts set provider_transaction_id=e.transaction_id where id=a.id;
   receipt_id:=meridian_billing.record_receipt(a.invoice_id,ref,a.amount,t,verifier,'PALPLUSS:'||e.transaction_id||':'||e.payload_sha256);
   update dwellio_private.subscription_payment_attempts set status='confirmed',receipt_event_id=receipt_id,
    settlement_event_id=e.event_id,provider_error=null,updated_at=t where id=a.id;
  exception when sqlstate 'PT409' or unique_violation then reason:='PAYMENT_REFERENCE_CONFLICT';
  end;
 end if;
 if reason is not null then
  if a.status in ('submitting','pending','needs_review') then
   update dwellio_private.subscription_payment_attempts set status='needs_review',provider_error=reason,updated_at=t where id=a.id;
  end if;
 end if;
 update dwellio_private.subscription_webhook_inbox set processed_at=t,review_reason=reason where event_id=e.event_id;
 return jsonb_build_object('outcome',case when reason is null then 'confirmed' else 'needs_review' end);
end $$;

-- A provider-linked subscription fee is Meridian overhead; its organization
-- and property remain null, so it cannot contribute to landlord statements.
create or replace view dwellio_private.palpluss_usage_classification as
with totals as (
 select provider_transaction_id,sum(amount) filter(where category='charge' and entry_type='STK_FEE') charges,
 sum(amount) filter(where category='refund') refunds,bool_or(category='charge' and entry_type<>'STK_FEE') unknown_charge
 from dwellio_private.palpluss_usage_events where provider_transaction_id is not null group by provider_transaction_id
)
select e.*,a.id as attempt_id,a.organization_id,a.property_id,
 case when a.id is null and s.provider_transaction_id is not null then 'meridian_overhead'
  when a.id is null then 'unmatched' when a.mode<>'live' then 'non_live' when t.unknown_charge then 'unknown_charge_type'
  when coalesce(t.refunds,0)>coalesce(t.charges,0) then 'refund_without_charge'
  when a.status not in ('confirmed','failed','cancelled','expired') then 'attempt_review' else 'attributed' end as attribution
from dwellio_private.palpluss_usage_events e
left join dwellio_private.palpluss_attempts a on a.provider_transaction_id=e.provider_transaction_id
left join dwellio_private.subscription_payment_attempts s on s.provider_transaction_id=e.provider_transaction_id
left join totals t on t.provider_transaction_id=e.provider_transaction_id;
revoke all on dwellio_private.palpluss_usage_classification from public,anon,authenticated,service_role;
create or replace function public.dwellio_v2_usage_review(p_actor_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare summary jsonb; pending jsonb;
begin
 perform dwellio_private.require_payment_operator(p_actor_id);
 select coalesce(jsonb_object_agg(attribution,n),'{}'::jsonb) into summary from
 (select attribution,count(*) n from dwellio_private.palpluss_usage_classification group by attribution) counts;
 select coalesce(jsonb_agg(to_jsonb(r) order by r.occurred_at desc,r.wallet_entry_id),'[]'::jsonb) into pending from
 (select wallet_entry_id,provider_transaction_id,entry_type,category,amount,currency,occurred_at,attribution
 from dwellio_private.palpluss_usage_classification where attribution not in ('attributed','non_live','meridian_overhead')
 order by occurred_at desc,wallet_entry_id limit 100) r;
 return jsonb_build_object('counts',summary,'review_entries',pending,'provisional',true);
end $$;
revoke all on function public.dwellio_v2_subscription_ingest_event(text,uuid,text,text,jsonb,text),
 public.dwellio_v2_subscription_event_work(text),public.dwellio_v2_subscription_settle_event(text,jsonb) from public,anon,authenticated;
grant execute on function public.dwellio_v2_subscription_ingest_event(text,uuid,text,text,jsonb,text),
 public.dwellio_v2_subscription_event_work(text),public.dwellio_v2_subscription_settle_event(text,jsonb) to service_role;
commit;
