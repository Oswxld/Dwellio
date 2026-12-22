create table public.tenant_emergency_contacts (id uuid default gen_random_uuid() not null, organization_id uuid not null, tenant_id uuid not null, full_name text not null, relationship text not null, phone text not null, created_at timestamp with time zone default now() not null, updated_at timestamp with time zone default now() not null);
alter table public.tenant_emergency_contacts add primary key(id), add foreign key(tenant_id) references public.tenants(id), add foreign key(organization_id) references public.organizations(id), add check(length(trim(full_name)) between 2 and 150),add check(length(trim(phone)) between 7 and 30), add check(length(trim(relationship)) between 2 and 80);
CREATE OR REPLACE FUNCTION public.create_tenant_with_lease(p_organization_id uuid, p_tenant jsonb, p_emergency_contact jsonb, p_lease jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$declare
  v_tenant_id uuid;
  v_lease_id uuid;
  v_user_id uuid;
  v_existing_tenant uuid;
  v_existing_active uuid;
  v_existing_pending uuid;

  v_email text;
  v_unit_id uuid;

  v_lease_status public.lease_status := 'pending_acceptance';
begin

  if not public.is_org_admin(p_organization_id) then
    raise exception
      'You are not authorized to add tenants to this organization';
  end if;

  v_email := lower(trim(p_tenant->>'email'));
  v_unit_id := (p_lease->>'unit_id')::uuid;

  if v_email is null or v_email = '' then
    raise exception 'Tenant email is required';
  end if;

  if v_unit_id is null then
    raise exception 'A unit is required';
  end if;

  if public.unit_org_id(v_unit_id) <> p_organization_id then
    raise exception
      'The selected unit does not belong to this organization';
  end if;

  -- New tenant cannot duplicate an existing tenant in this organization.
  select t.id
  into v_existing_tenant
  from public.tenants t
  where t.organization_id = p_organization_id
    and lower(t.email) = v_email
    and t.deleted_at is null
  limit 1;

  if v_existing_tenant is not null then
    raise exception
      'A tenant with this email already exists in this organization';
  end if;

  -- If the person already has a Dwellio account, link it immediately.
  select u.id
  into v_user_id
  from auth.users u
  where lower(u.email) = v_email
  limit 1;

  if v_user_id is not null
     and exists (
       select 1
       from public.tenants t
       where t.organization_id = p_organization_id
         and t.user_id = v_user_id
         and t.deleted_at is null
     ) then

    raise exception
      'This Dwellio account is already linked to a tenant in this organization';

  end if;

  -- A unit cannot receive a new initial lease if it is already occupied.
  if exists (
    select 1
    from public.units u
    where u.id = v_unit_id
      and u.status <> 'vacant'
      and u.status <> 'deleted'
  ) then

    raise exception 'The selected unit is not vacant';

  end if;

  select l.id
  into v_existing_active
  from public.leases l
  where l.unit_id = v_unit_id
    and l.status = 'active'
    and l.deleted_at is null
  limit 1;

  if v_existing_active is not null then
    raise exception 'This unit already has an active lease';
  end if;

  select l.id
  into v_existing_pending
  from public.leases l
  where l.unit_id = v_unit_id
    and l.status = 'pending_confirmation'
    and l.deleted_at is null
  limit 1;

  if v_existing_pending is not null then
    raise exception
      'This unit already has a lease waiting for tenant acceptance';
  end if;

  if (p_lease->>'end_date')::date
     <= (p_lease->>'start_date')::date then

    raise exception
      'Lease end date must be after the start date';

  end if;

  insert into public.tenants (
    organization_id,
    user_id,
    full_name,
    email,
    phone,
    identification_type,
    identification_number,
    date_of_birth
  )
  values (
    p_organization_id,
    v_user_id,
    trim(p_tenant->>'full_name'),
    v_email,
    trim(p_tenant->>'phone'),
    (p_tenant->>'identification_type')
      ::public.tenant_identification_type,
    trim(p_tenant->>'identification_number'),
    nullif(
      p_tenant->>'date_of_birth',
      ''
    )::date
  )
  returning id into v_tenant_id;

  insert into public.tenant_emergency_contacts (
    organization_id,
    tenant_id,
    full_name,
    relationship,
    phone
  )
  values (
    p_organization_id,
    v_tenant_id,
    trim(p_emergency_contact->>'full_name'),
    trim(p_emergency_contact->>'relationship'),
    trim(p_emergency_contact->>'phone')
  );

  insert into public.leases (
    organization_id,
    tenant_id,
    unit_id,
    start_date,
    end_date,
    rent_amount,
    deposit_amount,
    due_day,
    grace_period_days,
    billing_frequency,
    status,
    created_by,
    notes
  )
  values (
    p_organization_id,
    v_tenant_id,
    v_unit_id,
    (p_lease->>'start_date')::date,
    (p_lease->>'end_date')::date,
    (p_lease->>'rent_amount')::numeric,
    coalesce(
      nullif(p_lease->>'deposit_amount','')::numeric,
      0
    ),
    (p_lease->>'due_day')::smallint,
    coalesce(
      nullif(p_lease->>'grace_period_days','')::smallint,
      0
    ),
    coalesce(
      nullif(p_lease->>'billing_frequency',''),
      'monthly'
    ),
    v_lease_status,
    auth.uid(),
    nullif(trim(p_lease->>'notes'),'')
  )
  returning id into v_lease_id;

  return jsonb_build_object(
    'tenant_id', v_tenant_id,
    'lease_id', v_lease_id,
    'linked_user_id', v_user_id,
    'lease_status', v_lease_status,
    'unit_status', 'reserved'
  );

end;$function$
;
CREATE OR REPLACE FUNCTION public.sync_unit_status_from_leases(p_unit_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if exists (
    select 1 from public.leases l
    where l.unit_id = p_unit_id
      and l.status in ('active', 'notice_given')
      and l.deleted_at is null
  ) then
    update public.units set status = 'occupied' where id = p_unit_id;
  elsif exists (
    select 1 from public.leases l
    where l.unit_id = p_unit_id
      and l.status in ('pending_confirmation', 'not_moved_in_yet')
      and l.deleted_at is null
  ) then
    update public.units set status = 'reserved' where id = p_unit_id;
  else
    update public.units
       set status = 'vacant'
     where id = p_unit_id and status in ('reserved', 'occupied');
  end if;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.handle_lease_unit_status()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin

  if tg_op = 'DELETE' then
    perform public.sync_unit_status_from_leases(old.unit_id);
    return old;
  end if;

  perform public.sync_unit_status_from_leases(new.unit_id);

  if tg_op = 'UPDATE'
     and old.unit_id <> new.unit_id then

    perform public.sync_unit_status_from_leases(old.unit_id);

  end if;

  return new;
end;
$function$
;
create trigger leases_sync_unit_status after insert or delete or update of unit_id,status,deleted_at on public.leases for each row execute function public.handle_lease_unit_status();
CREATE UNIQUE INDEX leases_one_occupying_lease_per_unit ON public.leases USING btree (unit_id) WHERE ((status = ANY (ARRAY['active'::lease_status, 'notice_given'::lease_status])) AND (deleted_at IS NULL));
CREATE UNIQUE INDEX leases_one_pending_per_unit ON public.leases USING btree (unit_id) WHERE ((status = 'pending_acceptance'::lease_status) AND (deleted_at IS NULL));
CREATE UNIQUE INDEX tenants_org_email_unique ON public.tenants USING btree (organization_id, lower(email)) WHERE (deleted_at IS NULL);
