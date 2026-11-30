# What is left

Everything still open, in the order it will be done. `GOAL.md` says what the
product is; this says what is missing from it and why it is where it is.

The order is the owner's (2026-11-30): **safety, then encryption, then making
the app something people want to use every day, then the brand.** Usability
beats everything else, as long as it is safe and works.

---

## 1. Encryption on the device

Every user's personal data is encrypted on their phone before it reaches
Supabase, so the operator cannot read anyone's weight, food or training in the
database, a dump, a backup or a breach.

- **Scope:** every value and every reference that reveals content (which food,
  which exercise, recipe and routine names, notes). Readable: ids, dates,
  timestamps, ordering, and the shared catalogue.
- **Keys:** Argon2id (`hash-wasm`, approved) from the password, on the device.
  Supabase Auth gets a derived value, never the password itself.
- **Nobody loses data to a forgotten password.** Recovery is the signed-in
  device, or an operator recovery key kept offline and used only on request.
  Reset and recovery mails go out through the project's Gmail account.
- **Production holds several accounts and none of it may be lost.** Each account
  converts itself on its next sign-in, plaintext stays until that account is
  verified, and a backup comes before every push.
- The privacy notice, ART-30 and LEGAL-INPUTS change with it, and the privacy
  version is bumped, so everyone is asked for consent once more.
- Spec first: `docs/specs/encryption.md`, approved before any code.

---

## 2. Daily use: food, the gym, and less on each screen

What costs time every day, most expensive first.

### Food logging
- **Repeat a meal, or a whole day, in one tap** (GOAL §5: "matters more than
  any other feature"). Nothing does this today.
- The portion form opens on breakfast whatever the time, with an empty amount.
  The meal should come from the section's own add button or the time of day;
  a recent food should come back with the amount and meal it had last time.
- Favourites (GOAL §5); a serving/grams switch instead of a hint text.
- The day's log is the last thing on `/food`, under the ring, eight nutrient
  rows, two stat cards and the streak. It should come first, with the detail
  folded.
- Add-food keeps its state out of the URL, so the phone's back gesture drops
  what was picked. The catalogue could search as you type; only Open Food
  Facts needs the button.

### The gym
- Starting a routine needs the network: routines are not mirrored to the
  device. **There is no service worker either**, so opening the app with no
  signal does not load it at all; the offline test only cuts the API.
- Every logged set refetches 180 days of sets. On a gym connection that is the
  slow part.
- The session should show the current exercise open and fold what is done.
- A rest day has no way into free logging.
- The training day uses arrows to change date; food and the week use the week
  strip. The week forgets the selected day.

### Folding (DESIGN.md §7)
- "A logging screen never hides content" made the long screens long. The rule
  changes first: secondary detail may be folded, each screen decides what
  starts folded, and what someone folds is remembered on their device.

### Consistency
- Two back controls going to two places on six screens; five ways to delete;
  loading and error states that look like "nothing logged"; errors that say
  "reload" with no button; stray "new recipe" and "new routine" rows when an
  editor is left; controls that shrink below 44px between `md` and `lg`.
- Copy: remove vs delete, add vs create vs make, "one set more", text arrows
  used as icons. The food page's 7-day average shows a dash when it has nothing.

### Cardio
- `src/features/cardio/CardioPage.tsx` is a placeholder holding a nav tab.
  Minimum: type, duration, optional distance and heart rate, its own table,
  encrypted from the start. The list of types is a product call: spec first.

### Charts and the rest of GOAL §2.1
- Strength progression per exercise; calories and macros over time.
- Body measurements: the `measurements` column exists, nothing writes to it.
- Weight chart series toggles (GOAL §5).

---

## 3. The brand: the design as it is, made consistent

- `DESIGN.md` has drifted from the code: the dark palette and Appendix A, the
  nav section, the panel radius, the type ceiling, the scroll animations, the
  manifest. The code is what shipped; the document catches up.
- A real mark and icon: the current one is a generic capital M, the brand is a
  lowercase `merit` in Plex. Then iOS startup images, the home-screen title,
  status bar, and a `theme-color` per theme.

---

## Later

- **Portfolio repo:** README with screenshots, features, architecture and data
  licences (ODbL, CC0, Unlicense, MIT); `humans.txt`; the source link in
  settings (DESIGN.md §15).
- **Water tracker:** glasses or millilitres per day with a target. A counter
  with a plus button, not a hydration programme.
- **Apple Health / wearables** (GOAL §2.2 item 3): steps and active calories.
  A web app cannot read HealthKit; scope it (file import, a shortcut) before
  promising it.
- **Social** (GOAL §2.2 item 4): with encryption, sharing needs keys shared
  between users. Much harder than it was; plan it as its own thing.
- **Demo account:** makes merit publicly reachable, which ends the "no imprint
  needed" position (`LEGAL-INPUTS.md` §1) and the free-Gmail arrangement. Decide
  the imprint first. It must be read-only in RLS, not in the UI.
- **Self-hosting:** one compose file for a home server. Deferred 2026-10-04.
- **Accessibility pass:** keyboard, focus rings, contrast in both themes,
  labels on icon-only buttons, reduced motion. Basics are in, nothing verified.
- **Ultrareview** (`/code-review ultra`) once encryption has landed, so it
  reviews the shape the app keeps. User-triggered and billed.
- **No `llms.txt`.** merit is a login wall that asks not to be indexed; one
  would advertise a service nobody outside the group can reach.

---

## Done since the last version of this file

Recipes and saving a meal as one (#36, #38); German names for all 876
exercises, searchable in both languages (#41); the dashboard's training line
and weights that keep their plates (#40); the `ui-slop-reviewer` agent (#39);
CI on every pull request.

---

## House style

- **No em dashes** in anything a person reads: UI strings, documentation, code
  comments. A colon, a comma, brackets or a full stop does every job one did.
  The `ui-slop-reviewer` agent checks for them.
- Em dashes in the legal texts (`documents.ts`) are left as they are, on the
  owner's call.
