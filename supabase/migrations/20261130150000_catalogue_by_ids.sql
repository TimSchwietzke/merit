-- ─────────────────────────────────────────────────────────────────────
-- Foods and exercises by id, for a client that joins them itself.
--
-- Encryption on the device (docs/specs/encryption.md) encrypts which food a
-- log row is and which exercise a set is. The database can then no longer
-- embed `foods (...)` or `exercises (...)` into a log query, so the app reads
-- its rows first and asks for the catalogue entries by id.
--
-- A function rather than `.in('id', [...])`: it is called with POST, so a
-- long list of ids has no URL length to fit into, and the ids of what
-- somebody ate do not end up in request URLs and their logs.
--
-- `security invoker`: the caller's own rights apply, and both tables are
-- readable by every signed-in user already (GOAL.md §3). Nothing here grants
-- anything new. Additive: no table or column changes.
-- ─────────────────────────────────────────────────────────────────────

create function public.foods_by_ids(ids uuid[])
returns setof public.foods
language sql
stable
security invoker
set search_path = ''
as $$
  select * from public.foods where id = any (ids);
$$;

create function public.exercises_by_ids(ids uuid[])
returns setof public.exercises
language sql
stable
security invoker
set search_path = ''
as $$
  select * from public.exercises where id = any (ids);
$$;

revoke execute on function public.foods_by_ids(uuid[]) from public, anon;
revoke execute on function public.exercises_by_ids(uuid[]) from public, anon;
grant execute on function public.foods_by_ids(uuid[]) to authenticated;
grant execute on function public.exercises_by_ids(uuid[]) to authenticated;
