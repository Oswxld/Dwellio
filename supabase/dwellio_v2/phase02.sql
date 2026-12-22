-- Dwellio V2 / phase 02: tenant identity and financial boundary
-- REVIEW AND TEST ONLY. This script is deliberately outside automatic migrations.
-- Apply in a controlled release together with the compatible tenant-auth/portal changes.
-- Existing tenant records, all profiles/auth.users rows, and unrelated apps are preserved.
-- Financial rows are not silently deleted or guessed: the preflight fails if the four old-id tables gain data.
begin;
set local lock_timeout = '5s';
lock table public.payments, public.security_deposits, public.account_adjustments,
  public.tenant_service_subscriptions in access exclusive mode;
do $preflight$
begin
  if exists(select 1 from public.payments)
     or exists(select 1 from public.security_deposits)
     or exists(select 1 from public.account_adjustments)
     or exists(select 1 from public.tenant_service_subscriptions) then
    raise exception 'V2 identity preflight: legacy financial rows exist; map them explicitly before migration.';
  end if;
end
$preflight$;

-- Preserve the existing optional legacy login link until the Phase 3 cutover.
-- Email is contact information, not a required managed-login identifier.
alter table public.tenants alter column email drop not null;
alter table public.tenants add constraint dwellio_v2_tenant_org_key unique (id, organization_id);
alter table public.leases add constraint dwellio_v2_lease_tenant_key unique (id, tenant_id);
alter table public.leases add constraint dwellio_v2_lease_tenant_org_fk
  foreign key (tenant_id, organization_id) references public.tenants(id, organization_id) on delete restrict;
alter table public.bill_drafts add constraint dwellio_v2_draft_tenant_key unique (id, tenant_id);
alter table public.invoices add constraint dwellio_v2_invoice_tenant_key unique (id, tenant_id);
alter table public.invoices add constraint dwellio_v2_invoice_draft_key unique (id, bill_draft_id);

-- Replace only the tenant references. Retain all administrator/actor references.
alter table public.payments drop constraint payments_tenant_id_fkey,
  add constraint payments_tenant_id_fkey foreign key (tenant_id) references public.tenants(id) on delete restrict;
alter table public.security_deposits drop constraint security_deposits_tenant_id_fkey,
  add constraint security_deposits_tenant_id_fkey foreign key (tenant_id) references public.tenants(id) on delete restrict,
  add constraint dwellio_v2_deposit_lease_tenant_fk foreign key (lease_id, tenant_id) references public.leases(id, tenant_id) on delete restrict;
alter table public.tenant_service_subscriptions drop constraint tenant_service_subscriptions_tenant_id_fkey,
  add constraint tenant_service_subscriptions_tenant_id_fkey foreign key (tenant_id) references public.tenants(id) on delete restrict,
  add constraint dwellio_v2_subscription_lease_tenant_fk foreign key (lease_id, tenant_id) references public.leases(id, tenant_id) on delete restrict;
alter table public.account_adjustments drop constraint account_adjustments_tenant_id_fkey,
  add constraint account_adjustments_tenant_id_fkey foreign key (tenant_id) references public.tenants(id) on delete restrict,
  add constraint dwellio_v2_adjustment_draft_tenant_fk foreign key (bill_draft_id, tenant_id) references public.bill_drafts(id, tenant_id) on delete restrict,
  add column invoice_id uuid,
  add constraint dwellio_v2_adjustment_invoice_tenant_fk foreign key (invoice_id, tenant_id) references public.invoices(id, tenant_id) on delete restrict,
  add constraint dwellio_v2_adjustment_invoice_draft_fk foreign key (invoice_id, bill_draft_id) references public.invoices(id, bill_draft_id) on delete restrict;
create index dwellio_v2_deposits_tenant_idx on public.security_deposits(tenant_id);
create index dwellio_v2_adjustments_tenant_idx on public.account_adjustments(tenant_id);
create index dwellio_v2_adjustments_invoice_idx on public.account_adjustments(invoice_id) where invoice_id is not null;
-- An adjustment linked only to a draft remains draft-only; only an explicitly invoice-linked active adjustment alters invoice balance.

-- Record managed tenant actors without misrepresenting them as Supabase Auth users.
alter table public.leases add column accepted_by_tenant_id uuid references public.tenants(id) on delete restrict,
  add constraint dwellio_v2_accepted_by_tenant_check check (
    accepted_by_tenant_id is null or (accepted_by_tenant_id = tenant_id and accepted_by is null)
  );
alter table public.lease_events add column actor_tenant_id uuid,
  add constraint dwellio_v2_lease_event_actor_fk foreign key (lease_id, actor_tenant_id) references public.leases(id, tenant_id) on delete restrict,
  add constraint dwellio_v2_lease_event_actor_check check (actor_id is null or actor_tenant_id is null);
alter table public.audit_logs add column actor_tenant_id uuid,
  add constraint dwellio_v2_audit_actor_fk foreign key (actor_tenant_id, organization_id) references public.tenants(id, organization_id) on delete restrict,
  add constraint dwellio_v2_audit_actor_check check (actor_id is null or actor_tenant_id is null);
alter table public.lease_renewal_requests alter column requested_by drop not null,
  add column requested_by_tenant_id uuid,
  add constraint dwellio_v2_renewal_actor_fk foreign key (lease_id, requested_by_tenant_id) references public.leases(id, tenant_id) on delete restrict,
  add constraint dwellio_v2_renewal_actor_check check (num_nonnulls(requested_by, requested_by_tenant_id) = 1);

-- Managed credentials and sessions are isolated from the public Data API.
create schema dwellio_private;
revoke all on schema dwellio_private from public, anon, authenticated;
grant usage on schema dwellio_private to service_role;
alter default privileges in schema dwellio_private revoke execute on functions from public;
create table dwellio_private.tenant_credentials (
  tenant_id uuid primary key,
  organization_id uuid not null,
  username text not null check (username ~ '^[a-z0-9][a-z0-9._-]{2,63}$'),
  password_hash text not null check (
    length(password_hash) between 50 and 256 and
    (password_hash like '$argon2id$%' or password_hash ~ '^\$2[aby]\$')
  ),
  is_active boolean not null default true,
  must_change_password boolean not null default true,
  password_changed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(organization_id, username),
  unique(tenant_id, organization_id),
  foreign key(tenant_id, organization_id) references public.tenants(id, organization_id) on delete restrict
);
create table dwellio_private.tenant_sessions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  organization_id uuid not null,
  token_hash bytea not null unique check(octet_length(token_hash) = 32),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  check(expires_at > created_at),
  foreign key(tenant_id, organization_id) references dwellio_private.tenant_credentials(tenant_id, organization_id) on delete cascade
);
create index dwellio_v2_sessions_tenant_idx on dwellio_private.tenant_sessions(tenant_id, expires_at) where revoked_at is null;
alter table dwellio_private.tenant_credentials enable row level security;
alter table dwellio_private.tenant_sessions enable row level security;
revoke all on all tables in schema dwellio_private from public, anon, authenticated;
grant select, insert, update, delete on dwellio_private.tenant_credentials, dwellio_private.tenant_sessions to service_role;

-- Transitional reads for existing, explicitly linked Auth tenants. Never compare a tenant UUID with auth.uid().
-- New managed tenants use scoped server endpoints in Phase 3, not this helper.
create or replace function public.dwellio_legacy_tenant_owns(p_tenant_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and exists (
    select 1 from public.tenants t
    where t.id=p_tenant_id and t.user_id=auth.uid() and t.deleted_at is null and t.status='active'
  )
$$;
revoke all on function public.dwellio_legacy_tenant_owns(uuid) from public, anon, authenticated;
grant execute on function public.dwellio_legacy_tenant_owns(uuid) to authenticated;

create or replace function dwellio_private.can_manage_tenant(p_tenant_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and exists(
    select 1 from public.tenants t
    join public.organization_members om on om.organization_id=t.organization_id
    join public.organizations o on o.id=t.organization_id
    where t.id=p_tenant_id and t.deleted_at is null and o.deleted_at is null
      and om.user_id=auth.uid() and om.status='active' and om.role in ('owner','admin','manager')
  )
$$;
create or replace function dwellio_private.can_read_tenant(p_tenant_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.dwellio_legacy_tenant_owns(p_tenant_id) or (
    auth.uid() is not null and exists(
      select 1 from public.tenants t join public.organization_members om on om.organization_id=t.organization_id
      join public.organizations o on o.id=t.organization_id
      where t.id=p_tenant_id and t.deleted_at is null and o.deleted_at is null
        and om.user_id=auth.uid() and om.status='active' and om.role in ('owner','admin','manager','staff')
    )
  )
$$;
revoke all on function dwellio_private.can_manage_tenant(uuid), dwellio_private.can_read_tenant(uuid) from public, anon, authenticated;

-- The previously exposed renewal table is read-only for organization members until
-- the managed tenant renewal endpoint is introduced. All writes must use guarded RPCs.
alter table public.lease_renewal_requests enable row level security;
revoke all on public.lease_renewal_requests from public, anon, authenticated;
grant select on public.lease_renewal_requests to authenticated;
create policy dwellio_v2_renewal_member_read on public.lease_renewal_requests
  for select to authenticated using (
    public.is_org_member(organization_id) and exists (
      select 1 from public.leases l where l.id=lease_id and l.organization_id=lease_renewal_requests.organization_id
    )
  );

-- Repair the old direct tenant-id policies; keep other admin policies intact.
alter policy "tenant views own account adjustments" on public.account_adjustments
  using (public.dwellio_legacy_tenant_owns(tenant_id));
alter policy "tenant views own invoices" on public.invoices
  using (public.dwellio_legacy_tenant_owns(tenant_id));
alter policy "tenants can view own leases" on public.leases
  using (public.dwellio_legacy_tenant_owns(tenant_id));
alter policy "tenant views own payments" on public.payments
  using (public.dwellio_legacy_tenant_owns(tenant_id));
alter policy "tenant views own deposit" on public.security_deposits
  using (public.dwellio_legacy_tenant_owns(tenant_id));
alter policy "tenant views own subscriptions" on public.tenant_service_subscriptions
  using (public.dwellio_legacy_tenant_owns(tenant_id));


CREATE OR REPLACE FUNCTION public.rls_authorized_can_view_meter_event(p_meter_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
    select exists (
        select 1
        from public.meters m
        where m.id = p_meter_id
          and (
              exists (
                  select 1
                  from public.units u

                  join public.properties p
                    on p.id = u.property_id

                  join public.organization_members om
                    on om.organization_id = p.organization_id

                  where u.id = m.unit_id
                    and om.user_id = auth.uid()
                    and om.status = 'active'
                    and om.role in (
                        'owner',
                        'admin',
                        'manager',
                        'staff'
                    )
              )

              or

              exists (
                  select 1
                  from public.leases l
                  where l.unit_id = m.unit_id
                    and public.dwellio_legacy_tenant_owns(l.tenant_id)
              )
          )
    );
$function$;

CREATE OR REPLACE FUNCTION public.rls_tenant_can_view_deposit_allocation(p_security_deposit_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
    select exists (
        select 1
        from public.security_deposits sd
        where sd.id = p_security_deposit_id
          and public.dwellio_legacy_tenant_owns(sd.tenant_id)
    );
$function$;

CREATE OR REPLACE FUNCTION public.rls_tenant_can_view_deposit_transaction(p_security_deposit_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
    select exists (
        select 1
        from public.security_deposits sd
        where sd.id = p_security_deposit_id
          and public.dwellio_legacy_tenant_owns(sd.tenant_id)
    );
$function$;

CREATE OR REPLACE FUNCTION public.rls_tenant_can_view_invoice_line(p_invoice_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
    select exists (
        select 1
        from public.invoices i
        where i.id = p_invoice_id
          and public.dwellio_legacy_tenant_owns(i.tenant_id)
    );
$function$;

CREATE OR REPLACE FUNCTION public.rls_tenant_can_view_invoice_line_source(p_invoice_line_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
    select exists (
        select 1

        from public.invoice_lines il

        join public.invoices i
          on i.id = il.invoice_id

        where il.id = p_invoice_line_id
          and public.dwellio_legacy_tenant_owns(i.tenant_id)
    );
$function$;

CREATE OR REPLACE FUNCTION public.rls_tenant_can_view_lease_event(p_lease_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
    select exists (
        select 1
        from public.leases l
        where l.id = p_lease_id
          and public.dwellio_legacy_tenant_owns(l.tenant_id)
    );
$function$;

CREATE OR REPLACE FUNCTION public.rls_tenant_can_view_meter_reading(p_meter_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
    select exists (
        select 1
        from public.meters m

        join public.leases l
          on l.unit_id = m.unit_id

        where m.id = p_meter_id
          and public.dwellio_legacy_tenant_owns(l.tenant_id)
    );
$function$;

CREATE OR REPLACE FUNCTION public.rls_tenant_can_view_move_out_inspection(p_lease_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
    select exists (
        select 1
        from public.leases l
        where l.id = p_lease_id
          and public.dwellio_legacy_tenant_owns(l.tenant_id)
    );
$function$;

CREATE OR REPLACE FUNCTION public.rls_tenant_can_view_payment_allocation(p_payment_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
    select exists (
        select 1
        from public.payments p
        where p.id = p_payment_id
          and public.dwellio_legacy_tenant_owns(p.tenant_id)
    );
$function$;

CREATE OR REPLACE FUNCTION public.rls_tenant_can_view_unit_meter(p_unit_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
    select exists (
        select 1
        from public.leases l
        where l.unit_id = p_unit_id
          and public.dwellio_legacy_tenant_owns(l.tenant_id)
          and l.status in (
              'active',
              'notice_given'
          )
    );
$function$;

-- Atomic payment posting. Only the verified provider callback or a scoped manager wrapper can call this core.

CREATE OR REPLACE FUNCTION dwellio_private.record_payment_internal(p_tenant_id uuid, p_amount numeric, p_payment_method payment_method, p_reference text DEFAULT NULL::text, p_paid_at timestamp with time zone DEFAULT now(), p_notes text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
    v_payment_id uuid;
begin

    if p_amount is null or p_amount <= 0 then
        raise exception 'Payment amount must be greater than zero';
    end if;

    if not exists (select 1 from public.tenants t where t.id=p_tenant_id and t.deleted_at is null) then
        raise exception 'Tenant not available';
    end if;

    if p_reference is not null
       and exists (
           select 1
           from payments
           where reference = p_reference
       ) then
        raise exception 'Payment reference already exists';
    end if;

    insert into payments (
        tenant_id,
        amount,
        payment_method,
        status,
        reference,
        paid_at,
        received_at,
        notes
    )
    values (
        p_tenant_id,
        p_amount,
        p_payment_method,
        'completed',
        p_reference,
        p_paid_at,
        now(),
        p_notes
    )
    returning id into v_payment_id;

    return v_payment_id;

end;
$function$;

revoke all on function dwellio_private.record_payment_internal(uuid,numeric,public.payment_method,text,timestamptz,text) from public, anon, authenticated;
grant execute on function dwellio_private.record_payment_internal(uuid,numeric,public.payment_method,text,timestamptz,text) to service_role;

create or replace function public.record_payment(
  p_tenant_id uuid, p_amount numeric, p_payment_method public.payment_method,
  p_reference text default null, p_paid_at timestamptz default now(), p_notes text default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_payment_id uuid;
begin
  if not dwellio_private.can_manage_tenant(p_tenant_id) then
    raise exception 'Not authorized to record payment' using errcode='42501';
  end if;
  v_payment_id := dwellio_private.record_payment_internal(p_tenant_id,p_amount,p_payment_method,p_reference,p_paid_at,p_notes);
  insert into public.audit_logs(organization_id,actor_id,entity_type,entity_id,action,metadata)
  select organization_id,auth.uid(),'payment',v_payment_id,'manual_payment_recorded',
    jsonb_build_object('amount',p_amount,'method',p_payment_method)
  from public.tenants where id=p_tenant_id;
  return v_payment_id;
end
$$;
revoke all on function public.record_payment(uuid,numeric,public.payment_method,text,timestamptz,text) from public, anon, authenticated;
grant execute on function public.record_payment(uuid,numeric,public.payment_method,text,timestamptz,text) to authenticated;


CREATE OR REPLACE FUNCTION public.post_confirmed_mpesa_stk_payment()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_id uuid;
  v_method text;
begin
  if NEW.status <> 'confirmed' or OLD.status = 'confirmed' then
    return NEW;
  end if;
  if NEW.payment_id is not null then
    raise exception 'STK attempt already has payment ID';
  end if;

  select e.enumlabel into v_method
  from pg_enum e
  join pg_type t on t.oid = e.enumtypid
  join pg_namespace n on n.oid = t.typnamespace
  where n.nspname = 'public'
    and t.typname = 'payment_method'
    and e.enumlabel in ('mpesa','m_pesa')
  order by case when e.enumlabel = 'mpesa' then 0 else 1 end
  limit 1;
  if v_method is null then
    raise exception 'The payment_method enum needs an mpesa or m_pesa value';
  end if;

  v_id := dwellio_private.record_payment_internal(
    NEW.tenant_id,
    NEW.amount::numeric,
    v_method::public.payment_method,
    NEW.mpesa_receipt,
    now(),
    format('V1 STK Query verified; PayBill %s; unit %s; STK %s',
           NEW.paybill_shortcode, NEW.account_reference, NEW.id)
  );
  if v_id is null then raise exception 'record_payment returned null ID'; end if;

  -- record_payment inserts completed payment -> existing V4 payments
  -- trigger calls auto_allocate_payment() in this same transaction.
  update public.mpesa_stk_requests
  set payment_id = v_id, updated_at = now()
  where id = NEW.id and payment_id is null;
  if not found then
    raise exception 'Could not link payment to STK request';
  end if;

  return NEW;
end;
$function$;

-- Internal ledger primitives still run atomically from existing trigger/function owners.
-- In particular, do not grant browser callers access to allocation or balance mutation.
revoke execute on function public.allocate_payment(uuid,uuid,numeric),
  public.auto_allocate_payment(uuid), public.calculate_invoice_balance(uuid),
  public.refresh_invoice_balance(uuid), public.allocate_completed_payment_on_insert(),
  public.post_confirmed_mpesa_stk_payment()
from public, anon, authenticated;
grant execute on function public.allocate_payment(uuid,uuid,numeric),
  public.auto_allocate_payment(uuid), public.calculate_invoice_balance(uuid),
  public.refresh_invoice_balance(uuid) to service_role;


CREATE OR REPLACE FUNCTION public.calculate_invoice_balance(p_invoice_id uuid)
 RETURNS TABLE(total_receivable numeric, total_paid numeric, total_deposit_applied numeric, total_credits numeric, total_debits numeric, outstanding numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin

    return query

    with receivables as (
        select
            coalesce(sum(amount), 0) as amount
        from invoice_lines
        where invoice_id = p_invoice_id
          and is_receivable = true
    ),

    payments as (
        select
            coalesce(sum(amount), 0) as amount
        from payment_allocations
        where invoice_id = p_invoice_id
    ),

    deposits as (
        select
            coalesce(sum(amount), 0) as amount
        from deposit_allocations
        where invoice_id = p_invoice_id
    ),

    credits as (
        select
            coalesce(sum(amount), 0) as amount
        from account_adjustments
        where invoice_id = p_invoice_id
          and type = 'credit'
          and status = 'active'
    ),

    debits as (
        select
            coalesce(sum(amount), 0) as amount
        from account_adjustments
        where invoice_id = p_invoice_id
          and type = 'debit'
          and status = 'active'
    )

    select
        receivables.amount,
        payments.amount,
        deposits.amount,
        credits.amount,
        debits.amount,

        greatest(
            receivables.amount
            - payments.amount
            - deposits.amount
            - credits.amount
            + debits.amount,
            0
        )

    from receivables, payments, deposits, credits, debits;

end;
$function$;

CREATE OR REPLACE FUNCTION public.get_tenant_outstanding_balance(p_tenant_id uuid)
 RETURNS numeric
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
    v_balance numeric;
begin
    if not dwellio_private.can_read_tenant(p_tenant_id) then
        raise exception 'Not authorized to read tenant balance' using errcode='42501';
    end if;

    select coalesce(
        sum(
            greatest(
                i.outstanding_amount,
                0
            )
        ),
        0
    )
    into v_balance

    from invoices i

    where i.tenant_id = p_tenant_id
      and i.status <> 'void';

    return v_balance;

end;
$function$;

revoke all on function public.get_tenant_outstanding_balance(uuid) from public, anon, authenticated;
grant execute on function public.get_tenant_outstanding_balance(uuid) to authenticated;


CREATE OR REPLACE FUNCTION public.apply_deposit_deduction(p_security_deposit_id uuid, p_invoice_id uuid, p_amount numeric, p_description text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
    v_deposit_amount numeric;
    v_already_applied numeric;
    v_remaining numeric;
    v_transaction_id uuid;
    v_tenant_id uuid;
    v_outstanding numeric;
    v_refunded numeric;
begin

    if p_amount is null or p_amount <= 0 then
        raise exception 'Deduction must be greater than zero';
    end if;

    select amount, tenant_id
    into v_deposit_amount, v_tenant_id
    from security_deposits
    where id = p_security_deposit_id and dwellio_private.can_manage_tenant(tenant_id)
    for update;

    if not found then
        raise exception 'Security deposit not found';
    end if;

    select outstanding_amount into v_outstanding from public.invoices
    where id=p_invoice_id and tenant_id=v_tenant_id and status<>'void' for update;
    if not found or p_amount > v_outstanding then
      raise exception 'Invoice not eligible for this deduction';
    end if;
    select coalesce(sum(amount),0) into v_refunded from public.deposit_transactions
    where security_deposit_id=p_security_deposit_id and transaction_type='refund';

    select coalesce(sum(amount), 0)
    into v_already_applied
    from deposit_allocations
    where security_deposit_id = p_security_deposit_id;

    v_remaining := v_deposit_amount - v_already_applied - v_refunded;

    if p_amount > v_remaining then
        raise exception 'Deduction exceeds remaining deposit';
    end if;

    insert into deposit_transactions (
        security_deposit_id,
        transaction_type,
        amount,
        description,
        invoice_id,
        actor_id
    )
    values (
        p_security_deposit_id,
        'deduction',
        p_amount,
        p_description,
        p_invoice_id,
        auth.uid()
    )
    returning id into v_transaction_id;

    insert into deposit_allocations (
        security_deposit_id,
        invoice_id,
        amount
    )
    values (
        p_security_deposit_id,
        p_invoice_id,
        p_amount
    );

    update security_deposits
    set
        status = case
            when p_amount = v_remaining
                then 'fully_applied'::public.deposit_status
            else
                'partially_applied'::public.deposit_status
        end,
        updated_at = now()
    where id = p_security_deposit_id;

    perform refresh_invoice_balance(p_invoice_id);

    return v_transaction_id;

end;
$function$;

CREATE OR REPLACE FUNCTION public.refund_security_deposit(p_security_deposit_id uuid, p_amount numeric, p_description text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
    v_deposit_amount numeric;
    v_deductions numeric;
    v_refunded numeric;
    v_available numeric;
    v_transaction_id uuid;
begin

    if p_amount is null or p_amount <= 0 then
        raise exception 'Refund must be greater than zero';
    end if;

    select amount
    into v_deposit_amount
    from security_deposits
    where id = p_security_deposit_id and dwellio_private.can_manage_tenant(tenant_id)
    for update;

    if not found then
        raise exception 'Security deposit not found';
    end if;

    select
        coalesce(sum(amount), 0)
    into v_deductions
    from deposit_allocations
    where security_deposit_id = p_security_deposit_id;

    select
        coalesce(
            sum(
                case
                    when transaction_type = 'refund'
                        then amount
                    else 0
                end
            ),
            0
        )
    into v_refunded
    from deposit_transactions
    where security_deposit_id = p_security_deposit_id;

    v_available :=
        v_deposit_amount
        - v_deductions
        - v_refunded;

    if p_amount > v_available then
        raise exception 'Refund exceeds remaining deposit';
    end if;

    insert into deposit_transactions (
        security_deposit_id,
        transaction_type,
        amount,
        description,
        actor_id
    )
    values (
        p_security_deposit_id,
        'refund',
        p_amount,
        p_description,
        auth.uid()
    )
    returning id into v_transaction_id;

    if p_amount = v_available then
        update security_deposits
        set
            status = 'refunded',
            updated_at = now()
        where id = p_security_deposit_id;
    end if;

    return v_transaction_id;

end;
$function$;

revoke all on function public.apply_deposit_deduction(uuid,uuid,numeric,text),
  public.refund_security_deposit(uuid,numeric,text) from public, anon, authenticated;
grant execute on function public.apply_deposit_deduction(uuid,uuid,numeric,text),
  public.refund_security_deposit(uuid,numeric,text) to authenticated;

-- Legacy unguarded void/confirm routines are not part of the current web workflow.
-- Keep the definitions for reference while blocking untrusted direct callers.
revoke execute on function public.void_invoice(uuid,text), public.confirm_lease(uuid) from public, anon, authenticated;

commit;
