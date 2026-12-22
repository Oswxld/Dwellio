-- Phase 06B1: single dispatch claim and independently verified settlement.
-- Apply after 06A; transport credentials and checkout remain disabled by default.
begin;
alter table dwellio_private.palpluss_attempts drop constraint palpluss_attempts_status_check,
  add constraint palpluss_attempts_status_check check(status in ('reserved','submitting','pending','needs_review','failed','cancelled','expired','test_succeeded','confirmed','reversal_review')),
  add column review_reason text,
  add column receipt text,
  add column settled_at timestamptz,
  add column settlement_event_id text references dwellio_private.palpluss_webhook_inbox(event_id) on delete restrict,
  add column settlement_query jsonb,
  add constraint palpluss_confirmed_evidence check(status not in ('confirmed','reversal_review','test_succeeded') or
    (receipt is not null and settled_at is not null and settlement_event_id is not null and settlement_query is not null)),
  add constraint palpluss_live_confirmed check(status not in ('confirmed','reversal_review') or mode='live');

-- Nullable for every legacy/manual/Daraja payment; one link per verified attempt.
alter table public.payments add column palpluss_attempt_id uuid unique
  references dwellio_private.palpluss_attempts(id) on delete restrict;
-- Fail closed on preexisting case-variant M-Pesa references rather than silently
-- permitting a second ledger receipt. Manual and provider receipts share this key.
create unique index dwellio_v2_mpesa_receipt_normalized_unique on public.payments(upper(trim(reference)))
  where payment_method='mpesa' and reference is not null;

-- Preserve the existing allocation path for non-PalPluss payments. A scoped
-- payment may only be allocated to the invoice in its immutable intent.
create or replace function public.allocate_completed_payment_on_insert()
returns trigger language plpgsql security definer set search_path='' as $$
declare a dwellio_private.palpluss_attempts%rowtype;
begin
  if new.status::text<>'completed' then return new; end if;
  if tg_op='UPDATE' then if old.status::text='completed' then return new; end if; end if;
  perform pg_advisory_xact_lock(hashtextextended('dwellio-payments:'||new.tenant_id::text,0));
  if new.palpluss_attempt_id is null then
    perform public.auto_allocate_payment(new.id);
  else
    select * into strict a from dwellio_private.palpluss_attempts where id=new.palpluss_attempt_id;
    if a.mode<>'live' or a.status<>'confirmed' or a.tenant_id<>new.tenant_id or a.amount<>new.amount
      or a.receipt is distinct from new.reference then raise exception 'Invalid PalPluss payment link'; end if;
    perform public.allocate_payment(new.id,a.invoice_id,new.amount);
  end if;
  return new;
end $$;

-- Even if a privileged accounting routine later calls allocate_payment directly,
-- the ledger cannot transfer a PalPluss receipt to a different invoice.
create function dwellio_private.guard_palpluss_allocation() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_attempt uuid; v_invoice uuid; v_amount numeric;
begin
  if tg_op in ('UPDATE','DELETE') then
    if exists(select 1 from public.payments p where p.id=old.payment_id and p.palpluss_attempt_id is not null) then
      raise exception 'PalPluss allocations are immutable; use an audited correction';
    end if;
    if tg_op='DELETE' then return old; end if;
  end if;
  select p.palpluss_attempt_id,p.amount into v_attempt,v_amount from public.payments p where p.id=new.payment_id for update;
  if v_attempt is not null then
    select a.invoice_id into strict v_invoice from dwellio_private.palpluss_attempts a where a.id=v_attempt;
    if new.invoice_id is distinct from v_invoice or new.amount is distinct from v_amount
      or exists(select 1 from public.payment_allocations where payment_id=new.payment_id)
      then raise exception 'PalPluss payment is bound to one full allocation on its selected invoice'; end if;
  end if;
  return new;
end $$;
revoke all on function dwellio_private.guard_palpluss_allocation() from public,anon,authenticated;
create trigger guard_palpluss_allocation before insert or update or delete on public.payment_allocations
  for each row execute function dwellio_private.guard_palpluss_allocation();

create function dwellio_private.guard_palpluss_payment_history() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if old.palpluss_attempt_id is not null then
    raise exception 'Verified PalPluss payment history is immutable; use an audited correction';
  end if;
  if tg_op='DELETE' then return old; end if;
  if new.palpluss_attempt_id is not null then raise exception 'Cannot relink an existing payment to PalPluss'; end if;
  return new;
end $$;
revoke all on function dwellio_private.guard_palpluss_payment_history() from public,anon,authenticated;
create trigger guard_palpluss_payment_history before update or delete on public.payments
  for each row execute function dwellio_private.guard_palpluss_payment_history();

-- No browser caller receives an attempt snapshot or invokes a dispatch claim.
-- Claim returns NULL unless the attempt is still reserved; never re-send
-- submitting/unknown attempts even when a request or process was interrupted.
create function public.dwellio_v2_claim_palpluss_attempt(p_attempt_id uuid,p_mode text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a dwellio_private.palpluss_attempts%rowtype; v_due numeric; v_property_ok boolean;
begin
  select * into a from dwellio_private.palpluss_attempts where id=p_attempt_id and mode=p_mode and status='reserved';
  if not found then return null; end if;
  -- Same property -> invoice lock order as reservation. No send for a stale
  -- reservation, deactivated account, changed balance or disabled route.
  perform 1 from public.properties where id=a.property_id and organization_id=a.organization_id and status='active' and deleted_at is null for share;
  v_property_ok:=found;
  select outstanding_amount into v_due from public.invoices where id=a.invoice_id and tenant_id=a.tenant_id and status<>'void' for share;
  if not v_property_ok or v_due is null or v_due<a.amount or a.created_at<now()-interval '2 minutes'
    or dwellio_private.managed_account_enabled(a.tenant_id,a.organization_id) is not true
    or not exists(select 1 from dwellio_private.palpluss_routes where id=a.route_id and mode=a.mode and status='approved') then
    update dwellio_private.palpluss_attempts set status='expired',review_reason='PRE_DISPATCH_RESERVATION_EXPIRED',updated_at=now()
      where id=a.id and status='reserved';
    return null;
  end if;
  update dwellio_private.palpluss_attempts set status='submitting',updated_at=now()
    where id=p_attempt_id and mode=p_mode and status='reserved' returning * into a;
  if not found then return null; end if;
  return to_jsonb(a);
end $$;

-- Canonical authenticated-query fields from the server-only REST adapter.
create function dwellio_private.palpluss_query_matches(a dwellio_private.palpluss_attempts,t jsonb)
returns boolean language sql immutable set search_path='' as $$
select coalesce(jsonb_typeof(t)='object'
  and t->>'id' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  and (a.provider_transaction_id is null or t->>'id'=a.provider_transaction_id::text)
  and t->>'mode'=a.mode and t->>'type'='STK' and t->>'currency'='KES'
  and t->'amount'=to_jsonb(a.amount) and t->>'phone'=a.phone_number and t->>'reference'=a.account_reference
  and ((a.mode='live' and t->>'channelId'=a.provider_channel_id::text and t->>'providerAccountId'=a.provider_account_id::text)
    or (a.mode='test' and t->>'channelId' is null))
  and (a.mode='test' or upper(coalesce(t->>'receipt','')) not like 'TEST%'),false)
$$;

create function public.dwellio_v2_finish_palpluss_dispatch(p_attempt_id uuid,p_mode text,p_transaction jsonb,p_error text default null,p_definite_rejection boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a dwellio_private.palpluss_attempts%rowtype;
begin
  select * into a from dwellio_private.palpluss_attempts where id=p_attempt_id and mode=p_mode for update;
  if not found then raise exception 'Payment attempt not found' using errcode='PT404'; end if;
  -- A verified callback can arrive before HTTP submission returns. Never
  -- overwrite a settled or reviewed transaction with an older response.
  if a.status<>'submitting' then return jsonb_build_object('attempt_id',a.id,'status',a.status); end if;
  if p_transaction is not null and dwellio_private.palpluss_query_matches(a,p_transaction)
    and not exists(select 1 from dwellio_private.palpluss_attempts x where x.id<>a.id and x.provider_transaction_id::text=p_transaction->>'id')
  then
    update dwellio_private.palpluss_attempts set provider_transaction_id=(p_transaction->>'id')::uuid,
      status='pending',provider_response=p_transaction,updated_at=now() where id=a.id;
  else
    update dwellio_private.palpluss_attempts set status=case when p_transaction is null and p_definite_rejection is true then 'failed' else 'needs_review' end,
      review_reason=case when p_error ~ '^[A-Z0-9_]{1,80}$' then p_error else 'SUBMISSION_UNVERIFIED' end,
      updated_at=now() where id=a.id;
  end if;
  select * into a from dwellio_private.palpluss_attempts where id=a.id;
  return jsonb_build_object('attempt_id',a.id,'status',a.status);
exception when unique_violation then
  update dwellio_private.palpluss_attempts set status='needs_review',review_reason='PROVIDER_ID_CONFLICT',updated_at=now()
    where id=p_attempt_id and mode=p_mode and status='submitting';
  return jsonb_build_object('attempt_id',p_attempt_id,'status','needs_review');
end $$;

-- Select stored, signed evidence only; never accept a client-supplied callback.
-- A missing response ID may be recovered by the unique reference from a signed
-- event, but only after an actual dispatch claim and independent GET.
create function public.dwellio_v2_palpluss_event_work(p_event_id text,p_mode text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare e dwellio_private.palpluss_webhook_inbox%rowtype; a dwellio_private.palpluss_attempts%rowtype;
begin
  select * into e from dwellio_private.palpluss_webhook_inbox where event_id=p_event_id and mode=p_mode and processed_at is null;
  if not found then return null; end if;
  select * into a from dwellio_private.palpluss_attempts where mode=e.mode and
    (provider_transaction_id=e.transaction_id or (provider_transaction_id is null and status in ('submitting','needs_review')
      and account_reference=e.payload#>>'{transaction,external_reference}')) order by (provider_transaction_id is not null) desc limit 1;
  if not found then return null; end if;
  return jsonb_build_object('event_id',e.event_id,'transaction_id',e.transaction_id,'attempt_id',a.id);
end $$;

-- Reconcile under one ledger transaction; the query must be retrieved by the
-- trusted service with its server key. A callback never directly posts funds.
create function public.dwellio_v2_settle_palpluss_event(p_event_id text,p_mode text,p_query jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare e dwellio_private.palpluss_webhook_inbox%rowtype; a dwellio_private.palpluss_attempts%rowtype;
  w jsonb; v_attempt uuid; v_tenant uuid; v_receipt text; v_reason text; v_status text; v_due numeric; v_payment uuid;
  v_terminal text; v_tx jsonb;
begin
  w:=public.dwellio_v2_palpluss_event_work(p_event_id,p_mode);
  if w is null then return jsonb_build_object('outcome','no_work'); end if;
  v_attempt:=(w->>'attempt_id')::uuid;
  select tenant_id into v_tenant from dwellio_private.palpluss_attempts where id=v_attempt;
  perform pg_advisory_xact_lock(hashtextextended('dwellio-payments:'||v_tenant::text,0));
  select * into e from dwellio_private.palpluss_webhook_inbox where event_id=p_event_id and mode=p_mode for update;
  if e.processed_at is not null then return jsonb_build_object('outcome','no_work'); end if;
  select * into a from dwellio_private.palpluss_attempts where id=v_attempt for update;
  v_tx:=e.payload->'transaction';
  v_terminal:=upper(split_part(e.event_type,'.',2));
  if not dwellio_private.palpluss_query_matches(a,p_query) or p_query->>'id' is distinct from e.transaction_id::text
    or (coalesce(v_tx->>'id','')<>e.transaction_id::text)
    or v_tx->>'type' is distinct from 'STK' or v_tx->>'currency' is distinct from 'KES'
    or v_tx->'amount' is distinct from to_jsonb(a.amount)
    or v_tx->>'phone_number' is distinct from a.phone_number
    or v_tx->>'external_reference' is distinct from a.account_reference
    or (a.mode='live' and v_tx->>'tenant_id' is distinct from a.provider_account_id::text)
    or (v_tx->>'channel_id' is not null and v_tx->>'channel_id' is distinct from a.provider_channel_id::text)
    or v_tx->>'status' is distinct from v_terminal
    or (v_tx->>'provider_checkout_id' is not null and p_query->>'providerCheckoutId' is distinct from v_tx->>'provider_checkout_id')
    or (v_tx->>'provider_request_id' is not null and p_query->>'providerRequestId' is distinct from v_tx->>'provider_request_id')
  then v_reason:='IDENTITY_MISMATCH';
  elsif p_query->>'status' in ('PENDING','PROCESSING') then
    -- Keep inbox unprocessed, allow a bounded later query.
    return jsonb_build_object('outcome','awaiting_provider');
  elsif p_query->>'status' is distinct from v_terminal then v_reason:='TERMINAL_STATUS_CONFLICT';
  elsif exists(select 1 from dwellio_private.palpluss_attempts x where x.id<>a.id and x.provider_transaction_id=e.transaction_id) then
    v_reason:='PROVIDER_ID_CONFLICT';
  end if;

  if v_reason is null and v_terminal='SUCCESS' then
    v_receipt:=upper(trim(v_tx->>'mpesa_receipt'));
    if coalesce(v_receipt,'') !~ '^[A-Z0-9]{6,32}$'
      or (a.mode='live' and v_receipt like 'TEST%') or (a.mode='test' and v_receipt not like 'TEST%')
      or (p_query->>'receipt' is not null and upper(trim(p_query->>'receipt')) is distinct from v_receipt)
      or v_tx->>'result_code' is distinct from '0' or p_query->>'resultCode' is distinct from '0'
    then v_reason:='RECEIPT_UNVERIFIED'; end if;
  end if;
  -- Reversal/correction never deletes a ledger entry or pretends the rent
  -- remained paid without review. Retain the original receipt and link.
  if a.status in ('confirmed','reversal_review','test_succeeded') then
    if a.status='confirmed' and (v_reason is not null or v_terminal<>'SUCCESS' or v_receipt is distinct from a.receipt) then
      update dwellio_private.palpluss_attempts set status='reversal_review',review_reason=coalesce(v_reason,'TERMINAL_AFTER_SUCCESS'),
        updated_at=now() where id=a.id;
      insert into public.audit_logs(organization_id,entity_type,entity_id,action,metadata)
        values(a.organization_id,'palpluss_attempt',a.id,'palpluss_settlement_review',jsonb_build_object('event_id',e.event_id,'reason',coalesce(v_reason,'TERMINAL_AFTER_SUCCESS')));
    end if;
    update dwellio_private.palpluss_webhook_inbox set processed_at=now() where event_id=e.event_id;
    return jsonb_build_object('outcome','already_settled');
  end if;
  if v_reason is null and a.status in ('failed','cancelled','expired') and a.status=lower(v_terminal) then
    update dwellio_private.palpluss_webhook_inbox set processed_at=now() where event_id=e.event_id;
    return jsonb_build_object('outcome','already_settled');
  end if;
  if a.status not in ('submitting','pending','needs_review') then
    -- Conflicting late evidence after a purported failure requires operations.
    v_reason:=coalesce(v_reason,'LATE_TERMINAL_EVENT');
  end if;
  if v_reason is null and v_terminal='SUCCESS' and a.mode='live' then
    -- Amount may have changed due to an offline payment/credit while the STK
    -- was pending. Preserve verified evidence; never apply it across invoices.
    select i.outstanding_amount into v_due from public.invoices i
      join public.leases l on l.id=i.lease_id and l.tenant_id=i.tenant_id and l.organization_id=a.organization_id and l.unit_id=i.unit_id
      join public.units u on u.id=i.unit_id join public.floors f on f.id=u.floor_id
      join public.buildings b on b.id=f.building_id join public.properties p on p.id=b.property_id
      where i.id=a.invoice_id and i.tenant_id=a.tenant_id and i.status<>'void' and p.id=a.property_id and p.organization_id=a.organization_id
      for update of i;
    if not found or v_due<a.amount then v_reason:='INVOICE_CHANGED'; end if;
    perform pg_advisory_xact_lock(hashtextextended('palpluss-receipt:'||v_receipt,0));
    if exists(select 1 from public.payments p where upper(trim(p.reference))=v_receipt) then v_reason:='RECEIPT_ALREADY_RECORDED'; end if;
  end if;
  if v_reason is not null or v_terminal='REVERSED' then
    update dwellio_private.palpluss_attempts set status='needs_review',review_reason=coalesce(v_reason,'PROVIDER_REVERSED'),
      settlement_query=p_query,updated_at=now() where id=a.id;
    insert into public.audit_logs(organization_id,entity_type,entity_id,action,metadata)
      values(a.organization_id,'palpluss_attempt',a.id,'palpluss_settlement_review',jsonb_build_object('event_id',e.event_id,'reason',coalesce(v_reason,'PROVIDER_REVERSED')));
    v_status:='needs_review';
  elsif v_terminal='SUCCESS' then
    v_status:=case when a.mode='test' then 'test_succeeded' else 'confirmed' end;
    update dwellio_private.palpluss_attempts set status=v_status,provider_transaction_id=e.transaction_id,
      receipt=v_receipt,settled_at=now(),settlement_event_id=e.event_id,settlement_query=p_query,review_reason=null,updated_at=now() where id=a.id;
    if a.mode='live' then
      -- Trigger allocates ONLY this invoice. Both writes and audit roll back
      -- together if any constraint or allocation fails.
      insert into public.payments(tenant_id,amount,payment_method,status,reference,paid_at,received_at,notes,palpluss_attempt_id)
        values(a.tenant_id,a.amount,'mpesa','completed',v_receipt,now(),now(),'PalPluss verified rent payment',a.id)
        returning id into v_payment;
      insert into public.audit_logs(organization_id,entity_type,entity_id,action,metadata)
        values(a.organization_id,'payment',v_payment,'palpluss_payment_confirmed',
          jsonb_build_object('attempt_id',a.id,'invoice_id',a.invoice_id,'property_id',a.property_id,'event_id',e.event_id));
    end if;
  else
    v_status:=lower(v_terminal);
    update dwellio_private.palpluss_attempts set status=v_status,provider_transaction_id=e.transaction_id,
      settlement_event_id=e.event_id,settlement_query=p_query,review_reason=null,updated_at=now() where id=a.id;
  end if;
  update dwellio_private.palpluss_webhook_inbox set processed_at=now() where event_id=e.event_id;
  return jsonb_build_object('outcome',v_status,'attempt_id',a.id,'payment_id',v_payment);
exception when unique_violation then
  -- A manual receipt or another attempt won the unique constraint concurrently.
  -- The subtransaction rolls back any payment or invoice mutation.
  update dwellio_private.palpluss_attempts set status='needs_review',review_reason='DUPLICATE_IDENTIFIER',updated_at=now()
    where id=v_attempt and status in ('submitting','pending','needs_review');
  return jsonb_build_object('outcome','needs_review');
end $$;

revoke all on function dwellio_private.palpluss_query_matches(dwellio_private.palpluss_attempts,jsonb) from public,anon,authenticated;
revoke all on function public.dwellio_v2_claim_palpluss_attempt(uuid,text),
 public.dwellio_v2_finish_palpluss_dispatch(uuid,text,jsonb,text,boolean),
 public.dwellio_v2_palpluss_event_work(text,text),
 public.dwellio_v2_settle_palpluss_event(text,text,jsonb) from public,anon,authenticated;
grant execute on function public.dwellio_v2_claim_palpluss_attempt(uuid,text),
 public.dwellio_v2_finish_palpluss_dispatch(uuid,text,jsonb,text,boolean),
 public.dwellio_v2_palpluss_event_work(text,text),
 public.dwellio_v2_settle_palpluss_event(text,text,jsonb) to service_role;
commit;
