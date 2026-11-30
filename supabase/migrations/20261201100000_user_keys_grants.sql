-- ─────────────────────────────────────────────────────────────────────
-- Signed-in users may read, create and update their own `user_keys` row.
--
-- 20261201090000 created the table with RLS policies but without the grant
-- every other table carries (see weight_logs, recipes). The local stack grants
-- new tables to `authenticated` by default, so every test passed; production
-- does not, so the app could not read the row and stopped at "merit did not
-- answer". RLS still decides which row: only one's own.
--
-- No delete: the row goes with the account.
-- ─────────────────────────────────────────────────────────────────────

grant select, insert, update on public.user_keys to authenticated;
