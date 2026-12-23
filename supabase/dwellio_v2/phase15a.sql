-- Property costs. A schedule creates no money movement. Paid entries and
-- corrections are separate records. No monthly job or payment integration.
begin;
create table dwellio_private.expenses(
 id uuid primary key,
 organization_id uuid not null,
 property_id uuid not null,
 label text not null check(length(label) between 1 and 100),
 category text not null check(length(category) between 1 and 50),
 amount numeric(12,2) not null check(amount>0),
 first_due date not null,
 monthly boolean not null,
 created_by uuid not null references auth.users(id),
 created_at timestamptz not null default clock_timestamp(),
 foreign key(property_id,organization_id) references public.properties(id,organization_id)
);
create index expense_org on dwellio_private.expenses(organization_id,property_id,first_due);
create table dwellio_private.expense_stops(
 expense_id uuid primary key references dwellio_private.expenses,
 stop_month date not null,
 actor uuid not null references auth.users(id),
 recorded_at timestamptz not null default clock_timestamp()
);
create table dwellio_private.expense_payments(
 id uuid primary key,
 expense_id uuid not null references dwellio_private.expenses,
 due_month date not null,
 amount numeric(12,2) not null check(amount>0),
 paid_on date not null,
 reference text not null check(length(reference)<=100),
 actor uuid not null references auth.users(id),
 recorded_at timestamptz not null default clock_timestamp()
);
create index expense_month on dwellio_private.expense_payments(expense_id,due_month);
create index expense_paid on dwellio_private.expense_payments(paid_on,expense_id);
create table dwellio_private.expense_voids(
 payment_id uuid primary key references dwellio_private.expense_payments,
 reason text not null check(length(reason) between 3 and 200),
 actor uuid not null references auth.users(id),
 recorded_at timestamptz not null default clock_timestamp()
);
alter table dwellio_private.expenses enable row level security;
alter table dwellio_private.expense_stops enable row level security;
alter table dwellio_private.expense_payments enable row level security;
alter table dwellio_private.expense_voids enable row level security;
revoke all on dwellio_private.expenses,dwellio_private.expense_stops,dwellio_private.expense_payments,
 dwellio_private.expense_voids from public,anon,authenticated,service_role;

-- The caller supplies a stable UUID for creates and payments. Lock the
-- schedule for every action so that concurrent requests cannot pay twice.
create function public.dwellio_v2_expense_action(
 p_org uuid,p_action text,p_id uuid,p_month date,p_property uuid default null,
 p_label text default null,p_category text default null,p_amount numeric default null,
 p_due date default null,p_monthly boolean default null,p_payment uuid default null,
 p_paid date default null,p_note text default '')
returns void language plpgsql security definer set search_path='' as $$
declare
 actor_id uuid:=auth.uid(); today date:=(now() at time zone 'Africa/Nairobi')::date;
 e dwellio_private.expenses%rowtype; prior dwellio_private.expense_payments%rowtype;
 stopped date;
begin
 perform dwellio_private.require_payment_owner(actor_id,p_org);
 if p_id is null or p_month is null or p_month not between date '2000-01-01' and date '2100-12-01'
  or extract(day from p_month)<>1 or p_action is null or p_action not in ('create','pay','void','stop')
 then raise exception 'Invalid expense request' using errcode='PT400'; end if;
 if p_action in ('create','pay') and (p_amount is null or p_amount not between 0.01 and 9999999999.99 or p_amount<>round(p_amount,2))
 then raise exception 'Enter a positive amount with up to two decimals' using errcode='PT400'; end if;
 if p_action='create' then
  if not exists(select from public.properties where id=p_property and organization_id=p_org and status='active' and deleted_at is null)
  then raise exception 'Select an active property' using errcode='PT403'; end if;
  if p_due is null or date_trunc('month',p_due::timestamp)::date<>p_month or p_monthly is null
   or coalesce(length(trim(p_label)),0) not between 1 and 100 or coalesce(length(trim(p_category)),0) not between 1 and 50
   or (p_paid is null)<>(p_payment is null)
  then raise exception 'Check expense details' using errcode='PT400'; end if;
  insert into dwellio_private.expenses(id,organization_id,property_id,label,category,amount,first_due,monthly,created_by)
  values(p_id,p_org,p_property,trim(p_label),trim(p_category),p_amount,p_due,p_monthly,actor_id)
  on conflict(id) do nothing;
 end if;
 select * into e from dwellio_private.expenses where id=p_id and organization_id=p_org for update;
 if not found then raise exception 'Expense unavailable' using errcode='PT404'; end if;
 if p_action='create' then
  if (e.property_id,e.label,e.category,e.amount,e.first_due,e.monthly,e.created_by) is distinct from
   (p_property,trim(p_label),trim(p_category),p_amount,p_due,p_monthly,actor_id)
  then raise exception 'Expense already exists' using errcode='PT409'; end if;
  if p_paid is null then return; end if;
 end if;
 select stop_month into stopped from dwellio_private.expense_stops where expense_id=p_id;
 if p_month<date_trunc('month',e.first_due::timestamp)::date
  or (not e.monthly and p_month<>date_trunc('month',e.first_due::timestamp)::date)
 then raise exception 'Outside expense schedule' using errcode='PT400'; end if;
 if p_action='stop' then
  if stopped=p_month then return; end if;
  if stopped is not null or exists(select from dwellio_private.expense_payments a
   left join dwellio_private.expense_voids v on v.payment_id=a.id
   where a.expense_id=p_id and a.due_month>=p_month and v.payment_id is null)
  then raise exception 'Check later payments and schedule before stopping' using errcode='PT409'; end if;
  insert into dwellio_private.expense_stops(expense_id,stop_month,actor) values(p_id,p_month,actor_id);
  return;
 end if;
 if p_payment is null or stopped<=p_month then raise exception 'Occurrence unavailable' using errcode='PT409'; end if;
 select * into prior from dwellio_private.expense_payments where id=p_payment and expense_id=p_id and due_month=p_month;
 if p_action='void' then
  if prior.id is null or coalesce(length(trim(p_note)),0) not between 3 and 200
  then raise exception 'Select a payment and give a reason' using errcode='PT400'; end if;
  insert into dwellio_private.expense_voids(payment_id,reason,actor) values(p_payment,trim(p_note),actor_id)
   on conflict(payment_id) do nothing;
  return;
 end if;
 if p_paid is null or p_paid not between date '2000-01-01' and today or p_note is null or length(trim(p_note))>100
 then raise exception 'Check payment date and reference' using errcode='PT400'; end if;
 if prior.id is not null and (prior.actor,prior.amount,prior.paid_on,prior.reference) is not distinct from
  (actor_id,p_amount,p_paid,trim(p_note)) and not exists(select from dwellio_private.expense_voids where payment_id=p_payment)
 then return; end if;
 if exists(select from dwellio_private.expense_payments a left join dwellio_private.expense_voids v on v.payment_id=a.id
  where a.expense_id=p_id and a.due_month=p_month and v.payment_id is null)
 then raise exception 'Already paid. Refresh the schedule.' using errcode='PT409'; end if;
 insert into dwellio_private.expense_payments(id,expense_id,due_month,amount,paid_on,reference,actor)
 values(p_payment,p_id,p_month,p_amount,p_paid,trim(p_note),actor_id);
end $$;
revoke all on function public.dwellio_v2_expense_action(uuid,text,uuid,date,uuid,text,text,numeric,date,boolean,uuid,date,text) from public,anon,service_role;
grant execute on function public.dwellio_v2_expense_action(uuid,text,uuid,date,uuid,text,text,numeric,date,boolean,uuid,date,text) to authenticated;

create function public.dwellio_v2_expense_report(p_org uuid,p_month date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 next_month date; start_at timestamptz; end_at timestamptz; result jsonb;
begin
 perform dwellio_private.require_payment_owner(auth.uid(),p_org);
 if p_month is null or p_month not between date '2000-01-01' and date '2100-12-01' or extract(day from p_month)<>1
 then raise exception 'Invalid month' using errcode='PT400'; end if;
 next_month:=(p_month+interval '1 month')::date;
 start_at:=p_month::timestamp at time zone 'Africa/Nairobi';
 end_at:=next_month::timestamp at time zone 'Africa/Nairobi';
 with costs as materialized (
  select e.id,e.property_id,e.label,e.category,e.amount,e.first_due,e.monthly,s.stop_month
  from dwellio_private.expenses e left join dwellio_private.expense_stops s on s.expense_id=e.id
  where e.organization_id=p_org
 ), entries as materialized (
  select a.id,a.expense_id,c.property_id,c.label,c.category,a.due_month,a.paid_on,a.amount,a.reference,v.reason
  from dwellio_private.expense_payments a join costs c on c.id=a.expense_id
  left join dwellio_private.expense_voids v on v.payment_id=a.id
  where a.due_month=p_month or (a.paid_on>=p_month and a.paid_on<next_month)
 ), due as (
  select c.*,least(next_month-1,p_month+(extract(day from c.first_due)::integer-1)) due_on,
   a.id payment_id,a.paid_on,a.amount actual
  from costs c left join entries a on a.expense_id=c.id and a.due_month=p_month and a.reason is null
  where c.first_due<next_month and (c.monthly or c.first_due>=p_month)
    and (c.stop_month is null or c.stop_month>p_month)
 ), receipts as materialized (
  select p.id,p.amount,p.tenant_id from public.payments p join public.tenants t on t.id=p.tenant_id
  where t.organization_id=p_org and p.status='completed'
   and coalesce(p.paid_at,p.received_at)>=start_at and coalesce(p.paid_at,p.received_at)<end_at
 ), income as (
  -- Split a receipt by actual allocations, never count the whole payment per invoice.
  select b.property_id,sum(a.amount) gross from receipts r join public.payment_allocations a on a.payment_id=r.id
  join public.invoices i on i.id=a.invoice_id and i.tenant_id=r.tenant_id
  join public.leases l on l.id=i.lease_id and l.organization_id=p_org and l.unit_id=i.unit_id and l.tenant_id=i.tenant_id
  join public.units u on u.id=i.unit_id join public.floors f on f.id=u.floor_id
  join public.buildings b on b.id=f.building_id group by b.property_id
 ), reversals as (
  select property_id,sum(amount) amount from dwellio_private.rent_payment_reversals
  where organization_id=p_org and reversed_at>=start_at and reversed_at<end_at group by property_id
 ), paid as (
  select property_id,sum(amount) amount from entries where reason is null and paid_on>=p_month and paid_on<next_month group by property_id
 ), earlier as (
  -- Earliest open month before the selected month. This is navigation only,
  -- never a carry-forward posting. Bound expansion by each schedule's life.
  select c.property_id,min(m.dt::date) oldest
  from costs c cross join lateral generate_series(
    date_trunc('month',c.first_due::timestamp),
    least(p_month,coalesce(c.stop_month,p_month),
     case when c.monthly then p_month else (date_trunc('month',c.first_due::timestamp)+interval '1 month')::date end
    )::timestamp-interval '1 month', interval '1 month'
  ) m(dt)
  where not exists(select from dwellio_private.expense_payments a
   left join dwellio_private.expense_voids v on v.payment_id=a.id
   where a.expense_id=c.id and a.due_month=m.dt::date and v.payment_id is null)
  group by c.property_id
 ), properties as (
  select p.id,p.name,h.oldest,(p.status='active' and p.deleted_at is null) active,
   coalesce(i.gross,0) gross,coalesce(r.amount,0) reversed,coalesce(a.amount,0) spent,
   coalesce(i.gross,0)-coalesce(r.amount,0)-coalesce(a.amount,0) net
  from public.properties p left join earlier h on h.property_id=p.id left join income i on i.property_id=p.id left join reversals r on r.property_id=p.id
  left join paid a on a.property_id=p.id where p.organization_id=p_org
 )
 select jsonb_build_object('month',p_month,'today',(now() at time zone 'Africa/Nairobi')::date,
  'unassigned',coalesce((select sum(amount) from receipts),0)-coalesce((select sum(gross) from properties),0),
  'properties',coalesce((select jsonb_agg(p order by name,id) from properties p),'[]'),
  'due',coalesce((select jsonb_agg(d order by due_on,label,id) from due d),'[]'),
  'payments',coalesce((select jsonb_agg(a order by paid_on desc,id) from entries a where paid_on>=p_month and paid_on<next_month),'[]'))
 into result;
 return result;
end $$;
revoke all on function public.dwellio_v2_expense_report(uuid,date) from public,anon,service_role;
grant execute on function public.dwellio_v2_expense_report(uuid,date) to authenticated;
commit;
