-- Book now, live copy. Run after stage3.sql: emails in `outbox` are really sent, and tradies are told once when payment set-up opens.
alter table outbox add sent_at timestamptz, add tried_at timestamptz, add tries int not null default 0;
alter table tradies add nudged_at timestamptz;
create index outbox_waiting on outbox(id) where sent_at is null;
