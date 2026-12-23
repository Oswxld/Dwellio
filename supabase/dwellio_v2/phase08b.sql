-- Phase 08B: bounded read-only recovery of durable signed rent callbacks.
begin;
create table dwellio_private.palpluss_recovery_checks(
 id uuid primary key default gen_random_uuid(),
 attempt_id uuid not null references dwellio_private.palpluss_attempts(id) on delete restrict,
 actor_id uuid not null references auth.users(id) on delete restrict,
 event_id text references dwellio_private.palpluss_webhook_inbox(event_id) on delete restrict,
 transaction_id uuid,
 started_at timestamptz not null default clock_timestamp(),
 completed_at timestamptz,
 outcome text not null default 'checking' check(outcome in ('checking','missing_provider_id','conflicting_events','provider_unavailable','identity_mismatch','missing_callback_pending','missing_callback_terminal','no_work','awaiting_provider','confirmed','failed','cancelled','expired','needs_review','already_settled')),
 provider_status text check(provider_status in ('PENDING','PROCESSING','SUCCESS','FAILED','CANCELLED','EXPIRED','REVERSED')),
 check((outcome='checking')=(completed_at is null))
);
create index palpluss_recovery_attempt_idx on dwellio_private.palpluss_recovery_checks(attempt_id,started_at desc);
alter table dwellio_private.palpluss_recovery_checks enable row level security;
revoke all on dwellio_private.palpluss_recovery_checks from public,anon,authenticated,service_role;

create function public.dwellio_v2_recovery_queue(p_actor_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 perform dwellio_private.require_payment_operator(p_actor_id);
 select coalesce(jsonb_agg(to_jsonb(r) order by r.created_at,r.attempt_id),'[]'::jsonb) into result from (
 select a.id attempt_id,o.name organization_name,p.name property_name,a.account_reference,a.amount,a.status,a.review_reason,a.created_at,
 a.provider_transaction_id is not null as has_provider_id,
 c.outcome last_outcome,c.provider_status,c.started_at last_checked_at
 from dwellio_private.palpluss_attempts a join public.organizations o on o.id=a.organization_id
 join public.properties p on p.id=a.property_id and p.organization_id=a.organization_id
 left join lateral(select outcome,provider_status,started_at from dwellio_private.palpluss_recovery_checks where attempt_id=a.id order by started_at desc limit 1)c on true
 where a.mode='live' and a.status in ('submitting','pending','needs_review')
 order by a.created_at,a.id limit 100) r;
 return result;
end $$;

create function public.dwellio_v2_recovery_claim(p_actor_id uuid,p_attempt_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a dwellio_private.palpluss_attempts%rowtype; e dwellio_private.palpluss_webhook_inbox%rowtype;
 c dwellio_private.palpluss_recovery_checks%rowtype; n bigint; result text:='checking'; tx uuid;
begin
 perform dwellio_private.require_payment_operator(p_actor_id);
 perform pg_advisory_xact_lock(hashtextextended('palpluss-recovery:'||p_attempt_id::text,0));
 select * into a from dwellio_private.palpluss_attempts where id=p_attempt_id and mode='live' and status in ('submitting','pending','needs_review') for update;
 if not found then raise exception 'Recovery attempt unavailable' using errcode='PT404'; end if;
 if a.created_at>clock_timestamp()-interval '15 seconds' or exists(select 1 from dwellio_private.palpluss_recovery_checks
 where attempt_id=a.id and started_at>clock_timestamp()-interval '30 seconds')
 then raise exception 'Wait before checking again' using errcode='PT409'; end if;
 if not dwellio_private.admit_attempt('palpluss-recovery:global',20,interval '1 minute') then raise exception 'Recovery request limit reached' using errcode='PT409'; end if;
 -- A lost dispatch response can be matched only by durable signed evidence
 -- and the exact unique reference. Conflicting provider IDs cannot be guessed.
 select count(distinct transaction_id) into n from dwellio_private.palpluss_webhook_inbox
 where mode='live' and processed_at is null and (transaction_id=a.provider_transaction_id or
 (a.provider_transaction_id is null and payload#>>'{transaction,external_reference}'=a.account_reference));
 if n>1 then result:='conflicting_events';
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
 insert into dwellio_private.palpluss_recovery_checks(attempt_id,actor_id,event_id,transaction_id,outcome,completed_at)
 values(a.id,p_actor_id,e.event_id,tx,result,case when result='checking' then null else clock_timestamp() end) returning * into c;
 return jsonb_build_object('check_id',c.id,'attempt_id',a.id,'transaction_id',tx,'outcome',result);
end $$;

-- Only trusted server query data enters here. Stored callback settlement and
-- recovery audit update share the one transaction. Without signed evidence the
-- authenticated GET is diagnostic only: never manufacture receipt or callback.
create function public.dwellio_v2_recovery_finish(p_actor_id uuid,p_check_id uuid,p_query jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c dwellio_private.palpluss_recovery_checks%rowtype; a dwellio_private.palpluss_attempts%rowtype;
 result text; st text; work jsonb; settled jsonb;
begin
 perform dwellio_private.require_payment_operator(p_actor_id);
 select * into c from dwellio_private.palpluss_recovery_checks where id=p_check_id and actor_id=p_actor_id;
 if not found then raise exception 'Recovery check unavailable' using errcode='PT404'; end if;
 perform pg_advisory_xact_lock(hashtextextended('palpluss-recovery:'||c.attempt_id::text,0));
 select * into c from dwellio_private.palpluss_recovery_checks where id=p_check_id and actor_id=p_actor_id for update;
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
 update dwellio_private.palpluss_recovery_checks set outcome=result,provider_status=st,completed_at=clock_timestamp() where id=c.id;
 return jsonb_build_object('outcome',result,'provider_status',st);
end $$;
revoke all on function public.dwellio_v2_recovery_queue(uuid),public.dwellio_v2_recovery_claim(uuid,uuid),public.dwellio_v2_recovery_finish(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.dwellio_v2_recovery_queue(uuid),public.dwellio_v2_recovery_claim(uuid,uuid),public.dwellio_v2_recovery_finish(uuid,uuid,jsonb) to service_role;
commit;
