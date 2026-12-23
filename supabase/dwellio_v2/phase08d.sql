-- Phase 08D: service-only automated recovery; shared claim and result journal.
begin;
alter table dwellio_private.palpluss_recovery_checks
 alter column actor_id drop not null,
 add column source text not null default 'operator',
 add column provider_query jsonb,
 add constraint recovery_actor_source check((source='operator' and actor_id is not null) or (source='scheduler' and actor_id is null)),
 drop constraint palpluss_recovery_checks_outcome_check,
 add constraint palpluss_recovery_checks_outcome_check check(outcome in ('checking','missing_provider_id','conflicting_events','provider_unavailable','identity_mismatch','missing_callback_pending','missing_callback_terminal','terminal_unconfirmed','no_work','awaiting_provider','confirmed','failed','cancelled','expired','needs_review','already_settled'));
-- Recovery lookup indexes for unprocessed references and eligible attempts.
create index palpluss_webhook_live_reference_idx on dwellio_private.palpluss_webhook_inbox
 ((payload#>>'{transaction,external_reference}')) where mode='live';
create index palpluss_recovery_live_attempt_idx on dwellio_private.palpluss_attempts(created_at,id)
 where mode='live' and (status in ('submitting','pending','needs_review') or
 review_reason in ('VERIFIED_UNSUCCESSFUL_NO_CALLBACK','LATE_TERMINAL_AFTER_AUTO_RELEASE'));

create function dwellio_private.recovery_claim(p_actor_id uuid,p_attempt_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a dwellio_private.palpluss_attempts%rowtype; e dwellio_private.palpluss_webhook_inbox%rowtype;
 c dwellio_private.palpluss_recovery_checks%rowtype; n bigint; result text:='checking'; tx uuid;
begin

 perform pg_advisory_xact_lock(hashtextextended('palpluss-recovery:'||p_attempt_id::text,0));
 select * into a from dwellio_private.palpluss_attempts where id=p_attempt_id and mode='live' and (status in ('submitting','pending','needs_review') or
 (status in ('failed','cancelled') and review_reason in ('VERIFIED_UNSUCCESSFUL_NO_CALLBACK','LATE_TERMINAL_AFTER_AUTO_RELEASE'))) for update;
 if not found then raise exception 'Recovery attempt unavailable' using errcode='PT404'; end if;
 if a.created_at>clock_timestamp()-interval '15 seconds' or exists(select 1 from dwellio_private.palpluss_recovery_checks
 where attempt_id=a.id and started_at>clock_timestamp()-case when outcome='checking' or p_actor_id is null then interval '2 minutes' else interval '30 seconds' end)
 then raise exception 'Wait before checking again' using errcode='PT409'; end if;
 if not dwellio_private.admit_attempt('palpluss-recovery:global',20,interval '1 minute') then raise exception 'Recovery request limit reached' using errcode='PT409'; end if;
 -- A lost dispatch response can be matched only by durable signed evidence
 -- and the exact unique reference. Conflicting provider IDs cannot be guessed.
 select count(distinct transaction_id) into n from dwellio_private.palpluss_webhook_inbox
 where mode='live' and processed_at is null and (transaction_id=a.provider_transaction_id or payload#>>'{transaction,external_reference}'=a.account_reference);
 if n>1 or exists(select 1 from dwellio_private.palpluss_webhook_inbox where mode='live' and processed_at is null and
 payload#>>'{transaction,external_reference}'=a.account_reference and a.provider_transaction_id is not null and transaction_id<>a.provider_transaction_id) then result:='conflicting_events';
 else
  select * into e from dwellio_private.palpluss_webhook_inbox where mode='live' and processed_at is null and
  (transaction_id=a.provider_transaction_id or (a.provider_transaction_id is null and payload#>>'{transaction,external_reference}'=a.account_reference))
  order by received_at,event_id limit 1;
  tx:=coalesce(a.provider_transaction_id,e.transaction_id);
  if tx is null then result:='missing_provider_id'; end if;
 end if;
 -- Close stale abandoned checks; a late worker cannot use a superseded claim.
 update dwellio_private.palpluss_recovery_checks set outcome='provider_unavailable',completed_at=clock_timestamp()
 where attempt_id=a.id and outcome='checking';
 insert into dwellio_private.palpluss_recovery_checks(attempt_id,actor_id,source,event_id,transaction_id,outcome,completed_at)
 values(a.id,p_actor_id,case when p_actor_id is null then 'scheduler' else 'operator' end,e.event_id,tx,result,case when result='checking' then null else clock_timestamp() end) returning * into c;
 return jsonb_build_object('check_id',c.id,'attempt_id',a.id,'transaction_id',tx,'outcome',result);
end $$;

create function dwellio_private.recovery_finish(p_actor_id uuid,p_check_id uuid,p_query jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c dwellio_private.palpluss_recovery_checks%rowtype; a dwellio_private.palpluss_attempts%rowtype;
 result text; st text; work jsonb; settled jsonb; prior uuid;
begin

 select * into c from dwellio_private.palpluss_recovery_checks where id=p_check_id and actor_id is not distinct from p_actor_id;
 if not found then raise exception 'Recovery check unavailable' using errcode='PT404'; end if;
 perform pg_advisory_xact_lock(hashtextextended('palpluss-recovery:'||c.attempt_id::text,0));
 select * into c from dwellio_private.palpluss_recovery_checks where id=p_check_id and actor_id is not distinct from p_actor_id for update;
 if not found then raise exception 'Recovery check unavailable' using errcode='PT404'; end if;
 if c.outcome<>'checking' then return jsonb_build_object('outcome',c.outcome,'provider_status',c.provider_status); end if;
 if c.started_at<clock_timestamp()-interval '2 minutes' then result:='provider_unavailable';
 elsif p_query is null then result:='provider_unavailable';
 else
  select * into strict a from dwellio_private.palpluss_attempts where id=c.attempt_id and mode='live';
  if p_query->>'status' in ('PENDING','PROCESSING','SUCCESS','FAILED','CANCELLED','EXPIRED','REVERSED') then st:=p_query->>'status'; end if;
  if not dwellio_private.palpluss_query_matches(a,p_query) or p_query->>'id' is distinct from c.transaction_id::text or st is null
  then result:='identity_mismatch';
  elsif c.event_id is null then
   result:=case when st in ('PENDING','PROCESSING') then 'missing_callback_pending' else 'missing_callback_terminal' end;
   -- Only authenticated matching GET observations can release a known unsuccessful
   -- payment; the provider documents FAILED/CANCELLED as terminal. No new prompt.
   if st in ('FAILED','CANCELLED') and p_query->>'receipt' is null
      and p_query->>'resultCode' ~ '^[1-9][0-9]*$' and a.provider_transaction_id=c.transaction_id
      then
    perform pg_advisory_xact_lock(hashtextextended('dwellio-payments:'||a.tenant_id::text,0));
    select * into strict a from dwellio_private.palpluss_attempts where id=c.attempt_id for update;
    if a.status='pending' and a.review_reason is null and a.receipt is null
       and coalesce(a.provider_response->>'status','') not in ('SUCCESS','REVERSED')
       and a.provider_response->>'receipt' is null
       and a.settlement_event_id is null and a.settlement_exception_id is null and a.provider_transaction_id=c.transaction_id
       and not dwellio_private.exception_has_callback(a,c.transaction_id)
       and not exists(select 1 from dwellio_private.rent_exception_checks where attempt_id=a.id and status='verified')
       and not exists(select 1 from dwellio_private.palpluss_recovery_checks where attempt_id=a.id and provider_status in ('SUCCESS','REVERSED'))
       and not exists(select 1 from public.payments where palpluss_attempt_id=a.id) then
      -- Immediately previous observation must agree; stale or interrupted evidence
      -- cannot be paired with a later response. Both observations are retained.
      select id into prior from dwellio_private.palpluss_recovery_checks where attempt_id=a.id and id<>c.id
        order by started_at desc,id desc limit 1;
      if a.created_at<=c.started_at-interval '5 minutes' and exists(select 1 from dwellio_private.palpluss_recovery_checks q where q.id=prior
        and q.outcome='terminal_unconfirmed' and q.transaction_id=c.transaction_id
        and q.provider_status=st and q.provider_query->>'resultCode'=p_query->>'resultCode'
        and q.started_at>=a.created_at+interval '5 minutes' and q.completed_at between c.started_at-interval '15 minutes' and c.started_at-interval '1 minute') then
       update dwellio_private.palpluss_attempts set status=lower(st),settlement_query=p_query,
         review_reason='VERIFIED_UNSUCCESSFUL_NO_CALLBACK',updated_at=now() where id=a.id;
       insert into public.audit_logs(organization_id,entity_type,entity_id,action,metadata)
        values(a.organization_id,'palpluss_attempt',a.id,'palpluss_terminal_recovery',
          jsonb_build_object('first_check',prior,'second_check',c.id,'provider_status',st));
       result:=lower(st);
      else result:='terminal_unconfirmed'; end if;
    end if;
   end if;
  else
   work:=public.dwellio_v2_palpluss_event_work(c.event_id,'live');
   if work is null then result:='no_work';
   elsif work->>'attempt_id' is distinct from c.attempt_id::text or work->>'transaction_id' is distinct from c.transaction_id::text then result:='identity_mismatch';
   else
    settled:=public.dwellio_v2_settle_palpluss_event(c.event_id,'live',p_query);
    result:=settled->>'outcome';
    if result not in ('no_work','awaiting_provider','confirmed','failed','cancelled','expired','needs_review','already_settled') or result is null then raise exception 'Unexpected settlement result'; end if;
   end if;
  end if;
 end if;
 update dwellio_private.palpluss_recovery_checks set outcome=result,provider_status=st,provider_query=case when result not in ('identity_mismatch','provider_unavailable') then p_query else null end,completed_at=clock_timestamp() where id=c.id;
 return jsonb_build_object('outcome',result,'provider_status',st);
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
  -- An auto-released attempt may have a newer checkout. Keep the historical
  -- terminal state, preserve the original two observations, and flag conflicting
  -- late signed evidence for human review rather than reopening or posting it.
  if a.status in ('failed','cancelled') and a.review_reason in ('VERIFIED_UNSUCCESSFUL_NO_CALLBACK','LATE_TERMINAL_AFTER_AUTO_RELEASE')
     and (v_reason is not null or a.status<>lower(v_terminal)) then
    update dwellio_private.palpluss_attempts set review_reason='LATE_TERMINAL_AFTER_AUTO_RELEASE',updated_at=now() where id=a.id;
    insert into public.audit_logs(organization_id,entity_type,entity_id,action,metadata)
      values(a.organization_id,'palpluss_attempt',a.id,'palpluss_late_terminal_review',
       jsonb_build_object('event_id',e.event_id,'reason',coalesce(v_reason,'LATE_TERMINAL_EVENT'),'provider_status',p_query->>'status'));
    update dwellio_private.palpluss_webhook_inbox set processed_at=now() where event_id=e.event_id;
    return jsonb_build_object('outcome','needs_review','attempt_id',a.id);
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


create or replace function public.dwellio_v2_recovery_queue(p_actor_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 perform dwellio_private.require_payment_operator(p_actor_id);
 select coalesce(jsonb_agg(to_jsonb(r) order by r.created_at,r.attempt_id),'[]'::jsonb) into result from (
 select a.id attempt_id,o.name organization_name,p.name property_name,a.account_reference,a.amount,a.status,a.review_reason,a.created_at,
 a.provider_transaction_id is not null as has_provider_id,
 c.outcome last_outcome,c.provider_status,c.started_at last_checked_at,c.source last_source
 from dwellio_private.palpluss_attempts a join public.organizations o on o.id=a.organization_id
 join public.properties p on p.id=a.property_id and p.organization_id=a.organization_id
 left join lateral(select outcome,provider_status,started_at,source from dwellio_private.palpluss_recovery_checks where attempt_id=a.id order by started_at desc limit 1)c on true
 where a.mode='live' and (a.status in ('submitting','pending','needs_review') or a.review_reason='LATE_TERMINAL_AFTER_AUTO_RELEASE')
 order by a.created_at,a.id limit 100) r;
 return result;
end $$;


-- Operator wrappers retain authorization; scheduler has no fabricated auth user.
create or replace function public.dwellio_v2_recovery_claim(p_actor_id uuid,p_attempt_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform dwellio_private.require_payment_operator(p_actor_id);
 return dwellio_private.recovery_claim(p_actor_id,p_attempt_id);
end $$;
create or replace function public.dwellio_v2_recovery_finish(p_actor_id uuid,p_check_id uuid,p_query jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform dwellio_private.require_payment_operator(p_actor_id);
 return dwellio_private.recovery_finish(p_actor_id,p_check_id,p_query);
end $$;

-- One bounded claim per call. Oldest last-checked first, with signed callbacks
-- prioritized. Unmatched IDs and terminal-success-without-callback stop polling
-- until a signed event appears or an operator investigates. No test attempts.
create function public.dwellio_v2_recovery_auto_claim()
returns jsonb language plpgsql security definer set search_path='' as $$
declare a_id uuid;
begin
 perform pg_advisory_xact_lock(hashtextextended('palpluss-recovery:scheduler',0));
 select a.id into a_id from dwellio_private.palpluss_attempts a
 left join lateral(select outcome,provider_status,started_at from dwellio_private.palpluss_recovery_checks
   where attempt_id=a.id order by started_at desc,id desc limit 1)c on true
 cross join lateral(select exists(select 1 from dwellio_private.palpluss_webhook_inbox e where e.mode='live' and e.processed_at is null
   and (e.transaction_id=a.provider_transaction_id or e.payload#>>'{transaction,external_reference}'=a.account_reference)) as has_event)e
 where a.mode='live' and (a.status in ('submitting','pending','needs_review') or
   (a.status in ('failed','cancelled') and a.review_reason in ('VERIFIED_UNSUCCESSFUL_NO_CALLBACK','LATE_TERMINAL_AFTER_AUTO_RELEASE') and e.has_event))
   and a.created_at<=clock_timestamp()-interval '1 minute'
   and (c.started_at is null or c.started_at<=clock_timestamp()-case when a.created_at<clock_timestamp()-interval '1 hour' then interval '15 minutes' else interval '2 minutes' end)
   and (e.has_event or (a.created_at>=clock_timestamp()-interval '24 hours'
    and coalesce(c.outcome,'') not in ('missing_provider_id','conflicting_events','identity_mismatch','missing_callback_terminal','needs_review')
    and not exists(select 1 from dwellio_private.rent_exception_checks x where x.attempt_id=a.id and x.status='verified' and x.checked_at>=now()-interval '24 hours')))
 order by e.has_event desc,coalesce(c.started_at,a.created_at),a.id limit 1;
 if a_id is null then return null; end if;
 begin return dwellio_private.recovery_claim(null,a_id);
 exception when sqlstate 'PT404' or sqlstate 'PT409' then return null; end;
end $$;
create function public.dwellio_v2_recovery_auto_finish(p_check_id uuid,p_query jsonb)
returns jsonb language sql security definer set search_path='' as $$
 select dwellio_private.recovery_finish(null,p_check_id,p_query)
$$;
revoke all on function dwellio_private.recovery_claim(uuid,uuid),dwellio_private.recovery_finish(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
revoke all on function public.dwellio_v2_recovery_auto_claim(),public.dwellio_v2_recovery_auto_finish(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.dwellio_v2_recovery_auto_claim(),public.dwellio_v2_recovery_auto_finish(uuid,jsonb) to service_role;
commit;
