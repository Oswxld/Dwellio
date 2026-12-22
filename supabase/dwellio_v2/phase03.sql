-- Dwellio V2 Phase 03: managed tenant authentication and read API.
-- Requires phase02.sql. Stage only; activate together with compatible frontend.
begin;
set local lock_timeout='5s';

alter table public.tenants add column managed_auth_enabled boolean not null default false,
  add constraint dwellio_v2_managed_no_auth_user check(not managed_auth_enabled or user_id is null);
alter table dwellio_private.tenant_credentials add column credential_version uuid not null default gen_random_uuid();

-- Admins may manage profile/contact data under existing RLS, but must use the
-- guarded credential RPC to transition a tenant to managed authentication.
create function dwellio_private.guard_managed_auth_flag() returns trigger language plpgsql
security invoker set search_path='' as $$
begin
  if current_user in ('anon','authenticated') then
    if tg_op='INSERT' then
      if new.managed_auth_enabled then raise exception 'Use managed credential provisioning' using errcode='42501'; end if;
    else
      if new.managed_auth_enabled is distinct from old.managed_auth_enabled then
        raise exception 'Use managed credential provisioning' using errcode='42501';
      end if;
    end if;
  end if;
  return new;
end $$;
revoke all on function dwellio_private.guard_managed_auth_flag() from public,anon,authenticated;
create trigger dwellio_v2_guard_managed_auth before insert or update of managed_auth_enabled on public.tenants
  for each row execute function dwellio_private.guard_managed_auth_flag();

-- Existing unconverted test accounts can continue to use legacy Auth temporarily.
-- Managed tenants cannot be re-claimed by email; their user_id must remain null.
CREATE OR REPLACE FUNCTION public.claim_tenant_account()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid := auth.uid();
  v_email text;
  v_email_confirmed_at timestamptz;
  v_tenant_ids uuid[];
begin
  if v_actor is null then
    raise exception 'Authentication required';
  end if;

  -- Read trusted identity from auth.users, never from a form or user_metadata.
  select pg_catalog.lower(pg_catalog.btrim(u.email)), u.email_confirmed_at
    into v_email, v_email_confirmed_at
    from auth.users u
   where u.id = v_actor;

  if v_email is null or v_email = '' then
    return pg_catalog.jsonb_build_object(
      'status', 'email_missing',
      'linked_user_id', null,
      'tenant_ids', '[]'::jsonb
    );
  end if;

  if v_email_confirmed_at is null then
    return pg_catalog.jsonb_build_object(
      'status', 'email_unverified',
      'linked_user_id', null,
      'tenant_ids', '[]'::jsonb
    );
  end if;

  -- Never transfer tenancy already linked to a different Auth user.
  if exists (
    select 1
      from public.tenants t
     where pg_catalog.lower(pg_catalog.btrim(t.email)) = v_email
       and t.deleted_at is null
     and not t.managed_auth_enabled
       and t.status = 'active'
       and t.user_id is not null
       and t.user_id <> v_actor
  ) then
    return pg_catalog.jsonb_build_object(
      'status', 'already_linked',
      'linked_user_id', null,
      'tenant_ids', '[]'::jsonb
    );
  end if;

  -- A verified email may be registered with more than one organization.
  -- Claim all matching unlinked ACTIVE records, preserving already-linked ones.
  update public.tenants t
     set user_id = v_actor,
         updated_at = now()
   where pg_catalog.lower(pg_catalog.btrim(t.email)) = v_email
     and t.deleted_at is null
     and not t.managed_auth_enabled
     and t.status = 'active'
     and t.user_id is null;

  select coalesce(pg_catalog.array_agg(t.id), '{}'::uuid[])
    into v_tenant_ids
    from public.tenants t
   where pg_catalog.lower(pg_catalog.btrim(t.email)) = v_email
     and t.deleted_at is null
     and not t.managed_auth_enabled
     and t.status = 'active'
     and t.user_id = v_actor;

  if pg_catalog.cardinality(v_tenant_ids) = 0 then
    return pg_catalog.jsonb_build_object(
      'status', 'not_registered',
      'linked_user_id', null,
      'tenant_ids', '[]'::jsonb
    );
  end if;

  return pg_catalog.jsonb_build_object(
    'status', 'linked',
    'linked_user_id', v_actor,
    'tenant_ids', pg_catalog.to_jsonb(v_tenant_ids)
  );
end;
$function$;
revoke execute on function public.claim_tenant_account() from public,anon;
grant execute on function public.claim_tenant_account() to authenticated;

create table dwellio_private.auth_rate_limits(
  bucket text primary key,
  window_started_at timestamptz not null,
  attempts integer not null check(attempts > 0)
);
create index dwellio_v2_rate_limit_expiry_idx on dwellio_private.auth_rate_limits(window_started_at);
alter table dwellio_private.auth_rate_limits enable row level security;
revoke all on dwellio_private.auth_rate_limits from public,anon,authenticated;

-- An atomic admission before expensive password hashing; a bounded global gate
-- plus per-identifier and per-tenant-change buckets. No raw usernames in buckets.
create function dwellio_private.admit_attempt(p_bucket text,p_limit integer,p_window interval)
returns boolean language plpgsql security definer set search_path='' as $$
declare v_attempts integer;
begin
  insert into dwellio_private.auth_rate_limits as r(bucket,window_started_at,attempts)
    values(p_bucket,clock_timestamp(),1)
    on conflict(bucket) do update set
      attempts=case when r.window_started_at <= clock_timestamp()-p_window then 1
                    else least(r.attempts+1,p_limit+1) end,
      window_started_at=case when r.window_started_at <= clock_timestamp()-p_window then clock_timestamp()
                            else r.window_started_at end
    returning attempts into v_attempts;
  return v_attempts <= p_limit;
end $$;

create function dwellio_private.valid_token_hash(p_hash text)
returns boolean language sql immutable set search_path='' as $$
  select coalesce(p_hash ~ '^[0-9a-f]{64}$',false)
$$;
create function dwellio_private.valid_password_hash(p_hash text)
returns boolean language sql immutable set search_path='' as $$
  select coalesce(p_hash ~ '^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$',false)
$$;
create function dwellio_private.managed_account_enabled(p_tenant uuid,p_org uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.tenants t join public.organizations o on o.id=t.organization_id
  where t.id=p_tenant and t.organization_id=p_org and t.managed_auth_enabled
    and t.user_id is null and t.deleted_at is null and t.status='active'
    and o.deleted_at is null and o.status='active')
$$;

-- Every tenant operation resolves the tenant and organization from the token
-- digest; no caller-supplied tenant or organization identifier is trusted.
create function dwellio_private.resolve_session(p_token_hash text)
returns table(session_id uuid,tenant_id uuid,organization_id uuid,username text,
  credential_version uuid,must_change_password boolean,expires_at timestamptz)
language sql stable security definer set search_path='' as $$
 select s.id,s.tenant_id,s.organization_id,c.username,c.credential_version,c.must_change_password,s.expires_at
 from dwellio_private.tenant_sessions s join dwellio_private.tenant_credentials c
   on c.tenant_id=s.tenant_id and c.organization_id=s.organization_id
 where s.token_hash=case when dwellio_private.valid_token_hash(p_token_hash) then decode(p_token_hash,'hex') else null end
   and s.revoked_at is null and s.expires_at > now()
   and c.is_active and dwellio_private.managed_account_enabled(s.tenant_id,s.organization_id)
$$;
create function dwellio_private.require_portal_session(p_token_hash text)
returns table(tenant_id uuid,organization_id uuid) language plpgsql stable security definer set search_path='' as $$
declare v record;
begin
  select * into v from dwellio_private.resolve_session(p_token_hash);
  if not found then raise exception 'Session invalid or expired' using errcode='PT401'; end if;
  if v.must_change_password then raise exception 'Change temporary password first' using errcode='PT403'; end if;
  return query select v.tenant_id,v.organization_id;
end $$;
create function dwellio_private.session_public(p_token_hash text) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('tenant_id',s.tenant_id,'organization_id',s.organization_id,
   'username',s.username,'must_change_password',s.must_change_password,'expires_at',s.expires_at)
 from dwellio_private.resolve_session(p_token_hash) s
$$;
create function dwellio_private.insert_session(p_tenant uuid,p_org uuid,p_hash text,p_expiry timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if not dwellio_private.valid_token_hash(p_hash) then raise exception 'Invalid token digest'; end if;
  insert into dwellio_private.tenant_sessions(tenant_id,organization_id,token_hash,expires_at)
    values(p_tenant,p_org,decode(p_hash,'hex'),p_expiry);
  return dwellio_private.session_public(p_hash);
end $$;

-- Called only by a trusted Edge Function. Neither credentials nor RPCs are
-- available to public/anonymous/authenticated browser roles.
create function public.dwellio_v2_begin_login(p_organization_slug text,p_username text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v record; v_key text; v_slug text:=lower(trim(p_organization_slug)); v_username text:=lower(trim(p_username));
begin
  if v_slug is null or length(v_slug)>120 or v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
     or v_username is null or v_username !~ '^[a-z0-9][a-z0-9._-]{2,63}$' then
    return jsonb_build_object('allowed',true,'credential',null);
  end if;
  if not dwellio_private.admit_attempt('login:global',240,interval '1 minute') then
    return jsonb_build_object('allowed',false,'retry_after_seconds',60);
  end if;
  v_key:='login:'||encode(sha256(convert_to(v_slug||':'||v_username,'UTF8')),'hex');
  if not dwellio_private.admit_attempt(v_key,5,interval '15 minutes') then
    return jsonb_build_object('allowed',false,'retry_after_seconds',900);
  end if;
  -- Bounded cleanup, only after admission; the indexed predicate prevents unbounded storage.
  if random() < 0.01 then delete from dwellio_private.auth_rate_limits where window_started_at < now()-interval '1 day'; end if;
  select c.tenant_id,c.organization_id,c.password_hash,c.credential_version into v
  from dwellio_private.tenant_credentials c join public.organizations o on o.id=c.organization_id
  where o.slug=v_slug and c.username=v_username and c.is_active
    and dwellio_private.managed_account_enabled(c.tenant_id,c.organization_id);
  if not found then return jsonb_build_object('allowed',true,'credential',null); end if;
  return jsonb_build_object('allowed',true,'credential',to_jsonb(v));
end $$;

-- Login is a two-step protocol because Argon2id runs in the Edge runtime.
-- A credential version check under the row lock closes the reset/suspend race.
create function public.dwellio_v2_issue_session(p_tenant_id uuid,p_organization_id uuid,p_credential_version uuid,p_token_hash text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v dwellio_private.tenant_credentials%rowtype;
begin
  select * into v from dwellio_private.tenant_credentials where tenant_id=p_tenant_id and organization_id=p_organization_id for update;
  if not found or not v.is_active or v.credential_version is distinct from p_credential_version
     or not dwellio_private.managed_account_enabled(p_tenant_id,p_organization_id) then
    raise exception 'Invalid credentials' using errcode='PT401';
  end if;
  return dwellio_private.insert_session(p_tenant_id,p_organization_id,p_token_hash,now()+interval '12 hours');
end $$;
create function public.dwellio_v2_session(p_token_hash text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v jsonb;
begin
  v:=dwellio_private.session_public(p_token_hash);
  if v is null then raise exception 'Session invalid or expired' using errcode='PT401'; end if;
  return v;
end $$;
create function public.dwellio_v2_logout(p_token_hash text)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if dwellio_private.valid_token_hash(p_token_hash) then
    update dwellio_private.tenant_sessions set revoked_at=now()
      where token_hash=decode(p_token_hash,'hex') and revoked_at is null;
  end if;
  return jsonb_build_object('ok',true);
end $$;
create function public.dwellio_v2_rotate_session(p_token_hash text,p_new_token_hash text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v record;
begin
  select * into v from dwellio_private.resolve_session(p_token_hash);
  if not found then raise exception 'Session invalid or expired' using errcode='PT401'; end if;
  -- Lock order is credential, then session (same as admin/reset/password change).
  perform 1 from dwellio_private.tenant_credentials where tenant_id=v.tenant_id for update;
  select * into v from dwellio_private.resolve_session(p_token_hash);
  if not found then raise exception 'Session invalid or expired' using errcode='PT401'; end if;
  update dwellio_private.tenant_sessions set revoked_at=now()
    where id=v.session_id and revoked_at is null;
  if not found then raise exception 'Session invalid or expired' using errcode='PT401'; end if;
  -- Rotation preserves the original absolute expiry, not an unbounded sliding login.
  return dwellio_private.insert_session(v.tenant_id,v.organization_id,p_new_token_hash,v.expires_at);
end $$;
create function public.dwellio_v2_begin_password_change(p_token_hash text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v record; v_hash text;
begin
  select * into v from dwellio_private.resolve_session(p_token_hash);
  if not found then raise exception 'Session invalid or expired' using errcode='PT401'; end if;
  if not dwellio_private.admit_attempt('password-change:'||v.tenant_id::text,5,interval '15 minutes') then
    return jsonb_build_object('allowed',false,'retry_after_seconds',900);
  end if;
  select password_hash into v_hash from dwellio_private.tenant_credentials where tenant_id=v.tenant_id and credential_version=v.credential_version;
  if not found then raise exception 'Session invalid or expired' using errcode='PT401'; end if;
  return jsonb_build_object('allowed',true,'password_hash',v_hash,'credential_version',v.credential_version);
end $$;
create function public.dwellio_v2_change_password(p_token_hash text,p_credential_version uuid,p_new_password_hash text,p_new_token_hash text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v record;
begin
  if not dwellio_private.valid_password_hash(p_new_password_hash) then raise exception 'Invalid password hash'; end if;
  select * into v from dwellio_private.resolve_session(p_token_hash);
  if not found then raise exception 'Session invalid or expired' using errcode='PT401'; end if;
  perform 1 from dwellio_private.tenant_credentials where tenant_id=v.tenant_id for update;
  select * into v from dwellio_private.resolve_session(p_token_hash);
  if not found or v.credential_version is distinct from p_credential_version then
    raise exception 'Session invalid or expired' using errcode='PT401';
  end if;
  update dwellio_private.tenant_credentials set password_hash=p_new_password_hash,
    must_change_password=false,credential_version=gen_random_uuid(),password_changed_at=now(),updated_at=now()
    where tenant_id=v.tenant_id;
  update dwellio_private.tenant_sessions set revoked_at=now() where tenant_id=v.tenant_id and revoked_at is null;
  insert into public.audit_logs(organization_id,actor_tenant_id,entity_type,entity_id,action)
    values(v.organization_id,v.tenant_id,'tenant_credentials',v.tenant_id,'tenant_password_changed');
  return dwellio_private.insert_session(v.tenant_id,v.organization_id,p_new_token_hash,now()+interval '12 hours');
end $$;

-- p_actor_id is supplied ONLY by the Edge Function after Supabase Auth getUser.
-- Membership is checked again on every operation, under the same transaction.
create function public.dwellio_v2_admin_credentials(p_actor_id uuid,p_tenant_id uuid,p_action text,
  p_username text default null,p_password_hash text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_tenant public.tenants%rowtype; v_account dwellio_private.tenant_credentials%rowtype; v_username text;
begin
  select t.* into v_tenant from public.tenants t
  join public.organization_members m on m.organization_id=t.organization_id
  join public.organizations o on o.id=t.organization_id
  where t.id=p_tenant_id and t.deleted_at is null and o.deleted_at is null and o.status='active'
    and m.user_id=p_actor_id and m.status='active' and m.role in ('owner','admin','manager')
  for update of t;
  if not found then raise exception 'Not authorized' using errcode='PT403'; end if;
  select * into v_account from dwellio_private.tenant_credentials where tenant_id=p_tenant_id for update;

  if p_action='status' then
    return jsonb_build_object('tenant_id',v_tenant.id,'organization_id',v_tenant.organization_id,
      'managed_auth_enabled',v_tenant.managed_auth_enabled,'username',v_account.username,
      'is_active',v_account.is_active,'must_change_password',v_account.must_change_password);
  elsif p_action='provision' then
    if v_account.tenant_id is not null then raise exception 'Credential already exists' using errcode='PT409'; end if;
    if v_tenant.status<>'active' then raise exception 'Tenant is not active' using errcode='PT409'; end if;
    v_username:=lower(trim(p_username));
    if v_username is null or v_username !~ '^[a-z0-9][a-z0-9._-]{2,63}$' or not dwellio_private.valid_password_hash(p_password_hash) then
      raise exception 'Invalid credentials' using errcode='PT400';
    end if;
    -- No Auth user or profile is removed. Detach only this tenant's legacy identity.
    update public.tenants set managed_auth_enabled=true,user_id=null,updated_at=now() where id=v_tenant.id;
    insert into dwellio_private.tenant_credentials(tenant_id,organization_id,username,password_hash)
      values(v_tenant.id,v_tenant.organization_id,v_username,p_password_hash);
  elsif p_action in ('reset','suspend','activate','revoke_sessions') then
    if v_account.tenant_id is null then raise exception 'Credential not found' using errcode='PT404'; end if;
    if p_action='reset' then
      if not dwellio_private.valid_password_hash(p_password_hash) then raise exception 'Invalid password hash' using errcode='PT400'; end if;
      update dwellio_private.tenant_credentials set password_hash=p_password_hash,must_change_password=true,
        credential_version=gen_random_uuid(),password_changed_at=now(),updated_at=now() where tenant_id=v_tenant.id;
    elsif p_action in ('suspend','activate') then
      update dwellio_private.tenant_credentials set is_active=(p_action='activate'),
        credential_version=gen_random_uuid(),updated_at=now() where tenant_id=v_tenant.id;
    else
      -- Invalidate any in-flight login proof as well as existing sessions.
      update dwellio_private.tenant_credentials set credential_version=gen_random_uuid(),updated_at=now() where tenant_id=v_tenant.id;
    end if;
    update dwellio_private.tenant_sessions set revoked_at=now() where tenant_id=v_tenant.id and revoked_at is null;
  else
    raise exception 'Unsupported action' using errcode='PT400';
  end if;
  insert into public.audit_logs(organization_id,actor_id,entity_type,entity_id,action)
    values(v_tenant.organization_id,p_actor_id,'tenant_credentials',v_tenant.id,'managed_tenant_'||p_action);
  select * into v_account from dwellio_private.tenant_credentials where tenant_id=v_tenant.id;
  return jsonb_build_object('tenant_id',v_tenant.id,'organization_id',v_tenant.organization_id,
    'managed_auth_enabled',true,'username',v_account.username,'is_active',v_account.is_active,
    'must_change_password',v_account.must_change_password);
end $$;

-- Scope by BOTH tenant and organization through the lease/property hierarchy.
-- Use issued invoice values, not draft totals; include move-out invoices without a draft.
create function dwellio_private.scoped_invoices(p_tenant_id uuid,p_organization_id uuid)
returns setof public.invoices language sql stable security definer set search_path='' as $$
  select i.* from public.invoices i
  join public.leases l on l.id=i.lease_id and l.tenant_id=i.tenant_id and l.unit_id=i.unit_id
  join public.units u on u.id=l.unit_id
  join public.floors f on f.id=u.floor_id join public.buildings b on b.id=f.building_id
  join public.properties p on p.id=b.property_id
  where i.tenant_id=p_tenant_id and l.organization_id=p_organization_id
    and p.organization_id=p_organization_id and i.status<>'void'
$$;
create function public.dwellio_v2_tenant_portal(p_token_hash text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v record; v_lease jsonb; v_tenant jsonb; v_org jsonb; v_balance numeric;
begin
  select * into v from dwellio_private.require_portal_session(p_token_hash);
  select jsonb_build_object('id',t.id,'full_name',t.full_name,'phone',t.phone,'email',t.email,'status',t.status)
    into v_tenant from public.tenants t where t.id=v.tenant_id and t.organization_id=v.organization_id;
  select jsonb_build_object('id',o.id,'name',o.name,'slug',o.slug) into v_org from public.organizations o where o.id=v.organization_id;
  select jsonb_build_object('id',l.id,'status',l.status,'start_date',l.start_date,'end_date',l.end_date,
    'rent_amount',l.rent_amount,'deposit_amount',l.deposit_amount,'due_day',l.due_day,'unit_name',u.name,
    'floor_name',f.name,'building_name',b.name,'property_name',p.name)
    into v_lease from public.leases l join public.units u on u.id=l.unit_id
    join public.floors f on f.id=u.floor_id join public.buildings b on b.id=f.building_id join public.properties p on p.id=b.property_id
    where l.tenant_id=v.tenant_id and l.organization_id=v.organization_id and p.organization_id=v.organization_id and l.deleted_at is null
    order by case when l.status in ('active','notice_given') then 0
      when l.status in ('pending_acceptance','pending_confirmation','not_moved_in_yet') then 1 else 2 end,l.start_date desc,l.id limit 1;
  select coalesce(sum(greatest(i.outstanding_amount,0)),0) into v_balance from dwellio_private.scoped_invoices(v.tenant_id,v.organization_id) i;
  return jsonb_build_object('tenant',v_tenant,'organization',v_org,'lease',v_lease,'outstanding_balance',v_balance);
end $$;
create function public.dwellio_v2_tenant_invoices(p_token_hash text,p_limit integer default 50,p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v record; v_data jsonb;
begin
  select * into v from dwellio_private.require_portal_session(p_token_hash);
  if p_limit is null or p_limit < 1 or p_limit > 100 or p_offset is null or p_offset < 0 or p_offset > 10000 then
    raise exception 'Invalid pagination' using errcode='PT400';
  end if;
  select coalesce(jsonb_agg(data order by sort_date desc,sort_id desc),'[]'::jsonb) into v_data from (
    select i.issued_at sort_date,i.id sort_id,jsonb_build_object(
      'id',i.id,'invoice_number',i.invoice_number,'invoice_type',i.invoice_type,'status',i.status,'issued_at',i.issued_at,'due_date',i.due_date,
      'period_start',i.billing_period_start,'period_end',i.billing_period_end,'unit_name',u.name,
      'property_name',p.name,'current_charges',i.current_charges,'previous_balance',i.previous_balance,
      'total_payable',i.total_payable,'paid_amount',i.paid_amount,'outstanding_amount',i.outstanding_amount
    ) data from dwellio_private.scoped_invoices(v.tenant_id,v.organization_id) i
    join public.units u on u.id=i.unit_id join public.floors f on f.id=u.floor_id join public.buildings b on b.id=f.building_id
    join public.properties p on p.id=b.property_id order by i.issued_at desc,i.id desc limit p_limit offset p_offset
  ) s;
  return v_data;
end $$;
create function public.dwellio_v2_tenant_invoice_detail(p_token_hash text,p_invoice_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v record; i public.invoices%rowtype; v_lines jsonb; v_payments jsonb; v_totals jsonb;
begin
  select * into v from dwellio_private.require_portal_session(p_token_hash);
  select * into i from dwellio_private.scoped_invoices(v.tenant_id,v.organization_id) x where x.id=p_invoice_id;
  if not found then raise exception 'Invoice not found' using errcode='PT404'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',il.id,'type',il.line_type,'description',il.description,'amount',il.amount,'is_receivable',il.is_receivable,
    'quantity',il.quantity,'unit_rate',il.unit_rate) order by il.created_at,il.id),'[]'::jsonb) into v_lines
    from public.invoice_lines il where il.invoice_id=i.id;
  select coalesce(jsonb_agg(jsonb_build_object('payment_id',p.id,'amount_allocated',pa.amount,'reference',p.reference,
    'method',p.payment_method,'paid_at',p.paid_at) order by p.paid_at,p.id),'[]'::jsonb) into v_payments
    from public.payment_allocations pa join public.payments p on p.id=pa.payment_id
    where pa.invoice_id=i.id and p.tenant_id=v.tenant_id and p.status='completed';
  select to_jsonb(t) into v_totals from public.calculate_invoice_balance(i.id) t;
  return jsonb_build_object('invoice',jsonb_build_object('id',i.id,'invoice_number',i.invoice_number,'invoice_type',i.invoice_type,'status',i.status,
    'period_start',i.billing_period_start,'period_end',i.billing_period_end,'issued_at',i.issued_at,'due_date',i.due_date,
    'current_charges',i.current_charges,'previous_balance',i.previous_balance,'total_payable',i.total_payable,
    'paid_amount',i.paid_amount,'outstanding_amount',i.outstanding_amount),
    'balance_breakdown',v_totals,'lines',v_lines,'payments',v_payments);
end $$;

-- Exactly these public RPCs are callable by the Edge Function's service role.
-- No user-facing roles can call the password-hash lookup or bypass the Edge verifier.
revoke all on function public.dwellio_v2_begin_login(text,text) from public,anon,authenticated,service_role;
grant execute on function public.dwellio_v2_begin_login(text,text) to service_role;
revoke all on function public.dwellio_v2_issue_session(uuid,uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.dwellio_v2_issue_session(uuid,uuid,uuid,text) to service_role;
revoke all on function public.dwellio_v2_session(text) from public,anon,authenticated,service_role;
grant execute on function public.dwellio_v2_session(text) to service_role;
revoke all on function public.dwellio_v2_logout(text) from public,anon,authenticated,service_role;
grant execute on function public.dwellio_v2_logout(text) to service_role;
revoke all on function public.dwellio_v2_rotate_session(text,text) from public,anon,authenticated,service_role;
grant execute on function public.dwellio_v2_rotate_session(text,text) to service_role;
revoke all on function public.dwellio_v2_begin_password_change(text) from public,anon,authenticated,service_role;
grant execute on function public.dwellio_v2_begin_password_change(text) to service_role;
revoke all on function public.dwellio_v2_change_password(text,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.dwellio_v2_change_password(text,uuid,text,text) to service_role;
revoke all on function public.dwellio_v2_admin_credentials(uuid,uuid,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.dwellio_v2_admin_credentials(uuid,uuid,text,text,text) to service_role;
revoke all on function public.dwellio_v2_tenant_portal(text) from public,anon,authenticated,service_role;
grant execute on function public.dwellio_v2_tenant_portal(text) to service_role;
revoke all on function public.dwellio_v2_tenant_invoices(text,integer,integer) from public,anon,authenticated,service_role;
grant execute on function public.dwellio_v2_tenant_invoices(text,integer,integer) to service_role;
revoke all on function public.dwellio_v2_tenant_invoice_detail(text,uuid) from public,anon,authenticated,service_role;
grant execute on function public.dwellio_v2_tenant_invoice_detail(text,uuid) to service_role;
-- Private helpers, including the password/session admission machinery, are not API endpoints.
revoke execute on all functions in schema dwellio_private from public,anon,authenticated;
commit;
