-- Gold Desk: background trade alerts. Run once in the Supabase SQL Editor (after schema.sql).
-- Both tables are written and read only by the server's secret key: row level security is on
-- with no policies, so the public (anon) key can't touch them.

-- One row per setup that was alerted. The primary key makes "alert once per setup" hold across
-- every server instance and both senders (the open dashboard and the scheduled job).
create table if not exists public.alert_log (
  setup_id   text primary key,
  side       text not null check (side in ('long', 'short')),
  source     text not null check (source in ('dashboard', 'cron')),
  payload    jsonb not null,
  created_at timestamptz not null default now()
);
alter table public.alert_log enable row level security;
create index if not exists alert_log_created_idx on public.alert_log (created_at desc);

-- Browser/phone push subscriptions: one row per device that turned the bell on.
-- The endpoint URL is the device's private address at its push service.
create table if not exists public.push_subscriptions (
  endpoint        text primary key check (endpoint ~ '^https://'),
  user_id         uuid not null references auth.users (id) on delete cascade,
  p256dh          text not null,
  auth            text not null,
  lang            text not null default 'en' check (lang in ('en', 'mn')),
  created_at      timestamptz not null default now(),
  last_success_at timestamptz
);
alter table public.push_subscriptions enable row level security;
create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id);
