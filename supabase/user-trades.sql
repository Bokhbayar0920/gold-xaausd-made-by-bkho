-- Gold Desk: trades a user saved for TP / SL price alerts. Run in the Supabase SQL Editor after
-- alerts.sql. Safe to run again.
--
-- Read and written only by the server's secret key: row level security is on with no policies,
-- so the public (anon) key can't touch it. The dashboard goes through /api/trades.
--
-- The alert job (/api/cron/setup-alerts, called by the price relay every 2 minutes) closes an
-- open trade the moment the price reaches its stop or target, with an update that only matches
-- while status = 'open'. That status change is what makes the Telegram alert go out once.
create table if not exists public.user_trades (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references auth.users (id) on delete cascade,
  -- The setup the levels came from; null when typed by hand.
  setup_id       text check (setup_id is null or length(setup_id) <= 64),
  side           text not null check (side in ('long', 'short')),
  entry          numeric(10, 2) not null,
  stop_loss      numeric(10, 2) not null,
  take_profit    numeric(10, 2) not null,
  lots           numeric(8, 2) check (lots is null or lots between 0.01 and 100),
  status         text not null default 'open' check (status in ('open', 'closed')),
  -- tp / sl: the price reached that level; manual: the user closed it.
  close_reason   text check (close_reason in ('tp', 'sl', 'manual')),
  close_price    numeric(10, 2),
  closed_at      timestamptz,
  -- The Telegram alert of a tp / sl close: null while pending (retried for an hour, 3 tries),
  -- then sent, skipped (alerts off, no Telegram, no Premium) or failed.
  alert          text check (alert in ('sent', 'skipped', 'failed')),
  alert_attempts smallint not null default 0,
  created_at     timestamptz not null default now(),
  -- The stop on the losing side of the entry, the target on the winning side.
  constraint user_trades_levels check (
    entry > 0 and stop_loss > 0 and take_profit > 0 and (
      (side = 'long' and stop_loss < entry and take_profit > entry) or
      (side = 'short' and stop_loss > entry and take_profit < entry))),
  constraint user_trades_closed check ((status = 'open') = (closed_at is null and close_reason is null))
);
alter table public.user_trades enable row level security;
-- Defence in depth: the public keys hold no table privileges (only the server's secret key).
revoke all on public.user_trades from anon, authenticated;
grant all on public.user_trades to service_role;

-- The background check reads every open trade; the dashboard reads one user's.
create index if not exists user_trades_open_idx on public.user_trades (id) where status = 'open';
create index if not exists user_trades_user_idx on public.user_trades (user_id, status, created_at desc);
create index if not exists user_trades_pending_alert_idx on public.user_trades (closed_at)
  where status = 'closed' and alert is null;
