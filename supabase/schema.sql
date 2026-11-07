-- =============================================================================
-- Gold Desk: signal track record schema
--
-- Creates public.signals (one row per recorded XAU/USD trading signal and its
-- outcome), its indexes, row level security, and table privileges.
--
-- Paste the whole file into the Supabase SQL Editor and run it. It is safe to
-- re-run: the table and indexes are only created if missing, and the policy
-- and privileges are reset to the same state every time.
--
-- Note: if the table already exists, `create table if not exists` does NOT
-- alter it, so constraints added to the table body later are not applied by
-- re-running. The one exception handled here is signals_active_has_fill,
-- which a guarded block below adds to an existing table if it is missing.
-- Any other column or constraint change needs its own migration.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- Table
-- Constraints live in the database (not just the app) so a bug in the
-- recorder can never write a signal with impossible levels or a half-resolved
-- outcome into the public track record.
-- -----------------------------------------------------------------------------
create table if not exists public.signals (
  id              uuid          primary key default gen_random_uuid(),
  created_at      timestamptz   not null default now(),

  -- Start of the H1 candle the signal was computed on.
  candle_time     timestamptz   not null,

  -- 'hold' is never stored: only actionable signals enter the track record.
  verdict         text          not null,
  direction       text          not null,
  score           numeric(5,3)  not null,
  conviction      smallint      not null,

  -- Trade levels. entry_price is the planned fill (zone midpoint).
  entry_low       numeric(10,2) not null,
  entry_high      numeric(10,2) not null,
  entry_price     numeric(10,2) not null,
  tp1             numeric(10,2) not null,
  tp2             numeric(10,2) not null,
  sl              numeric(10,2) not null,

  -- Instrument the prices are quoted in, so results stay interpretable if
  -- the price source ever changes.
  price_basis     text          not null default 'GC=F',

  -- Outcome lifecycle: pending (entry not reached) -> active (filled)
  -- -> win / loss / expired.
  outcome_status  text          not null default 'pending',
  filled_at       timestamptz,
  resolved_at     timestamptz,
  exit_price      numeric(10,2),
  r_multiple      numeric(6,3),   -- result in multiples of initial risk

  -- Allowed values ----------------------------------------------------------
  constraint signals_verdict_check
    check (verdict in ('strong_buy', 'buy', 'sell', 'strong_sell')),

  constraint signals_direction_check
    check (direction in ('long', 'short')),

  -- Direction is derived from verdict; storing both is convenient for
  -- indexing, so the database keeps them from disagreeing.
  constraint signals_direction_matches_verdict
    check (
      (verdict in ('buy', 'strong_buy')   and direction = 'long')
      or
      (verdict in ('sell', 'strong_sell') and direction = 'short')
    ),

  constraint signals_score_range
    check (score between -1 and 1),

  constraint signals_conviction_range
    check (conviction between 0 and 100),

  constraint signals_outcome_status_check
    check (outcome_status in ('pending', 'active', 'win', 'loss', 'expired')),

  -- Prices ------------------------------------------------------------------
  constraint signals_prices_positive
    check (
      entry_low > 0 and entry_high > 0 and entry_price > 0
      and tp1 > 0 and tp2 > 0 and sl > 0
      and (exit_price is null or exit_price > 0)
    ),

  constraint signals_entry_within_zone
    check (entry_low <= entry_price and entry_price <= entry_high),

  -- Stop must sit outside the entry zone and targets must be in profit,
  -- in order, for the trade's direction.
  constraint signals_level_ordering
    check (
      (direction = 'long'
        and sl < entry_low
        and tp1 > entry_price
        and tp2 > tp1)
      or
      (direction = 'short'
        and sl > entry_high
        and tp1 < entry_price
        and tp2 < tp1)
    ),

  -- Outcome completeness ----------------------------------------------------
  -- A running trade must record when it was filled.
  constraint signals_active_has_fill
    check (outcome_status <> 'active' or filled_at is not null),

  -- Any finished signal must say when it finished.
  constraint signals_resolved_has_timestamp
    check (
      outcome_status not in ('win', 'loss', 'expired')
      or resolved_at is not null
    ),

  -- A win or loss only exists if the trade was filled and exited, so the
  -- track-record maths (R multiples) always has the inputs it needs.
  constraint signals_win_loss_complete
    check (
      outcome_status not in ('win', 'loss')
      or (filled_at is not null
          and exit_price is not null
          and r_multiple is not null)
    ),

  -- Dedupe: if two recorders race on the same candle, only one row per
  -- direction survives (the loser gets a unique violation it can ignore).
  constraint signals_candle_direction_key
    unique (candle_time, direction)
);

-- Tables created by an earlier version of this file lack this constraint;
-- add it once, only if missing, so re-runs stay safe.
do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'signals_active_has_fill'
      and conrelid = 'public.signals'::regclass
  ) then
    alter table public.signals
      add constraint signals_active_has_fill
      check (outcome_status <> 'active' or filled_at is not null);
  end if;
end
$$;


-- -----------------------------------------------------------------------------
-- Indexes
-- Plain (non-CONCURRENTLY) builds: the SQL Editor runs inside a transaction,
-- and on a new or small table the brief lock is irrelevant.
-- -----------------------------------------------------------------------------

-- Track-record listing: newest signals first.
create index if not exists signals_created_at_idx
  on public.signals (created_at desc);

-- The outcome updater only ever scans open signals; a partial index keeps
-- that lookup small no matter how long the closed history grows.
create index if not exists signals_open_direction_created_idx
  on public.signals (direction, created_at desc)
  where outcome_status in ('pending', 'active');

-- At most one open signal per direction, even if two server instances race
-- at an hour boundary (the loser gets 23505 and treats it as already recorded).
create unique index if not exists signals_one_open_per_direction
  on public.signals (direction)
  where outcome_status in ('pending', 'active');


-- -----------------------------------------------------------------------------
-- Row level security
-- The server writes with the secret key (service_role bypasses RLS), so no
-- insert/update/delete policies exist: browsers can never write.
-- Only signed-in users may read; anon gets no policy, so it sees zero rows,
-- which keeps the newest open signal's levels behind sign-in.
-- -----------------------------------------------------------------------------
alter table public.signals enable row level security;

-- Supabase anonymous sign-ins also get the authenticated role (with
-- is_anonymous = true in the JWT); exclude them so only real accounts read.
-- A missing claim counts as not anonymous.
drop policy if exists "signals_select_authenticated" on public.signals;
create policy "signals_select_authenticated"
  on public.signals
  for select
  to authenticated
  using (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false);


-- -----------------------------------------------------------------------------
-- Privileges
-- Supabase grants ALL on new public tables to anon and authenticated by
-- default. Strip that back so the table-level grants match the policy above
-- (defence in depth if RLS is ever disabled by mistake).
-- service_role keeps full access for the server-side recorder.
-- -----------------------------------------------------------------------------
revoke all on public.signals from anon, authenticated;
grant select on public.signals to authenticated;
grant all on public.signals to service_role;
