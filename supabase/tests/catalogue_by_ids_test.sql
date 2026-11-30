-- `npm run db:test`: foods and exercises by id answer a signed-in user with
-- exactly the rows asked for, and nobody signed out. Rolls back.
begin;
select plan(5);

insert into auth.users (id, aud, role, email) values
  ('7e570000-0000-0000-0000-0000000000c3', 'authenticated', 'authenticated', 'c@test.local');

insert into public.foods (id, name, source, kcal_100g, fat_100g, carbs_100g, protein_100g) values
  ('7e570000-0000-0000-0000-00000000f101', 'Haferflocken', 'community', 372, 7, 59, 13.5),
  ('7e570000-0000-0000-0000-00000000f102', 'Skyr', 'community', 63, 0.2, 4, 11);

set local role authenticated;
set local request.jwt.claims = '{"sub": "7e570000-0000-0000-0000-0000000000c3", "role": "authenticated"}';

select is(
  (select count(*)::int from public.foods_by_ids(array[
    '7e570000-0000-0000-0000-00000000f101',
    '7e570000-0000-0000-0000-00000000f102',
    '7e570000-0000-0000-0000-00000000f999'
  ]::uuid[])),
  2, 'returns the foods that exist, and skips an id that does not');

select is(
  (select name from public.foods_by_ids(array['7e570000-0000-0000-0000-00000000f102']::uuid[])),
  'Skyr', 'returns the row asked for');

select is(
  (select count(*)::int from public.exercises_by_ids(
    array(select id from public.exercises where name_en in ('Bench press', 'Deadlift'))
  )),
  2, 'returns exercises by id');

select is(
  (select count(*)::int from public.foods_by_ids(array[]::uuid[])),
  0, 'an empty list returns nothing');

reset role;
set local role anon;
select throws_ok(
  $$ select * from public.foods_by_ids(array['7e570000-0000-0000-0000-00000000f101']::uuid[]) $$,
  '42501', null, 'nobody signed out may call it');

select * from finish();
rollback;
