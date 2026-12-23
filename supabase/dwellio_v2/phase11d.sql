-- Landlord subscription checkout. The same snapshot supplies the amount to
-- display, latest attempt and readiness. Reads never create or resend an STK.
begin;
create index subscription_attempts_latest_idx on dwellio_private.subscription_payment_attempts(invoice_id,created_at desc,id desc);
create index subscription_webhook_review_idx on dwellio_private.subscription_webhook_inbox(transaction_id) where review_reason is not null;

create function public.dwellio_v2_subscription_checkout_view(p_actor_id uuid,p_org uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare catalog jsonb; invoice jsonb; a dwellio_private.subscription_payment_attempts%rowtype;
 due numeric; state text; attempt jsonb; ready boolean;
begin
 catalog:=public.dwellio_v2_subscription_catalog(p_actor_id,p_org);
 invoice:=coalesce(nullif(catalog#>'{account,current_period}','null'::jsonb),catalog#>'{account,latest_invoice}');
 if invoice->>'id' is null then return catalog||jsonb_build_object('checkout',null); end if;
 due:=(invoice->>'amount')::numeric-(invoice->>'paid')::numeric;
 select * into a from dwellio_private.subscription_payment_attempts
 where invoice_id=(invoice->>'id')::uuid and organization_id=p_org
 order by created_at desc,id desc limit 1;
 if found then attempt:=dwellio_private.subscription_attempt_public(a); end if;
 select exists(select 1 from dwellio_private.subscription_checkout_settings where singleton
   and initial_invoice_enabled and subscription_payment_enabled and settlement_actor_id is not null)
  and exists(select 1 from dwellio_private.meridian_subscription_destinations where active) into ready;
 state:=case
  when a.status='needs_review' or exists(select 1 from dwellio_private.subscription_webhook_inbox e
   where e.transaction_id=a.provider_transaction_id and e.review_reason is not null) then 'review'
  when a.status in ('reserved','submitting','pending') then 'pending'
  when due=0 then 'paid'
  when a.status='confirmed' then 'review'
  when (invoice->>'period_start')::date<>(now() at time zone 'Africa/Nairobi')::date then 'period_review'
  when due<1 or due>150000 or due<>trunc(due) then 'amount_review'
  when not ready then 'disabled'
  when a.status='rejected' then 'retry'
  else 'ready' end;
 return catalog||jsonb_build_object('checkout',jsonb_build_object('invoice_id',invoice->>'id',
  'outstanding',due,'state',state,'attempt',attempt));
end $$;

-- Reserve and claim together. Only the transaction which wins the claim
-- receives a private dispatch snapshot. Every replay returns a safe status.
create function public.dwellio_v2_subscription_start_checkout(p_actor_id uuid,p_org uuid,p_invoice uuid,p_phone text,p_request_key uuid,p_expected_due integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare snapshot jsonb; reservation jsonb; claimed jsonb; prior dwellio_private.subscription_payment_attempts%rowtype;
 sid uuid;
begin
 perform dwellio_private.require_payment_owner(p_actor_id,p_org);
 select s.subscription_id into sid from dwellio_private.meridian_subscription_accounts s
 join meridian_billing.subscription_invoices i on i.subscription_id=s.subscription_id
 where s.organization_id=p_org and i.id=p_invoice;
 if not found then raise exception 'Invoice unavailable' using errcode='PT404'; end if;
 perform 1 from dwellio_private.subscription_checkout_settings where singleton and initial_invoice_enabled
  and subscription_payment_enabled and settlement_actor_id is not null for share;
 if not found then raise exception 'Checkout unavailable' using errcode='PT503'; end if;
 update meridian_billing.subscriptions set revision=revision+1 where id=sid;
 select * into prior from dwellio_private.subscription_payment_attempts where organization_id=p_org and request_key=p_request_key;
 if found then
  if (prior.invoice_id,prior.phone_number,prior.amount,prior.requested_by) is distinct from (p_invoice,p_phone,p_expected_due,p_actor_id)
  then raise exception 'Request conflict' using errcode='PT409'; end if;
  return jsonb_build_object('attempt',dwellio_private.subscription_attempt_public(prior),'claim',null);
 end if;
 snapshot:=public.dwellio_v2_subscription_checkout_view(p_actor_id,p_org)->'checkout';
 if snapshot->>'invoice_id' is distinct from p_invoice::text or coalesce(snapshot->>'state','') not in ('ready','retry')
  or (snapshot->>'outstanding')::numeric is distinct from p_expected_due::numeric then
  raise exception 'Payment details have changed' using errcode='PT409';
 end if;
 if not dwellio_private.admit_attempt('subscription-stk:org:'||p_org,5,interval '10 minutes')
  or not dwellio_private.admit_attempt('subscription-stk:actor:'||p_actor_id,5,interval '10 minutes') then
  raise exception 'Too many requests' using errcode='PT429';
 end if;
 reservation:=public.dwellio_v2_subscription_reserve_payment(p_actor_id,p_org,p_invoice,p_phone,p_request_key);
 if (reservation->>'amount')::integer is distinct from p_expected_due then raise exception 'Balance changed' using errcode='PT409'; end if;
 claimed:=public.dwellio_v2_subscription_claim_payment(p_actor_id,(reservation->>'attempt_id')::uuid);
 if claimed is null then raise exception 'Checkout changed' using errcode='PT409'; end if;
 return jsonb_build_object('attempt',reservation||jsonb_build_object('status','submitting'),'claim',claimed);
end $$;
revoke all on function public.dwellio_v2_subscription_checkout_view(uuid,uuid),
 public.dwellio_v2_subscription_start_checkout(uuid,uuid,uuid,text,uuid,integer) from public,anon,authenticated;
grant execute on function public.dwellio_v2_subscription_checkout_view(uuid,uuid),
 public.dwellio_v2_subscription_start_checkout(uuid,uuid,uuid,text,uuid,integer) to service_role;
commit;
