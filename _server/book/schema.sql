-- Book now. Lives in its own schema ("booktest" while testing), so the job board's tables are never touched.
-- Run with search_path set to that schema.
create table settings(only_row boolean primary key default true check(only_row), is_open boolean not null default false, code uuid not null default gen_random_uuid());
insert into settings default values;

create table areas(postcode text primary key check(postcode ~ '^\d{4}$'), suburbs text[] not null, active boolean not null default true);
insert into areas(postcode,suburbs) values
 ('2168',array['Ashcroft','Busby','Cartwright','Green Valley','Heckenberg','Hinchinbrook','Miller','Sadleir']),
 ('2170',array['Casula','Chipping Norton','Hammondville','Liverpool','Lurnea','Moorebank','Mount Pritchard','Prestons','Warwick Farm']),
 ('2171',array['Carnes Hill','Cecil Hills','Elizabeth Hills','Horningsea Park','Hoxton Park','Len Waters Estate','Middleton Grange','West Hoxton']),
 ('2173',array['Holsworthy','Wattle Grove']);

-- Only these three jobs can ever be booked. Electrical, plumbing and gas are never Book now jobs.
create table prices(service text not null check(service in('mowing','gutters','rubbish')), size text not null check(size in('small','medium','large')), cents int check(cents between 1000 and 500000), sample boolean not null default false, updated_at timestamptz not null default now(), primary key(service,size));
insert into prices(service,size) select s,z from unnest(array['mowing','gutters','rubbish']) s, unnest(array['small','medium','large']) z;

create table waitlist(id bigint generated always as identity primary key, email text not null, postcode text not null, created_at timestamptz not null default now());
create unique index waitlist_once on waitlist(lower(email),postcode);

create table bookings(
 id uuid primary key default gen_random_uuid(), ref text not null unique, token uuid not null unique default gen_random_uuid(),
 service text not null check(service in('mowing','gutters','rubbish')), size text not null check(size in('small','medium','large')),
 postcode text not null references areas(postcode), suburb text not null, address text not null, notes text,
 day date not null, slot text not null check(slot in('08','11','14')), starts_at timestamptz not null,
 price int not null check(price>0), fee int not null check(fee>=0 and fee<=65000),
 name text not null, mobile text not null, email text not null, terms text not null,
 status text not null default 'unpaid' check(status in('unpaid','booked','refunding','cancelled','refunded')),
 pay_kind text check(pay_kind in('practice','stripe')), stripe_session text, stripe_payment text, paid_at timestamptz, refunded_at timestamptz, refund_reason text,
 problem text, problem_at timestamptz, problem_fixed_at timestamptz, problem_note text,
 ip_hash text, created_at timestamptz not null default now());
create table photos(id uuid primary key default gen_random_uuid(), booking_id uuid references bookings(id) on delete cascade, ip_hash text, created_at timestamptz not null default now());

create table tradies(id uuid primary key default gen_random_uuid(), business text not null, name text not null, mobile text not null, email text not null, services text[] not null check(services <@ array['mowing','gutters','rubbish']), approved boolean not null default false, created_at timestamptz not null default now());
-- A badge comes only from a row here, and only until it expires.
create table checks(tradie_id uuid not null references tradies(id) on delete cascade, kind text not null check(kind in('abn','id','insurance','licence')), ref text, checked_on date not null, expires_on date, primary key(tradie_id,kind), check(kind not in('insurance','licence') or expires_on is not null));

create table admin_keys(hash text primary key, kind text not null check(kind in('link','session')), expires_at timestamptz not null, created_at timestamptz not null default now());
-- While testing, emails are written here and never sent.
create table outbox(id bigint generated always as identity primary key, booking_id uuid references bookings(id) on delete cascade, to_email text not null, subject text not null, body text not null, created_at timestamptz not null default now());

do $$ declare t text; begin for t in select tablename from pg_tables where schemaname=current_schema() loop execute format('alter table %I enable row level security', t); end loop; end $$;
