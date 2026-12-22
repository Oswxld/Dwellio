-- Phase 06C: landlord route management and operations registration journal.
begin;
alter table dwellio_private.palpluss_routes
 add column merchant_name text check(merchant_name is null or length(trim(merchant_name)) between 2 and 120),
 add column registration_state text not null default 'awaiting_verification' check(registration_state in
 ('awaiting_verification','registering','provider_pending','needs_review','registered','rejected')),
 add column reviewed_by uuid references auth.users(id) on delete restrict,
 add column provider_approval_id uuid;
update dwellio_private.palpluss_routes set registration_state='registered' where status='approved';

-- An operator is explicitly granted access by Meridian in this private table,
-- never via membership, profiles, user metadata, or a browser-provided role.
create table dwellio_private.payment_operators(
 user_id uuid primary key references auth.users(id) on delete cascade,
 enabled boolean not null default true
);
alter table dwellio_private.payment_operators enable row level security;
revoke all on dwellio_private.payment_operators from public,anon,authenticated;
create function public.dwellio_v2_payment_ops_access(p_actor_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from dwellio_private.payment_operators where user_id=p_actor_id and enabled)
$$;
create function dwellio_private.require_payment_operator(p_actor_id uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not public.dwellio_v2_payment_ops_access(p_actor_id) then raise exception 'Operations access required' using errcode='PT403'; end if;
end $$;
create function dwellio_private.require_payment_owner(p_actor_id uuid,p_org uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not exists(select 1 from public.organization_members m join public.organizations o on o.id=m.organization_id
 where m.user_id=p_actor_id and m.organization_id=p_org and m.status='active' and m.role in ('owner','admin')
 and o.deleted_at is null and o.status='active') then raise exception 'Owner or admin access required' using errcode='PT403'; end if;
end $$;

create function public.dwellio_v2_landlord_payment_routes(p_actor_id uuid,p_org uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 perform dwellio_private.require_payment_owner(p_actor_id,p_org);
 select coalesce(jsonb_agg(jsonb_build_object('property_id',p.id,'property_name',p.name,'routes',
  coalesce((select jsonb_agg(jsonb_build_object('route_id',r.id,'type',r.destination_type,'shortcode',r.shortcode,
   'account_number',r.account_number,'merchant_name',r.merchant_name,'status',r.status,'registration_state',r.registration_state,
   'requested_at',r.requested_at) order by r.requested_at desc)
   from dwellio_private.palpluss_routes r where r.property_id=p.id and r.organization_id=p_org and r.mode='live'
   and (r.status in ('pending','approved') or r.registration_state='rejected')),'[]'::jsonb))
  order by p.name,p.id),'[]'::jsonb) into result from public.properties p
 where p.organization_id=p_org and p.deleted_at is null and p.status='active';
 return result;
end $$;
create function public.dwellio_v2_submit_payment_destination(p_actor_id uuid,p_property_id uuid,p_type text,p_shortcode text,p_account text,p_merchant_name text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v jsonb;
begin
 if coalesce(length(trim(p_merchant_name)),0) not between 2 and 120 then raise exception 'Registered merchant name required' using errcode='PT400'; end if;
 v:=public.dwellio_v2_request_palpluss_route(p_actor_id,p_property_id,'live',p_type,p_shortcode,p_account);
 update dwellio_private.palpluss_routes set merchant_name=trim(p_merchant_name) where id=(v->>'route_id')::uuid;
 return v;
end $$;

-- Reuse a verified receiving destination within this organization, without
-- registering another PalPluss channel. All existing switch guards still apply.
create function public.dwellio_v2_assign_payment_destination(p_actor_id uuid,p_property_id uuid,p_source_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r dwellio_private.palpluss_routes%rowtype; v jsonb; v_org uuid;
begin
 select organization_id into v_org from public.properties where id=p_property_id and deleted_at is null and status='active';
 if not found then raise exception 'Property unavailable' using errcode='PT404'; end if;
 perform dwellio_private.require_payment_owner(p_actor_id,v_org);
 select * into r from dwellio_private.palpluss_routes where id=p_source_id and organization_id=v_org and mode='live' and status='approved';
 if not found then raise exception 'Verified destination unavailable' using errcode='PT404'; end if;
 if r.property_id=p_property_id then return jsonb_build_object('route_id',r.id,'status','approved'); end if;
 v:=public.dwellio_v2_request_palpluss_route(p_actor_id,p_property_id,'live',r.destination_type,r.shortcode,r.account_number);
 update dwellio_private.palpluss_routes set merchant_name=r.merchant_name,registration_state='registered',reviewed_by=r.reviewed_by
 where id=(v->>'route_id')::uuid;
 return public.dwellio_v2_approve_palpluss_route((v->>'route_id')::uuid,r.provider_channel_id,r.provider_account_id,
 r.destination_type,r.shortcode,r.account_number,'Reused verified route '||r.id::text);
end $$;

create function public.dwellio_v2_payment_ops_queue(p_actor_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 perform dwellio_private.require_payment_operator(p_actor_id);
 select coalesce(jsonb_agg(jsonb_build_object('route_id',r.id,'property_name',p.name,'organization_name',o.name,
 'merchant_name',r.merchant_name,'type',r.destination_type,'shortcode',r.shortcode,'account_number',r.account_number,
 'registration_state',r.registration_state,'provider_approval_id',r.provider_approval_id,
 'provider_channel_id',r.provider_channel_id,'requested_at',r.requested_at)
 order by r.requested_at,r.id),'[]'::jsonb) into result
 from dwellio_private.palpluss_routes r join public.properties p on p.id=r.property_id
 join public.organizations o on o.id=r.organization_id where r.status='pending' and r.mode='live';
 return result;
end $$;

-- Durable one-sender claim before any provider POST. No auto-retry: a lost
-- response may mean a channel exists. Review/reconcile must use a provider GET.
create function public.dwellio_v2_begin_channel_registration(p_actor_id uuid,p_route_id uuid,p_evidence text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r dwellio_private.palpluss_routes%rowtype; v_property uuid; existing dwellio_private.palpluss_routes%rowtype;
begin
 perform dwellio_private.require_payment_operator(p_actor_id);
 if coalesce(length(trim(p_evidence)),0) not between 4 and 200 then raise exception 'Independent verification reference required' using errcode='PT400'; end if;
 select property_id into v_property from dwellio_private.palpluss_routes where id=p_route_id and mode='live';
 if not found then raise exception 'Destination unavailable' using errcode='PT404'; end if;
 perform 1 from public.properties where id=v_property and status='active' and deleted_at is null for update;
 if not found then raise exception 'Property unavailable' using errcode='PT409'; end if;
 select * into r from dwellio_private.palpluss_routes where id=p_route_id for update;
 if r.status<>'pending' or r.registration_state<>'awaiting_verification' then raise exception 'Registration already started or closed' using errcode='PT409'; end if;
 perform pg_advisory_xact_lock(hashtextextended('palpluss-destination:'||r.destination_type||':'||r.shortcode||':'||coalesce(r.account_number,''),0));
 if exists(select 1 from dwellio_private.palpluss_routes x where x.id<>r.id and x.mode='live'
  and x.destination_type=r.destination_type and x.shortcode=r.shortcode and x.account_number is not distinct from r.account_number
  and (x.status='approved' and x.organization_id<>r.organization_id or x.status='pending' and x.registration_state in ('registering','provider_pending','needs_review','registered')))
 then raise exception 'Destination already assigned or registration unresolved' using errcode='PT409'; end if;
 select * into existing from dwellio_private.palpluss_routes x where x.organization_id=r.organization_id and x.status='approved' and x.mode='live'
  and x.destination_type=r.destination_type and x.shortcode=r.shortcode and x.account_number is not distinct from r.account_number limit 1;
 update dwellio_private.palpluss_routes set registration_state='registering',reviewed_by=p_actor_id,verification_reference=trim(p_evidence),
  provider_channel_id=existing.provider_channel_id,provider_account_id=existing.provider_account_id
  where id=r.id;
 insert into public.audit_logs(organization_id,actor_id,entity_type,entity_id,action)
 values(r.organization_id,p_actor_id,'payment_destination',r.id,'palpluss_registration_started');
 return jsonb_build_object('route_id',r.id,'type',r.destination_type,'shortcode',r.shortcode,'account_number',r.account_number,
  'reuse_channel_id',existing.provider_channel_id,'reuse_account_id',existing.provider_account_id);
end $$;
create function public.dwellio_v2_channel_review_snapshot(p_actor_id uuid,p_route_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare r dwellio_private.palpluss_routes%rowtype;
begin
 perform dwellio_private.require_payment_operator(p_actor_id);
 select * into r from dwellio_private.palpluss_routes where id=p_route_id and mode='live' and status='pending';
 if not found or r.registration_state not in ('registering','provider_pending','needs_review','registered') or r.verification_reference is null
 then raise exception 'Registration has not been independently verified' using errcode='PT409'; end if;
 return jsonb_build_object('route_id',r.id,'type',r.destination_type,'shortcode',r.shortcode,'account_number',r.account_number,
 'provider_channel_id',r.provider_channel_id,'provider_account_id',r.provider_account_id,'registration_state',r.registration_state);
end $$;
create function public.dwellio_v2_channel_registration_outcome(p_actor_id uuid,p_route_id uuid,p_state text,p_approval_id uuid default null,
 p_channel_id uuid default null,p_provider_id uuid default null,p_type text default null,p_shortcode text default null,p_account text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r dwellio_private.palpluss_routes%rowtype;
begin
 perform dwellio_private.require_payment_operator(p_actor_id);
 select * into r from dwellio_private.palpluss_routes where id=p_route_id and mode='live' and status='pending' for update;
 if not found or r.registration_state not in ('registering','provider_pending','needs_review','registered') then raise exception 'No registration in progress' using errcode='PT409'; end if;
 if p_state='registered' then
  if p_channel_id is null or p_provider_id is null or p_type is distinct from r.destination_type or p_shortcode is distinct from r.shortcode
    or p_account is distinct from r.account_number or (r.provider_channel_id is not null and r.provider_channel_id<>p_channel_id)
  then raise exception 'Provider channel does not match verified request' using errcode='PT400'; end if;
  update dwellio_private.palpluss_routes set registration_state='registered',provider_channel_id=p_channel_id,provider_account_id=p_provider_id
   where id=r.id;
 elsif p_state in ('provider_pending','needs_review') and r.registration_state<>'registered' then
  if p_state='provider_pending' and p_approval_id is null then raise exception 'Approval ID required' using errcode='PT400'; end if;
  update dwellio_private.palpluss_routes set registration_state=p_state,provider_approval_id=coalesce(p_approval_id,provider_approval_id) where id=r.id;
 else raise exception 'Invalid registration state transition' using errcode='PT409'; end if;
 insert into public.audit_logs(organization_id,actor_id,entity_type,entity_id,action)
 values(r.organization_id,p_actor_id,'payment_destination',r.id,'palpluss_registration_'||p_state);
 return jsonb_build_object('route_id',r.id,'registration_state',p_state);
end $$;
create function public.dwellio_v2_activate_registered_channel(p_actor_id uuid,p_route_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r dwellio_private.palpluss_routes%rowtype;
begin
 perform dwellio_private.require_payment_operator(p_actor_id);
 select * into r from dwellio_private.palpluss_routes where id=p_route_id and mode='live' and status='pending' and registration_state='registered';
 if not found then raise exception 'Channel registration is not verified' using errcode='PT409'; end if;
 return public.dwellio_v2_approve_palpluss_route(r.id,r.provider_channel_id,r.provider_account_id,r.destination_type,r.shortcode,r.account_number,r.verification_reference);
end $$;
create function public.dwellio_v2_reject_payment_destination(p_actor_id uuid,p_route_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r dwellio_private.palpluss_routes%rowtype;
begin
 perform dwellio_private.require_payment_operator(p_actor_id);
 update dwellio_private.palpluss_routes set registration_state='rejected',status='disabled',disabled_at=now(),reviewed_by=p_actor_id
 where id=p_route_id and mode='live' and status='pending' and registration_state='awaiting_verification' returning * into r;
 if not found then raise exception 'Only an unregistered request can be rejected' using errcode='PT409'; end if;
 insert into public.audit_logs(organization_id,actor_id,entity_type,entity_id,action) values(r.organization_id,p_actor_id,'payment_destination',r.id,'palpluss_request_rejected');
 return jsonb_build_object('route_id',r.id,'status','rejected');
end $$;

-- All external wrappers are service-role-only; the edge derives actor from a
-- verified Supabase Auth JWT. Old approve remains service-only, never public.
do $$ declare f record; begin
 for f in select p.oid::regprocedure as fn from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where (n.nspname='public' and p.proname in ('dwellio_v2_payment_ops_access','dwellio_v2_landlord_payment_routes',
 'dwellio_v2_submit_payment_destination','dwellio_v2_assign_payment_destination','dwellio_v2_payment_ops_queue','dwellio_v2_begin_channel_registration',
 'dwellio_v2_channel_review_snapshot','dwellio_v2_channel_registration_outcome','dwellio_v2_activate_registered_channel','dwellio_v2_reject_payment_destination'))
 or (n.nspname='dwellio_private' and p.proname in ('require_payment_operator','require_payment_owner'))
 loop execute format('revoke all on function %s from public,anon,authenticated',f.fn);
 execute format('grant execute on function %s to service_role',f.fn); end loop;
end $$;
commit;
