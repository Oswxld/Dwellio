-- Stitch 18: one shared one-segment settlement summary and a read-only,
-- staff-scoped preview. Apply after phase14a. Existing metering and
-- unknown-delivery protections remain authoritative.
begin;
create or replace function dwellio_private.move_out_sms_summary(
 org text,ref text,property text,unit_name text,payable numeric,refundable numeric
) returns text language plpgsql immutable set search_path='' as $$
declare body text; amounts text; safe_ref text;
begin
 amounts:='Payable: KSh '||to_char(payable,'FM999999999999990.00')||'. Refundable deposit: KSh '||to_char(refundable,'FM999999999999990.00')||'.';
 safe_ref:=case when ref ~ '^[A-Za-z0-9./_-]{1,32}$' then ' '||ref else '' end;
 body:=org||': Final statement'||safe_ref||' for '||property||' '||unit_name||' is ready. '||amounts;
 if body is null or length(body)>160 or body !~ '^[A-Za-z0-9 ./,:_-]+$' then
   body:='Dwellio: Final statement'||safe_ref||' is ready. '||amounts;
 end if;
 if length(body)>160 then body:='Dwellio: Final statement ready. '||amounts; end if;
 if body is null or length(body)>160 or body !~ '^[A-Za-z0-9 ./,:_-]+$' then raise exception 'Invalid settlement SMS summary'; end if;
 return body;
end $$;
revoke all on function dwellio_private.move_out_sms_summary(text,text,text,text,numeric,numeric) from public,anon,authenticated,service_role;

create or replace function public.preview_move_out_sms(p_invoice_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v record; normalized text; body text;
begin
 select i.id,i.invoice_number,l.organization_id,t.phone,o.name organization_name,p.name property_name,u.name unit_name,
 s.tenant_payable,s.deposit_refundable into v
 from public.invoices i
 join public.move_out_settlements s on s.invoice_id=i.id
 join public.leases l on l.id=s.lease_id and i.lease_id=l.id
 join public.tenants t on t.id=i.tenant_id and t.id=l.tenant_id and t.organization_id=l.organization_id
 join public.organizations o on o.id=l.organization_id
 join public.units u on u.id=l.unit_id and u.id=i.unit_id
 join public.floors f on f.id=u.floor_id join public.buildings b on b.id=f.building_id
 join public.properties p on p.id=b.property_id and p.organization_id=l.organization_id
 where i.id=p_invoice_id and t.deleted_at is null and o.deleted_at is null and o.status='active' and i.invoice_type::text='move_out' and i.status::text<>'void'
 and exists(select 1 from public.organization_members m where m.organization_id=l.organization_id
    and m.user_id=auth.uid() and m.status='active' and m.role in ('owner','admin','manager'));
 if not found then raise exception 'Final settlement unavailable' using errcode='42501'; end if;
 normalized:=dwellio_private.sms_phone(v.phone);
 body:=dwellio_private.move_out_sms_summary(v.organization_name,v.invoice_number,v.property_name,v.unit_name,v.tenant_payable,v.deposit_refundable);
 return jsonb_build_object('invoice_id',v.id,'organization_id',v.organization_id,'message',body,
  'recipient_mask',case when normalized is null then null else '+254 '||substring(normalized from 5 for 1)||'•• ••• '||right(normalized,3) end,
  'can_send',normalized is not null);
end $$;
revoke all on function public.preview_move_out_sms(uuid) from public,anon;
grant execute on function public.preview_move_out_sms(uuid) to authenticated;

create or replace function public.claim_move_out_sms_delivery(
  p_invoice_id uuid, p_environment text, p_actor_id uuid
) returns jsonb
language plpgsql security definer set search_path = ''
as $claim$
declare
  v record;
  v_message text;
  v_phone text;
  v_claimed uuid;
  v_status text;
begin
  if p_environment not in ('sandbox','production') then
    raise exception 'Unsupported SMS environment';
  end if;
  select i.id, i.invoice_number, i.status::text as invoice_status,
         i.invoice_type::text as invoice_type,
         l.organization_id, o.name as organization_name, t.phone as tenant_phone,
         p.name as property_name, u.name as unit_name,
         s.id as settlement_id, s.arrears_total, s.inspection_total,
         s.additional_total, s.deposit_held, s.deposit_applied,
         s.tenant_payable, s.deposit_refundable
    into v
    from public.invoices i
    join public.move_out_settlements s on s.invoice_id = i.id
    join public.leases l on l.id = s.lease_id and l.id = i.lease_id
    join public.tenants t on t.id = l.tenant_id and t.id = i.tenant_id and t.organization_id=l.organization_id
    join public.organizations o on o.id=l.organization_id and o.deleted_at is null
    join public.units u on u.id = l.unit_id and u.id = i.unit_id
    join public.floors f on f.id = u.floor_id
    join public.buildings b on b.id = f.building_id
    join public.properties p on p.id = b.property_id and p.organization_id = l.organization_id
   where i.id = p_invoice_id
   for update of i;
  if not found then raise exception 'Final move-out settlement not found'; end if;
  if v.invoice_type <> 'move_out' or v.invoice_status = 'void' then
    raise exception 'Only a finalized non-void move-out invoice can be sent';
  end if;
  if not exists (
    select 1 from public.organization_members om
    where om.organization_id = v.organization_id and om.user_id = p_actor_id
      and om.status = 'active' and om.role in ('owner','admin','manager')
  ) then raise exception 'Not authorized to send this move-out statement'; end if;

  v_phone := dwellio_private.sms_phone(v.tenant_phone);
  if v_phone is null then
    return jsonb_build_object('claimed',false,'reason','missing_phone');
  end if;

  v_message:=dwellio_private.move_out_sms_summary(v.organization_name,v.invoice_number,v.property_name,v.unit_name,v.tenant_payable,v.deposit_refundable);
  insert into public.move_out_sms_deliveries(
    invoice_id,phone,message_snapshot,status,environment
  ) values (v.id,v_phone,v_message,'sending',p_environment)
  on conflict(invoice_id) do update
    set phone=excluded.phone,message_snapshot=excluded.message_snapshot,
      status='sending',environment=excluded.environment,
      attempt_count=public.move_out_sms_deliveries.attempt_count+1,
      provider_message_id=null,provider_status=null,provider_cost=null,
      error_message=null,accepted_at=null,attempted_at=now(),updated_at=now()
    where public.move_out_sms_deliveries.status = 'failed'
  returning invoice_id into v_claimed;

  if v_claimed is null then
    select status into v_status from public.move_out_sms_deliveries
      where invoice_id = p_invoice_id;
    return jsonb_build_object('claimed',false,'reason','already_' ||
      coalesce(v_status,'processed'));
  end if;

  return jsonb_build_object(
    'claimed',true,'invoice_id',v.id,'phone',v_phone,'message',v_message
  );
end;
$claim$;
-- Do not grant direct claim access: only the existing metered wrapper can claim.
revoke execute on function public.claim_move_out_sms_delivery(uuid,text,uuid) from public,anon,authenticated,service_role;
commit;
