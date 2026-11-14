-- =============================================================================
-- Gold Desk: Strict Trend setup track record (the public, unedited record)
--
-- One row per Strict Trend setup the engine triggered (lib/signal/setups), recorded by the server
-- from the broker's MT5 data (lib/server/setup-recorder.ts) and scored on the same data. The
-- dashboard's "100% Verified & Unedited Track Record" and /api/track-record read this table.
--
-- Run in the Supabase SQL Editor after schema.sql. Safe to run again.
--
-- "Unedited" is enforced here, not just promised by the app: a trigger refuses every DELETE, and
-- every UPDATE except the one allowed step, an open setup becoming a win or a loss (with its time
-- and result). Levels, timestamps and recorded results can never be changed afterwards, by the
-- app or by anyone using the API keys.
-- =============================================================================

create table if not exists public.setup_signals (
  -- The engine's id: "<timeframe>:<pattern>:<side>:<trigger bar unix time>".
  id              text          primary key,
  side            text          not null,
  pattern         text          not null,
  tf              text          not null,
  direction_tf    text          not null,
  -- When the trigger bar closed (the entry moment).
  triggered_at    timestamptz   not null,

  -- Levels as published: fill at the trigger close (spread included), stop, target.
  entry           numeric(10,2) not null,
  stop_loss       numeric(10,2) not null,
  take_profit     numeric(10,2) not null,
  reward_to_risk  numeric(6,2)  not null,
  spread          numeric(8,3)  not null,
  price_basis     text          not null,

  -- The 8 charts' readings at the trigger (lib/track/alignment.ts).
  breakdown       jsonb         not null default '[]'::jsonb,

  outcome         text          not null default 'open',
  resolved_at     timestamptz,
  r_multiple      numeric(7,3),

  recorded_at     timestamptz   not null default now(),

  constraint setup_signals_side_check     check (side in ('long', 'short')),
  constraint setup_signals_pattern_check  check (pattern in ('flag', 'false-breakout', 'perfect-order', 'spike-high1', 'high2-ema')),
  constraint setup_signals_tf_check       check (tf in ('1m', '5m', '15m', '30m', '1H', '4H', '1D', '1W')),
  constraint setup_signals_dir_tf_check   check (direction_tf in ('1m', '5m', '15m', '30m', '1H', '4H', '1D', '1W')),
  constraint setup_signals_outcome_check  check (outcome in ('open', 'win', 'loss')),
  -- A long's stop is below the entry and its target above (a short the other way round).
  constraint setup_signals_levels_check   check (
    (side = 'long'  and stop_loss < entry and take_profit > entry) or
    (side = 'short' and stop_loss > entry and take_profit < entry)
  ),
  constraint setup_signals_rr_check       check (reward_to_risk >= 2),
  -- Open rows carry no result; closed rows carry both its time and its R.
  constraint setup_signals_resolution_check check (
    (outcome = 'open' and resolved_at is null and r_multiple is null) or
    (outcome = 'loss' and resolved_at is not null and r_multiple = -1) or
    (outcome = 'win'  and resolved_at is not null and r_multiple > 0)
  )
);

create index if not exists setup_signals_triggered_idx on public.setup_signals (triggered_at desc);
create index if not exists setup_signals_open_idx on public.setup_signals (outcome) where outcome = 'open';

-- Server-only, like the other tables: row level security on, no policies, so the public keys can't
-- read or write it. Everyone sees it through /api/track-record, which applies the tier rules.
alter table public.setup_signals enable row level security;
revoke all on public.setup_signals from anon, authenticated;
grant all on public.setup_signals to service_role;

-- The "unedited" guard.
create or replace function public.setup_signals_guard() returns trigger
language plpgsql as $$
begin
  if tg_op in ('DELETE', 'TRUNCATE') then
    raise exception 'setup_signals is append-only: rows cannot be deleted';
  end if;
  if old.outcome <> 'open' then
    raise exception 'setup_signals: a closed setup (%) cannot be changed', old.id;
  end if;
  if new.id is distinct from old.id
     or new.side is distinct from old.side
     or new.pattern is distinct from old.pattern
     or new.tf is distinct from old.tf
     or new.direction_tf is distinct from old.direction_tf
     or new.triggered_at is distinct from old.triggered_at
     or new.entry is distinct from old.entry
     or new.stop_loss is distinct from old.stop_loss
     or new.take_profit is distinct from old.take_profit
     or new.reward_to_risk is distinct from old.reward_to_risk
     or new.spread is distinct from old.spread
     or new.price_basis is distinct from old.price_basis
     or new.breakdown is distinct from old.breakdown
     or new.recorded_at is distinct from old.recorded_at then
    raise exception 'setup_signals: only the outcome of an open setup can be recorded (%)', old.id;
  end if;
  return new;
end;
$$;

drop trigger if exists setup_signals_guard on public.setup_signals;
create trigger setup_signals_guard
  before update or delete on public.setup_signals
  for each row execute function public.setup_signals_guard();

drop trigger if exists setup_signals_no_truncate on public.setup_signals;
create trigger setup_signals_no_truncate
  before truncate on public.setup_signals
  for each statement execute function public.setup_signals_guard();
