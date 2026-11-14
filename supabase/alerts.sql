-- Gold Desk: trade alerts for every user (FCM push + Telegram). Run in the Supabase SQL Editor
-- after schema.sql. Safe to run again.
--
-- Every table here is read and written only by the server's secret key: row level security is
-- on with no policies, so the public (anon) key can't touch them. The dashboard goes through
-- /api/notifications/*.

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

-- Each user's alert settings and linked Telegram chat.
create table if not exists public.notification_preferences (
  user_id                  uuid primary key references auth.users (id) on delete cascade,
  -- The bell: off means no push and no Telegram for this user, on every device.
  enabled                  boolean not null default false,
  lang                     text not null default 'en' check (lang in ('en', 'mn')),
  -- Telegram: the chat the bot talks to once the user pressed Start with their link code.
  telegram_chat_id         bigint unique,
  telegram_username        text,
  telegram_linked_at       timestamptz,
  -- One-time code for t.me/<bot>?start=<code>; cleared when used, useless after it expires.
  telegram_link_code       text unique check (telegram_link_code ~ '^[A-Za-z0-9_-]{16,64}$'),
  telegram_link_expires_at timestamptz,
  updated_at               timestamptz not null default now()
);
alter table public.notification_preferences enable row level security;
create index if not exists notification_preferences_enabled_idx on public.notification_preferences (enabled) where enabled;

-- Firebase Cloud Messaging tokens: one per browser or installed app.
create table if not exists public.fcm_tokens (
  token           text primary key check (length(token) between 20 and 4096),
  user_id         uuid not null references auth.users (id) on delete cascade,
  user_agent      text,
  created_at      timestamptz not null default now(),
  last_seen_at    timestamptz not null default now(),
  last_success_at timestamptz
);
alter table public.fcm_tokens enable row level security;
create index if not exists fcm_tokens_user_idx on public.fcm_tokens (user_id);

-- Replaced by fcm_tokens (the earlier version of this file used standard Web Push).
drop table if exists public.push_subscriptions;

-- Defence in depth: even if row level security were switched off by mistake, the public keys
-- (anon and authenticated) hold no table privileges. Only the server's secret key reads or writes.
revoke all on public.alert_log, public.notification_preferences, public.fcm_tokens from anon, authenticated;
grant all on public.alert_log, public.notification_preferences, public.fcm_tokens to service_role;
