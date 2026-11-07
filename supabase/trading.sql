-- Gold Desk: MT5 trading audit log (run after schema.sql). Safe to re-run.
--
-- trades  every order attempt sent through the local MT5 bridge and the
--         terminal's answer. The unique (user_id, idempotency_key) pair is
--         what stops a retried confirmation from placing a second order.
--
-- Users can read their own rows. Only the server (secret key) writes.

-- Earlier versions linked accounts through MetaApi; that table is no longer used.
drop table if exists public.broker_accounts;

create table if not exists public.trades (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references auth.users (id) on delete cascade,
  -- Sent by the browser per confirmation; a retry with the same key never places a second order.
  idempotency_key    uuid not null,
  created_at         timestamptz not null default now(),
  symbol             text not null,
  direction          text not null check (direction in ('long', 'short')),
  order_type         text not null check (order_type in ('market', 'limit')),
  volume             numeric(8, 2) not null check (volume > 0),
  open_price         numeric(12, 3),
  stop_loss          numeric(12, 3) not null,
  take_profit        numeric(12, 3) not null,
  signal_verdict     text not null,
  signal_score       numeric(5, 3) not null,
  status             text not null default 'submitting'
                       check (status in ('submitting', 'placed', 'rejected', 'failed')),
  broker_order_id    text,
  broker_position_id text,
  broker_code        text,
  message            text,
  constraint trades_user_idempotency_key unique (user_id, idempotency_key),
  constraint trades_limit_has_price check (order_type = 'market' or open_price is not null)
);

create index if not exists trades_user_created_idx on public.trades (user_id, created_at desc);

alter table public.trades enable row level security;

-- Owners read their own rows. Anonymous sign-ins (if ever enabled) don't count.
drop policy if exists "trades_select_own" on public.trades;
create policy "trades_select_own" on public.trades
  for select to authenticated
  using (user_id = auth.uid() and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false);

-- Supabase grants everything on new public tables by default; narrow it to read-only.
revoke all on public.trades from anon, authenticated;
grant select on public.trades to authenticated;
