-- Phase 08C: exceptional successful STK recovery with provider + landlord evidence.
begin;
create table dwellio_private.rent_exception_checks(
 id uuid primary key default gen_random_uuid(),
 attempt_id uuid not null references dwellio_private.palpluss_attempts(id) on delete restrict,
 operator_id uuid not null references auth.users(id) on delete restrict,
 transaction_id uuid not null,
 started_at timestamptz not null default clock_timestamp(),
 checked_at timestamptz,
 status text not null default 'checking' check(status in ('checking','verified','rejected')),
 provider_query jsonb,
 check((status='checking')=(checked_at is null)),
 check(status<>'verified' or provider_query is not null)
);
create index rent_exception_checks_attempt_idx on dwellio_private.rent_exception_checks(attempt_id,started_at desc);
create table dwellio_private.rent_exception_confirmations(
 id uuid primary key default gen_random_uuid(),
 check_id uuid not null unique references dwellio_private.rent_exception_checks(id) on delete restrict,
 attempt_id uuid not null unique references dwellio_private.palpluss_attempts(id) on delete restrict,
 organization_id uuid not null references public.organizations(id) on delete restrict,
 owner_id uuid not null references auth.users(id) on delete restrict,
 receipt text not null unique check(receipt ~ '^[A-Z0-9]{6,32}$' and receipt not like 'TEST%'),
 verification_reference text not null check(length(trim(verification_reference)) between 4 and 200),
 verified_at timestamptz not null default clock_timestamp(),
 provider_query jsonb not null
);
alter table dwellio_private.rent_exception_checks enable row level security;
alter table dwellio_private.rent_exception_confirmations enable row level security;
revoke all on dwellio_private.rent_exception_checks,dwellio_private.rent_exception_confirmations from public,anon,authenticated,service_role;
-- Never insert synthetic callbacks. Existing original signed evidence remains
-- mandatory for ordinary settlement; the alternate FK records independent
-- successful query + receiving-owner statement attestation explicitly.
alter table dwellio_private.palpluss_attempts
 add column settlement_exception_id uuid unique references dwellio_private.rent_exception_confirmations(id) on delete restrict,
 drop constraint palpluss_confirmed_evidence,
 add constraint palpluss_confirmed_evidence check(status not in ('confirmed','reversal_review','test_succeeded') or
 (receipt is not null and settled_at is not null and settlement_query is not null and
 ((settlement_event_id is not null and settlement_exception_id is null) or
  (mode='live' and settlement_event_id is null and settlement_exception_id is not null))));

create function dwellio_private.exception_has_callback(a dwellio_private.palpluss_attempts,tx uuid)
returns boolean language sql stable set search_path='' as $$
 select exists(select 1 from dwellio_private.palpluss_webhook_inbox e where e.mode='live'
 and (e.transaction_id=tx or e.transaction_id=a.provider_transaction_id or e.payload#>>'{transaction,external_reference}'=a.account_reference))
$$;

create function public.dwellio_v2_exception_begin(p_actor_id uuid,p_attempt_id uuid,p_candidate_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a dwellio_private.palpluss_attempts%rowtype; c dwellio_private.rent_exception_checks%rowtype; tx uuid;
begin
 perform dwellio_private.require_payment_operator(p_actor_id);
 select * into a from dwellio_private.palpluss_attempts where id=p_attempt_id and mode='live' and status in ('submitting','pending','needs_review') for update;
 if not found then raise exception 'Attempt unavailable' using errcode='PT404'; end if;
 -- Wait for ordinary signed delivery first. An unknown ID may be supplied from
 -- the provider console, but only a matching direct server GET can verify it.
 tx:=coalesce(a.provider_transaction_id,p_candidate_id);
 if tx is null or (a.provider_transaction_id is not null and p_candidate_id is not null and p_candidate_id<>a.provider_transaction_id)
 or a.created_at>clock_timestamp()-interval '5 minutes' or dwellio_private.exception_has_callback(a,tx)
 or exists(select 1 from dwellio_private.palpluss_attempts x where x.id<>a.id and x.provider_transaction_id=tx)
 then raise exception 'Exceptional recovery not eligible' using errcode='PT409'; end if;
 if exists(select 1 from dwellio_private.rent_exception_checks where attempt_id=a.id and started_at>clock_timestamp()-interval '30 seconds')
 or not dwellio_private.admit_attempt('palpluss-recovery:global',20,interval '1 minute')
 then raise exception 'Wait before checking again' using errcode='PT409'; end if;
 insert into dwellio_private.rent_exception_checks(attempt_id,operator_id,transaction_id)
 values(a.id,p_actor_id,tx) returning * into c;
 return jsonb_build_object('check_id',c.id,'transaction_id',tx);
end $$;

create function public.dwellio_v2_exception_verify(p_actor_id uuid,p_check_id uuid,p_query jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c dwellio_private.rent_exception_checks%rowtype; a dwellio_private.palpluss_attempts%rowtype; outcome text:='rejected';
begin
 perform dwellio_private.require_payment_operator(p_actor_id);
 select * into c from dwellio_private.rent_exception_checks where id=p_check_id and operator_id=p_actor_id for update;
 if not found then raise exception 'Check unavailable' using errcode='PT404'; end if;
 if c.status<>'checking' then return jsonb_build_object('status',c.status,'check_id',c.id); end if;
 select * into strict a from dwellio_private.palpluss_attempts where id=c.attempt_id;
 if c.started_at>=clock_timestamp()-interval '2 minutes' and a.mode='live' and a.status in ('submitting','pending','needs_review')
 and not dwellio_private.exception_has_callback(a,c.transaction_id)
 and dwellio_private.palpluss_query_matches(a,p_query) and p_query->>'id'=c.transaction_id::text
 and p_query->>'status'='SUCCESS' and p_query->>'resultCode'='0'
 and not exists(select 1 from dwellio_private.palpluss_attempts x where x.id<>a.id and x.provider_transaction_id=c.transaction_id)
 then outcome:='verified'; end if;
 update dwellio_private.rent_exception_checks set status=outcome,checked_at=clock_timestamp(),provider_query=case when outcome='verified' then p_query else null end where id=c.id;
 return jsonb_build_object('status',outcome,'check_id',c.id);
end $$;

-- Landlord sees only own organization's eligible evidence, no provider payload,
-- phone number or credential. Latest verified proposal per attempt.
create function public.dwellio_v2_exception_owner_queue(p_actor_id uuid,p_org uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 perform dwellio_private.require_payment_owner(p_actor_id,p_org);
 select coalesce(jsonb_agg(to_jsonb(r) order by r.checked_at desc),'[]'::jsonb) into result from (
 select a.id attempt_id,c.id check_id,c.checked_at,a.account_reference,a.amount,a.destination_type,a.shortcode,a.destination_account_number,p.name property_name,t.full_name tenant_name,a.created_at
 from dwellio_private.palpluss_attempts a join public.properties p on p.id=a.property_id and p.organization_id=p_org
 join public.tenants t on t.id=a.tenant_id and t.organization_id=p_org
 join lateral(select * from dwellio_private.rent_exception_checks where attempt_id=a.id and status='verified'
 order by checked_at desc,id desc limit 1)c on true
 where a.organization_id=p_org and a.mode='live' and a.status in ('submitting','pending','needs_review')
 and c.operator_id<>p_actor_id and c.checked_at>=now()-interval '24 hours'
 and not dwellio_private.exception_has_callback(a,c.transaction_id)
 order by c.checked_at desc limit 100) r;
 return result;
end $$;

create function public.dwellio_v2_exception_owner_work(p_actor_id uuid,p_org uuid,p_check_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c dwellio_private.rent_exception_checks%rowtype; a dwellio_private.palpluss_attempts%rowtype; e dwellio_private.rent_exception_confirmations%rowtype;
begin
 perform dwellio_private.require_payment_owner(p_actor_id,p_org);
 select c0.* into c from dwellio_private.rent_exception_checks c0 join dwellio_private.palpluss_attempts a0 on a0.id=c0.attempt_id
 where c0.id=p_check_id and a0.organization_id=p_org and a0.mode='live'
 and c0.status='verified' and c0.operator_id<>p_actor_id;
 if not found then raise exception 'Verified evidence unavailable' using errcode='PT404'; end if;
 select * into strict a from dwellio_private.palpluss_attempts where id=c.attempt_id;
 select * into e from dwellio_private.rent_exception_confirmations where check_id=c.id;
 if found then return jsonb_build_object('check_id',c.id,'already_recorded',true,'receipt',e.receipt,'payment_id',(select id from public.payments where palpluss_attempt_id=a.id)); end if;
 if a.status not in ('submitting','pending','needs_review') or c.checked_at<clock_timestamp()-interval '24 hours' then raise exception 'Verified evidence unavailable' using errcode='PT404'; end if;
 if dwellio_private.exception_has_callback(a,c.transaction_id) then raise exception 'Signed callback now available' using errcode='PT409'; end if;
 if not dwellio_private.admit_attempt('palpluss-recovery:global',20,interval '1 minute')
 or not dwellio_private.admit_attempt('exception-owner:'||p_actor_id::text,5,interval '1 minute') then raise exception 'Wait before checking again' using errcode='PT409'; end if;
 return jsonb_build_object('check_id',c.id,'transaction_id',c.transaction_id);
end $$;

-- Fresh server GET plus independent receiving landlord receipt attestation.
-- Reuse the original oldest-first payment trigger and tenant ledger lock.
create function public.dwellio_v2_exception_confirm(p_actor_id uuid,p_org uuid,p_check_id uuid,p_receipt text,p_verification text,p_query jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c dwellio_private.rent_exception_checks%rowtype; a dwellio_private.palpluss_attempts%rowtype;
 e dwellio_private.rent_exception_confirmations%rowtype; ref text:=upper(trim(p_receipt)); payment uuid; due numeric;
begin
 perform dwellio_private.require_payment_owner(p_actor_id,p_org);
 if ref is null or ref !~ '^[A-Z0-9]{6,32}$' or ref like 'TEST%' or coalesce(length(trim(p_verification)),0) not between 4 and 200
 then raise exception 'Invalid receipt evidence' using errcode='PT400'; end if;
 select c0.* into c from dwellio_private.rent_exception_checks c0 join dwellio_private.palpluss_attempts a0 on a0.id=c0.attempt_id
 where c0.id=p_check_id and a0.organization_id=p_org and c0.status='verified' and c0.operator_id<>p_actor_id;
 if not found then raise exception 'Verified evidence unavailable' using errcode='PT404'; end if;
 select * into strict a from dwellio_private.palpluss_attempts where id=c.attempt_id;
 perform pg_advisory_xact_lock(hashtextextended('dwellio-payments:'||a.tenant_id::text,0));
 select * into strict a from dwellio_private.palpluss_attempts where id=c.attempt_id for update;
 select * into e from dwellio_private.rent_exception_confirmations where attempt_id=a.id;
 if found then
  if e.check_id<>c.id or e.receipt<>ref then raise exception 'Existing confirmation conflicts' using errcode='PT409'; end if;
  select id into payment from public.payments where palpluss_attempt_id=a.id;
  return jsonb_build_object('payment_id',payment,'already_recorded',true);
 end if;
 if a.mode<>'live' or a.status not in ('submitting','pending','needs_review') or c.checked_at<clock_timestamp()-interval '24 hours'
 or dwellio_private.exception_has_callback(a,c.transaction_id)
 or not dwellio_private.palpluss_query_matches(a,c.provider_query) or not dwellio_private.palpluss_query_matches(a,p_query)
 or p_query->>'id' is distinct from c.transaction_id::text or p_query->>'status' is distinct from 'SUCCESS'
 or p_query->>'resultCode' is distinct from '0'
 or (c.provider_query->>'receipt' is not null and upper(trim(c.provider_query->>'receipt'))<>ref)
 or (p_query->>'receipt' is not null and upper(trim(p_query->>'receipt'))<>ref)
 or exists(select 1 from dwellio_private.palpluss_attempts x where x.id<>a.id and x.provider_transaction_id=c.transaction_id)
 then raise exception 'Exceptional payment evidence conflicts or expired' using errcode='PT409'; end if;
 due:=dwellio_private.lock_palpluss_property_due(a.tenant_id,a.organization_id,a.property_id);
 if due<a.amount then raise exception 'Property balance changed; reconciliation required' using errcode='PT409'; end if;
 perform pg_advisory_xact_lock(hashtextextended('palpluss-receipt:'||ref,0));
 if exists(select 1 from public.payments p where upper(trim(p.reference))=ref)
 or exists(select 1 from dwellio_private.usage_receipts where reference=ref)
 or exists(select 1 from dwellio_private.rent_payment_reversals where reversal_reference=ref)
 then raise exception 'Receipt already used' using errcode='PT409'; end if;
 insert into dwellio_private.rent_exception_confirmations(check_id,attempt_id,organization_id,owner_id,receipt,verification_reference,provider_query)
 values(c.id,a.id,p_org,p_actor_id,ref,trim(p_verification),p_query) returning * into e;
 update dwellio_private.palpluss_attempts set status='confirmed',provider_transaction_id=c.transaction_id,receipt=ref,
 settled_at=now(),settlement_exception_id=e.id,settlement_query=p_query,review_reason=null,updated_at=now() where id=a.id;
 insert into public.payments(tenant_id,amount,payment_method,status,reference,paid_at,received_at,notes,palpluss_attempt_id)
 values(a.tenant_id,a.amount,'mpesa','completed',ref,now(),now(),'PalPluss exceptional verified rent payment',a.id) returning id into payment;
 insert into public.audit_logs(organization_id,actor_id,entity_type,entity_id,action,metadata)
 values(p_org,p_actor_id,'payment',payment,'palpluss_exception_confirmed',jsonb_build_object('exception_id',e.id,'operator_id',c.operator_id,'allocation_policy','oldest_first'));
 return jsonb_build_object('payment_id',payment,'already_recorded',false);
exception when unique_violation then raise exception 'Duplicate payment evidence' using errcode='PT409';
end $$;
revoke all on function dwellio_private.exception_has_callback(dwellio_private.palpluss_attempts,uuid) from public,anon,authenticated,service_role;
do $$ declare f record; begin
 for f in select p.oid::regprocedure fn from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in
 ('dwellio_v2_exception_begin','dwellio_v2_exception_verify','dwellio_v2_exception_owner_queue','dwellio_v2_exception_owner_work','dwellio_v2_exception_confirm')
 loop execute format('revoke all on function %s from public,anon,authenticated',f.fn);execute format('grant execute on function %s to service_role',f.fn);end loop;
end $$;
commit;
