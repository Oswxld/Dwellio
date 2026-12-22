-- Phase 04: atomic managed tenant onboarding and tenant-scoped lease response.
-- Apply only after phase02.sql and phase03.sql. No profile or Auth writes.
begin;

-- Both historical pending statuses must reserve the unit. Reject pre-existing
-- duplicate pending leases instead of silently deleting or rewriting history.
create unique index dwellio_v2_one_pending_lease_per_unit
  on public.leases(unit_id)
  where deleted_at is null and status in ('pending_acceptance','pending_confirmation');

create or replace function public.sync_unit_status_from_leases(p_unit_id uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
  if exists (select 1 from public.leases l where l.unit_id=p_unit_id
    and l.status in ('active','notice_given') and l.deleted_at is null) then
    update public.units set status='occupied' where id=p_unit_id and deleted_at is null and status<>'deleted';
  elsif exists (select 1 from public.leases l where l.unit_id=p_unit_id
    and l.status in ('pending_acceptance','pending_confirmation','not_moved_in_yet') and l.deleted_at is null) then
    update public.units set status='reserved' where id=p_unit_id and deleted_at is null and status<>'deleted';
  else
    update public.units set status='vacant' where id=p_unit_id and deleted_at is null and status in ('reserved','occupied');
  end if;
end $$;

revoke execute on function public.sync_unit_status_from_leases(uuid) from public,anon,authenticated;
grant execute on function public.sync_unit_status_from_leases(uuid) to service_role;

-- Preflight authorizes the caller before expensive Edge password hashing.
-- The mutation repeats this check and locks the organization/membership.
create function public.dwellio_v2_admin_onboarding_access(p_actor_id uuid,p_organization_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_slug text;
begin
  select o.slug into v_slug from public.organizations o
  join public.organization_members m on m.organization_id=o.id
  where o.id=p_organization_id and o.deleted_at is null and o.status='active'
    and m.user_id=p_actor_id and m.status='active' and m.role in ('owner','admin','manager')
  for share of o,m;
  if not found then raise exception 'Not authorized' using errcode='PT403'; end if;
  return jsonb_build_object('organization_code',v_slug);
end $$;

create function public.dwellio_v2_admin_onboard_tenant(
  p_actor_id uuid,p_organization_id uuid,p_tenant jsonb,p_emergency_contact jsonb,p_lease jsonb,
  p_username text,p_password_hash text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_access jsonb; v_tenant_id uuid; v_lease_id uuid; v_unit_id uuid; v_unit_status public.unit_status;
  v_start date; v_end date; v_birth date; v_rent numeric; v_deposit numeric; v_due smallint; v_grace smallint;
  v_identification public.tenant_identification_type; v_freq text; v_email text; v_username text; v_account jsonb;
begin
  v_access:=public.dwellio_v2_admin_onboarding_access(p_actor_id,p_organization_id);
  if jsonb_typeof(p_tenant) is distinct from 'object' or jsonb_typeof(p_emergency_contact) is distinct from 'object'
    or jsonb_typeof(p_lease) is distinct from 'object' then
    raise exception 'Invalid onboarding details' using errcode='PT400';
  end if;
  v_username:=lower(trim(p_username));
  v_email:=nullif(lower(trim(p_tenant->>'email')),'');
  if v_username is null or v_username !~ '^[a-z0-9][a-z0-9._-]{2,63}$'
    or not dwellio_private.valid_password_hash(p_password_hash)
    or (v_email is not null and (length(v_email)>320 or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'))
    or coalesce(length(trim(p_tenant->>'full_name')),0) not between 2 and 150
    or coalesce(length(trim(p_tenant->>'phone')),0) not between 7 and 30
    or coalesce(length(trim(p_tenant->>'identification_number')),0) not between 2 and 80
    or coalesce(length(trim(p_emergency_contact->>'full_name')),0) not between 2 and 150
    or coalesce(length(trim(p_emergency_contact->>'relationship')),0) not between 2 and 80
    or coalesce(length(trim(p_emergency_contact->>'phone')),0) not between 7 and 30
    or coalesce(length(p_lease->>'notes'),0)>2000 then
    raise exception 'Invalid onboarding details' using errcode='PT400';
  end if;
  begin
    v_unit_id:=(p_lease->>'unit_id')::uuid;
    v_start:=(p_lease->>'start_date')::date;
    v_end:=(p_lease->>'end_date')::date;
    v_birth:=nullif(p_tenant->>'date_of_birth','')::date;
    v_identification:=(p_tenant->>'identification_type')::public.tenant_identification_type;
    v_rent:=(p_lease->>'rent_amount')::numeric;
    v_deposit:=coalesce(nullif(p_lease->>'deposit_amount','')::numeric,0);
    v_due:=(p_lease->>'due_day')::smallint;
    v_grace:=coalesce(nullif(p_lease->>'grace_period_days','')::smallint,0);
    v_freq:=coalesce(nullif(p_lease->>'billing_frequency',''),'monthly');
  exception when data_exception then
    raise exception 'Invalid onboarding details' using errcode='PT400';
  end;
  if v_unit_id is null or v_start is null or v_end is null or v_end<=v_start or v_end<=current_date
    or v_identification is null or v_birth>current_date or v_birth='infinity'::date or v_birth='-infinity'::date
    or not isfinite(v_start) or not isfinite(v_end)
    or v_rent is null or v_rent<=0 or v_rent>9999999999.99 or v_rent<>round(v_rent,2)
    or v_deposit<0 or v_deposit>9999999999.99 or v_deposit<>round(v_deposit,2)
    or v_due is null or v_due not between 1 and 31 or v_grace not between 0 and 90
    or v_freq not in ('monthly','quarterly','yearly') then
    raise exception 'Invalid lease details' using errcode='PT400';
  end if;

  -- Serialize onboarding for the same unit and validate the complete hierarchy.
  select u.status into v_unit_status from public.units u
    join public.floors f on f.id=u.floor_id join public.buildings b on b.id=f.building_id
    join public.properties p on p.id=b.property_id
    where u.id=v_unit_id and p.organization_id=p_organization_id
      and (u.property_id is null or u.property_id=p.id)
      and u.deleted_at is null and f.deleted_at is null and b.deleted_at is null
      and p.deleted_at is null and p.status='active'
    for update of u;
  if not found then raise exception 'Unit not found' using errcode='PT404'; end if;
  if v_unit_status<>'vacant' or exists (
    select 1 from public.leases l where l.unit_id=v_unit_id and l.deleted_at is null
      and l.status in ('active','notice_given','not_moved_in_yet','pending_acceptance','pending_confirmation')
  ) then raise exception 'Unit is not vacant' using errcode='PT409'; end if;

  insert into public.tenants(organization_id,user_id,full_name,email,phone,identification_type,identification_number,date_of_birth,managed_auth_enabled)
    values(p_organization_id,null,trim(p_tenant->>'full_name'),v_email,trim(p_tenant->>'phone'),
      v_identification,trim(p_tenant->>'identification_number'),v_birth,true) returning id into v_tenant_id;
  insert into public.tenant_emergency_contacts(organization_id,tenant_id,full_name,relationship,phone)
    values(p_organization_id,v_tenant_id,trim(p_emergency_contact->>'full_name'),
      trim(p_emergency_contact->>'relationship'),trim(p_emergency_contact->>'phone'));
  insert into public.leases(organization_id,tenant_id,unit_id,start_date,end_date,rent_amount,deposit_amount,due_day,grace_period_days,billing_frequency,status,created_by,notes)
    values(p_organization_id,v_tenant_id,v_unit_id,v_start,v_end,v_rent,v_deposit,v_due,v_grace,v_freq,
      'pending_confirmation',p_actor_id,nullif(trim(p_lease->>'notes'),'')) returning id into v_lease_id;
  -- Reuses the Phase 03 credential/audit path; there is no Auth lookup by email.
  v_account:=public.dwellio_v2_admin_credentials(p_actor_id,v_tenant_id,'provision',v_username,p_password_hash);
  insert into public.lease_events(lease_id,event_type,effective_date,actor_id,new_status)
    values(v_lease_id,'created',current_date,p_actor_id,'pending_confirmation');
  if not exists(select 1 from public.units where id=v_unit_id and status='reserved') then
    raise exception 'Unit reservation did not complete';
  end if;
  return jsonb_build_object('tenant_id',v_tenant_id,'lease_id',v_lease_id,'organization_id',p_organization_id,
    'organization_code',v_access->>'organization_code','username',v_account->>'username',
    'lease_status','pending_confirmation','unit_status','reserved');
end $$;

-- Managed tenants respond with their own credential session, not landlord
-- privileges. Expired/foreign/previously responded leases cannot be changed.
create function public.dwellio_v2_tenant_respond_lease(p_token_hash text,p_lease_id uuid,p_decision text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v record; l public.leases%rowtype; v_unit uuid; v_new public.lease_status; v_unit_status public.unit_status;
begin
  select * into v from dwellio_private.require_portal_session(p_token_hash);
  if p_decision is null or p_decision not in ('accept','decline') then
    raise exception 'Invalid decision' using errcode='PT400';
  end if;
  -- Lock order matches landlord onboarding: unit first, then lease.
  select u.id,u.status into v_unit,v_unit_status from public.leases a
    join public.units u on u.id=a.unit_id join public.floors f on f.id=u.floor_id
    join public.buildings b on b.id=f.building_id join public.properties p on p.id=b.property_id
    where a.id=p_lease_id and a.tenant_id=v.tenant_id and a.organization_id=v.organization_id
      and p.organization_id=v.organization_id and (u.property_id is null or u.property_id=p.id)
      and a.deleted_at is null and u.deleted_at is null and f.deleted_at is null and b.deleted_at is null
      and p.deleted_at is null
    for update of u;
  if not found then raise exception 'Lease not found' using errcode='PT404'; end if;
  select * into l from public.leases where id=p_lease_id and tenant_id=v.tenant_id
    and organization_id=v.organization_id and unit_id=v_unit and deleted_at is null for update;
  if not found then raise exception 'Lease not found' using errcode='PT404'; end if;
  if l.status not in ('pending_acceptance','pending_confirmation') then
    raise exception 'Lease is not awaiting acceptance' using errcode='PT409';
  end if;
  if p_decision='accept' then
    if l.end_date<=current_date or v_unit_status not in ('reserved','vacant') or exists (
      select 1 from public.leases a where a.unit_id=l.unit_id and a.id<>l.id and a.deleted_at is null
        and a.status in ('active','notice_given','not_moved_in_yet','pending_confirmation','pending_acceptance')
    ) then raise exception 'Lease or unit unavailable' using errcode='PT409'; end if;
    v_new:=case when l.start_date<=current_date then 'active'::public.lease_status else 'not_moved_in_yet'::public.lease_status end;
    update public.leases set status=v_new,accepted_at=now(),accepted_by=null,
      accepted_by_tenant_id=v.tenant_id,declined_at=null,updated_at=now() where id=l.id;
  else
    v_new:='declined';
    update public.leases set status=v_new,declined_at=now(),updated_at=now() where id=l.id;
  end if;
  insert into public.lease_events(lease_id,event_type,effective_date,actor_tenant_id,previous_status,new_status)
    values(l.id,case when p_decision='accept' then 'accepted' else 'declined' end,current_date,v.tenant_id,l.status,v_new);
  return jsonb_build_object('lease_id',l.id,'status',v_new);
end $$;

-- Disable the old email-linked onboarding RPC in the v2 release. No legacy
-- tenant data, profile, Auth user, or financial records are deleted.
revoke execute on function public.create_tenant_with_lease(uuid,jsonb,jsonb,jsonb) from public,anon,authenticated;
revoke all on function public.dwellio_v2_admin_onboarding_access(uuid,uuid),
  public.dwellio_v2_admin_onboard_tenant(uuid,uuid,jsonb,jsonb,jsonb,text,text),
  public.dwellio_v2_tenant_respond_lease(text,uuid,text) from public,anon,authenticated;
grant execute on function public.dwellio_v2_admin_onboarding_access(uuid,uuid),
  public.dwellio_v2_admin_onboard_tenant(uuid,uuid,jsonb,jsonb,jsonb,text,text),
  public.dwellio_v2_tenant_respond_lease(text,uuid,text) to service_role;
commit;
