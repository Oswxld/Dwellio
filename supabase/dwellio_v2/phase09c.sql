-- Reporting over the existing Meridian usage account, not a new charge ledger.
begin;
create function public.dwellio_v2_usage_account_page(p_actor_id uuid,p_org uuid,p_statement_offset integer default 0,p_receipt_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 perform dwellio_private.require_payment_owner(p_actor_id,p_org);
 if p_statement_offset is null or p_statement_offset not between 0 and 1000000
 or p_receipt_offset is null or p_receipt_offset not between 0 and 1000000 then
  raise exception 'Invalid usage page' using errcode='PT400';
 end if;
 with s as (
  select count(*) statement_count,coalesce(sum(charges),0) charges,coalesce(sum(refunds),0) refunds
  from dwellio_private.usage_statements where organization_id=p_org
 ), r as (
  select count(*) receipt_count,coalesce(sum(amount),0) paid
  from dwellio_private.usage_receipts where organization_id=p_org
 ), totals as (
  select s.*,r.*,charges-refunds-paid balance from s cross join r
 )
 select jsonb_build_object('organization_id',p_org,'currency','KES','balance',t.balance,
 'outstanding',greatest(t.balance,0),'credit',greatest(-t.balance,0),
 'charges',t.charges,'refunds',t.refunds,'paid',t.paid,'statement_count',t.statement_count,'receipt_count',t.receipt_count,
 'statement_offset',p_statement_offset,'receipt_offset',p_receipt_offset,'page_size',20,
 'statements',coalesce((select jsonb_agg(to_jsonb(x) order by x.period_start desc) from
  (select id,period_start,issued_at,charges,refunds,opening_balance,closing_balance
   from dwellio_private.usage_statements where organization_id=p_org order by period_start desc limit 20 offset p_statement_offset)x),'[]'::jsonb),
 'receipts',coalesce((select jsonb_agg(to_jsonb(x) order by x.received_at desc,x.id) from
  (select id,reference,amount,received_at,recorded_at from dwellio_private.usage_receipts
   where organization_id=p_org order by received_at desc,id limit 20 offset p_receipt_offset)x),'[]'::jsonb))
 into result from totals t;
 return result;
end $$;
create index usage_receipts_org_received_idx on dwellio_private.usage_receipts(organization_id,received_at desc,id);
revoke all on function public.dwellio_v2_usage_account_page(uuid,uuid,integer,integer) from public,anon,authenticated;
grant execute on function public.dwellio_v2_usage_account_page(uuid,uuid,integer,integer) to service_role;
commit;
