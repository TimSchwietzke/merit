-- `npm run db:test`: the German catalogue names landed, and nothing that already
-- had a German name was overwritten. Read-only; rolls back anyway.
begin;
select plan(6);

select is(
  (select name_de from public.exercises where name_en = 'Barbell Bench Press - Medium Grip'),
  'Bankdrücken (Langhantel)', 'an imported lift has its German name');

select is(
  (select name_de from public.exercises where name_en = 'Lying Leg Curls'),
  'Beinbeuger liegend', 'the movement comes first, the position after it');

select is(
  (select name_de from public.exercises where name_en = 'Barbell Hip Thrust'),
  'Hip Thrust (Langhantel)', 'English stays where German gyms say it in English');

select is(
  (select name_de from public.exercises where name_en = 'Bench press' and equipment = 'barbell'),
  'Bankdrücken', 'one of the original lifts keeps the name it had');

-- `Plank` arrived with the original lifts as `Unterarmstütz`, and the import
-- only taught it its muscles. The update must not have touched it.
select is(
  (select name_de from public.exercises where name_en = 'Plank'),
  'Unterarmstütz', 'a German name already there is not overwritten');

-- What is still identical in both columns is what German gyms say in English
-- (Butterfly, Push Press, Dead Bug, …), and nothing else.
select is(
  (select count(*)::int from public.exercises where source = 'seed' and name_de = name_en),
  51, 'only the names that are the same in both languages are still the same');

select * from finish();
rollback;
