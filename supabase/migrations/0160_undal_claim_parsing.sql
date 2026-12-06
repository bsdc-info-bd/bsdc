-- ---------------------------------------------------------------------------
-- 0160_undal_claim_parsing.sql — a claim that is absent must read as NULL.
--
-- `undal.current_uid()` shipped as:
--
--     select nullif(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', '')
--
-- The `nullif` guards the *result* of the arrow, not the cast. When the setting
-- exists but is empty — which is what `reset role` and a plain psql session
-- leave behind, and what `SET LOCAL` leaves in a transaction that has already
-- used it — `''::jsonb` raises `22P02: invalid input syntax for type json`
-- rather than returning NULL. Every trigger that asks "is a signed-in user
-- driving this?" therefore failed *closed with an error* on a connection with no
-- claims, which is the worst of both worlds: legitimate server-side writes
-- (fixtures, the migration runner, `prove-*.sql`) threw, and the message pointed
-- at a JSON parse rather than at the guard.
--
-- `undal.jwt_role()` was written correctly, with `nullif(..., '')::jsonb`. This
-- migration brings `current_uid()` into line and adds the one guard that makes
-- the whole family safe: a claims setting that is present but not valid JSON is
-- treated as absent. A malformed header is a client's problem to fix by signing
-- in again — it must not be a 500 on a write that has nothing to do with it.
-- ---------------------------------------------------------------------------

set search_path = public, undal, pg_temp;

-- ---------------------------------------------------------------------------
-- 1. Parse the claim block once, safely
-- ---------------------------------------------------------------------------

/**
 * The verified claims as JSONB, or NULL.
 *
 * `security invoker` and `immutable`-adjacent in intent (it is `stable`: it reads
 * a session setting). Marked `strict`-free on purpose — `current_setting` is
 * called with `missing_ok`, so there is no NULL input to short-circuit.
 *
 * The `case` is not defensive padding. PostgREST sets this to a JSON object; a
 * test harness sets it to `''`; a misconfigured proxy could set it to anything.
 * All three must land on the same answer.
 */
create or replace function undal.jwt_claims()
returns jsonb
language plpgsql
stable
as $$
declare
  v_raw text := current_setting('request.jwt.claims', true);
begin
  if v_raw is null or btrim(v_raw) = '' then
    return null;
  end if;
  begin
    return v_raw::jsonb;
  exception when others then
    -- Malformed is the same as absent. The caller then falls through to the
    -- `request.jwt.claim.role` fallback and, failing that, to "no user".
    return null;
  end;
end
$$;

comment on function undal.jwt_claims() is
  'Verified JWT claims as JSONB, or NULL when absent or malformed.';

-- ---------------------------------------------------------------------------
-- 2. Rebuild the readers on top of it
-- ---------------------------------------------------------------------------

create or replace function undal.current_uid()
returns text
language sql
stable
as $$
  select nullif(undal.jwt_claims() ->> 'sub', '')
$$;

comment on function undal.current_uid() is
  'Firebase uid from the verified claims, or NULL when unauthenticated.';

/**
 * The platform role attached to the request.
 *
 * `request.jwt.claim.role` is PostgREST's *database* role (`authenticated`,
 * `anon`, `service_role`); `claims ->> 'role'` is the same value from the full
 * block. `SET ROLE` shadows the first but not the second, which is why both are
 * consulted — and why a proof that needs service-role context must clear the
 * claims rather than only reset the role.
 */
create or replace function undal.jwt_role()
returns text
language sql
stable
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    nullif(undal.jwt_claims() ->> 'role', ''),
    ''
  )
$$;

-- ---------------------------------------------------------------------------
-- 3. Grants
-- ---------------------------------------------------------------------------

-- `jwt_claims` is new; `current_uid`/`jwt_role` already had theirs, but a
-- `create or replace` keeps existing grants — these are re-stated so the file
-- is self-contained and correct on a fresh database too.
grant execute on function undal.jwt_claims() to anon, authenticated, service_role;
grant execute on function undal.current_uid() to anon, authenticated, service_role;
grant execute on function undal.jwt_role() to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Restore the session search_path.
-- ---------------------------------------------------------------------------
--
-- This file sets `search_path` at session level (beginning of the file, and again
-- for some functions), which is how `undal` is reachable unqualified. Left set,
-- it leaks into every statement that runs after this migration on the same
-- connection — and `main-site`'s harness replays the whole migration directory
-- through one connection. Its next statement mentions `citext`, which lives in
-- `extensions`, and `extensions` is no longer on the path, so an unrelated
-- product's proof failed with `type "citext" does not exist`.
--
-- A migration must not change the session it is applied in. Restore the path the
-- session had on entry.
set search_path = public, extensions, pg_temp;
