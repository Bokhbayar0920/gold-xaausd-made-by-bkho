-- =============================================================================
-- Gold Desk: database lockdown. Run in the Supabase SQL Editor after the other files
-- (schema.sql, alerts.sql, user-trades.sql, setup-signals.sql). Safe to run again.
--
-- The model: the browser never talks to these tables. Every read and write goes through the
-- server's API routes with the secret (service_role) key, which apply the sign-in, Premium and
-- tier rules (lib/server/tier.ts, lib/tier/access.ts). So for the public keys (the anon key in
-- the browser, signed out or signed in as "authenticated"):
--   - row level security is ON for every table, with NO policies: zero rows, no writes;
--   - no table privileges either, as a second wall if RLS were ever switched off;
--   - new tables created later in "public" don't get the default grants to anon/authenticated.
--
-- Plans and roles: Premium lives in each account's app_metadata (auth.users), which only the
-- service key can change; a signed-in user can edit user_metadata, never app_metadata, and the
-- server never reads the plan from user_metadata. There is no profiles table with a plan, role,
-- is_admin, stripe_customer_id or subscription_status column for a user to edit. If you add one
-- later, keep it in this model (RLS on, no update grant) or follow the template at the end.
-- =============================================================================

-- Every table in public, the known ones (signals, setup_signals, alert_log,
-- notification_preferences, fcm_tokens, user_trades) and any other (e.g. the old trades table
-- from the removed trading feature).
do $$
declare
  t text;
begin
  for t in
    select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p')
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
  -- Policies that would open any public table to the browser's keys again.
  for t in
    select format('%I on public.%I', policyname, tablename) from pg_policies
    where schemaname = 'public' and ('anon' = any(roles) or 'authenticated' = any(roles) or 'public' = any(roles))
  loop
    execute 'drop policy if exists ' || t;
  end loop;

  -- The old "signed-in users may read the signals" policy let any free account read open levels
  -- directly with the anon key, around the tier rules. Signals are read through /api/history only.
  if to_regclass('public.signals') is not null then
    execute 'drop policy if exists "signals_select_authenticated" on public.signals';
  end if;
end
$$;

-- Tables created later in public: no automatic access for the browser's keys.
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated;

-- The setup log's guard function: the server's key doesn't call it directly, the trigger does.
do $$
begin
  if to_regprocedure('public.setup_signals_guard()') is not null then
    execute 'revoke all on function public.setup_signals_guard() from public, anon, authenticated';
  end if;
end
$$;

-- Verification: fail loudly if any table in public is readable by the browser's keys.
do $$
declare
  bad text;
begin
  select string_agg(c.relname, ', ') into bad
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity;
  if bad is not null then
    raise exception 'Row level security is OFF on: %', bad;
  end if;

  select string_agg(distinct table_name, ', ') into bad
  from information_schema.role_table_grants
  where table_schema = 'public' and grantee in ('anon', 'authenticated');
  if bad is not null then
    raise exception 'The anon/authenticated roles still have privileges on: %', bad;
  end if;

  select string_agg(distinct tablename, ', ') into bad
  from pg_policies
  where schemaname = 'public' and ('anon' = any(roles) or 'authenticated' = any(roles) or 'public' = any(roles));
  if bad is not null then
    raise exception 'Policies still open these tables to the browser''s keys: %', bad;
  end if;
end
$$;

-- -----------------------------------------------------------------------------
-- Template, only if you ever add a user-editable profile table:
--
--   create table public.profiles (
--     id uuid primary key references auth.users (id) on delete cascade,
--     display_name text,
--     plan text not null default 'free',           -- written by the server only
--     stripe_customer_id text, subscription_status text, is_admin boolean not null default false
--   );
--   alter table public.profiles enable row level security;
--   revoke all on public.profiles from anon, authenticated;
--   grant select on public.profiles to authenticated;
--   grant update (display_name) on public.profiles to authenticated;   -- column-level: nothing else
--   create policy profiles_read_own on public.profiles for select to authenticated using (id = auth.uid());
--   create policy profiles_update_own on public.profiles for update to authenticated
--     using (id = auth.uid()) with check (id = auth.uid());
-- -----------------------------------------------------------------------------
