-- Card payments for JobUte's 10% fee. Adds only; nothing existing changes. Off until settings.card_fees is true.
alter table settings add column card_fees boolean not null default false;
alter table tradies add column stripe_customer text, add column stripe_pm text, add column card_label text, add column card_session text, add column card_terms text, add column card_at timestamptz;
create table fees(
 id uuid primary key default gen_random_uuid(), token uuid not null unique default gen_random_uuid(),
 job_id uuid not null references jobs(id) on delete cascade, quote_id uuid not null references quotes(id) on delete cascade, tradie_id uuid not null references tradies(id) on delete cascade,
 cents int not null check(cents between 50 and 65000),
 status text not null default 'pending' check(status in('pending','due','paid','refund_asked','refunded','cancelled')),
 payment text, session text, attempt int not null default 1, reason text,
 created_at timestamptz not null default now(), paid_at timestamptz, refunded_at timestamptz);
create unique index fees_one_per_job on fees(job_id) where status<>'cancelled';
create index fees_quote on fees(quote_id); create index fees_tradie on fees(tradie_id);
alter table fees enable row level security;
revoke all on fees from anon, authenticated;
