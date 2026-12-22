-- Phase 05: managed portal authentication, PIN protections and scoped portal data.
-- Apply after Phases 02-04. All changes are staged; no profiles/Auth writes.
begin;

alter table dwellio_private.tenant_credentials add column login_attempts smallint not null default 0
  check(login_attempts between 0 and 10);

-- Admit at most ten consecutive credential proofs (including concurrent attempts).
-- A successful verified login/change resets the counter; only an authorized
-- landlord password reset can recover a locked login. Keep the rolling gate too.


create or replace function public.dwellio_v2_begin_login(p_organization_slug text,p_username text)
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
  update dwellio_private.tenant_credentials c set login_attempts=c.login_attempts+1
  from public.organizations o
  where o.id=c.organization_id and o.slug=v_slug and c.username=v_username and c.is_active
    and c.login_attempts<10 and dwellio_private.managed_account_enabled(c.tenant_id,c.organization_id)
  returning c.tenant_id,c.organization_id,c.password_hash,c.credential_version into v;
  if not found then return jsonb_build_object('allowed',true,'credential',null); end if;
  return jsonb_build_object('allowed',true,'credential',to_jsonb(v));
end $$;

create or replace function public.dwellio_v2_issue_session(p_tenant_id uuid,p_organization_id uuid,p_credential_version uuid,p_token_hash text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v dwellio_private.tenant_credentials%rowtype;
begin
  select * into v from dwellio_private.tenant_credentials where tenant_id=p_tenant_id and organization_id=p_organization_id for update;
  if not found or not v.is_active or v.credential_version is distinct from p_credential_version
     or not dwellio_private.managed_account_enabled(p_tenant_id,p_organization_id) then
    raise exception 'Invalid credentials' using errcode='PT401';
  end if;
  update dwellio_private.tenant_credentials set login_attempts=0 where tenant_id=p_tenant_id;
  return dwellio_private.insert_session(p_tenant_id,p_organization_id,p_token_hash,now()+interval '12 hours');
end $$;

create or replace function public.dwellio_v2_begin_password_change(p_token_hash text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v record; v_hash text;
begin
  select * into v from dwellio_private.resolve_session(p_token_hash);
  if not found then raise exception 'Session invalid or expired' using errcode='PT401'; end if;
  if not dwellio_private.admit_attempt('password-change:'||v.tenant_id::text,5,interval '15 minutes') then
    return jsonb_build_object('allowed',false,'retry_after_seconds',900);
  end if;
  update dwellio_private.tenant_credentials c set login_attempts=c.login_attempts+1
    where c.tenant_id=v.tenant_id and c.credential_version=v.credential_version and c.login_attempts<10
    returning c.password_hash into v_hash;
  if not found then return jsonb_build_object('allowed',false,'retry_after_seconds',900); end if;
  return jsonb_build_object('allowed',true,'password_hash',v_hash,'credential_version',v.credential_version);
end $$;

create or replace function public.dwellio_v2_change_password(p_token_hash text,p_credential_version uuid,p_new_password_hash text,p_new_token_hash text)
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
  update dwellio_private.tenant_credentials set password_hash=p_new_password_hash,login_attempts=0,
    must_change_password=false,credential_version=gen_random_uuid(),password_changed_at=now(),updated_at=now()
    where tenant_id=v.tenant_id;
  update dwellio_private.tenant_sessions set revoked_at=now() where tenant_id=v.tenant_id and revoked_at is null;
  insert into public.audit_logs(organization_id,actor_tenant_id,entity_type,entity_id,action)
    values(v.organization_id,v.tenant_id,'tenant_credentials',v.tenant_id,'tenant_password_changed');
  return dwellio_private.insert_session(v.tenant_id,v.organization_id,p_new_token_hash,now()+interval '12 hours');
end $$;

create or replace function public.dwellio_v2_admin_credentials(p_actor_id uuid,p_tenant_id uuid,p_action text,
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
      'is_active',v_account.is_active,'must_change_password',v_account.must_change_password,'login_locked',coalesce(v_account.login_attempts>=10,false));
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
      update dwellio_private.tenant_credentials set password_hash=p_password_hash,must_change_password=true,login_attempts=0,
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
    'must_change_password',v_account.must_change_password,'login_locked',coalesce(v_account.login_attempts>=10,false));
end $$;

create or replace function public.dwellio_v2_tenant_portal(p_token_hash text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v record; v_lease jsonb; v_tenant jsonb; v_org jsonb; v_balance numeric; v_contact jsonb;
begin
  select * into v from dwellio_private.require_portal_session(p_token_hash);
  select jsonb_build_object('id',t.id,'full_name',t.full_name,'phone',t.phone,'email',t.email,'status',t.status,
    'identification_type',t.identification_type,'masked_identification_number',
      case when length(t.identification_number)>2 then repeat('•',length(t.identification_number)-2)||right(t.identification_number,2) else '••' end,
    'date_of_birth',t.date_of_birth)
    into v_tenant from public.tenants t where t.id=v.tenant_id and t.organization_id=v.organization_id;
  select jsonb_build_object('id',o.id,'name',o.name,'slug',o.slug) into v_org from public.organizations o where o.id=v.organization_id;
  select jsonb_build_object('id',l.id,'status',l.status,'start_date',l.start_date,'end_date',l.end_date,
    'rent_amount',l.rent_amount,'deposit_amount',l.deposit_amount,'due_day',l.due_day,'unit_name',u.name,
    'notice_date',l.notice_date,'move_out_date',l.move_out_date,'billing_frequency',l.billing_frequency,'grace_period_days',l.grace_period_days,
    'floor_number',f.floor_number,'property_address',p.address,'property_city',p.city,
    'floor_name',f.name,'building_name',b.name,'property_name',p.name)
    into v_lease from public.leases l join public.units u on u.id=l.unit_id
    join public.floors f on f.id=u.floor_id join public.buildings b on b.id=f.building_id join public.properties p on p.id=b.property_id
    where l.tenant_id=v.tenant_id and l.organization_id=v.organization_id and p.organization_id=v.organization_id and l.deleted_at is null
    order by case when l.status in ('active','notice_given') then 0
      when l.status in ('pending_acceptance','pending_confirmation','not_moved_in_yet') then 1 else 2 end,l.start_date desc,l.id limit 1;
  select jsonb_build_object('full_name',c.full_name,'relationship',c.relationship,'phone',c.phone) into v_contact
    from public.tenant_emergency_contacts c where c.tenant_id=v.tenant_id and c.organization_id=v.organization_id
    order by c.created_at,c.id limit 1;
  select coalesce(sum(greatest(i.outstanding_amount,0)),0) into v_balance from dwellio_private.scoped_invoices(v.tenant_id,v.organization_id) i;
  return jsonb_build_object('tenant',v_tenant,'organization',v_org,'lease',v_lease,'outstanding_balance',v_balance,'emergency_contact',v_contact);
end $$;

-- A shared immutable-issued invoice projection for list and detail. Derive
-- ledger totals from Phase 02's financial calculation, not mutable bill drafts.
create function dwellio_private.portal_invoice_json(p_invoice_id uuid,p_tenant_id uuid,p_organization_id uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object(
   'id',i.id,'invoice_number',i.invoice_number,'invoice_type',i.invoice_type,'status',i.status,
   'issued_at',i.issued_at,'created_at',i.created_at,'due_date',i.due_date,
   'period_start',i.billing_period_start,'period_end',i.billing_period_end,
   'unit_name',u.name,'property_name',p.name,'tenant_name',t.full_name,
   'current_charges',i.current_charges,'previous_balance',i.previous_balance,'total_payable',i.total_payable,
   'paid_amount',i.paid_amount,'outstanding_amount',i.outstanding_amount,
   'total_receivable',tot.total_receivable,'total_paid',tot.total_paid,'total_deposit_applied',tot.total_deposit_applied,
   'total_credits',tot.total_credits,'total_debits',tot.total_debits)
 from dwellio_private.scoped_invoices(p_tenant_id,p_organization_id) i
 join public.tenants t on t.id=i.tenant_id and t.organization_id=p_organization_id
 join public.units u on u.id=i.unit_id join public.floors f on f.id=u.floor_id
 join public.buildings b on b.id=f.building_id join public.properties p on p.id=b.property_id
 cross join lateral public.calculate_invoice_balance(i.id) tot
 where i.id=p_invoice_id
$$;
revoke all on function dwellio_private.portal_invoice_json(uuid,uuid,uuid) from public,anon,authenticated;

create or replace function public.dwellio_v2_tenant_invoices(p_token_hash text,p_limit integer default 50,p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v record; v_data jsonb;
begin
  select * into v from dwellio_private.require_portal_session(p_token_hash);
  if p_limit is null or p_limit not between 1 and 100 or p_offset is null or p_offset not between 0 and 10000 then raise exception 'Invalid pagination' using errcode='PT400'; end if;
  select coalesce(jsonb_agg(dwellio_private.portal_invoice_json(i.id,v.tenant_id,v.organization_id) order by i.issued_at desc,i.id desc),'[]'::jsonb)
    into v_data
    from (select id,issued_at from dwellio_private.scoped_invoices(v.tenant_id,v.organization_id)
      order by issued_at desc,id desc limit p_limit offset p_offset) i;
  return v_data;
end $$;

create or replace function public.dwellio_v2_tenant_invoice_detail(p_token_hash text,p_invoice_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v record; v_invoice jsonb; v_lines jsonb; v_charges jsonb; v_payments jsonb; v_sources jsonb; v_totals jsonb;
begin
  select * into v from dwellio_private.require_portal_session(p_token_hash);
  v_invoice:=dwellio_private.portal_invoice_json(p_invoice_id,v.tenant_id,v.organization_id);
  if v_invoice is null then raise exception 'Invoice not found' using errcode='PT404'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',il.id,'type',il.line_type,'description',il.description,'amount',il.amount,
    'is_receivable',il.is_receivable,'quantity',il.quantity,'unit_rate',il.unit_rate) order by il.created_at,il.id),'[]'::jsonb)
    into v_lines from public.invoice_lines il where il.invoice_id=p_invoice_id;
  select coalesce(jsonb_agg(jsonb_build_object('id',il.id,'charge_type',il.line_type,'description',il.description,'amount',il.amount,
    'quantity',il.quantity,'unit_rate',il.unit_rate,'details','[]'::jsonb) order by il.created_at,il.id),'[]'::jsonb)
    into v_charges from public.invoice_lines il where il.invoice_id=p_invoice_id and il.line_type not in ('carried_forward','deposit_deduction','credit') and il.is_receivable;
  select coalesce(jsonb_agg(jsonb_build_object('source_invoice_id',src.id,'invoice_number',src.invoice_number,
    'period_start',src.billing_period_start,'amount',sources.amount) order by src.billing_period_start desc,src.id),'[]'::jsonb)
    into v_sources from (
      select s.source_invoice_id,sum(s.amount) amount from public.invoice_line_sources s
      join public.invoice_lines il on il.id=s.invoice_line_id where il.invoice_id=p_invoice_id and il.line_type='carried_forward'
      group by s.source_invoice_id
    ) sources join dwellio_private.scoped_invoices(v.tenant_id,v.organization_id) src on src.id=sources.source_invoice_id;
  select coalesce(jsonb_agg(jsonb_build_object('payment_id',p.id,'amount_allocated',pa.amount,'reference',p.reference,
    'method',p.payment_method,'paid_at',p.paid_at) order by p.paid_at,p.id),'[]'::jsonb) into v_payments
    from public.payment_allocations pa join public.payments p on p.id=pa.payment_id
    where pa.invoice_id=p_invoice_id and p.tenant_id=v.tenant_id and p.status='completed';
  select to_jsonb(t) into v_totals from public.calculate_invoice_balance(p_invoice_id) t;
  return jsonb_build_object('invoice',v_invoice,'balance_breakdown',v_totals,'lines',v_lines,
    'charges',v_charges,'balance_sources',v_sources,'payments',v_payments);
end $$;

-- An authorized tenant can read/submit move-out notices; the existing landlord
-- review workflow remains authoritative. Managed notification inbox is later.
create function public.dwellio_v2_tenant_move_out_requests(p_token_hash text,p_lease_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v record; v_data jsonb;
begin
  select * into v from dwellio_private.require_portal_session(p_token_hash);
  if not exists(select 1 from public.leases l where l.id=p_lease_id and l.tenant_id=v.tenant_id
    and l.organization_id=v.organization_id and l.deleted_at is null) then
    raise exception 'Lease not found' using errcode='PT404';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'lease_id',r.lease_id,'proposed_move_out_date',r.proposed_move_out_date,
    'status',r.status,'reason',r.reason,'decision_reason',r.decision_reason,'submitted_at',r.submitted_at,'reviewed_at',r.reviewed_at)
    order by r.submitted_at desc,r.id desc),'[]'::jsonb) into v_data from public.move_out_requests r
    where r.lease_id=p_lease_id and r.tenant_id=v.tenant_id;
  return v_data;
end $$;

create function public.dwellio_v2_tenant_submit_move_out(p_token_hash text,p_lease_id uuid,p_proposed_move_out_date date,p_reason text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v record; l public.leases%rowtype; v_request_id uuid;
begin
  select * into v from dwellio_private.require_portal_session(p_token_hash);
  if p_proposed_move_out_date is null or p_proposed_move_out_date<=(now() at time zone 'Africa/Nairobi')::date or not isfinite(p_proposed_move_out_date)
    or length(coalesce(p_reason,''))>1000 then raise exception 'Invalid move-out details' using errcode='PT400'; end if;
  select * into l from public.leases where id=p_lease_id and tenant_id=v.tenant_id and organization_id=v.organization_id
    and deleted_at is null for update;
  if not found then raise exception 'Lease not found' using errcode='PT404'; end if;
  if l.status<>'active' or p_proposed_move_out_date>l.end_date or exists (
    select 1 from public.move_out_requests r where r.lease_id=l.id and r.status in ('pending','accepted')
  ) then raise exception 'Move-out request unavailable' using errcode='PT409'; end if;
  insert into public.move_out_requests(lease_id,tenant_id,proposed_move_out_date,reason)
    values(l.id,v.tenant_id,p_proposed_move_out_date,nullif(trim(p_reason),'')) returning id into v_request_id;
  insert into public.notifications(user_id,type,reference_type,reference_id,title,body)
    select distinct om.user_id,'move_out_request_submitted','move_out_request',v_request_id,'Move-out request submitted',
      'A tenant requested to move out on '||p_proposed_move_out_date::text||'. Review the request in Dwellio.'
    from public.organization_members om where om.organization_id=v.organization_id and om.status='active' and om.role in ('owner','admin','manager');
  return jsonb_build_object('request_id',v_request_id);
end $$;

revoke all on function public.dwellio_v2_tenant_move_out_requests(text,uuid),
  public.dwellio_v2_tenant_submit_move_out(text,uuid,date,text) from public,anon,authenticated;
grant execute on function public.dwellio_v2_tenant_move_out_requests(text,uuid),
  public.dwellio_v2_tenant_submit_move_out(text,uuid,date,text) to service_role;

-- Remove the old email-claim entry point for browsers at coordinated v2 release.
revoke execute on function public.claim_tenant_account() from public,anon,authenticated;
commit;
