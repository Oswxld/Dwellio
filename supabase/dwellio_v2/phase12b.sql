-- Organization-specific rollout. No policy row means no restrictions.
begin;
create table dwellio_private.subscription_access_policies (
 organization_id uuid primary key references public.organizations(id) on delete cascade,
 enabled boolean not null default false,
 grace_days integer not null default 7 check(grace_days between 0 and 90)
);
alter table dwellio_private.subscription_access_policies enable row level security;
revoke all on dwellio_private.subscription_access_policies from public,anon,authenticated,service_role;

-- Only paid coverage contributes to the grace deadline. A new unpaid
-- renewal cannot remove existing grace or restart it. End dates are exclusive.
create function dwellio_private.subscription_access(p_org uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare days integer; paid_until date; today date:=(now() at time zone 'Africa/Nairobi')::date;
 state text; pause_on date;
begin
 select grace_days into days from dwellio_private.subscription_access_policies
 where organization_id=p_org and enabled;
 if not found then state:='off';
 else
  select i.period_end into paid_until
  from dwellio_private.meridian_subscription_accounts a
  join meridian_billing.subscription_invoices i on i.subscription_id=a.subscription_id
  where a.organization_id=p_org and i.product_code='dwellio'
   and i.period_start<=today and i.period_end>today-days
   and meridian_billing.invoice_paid(i.id)=i.amount
  order by i.period_end desc limit 1;
  pause_on:=paid_until+days;
  state:=case when today<paid_until then 'active'
              when today<pause_on then 'grace' else 'limited' end;
 end if;
 return jsonb_build_object('state',state,'pause_on',pause_on,'can_create',state<>'limited');
end $$;
revoke all on function dwellio_private.subscription_access(uuid) from public,anon,authenticated,service_role;

-- A member can read the workspace decision without seeing any billing details.
create function public.dwellio_v2_workspace_access(p_org uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare can_manage boolean;
begin
 select bool_or(m.role in ('owner','admin')) into can_manage
 from public.organization_members m join public.organizations o on o.id=m.organization_id
 where m.organization_id=p_org and m.user_id=auth.uid() and m.status='active'
  and m.role in ('owner','admin','manager','staff') and o.status='active' and o.deleted_at is null;
 if can_manage is null then raise exception 'Workspace unavailable' using errcode='PT403'; end if;
 return dwellio_private.subscription_access(p_org)||jsonb_build_object('organization_id',p_org,'can_manage',can_manage);
end $$;
revoke all on function public.dwellio_v2_workspace_access(uuid) from public,anon,authenticated,service_role;
grant execute on function public.dwellio_v2_workspace_access(uuid) to authenticated;

-- Guard underlying writes, including inserts made by SECURITY DEFINER RPCs.
-- Do not intercept rent, move-outs, lease acceptance, corrections or payments.
create function dwellio_private.guard_subscription_creation()
returns trigger language plpgsql security definer set search_path='' as $$
declare org uuid; unit_org uuid;
begin
 if tg_op='UPDATE' and (to_jsonb(new)->tg_argv[0]) is not distinct from (to_jsonb(old)->tg_argv[0])
  and (tg_nargs=1 or (to_jsonb(new)->tg_argv[1]) is not distinct from (to_jsonb(old)->tg_argv[1]))
  and (tg_nargs<3 or (to_jsonb(new)->tg_argv[2]) is not distinct from (to_jsonb(old)->tg_argv[2]))
 then return null; end if;
 if not exists(select 1 from dwellio_private.subscription_access_policies where enabled) then return null; end if;
 if tg_table_name in ('properties','tenants') then org:=new.organization_id;
 elsif tg_table_name='leases' then
  org:=new.organization_id;
  select p.organization_id into unit_org from public.units u join public.floors f on f.id=u.floor_id
   join public.buildings b on b.id=f.building_id join public.properties p on p.id=b.property_id where u.id=new.unit_id;
 elsif tg_table_name in ('buildings','billing_cycles') then
  select organization_id into org from public.properties where id=new.property_id;
 elsif tg_table_name='floors' then
  select p.organization_id into org from public.buildings b join public.properties p on p.id=b.property_id where b.id=new.building_id;
 elsif tg_table_name='units' then
  select p.organization_id into org from public.floors f join public.buildings b on b.id=f.building_id
   join public.properties p on p.id=b.property_id where f.id=new.floor_id;
  if new.property_id is not null then
   select organization_id into unit_org from public.properties where id=new.property_id;
  end if;
 end if;
 if org is null or (unit_org is not null and unit_org<>org) then
  raise exception 'Workspace could not be verified' using errcode='PT409';
 end if;
 if dwellio_private.subscription_access(org)->>'state'='limited' then
  raise exception 'New records are paused. Ask an owner or admin to check the Dwellio subscription.' using errcode='PT402';
 end if;
 return null;
end $$;
revoke all on function dwellio_private.guard_subscription_creation() from public,anon,authenticated,service_role;
create trigger subscription_create_property after insert or update of organization_id on public.properties
 for each row execute function dwellio_private.guard_subscription_creation('organization_id');
create trigger subscription_create_building after insert or update of property_id on public.buildings
 for each row execute function dwellio_private.guard_subscription_creation('property_id');
create trigger subscription_create_floor after insert or update of building_id on public.floors
 for each row execute function dwellio_private.guard_subscription_creation('building_id');
create trigger subscription_create_unit after insert or update of floor_id,property_id on public.units
 for each row execute function dwellio_private.guard_subscription_creation('floor_id','property_id');
create trigger subscription_create_tenant after insert or update of organization_id on public.tenants
 for each row execute function dwellio_private.guard_subscription_creation('organization_id');
create trigger subscription_create_lease after insert or update of organization_id,unit_id,tenant_id on public.leases
 for each row execute function dwellio_private.guard_subscription_creation('organization_id','unit_id','tenant_id');
create trigger subscription_create_cycle after insert or update of property_id on public.billing_cycles
 for each row execute function dwellio_private.guard_subscription_creation('property_id');
commit;
