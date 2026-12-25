-- Stitch 17: read-only settlement verification. Apply after phase08a and
-- move_out_invoice_posting_v1.sql. Issuance remains in process_move_out_invoice.
begin;
create or replace function public.preview_move_out_invoice(p_inspection_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  ins record; tenancy record; issued record; source record; deposit record;
  deposit_count integer:=0; held numeric:=0; arrears numeric:=0; charges numeric:=0;
  receivable numeric; paid numeric; allocated numeric; obligations numeric;
  issues jsonb:='[]'::jsonb; scope jsonb;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  select i.* into ins from public.move_out_inspections i where i.id=p_inspection_id;
  if not found then raise exception 'Inspection unavailable' using errcode='42501'; end if;
  select l.* into tenancy from public.leases l where l.id=ins.lease_id and l.deleted_at is null;
  if not found or not exists(select 1 from public.organization_members m
    where m.organization_id=tenancy.organization_id and m.user_id=auth.uid()
      and m.status='active' and m.role in ('owner','admin','manager'))
    then raise exception 'Inspection unavailable' using errcode='42501'; end if;
  if ins.organization_id is distinct from tenancy.organization_id
     or ins.tenant_id is distinct from tenancy.tenant_id or ins.unit_id is distinct from tenancy.unit_id
     or not coalesce(public.move_out_inspection_matches_property(tenancy.id,tenancy.tenant_id,tenancy.unit_id,tenancy.organization_id),false)
     or not exists(select 1 from public.tenants t where t.id=tenancy.tenant_id and t.organization_id=tenancy.organization_id and t.deleted_at is null)
    then raise exception 'Inspection unavailable' using errcode='42501'; end if;
  scope:=jsonb_build_object('inspection_id',ins.id,'lease_id',tenancy.id,'tenant_id',tenancy.tenant_id,'organization_id',tenancy.organization_id);
  -- Resolve existing records before testing current eligibility or balances.
  select s.invoice_id,i.invoice_number,i.issued_at into issued
    from public.move_out_settlements s join public.invoices i on i.id=s.invoice_id
    where s.lease_id=tenancy.id and s.inspection_id=ins.id and i.lease_id=tenancy.id
      and i.tenant_id=tenancy.tenant_id and i.invoice_type::text='move_out' and i.status::text<>'void';
  if found then return scope||jsonb_build_object('status','processed','invoice_id',issued.invoice_id,
      'invoice_number',issued.invoice_number,'issued_at',issued.issued_at); end if;
  if exists(select 1 from public.move_out_settlements s where s.lease_id=tenancy.id)
    or exists(select 1 from public.invoices i where i.lease_id=tenancy.id and i.invoice_type::text='move_out' and i.status::text<>'void')
    then return scope||jsonb_build_object('status','blocked','issues',jsonb_build_array('Existing move-out records require reconciliation. Do not issue another invoice.')); end if;
  if ins.status::text<>'completed' then issues:=issues||jsonb_build_array('Complete the inspection first.'); end if;
  if tenancy.status::text not in ('active','notice_given','expired') then issues:=issues||jsonb_build_array('Lease is not eligible for invoice processing.'); end if;
  if to_regprocedure('public.process_move_out_invoice(uuid)') is null
    or to_regprocedure('public.apply_deposit_deduction(uuid,uuid,numeric,text)') is null
    or to_regprocedure('public.refresh_invoice_balance(uuid)') is null
    or to_regprocedure('public.calculate_invoice_balance(uuid)') is null
    or to_regclass('public.security_deposits') is null or to_regclass('public.deposit_allocations') is null
    then return scope||jsonb_build_object('status','blocked','issues',issues||jsonb_build_array('Ledger or deposit verification is unavailable.')); end if;
  for source in select i.id,i.outstanding_amount from public.invoices i
    where i.tenant_id=tenancy.tenant_id and i.status::text<>'void' and i.outstanding_amount>0
  loop
    select coalesce(sum(il.amount),0) into receivable from public.invoice_lines il where il.invoice_id=source.id and il.is_receivable=true;
    select total_paid into paid from public.calculate_invoice_balance(source.id);
    select coalesce(sum(da.amount),0) into allocated from public.deposit_allocations da where da.invoice_id=source.id;
    if paid is null or abs(source.outstanding_amount-greatest(0,receivable-paid-allocated))>0.01
      then issues:=issues||jsonb_build_array('Outstanding invoices need ledger reconciliation.'); exit; end if;
    arrears:=arrears+source.outstanding_amount;
  end loop;
  for deposit in select sd.id,sd.amount,to_jsonb(sd) raw from public.security_deposits sd
    where to_jsonb(sd)->>'tenant_id'=tenancy.tenant_id::text
      and (to_jsonb(sd)->>'lease_id' is null or to_jsonb(sd)->>'lease_id'=tenancy.id::text)
  loop
    deposit_count:=deposit_count+1;
    held:=deposit.amount;
    if exists(select 1 from public.deposit_allocations da where da.security_deposit_id=deposit.id and da.amount>0)
      then issues:=issues||jsonb_build_array('Security deposit has existing allocations.'); end if;
    if deposit.raw->>'status' is not null and deposit.raw->>'status'<>'held'
      then issues:=issues||jsonb_build_array('Security deposit is not marked as held.'); end if;
  end loop;
  if deposit_count>1 or held is distinct from tenancy.deposit_amount or (deposit_count=0 and tenancy.deposit_amount>0)
    then issues:=issues||jsonb_build_array('Actual held security deposit does not reconcile with the lease.'); end if;
  if held is null or held<0 then issues:=issues||jsonb_build_array('Invalid held deposit.'); end if;
  if jsonb_array_length(issues)>0 then return scope||jsonb_build_object('status','blocked','issues',issues); end if;
  select coalesce(sum(c.amount),0) into charges from public.move_out_inspection_bills c where c.inspection_id=ins.id;
  obligations:=arrears+charges;
  return scope||jsonb_build_object('status','ready','verified_at',now(),'figures',jsonb_build_object(
    'arrears_total',arrears,'inspection_total',charges,'additional_total',0,'deposit_held',held,
    'deposit_applied',least(held,obligations),'tenant_payable',greatest(0,obligations-held),
    'deposit_refundable',greatest(0,held-obligations)));
end $$;
revoke all on function public.preview_move_out_invoice(uuid) from public,anon;
grant execute on function public.preview_move_out_invoice(uuid) to authenticated;
commit;
