-- Explicit renewal after expiry and recovery of delayed, signed callbacks.
begin;
alter table dwellio_private.subscription_checkout_settings
 add column renewal_enabled boolean not null default false;
create index subscription_inbox_reference_idx on dwellio_private.subscription_webhook_inbox
 ((payload#>>'{transaction,external_reference}'),received_at,event_id);
create index subscription_attempts_contract_idx on dwellio_private.subscription_payment_attempts(subscription_id);

-- Preserve all previous payment checks. Only allow delayed verification of
-- a prompt initiated on the agreed start date, while that period is current.
create or replace function public.dwellio_v2_subscription_settle_event(p_event_id text,p_query jsonb)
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
 -- A conflicting callback cannot be cleared by a later success.
 if reason is null and exists(
  select 1 from dwellio_private.subscription_webhook_inbox x
  where x.payload#>>'{transaction,external_reference}'=a.account_reference and x.event_id<>e.event_id
   and (x.review_reason is not null or x.event_type<>'transaction.success' or x.transaction_id<>e.transaction_id
    or upper(trim(x.payload#>>'{transaction,mpesa_receipt}')) is distinct from ref)
 ) then reason:='CONFLICTING_EVIDENCE'; end if;
 if reason is null and a.status not in ('submitting','pending','needs_review') then reason:='ATTEMPT_NOT_DISPATCHED'; end if;
 if reason is null then
  select * into i from meridian_billing.subscription_invoices where id=a.invoice_id;
  select settlement_actor_id into verifier from dwellio_private.subscription_checkout_settings where singleton;
  if verifier is null then return jsonb_build_object('outcome','settlement_not_configured'); end if;
  if (a.created_at at time zone 'Africa/Nairobi')::date<>i.period_start
   or (t at time zone 'Africa/Nairobi')::date not between i.period_start and i.period_end-1
   or i.amount-meridian_billing.invoice_paid(i.id)<>a.amount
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

-- Keep the original checkout calculation private. The public RPC adds the
-- renewal decision without changing the contract used by start_checkout.
alter function public.dwellio_v2_subscription_checkout_view(uuid,uuid) set schema dwellio_private;
revoke all on function dwellio_private.dwellio_v2_subscription_checkout_view(uuid,uuid) from public,anon,authenticated,service_role;

create function dwellio_private.subscription_requires_review(p_subscription uuid)
returns boolean language sql stable set search_path='' as $$
 select exists(
  select 1 from dwellio_private.subscription_payment_attempts a
  where a.subscription_id=p_subscription and (a.status in ('reserved','submitting','pending','needs_review')
   or exists(select 1 from dwellio_private.subscription_webhook_inbox e
    where e.payload#>>'{transaction,external_reference}'=a.account_reference
    and (e.processed_at is null or e.review_reason is not null)))
 ) or exists(
  select 1 from meridian_billing.subscription_invoices i where i.subscription_id=p_subscription
   and meridian_billing.invoice_paid(i.id)<>i.amount
   and exists(select 1 from meridian_billing.payment_events p where p.invoice_id=i.id)
 )
$$;
revoke all on function dwellio_private.subscription_requires_review(uuid) from public,anon,authenticated,service_role;

create function public.dwellio_v2_subscription_checkout_view(p_actor_id uuid,p_org uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v jsonb; expired boolean; blocked boolean:=false; enabled boolean; recheck boolean:=false;
begin
 v:=dwellio_private.dwellio_v2_subscription_checkout_view(p_actor_id,p_org);
 expired:=v#>>'{account,status}'='expired'
  and (v#>>'{account,latest_invoice,period_end}')::date<=(v->>'proposed_start')::date;
 select renewal_enabled and initial_invoice_enabled into enabled
 from dwellio_private.subscription_checkout_settings where singleton;
 if expired then
  blocked:=dwellio_private.subscription_requires_review((v#>>'{account,subscription_id}')::uuid);
 end if;
 if v#>>'{checkout,state}' in ('pending','review') then
  select exists(select 1 from dwellio_private.subscription_payment_attempts a
   join dwellio_private.subscription_webhook_inbox e on e.payload#>>'{transaction,external_reference}'=a.account_reference
   where a.organization_id=p_org and a.id=(v#>>'{checkout,attempt,attempt_id}')::uuid
   and a.status in ('submitting','pending','needs_review') and e.processed_at is null) into recheck;
 end if;
 return v||jsonb_build_object('can_recheck',recheck,'renewal_review',blocked,
  'can_renew',coalesce(expired and enabled and not blocked and jsonb_array_length(v->'plans')>0,false));
end $$;

create function public.dwellio_v2_subscription_renew(p_actor_id uuid,p_org uuid,p_previous uuid,p_plan uuid,p_expected_start date)
returns jsonb language plpgsql security definer set search_path='' as $$
declare sid uuid; prev meridian_billing.subscription_invoices%rowtype; next_invoice meridian_billing.subscription_invoices%rowtype;
 today date:=(now() at time zone 'Africa/Nairobi')::date; result uuid;
begin
 perform dwellio_private.require_payment_owner(p_actor_id,p_org);
 perform 1 from dwellio_private.subscription_checkout_settings where singleton and initial_invoice_enabled and renewal_enabled for share;
 if not found then raise exception 'Renewal disabled' using errcode='PT503'; end if;
 select subscription_id into sid from dwellio_private.meridian_subscription_accounts where organization_id=p_org;
 update meridian_billing.subscriptions set revision=revision+1 where id=sid;
 select * into prev from meridian_billing.subscription_invoices where id=p_previous and subscription_id=sid;
 if not found then raise exception 'Previous invoice unavailable' using errcode='PT404'; end if;
 select * into next_invoice from meridian_billing.subscription_invoices where subscription_id=sid
  and period_start>prev.period_start order by period_start limit 1;
 if found then
  if next_invoice.period_start=p_expected_start and next_invoice.plan_version_id=p_plan then
   return jsonb_build_object('invoice_id',next_invoice.id,'already_issued',true);
  end if;
  raise exception 'Renewal already issued' using errcode='PT409';
 end if;
 if p_expected_start is distinct from today or prev.period_end>today or dwellio_private.subscription_requires_review(sid)
 then raise exception 'Renewal unavailable' using errcode='PT409'; end if;
 perform 1 from meridian_billing.plan_offers where product_code='dwellio' and plan_version_id=p_plan and available for share;
 if not found then raise exception 'Offer changed' using errcode='PT409'; end if;
 result:=meridian_billing.issue_invoice(sid,p_plan,today,(today+interval '1 month')::date,p_actor_id);
 return jsonb_build_object('invoice_id',result,'already_issued',false);
end $$;

-- Only an existing signed inbox event may drive a provider lookup.
create function public.dwellio_v2_subscription_recheck_work(p_actor_id uuid,p_org uuid,p_attempt uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare work jsonb;
begin
 perform dwellio_private.require_payment_owner(p_actor_id,p_org);
 select jsonb_build_object('event_id',e.event_id,'transaction_id',e.transaction_id) into work
 from dwellio_private.subscription_payment_attempts a join dwellio_private.subscription_webhook_inbox e
 on e.payload#>>'{transaction,external_reference}'=a.account_reference
 where a.id=p_attempt and a.organization_id=p_org and a.status in ('submitting','pending','needs_review')
 and e.processed_at is null order by e.received_at,e.event_id limit 1;
 if work is null then return null; end if;
 if not dwellio_private.admit_attempt('subscription-recheck:'||p_org,5,interval '1 minute')
 then raise exception 'Wait before checking again' using errcode='PT429'; end if;
 return work;
end $$;
revoke all on function public.dwellio_v2_subscription_checkout_view(uuid,uuid),
 public.dwellio_v2_subscription_renew(uuid,uuid,uuid,uuid,date),
 public.dwellio_v2_subscription_recheck_work(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.dwellio_v2_subscription_checkout_view(uuid,uuid),
 public.dwellio_v2_subscription_renew(uuid,uuid,uuid,uuid,date),
 public.dwellio_v2_subscription_recheck_work(uuid,uuid,uuid) to service_role;
commit;
