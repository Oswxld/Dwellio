create table public.move_out_requests (id uuid default gen_random_uuid() not null, lease_id uuid not null, tenant_id uuid not null, proposed_move_out_date date not null, reason text, status text default 'pending'::text not null, submitted_at timestamp with time zone default now() not null, reviewed_by uuid, reviewed_at timestamp with time zone, decision_reason text, created_at timestamp with time zone default now() not null);
create table public.notifications (id uuid default gen_random_uuid() not null, user_id uuid not null, type text not null, reference_type text, reference_id uuid, title text not null, body text not null, read_at timestamp with time zone, created_at timestamp with time zone default now() not null);
alter table public.move_out_requests add primary key(id), add foreign key(tenant_id) references public.tenants(id),add foreign key(lease_id) references public.leases(id),add check(status in ('pending','accepted','declined'));
create unique index fixture_one_pending_move_out on public.move_out_requests(lease_id) where status='pending';
alter table public.notifications add primary key(id),add foreign key(user_id) references public.profiles(id);
CREATE OR REPLACE FUNCTION public.review_move_out_request(p_request_id uuid, p_decision text, p_decision_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid := auth.uid();
  v_lease_id uuid;
  v_lease record;
  v_request record;
  v_tenant_user_id uuid;
  v_reason text := nullif(btrim(p_decision_reason), '');
  v_notice_date date;
begin
  if v_actor is null then
    raise exception 'Authentication required';
  end if;

  if p_decision is null or p_decision not in ('accepted', 'declined') then
    raise exception 'Decision must be accepted or declined';
  end if;

  if length(coalesce(p_decision_reason, '')) > 1000 then
    raise exception 'Decision reason cannot exceed 1000 characters';
  end if;

  if p_decision = 'declined' and v_reason is null then
    raise exception 'A reason is required when declining a request';
  end if;

  select r.lease_id into v_lease_id
    from public.move_out_requests r where r.id = p_request_id;
  if not found then
    raise exception 'Move-out request not found';
  end if;

  select l.id, l.tenant_id, l.organization_id, l.status, l.notice_date,
         l.start_date, l.end_date
    into v_lease
    from public.leases l
   where l.id = v_lease_id and l.deleted_at is null
   for update;

  if not found then
    raise exception 'Associated lease not found';
  end if;

  if not exists (
    select 1 from public.organization_members om
    where om.organization_id = v_lease.organization_id
      and om.user_id = v_actor
      and om.status = 'active'
      and om.role in ('owner', 'admin', 'manager')
  ) then
    raise exception 'Only an authorized landlord or manager can review move-out requests';
  end if;

  select * into v_request
    from public.move_out_requests r
   where r.id = p_request_id and r.lease_id = v_lease.id
   for update;

  if not found or v_request.status <> 'pending' then
    raise exception 'Request is no longer pending';
  end if;

  if p_decision = 'accepted' then
    if v_lease.status <> 'active' then
      raise exception 'Only an active lease can enter notice_given';
    end if;
    if v_request.proposed_move_out_date < current_date
       or v_request.proposed_move_out_date > v_lease.end_date then
      raise exception 'Proposed move-out date is no longer valid; decline this request and ask the tenant to resubmit';
    end if;

    -- The request submission date records when the tenant asked for notice.
    -- Use the Kenya-local date instead of relying on server/session timezone.
    v_notice_date := (v_request.submitted_at at time zone 'Africa/Nairobi')::date;

    update public.leases
       set notice_date = v_notice_date,
           move_out_date = v_request.proposed_move_out_date,
           status = 'notice_given',
           updated_at = now()
     where id = v_lease.id;

    insert into public.lease_events (
      lease_id, event_type, effective_date, actor_id,
      previous_status, new_status, previous_notice_date,
      reason, metadata
    ) values (
      v_lease.id, 'notice_given', v_notice_date, v_actor,
      v_lease.status, 'notice_given', v_lease.notice_date,
      'Tenant move-out request accepted',
      pg_catalog.jsonb_build_object(
        'source', 'tenant_move_out_request',
        'move_out_request_id', v_request.id,
        'proposed_move_out_date', v_request.proposed_move_out_date,
        'reviewed_at', now()
      )
    );
  end if;

  update public.move_out_requests
     set status = p_decision,
         reviewed_by = v_actor,
         reviewed_at = now(),
         decision_reason = v_reason
   where id = v_request.id;

  select t.user_id into v_tenant_user_id
    from public.tenants t where t.id = v_lease.tenant_id;

  if v_tenant_user_id is not null then
    insert into public.notifications (
      user_id, type, reference_type, reference_id, title, body
    ) values (
      v_tenant_user_id,
      'move_out_request_reviewed',
      'move_out_request',
      v_request.id,
      case when p_decision = 'accepted'
        then 'Move-out request accepted'
        else 'Move-out request declined' end,
      case when p_decision = 'accepted'
        then 'Your proposed move-out date of ' ||
          v_request.proposed_move_out_date::text || ' was accepted.'
        else 'Your move-out request was declined. Reason: ' ||
          left(v_reason, 300) end
    );
  end if;

  return pg_catalog.jsonb_build_object(
    'request_id', v_request.id,
    'status', p_decision,
    'lease_id', v_lease.id,
    'lease_status', case when p_decision = 'accepted'
      then 'notice_given' else v_lease.status::text end
  );
end;
$function$
;

