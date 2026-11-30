-- ─────────────────────────────────────────────────────────────────────
-- The key vault: one row per account (docs/specs/encryption.md).
--
-- Each account has one random data key that will encrypt its rows. It is never
-- stored as it is, only wrapped: by a key from the person's password
-- (`dek_by_password`) and by the operator's offline recovery key
-- (`dek_by_escrow`). The password itself never reaches the server: Supabase
-- Auth is given a value derived from it on the device, and so is this table.
--
-- A password change writes the new wrap into the `next_*` slot first, changes
-- the Auth secret, then promotes `next_*` into place. Whatever step a crash
-- interrupts, one of the two slots still opens the key.
--
-- Nothing is encrypted with these keys yet; that is the next release. This
-- table only has to exist, and be impossible to break, before then.
-- ─────────────────────────────────────────────────────────────────────

create extension if not exists pgcrypto with schema extensions;

create table public.user_keys (
  user_id              uuid primary key references auth.users (id) on delete cascade,
  kdf_params           jsonb not null check (kdf_params ->> 'kdf' in ('argon2id', 'pbkdf2-sha256')),
  kdf_salt             text  not null check (kdf_salt ~ '^[A-Za-z0-9_-]{22}$'),
  dek_by_password      text  not null check (dek_by_password ~ '^1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22,}$'),
  dek_by_escrow        text  not null check (dek_by_escrow ~ '^e2\.[A-Za-z0-9_-]{87}\.1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22,}$'),
  next_kdf_params      jsonb check (next_kdf_params ->> 'kdf' in ('argon2id', 'pbkdf2-sha256')),
  next_kdf_salt        text  check (next_kdf_salt ~ '^[A-Za-z0-9_-]{22}$'),
  next_dek_by_password text  check (next_dek_by_password ~ '^1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22,}$'),
  -- Set once Supabase Auth holds the derived secret instead of the password.
  auth_upgraded_at     timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  check ((next_kdf_params is null) = (next_kdf_salt is null) and (next_kdf_salt is null) = (next_dek_by_password is null))
);

comment on table public.user_keys is
  'One per account: its data key, wrapped by the password-derived key and by the operator recovery key. Never the key itself.';

alter table public.user_keys enable row level security;

create policy "own keys: read" on public.user_keys
  for select to authenticated using (user_id = (select auth.uid()));
create policy "own keys: create" on public.user_keys
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "own keys: update" on public.user_keys
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
-- No delete policy: the row goes with the account (on delete cascade).

create trigger user_keys_set_updated_at
  before update on public.user_keys
  for each row execute function public.set_updated_at();

-- ── The guard ─────────────────────────────────────────────────────────
-- Once an account is set up, the wrapped key that its data will depend on can
-- only be replaced by promoting the `next_*` slot, and the recovery copy not at
-- all. A bug in the app that tried to overwrite them would otherwise be the one
-- way to lose an account's data for good; here it is an error instead.
create function public.user_keys_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.user_id <> old.user_id then
    raise exception 'user_keys: user_id is fixed';
  end if;

  if old.auth_upgraded_at is null then
    return new;  -- still being set up: nothing depends on it yet
  end if;

  if new.auth_upgraded_at is distinct from old.auth_upgraded_at then
    raise exception 'user_keys: auth_upgraded_at is fixed once set';
  end if;
  if new.dek_by_escrow <> old.dek_by_escrow then
    raise exception 'user_keys: the recovery copy cannot be replaced';
  end if;
  if new.dek_by_password <> old.dek_by_password
     and (old.next_dek_by_password is null
          or new.dek_by_password <> old.next_dek_by_password
          or new.kdf_salt <> old.next_kdf_salt
          or new.kdf_params <> old.next_kdf_params) then
    raise exception 'user_keys: the password wrap changes only by promoting next_*';
  end if;
  return new;
end;
$$;

create trigger user_keys_guard
  before update on public.user_keys
  for each row execute function public.user_keys_guard();

-- ── Sign-in parameters ────────────────────────────────────────────────
-- Before signing in, the device needs the account's salt and key-derivation
-- parameters to turn the password into the Auth secret. They are not secret,
-- but which addresses have accounts is: an address with no account gets a
-- made-up salt that is stable for that address (an HMAC under a pepper only
-- the database knows), so the answer looks the same either way.
--
-- `legacy` is true for an account that has not been set up yet; its device
-- may still send the plain password, once, to get to the setup screen.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table private.auth_pepper (
  id     boolean primary key default true check (id),
  pepper bytea not null
);
insert into private.auth_pepper (pepper) values (extensions.gen_random_bytes(32));

create function public.auth_params(email text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  found_user uuid;
  keys public.user_keys;
  fake text;
  slots jsonb;
begin
  select u.id into found_user from auth.users u where lower(u.email) = lower(trim(auth_params.email));
  if found_user is not null then
    select * into keys from public.user_keys k where k.user_id = found_user;
  end if;

  if keys.user_id is null then
    fake := rtrim(translate(encode(substring(extensions.hmac(convert_to(lower(trim(auth_params.email)), 'UTF8'),
              (select p.pepper from private.auth_pepper p), 'sha256') from 1 for 16), 'base64'), '+/', '-_'), '=');
    return jsonb_build_object(
      'legacy', found_user is not null,
      'slots', jsonb_build_array(jsonb_build_object(
        'kdf_params', '{"kdf": "argon2id", "memoryKiB": 65536, "iterations": 3, "parallelism": 1}'::jsonb,
        'kdf_salt', fake)));
  end if;

  slots := jsonb_build_array(jsonb_build_object('kdf_params', keys.kdf_params, 'kdf_salt', keys.kdf_salt));
  if keys.next_kdf_salt is not null then
    slots := slots || jsonb_build_object('kdf_params', keys.next_kdf_params, 'kdf_salt', keys.next_kdf_salt);
  end if;
  return jsonb_build_object('legacy', keys.auth_upgraded_at is null, 'slots', slots);
end;
$$;

revoke execute on function public.auth_params(text) from public;
grant execute on function public.auth_params(text) to anon, authenticated;
