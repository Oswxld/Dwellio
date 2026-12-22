-- Phase 07A: actual service-wallet fees, separate from rent and subscriptions.
-- Apply only after Phase 06C in staging; no collection, invoice or rent writes.
begin;

create table dwellio_private.palpluss_usage_events (
  wallet_entry_id uuid primary key,
  provider_transaction_id uuid,
  entry_type text not null check(length(entry_type) between 1 and 80),
  category text not null check(category in ('charge','refund')),
  direction text not null,
  currency text not null check(currency='KES'),
  amount numeric(14,2) not null check(amount>0 and amount<1000000000000),
  occurred_at timestamptz not null,
  received_at timestamptz not null default now(),
  check ((category='charge' and direction='DEBIT') or (category='refund' and direction='CREDIT'))
);
create index palpluss_usage_transaction_idx on dwellio_private.palpluss_usage_events(provider_transaction_id);
create index palpluss_usage_occurred_idx on dwellio_private.palpluss_usage_events(occurred_at);
alter table dwellio_private.palpluss_usage_events enable row level security;
revoke all on dwellio_private.palpluss_usage_events from public,anon,authenticated,service_role;

-- Every field comes from an authenticated, live, server-side wallet history GET.
-- No caller-provided organization, rent amount, markup or inferred fee.
-- Replays must be byte-equivalent after canonicalization; conflicting IDs fail
-- the entire page rather than silently altering historical financial evidence.
create function public.dwellio_v2_import_usage_page(p_actor_id uuid,p_entries jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare item jsonb; e dwellio_private.palpluss_usage_events%rowtype;
        inserted integer:=0; duplicates integer:=0; affected integer;
        v_id uuid; v_tx uuid; v_amount numeric; v_at timestamptz;
begin
  perform dwellio_private.require_payment_operator(p_actor_id);
  if jsonb_typeof(p_entries) is distinct from 'array' then
    raise exception 'Invalid wallet page' using errcode='PT400';
  end if;
  if jsonb_array_length(p_entries)>100 then raise exception 'Wallet page too large' using errcode='PT400'; end if;
  -- Consistent lock order across overlapping imports.
  for item in select value from jsonb_array_elements(p_entries) order by value->>'id' loop
    if jsonb_typeof(item) is distinct from 'object' or item->>'wallet' is distinct from 'service'
       or item->>'currency' is distinct from 'KES'
       or item->>'id' is null or item->>'createdAt' is null
       or jsonb_typeof(item->'amount') is distinct from 'number'
       or item->>'entryType' is null or length(item->>'entryType') not between 1 and 80
       or not coalesce((item->>'category'='charge' and item->>'direction'='DEBIT')
                      or (item->>'category'='refund' and item->>'direction'='CREDIT'),false)
       or item->>'createdAt' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$'
    then raise exception 'Invalid wallet entry' using errcode='PT400'; end if;
    v_id:=(item->>'id')::uuid; v_tx:=(item->>'transactionId')::uuid;
    v_amount:=(item->>'amount')::numeric; v_at:=(item->>'createdAt')::timestamptz;
    if v_amount<=0 or v_amount>=1000000000000 or v_amount<>round(v_amount,2)
       or v_at>now()+interval '5 minutes' then raise exception 'Invalid wallet amount or date' using errcode='PT400'; end if;
    insert into dwellio_private.palpluss_usage_events(wallet_entry_id,provider_transaction_id,entry_type,category,direction,currency,amount,occurred_at)
    values(v_id,v_tx,item->>'entryType',item->>'category',item->>'direction','KES',v_amount,v_at)
    on conflict(wallet_entry_id) do nothing;
    get diagnostics affected=row_count;
    if affected=1 then inserted:=inserted+1;
    else
      select * into e from dwellio_private.palpluss_usage_events where wallet_entry_id=v_id;
      if (e.provider_transaction_id,e.entry_type,e.category,e.direction,e.currency,e.amount,e.occurred_at)
        is distinct from (v_tx,item->>'entryType',item->>'category',item->>'direction','KES',v_amount,v_at)
      then raise exception 'Wallet entry conflicts with prior evidence' using errcode='PT409'; end if;
      duplicates:=duplicates+1;
    end if;
  end loop;
  return jsonb_build_object('imported',inserted,'duplicates',duplicates);
exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow or numeric_value_out_of_range then
  raise exception 'Invalid wallet evidence' using errcode='PT400';
end $$;

-- Only an exact provider transaction ID already verified by the Dwellio STK
-- workflow can identify a landlord. Never use wallet owner, reference text,
-- phone, amount, route name or user-supplied organization to guess.
-- Unknown charge types, orphan refunds, pending attempts, and excess refunds
-- are held. A later matched charge/verified attempt automatically resolves them.
create view dwellio_private.palpluss_usage_classification as
with totals as (
 select provider_transaction_id,
  sum(amount) filter(where category='charge' and entry_type='STK_FEE') as charges,
  sum(amount) filter(where category='refund') as refunds,
  bool_or(category='charge' and entry_type<>'STK_FEE') as unknown_charge
 from dwellio_private.palpluss_usage_events
 where provider_transaction_id is not null group by provider_transaction_id
)
select e.*,a.id as attempt_id,a.organization_id,a.property_id,
 case
  when a.id is null then 'unmatched'
  when a.mode<>'live' then 'non_live'
  when t.unknown_charge then 'unknown_charge_type'
  when coalesce(t.refunds,0)>coalesce(t.charges,0) then 'refund_without_charge'
  when a.status not in ('confirmed','failed','cancelled','expired') then 'attempt_review'
  else 'attributed'
 end as attribution
from dwellio_private.palpluss_usage_events e
left join dwellio_private.palpluss_attempts a on a.provider_transaction_id=e.provider_transaction_id
left join totals t on t.provider_transaction_id=e.provider_transaction_id;
revoke all on dwellio_private.palpluss_usage_classification from public,anon,authenticated,service_role;

-- Nairobi calendar months, exact numeric math, provisional only. A refund
-- in a later month is a separate credit; never rewrite the earlier charge.
create function public.dwellio_v2_usage_preview(p_actor_id uuid,p_org uuid,p_month date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare start_at timestamptz; end_at timestamptz; result jsonb;
begin
  perform dwellio_private.require_payment_owner(p_actor_id,p_org);
  if p_month is null or not isfinite(p_month) or p_month<date '2000-01-01' or p_month>=date '2200-01-01' or extract(day from p_month)<>1 then raise exception 'Use the first day of a month' using errcode='PT400'; end if;
  start_at:=p_month::timestamp at time zone 'Africa/Nairobi';
  end_at:=(p_month+interval '1 month') at time zone 'Africa/Nairobi';
  select jsonb_build_object('organization_id',p_org,'month',p_month,'currency','KES','provisional',true,
    'charges',coalesce(sum(amount) filter(where attribution='attributed' and category='charge'),0),
    'refunds',coalesce(sum(amount) filter(where attribution='attributed' and category='refund'),0),
    'net',coalesce(sum(case when category='charge' then amount else -amount end) filter(where attribution='attributed'),0),
    'entries',count(*) filter(where attribution='attributed'),
    'held_entries',count(*) filter(where attribution not in ('attributed','non_live')))
    into result from dwellio_private.palpluss_usage_classification
    where organization_id=p_org and occurred_at>=start_at and occurred_at<end_at;
  return result;
end $$;

-- Only Meridian operations may see unresolved wallet evidence globally. A
-- bounded page avoids accidentally publishing other landlords' usage data.
create function public.dwellio_v2_usage_review(p_actor_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare summary jsonb; pending jsonb;
begin
  perform dwellio_private.require_payment_operator(p_actor_id);
  select coalesce(jsonb_object_agg(attribution,n),'{}'::jsonb) into summary
  from (select attribution,count(*) n from dwellio_private.palpluss_usage_classification group by attribution) counts;
  select coalesce(jsonb_agg(to_jsonb(r) order by r.occurred_at desc,r.wallet_entry_id),'[]'::jsonb) into pending
  from (select wallet_entry_id,provider_transaction_id,entry_type,category,amount,currency,occurred_at,attribution
    from dwellio_private.palpluss_usage_classification where attribution not in ('attributed','non_live')
    order by occurred_at desc,wallet_entry_id limit 100) r;
  return jsonb_build_object('counts',summary,'review_entries',pending,'provisional',true);
end $$;

revoke all on function public.dwellio_v2_import_usage_page(uuid,jsonb),
 public.dwellio_v2_usage_preview(uuid,uuid,date),public.dwellio_v2_usage_review(uuid) from public,anon,authenticated;
grant execute on function public.dwellio_v2_import_usage_page(uuid,jsonb),
 public.dwellio_v2_usage_preview(uuid,uuid,date),public.dwellio_v2_usage_review(uuid) to service_role;
commit;
