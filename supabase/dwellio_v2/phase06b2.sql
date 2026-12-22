-- Phase 06B2: property-scoped oldest-first rent checkout. No selected invoice
-- or one-off bill feature. Apply after 06B1, BEFORE enabling PalPluss.
begin;
-- The prior invoice-specific implementation was only staged. Fail closed if
-- someone applied it and created payment attempts outside the release plan.
do $$ begin
  if exists(select 1 from dwellio_private.palpluss_attempts) then
    raise exception 'Phase 06B2 requires an empty PalPluss attempt journal; resolve existing attempts with operations first';
  end if;
end $$;
drop function public.dwellio_v2_reserve_palpluss_attempt(text,uuid,integer,text,uuid,text);
alter table dwellio_private.palpluss_attempts drop column invoice_id,
  add column authorized_session_id uuid not null,
  add column authorized_credential_version uuid not null;

-- The immutable attempt targets a property/organization/tenant and verified
-- routing snapshot, not a particular invoice. All outstanding invoices in the
-- same property tenancy account are eligible, never another property.
create function dwellio_private.palpluss_property_invoices(p_tenant uuid,p_org uuid,p_property uuid)
returns setof public.invoices language sql stable security definer set search_path='' as $$
  select i.* from dwellio_private.scoped_invoices(p_tenant,p_org) i
  join public.units u on u.id=i.unit_id join public.floors f on f.id=u.floor_id
  join public.buildings b on b.id=f.building_id join public.properties p on p.id=b.property_id
  where p.id=p_property and p.organization_id=p_org
$$;
-- Use the same tenant ledger lock as manual/Daraja allocation, and lock invoice
-- rows deterministically so calculations and posting use one current snapshot.
create function dwellio_private.lock_palpluss_property_due(p_tenant uuid,p_org uuid,p_property uuid)
returns numeric language plpgsql security definer set search_path='' as $$
declare v_due numeric;
begin
  perform pg_advisory_xact_lock(hashtextextended('dwellio-payments:'||p_tenant::text,0));
  perform 1 from public.invoices i join dwellio_private.palpluss_property_invoices(p_tenant,p_org,p_property) s on s.id=i.id
    order by i.id for update of i;
  select coalesce(sum(greatest(outstanding_amount,0)),0) into v_due
    from dwellio_private.palpluss_property_invoices(p_tenant,p_org,p_property);
  return v_due;
end $$;
revoke all on function dwellio_private.palpluss_property_invoices(uuid,uuid,uuid),
 dwellio_private.lock_palpluss_property_due(uuid,uuid,uuid) from public,anon,authenticated;

-- Retain the original oldest-first ordering for ordinary rent, with a final
-- stable UUID tie-breaker. Linked PalPluss payments cannot escape their scope.
create or replace function public.allocate_completed_payment_on_insert()
returns trigger language plpgsql security definer set search_path='' as $$
declare a dwellio_private.palpluss_attempts%rowtype; i record; remaining numeric; allocation numeric;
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
    if dwellio_private.lock_palpluss_property_due(a.tenant_id,a.organization_id,a.property_id)<a.amount
      then raise exception 'Property outstanding balance changed'; end if;
    remaining:=new.amount;
    for i in select id,outstanding_amount from dwellio_private.palpluss_property_invoices(a.tenant_id,a.organization_id,a.property_id)
      where outstanding_amount>0 order by due_date nulls last,issued_at,created_at,id
    loop
      exit when remaining<=0;
      allocation:=least(i.outstanding_amount,remaining);
      perform public.allocate_payment(new.id,i.id,allocation);
      remaining:=remaining-allocation;
    end loop;
    if remaining<>0 then raise exception 'Payment was not fully allocated'; end if;
  end if;
  return new;
end $$;

-- Enforce scope, exact next allocation and cumulative amount even if another
-- privileged routine attempts to insert directly. Prior history is immutable.
create or replace function dwellio_private.guard_palpluss_allocation() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_attempt uuid; v_amount numeric; a dwellio_private.palpluss_attempts%rowtype; v_next record; v_remaining numeric;
begin
  if tg_op in ('UPDATE','DELETE') then
    if exists(select 1 from public.payments p where p.id=old.payment_id and p.palpluss_attempt_id is not null) then
      raise exception 'PalPluss allocations are immutable; use an audited correction';
    end if;
    if tg_op='DELETE' then return old; end if;
  end if;
  select p.palpluss_attempt_id,p.amount into v_attempt,v_amount from public.payments p where p.id=new.payment_id for update;
  if v_attempt is not null then
    select * into strict a from dwellio_private.palpluss_attempts where id=v_attempt;
    select v_amount-coalesce(sum(amount),0) into v_remaining from public.payment_allocations where payment_id=new.payment_id;
    select id,outstanding_amount into v_next
      from dwellio_private.palpluss_property_invoices(a.tenant_id,a.organization_id,a.property_id)
      where outstanding_amount>0 order by due_date nulls last,issued_at,created_at,id limit 1;
    if a.status<>'confirmed' or v_remaining<=0 or not found or new.invoice_id is distinct from v_next.id
      or new.amount is distinct from least(v_next.outstanding_amount,v_remaining)
      or exists(select 1 from public.payment_allocations where payment_id=new.payment_id and invoice_id=new.invoice_id)
    then raise exception 'PalPluss payment must allocate oldest outstanding property invoices first'; end if;
  end if;
  return new;
end $$;

-- Re-authenticate the managed tenant with their own Dwellio password/PIN before
-- a billable STK request. Return hash only to the trusted service, never client.
create function public.dwellio_v2_begin_palpluss_payment(p_token_hash text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v record; h text;
begin
  select * into v from dwellio_private.resolve_session(p_token_hash);
  if not found then raise exception 'Session invalid or expired' using errcode='PT401'; end if;
  if v.must_change_password then raise exception 'Change temporary password first' using errcode='PT403'; end if;
  if not dwellio_private.admit_attempt('payment-stepup:global',120,interval '1 minute')
    or not dwellio_private.admit_attempt('password-change:'||v.tenant_id::text,5,interval '15 minutes') then
    return jsonb_build_object('allowed',false,'retry_after_seconds',900);
  end if;
  select password_hash into h from dwellio_private.tenant_credentials where tenant_id=v.tenant_id and credential_version=v.credential_version;
  if not found then raise exception 'Session invalid or expired' using errcode='PT401'; end if;
  return jsonb_build_object('allowed',true,'password_hash',h,'credential_version',v.credential_version);
end $$;
create function public.dwellio_v2_reserve_palpluss_rent(p_token_hash text,p_credential_version uuid,p_property_id uuid,
  p_amount integer,p_phone text,p_request_key uuid,p_mode text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v record; r dwellio_private.palpluss_routes%rowtype; a dwellio_private.palpluss_attempts%rowtype;
  v_due numeric; v_ref text; v_phone text:=trim(p_phone);
begin
  select * into v from dwellio_private.resolve_session(p_token_hash);
  if not found or v.credential_version is distinct from p_credential_version then
    raise exception 'Session has changed' using errcode='PT401'; end if;
  if v.must_change_password then raise exception 'Change temporary password first' using errcode='PT403'; end if;
  if p_mode is null or p_mode not in ('test','live') or p_request_key is null or p_amount is null or p_amount not between 1 and 150000 then
    raise exception 'Invalid payment request' using errcode='PT400'; end if;
  if v_phone ~ '^0[17][0-9]{8}$' then v_phone:='254'||substring(v_phone from 2); end if;
  if v_phone ~ '^\+254[17][0-9]{8}$' then v_phone:=substring(v_phone from 2); end if;
  if v_phone is null or v_phone !~ '^254[17][0-9]{8}$' then raise exception 'Invalid Kenyan phone' using errcode='PT400'; end if;
  perform pg_advisory_xact_lock(hashtextextended('dwellio-payments:'||v.tenant_id::text,0));
  select * into a from dwellio_private.palpluss_attempts where tenant_id=v.tenant_id and mode=p_mode and request_key=p_request_key;
  if found then
    if a.property_id is distinct from p_property_id or a.amount is distinct from p_amount or a.phone_number is distinct from v_phone then
      raise exception 'Request key already used for different payment details' using errcode='PT409'; end if;
    return jsonb_build_object('attempt_id',a.id,'status',a.status,'created',false);
  end if;
  perform 1 from public.properties where id=p_property_id and organization_id=v.organization_id and status='active' and deleted_at is null for share;
  if not found or not exists(select 1 from dwellio_private.palpluss_property_invoices(v.tenant_id,v.organization_id,p_property_id)) then
    raise exception 'Property account unavailable' using errcode='PT404'; end if;
  v_due:=dwellio_private.lock_palpluss_property_due(v.tenant_id,v.organization_id,p_property_id);
  if v_due<p_amount then raise exception 'Amount exceeds property outstanding' using errcode='PT409'; end if;
  select * into r from dwellio_private.palpluss_routes where property_id=p_property_id and organization_id=v.organization_id and mode=p_mode and status='approved';
  if not found then raise exception 'Payment destination not verified' using errcode='PT409'; end if;
  -- A never-claimed reservation is safe to expire, never a submitting/pending one.
  update dwellio_private.palpluss_attempts set status='expired',review_reason='PRE_DISPATCH_RESERVATION_EXPIRED',updated_at=now()
    where tenant_id=v.tenant_id and property_id=p_property_id and mode=p_mode and status='reserved' and created_at<now()-interval '2 minutes';
  if exists(select 1 from dwellio_private.palpluss_attempts where tenant_id=v.tenant_id and property_id=p_property_id and mode=p_mode
    and status in ('reserved','submitting','pending','needs_review')) then raise exception 'Another payment is still being reconciled' using errcode='PT409'; end if;
  if not dwellio_private.admit_attempt('palpluss-tenant:'||v.tenant_id::text,3,interval '15 minutes')
    or not dwellio_private.admit_attempt('palpluss-phone:'||encode(sha256(convert_to(v_phone,'UTF8')),'hex'),2,interval '1 minute') then
    return jsonb_build_object('allowed',false,'retry_after_seconds',900);
  end if;
  v_ref:='DW'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,10));
  insert into dwellio_private.palpluss_attempts(organization_id,property_id,tenant_id,route_id,mode,request_key,authorized_session_id,authorized_credential_version,
    account_reference,phone_number,amount,destination_type,shortcode,destination_account_number,provider_channel_id,provider_account_id)
    values(v.organization_id,p_property_id,v.tenant_id,r.id,p_mode,p_request_key,v.session_id,v.credential_version,
      v_ref,v_phone,p_amount,r.destination_type,r.shortcode,r.account_number,r.provider_channel_id,r.provider_account_id)
    returning * into a;
  return jsonb_build_object('attempt_id',a.id,'status',a.status,'created',true);
end $$;

create or replace function public.dwellio_v2_claim_palpluss_attempt(p_attempt_id uuid,p_mode text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a dwellio_private.palpluss_attempts%rowtype; v_due numeric; v_property_ok boolean;
begin
  select * into a from dwellio_private.palpluss_attempts where id=p_attempt_id and mode=p_mode and status='reserved';
  if not found then return null; end if;
  perform pg_advisory_xact_lock(hashtextextended('dwellio-payments:'||a.tenant_id::text,0));
  -- Same ledger -> property -> invoice lock order as reservation. No send for a stale
  -- reservation, deactivated account, changed balance or disabled route.
  perform 1 from public.properties where id=a.property_id and organization_id=a.organization_id and status='active' and deleted_at is null for share;
  v_property_ok:=found;
  v_due:=dwellio_private.lock_palpluss_property_due(a.tenant_id,a.organization_id,a.property_id);
  if not v_property_ok or v_due is null or v_due<a.amount or a.created_at<now()-interval '2 minutes'
    or dwellio_private.managed_account_enabled(a.tenant_id,a.organization_id) is not true
    or not exists(select 1 from dwellio_private.tenant_sessions s join dwellio_private.tenant_credentials c
      on c.tenant_id=s.tenant_id and c.organization_id=s.organization_id
      where s.id=a.authorized_session_id and s.tenant_id=a.tenant_id and s.organization_id=a.organization_id
        and s.revoked_at is null and s.expires_at>now() and c.is_active and not c.must_change_password
        and c.credential_version=a.authorized_credential_version)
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


create or replace function public.dwellio_v2_settle_palpluss_event(p_event_id text,p_mode text,p_query jsonb)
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
    -- Recompute the complete scoped outstanding amount at settlement, not
    -- the original estimate. Oldest-first applies to current unpaid invoices.
    v_due:=dwellio_private.lock_palpluss_property_due(a.tenant_id,a.organization_id,a.property_id);
    if v_due<a.amount then v_reason:='PROPERTY_BALANCE_CHANGED'; end if;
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
      -- Trigger allocates oldest invoices within the same property. Both writes and audit roll back
      -- together if any constraint or allocation fails.
      insert into public.payments(tenant_id,amount,payment_method,status,reference,paid_at,received_at,notes,palpluss_attempt_id)
        values(a.tenant_id,a.amount,'mpesa','completed',v_receipt,now(),now(),'PalPluss verified rent payment',a.id)
        returning id into v_payment;
      insert into public.audit_logs(organization_id,entity_type,entity_id,action,metadata)
        values(a.organization_id,'payment',v_payment,'palpluss_payment_confirmed',
          jsonb_build_object('attempt_id',a.id,'allocation_policy','oldest_first','property_id',a.property_id,'event_id',e.event_id));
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

-- Only safe tenant-visible fields. Never return routing credentials, provider
-- internals, phone number or request keys. Confirmed receipts include all splits.
create function dwellio_private.palpluss_attempt_public(a dwellio_private.palpluss_attempts)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('attempt_id',a.id,'property_id',a.property_id,'mode',a.mode,'status',case when a.status='reserved' and a.created_at<now()-interval '2 minutes' then 'expired' else a.status end,
    'amount',a.amount,'created_at',a.created_at,'settled_at',a.settled_at,
    'receipt',case when a.status in ('confirmed','reversal_review','test_succeeded') then a.receipt else null end,
    'allocations',coalesce((select jsonb_agg(jsonb_build_object('invoice_id',i.id,'invoice_number',i.invoice_number,
      'amount',pa.amount) order by i.due_date nulls last,i.issued_at,i.created_at,i.id)
      from public.payments p join public.payment_allocations pa on pa.payment_id=p.id join public.invoices i on i.id=pa.invoice_id
      where p.palpluss_attempt_id=a.id and p.tenant_id=a.tenant_id),'[]'::jsonb))
$$;
create function public.dwellio_v2_palpluss_rent_summary(p_token_hash text,p_mode text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v record; result jsonb;
begin
  select * into v from dwellio_private.require_portal_session(p_token_hash);
  if p_mode not in ('test','live') or p_mode is null then raise exception 'Invalid payment mode' using errcode='PT400'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('property_id',p.id,'property_name',p.name,'outstanding_amount',x.due,
    'route_ready',p.status='active' and p.deleted_at is null and exists(select 1 from dwellio_private.palpluss_routes r
      where r.property_id=p.id and r.organization_id=v.organization_id and r.mode=p_mode and r.status='approved'),
    'latest_attempt',(select dwellio_private.palpluss_attempt_public(a) from dwellio_private.palpluss_attempts a
      where a.tenant_id=v.tenant_id and a.organization_id=v.organization_id and a.property_id=p.id and a.mode=p_mode
      order by (a.status in ('reserved','submitting','pending','needs_review')) desc,a.created_at desc,a.id desc limit 1))
    order by p.name,p.id),'[]'::jsonb) into result
  from public.properties p
  cross join lateral (select coalesce(sum(greatest(i.outstanding_amount,0)),0) as due,count(*) as n
    from dwellio_private.palpluss_property_invoices(v.tenant_id,v.organization_id,p.id) i) x
  where p.organization_id=v.organization_id and (x.n>0 or exists(select 1 from dwellio_private.palpluss_attempts a
    where a.tenant_id=v.tenant_id and a.organization_id=v.organization_id and a.property_id=p.id and a.mode=p_mode));
  return jsonb_build_object('mode',p_mode,'properties',result);
end $$;
create function public.dwellio_v2_palpluss_rent_status(p_token_hash text,p_attempt_id uuid,p_mode text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v record; a dwellio_private.palpluss_attempts%rowtype;
begin
  select * into v from dwellio_private.require_portal_session(p_token_hash);
  select * into a from dwellio_private.palpluss_attempts where id=p_attempt_id and tenant_id=v.tenant_id and organization_id=v.organization_id and mode=p_mode;
  if not found then raise exception 'Payment attempt not found' using errcode='PT404'; end if;
  return dwellio_private.palpluss_attempt_public(a);
end $$;
revoke all on function dwellio_private.palpluss_attempt_public(dwellio_private.palpluss_attempts),
 public.dwellio_v2_begin_palpluss_payment(text),
 public.dwellio_v2_reserve_palpluss_rent(text,uuid,uuid,integer,text,uuid,text),
 public.dwellio_v2_palpluss_rent_summary(text,text),public.dwellio_v2_palpluss_rent_status(text,uuid,text) from public,anon,authenticated;
grant execute on function public.dwellio_v2_begin_palpluss_payment(text),
 public.dwellio_v2_reserve_palpluss_rent(text,uuid,uuid,integer,text,uuid,text),
 public.dwellio_v2_palpluss_rent_summary(text,text),public.dwellio_v2_palpluss_rent_status(text,uuid,text) to service_role;
commit;
