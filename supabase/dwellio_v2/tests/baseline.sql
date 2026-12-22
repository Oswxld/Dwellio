-- Synthetic PostgreSQL fixture, reconstructed from the audited Dwellio schema (no live records).
-- auth.users/auth.uid/auth.role and the membership helper are simulated for the test runtime.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
create table auth.users(id uuid primary key, email text);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
create function auth.role() returns text language sql stable as $$ select nullif(current_setting('request.jwt.claim.role',true),'') $$;
grant usage on schema auth to anon,authenticated,service_role;
grant execute on function auth.uid(),auth.role() to anon,authenticated,service_role;
create type public.bill_draft_status as enum ('draft', 'reviewed', 'approved', 'cancelled');
create type public.billing_context as enum ('normal', 'move_in', 'move_out', 'renewal');
create type public.billing_cycle_status as enum ('draft', 'collecting_readings', 'reviewing', 'ready_to_invoice', 'invoiced', 'sent', 'closed');
create type public.charge_type as enum ('rent', 'utility', 'service', 'adjustment', 'damage', 'other');
create type public.delivery_channel as enum ('in_app', 'sms', 'email');
create type public.delivery_status as enum ('pending', 'sent', 'delivered', 'failed');
create type public.deposit_status as enum ('held', 'partially_applied', 'fully_applied', 'refunded', 'closed');
create type public.deposit_transaction_type as enum ('received', 'deduction', 'refund', 'reversal', 'adjustment');
create type public.inspection_status as enum ('pending', 'completed', 'cancelled');
create type public.invoice_line_type as enum ('rent', 'utility', 'service', 'carried_forward', 'adjustment', 'damage', 'deposit_deduction', 'credit', 'other');
create type public.invoice_status as enum ('issued', 'partially_paid', 'paid', 'overdue', 'void');
create type public.invoice_type as enum ('regular', 'move_out', 'final_move_out', 'renewal', 'adjustment');
create type public.lease_renewal_status as enum ('pending', 'accepted', 'declined', 'cancelled', 'expired');
create type public.lease_status as enum ('draft', 'pending_acceptance', 'active', 'expired', 'terminated', 'declined', 'pending_confirmation', 'not_moved_in_yet', 'notice_given');
create type public.member_status as enum ('invited', 'active', 'suspended', 'removed');
create type public.meter_event_type as enum ('installed', 'replaced', 'retired', 'reconnected');
create type public.meter_reading_source as enum ('manual', 'imported', 'estimated');
create type public.meter_reading_status as enum ('active', 'corrected', 'void');
create type public.meter_status as enum ('active', 'retired');
create type public.organization_status as enum ('active', 'suspended', 'deleted');
create type public.payment_method as enum ('mpesa', 'bank', 'cash', 'card', 'other');
create type public.payment_status as enum ('pending', 'completed', 'failed', 'reversed');
create type public.profile_status as enum ('active', 'suspended', 'deleted');
create type public.property_status as enum ('active', 'inactive', 'under_maintenance', 'deleted');
create type public.service_applicability as enum ('mandatory', 'optional', 'off');
create type public.service_billing_method as enum ('fixed', 'usage');
create type public.subscription_status as enum ('active', 'cancelled');
create type public.tenant_identification_type as enum ('national_id', 'passport', 'other');
create type public.tenant_status as enum ('active', 'inactive', 'deleted');
create type public.unit_status as enum ('vacant', 'occupied', 'reserved', 'under_maintenance', 'unavailable', 'deleted');
create table public.account_adjustments (id uuid default gen_random_uuid() not null, tenant_id uuid not null, bill_draft_id uuid, type text not null, amount numeric(12,2) not null, reason text not null, status text default 'active'::text not null, created_by uuid, created_at timestamp with time zone default now() not null);
create table public.audit_logs (id uuid default gen_random_uuid() not null, organization_id uuid not null, actor_id uuid, entity_type text not null, entity_id uuid not null, action text not null, old_values jsonb, new_values jsonb, metadata jsonb, created_at timestamp with time zone default now() not null);
create table public.bill_drafts (id uuid default gen_random_uuid() not null, billing_cycle_id uuid not null, lease_id uuid not null, unit_id uuid not null, tenant_id uuid not null, billing_context billing_context default 'normal'::billing_context not null, current_charges numeric(12,2) default 0 not null, previous_balance numeric(12,2) default 0 not null, total_payable numeric(12,2) default 0 not null, status bill_draft_status default 'draft'::bill_draft_status not null, created_at timestamp with time zone default now() not null, updated_at timestamp with time zone default now() not null, phone text);
create table public.billing_cycles (id uuid default gen_random_uuid() not null, property_id uuid not null, period_start date not null, period_end date not null, status billing_cycle_status default 'draft'::billing_cycle_status not null, created_by uuid, created_at timestamp with time zone default now() not null, updated_at timestamp with time zone default now() not null);
create table public.billing_services (id uuid default gen_random_uuid() not null, property_id uuid not null, name text not null, billing_method service_billing_method not null, applicability service_applicability default 'mandatory'::service_applicability not null, is_active boolean default true not null, created_at timestamp with time zone default now() not null, updated_at timestamp with time zone default now() not null);
create table public.buildings (id uuid default gen_random_uuid() not null, property_id uuid not null, name text not null, sort_order integer default 0 not null, created_at timestamp with time zone default now() not null, updated_at timestamp with time zone default now() not null, deleted_at timestamp with time zone);
create table public.deposit_allocations (id uuid default gen_random_uuid() not null, security_deposit_id uuid not null, invoice_id uuid not null, amount numeric(12,2) not null, allocated_at timestamp with time zone default now() not null, created_at timestamp with time zone default now() not null);
create table public.deposit_transactions (id uuid default gen_random_uuid() not null, security_deposit_id uuid not null, transaction_type deposit_transaction_type not null, amount numeric(12,2) not null, description text not null, invoice_id uuid, actor_id uuid, created_at timestamp with time zone default now() not null);
create table public.floors (id uuid default gen_random_uuid() not null, building_id uuid not null, name text not null, floor_number integer not null, sort_order integer default 0 not null, created_at timestamp with time zone default now() not null, updated_at timestamp with time zone default now() not null, deleted_at timestamp with time zone);
create table public.invoice_line_sources (id uuid default gen_random_uuid() not null, invoice_line_id uuid not null, source_invoice_id uuid not null, amount numeric(12,2) not null, created_at timestamp with time zone default now() not null);
create table public.invoice_lines (id uuid default gen_random_uuid() not null, invoice_id uuid not null, line_type invoice_line_type not null, service_id uuid, description text not null, quantity numeric(12,3) default 1, unit_rate numeric(12,4), amount numeric(12,2) not null, is_receivable boolean default true not null, created_at timestamp with time zone default now() not null);
create table public.invoices (id uuid default gen_random_uuid() not null, bill_draft_id uuid, lease_id uuid not null, tenant_id uuid not null, unit_id uuid not null, invoice_number text not null, invoice_type invoice_type not null, billing_period_start date not null, billing_period_end date not null, current_charges numeric(12,2) default 0 not null, previous_balance numeric(12,2) default 0 not null, total_payable numeric(12,2) default 0 not null, paid_amount numeric(12,2) default 0 not null, outstanding_amount numeric(12,2) default 0 not null, status invoice_status default 'issued'::invoice_status not null, issued_at timestamp with time zone default now() not null, due_date date, voided_at timestamp with time zone, void_reason text, replaced_by_invoice_id uuid, created_at timestamp with time zone default now() not null, updated_at timestamp with time zone default now() not null, phone text);
create table public.lease_events (id uuid default gen_random_uuid() not null, lease_id uuid not null, event_type text not null, effective_date date not null, actor_id uuid, previous_start_date date, previous_end_date date, previous_notice_date date, previous_status lease_status, new_start_date date, new_end_date date, new_status lease_status, reason text, metadata jsonb, created_at timestamp with time zone default now() not null);
create table public.lease_renewal_requests (id uuid default gen_random_uuid() not null, organization_id uuid not null, lease_id uuid not null, proposed_start_date date not null, proposed_end_date date not null, duration_months smallint not null, proposed_rent_amount numeric(12,2) not null, proposed_deposit_amount numeric(12,2) default 0 not null, status lease_renewal_status default 'pending'::lease_renewal_status not null, requested_by uuid not null, requested_at timestamp with time zone default now() not null, responded_at timestamp with time zone, notes text, created_at timestamp with time zone default now() not null, updated_at timestamp with time zone default now() not null);
create table public.leases (id uuid default gen_random_uuid() not null, organization_id uuid not null, tenant_id uuid not null, unit_id uuid not null, start_date date not null, end_date date not null, rent_amount numeric(12,2) not null, deposit_amount numeric(12,2) default 0 not null, due_day smallint not null, grace_period_days smallint default 0 not null, billing_frequency text default 'monthly'::text not null, status lease_status default 'pending_confirmation'::lease_status not null, accepted_at timestamp with time zone, declined_at timestamp with time zone, terminated_at timestamp with time zone, expired_at timestamp with time zone, created_by uuid not null, accepted_by uuid, notes text, created_at timestamp with time zone default now() not null, updated_at timestamp with time zone default now() not null, deleted_at timestamp with time zone, notice_date date, move_out_date date);
create table public.meter_events (id uuid default gen_random_uuid() not null, meter_id uuid not null, event_type meter_event_type not null, event_date date not null, actor_id uuid, notes text, created_at timestamp with time zone default now() not null);
create table public.meter_readings (id uuid default gen_random_uuid() not null, meter_id uuid not null, reading_date date not null, value numeric(14,3) not null, status meter_reading_status default 'active'::meter_reading_status not null, source meter_reading_source default 'manual'::meter_reading_source not null, recorded_by uuid, recorded_at timestamp with time zone default now() not null, corrects_reading_id uuid, correction_reason text, created_at timestamp with time zone default now() not null, billing_cycle_id uuid, reading_type text default 'opening'::text not null);
create table public.meters (id uuid default gen_random_uuid() not null, unit_id uuid not null, service_id uuid not null, serial_number text not null, status meter_status default 'active'::meter_status not null, installed_at date, retired_at date, created_at timestamp with time zone default now() not null);
create table public.move_out_inspections (id uuid default gen_random_uuid() not null, lease_id uuid not null, unit_id uuid not null, inspected_by uuid, inspection_date timestamp with time zone, status inspection_status default 'pending'::inspection_status not null, notes text, created_at timestamp with time zone default now() not null, updated_at timestamp with time zone default now() not null, tenant_id uuid not null, organization_id uuid not null, completed_at timestamp with time zone);
create table public.mpesa_merchant_confirmations (id uuid default gen_random_uuid() not null, stk_request_id uuid not null, merchant_paybill text not null, account_reference text not null, receipt_number text not null, payer_phone text not null, confirmed_amount numeric(12,2) not null, paid_at timestamp with time zone not null, confirmation_source text not null, external_evidence_reference text not null, evidence_notes text, verified_at timestamp with time zone default now() not null, verified_by_role text default CURRENT_USER not null, created_at timestamp with time zone default now() not null);
create table public.mpesa_property_settings (property_id uuid not null, organization_id uuid not null, paybill_shortcode text not null, setup_status text default 'pending'::text not null, credential_secret_id uuid, submitted_by uuid, submitted_at timestamp with time zone default now() not null, verified_at timestamp with time zone, updated_at timestamp with time zone default now() not null);
create table public.mpesa_stk_requests (id uuid default gen_random_uuid() not null, organization_id uuid not null, property_id uuid not null, tenant_id uuid not null, paybill_shortcode text not null, account_reference text not null, phone_number text not null, amount integer not null, status text default 'initiating'::text not null, callback_token uuid default gen_random_uuid() not null, checkout_request_id text, merchant_request_id text, response_code text, response_description text, callback_result_code integer, callback_result_description text, mpesa_receipt text, callback_payload jsonb, payment_id uuid, created_at timestamp with time zone default now() not null, updated_at timestamp with time zone default now() not null, completed_at timestamp with time zone, verification_status text default 'not_checked'::text not null, verification_error text, stk_query_response_code text, stk_query_result_code integer, stk_query_result_description text, stk_query_payload jsonb, stk_query_checked_at timestamp with time zone);
create table public.organization_members (id uuid default gen_random_uuid() not null, organization_id uuid not null, user_id uuid not null, role text default 'owner'::text not null, status member_status default 'active'::member_status not null, joined_at timestamp with time zone, created_at timestamp with time zone default now() not null);
create table public.organizations (id uuid default gen_random_uuid() not null, name text not null, slug text not null, created_by uuid not null, status organization_status default 'active'::organization_status not null, setup_completed boolean default false not null, created_at timestamp with time zone default now() not null, updated_at timestamp with time zone default now() not null, deleted_at timestamp with time zone);
create table public.payment_allocations (id uuid default gen_random_uuid() not null, payment_id uuid not null, invoice_id uuid not null, amount numeric(12,2) not null, allocated_at timestamp with time zone default now() not null, created_at timestamp with time zone default now() not null);
create table public.payments (id uuid default gen_random_uuid() not null, tenant_id uuid not null, amount numeric(12,2) not null, payment_method payment_method not null, status payment_status default 'pending'::payment_status not null, reference text, paid_at timestamp with time zone, received_at timestamp with time zone default now() not null, notes text, created_at timestamp with time zone default now() not null);
create table public.profiles (id uuid not null, full_name text);
create table public.properties (id uuid default gen_random_uuid() not null, organization_id uuid not null, name text not null, description text, address text, city text, county text, latitude double precision, longitude double precision, status property_status default 'active'::property_status not null, created_at timestamp with time zone default now() not null, updated_at timestamp with time zone default now() not null, deleted_at timestamp with time zone);
create table public.security_deposits (id uuid default gen_random_uuid() not null, lease_id uuid not null, tenant_id uuid not null, amount numeric(12,2) not null, status deposit_status default 'held'::deposit_status not null, received_at timestamp with time zone default now() not null, created_at timestamp with time zone default now() not null, updated_at timestamp with time zone default now() not null);
create table public.tenant_service_subscriptions (id uuid default gen_random_uuid() not null, tenant_id uuid not null, service_id uuid not null, lease_id uuid not null, status subscription_status default 'active'::subscription_status not null, started_at date not null, ended_at date, created_at timestamp with time zone default now() not null);
create table public.tenants (id uuid default gen_random_uuid() not null, organization_id uuid not null, user_id uuid, full_name text not null, email text not null, phone text not null, identification_type tenant_identification_type not null, identification_number text not null, date_of_birth date, status tenant_status default 'active'::tenant_status not null, created_at timestamp with time zone default now() not null, updated_at timestamp with time zone default now() not null, deleted_at timestamp with time zone);
create table public.units (id uuid default gen_random_uuid() not null, floor_id uuid not null, name text not null, "position" integer not null, status unit_status default 'vacant'::unit_status not null, default_rent_amount numeric(12,2), created_at timestamp with time zone default now() not null, updated_at timestamp with time zone default now() not null, deleted_at timestamp with time zone, property_id uuid);
alter table public.account_adjustments add constraint account_adjustments_amount_check CHECK ((amount > (0)::numeric));
alter table public.account_adjustments add constraint account_adjustments_pkey PRIMARY KEY (id);
alter table public.account_adjustments add constraint account_adjustments_status_check CHECK ((status = ANY (ARRAY['active'::text, 'reversed'::text])));
alter table public.account_adjustments add constraint account_adjustments_type_check CHECK ((type = ANY (ARRAY['credit'::text, 'debit'::text])));
alter table public.audit_logs add constraint audit_logs_pkey PRIMARY KEY (id);
alter table public.bill_drafts add constraint bill_drafts_current_charges_check CHECK ((current_charges >= (0)::numeric));
alter table public.bill_drafts add constraint bill_drafts_pkey PRIMARY KEY (id);
alter table public.bill_drafts add constraint bill_drafts_previous_balance_check CHECK ((previous_balance >= (0)::numeric));
alter table public.bill_drafts add constraint bill_drafts_total_payable_check CHECK ((total_payable >= (0)::numeric));
alter table public.billing_cycles add constraint billing_cycles_pkey PRIMARY KEY (id);
alter table public.billing_cycles add constraint billing_cycles_unique_period UNIQUE (property_id, period_start, period_end);
alter table public.billing_cycles add constraint billing_cycles_valid_dates CHECK ((period_end >= period_start));
alter table public.billing_services add constraint billing_services_pkey PRIMARY KEY (id);
alter table public.billing_services add constraint billing_services_unique_name UNIQUE (property_id, name);
alter table public.buildings add constraint buildings_name_check CHECK (((length(TRIM(BOTH FROM name)) >= 1) AND (length(TRIM(BOTH FROM name)) <= 100)));
alter table public.buildings add constraint buildings_pkey PRIMARY KEY (id);
alter table public.deposit_allocations add constraint deposit_allocations_amount_check CHECK ((amount > (0)::numeric));
alter table public.deposit_allocations add constraint deposit_allocations_pkey PRIMARY KEY (id);
alter table public.deposit_transactions add constraint deposit_transactions_amount_check CHECK ((amount > (0)::numeric));
alter table public.deposit_transactions add constraint deposit_transactions_pkey PRIMARY KEY (id);
alter table public.floors add constraint floors_building_id_floor_number_key UNIQUE (building_id, floor_number);
alter table public.floors add constraint floors_name_check CHECK (((length(TRIM(BOTH FROM name)) >= 1) AND (length(TRIM(BOTH FROM name)) <= 100)));
alter table public.floors add constraint floors_pkey PRIMARY KEY (id);
alter table public.invoice_line_sources add constraint invoice_line_sources_amount_check CHECK ((amount > (0)::numeric));
alter table public.invoice_line_sources add constraint invoice_line_sources_invoice_line_id_source_invoice_id_key UNIQUE (invoice_line_id, source_invoice_id);
alter table public.invoice_line_sources add constraint invoice_line_sources_pkey PRIMARY KEY (id);
alter table public.invoice_lines add constraint carried_forward_not_receivable CHECK (((line_type <> 'carried_forward'::invoice_line_type) OR (is_receivable = false)));
alter table public.invoice_lines add constraint invoice_lines_pkey PRIMARY KEY (id);
alter table public.invoice_lines add constraint invoice_lines_valid_amount CHECK ((amount >= (0)::numeric));
alter table public.invoices add constraint invoice_valid_amounts CHECK (((current_charges >= (0)::numeric) AND (previous_balance >= (0)::numeric) AND (total_payable >= (0)::numeric) AND (paid_amount >= (0)::numeric) AND (outstanding_amount >= (0)::numeric)));
alter table public.invoices add constraint invoices_invoice_number_key UNIQUE (invoice_number);
alter table public.invoices add constraint invoices_pkey PRIMARY KEY (id);
alter table public.lease_events add constraint lease_events_pkey PRIMARY KEY (id);
alter table public.lease_renewal_requests add constraint lease_renewal_requests_check CHECK ((proposed_end_date > proposed_start_date));
alter table public.lease_renewal_requests add constraint lease_renewal_requests_duration_months_check CHECK (((duration_months >= 1) AND (duration_months <= 120)));
alter table public.lease_renewal_requests add constraint lease_renewal_requests_pkey PRIMARY KEY (id);
alter table public.lease_renewal_requests add constraint lease_renewal_requests_proposed_deposit_amount_check CHECK ((proposed_deposit_amount >= (0)::numeric));
alter table public.lease_renewal_requests add constraint lease_renewal_requests_proposed_rent_amount_check CHECK ((proposed_rent_amount >= (0)::numeric));
alter table public.leases add constraint leases_billing_frequency_check CHECK ((billing_frequency = ANY (ARRAY['monthly'::text, 'quarterly'::text, 'yearly'::text])));
alter table public.leases add constraint leases_check CHECK ((end_date > start_date));
alter table public.leases add constraint leases_check1 CHECK ((((status = 'active'::lease_status) AND (accepted_at IS NOT NULL)) OR (status <> 'active'::lease_status)));
alter table public.leases add constraint leases_check2 CHECK (((status <> 'declined'::lease_status) OR (declined_at IS NOT NULL)));
alter table public.leases add constraint leases_deposit_amount_check CHECK ((deposit_amount >= (0)::numeric));
alter table public.leases add constraint leases_due_day_check CHECK (((due_day >= 1) AND (due_day <= 31)));
alter table public.leases add constraint leases_grace_period_days_check CHECK (((grace_period_days >= 0) AND (grace_period_days <= 90)));
alter table public.leases add constraint leases_pkey PRIMARY KEY (id);
alter table public.leases add constraint leases_rent_amount_check CHECK ((rent_amount >= (0)::numeric));
alter table public.meter_events add constraint meter_events_pkey PRIMARY KEY (id);
alter table public.meter_readings add constraint meter_readings_meter_cycle_key UNIQUE (meter_id, billing_cycle_id);
alter table public.meter_readings add constraint meter_readings_pkey PRIMARY KEY (id);
alter table public.meter_readings add constraint meter_readings_reading_type_check CHECK ((((reading_type = 'opening'::text) AND (billing_cycle_id IS NULL)) OR ((reading_type = 'periodic'::text) AND (billing_cycle_id IS NOT NULL))));
alter table public.meter_readings add constraint meter_readings_value_check CHECK ((value >= (0)::numeric));
alter table public.meters add constraint meters_pkey PRIMARY KEY (id);
alter table public.move_out_inspections add constraint move_out_inspections_pkey PRIMARY KEY (id);
alter table public.mpesa_merchant_confirmations add constraint mpesa_merchant_confirmations_confirmation_source_check CHECK ((confirmation_source = ANY (ARRAY['merchant_transaction_status'::text, 'merchant_statement'::text])));
alter table public.mpesa_merchant_confirmations add constraint mpesa_merchant_confirmations_confirmed_amount_check CHECK ((confirmed_amount > (0)::numeric));
alter table public.mpesa_merchant_confirmations add constraint mpesa_merchant_confirmations_external_evidence_reference_check CHECK ((length(btrim(external_evidence_reference)) >= 4));
alter table public.mpesa_merchant_confirmations add constraint mpesa_merchant_confirmations_pkey PRIMARY KEY (id);
alter table public.mpesa_merchant_confirmations add constraint mpesa_merchant_confirmations_receipt_number_key UNIQUE (receipt_number);
alter table public.mpesa_merchant_confirmations add constraint mpesa_merchant_confirmations_stk_request_id_key UNIQUE (stk_request_id);
alter table public.mpesa_property_settings add constraint mpesa_property_settings_paybill_shortcode_check CHECK ((paybill_shortcode ~ '^[0-9]{5,7}$'::text));
alter table public.mpesa_property_settings add constraint mpesa_property_settings_pkey PRIMARY KEY (property_id);
alter table public.mpesa_property_settings add constraint mpesa_property_settings_setup_status_check CHECK ((setup_status = ANY (ARRAY['pending'::text, 'sandbox_ready'::text, 'live_ready'::text, 'disabled'::text])));
alter table public.mpesa_stk_requests add constraint mpesa_stk_requests_amount_check CHECK (((amount >= 1) AND (amount <= 150000)));
alter table public.mpesa_stk_requests add constraint mpesa_stk_requests_checkout_request_id_key UNIQUE (checkout_request_id);
alter table public.mpesa_stk_requests add constraint mpesa_stk_requests_mpesa_receipt_key UNIQUE (mpesa_receipt);
alter table public.mpesa_stk_requests add constraint mpesa_stk_requests_phone_number_check CHECK ((phone_number ~ '^254[17][0-9]{8}$'::text));
alter table public.mpesa_stk_requests add constraint mpesa_stk_requests_pkey PRIMARY KEY (id);
alter table public.mpesa_stk_requests add constraint mpesa_stk_requests_status_check CHECK ((status = ANY (ARRAY['initiating'::text, 'awaiting_callback'::text, 'callback_received'::text, 'initiation_failed'::text, 'failed'::text, 'needs_review'::text, 'confirmed'::text])));
alter table public.mpesa_stk_requests add constraint mpesa_stk_verification_status_chk CHECK ((verification_status = ANY (ARRAY['not_checked'::text, 'query_pending'::text, 'query_matched'::text, 'query_failed'::text, 'mismatch'::text, 'unavailable'::text])));
alter table public.organization_members add constraint organization_members_organization_id_user_id_key UNIQUE (organization_id, user_id);
alter table public.organization_members add constraint organization_members_pkey PRIMARY KEY (id);
alter table public.organization_members add constraint organization_members_role_check CHECK ((role = ANY (ARRAY['owner'::text, 'admin'::text, 'manager'::text, 'staff'::text])));
alter table public.organizations add constraint organizations_name_check CHECK (((length(TRIM(BOTH FROM name)) >= 2) AND (length(TRIM(BOTH FROM name)) <= 120)));
alter table public.organizations add constraint organizations_pkey PRIMARY KEY (id);
alter table public.organizations add constraint organizations_slug_check CHECK ((slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'::text));
alter table public.organizations add constraint organizations_slug_key UNIQUE (slug);
alter table public.payment_allocations add constraint payment_allocations_amount_check CHECK ((amount > (0)::numeric));
alter table public.payment_allocations add constraint payment_allocations_pkey PRIMARY KEY (id);
alter table public.payments add constraint payments_amount_check CHECK ((amount > (0)::numeric));
alter table public.payments add constraint payments_pkey PRIMARY KEY (id);
alter table public.profiles add constraint profiles_pkey PRIMARY KEY (id);
alter table public.properties add constraint properties_name_check CHECK (((length(TRIM(BOTH FROM name)) >= 1) AND (length(TRIM(BOTH FROM name)) <= 150)));
alter table public.properties add constraint properties_pkey PRIMARY KEY (id);
alter table public.security_deposits add constraint security_deposits_amount_check CHECK ((amount >= (0)::numeric));
alter table public.security_deposits add constraint security_deposits_lease_id_key UNIQUE (lease_id);
alter table public.security_deposits add constraint security_deposits_pkey PRIMARY KEY (id);
alter table public.tenant_service_subscriptions add constraint subscriptions_valid_dates CHECK (((ended_at IS NULL) OR (ended_at >= started_at)));
alter table public.tenant_service_subscriptions add constraint tenant_service_subscriptions_pkey PRIMARY KEY (id);
alter table public.tenants add constraint tenants_email_check CHECK (((length(TRIM(BOTH FROM email)) >= 3) AND (length(TRIM(BOTH FROM email)) <= 320)));
alter table public.tenants add constraint tenants_full_name_check CHECK (((length(TRIM(BOTH FROM full_name)) >= 2) AND (length(TRIM(BOTH FROM full_name)) <= 150)));
alter table public.tenants add constraint tenants_identification_number_check CHECK (((length(TRIM(BOTH FROM identification_number)) >= 2) AND (length(TRIM(BOTH FROM identification_number)) <= 80)));
alter table public.tenants add constraint tenants_phone_check CHECK (((length(TRIM(BOTH FROM phone)) >= 7) AND (length(TRIM(BOTH FROM phone)) <= 30)));
alter table public.tenants add constraint tenants_pkey PRIMARY KEY (id);
alter table public.units add constraint units_floor_id_name_key UNIQUE (floor_id, name);
alter table public.units add constraint units_floor_id_position_key UNIQUE (floor_id, "position");
alter table public.units add constraint units_name_check CHECK (((length(TRIM(BOTH FROM name)) >= 1) AND (length(TRIM(BOTH FROM name)) <= 100)));
alter table public.units add constraint units_pkey PRIMARY KEY (id);
alter table public.units add constraint units_position_check CHECK (("position" >= 0));
alter table public.account_adjustments add constraint account_adjustments_bill_draft_id_fkey FOREIGN KEY (bill_draft_id) REFERENCES bill_drafts(id);
alter table public.account_adjustments add constraint account_adjustments_created_by_fkey FOREIGN KEY (created_by) REFERENCES profiles(id) ON DELETE SET NULL;
alter table public.account_adjustments add constraint account_adjustments_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES profiles(id) ON DELETE RESTRICT;
alter table public.audit_logs add constraint audit_logs_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES profiles(id) ON DELETE SET NULL;
alter table public.audit_logs add constraint audit_logs_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
alter table public.bill_drafts add constraint bill_drafts_billing_cycle_id_fkey FOREIGN KEY (billing_cycle_id) REFERENCES billing_cycles(id) ON DELETE CASCADE;
alter table public.bill_drafts add constraint bill_drafts_lease_id_fkey FOREIGN KEY (lease_id) REFERENCES leases(id) ON DELETE RESTRICT;
alter table public.bill_drafts add constraint bill_drafts_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id);
alter table public.bill_drafts add constraint bill_drafts_unit_id_fkey FOREIGN KEY (unit_id) REFERENCES units(id) ON DELETE RESTRICT;
alter table public.billing_cycles add constraint billing_cycles_created_by_fkey FOREIGN KEY (created_by) REFERENCES profiles(id) ON DELETE SET NULL;
alter table public.billing_cycles add constraint billing_cycles_property_id_fkey FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE CASCADE;
alter table public.billing_services add constraint billing_services_property_id_fkey FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE CASCADE;
alter table public.buildings add constraint buildings_property_id_fkey FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE CASCADE;
alter table public.deposit_allocations add constraint deposit_allocations_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE RESTRICT;
alter table public.deposit_allocations add constraint deposit_allocations_security_deposit_id_fkey FOREIGN KEY (security_deposit_id) REFERENCES security_deposits(id) ON DELETE RESTRICT;
alter table public.deposit_transactions add constraint deposit_transactions_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES profiles(id) ON DELETE SET NULL;
alter table public.deposit_transactions add constraint deposit_transactions_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE RESTRICT;
alter table public.deposit_transactions add constraint deposit_transactions_security_deposit_id_fkey FOREIGN KEY (security_deposit_id) REFERENCES security_deposits(id) ON DELETE RESTRICT;
alter table public.floors add constraint floors_building_id_fkey FOREIGN KEY (building_id) REFERENCES buildings(id) ON DELETE CASCADE;
alter table public.invoice_line_sources add constraint invoice_line_sources_invoice_line_id_fkey FOREIGN KEY (invoice_line_id) REFERENCES invoice_lines(id) ON DELETE CASCADE;
alter table public.invoice_line_sources add constraint invoice_line_sources_source_invoice_id_fkey FOREIGN KEY (source_invoice_id) REFERENCES invoices(id) ON DELETE RESTRICT;
alter table public.invoice_lines add constraint invoice_lines_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE CASCADE;
alter table public.invoice_lines add constraint invoice_lines_service_id_fkey FOREIGN KEY (service_id) REFERENCES billing_services(id) ON DELETE RESTRICT;
alter table public.invoices add constraint invoices_bill_draft_id_fkey FOREIGN KEY (bill_draft_id) REFERENCES bill_drafts(id) ON DELETE RESTRICT;
alter table public.invoices add constraint invoices_lease_id_fkey FOREIGN KEY (lease_id) REFERENCES leases(id) ON DELETE RESTRICT;
alter table public.invoices add constraint invoices_replaced_by_invoice_id_fkey FOREIGN KEY (replaced_by_invoice_id) REFERENCES invoices(id) ON DELETE RESTRICT;
alter table public.invoices add constraint invoices_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id);
alter table public.invoices add constraint invoices_unit_id_fkey FOREIGN KEY (unit_id) REFERENCES units(id) ON DELETE RESTRICT;
alter table public.lease_events add constraint lease_events_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES profiles(id) ON DELETE SET NULL;
alter table public.lease_events add constraint lease_events_lease_id_fkey FOREIGN KEY (lease_id) REFERENCES leases(id) ON DELETE CASCADE;
alter table public.lease_renewal_requests add constraint lease_renewal_requests_lease_id_fkey FOREIGN KEY (lease_id) REFERENCES leases(id) ON DELETE RESTRICT;
alter table public.lease_renewal_requests add constraint lease_renewal_requests_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
alter table public.lease_renewal_requests add constraint lease_renewal_requests_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES auth.users(id);
alter table public.leases add constraint leases_accepted_by_fkey FOREIGN KEY (accepted_by) REFERENCES auth.users(id);
alter table public.leases add constraint leases_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id);
alter table public.leases add constraint leases_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
alter table public.leases add constraint leases_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE RESTRICT;
alter table public.leases add constraint leases_unit_id_fkey FOREIGN KEY (unit_id) REFERENCES units(id) ON DELETE RESTRICT;
alter table public.meter_events add constraint meter_events_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES profiles(id) ON DELETE SET NULL;
alter table public.meter_events add constraint meter_events_meter_id_fkey FOREIGN KEY (meter_id) REFERENCES meters(id) ON DELETE CASCADE;
alter table public.meter_readings add constraint meter_readings_billing_cycle_id_fkey FOREIGN KEY (billing_cycle_id) REFERENCES billing_cycles(id) ON DELETE RESTRICT;
alter table public.meter_readings add constraint meter_readings_corrects_reading_id_fkey FOREIGN KEY (corrects_reading_id) REFERENCES meter_readings(id) ON DELETE RESTRICT;
alter table public.meter_readings add constraint meter_readings_meter_id_fkey FOREIGN KEY (meter_id) REFERENCES meters(id) ON DELETE RESTRICT;
alter table public.meter_readings add constraint meter_readings_recorded_by_fkey FOREIGN KEY (recorded_by) REFERENCES profiles(id) ON DELETE SET NULL;
alter table public.meters add constraint meters_service_id_fkey FOREIGN KEY (service_id) REFERENCES billing_services(id) ON DELETE RESTRICT;
alter table public.meters add constraint meters_unit_id_fkey FOREIGN KEY (unit_id) REFERENCES units(id) ON DELETE RESTRICT;
alter table public.move_out_inspections add constraint move_out_inspections_lease_id_fkey FOREIGN KEY (lease_id) REFERENCES leases(id) ON DELETE RESTRICT;
alter table public.move_out_inspections add constraint move_out_inspections_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id);
alter table public.move_out_inspections add constraint move_out_inspections_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id);
alter table public.move_out_inspections add constraint move_out_inspections_unit_id_fkey FOREIGN KEY (unit_id) REFERENCES units(id) ON DELETE RESTRICT;
alter table public.mpesa_merchant_confirmations add constraint mpesa_merchant_confirmations_stk_request_id_fkey FOREIGN KEY (stk_request_id) REFERENCES mpesa_stk_requests(id) ON DELETE RESTRICT;
alter table public.mpesa_property_settings add constraint mpesa_property_settings_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
alter table public.mpesa_property_settings add constraint mpesa_property_settings_property_id_fkey FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE CASCADE;
alter table public.mpesa_property_settings add constraint mpesa_property_settings_submitted_by_fkey FOREIGN KEY (submitted_by) REFERENCES auth.users(id);
alter table public.mpesa_stk_requests add constraint mpesa_stk_payment_id_fk FOREIGN KEY (payment_id) REFERENCES payments(id) ON DELETE RESTRICT;
alter table public.mpesa_stk_requests add constraint mpesa_stk_requests_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id);
alter table public.mpesa_stk_requests add constraint mpesa_stk_requests_property_id_fkey FOREIGN KEY (property_id) REFERENCES properties(id);
alter table public.mpesa_stk_requests add constraint mpesa_stk_requests_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES tenants(id);
alter table public.organization_members add constraint organization_members_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
alter table public.organization_members add constraint organization_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;
alter table public.payment_allocations add constraint payment_allocations_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE RESTRICT;
alter table public.payment_allocations add constraint payment_allocations_payment_id_fkey FOREIGN KEY (payment_id) REFERENCES payments(id) ON DELETE RESTRICT;
alter table public.payments add constraint payments_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES profiles(id) ON DELETE RESTRICT;
alter table public.profiles add constraint profiles_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.properties add constraint properties_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
alter table public.security_deposits add constraint security_deposits_lease_id_fkey FOREIGN KEY (lease_id) REFERENCES leases(id) ON DELETE RESTRICT;
alter table public.security_deposits add constraint security_deposits_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES profiles(id) ON DELETE RESTRICT;
alter table public.tenant_service_subscriptions add constraint tenant_service_subscriptions_lease_id_fkey FOREIGN KEY (lease_id) REFERENCES leases(id) ON DELETE RESTRICT;
alter table public.tenant_service_subscriptions add constraint tenant_service_subscriptions_service_id_fkey FOREIGN KEY (service_id) REFERENCES billing_services(id) ON DELETE RESTRICT;
alter table public.tenant_service_subscriptions add constraint tenant_service_subscriptions_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES profiles(id) ON DELETE RESTRICT;
alter table public.tenants add constraint tenants_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE;
alter table public.units add constraint units_floor_id_fkey FOREIGN KEY (floor_id) REFERENCES floors(id) ON DELETE CASCADE;
alter table public.units add constraint units_property_id_fkey FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE CASCADE;
create function public.is_org_member(p_organization_id uuid) returns boolean language sql stable security definer set search_path = '' as $$
 select exists(select 1 from public.organization_members m where m.organization_id=p_organization_id and m.user_id=auth.uid() and m.status='active')
$$;
set check_function_bodies = off;
CREATE OR REPLACE FUNCTION public.allocate_completed_payment_on_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF NEW.status::text <> 'completed' THEN RETURN NEW; END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD.status::text = 'completed' THEN
      RETURN NEW;
    END IF;
  END IF;

  -- Serialize concurrent completed payment allocations for this tenant.
  PERFORM pg_advisory_xact_lock(
    hashtextextended('dwellio-payments:' || NEW.tenant_id::text, 0)
  );
  PERFORM public.auto_allocate_payment(NEW.id);
  RETURN NEW;
END;
$function$;
CREATE OR REPLACE FUNCTION public.allocate_payment(p_payment_id uuid, p_invoice_id uuid, p_amount numeric)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_payment_amount numeric;
    v_allocated numeric;
    v_invoice_outstanding numeric;
    v_tenant_id uuid;
    v_invoice_tenant_id uuid;
    v_allocation_id uuid;
begin

    if p_amount <= 0 then
        raise exception 'Allocation amount must be greater than zero';
    end if;

    select
        amount,
        tenant_id
    into
        v_payment_amount,
        v_tenant_id
    from payments
    where id = p_payment_id
      and status = 'completed'
    for update;

    if not found then
        raise exception 'Completed payment not found';
    end if;

    select
        tenant_id,
        outstanding_amount
    into
        v_invoice_tenant_id,
        v_invoice_outstanding
    from invoices
    where id = p_invoice_id
      and status <> 'void'
    for update;

    if not found then
        raise exception 'Invoice not found or void';
    end if;

    if v_tenant_id <> v_invoice_tenant_id then
        raise exception 'Payment and invoice belong to different tenants';
    end if;

    select coalesce(sum(amount), 0)
    into v_allocated
    from payment_allocations
    where payment_id = p_payment_id;

    if v_allocated + p_amount > v_payment_amount then
        raise exception 'Allocation exceeds payment amount';
    end if;

    if p_amount > v_invoice_outstanding then
        raise exception 'Allocation exceeds invoice outstanding balance';
    end if;

    insert into payment_allocations (
        payment_id,
        invoice_id,
        amount
    )
    values (
        p_payment_id,
        p_invoice_id,
        p_amount
    )
    returning id into v_allocation_id;

    perform refresh_invoice_balance(p_invoice_id);

    return v_allocation_id;
end;
$function$;
CREATE OR REPLACE FUNCTION public.apply_deposit_deduction(p_security_deposit_id uuid, p_invoice_id uuid, p_amount numeric, p_description text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_deposit_amount numeric;
    v_already_applied numeric;
    v_remaining numeric;
    v_transaction_id uuid;
begin

    if p_amount <= 0 then
        raise exception 'Deduction must be greater than zero';
    end if;

    select amount
    into v_deposit_amount
    from security_deposits
    where id = p_security_deposit_id
    for update;

    if not found then
        raise exception 'Security deposit not found';
    end if;

    select coalesce(sum(amount), 0)
    into v_already_applied
    from deposit_allocations
    where security_deposit_id = p_security_deposit_id;

    v_remaining := v_deposit_amount - v_already_applied;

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
                then 'fully_applied'
            else
                'partially_applied'
        end,
        updated_at = now()
    where id = p_security_deposit_id;

    perform refresh_invoice_balance(p_invoice_id);

    return v_transaction_id;

end;
$function$;
CREATE OR REPLACE FUNCTION public.auto_allocate_payment(p_payment_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_payment_remaining numeric;
    v_invoice record;
    v_allocation numeric;
    v_count integer := 0;
begin

    select
        p.amount
        - coalesce(sum(pa.amount), 0)
    into v_payment_remaining
    from payments p
    left join payment_allocations pa
        on pa.payment_id = p.id
    where p.id = p_payment_id
      and p.status = 'completed'
    group by p.id;

    if v_payment_remaining is null then
        raise exception 'Completed payment not found';
    end if;

    for v_invoice in

        select
            i.id,
            i.outstanding_amount
        from invoices i
        where i.tenant_id = (
            select tenant_id
            from payments
            where id = p_payment_id
        )
        and i.status <> 'void'
        and i.outstanding_amount > 0
        order by
            i.due_date nulls last,
            i.issued_at,
            i.created_at

    loop

        exit when v_payment_remaining <= 0;

        v_allocation :=
            least(
                v_payment_remaining,
                v_invoice.outstanding_amount
            );

        perform allocate_payment(
            p_payment_id,
            v_invoice.id,
            v_allocation
        );

        v_payment_remaining :=
            v_payment_remaining - v_allocation;

        v_count := v_count + 1;

    end loop;

    return v_count;

end;
$function$;
CREATE OR REPLACE FUNCTION public.calculate_invoice_balance(p_invoice_id uuid)
 RETURNS TABLE(total_receivable numeric, total_paid numeric, total_deposit_applied numeric, total_credits numeric, total_debits numeric, outstanding numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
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
CREATE OR REPLACE FUNCTION public.confirm_lease(p_lease_id uuid)
 RETURNS lease_status
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_lease leases%rowtype;
    v_new_status lease_status;
begin

    select *
    into v_lease
    from leases
    where id = p_lease_id
    for update;

    if not found then
        raise exception 'Lease not found';
    end if;

    if v_lease.status <> 'pending_confirmation' then
        raise exception 'Lease is not awaiting confirmation';
    end if;

    if v_lease.start_date <= current_date then

        v_new_status := 'active';

        update leases
        set
            status = 'active',
            confirmed_at = now()
        where id = p_lease_id;

        update units
        set status = 'occupied'
        where id = v_lease.unit_id;

    else

        v_new_status := 'not_moved_in_yet';

        update leases
        set
            status = 'not_moved_in_yet',
            confirmed_at = now()
        where id = p_lease_id;

        update units
        set status = 'reserved'
        where id = v_lease.unit_id;

    end if;

    insert into lease_events (
        lease_id,
        event_type,
        effective_date,
        actor_id,
        previous_status,
        new_status
    )
    values (
        p_lease_id,
        'confirmed',
        current_date,
        auth.uid(),
        'pending_confirmation',
        v_new_status
    );

    return v_new_status;

end;
$function$;
CREATE OR REPLACE FUNCTION public.enforce_mpesa_settlement_gate()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_items jsonb;
  v_amount text;
  v_phone text;
  v_receipt text;
  v_count integer;
begin
  -- A confirmed transaction's accounting identity cannot be changed,
  -- except filling payment_id exactly once in the existing after trigger.
  if OLD.status = 'confirmed' then
    if NEW.status is distinct from OLD.status
       or NEW.tenant_id is distinct from OLD.tenant_id
       or NEW.organization_id is distinct from OLD.organization_id
       or NEW.property_id is distinct from OLD.property_id
       or NEW.paybill_shortcode is distinct from OLD.paybill_shortcode
       or NEW.account_reference is distinct from OLD.account_reference
       or NEW.phone_number is distinct from OLD.phone_number
       or NEW.amount is distinct from OLD.amount
       or NEW.mpesa_receipt is distinct from OLD.mpesa_receipt
       or NEW.checkout_request_id is distinct from OLD.checkout_request_id
       or NEW.merchant_request_id is distinct from OLD.merchant_request_id
       or (OLD.payment_id is not null
           and NEW.payment_id is distinct from OLD.payment_id)
    then
      raise exception 'Confirmed M-Pesa accounting identity is immutable';
    end if;
    return NEW;
  end if;

  if NEW.status <> 'confirmed' then
    return NEW;
  end if;

  if OLD.status <> 'callback_received'
     or NEW.id is distinct from OLD.id
     or NEW.tenant_id is distinct from OLD.tenant_id
     or NEW.organization_id is distinct from OLD.organization_id
     or NEW.property_id is distinct from OLD.property_id
     or NEW.paybill_shortcode is distinct from OLD.paybill_shortcode
     or NEW.account_reference is distinct from OLD.account_reference
     or NEW.phone_number is distinct from OLD.phone_number
     or NEW.amount is distinct from OLD.amount
     or NEW.checkout_request_id is distinct from OLD.checkout_request_id
     or NEW.merchant_request_id is distinct from OLD.merchant_request_id
     or NEW.mpesa_receipt is distinct from OLD.mpesa_receipt
     or NEW.verification_status <> 'query_matched'
     or OLD.verification_status <> 'query_matched'
     or NEW.callback_result_code is distinct from 0
     or NEW.stk_query_response_code is distinct from '0'
     or NEW.stk_query_result_code is distinct from 0
     or NEW.checkout_request_id is null
     or NEW.merchant_request_id is null
     or NEW.mpesa_receipt is null
     or NEW.payment_id is not null
  then
    raise exception 'STK must have matched callback and Safaricom query evidence';
  end if;

  -- Check the stored RAW callback and status query, not just derived columns.
  if NEW.callback_payload #>> '{Body,stkCallback,CheckoutRequestID}'
       is distinct from NEW.checkout_request_id
     or NEW.callback_payload #>> '{Body,stkCallback,MerchantRequestID}'
       is distinct from NEW.merchant_request_id
     or NEW.callback_payload #>> '{Body,stkCallback,ResultCode}'
       is distinct from '0'
     or NEW.stk_query_payload ->> 'CheckoutRequestID'
       is distinct from NEW.checkout_request_id
     or NEW.stk_query_payload ->> 'MerchantRequestID'
       is distinct from NEW.merchant_request_id
     or NEW.stk_query_payload ->> 'ResponseCode' is distinct from '0'
     or NEW.stk_query_payload ->> 'ResultCode' is distinct from '0'
  then
    raise exception 'Raw Safaricom transaction IDs/result codes do not match';
  end if;

  -- Independent query confirms SUCCESS, but does not return amount or receipt.
  -- Require callback amount/phone/receipt to match the original Dwellio
  -- request so a malformed or contradictory callback cannot book money.
  v_items := NEW.callback_payload #> '{Body,stkCallback,CallbackMetadata,Item}';
  if jsonb_typeof(v_items) is distinct from 'array' then
    raise exception 'Callback payment metadata missing';
  end if;

  select count(*), min(x ->> 'Value') into v_count, v_amount
    from jsonb_array_elements(v_items) x
    where x ->> 'Name' = 'Amount';
  if v_count <> 1 or coalesce(v_amount,'') !~ '^[0-9]+(\.0+)?$'
     or v_amount::numeric is distinct from NEW.amount::numeric
  then raise exception 'Callback amount differs from requested STK amount'; end if;

  select count(*), min(x ->> 'Value') into v_count, v_phone
    from jsonb_array_elements(v_items) x
    where x ->> 'Name' = 'PhoneNumber';
  if v_count <> 1 or v_phone is distinct from NEW.phone_number then
    raise exception 'Callback payer phone differs from requested STK phone';
  end if;

  select count(*), min(x ->> 'Value') into v_count, v_receipt
    from jsonb_array_elements(v_items) x
    where x ->> 'Name' = 'MpesaReceiptNumber';
  if v_count <> 1
     or v_receipt is distinct from NEW.mpesa_receipt
     or coalesce(v_receipt,'') !~ '^[A-Za-z0-9]{5,32}$'
  then raise exception 'Callback receipt missing or inconsistent'; end if;

  if exists (
    select 1 from public.mpesa_stk_requests r
    where r.mpesa_receipt = NEW.mpesa_receipt and r.id <> NEW.id
  ) then
    raise exception 'M-Pesa receipt is already associated with another attempt';
  end if;

  -- The receiving merchant and tenant must belong to the original property.
  if not exists (
    select 1
    from public.properties p
    join public.tenants t on t.organization_id = p.organization_id
    join public.mpesa_property_settings cfg on cfg.property_id = p.id
    where p.id = NEW.property_id
      and p.organization_id = NEW.organization_id
      and t.id = NEW.tenant_id
      and cfg.paybill_shortcode = NEW.paybill_shortcode
      and cfg.setup_status = 'sandbox_ready'
  ) then
    raise exception 'STK PayBill, property, organization or tenant mismatch';
  end if;

  -- Current Dwellio auto_allocate_payment is tenant-wide. Never credit a
  -- payment to another property that may use a different landlord PayBill.
  if exists (
    select 1 from public.invoices i
    join public.bill_drafts bd on bd.id = i.bill_draft_id
    join public.units u on u.id = bd.unit_id
    join public.floors f on f.id = u.floor_id
    join public.buildings b on b.id = f.building_id
    where i.tenant_id = NEW.tenant_id
      and i.status <> 'void'
      and i.outstanding_amount > 0
      and b.property_id <> NEW.property_id
  ) then
    raise exception 'Cross-property arrears require property-scoped allocation';
  end if;

  return NEW;
end;
$function$;
CREATE OR REPLACE FUNCTION public.finalize_query_matched_mpesa_stk(p_stk_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_attempt public.mpesa_stk_requests%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required for automatic M-Pesa settlement';
  end if;

  select * into v_attempt
  from public.mpesa_stk_requests
  where id = p_stk_request_id
  for update;

  if not found then raise exception 'STK attempt not found'; end if;

  if v_attempt.status = 'confirmed' then
    if v_attempt.payment_id is null then
      raise exception 'Confirmed STK has no payment ID; investigate';
    end if;
    return jsonb_build_object('status','already_confirmed',
      'attempt_id',v_attempt.id,'payment_id',v_attempt.payment_id);
  end if;

  if v_attempt.status <> 'callback_received'
     or v_attempt.verification_status <> 'query_matched'
  then
    raise exception 'STK callback and Safaricom query have not both matched';
  end if;

  -- Guard + record_payment trigger + payments auto-allocation trigger all run
  -- in the same PostgreSQL transaction. Any failure rolls everything back.
  update public.mpesa_stk_requests
  set status = 'confirmed', completed_at = now(), updated_at = now()
  where id = p_stk_request_id;

  select * into v_attempt from public.mpesa_stk_requests
  where id = p_stk_request_id;
  if v_attempt.payment_id is null then
    raise exception 'Failed to attach accounting payment to confirmed STK';
  end if;

  return jsonb_build_object('status','confirmed',
    'attempt_id',v_attempt.id,'payment_id',v_attempt.payment_id,
    'receipt',v_attempt.mpesa_receipt);
end;
$function$;
CREATE OR REPLACE FUNCTION public.get_tenant_outstanding_balance(p_tenant_id uuid)
 RETURNS numeric
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_balance numeric;
begin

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

  v_id := public.record_payment(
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
CREATE OR REPLACE FUNCTION public.record_payment(p_tenant_id uuid, p_amount numeric, p_payment_method payment_method, p_reference text DEFAULT NULL::text, p_paid_at timestamp with time zone DEFAULT now(), p_notes text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_payment_id uuid;
begin

    if p_amount <= 0 then
        raise exception 'Payment amount must be greater than zero';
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
CREATE OR REPLACE FUNCTION public.refresh_invoice_balance(p_invoice_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_total numeric;
    v_paid numeric;
    v_deposit numeric;
    v_credit numeric;
    v_debit numeric;
    v_outstanding numeric;
    v_status invoice_status;
begin

    select
        total_receivable,
        total_paid,
        total_deposit_applied,
        total_credits,
        total_debits,
        outstanding
    into
        v_total,
        v_paid,
        v_deposit,
        v_credit,
        v_debit,
        v_outstanding
    from calculate_invoice_balance(p_invoice_id);

    select status
    into v_status
    from invoices
    where id = p_invoice_id
    for update;

    if v_status = 'void' then
        return;
    end if;

    if v_outstanding <= 0 then
        v_status := 'paid';

    elsif v_paid > 0
        or v_deposit > 0
        or v_credit > 0 then

        v_status := 'partially_paid';

    else
        select
            case
                when due_date is not null
                     and due_date < current_date
                then 'overdue'::invoice_status
                else 'issued'::invoice_status
            end
        into v_status
        from invoices
        where id = p_invoice_id;
    end if;

    update invoices
    set
        paid_amount = least(v_paid, v_total),
        outstanding_amount = v_outstanding,
        status = v_status,
        updated_at = now()
    where id = p_invoice_id;

end;
$function$;
CREATE OR REPLACE FUNCTION public.refund_security_deposit(p_security_deposit_id uuid, p_amount numeric, p_description text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
    v_deposit_amount numeric;
    v_deductions numeric;
    v_refunded numeric;
    v_available numeric;
    v_transaction_id uuid;
begin

    if p_amount <= 0 then
        raise exception 'Refund must be greater than zero';
    end if;

    select amount
    into v_deposit_amount
    from security_deposits
    where id = p_security_deposit_id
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
                    and l.tenant_id = auth.uid()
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
          and sd.tenant_id = auth.uid()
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
          and sd.tenant_id = auth.uid()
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
          and i.tenant_id = auth.uid()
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
          and i.tenant_id = auth.uid()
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
          and l.tenant_id = auth.uid()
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
          and l.tenant_id = auth.uid()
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
          and l.tenant_id = auth.uid()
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
          and p.tenant_id = auth.uid()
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
          and l.tenant_id = auth.uid()
          and l.status in (
              'active',
              'notice_given'
          )
    );
$function$;
CREATE OR REPLACE FUNCTION public.void_invoice(p_invoice_id uuid, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin

    if p_reason is null
       or trim(p_reason) = '' then
        raise exception 'Void reason is required';
    end if;

    if exists (
        select 1
        from payment_allocations
        where invoice_id = p_invoice_id
    ) then
        raise exception
            'Invoice has payment allocations and cannot be voided directly';
    end if;

    update invoices
    set
        status = 'void',
        voided_at = now(),
        void_reason = p_reason,
        updated_at = now()
    where id = p_invoice_id
      and status <> 'void';

    if not found then
        raise exception 'Invoice not found or already void';
    end if;

end;
$function$;
set check_function_bodies = on;
create unique index idx_unique_payment_reference on public.payments(reference) where reference is not null;
create trigger trg_allocate_completed_payment after insert or update of status on public.payments for each row execute function public.allocate_completed_payment_on_insert();
create trigger trg_mpesa_settlement_gate before update on public.mpesa_stk_requests for each row execute function public.enforce_mpesa_settlement_gate();
create trigger trg_mpesa_post_confirmed_payment after update of status on public.mpesa_stk_requests for each row
  when (new.status='confirmed' and old.status is distinct from new.status) execute function public.post_confirmed_mpesa_stk_payment();
alter table public.account_adjustments enable row level security;
create policy "tenant views own account adjustments" on public.account_adjustments for select to authenticated using (tenant_id=auth.uid());
alter table public.invoices enable row level security;
create policy "tenant views own invoices" on public.invoices for select to authenticated using (tenant_id=auth.uid());
alter table public.leases enable row level security;
create policy "tenants can view own leases" on public.leases for select to authenticated using (tenant_id=auth.uid());
alter table public.payments enable row level security;
create policy "tenant views own payments" on public.payments for select to authenticated using (tenant_id=auth.uid());
alter table public.security_deposits enable row level security;
create policy "tenant views own deposit" on public.security_deposits for select to authenticated using (tenant_id=auth.uid());
alter table public.tenant_service_subscriptions enable row level security;
create policy "tenant views own subscriptions" on public.tenant_service_subscriptions for select to authenticated using (tenant_id=auth.uid());
