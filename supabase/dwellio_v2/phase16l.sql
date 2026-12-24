-- Phase 16L: service-only, organisation-scoped availability preflight.
-- Apply after phase04; the atomic onboarding RPC remains the final uniqueness authority.
begin;
create or replace function public.dwellio_v2_admin_username_available(
  p_actor_id uuid, p_organization_id uuid, p_username text
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare v_username text := lower(btrim(p_username));
begin
  perform public.dwellio_v2_admin_onboarding_access(p_actor_id, p_organization_id);
  if v_username is null or v_username !~ '^[a-z0-9][a-z0-9._-]{2,63}$' then
    raise exception using errcode = '22023', message = 'Invalid username';
  end if;
  return jsonb_build_object('available', not exists (
    select 1 from dwellio_private.tenant_credentials
    where organization_id = p_organization_id and username = v_username
  ));
end;
$$;
revoke all on function public.dwellio_v2_admin_username_available(uuid,uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.dwellio_v2_admin_username_available(uuid,uuid,text) to service_role;
commit;
