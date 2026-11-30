-- `npm run db:test`: the key vault. Each account sees only its own keys; once
-- set up, the wrapped key can only change by promoting the next slot and the
-- recovery copy not at all; and the sign-in lookup does not tell which
-- addresses have accounts. Rolls back.
begin;
select plan(17);

insert into auth.users (id, aud, role, email) values
  ('7e570000-0000-0000-0000-0000000000a1', 'authenticated', 'authenticated', 'a@test.local'),
  ('7e570000-0000-0000-0000-0000000000b2', 'authenticated', 'authenticated', 'b@test.local');

-- Well-formed stand-ins for the wrapped keys.
create temporary table blob as select
  '1.' || repeat('A', 16) || '.' || repeat('B', 40) as pw1,
  '1.' || repeat('C', 16) || '.' || repeat('D', 40) as pw2,
  '1.' || repeat('E', 16) || '.' || repeat('F', 40) as pw3,
  'e2.' || repeat('G', 87) || '.1.' || repeat('H', 16) || '.' || repeat('I', 40) as esc1,
  'e2.' || repeat('J', 87) || '.1.' || repeat('K', 16) || '.' || repeat('L', 40) as esc2;
grant select on blob to authenticated;

set local role authenticated;
set local request.jwt.claims = '{"sub": "7e570000-0000-0000-0000-0000000000a1", "role": "authenticated"}';

insert into public.user_keys (user_id, kdf_params, kdf_salt, dek_by_password, dek_by_escrow)
select '7e570000-0000-0000-0000-0000000000a1', '{"kdf":"argon2id","memoryKiB":65536,"iterations":3,"parallelism":1}',
       repeat('s', 22), pw1, esc1 from blob;

select lives_ok(
  $$ update public.user_keys set dek_by_password = (select pw2 from blob), dek_by_escrow = (select esc2 from blob) $$,
  'while being set up, the row can be written again');

update public.user_keys set auth_upgraded_at = now();

select throws_ok(
  $$ update public.user_keys set dek_by_password = (select pw3 from blob) $$,
  'P0001', 'user_keys: the password wrap changes only by promoting next_*',
  'once set up, the wrapped key cannot simply be overwritten');

select throws_ok(
  $$ update public.user_keys set dek_by_escrow = (select esc1 from blob) $$,
  'P0001', 'user_keys: the recovery copy cannot be replaced',
  'the recovery copy cannot be replaced');

select throws_ok(
  $$ update public.user_keys set auth_upgraded_at = null $$,
  'P0001', 'user_keys: auth_upgraded_at is fixed once set',
  'set up stays set up');

select lives_ok(
  $$ update public.user_keys set next_kdf_params = kdf_params, next_kdf_salt = repeat('t', 22),
                                 next_dek_by_password = (select pw3 from blob) $$,
  'a password change writes the next slot');

select throws_ok(
  $$ update public.user_keys set dek_by_password = (select pw1 from blob) $$,
  'P0001', 'user_keys: the password wrap changes only by promoting next_*',
  'with a next slot, a different key still cannot be put in');

select lives_ok(
  $$ update public.user_keys set kdf_params = next_kdf_params, kdf_salt = next_kdf_salt,
       dek_by_password = next_dek_by_password,
       next_kdf_params = null, next_kdf_salt = null, next_dek_by_password = null $$,
  'promoting the next slot is allowed');

select is((select dek_by_password from public.user_keys), (select pw3 from blob), 'and it took');

-- B sees nothing of A's, and cannot change it.
set local request.jwt.claims = '{"sub": "7e570000-0000-0000-0000-0000000000b2", "role": "authenticated"}';
select is((select count(*)::int from public.user_keys), 0, 'another account sees no keys');
update public.user_keys set next_kdf_salt = repeat('x', 22) where user_id = '7e570000-0000-0000-0000-0000000000a1';
select throws_ok(
  $$ insert into public.user_keys (user_id, kdf_params, kdf_salt, dek_by_password, dek_by_escrow)
     select '7e570000-0000-0000-0000-0000000000a1', '{"kdf":"argon2id"}', repeat('s', 22), pw1, esc1 from blob $$,
  '42501', null, 'and cannot write a row for it');

-- The sign-in lookup, as somebody signed out.
reset role;
set local role anon;

select is((public.auth_params('a@test.local') -> 'slots' -> 0 ->> 'kdf_salt'), repeat('t', 22),
  'a set-up account gets its own salt');
select is((public.auth_params('A@Test.local ') ->> 'legacy')::boolean, false,
  'case and spaces in the address do not matter, and it is not legacy');
select is((public.auth_params('b@test.local') ->> 'legacy')::boolean, true,
  'an account not set up yet is legacy');
select is((public.auth_params('nobody@test.local') ->> 'legacy')::boolean, false,
  'an unknown address looks like a set-up account');
select is(public.auth_params('nobody@test.local'), public.auth_params('nobody@test.local'),
  'and gets the same made-up salt every time');
select isnt(public.auth_params('nobody@test.local') -> 'slots' -> 0 ->> 'kdf_salt',
            public.auth_params('someone@test.local') -> 'slots' -> 0 ->> 'kdf_salt',
  'a different one per address');
select ok(public.auth_params('a@test.local')::text !~ 'dek|escrow',
  'it never hands out a wrapped key');

select * from finish();
rollback;
