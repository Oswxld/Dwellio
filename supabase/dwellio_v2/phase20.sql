-- Existing cycles retain unknown provenance. Mark future scheduled inserts only.
begin;
alter table public.billing_cycles add column if not exists opened_automatically boolean;
create or replace function dwellio_private.open_monthly_drafts() returns integer language plpgsql set search_path='' as $$
declare today date:=(now() at time zone 'Africa/Nairobi')::date;
 first_day date:=date_trunc('month',today)::date;
 last_day date:=(first_day+interval '1 month - 1 day')::date;
 total integer;
begin
 insert into public.billing_cycles(property_id,period_start,period_end,status,created_by,opened_automatically)
 select p.id,first_day,last_day,'draft',s.actor,true from dwellio_private.billing_schedules s
 join public.organizations o on o.id=s.organization_id and o.status='active' and o.deleted_at is null
 join public.organization_members m on m.organization_id=o.id and m.user_id=s.actor and m.status='active' and m.role in ('owner','admin')
 join public.properties p on p.organization_id=o.id and p.status='active' and p.deleted_at is null
 where today>=least(first_day+(s.day_number-1),last_day)
 and dwellio_private.subscription_access(o.id)->>'state'<>'limited'
 and not exists(select from public.billing_cycles c where c.property_id=p.id and c.period_start=first_day)
 on conflict(property_id,period_start,period_end) do nothing;
 get diagnostics total=row_count;
 return total;
end $$;
revoke all on function dwellio_private.open_monthly_drafts() from public,anon,authenticated,service_role;

-- Also protect inserts performed by the original 3-argument function.
-- Existing cycles are untouched; the guard only applies to new rows.
create or replace function public.guard_billing_cycle_month_insert()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $function$
declare
  v_created_at timestamptz;
  v_current_month date := date_trunc('month', now() at time zone 'Africa/Nairobi')::date;
begin
  select p.created_at
    into v_created_at
  from public.properties p
  where p.id = new.property_id;

  if v_created_at is null then
    raise exception 'Property not found for billing cycle';
  end if;

  if new.period_start is null
     or new.period_start <> date_trunc('month', new.period_start)::date then
    raise exception 'The billing period must start on the first day of a month';
  end if;

  if new.period_end is null
     or new.period_end <> (new.period_start + interval '1 month - 1 day')::date then
    raise exception 'The billing period must end on the final day of the month';
  end if;

  if new.period_start <> v_current_month then
    raise exception 'Only the current Nairobi billing month can be opened';
  end if;

  if new.period_start < date_trunc(
    'month', v_created_at at time zone 'Africa/Nairobi'
  )::date then
    raise exception 'Billing cannot start before the property was created';
  end if;

  return new;
end;
$function$;

drop trigger if exists guard_billing_cycle_month_insert
  on public.billing_cycles;

create trigger guard_billing_cycle_month_insert
before insert on public.billing_cycles
for each row execute function public.guard_billing_cycle_month_insert();

notify pgrst, 'reload schema';

commit;

