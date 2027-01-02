-- Book now Stage 3: repeat mowing, job photos, ratings, Book again. Run after stage2.sql, with search_path set to the same schema.
-- One row per repeat mowing customer. next_day is the next visit that hasn't been charged yet.
create table plans(id uuid primary key default gen_random_uuid(), token uuid not null unique default gen_random_uuid(), every text not null check(every in('week','fortnight','month')),
 status text not null default 'pending' check(status in('pending','active','stopped')), size text not null, postcode text not null references areas(postcode), suburb text not null, address text not null, notes text, slot text not null,
 name text not null, mobile text not null, email text not null, terms text not null, price int not null check(price>0), next_day date not null, dom int not null, pay_kind text, stripe_customer text,
 reminded_day date, reminded_at timestamptz, fails int not null default 0, stopped_why text, created_at timestamptz not null default now());
alter table bookings add plan_id uuid references plans(id), add photos_from uuid references bookings(id), add first_tradie uuid references tradies(id) on delete set null, add first_until timestamptz, add charging boolean not null default false;
create unique index one_visit_a_day on bookings(plan_id,day) where plan_id is not null; -- a visit can never be booked or charged twice
alter table photos add kind text not null default 'before' check(kind in('before','after'));
-- A rating needs a real, finished job. One per booking, and it can't be edited. Hiding one needs a reason.
create table reviews(booking_id uuid primary key references bookings(id) on delete cascade, tradie_id uuid not null references tradies(id) on delete cascade, stars int not null check(stars between 1 and 5), words text, name text not null, suburb text not null, hidden_why text, created_at timestamptz not null default now());
alter table plans enable row level security; alter table reviews enable row level security;

create function next_visit(d date, every text, dom int) returns date language sql immutable as $$
 select case every when 'week' then d+7 when 'fortnight' then d+14 else (date_trunc('month',d)+interval '1 month')::date + least(dom, extract(day from date_trunc('month',d)+interval '2 months'-interval '1 day')::int) - 1 end $$;
-- As in Stage 2, plus: the customer's usual tradie gets the first 2 of the 4 hours to themselves.
create or replace function can_take(t uuid, b uuid) returns boolean language sql stable as $$
 select exists(select 1 from tradies x join bookings k on k.id=b where x.id=t and x.approved and x.confirmed_at is not null and x.payouts_ready and k.service=any(x.services) and k.postcode=any(x.areas)
  and (k.first_tradie is null or k.first_tradie=t or k.first_until<=now())
  and (select count(*) from checks c where c.tradie_id=t and (c.kind in('abn','id') or (c.kind='insurance' and c.cover>=5000000)) and (c.expires_on is null or c.expires_on>=greatest(today(),k.day)))=3
  and not exists(select 1 from offers o where o.booking_id=b and o.tradie_id=t and o.dropped_at is not null)) $$;
