-- Book now Stage 2: matching, payouts and tradie checks. Run after schema.sql, with search_path set to the same schema.
alter table bookings drop constraint bookings_status_check;
-- booked = paid, looking for a tradie. unfilled = nobody took it. done = work finished, 48 hours running. complete = tradie paid.
alter table bookings add constraint bookings_status_check check(status in('unpaid','booked','unfilled','taken','done','paying','complete','refunding','cancelled','refunded'));
alter table bookings add tradie_id uuid references tradies(id), add offer_until timestamptz, add unfilled_at timestamptz, add accepted_at timestamptz,
 add done_at timestamptz, add pay_after timestamptz, add paid_out_at timestamptz, add payout_kind text check(payout_kind in('practice','stripe')), add transfer_id text, add reversed_at timestamptz,
 add pay_error text, add pay_tries int not null default 0, add was text;

alter table tradies add token uuid not null unique default gen_random_uuid(), add areas text[] not null default '{}', add confirmed_at timestamptz, add emails boolean not null default true, add sample boolean not null default false,
 add abn text, add insurer text, add cover int, add insured_to date, add licence text, add stripe_account text unique, add payouts text check(payouts in('practice','stripe')), add payouts_ready boolean not null default false, add ip_hash text, add terms text;
create unique index tradies_once on tradies(lower(email));
alter table checks add cover int; -- dollars of public liability, insurance only
alter table checks add check(kind<>'insurance' or cover is not null);

-- Insurance papers, kept in the private bucket. ID papers are never stored: Stripe checks those.
create table papers(id uuid primary key default gen_random_uuid(), tradie_id uuid references tradies(id) on delete cascade, type text not null check(type in('jpg','pdf')), ip_hash text, created_at timestamptz not null default now());
create table offers(booking_id uuid not null references bookings(id) on delete cascade, tradie_id uuid not null references tradies(id) on delete cascade, sent_at timestamptz not null default now(), dropped_at timestamptz, primary key(booking_id,tradie_id));
alter table papers enable row level security; alter table offers enable row level security;

create function today() returns date language sql stable as $$ select (now() at time zone 'Australia/Sydney')::date $$;
-- Adds hours, counting only 7am to 7pm Sydney time, so nobody has to answer at night.
create function work_until(t timestamptz, h interval) returns timestamptz language plpgsql stable as $$
declare l timestamp := t at time zone 'Australia/Sydney'; gap interval;
begin
 if l::time < '07:00' then l := l::date + time '07:00'; elsif l::time >= '19:00' then l := l::date + 1 + time '07:00'; end if;
 loop gap := l::date + time '19:00' - l; exit when h <= gap; h := h - gap; l := l::date + 1 + time '07:00'; end loop;
 return (l + h) at time zone 'Australia/Sydney';
end $$;
-- The only tradies who can be offered or take a job. Lowest cover: $5 million, set by GS on 2 Jan 2027.
create function can_take(t uuid, b uuid) returns boolean language sql stable as $$
 select exists(select 1 from tradies x join bookings k on k.id=b where x.id=t and x.approved and x.confirmed_at is not null and x.payouts_ready and k.service=any(x.services) and k.postcode=any(x.areas)
  and (select count(*) from checks c where c.tradie_id=t and (c.kind in('abn','id') or (c.kind='insurance' and c.cover>=5000000)) and (c.expires_on is null or c.expires_on>=greatest(today(),k.day)))=3
  and not exists(select 1 from offers o where o.booking_id=b and o.tradie_id=t and o.dropped_at is not null)) $$;
