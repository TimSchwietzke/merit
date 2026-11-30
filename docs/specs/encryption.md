# Encryption on the device

## Goal
Every user's personal data is encrypted on their own phone before it is sent,
so that nobody with access to the database (the operator in the Supabase
dashboard, a dump, a backup, a breach, the hosting provider) can read anyone's
weight, food or training. Nobody loses data because of it: not through the
switch-over, and not through a forgotten password. For everyone using merit.

## Context
- Production has held several accounts' real data since 2026-09-13 (CLAUDE.md,
  hard rule 6). Migrations are additive; every push is preceded by a backup
  the owner takes and a dump outside the repo.
- Today everything is stored readable. The password goes to Supabase Auth at
  every sign-in. There is no "forgot password" in the app; accounts are created
  by hand by the operator.
- User-scoped tables (all with RLS): `profiles`, `weight_logs`,
  `nutrition_goals`, `food_logs`, `logged_recipes`, `recipes`, `recipe_items`,
  `routines`, `routine_exercises`, `routine_days`, `scheduled_sessions`,
  `workouts`, `workout_sets`. Shared and readable by design: `foods`,
  `exercises` (GOAL.md §3).
- Four database functions compute on stored values: `log_recipe`,
  `update_logged_recipe`, `save_recipe`, `set_routine_exercises`. Several
  screens read logs joined to foods and exercises in one query.
- Training writes go to the device first (Dexie) and are sent from a queue
  (`src/lib/offline/*`); a set logged offline must still survive.
- JSON export (`src/features/account/export.ts`) and account deletion exist and
  must keep working.
- Owner decisions (2026-11-29/30): encrypt all personal content; nobody loses
  data to a forgotten password; Argon2id through the `hash-wasm` dependency;
  the minimum password length stays 8; reset and recovery mails go out from
  the project's Gmail account while merit stays invite-only; the privacy
  version is bumped; no second (staging) database: everything is rehearsed on
  the local Docker stack, against a restore of the production backup.
- Every user-facing string exists in German and English (hard rule 3), and UI
  changes get a `ui-slop-reviewer` pass.

## User Stories
- As a person using merit, I want my numbers to be unreadable to anybody but
  me, including whoever runs the server, so that I can log health data without
  having to trust them.
- As a person using merit, I want the switch to happen without losing or
  re-entering anything I have logged.
- As a person who forgot their password, I want to get back into my account
  with all my data.
- As the operator, I want to be unable to read users' data in the database,
  and still be able to help somebody who is locked out.
- As a person training in a basement, I want logging to keep working offline
  exactly as it does now.

## Acceptance Criteria

### What is protected
- **AC1:** Given any row in a user-scoped table written after the switch, When
  it is read in the Supabase dashboard or a dump, Then no weight, body fat,
  measurement, height, birth date, sex, activity level, goal, display name,
  nutrition target, food or exercise reference, amount, meal, recipe or routine
  name, ingredient, set (reps, weight, RIR) or note can be read from it.
- **AC2:** Given the same row, Then ids, the owning user, dates, timestamps,
  ordering (position, set number), whether a set is done, and the links
  between a user's own rows (recipe line, routine, workout) remain readable,
  so the server can still fetch one day and RLS still applies.
- **AC3:** The shared catalogue (`foods`, `exercises`) stays readable and shared.
- **AC4:** Given a sign-in after the switch, Then the password itself is never
  sent to Supabase; only a value derived from it on the device is.

### Switching over, per account
- **AC5:** Given an account that signs in for the first time after the
  release, When the password is accepted, Then the person chooses a new
  password of their own (different from the current one, which the operator
  set by hand) and that sets up encryption, in one step, before anything else.
  They then land where they would have landed, with all their data shown as
  before.
- **AC5a:** Given a new account, Then choosing their own password is the first
  step of the first-run setup (`WelcomePage`), before the name and the body
  numbers, because those are the first data the account writes and they are
  written encrypted.
- **AC6:** Given that account, Then its existing rows are encrypted in the
  background from that device, in small batches, and the work resumes where it
  stopped if the app is closed or the connection drops.
- **AC7:** Given an encrypted row, Then the readable copy of its values is kept
  until, for that account, every row is encrypted, every encrypted row decrypts
  to exactly the readable copy, and the recovery key has been verified (AC13).
  Only then is the readable copy removed, row by row. Any mismatch stops the
  removal for that account and changes nothing.
- **AC8:** Given an account that never signs in again, Then its data stays as
  it is: readable, never rewritten, never deleted. The readable columns are
  only dropped from the database after every account has switched, or after
  the owner has decided about the ones that have not.
- **AC9:** Given the switch, Then the JSON export produces the same content as
  before it, in the same shape.

### Everyday use
- **AC10:** Given an encrypted account, Then every screen shows the same
  numbers as before, in both languages, and logging food, weight and sets works
  as before.
- **AC11:** Given no connection, Then logging sets works as it does now, and a
  set logged offline is encrypted when it is sent, not before.
- **AC12:** Given a device that has been unlocked once, When the app is opened
  again, Then it does not ask for the password again until the person signs
  out. Signing out removes the key from the device.

### Never locked out
- **AC13:** Given encryption is set up for an account, Then a copy of that
  account's key is also locked with the operator's recovery key, whose private
  half exists only offline with the owner (password manager and paper), never
  on Vercel, Supabase or in the repo. Before any readable copy is removed
  (AC7), the owner's recovery tool has checked, without showing any data, that
  this copy opens.
- **AC14:** Given a person who forgot their password and is still signed in on
  a device, When they ask to change it, Then a code sent to their email
  confirms it, they choose a new password, and nothing else is needed.
- **AC15:** Given a person who forgot their password and has no signed-in
  device, When they request a reset, Then a code sent to their email confirms
  the address, they choose a new password, and the app says recovery is
  waiting, and to tell the person who invited them. The owner runs the recovery tool for that one
  account, which hands back a one-time code; the person types it in and is
  back with all their data. The tool never shows the data itself.
- **AC16:** Given a wrong or expired code, Then nothing changes and the person
  can ask for a new one.
- **AC17:** Given a password change from the account screen, Then the old
  password is checked on the device, and all data stays readable to the
  person afterwards.

### Legal
- **AC18:** The privacy notice (both languages) states what is encrypted, what
  stays readable, that the operator holds an offline recovery key and uses it
  only when asked, and that reset and recovery mails are sent through Google
  (Gmail). Its version is bumped, so everyone is asked for consent once.
- **AC19:** `docs/ART-30.md` (§4, §5, §6, §7, §8) and `docs/LEGAL-INPUTS.md`
  describe the same, including Google as a recipient and the condition that
  free Gmail is used only while merit stays invite-only.

## Edge Cases
- **The app is closed in the middle of the switch-over.** The next sign-in
  carries on; nothing is half-written in a way that hides data.
- **Two devices, one account.** The second device unlocks with the password and
  sees everything; edits from both do not overwrite each other silently.
- **An old browser tab still running the previous version** writes a readable
  row. The new version encrypts it later; nothing is lost.
- **Sets queued offline before the release** are sent after it, encrypted.
- **A food or exercise is never deleted** from the shared catalogue once rows
  point at it, because the database can no longer see those references.
- **An account the operator created by hand** whose first password the operator
  knows: covered by AC5 and AC5a, the operator's password is replaced before
  any key exists.
- **The recovery tool is run for the wrong email.** It does nothing without
  that account's pending recovery request.
- **The owner loses the recovery key.** No data is lost, but AC15 stops
  working until a new key is made and every account re-locks its copy on its
  next sign-in.

## Out of Scope
- Sharing data between users (GOAL.md §2.2 item 4); it needs its own design on
  top of this.
- Encrypting the shared catalogue, or hiding when somebody logs (timestamps)
  and how many rows a day has.
- Protection against a malicious version of the app itself being deployed:
  the operator ships the code that does the encrypting.
- A user-held recovery code (the operator recovery key replaces it).
- Changing how accounts are created (still by hand, still invite-only).

## Assumptions
- ASSUMPTION: Encryption is done with the browser's own crypto (AES-GCM) plus
  `hash-wasm` for Argon2id; no other dependency.
- ASSUMPTION: The device keeps its unlocked key in IndexedDB as a key the page
  can use but cannot export, never in `localStorage` (hard rule 4).
- ASSUMPTION: It ships as a series of pull requests, each one deployable on
  its own: the crypto library; reading foods and exercises by id; sign-in,
  set-up and recovery; encrypting new and existing rows; removing the readable
  copies; and, at least two releases later and after a backup, dropping the
  readable columns.
- ASSUMPTION: Every step that touches the database is rehearsed first on the
  local Docker stack with a restore of the owner's latest production backup,
  and the export of every account is compared before and after.
- ASSUMPTION: Reset and recovery mails use a code typed into the app rather
  than a link, because a link opened in a mail app's own browser cannot finish
  the sign-in.

## Decisions
- **Everyone chooses a new password at the switch** (owner, 2026-11-30): the
  operator set the first passwords by hand. For new accounts it is the first
  step of the first-run setup (AC5a).
- **Reset and recovery mails are kept 30 days** in the Gmail "Sent" folder,
  then deleted. There is no legal fixed period; the codes in them expire within
  the hour, so 30 days is generous rather than short. Gmail does not delete
  sent mail by age on its own: the owner deletes `in:sent older_than:30d` once
  a month, or a small Apps Script on a daily trigger does it.
- **Somebody waiting for recovery** is told to contact the person who invited
  them; everyone using merit knows the owner or somebody who does.

## Open Questions
- None.
