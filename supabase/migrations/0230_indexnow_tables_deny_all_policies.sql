-- ---------------------------------------------------------------------------
-- Deny-all RLS policies for the IndexNow tables (0228 follow-up).
--
-- 0228 enabled row level security on `public.indexnow_queue` and
-- `public.indexnow_settings` with no policies, intending "only the definer
-- RPCs touch these". That is sound access control but fails the repository
-- invariant enforced by `scripts/db-push.mjs --verify` (and database.yml):
-- every table in public has at least one policy. The invariant exists so a
-- forgotten `enable row level security` can never masquerade as a locked
-- table; these two tables are locked by design, so they say so explicitly
-- with a deny-all policy each — the same posture as 0099/0150's internal
-- tables. Behaviour is unchanged: SECURITY DEFINER RPCs
-- (`indexnow_pending`, `indexnow_mark_sent`, the enqueue trigger function)
-- bypass the policies exactly as they bypassed the policy-less RLS, and
-- anon/authenticated still see nothing. Idempotent: drop-if-exists first.
-- ---------------------------------------------------------------------------

drop policy if exists indexnow_queue_deny_all on public.indexnow_queue;
create policy indexnow_queue_deny_all on public.indexnow_queue
  for all to public using (false) with check (false);

comment on policy indexnow_queue_deny_all on public.indexnow_queue is
  'Deny-all by design (0230): only the SECURITY DEFINER IndexNow RPCs touch this queue.';

drop policy if exists indexnow_settings_deny_all on public.indexnow_settings;
create policy indexnow_settings_deny_all on public.indexnow_settings
  for all to public using (false) with check (false);

comment on policy indexnow_settings_deny_all on public.indexnow_settings is
  'Deny-all by design (0230): the pg_net poke settings are operator-only.';
