-- Phase 11A: explicit plan publication and initial Dwellio subscription invoice.
-- No seed prices, no PalPluss dispatch, no access gate.
begin;
alter table meridian_billing.plan_versions add constraint meridian_plan_version_identity unique(id,product_code,plan_code);
create table meridian_billing.plan_offers (
 product_code text not null,
 plan_code text not null,
 plan_version_id uuid not null,
 available boolean not null,
 updated_by uuid not null references auth.users(id) on delete restrict,
 updated_at timestamptz not null default clock_timestamp(),
 primary key(product_code,plan_code),
 foreign key(plan_version_id,product_code,plan_code) references meridian_billing.plan_versions(id,product_code,plan_code) on delete restrict
);
alter table meridian_billing.plan_offers enable row level security;
revoke all on meridian_billing.plan_offers from public,anon,authenticated,service_role;
-- Owner-only catalogue management until explicit Meridian admin authorization
-- is introduced. Changing an offer never alters the immutable plan version.
create function meridian_billing.set_plan_offer(p_plan uuid,p_available boolean,p_actor uuid)
returns void language plpgsql set search_path='' as $$
declare v meridian_billing.plan_versions%rowtype;
begin
 if p_available is null then raise exception 'Availability is required' using errcode='PT400'; end if;
 select * into v from meridian_billing.plan_versions where id=p_plan;
 if not found then raise exception 'Plan unavailable' using errcode='PT404'; end if;
 if p_available then
  insert into meridian_billing.plan_offers(product_code,plan_code,plan_version_id,available,updated_by)
  values(v.product_code,v.plan_code,v.id,true,p_actor)
  on conflict(product_code,plan_code) do update set plan_version_id=excluded.plan_version_id,
    available=true,updated_by=excluded.updated_by,updated_at=clock_timestamp();
 else
  update meridian_billing.plan_offers set available=false,updated_by=p_actor,updated_at=clock_timestamp()
  where product_code=v.product_code and plan_code=v.plan_code and plan_version_id=v.id;
  if not found then raise exception 'Offer has changed' using errcode='PT409'; end if;
 end if;
end $$;
revoke all on function meridian_billing.set_plan_offer(uuid,boolean,uuid) from public,anon,authenticated,service_role;

-- Independent database gate: even a service-role caller cannot create a
-- subscription invoice until an owner deliberately enables this feature.
create table dwellio_private.subscription_checkout_settings (
 singleton boolean primary key default true check(singleton),
 initial_invoice_enabled boolean not null default false
);
insert into dwellio_private.subscription_checkout_settings(singleton) values(true);
alter table dwellio_private.subscription_checkout_settings enable row level security;
revoke all on dwellio_private.subscription_checkout_settings from public,anon,authenticated,service_role;

create function public.dwellio_v2_subscription_catalog(p_actor_id uuid,p_org uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare acct jsonb; plans jsonb; enabled boolean; today date:=(now() at time zone 'Africa/Nairobi')::date;
begin
 -- Existing adapter checks active owner/admin membership independently.
 acct:=public.dwellio_v2_subscription_account(p_actor_id,p_org);
 select coalesce(jsonb_agg(jsonb_build_object('id',v.id,'plan_code',v.plan_code,'name',v.name,'version',v.version,
  'monthly_amount',v.monthly_amount,'currency',v.currency) order by v.monthly_amount,v.plan_code),'[]'::jsonb)
 into plans from meridian_billing.plan_offers o join meridian_billing.plan_versions v
 on v.id=o.plan_version_id and v.product_code=o.product_code and v.plan_code=o.plan_code
 where o.product_code='dwellio' and o.available;
 select initial_invoice_enabled into enabled from dwellio_private.subscription_checkout_settings where singleton;
 return jsonb_build_object('organization_id',p_org,'account',acct,'plans',plans,
  'invoice_enabled',coalesce(enabled,false),'can_issue_initial_invoice',coalesce(enabled,false)
   and acct->>'latest_invoice' is null and jsonb_array_length(plans)>0,
  'proposed_start',today,'proposed_end',(today+interval '1 month')::date);
end $$;

-- Only the first invoice is created here. Retries return that invoice for
-- the matching plan; never create a second cycle on page reload or retry.
-- Renewal, plan changes and unpaid-invoice resolution are separate flows.
create function public.dwellio_v2_subscription_issue_initial(p_actor_id uuid,p_org uuid,p_plan uuid,p_expected_start date)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s uuid; i meridian_billing.subscription_invoices%rowtype; v_today date:=(now() at time zone 'Africa/Nairobi')::date; result uuid;
begin
 perform dwellio_private.require_payment_owner(p_actor_id,p_org);
 perform 1 from dwellio_private.subscription_checkout_settings where singleton and initial_invoice_enabled for share;
 if not found then raise exception 'Subscription invoice issuance is disabled' using errcode='PT503'; end if;
 -- Contract row serialization ensures exactly one first invoice. Preserve
 -- price/period even when retrying after the catalog changes.
 s:=dwellio_private.ensure_meridian_subscription(p_actor_id,p_org);
 update meridian_billing.subscriptions set revision=revision+1 where id=s;
 select * into i from meridian_billing.subscription_invoices where subscription_id=s order by period_start limit 1;
 if found then
  if i.plan_version_id is distinct from p_plan or i.period_start is distinct from p_expected_start
   then raise exception 'A subscription invoice already exists; refresh account' using errcode='PT409'; end if;
  return jsonb_build_object('invoice_id',i.id,'already_issued',true);
 end if;
 if p_expected_start is distinct from v_today then raise exception 'Billing dates changed; refresh the catalogue' using errcode='PT409'; end if;
 -- Lock offer while issuing; the exact version selected by the customer
 -- must be the active Dwellio offer. Never silently substitute another price.
 perform 1 from meridian_billing.plan_offers where product_code='dwellio' and plan_version_id=p_plan and available for share;
 if not found then raise exception 'Plan offer changed; refresh catalogue' using errcode='PT409'; end if;
 result:=meridian_billing.issue_invoice(s,p_plan,v_today,(v_today+interval '1 month')::date,p_actor_id);
 return jsonb_build_object('invoice_id',result,'already_issued',false);
end $$;
revoke all on function public.dwellio_v2_subscription_catalog(uuid,uuid),
 public.dwellio_v2_subscription_issue_initial(uuid,uuid,uuid,date) from public,anon,authenticated;
grant execute on function public.dwellio_v2_subscription_catalog(uuid,uuid),
 public.dwellio_v2_subscription_issue_initial(uuid,uuid,uuid,date) to service_role;
commit;
