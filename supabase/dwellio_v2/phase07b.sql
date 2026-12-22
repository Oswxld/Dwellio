-- Phase 07B: reconciliation-gated immutable monthly statements. Stage only.
begin;
create table dwellio_private.usage_scans (
 id uuid primary key default gen_random_uuid(),
 started_by uuid not null references auth.users(id) on delete restrict,
 started_at timestamptz not null default clock_timestamp(),
 completed_at timestamptz,
 state text not null default 'running' check(state in ('running','complete','abandoned')),
 next_cursor text,
 page_count integer not null default 0 check(page_count>=0),
 check((state='complete')=(completed_at is not null)),
 check(state<>'complete' or (next_cursor is null and page_count>0))
);
create unique index usage_one_running_scan on dwellio_private.usage_scans((state)) where state='running';
create table dwellio_private.usage_scan_pages (
 scan_id uuid not null references dwellio_private.usage_scans(id) on delete restrict,
 page_number integer not null check(page_number>0),
 input_cursor text,
 next_cursor text,
 recorded_at timestamptz not null default clock_timestamp(),
 primary key(scan_id,page_number)
);
create unique index usage_scan_cursor_once on dwellio_private.usage_scan_pages(scan_id,input_cursor) where input_cursor is not null;
create table dwellio_private.usage_scan_entries (
 scan_id uuid not null references dwellio_private.usage_scans(id) on delete restrict,
 wallet_entry_id uuid not null references dwellio_private.palpluss_usage_events(wallet_entry_id) on delete restrict,
 primary key(scan_id,wallet_entry_id)
);
create table dwellio_private.usage_statements (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id) on delete restrict,
 period_start date not null check(extract(day from period_start)=1),
 scan_id uuid not null references dwellio_private.usage_scans(id) on delete restrict,
 issued_by uuid not null references auth.users(id) on delete restrict,
 issued_at timestamptz not null default clock_timestamp(),
 verification_reference text not null check(length(trim(verification_reference)) between 4 and 200),
 currency text not null default 'KES' check(currency='KES'),
 charges numeric(18,2) not null check(charges>=0),
 refunds numeric(18,2) not null check(refunds>=0),
 opening_balance numeric(18,2) not null,
 closing_balance numeric(18,2) not null,
 check(closing_balance=opening_balance+charges-refunds),
 unique(organization_id,period_start),
 unique(id,organization_id)
);
create table dwellio_private.usage_statement_lines (
 wallet_entry_id uuid primary key references dwellio_private.palpluss_usage_events(wallet_entry_id) on delete restrict,
 statement_id uuid not null,
 organization_id uuid not null,
 provider_transaction_id uuid not null,
 property_id uuid not null,
 occurred_at timestamptz not null,
 category text not null check(category in ('charge','refund')),
 amount numeric(14,2) not null check(amount>0),
 foreign key(statement_id,organization_id) references dwellio_private.usage_statements(id,organization_id) on delete restrict
);
create index usage_statement_lines_statement_idx on dwellio_private.usage_statement_lines(statement_id,occurred_at,wallet_entry_id);

-- A receipt is not an STK initiation. It records funds independently verified
-- as received by Meridian, never the landlord's tenant rent or a subscription.
create table dwellio_private.usage_receipts (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id) on delete restrict,
 reference text not null unique check(reference ~ '^[A-Z0-9][A-Z0-9._/-]{3,79}$'),
 amount numeric(14,2) not null check(amount>0),
 currency text not null default 'KES' check(currency='KES'),
 received_at timestamptz not null,
 recorded_at timestamptz not null default clock_timestamp(),
 recorded_by uuid not null references auth.users(id) on delete restrict,
 verification_reference text not null check(length(trim(verification_reference)) between 4 and 200)
);
create index usage_receipts_org_idx on dwellio_private.usage_receipts(organization_id,recorded_at desc);
do $$ declare t text; begin
 foreach t in array array['usage_scans','usage_scan_pages','usage_scan_entries','usage_statements','usage_statement_lines','usage_receipts'] loop
  execute format('alter table dwellio_private.%I enable row level security',t);
  execute format('revoke all on dwellio_private.%I from public,anon,authenticated,service_role',t);
 end loop;
end $$;

-- The trusted Edge pulls pages from the fixed live wallet endpoint. The DB
-- records the cursor chain and evidence membership, not client-supplied totals.
create function public.dwellio_v2_usage_scan_begin(p_actor_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s dwellio_private.usage_scans%rowtype;
begin
 perform dwellio_private.require_payment_operator(p_actor_id);
 perform pg_advisory_xact_lock(hashtextextended('dwellio-usage-scan',0));
 update dwellio_private.usage_scans set state='abandoned'
 where state='running' and started_at<clock_timestamp()-interval '24 hours';
 select * into s from dwellio_private.usage_scans where state='running';
 if not found then insert into dwellio_private.usage_scans(started_by) values(p_actor_id) returning * into s; end if;
 return jsonb_build_object('scan_id',s.id,'page_count',s.page_count,'state',s.state);
end $$;
create function public.dwellio_v2_usage_scan_work(p_actor_id uuid,p_scan_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare s dwellio_private.usage_scans%rowtype;
begin
 perform dwellio_private.require_payment_operator(p_actor_id);
 select * into s from dwellio_private.usage_scans where id=p_scan_id and state='running' and started_at>=now()-interval '24 hours';
 if not found then raise exception 'Scan unavailable' using errcode='PT409'; end if;
 return jsonb_build_object('page_count',s.page_count,'cursor',s.next_cursor);
end $$;
create function public.dwellio_v2_usage_scan_record(p_actor_id uuid,p_scan_id uuid,p_page_count integer,p_cursor text,p_next_cursor text,p_entries jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s dwellio_private.usage_scans%rowtype; result jsonb;
begin
 perform dwellio_private.require_payment_operator(p_actor_id);
 perform pg_advisory_xact_lock(hashtextextended('dwellio-usage-scan',0));
 select * into s from dwellio_private.usage_scans where id=p_scan_id and state='running' for update;
 if not found or s.started_at<clock_timestamp()-interval '24 hours' or s.page_count is distinct from p_page_count or s.next_cursor is distinct from p_cursor then
  raise exception 'Scan page is stale' using errcode='PT409';
 end if;
 if p_next_cursor is not null and (length(p_next_cursor) not between 1 and 2048 or p_next_cursor ~ '[[:cntrl:]]'
   or p_next_cursor is not distinct from p_cursor or exists(select 1 from dwellio_private.usage_scan_pages where scan_id=s.id and input_cursor=p_next_cursor)) then
  raise exception 'Invalid or repeated wallet cursor' using errcode='PT409';
 end if;
 result:=public.dwellio_v2_import_usage_page(p_actor_id,p_entries);
 insert into dwellio_private.usage_scan_entries(scan_id,wallet_entry_id)
 select s.id,(value->>'id')::uuid from jsonb_array_elements(p_entries) on conflict do nothing;
 insert into dwellio_private.usage_scan_pages(scan_id,page_number,input_cursor,next_cursor)
 values(s.id,s.page_count+1,p_cursor,p_next_cursor);
 update dwellio_private.usage_scans set page_count=page_count+1,next_cursor=p_next_cursor,
 state=case when p_next_cursor is null then 'complete' else 'running' end,
 completed_at=case when p_next_cursor is null then clock_timestamp() else null end where id=s.id;
 return result||jsonb_build_object('scan_id',s.id,'page_count',s.page_count+1,'state',case when p_next_cursor is null then 'complete' else 'running' end);
end $$;

create function dwellio_private.usage_account_balance(p_org uuid)
returns numeric language sql stable set search_path='' as $$
 select coalesce((select sum(charges-refunds) from dwellio_private.usage_statements where organization_id=p_org),0)
       -coalesce((select sum(amount) from dwellio_private.usage_receipts where organization_id=p_org),0)
$$;

-- All closing and receipt writes serialize per organization. A statement must
-- use a completed recent scan begun after the end of the month. Missing known
-- entries or unresolved evidence prevent issuance. No partial scan can bill.
create function public.dwellio_v2_issue_usage_statement(p_actor_id uuid,p_org uuid,p_month date,p_scan_id uuid,p_verification text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s dwellio_private.usage_scans%rowtype; v dwellio_private.usage_statements%rowtype;
 cutoff timestamptz; last_month date; charges numeric; refunds numeric; opening numeric;
begin
 perform dwellio_private.require_payment_operator(p_actor_id);
 if p_org is null or p_month is null or not isfinite(p_month) or p_month<date '2000-01-01' or p_month>=date '2200-01-01' or extract(day from p_month)<>1
 or coalesce(length(trim(p_verification)),0) not between 4 and 200 then raise exception 'Invalid statement details' using errcode='PT400'; end if;
 cutoff:=(p_month+interval '1 month') at time zone 'Africa/Nairobi';
 if cutoff>clock_timestamp() then raise exception 'Month is not closed' using errcode='PT409'; end if;
 perform pg_advisory_xact_lock(hashtextextended('dwellio-usage-account:'||p_org::text,0));
 if not exists(select 1 from public.organizations where id=p_org and status='active' and deleted_at is null) then raise exception 'Organization unavailable' using errcode='PT404'; end if;
 select * into v from dwellio_private.usage_statements where organization_id=p_org and period_start=p_month;
 if found then return jsonb_build_object('statement_id',v.id,'already_issued',true); end if;
 select max(period_start) into last_month from dwellio_private.usage_statements where organization_id=p_org;
 if last_month is not null and p_month<>(last_month+interval '1 month')::date then raise exception 'Issue months in order' using errcode='PT409'; end if;
 -- Serialize with concurrent imports and payment-attempt status updates while
 -- building the immutable statement snapshot. No provider calls under locks.
 lock table dwellio_private.palpluss_usage_events in share mode;
 lock table dwellio_private.palpluss_attempts in share mode;
 select * into s from dwellio_private.usage_scans where id=p_scan_id and state='complete';
 if not found or s.started_at<cutoff or s.completed_at<clock_timestamp()-interval '24 hours'
 then raise exception 'A recent complete post-period wallet scan is required' using errcode='PT409'; end if;
 if exists(select 1 from dwellio_private.palpluss_usage_events e where e.occurred_at<cutoff
   and not exists(select 1 from dwellio_private.usage_scan_entries se where se.scan_id=s.id and se.wallet_entry_id=e.wallet_entry_id))
 then raise exception 'Wallet scan does not cover all known period evidence' using errcode='PT409'; end if;
 if exists(select 1 from dwellio_private.palpluss_usage_classification c where c.occurred_at<cutoff
  and (c.attribution='unmatched' or (c.organization_id=p_org and c.attribution not in ('attributed','non_live'))))
 then raise exception 'Unresolved wallet evidence requires reconciliation' using errcode='PT409'; end if;
 -- A later-discovered entry from an older month is billed/credited once on
 -- the next statement with its original provider date, never by editing history.
 select coalesce(sum(c.amount) filter(where c.category='charge'),0),coalesce(sum(c.amount) filter(where c.category='refund'),0)
 into charges,refunds from dwellio_private.palpluss_usage_classification c
 where c.organization_id=p_org and c.attribution='attributed' and c.occurred_at<cutoff
 and not exists(select 1 from dwellio_private.usage_statement_lines l where l.wallet_entry_id=c.wallet_entry_id);
 opening:=dwellio_private.usage_account_balance(p_org);
 insert into dwellio_private.usage_statements(organization_id,period_start,scan_id,issued_by,verification_reference,charges,refunds,opening_balance,closing_balance)
 values(p_org,p_month,s.id,p_actor_id,trim(p_verification),charges,refunds,opening,opening+charges-refunds) returning * into v;
 insert into dwellio_private.usage_statement_lines(wallet_entry_id,statement_id,organization_id,provider_transaction_id,property_id,occurred_at,category,amount)
 select c.wallet_entry_id,v.id,p_org,c.provider_transaction_id,c.property_id,c.occurred_at,c.category,c.amount
 from dwellio_private.palpluss_usage_classification c where c.organization_id=p_org and c.attribution='attributed' and c.occurred_at<cutoff
 and not exists(select 1 from dwellio_private.usage_statement_lines l where l.wallet_entry_id=c.wallet_entry_id);
 return jsonb_build_object('statement_id',v.id,'already_issued',false,'charges',v.charges,'refunds',v.refunds,'closing_balance',v.closing_balance);
end $$;

create function public.dwellio_v2_record_usage_receipt(p_actor_id uuid,p_org uuid,p_reference text,p_amount numeric,p_received_at timestamptz,p_verification text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare ref text:=upper(trim(p_reference)); r dwellio_private.usage_receipts%rowtype;
begin
 perform dwellio_private.require_payment_operator(p_actor_id);
 if p_org is null or ref is null or ref !~ '^[A-Z0-9][A-Z0-9._/-]{3,79}$' or p_amount is null or p_amount<=0 or p_amount>=1000000000000
 or p_amount<>round(p_amount,2) or p_received_at is null or not isfinite(p_received_at)
 or p_received_at>clock_timestamp() or coalesce(length(trim(p_verification)),0) not between 4 and 200
 then raise exception 'Invalid verified receipt' using errcode='PT400'; end if;
 perform pg_advisory_xact_lock(hashtextextended('dwellio-usage-account:'||p_org::text,0));
 perform pg_advisory_xact_lock(hashtextextended('dwellio-usage-receipt:'||ref,0));
 if not exists(select 1 from dwellio_private.usage_statements where organization_id=p_org) then raise exception 'No statement account' using errcode='PT409'; end if;
 -- The verified recipient must be Meridian; reject known tenant rent receipts.
 if exists(select 1 from public.payments where upper(trim(reference))=ref) then raise exception 'Reference belongs to the rent ledger' using errcode='PT409'; end if;
 select * into r from dwellio_private.usage_receipts where reference=ref;
 if found then
  if (r.organization_id,r.amount,r.received_at) is distinct from (p_org,p_amount,p_received_at) then raise exception 'Receipt already assigned' using errcode='PT409'; end if;
  return jsonb_build_object('receipt_id',r.id,'already_recorded',true);
 end if;
 insert into dwellio_private.usage_receipts(organization_id,reference,amount,received_at,recorded_by,verification_reference)
 values(p_org,ref,p_amount,p_received_at,p_actor_id,trim(p_verification)) returning * into r;
 return jsonb_build_object('receipt_id',r.id,'already_recorded',false);
end $$;

create function public.dwellio_v2_usage_account(p_actor_id uuid,p_org uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare balance numeric; statements jsonb; receipts jsonb;
begin
 perform dwellio_private.require_payment_owner(p_actor_id,p_org);
 balance:=dwellio_private.usage_account_balance(p_org);
 select coalesce(jsonb_agg(to_jsonb(s) order by s.period_start desc),'[]'::jsonb) into statements
 from (select id,period_start,issued_at,charges,refunds,opening_balance,closing_balance from dwellio_private.usage_statements
 where organization_id=p_org order by period_start desc limit 36) s;
 select coalesce(jsonb_agg(to_jsonb(r) order by r.recorded_at desc),'[]'::jsonb) into receipts
 from (select id,reference,amount,received_at,recorded_at from dwellio_private.usage_receipts where organization_id=p_org order by recorded_at desc,id limit 100) r;
 return jsonb_build_object('currency','KES','balance',balance,'outstanding',greatest(balance,0),'credit',greatest(-balance,0),
 'statements',statements,'receipts',receipts);
end $$;
-- Limited operator overview for choosing an organization and resuming a scan.
create function public.dwellio_v2_usage_ops_overview(p_actor_id uuid,p_search text default '')
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare accounts jsonb; scan jsonb;
begin
 perform dwellio_private.require_payment_operator(p_actor_id);
 if p_search is null or length(p_search)>120 then raise exception 'Invalid search' using errcode='PT400'; end if;
 select coalesce(jsonb_agg(to_jsonb(o) order by o.name,o.id),'[]'::jsonb) into accounts
 from (select id,name,dwellio_private.usage_account_balance(id) as balance
 from public.organizations where status='active' and deleted_at is null and (p_search='' or strpos(lower(name),lower(p_search))>0)
 order by name,id limit 100) o;
 select to_jsonb(s) into scan from (select id,state,started_at,completed_at,page_count from dwellio_private.usage_scans
 where state in ('running','complete') order by started_at desc limit 1) s;
 return jsonb_build_object('accounts',accounts,'scan',scan);
end $$;
create function public.dwellio_v2_usage_statement_detail(p_actor_id uuid,p_org uuid,p_statement_id uuid,p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare s dwellio_private.usage_statements%rowtype; lines jsonb; n bigint;
begin
 perform dwellio_private.require_payment_owner(p_actor_id,p_org);
 if p_offset is null or p_offset<0 or p_offset>1000000 then raise exception 'Invalid offset' using errcode='PT400'; end if;
 select * into s from dwellio_private.usage_statements where id=p_statement_id and organization_id=p_org;
 if not found then raise exception 'Statement unavailable' using errcode='PT404'; end if;
 select count(*) into n from dwellio_private.usage_statement_lines where statement_id=s.id;
 select coalesce(jsonb_agg(to_jsonb(l) order by l.occurred_at,l.wallet_entry_id),'[]'::jsonb) into lines
 from (select wallet_entry_id,property_id,occurred_at,category,amount from dwellio_private.usage_statement_lines
 where statement_id=s.id order by occurred_at,wallet_entry_id limit 100 offset p_offset) l;
 return jsonb_build_object('id',s.id,'period_start',s.period_start,'currency','KES','charges',s.charges,'refunds',s.refunds,
 'opening_balance',s.opening_balance,'closing_balance',s.closing_balance,'lines',lines,'line_count',n);
end $$;
revoke all on function dwellio_private.usage_account_balance(uuid) from public,anon,authenticated,service_role;
do $$ declare f record; begin
 for f in select p.oid::regprocedure as fn from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='public' and p.proname in ('dwellio_v2_usage_scan_begin','dwellio_v2_usage_scan_work',
 'dwellio_v2_usage_scan_record','dwellio_v2_issue_usage_statement','dwellio_v2_record_usage_receipt','dwellio_v2_usage_account','dwellio_v2_usage_statement_detail','dwellio_v2_usage_ops_overview')
 loop execute format('revoke all on function %s from public,anon,authenticated',f.fn);
 execute format('grant execute on function %s to service_role',f.fn); end loop;
end $$;
commit;
