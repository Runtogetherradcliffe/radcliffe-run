<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# Critical invariants

These rules exist because breaking them has taken down live functionality before.
Full background in `docs/ARCHITECTURE.md`. Read this whole file before changing code.

**Keep the docs current as you go.** Before ending a turn that changed any of: an
`/api/**` route's auth or contract, the DB schema (a `supabase-migration*.sql`, a table,
column, index, or RLS policy), an env var, a cron, or one of the invariants below - update
`AGENTS.md` and/or `docs/ARCHITECTURE.md` in the SAME change so they never lag reality. A
`Stop` hook (`scripts/docs-freshness-check.sh`) flags this if code changed without a
matching doc edit; treat that reminder as a blocking checklist item, not a suggestion.

## Database and auth

- **`members.id` is NOT the Supabase auth UUID.** It is `gen_random_uuid()` assigned at
  registration. Never write an RLS policy as `auth.uid() = id` - it will never match.
  Member self-access RLS must use `(SELECT auth.email()) = email`.
- **`members` writes are SERVICE-ROLE ONLY - `authenticated` and `anon` have SELECT,
  never a write grant.** The self-access policy is `FOR ALL` and scopes to the caller's
  own row, but RLS CANNOT restrict which columns are written, so any write grant let a
  member PATCH their own `is_run_leader=true` straight to PostgREST (-> leader -> all
  emergency PII) or DELETE+re-INSERT a leader row, and a WITH CHECK (true) anon INSERT
  let anyone with the public anon key plant a leader row - or a duplicate-email row that
  locks a leader out of the register (the unique key is `(email,first_name,last_name)`
  and lookups use `.maybeSingle()`, which errors on >1 row). Fixed Jul 2026 -
  `supabase-migration-members-write-lockdown.sql` revokes every write verb from both
  roles and drops the "Anon can register" policy. Nothing in the app needs those grants:
  the only non-service client (`components/ThemeProvider.tsx`) just SELECTs, and profile
  edits (`/api/profile`), registration (`/api/join`), deletion and leader-setting
  (`/api/admin/members/[id]`) all use the service role. NEVER re-grant INSERT/UPDATE/
  DELETE on `members` to `authenticated`/`anon` or recreate an anon INSERT policy;
  since 17 Jul 2026 `db-diff` DOES diff table/column GRANTs and raises a members
  write-lockdown alarm, so a re-grant is caught as dev/prod drift AND against
  intent (per project, even if both are identically wrong); `tests/access`
  remains the behavioural guard. Since 18 Jul that alarm runs WEEKLY and
  unattended (`.github/workflows/db-drift.yml`, Mondays 08:00 UTC plus manual
  dispatch), because until then db-diff ran only when someone remembered to type
  it, and nobody did. The job FAILS on an alarm and on a config/connection
  failure (db-diff exit 2, or unreadable output - "could not check" must never
  read as "nothing wrong"), but only WARNS on dev/prod drift, which is normal
  while dev is ahead of prod: a job that goes red every week for an ordinary
  reason gets ignored, and an ignored guard is what this replaced. Needs repo
  secrets `DBDIFF_DEV_DB_URL` / `DBDIFF_PROD_DB_URL`.
- **Admin and leader pages must use `supabaseAdmin()`** (service role, bypasses RLS) -
  see `lib/supabase.ts`. The user-JWT client (`utils/supabase/server.ts`) is subject to
  RLS and returns no rows for queries that scan all members. A past security fix that
  narrowed RLS broke every admin/leader page that relied on the wrong client.
- **`app/api/join/route.ts` INSERTs every member column unconditionally** (including
  `c25k_session` for regular signups). Any column referenced there that is missing from
  the production `members` table breaks registration for ALL users. Before deploying any
  change to this file, verify every column in the INSERT exists on production.
- Schema changes go to production Supabase BEFORE the code that uses them is deployed.
- **Every `/api/admin/*` route must call `requireAdmin()`** (`lib/admin.ts`) - a bare
  `getUser()` check is NOT enough. `middleware.ts` gates `/admin/*` *pages* but does NOT
  cover `/api/admin/*` API paths, so a route that only checks "is there a session" is
  callable by any signed-in member. Eight routes shipped this way and were fixed (Jul
  2026); do not reintroduce the pattern in a new admin route.
- **Every `/admin` PAGE calls `requireAdminPage()` itself** (`lib/admin.ts`, Dec 2026).
  `middleware.ts` still gates `/admin`, but the pages read with the service role, so
  they must not depend on it alone. `tests/admin-pages-require-admin.test.ts` enforces it.
- **Admins come from the `ADMIN_EMAILS` env var only** (`lib/adminEmails.ts`, Jan 2027).
  Use `isAdminEmail()`; never put a fallback list back in the code. The repo is public,
  and an unset variable must mean no admins. Set it in Vercel for Production AND Preview.
- **`members.email` is NOT unique - never look a member up by email with `.single()` or
  `.maybeSingle()`** (Dec 2026). Families share an address (the unique key is email plus
  names), and those calls turn two rows into an error that reads as "no such member" or
  "not a leader". Use `lib/memberLookup.ts` (`memberByEmail`, `membersByEmail`,
  `leaderByEmail`); the choice of row lives in `lib/memberPick.ts` (active, then leader,
  then oldest). A failed lookup must THROW, not read as "not a leader": the app treats a
  403 from a leader route as a revoked leader and wipes the offline emergency contacts.
  A profile edit changes one record; account deletion removes that person (every copy of
  the same name) and keeps the sign-in if someone else is still on the address.
- **Admin-only tables are service-role only - never grant them an `authenticated` RLS
  policy.** Admin identity is the `ADMIN_EMAILS` env allowlist, NOT a Postgres role, so
  RLS cannot express "admins only": an `authenticated` grant exposes the table to every
  member. Admin pages/routes read these tables with `supabaseAdmin()` (bypasses RLS).
  This applies to `scheduled_emails`, `email_send_log`, `email_snippets`,
  `push_subscriptions` (manage), the write side of `runs`/`posts`/`route_descriptions`,
  and the native-app tables `attendance`, `push_tokens`, `push_send_log` (Jul 2026 -
  RLS enabled, NO policies; all access via leader-gated or validated API routes), plus
  the recognition tables `attendance_seeds`, `run_leadership`, `awards` (Jul 2026, same
  treatment - attendance history is personal data).
- **`push_tokens` is the per-device installed-runtime record (Sept 2026) - for
  PUSH-ENABLED phones only.** The native app sends `runtime`, `update_id`,
  `app_build` on every `POST /api/push/register`; the route stores them
  (nullable, bad values become NULL, never a refusal - `lib/pushDeviceFields.ts`).
  When the question is "which phones are still on the old build", query this
  table rather than the Play Console (which has no per-tester version view);
  rtr-app's `fleet-runtimes.json` retirements key off it. COVERAGE LIMIT, found
  6 Sept 2026 with a real tester: a phone registers only if it completed the
  notifications primer AND the OS permission is granted - the app's launch sync
  returns early otherwise and nothing else sends the fields. So a phone missing
  from this table may be on any runtime; it is not evidence of anything. Paul's
  decision (6 Sept 2026): accept the limit for now (leaders need pushes for
  Thursday announcements anyway); revisit before the December Play closed test.
  Keep the fields optional: older app versions send none.
- **Attendance counting: the unit is a NIGHT, never an attendance row.** 8k attendance
  is recorded against the 5k anchor run row and Jeffing has no row of its own, so any
  lifetime count MUST be `COUNT(DISTINCT runs.date)` over qualifying runs
  (`run_type IN ('regular','c25k')`, not cancelled - socials/walks never count), plus
  the member's `attendance_seeds` offsets. Use `lib/recognition.ts`; do not write a new
  counter. Leadership is `run_leadership` (auto-written at check-in for `is_run_leader`
  members - leading implies attending); NEVER infer it from `attendance.recorded_by`
  (who tapped) or `runs.leader_name` (empty free text). Backfill sources live in
  gitignored `data/` dirs (names/emails/phone ids - the repo is PUBLIC); people who
  never registered are never imported. Decision record:
  `docs/ATTENDANCE_RECOGNITION_BRIEF.md`.
- **Bearer tokens are a first-class auth transport (Jul 2026).** `lib/apiAuth.ts`
  (`getUserFromRequest` / `requireLeader`) accepts `Authorization: Bearer <supabase
  access token>` alongside session cookies - the native app authenticates this way.
  New app-facing routes must use these helpers, NOT a bare cookie client; an explicit
  Bearer that fails validation must NOT fall back to cookies. Leader-gated routes
  (`/api/leader/*`) check `is_run_leader` server-side via the service role.
- **RLS is version-controlled in `supabase-rls-baseline.sql`** - the single source of
  truth for every policy. Policies live in the Supabase projects (not code) and once
  drifted between dev and prod. Any RLS change edits that file, is applied to BOTH the
  dev and production projects, and is verified with the `tests/access` harness
  (`npm run test:access`) before merge. Dev now mirrors production exactly - keep it that
  way.

## Runs sync (Google Sheet)

- **The Thursday sheet's "On tour meeting location map" column (AH) is shared with
  other systems** - a Google Apps Script builds a public calendar from the same sheet,
  and it's also read by the separate Abingdon app project. Both expect a plain Google
  Maps share URL there. Do NOT repurpose that column's format (e.g. storing raw
  coordinates instead of a URL) - doing so once broke the calendar event descriptions
  and needed a manual fix on production data. `app/api/admin/runs/sync/route.ts`
  resolves the URL to lat/lng itself at sync time (`lib/mapLink.ts`, follows
  short-link redirects) and caches the result in `runs.meeting_lat`/`meeting_lng` -
  keep any future map-precision work internal to this DB, never by changing what goes
  in the sheet.
- **`runs.start_time` NULL means "the club convention applies"** (7:00pm, meet from
  6:45pm) - it is not missing data. Only the social sheet has time columns; the
  Thursday sheet has none, so Thursday and C25K rows are written NULL deliberately.
  Do NOT "fix" this by stamping 19:00 on them: the site, the app's `hasClubTime()`
  and the calendar button all key off NULL to tell a display default apart from a
  real sheet value. `end_time` exists for calendar durations - do not render it as a
  finish-time promise on a run card. Both fields must stay in the sync's explicit
  UPDATE column list (`app/api/admin/runs/sync/route.ts`), not just the insert, or
  runs already in the DB never receive their times.
- **Render times through `lib/runTimes.ts`, in the app's words** (Aug 2026). The site
  says "Sets off 9:00am - back about 9:30am", matching the native app, on the home
  social cards and the run detail page. `formatClock`/`formatRunTimeLine` return NULL
  for a NULL `start_time` so each caller keeps its own 7pm default rather than the
  helper inventing one; the "back about" hedge is how `end_time` is allowed to appear
  at all, so keep that wording and do not print it as a bare finish time. A run with a
  real `start_time` also gets it in the detail page's `Event` JSON-LD `startDate`
  (plus `endDate` when there is an end time) instead of the 7pm assumption.
- **The sheet's Event ID (col AC) is a run's identity, so the sheet's DATE wins**
  (10 Nov 2026). The sync matches existing runs by `google_event_id` across every
  run from today on (not just the dates in the sheet) and its UPDATE includes `date`,
  so a date corrected in the sheet MOVES the run. Before this, a bad paste synced
  60 runs a week early, the corrected sheet updated their names but never their
  dates, and the bad rows had to be deleted by hand. Keep `date` in the UPDATE list
  and keep the lookup unbounded by sheet dates. The sync still never deletes a run
  that has left the sheet.
- **"No run" weeks** (Nov 2026, `lib/noRun.ts`). A Thursday row whose route name(s)
  are "No run" (Christmas Eve, New Year's Eve) is stored `cancelled = true` on every
  sync, so push, check-in, email route blocks and attendance counting all skip it as
  they skip any cancelled run. The home page and run page SHOW it as "No run this
  Thursday" instead of hiding it; a run cancelled by hand (real route name) is still
  hidden as before. The sync only ever sets `cancelled` for those rows (true for "No
  run", false when a former "No run" row gets a real route) and otherwise leaves it
  alone, so an admin's manual cancellation survives every sync - do not add a plain
  `cancelled` to the UPDATE list.

- **Jeffing is set on INSERT from the distance** (17 Nov 2026, `lib/jeffing.ts`).
  The Thursday sheet has no jeffing column; the 5k row gets `has_jeffing = true`,
  the 8k row false. It is deliberately NOT in the sync's UPDATE list, so an admin
  who switches jeffing off for one night keeps that. Before this the sync inserted
  false for every row, and the runs re-created after the 10 Nov clean-up all lost
  jeffing (restored by a one-off update on 17 Nov).

- **C25K sessions are generated, not synced** (18 Nov 2026, `lib/c25kSessions.ts`,
  `POST /api/admin/c25k/sessions`). Every C25K session is its own `runs` row
  (`run_type = 'c25k'`), Thursday included - never a group on the regular Thursday
  run (Paul, 12 Nov 2026). The admin button saves the form's start date and builds them
  from it, and
  keys them `c25k-<year>:w<NN>:<tue|thu|grad>` in `google_event_id`; keep that key
  stable, as re-pressing relies on it to update rather than duplicate. Before the
  C25K sessions appear ONLY in the cohort's own area (Paul, 18 Nov 2026): the home
  page, the sitemap and the weekly note's anchor exclude `c25k`, and the general weekly
  email's route block excludes it (`lib/emailRuns.ts`, shared by send and preview). An
  email sent to the "C25K cohort" (`recipient_filter = 'c25k'`) shows that week's C25K
  sessions instead, each linking to `/c25k/programme`. Any NEW query that lists runs
  generally must exclude `c25k` too. The native app does the same in its own code (a
  C25K tab for cohort members).
- **A lost C25K week keeps the calendar keys** (Dec 2026, `site_settings.c25k_lost_week`).
  Paul's rule: an early week called off (ice) drops week 5, the bridge week, and the rest
  runs as the 9-week plan renumbered 1-9, graduation unchanged. Only weeks 1-5 can be lost.
  The row keys stay CALENDAR weeks; only titles and descriptions move. The generator
  touches `cancelled` only for the lost week: it cancels that week's two rows, and
  un-cancels a row only if it still carries `C25K_LOST_TITLE` (so clearing the lost week
  never revives a session an admin cancelled by hand). The session list, the programme
  page and the app must all lay weeks out with `scheduleProgramme` (the app has its own
  copy), never by counting weeks from the start date alone.

## Email

- **Two separate email systems.** Content email (newsletter, welcome, contact form) goes
  via the Brevo transactional API in app code (`lib/brevo.ts`). Login OTP and magic-link
  emails are sent by Supabase Auth via Resend SMTP configured in the Supabase dashboard,
  NOT in this codebase. Do not remove the Resend account or its `resend._domainkey` DNS
  record - sign-in would break for everyone.
- **Route descriptions: road routes describe the ROUTE (Paul, 11 Oct 2026).** The
  streets, climbs and descents - not parks, woods or the canal beside the road. Name a
  feature only when it IS the route (the Banana Path). Generate the facts with
  `scripts/describe_route.py <slug>`, which since Oct 2026 matches features against their
  real shape (`features_on_route` = inside/alongside >= 200 m; `features_passed` must never
  be written as "through"/"along") and lists the actual street sequence. The old version
  used bounding rectangles, so every road description written from it in April claimed
  parks and a towpath the routes never use. It fails loudly (exit 2) when Overpass is
  down - an empty result is never "no features". Descriptions saved in the admin Routes
  page (`route_descriptions.description`) override the catalogue text in `lib/routes.ts`;
  Paul's own overrides are his words - do not overwrite them in bulk.
- **Route links: both `/routes#<slug>` and `/routes/<slug>` now work (Aug 2026).**
  `app/routes/[slug]/page.tsx` was redirect-only (path-style links once 404'd in a sent
  newsletter); it now renders a real per-route page for every CATALOGUE slug (description,
  map image, GPX, Place JSON-LD) so each route has a citable URL for search/AI. A slug not
  in `ROUTES` (a typo, or a photo-only run slug like `social--boggart-hole-clough`) still
  redirects to `/routes` - keep that fallback. Emails keep using the hash form by
  convention (it lands on the interactive map), but path links no longer break.
- The newsletter sends one Brevo request per member (bounded concurrency 5), because
  Brevo's batch `messageVersions` cannot vary HTML or headers per recipient and each
  member needs a personalised unsubscribe link. Keep `maxDuration = 60` on the cron and
  send routes, and keep mark-sent-only-on-success behaviour.
- **The send is claim-locked** so two triggers (the Vercel cron and the external cron
  backstop) cannot both deliver the same email: `sendScheduledEmail` atomically stamps
  `sent_at` while status is still `scheduled` and only the winner proceeds; a claim older
  than 10 minutes counts as stale and is reclaimable. `sent_at` doubles as that lease - do
  NOT "tidy" it away. On all-fail it clears `sent_at` and leaves the email `scheduled` to retry.
- **New Brevo accounts throttle the first bulk sends.** Brevo accepts every message via the
  API (200) but drip-releases delivery over ~an hour for a young account; this is normal and
  eases as the account warms up. "Accepted" in our logs is not "delivered" - check Brevo's
  own transactional log for delivery status.

- **C25K registration is gated on the server** (Dec 2026, `lib/c25kRegistration.ts`).
  `/api/join` and `/api/c25k/join` both call `checkC25kRegistration()` (enabled, open, not
  full). Hiding the form is not enough: joining the cohort hands out the WhatsApp invite.
  Any new way into the cohort must call it too.
- **The C25K WhatsApp invite link is a secret (Dec 2026).** It lives only in the
  server env var `C25K_WHATSAPP_URL` (`lib/c25kWhatsapp.ts`), shown in the C25K
  welcome email and, for signed-in cohort members and leaders only, on
  `/c25k/programme`. Never commit it (the repo is public) or store it in `site_settings`
  (anon-readable): anyone with the link can join the group and see members' phone
  numbers. Tests use placeholder codes only.

## Styling and theming

- **Never hardcode hex colours or px font sizes in TSX.** Use the CSS variables
  (`var(--bg)`, `var(--card)`, `var(--orange)`, `var(--text-sm)` etc.). This includes
  inside template literals, which bulk find/replace misses.
- **Theme variables live in THREE places that must stay in sync:** `LIGHT_VARS` in
  `components/ThemeProvider.tsx`, the `lv` object in the inline anti-flash script in
  `app/layout.tsx`, and the `[data-theme="light"]` block in `app/globals.css`. A new
  colour token goes in all three plus a dark default in `:root`.
- Route map cards use `<ThemeMapImage slug={...} />`, never `<img>`. It shows the LIGHT
  map (`public/route-maps/light/<slug>.webp`) in both themes (Paul, 20 Dec 2026: the dark
  set is hard to read; the app already did this). Do not bring back the theme swap. Every
  route still needs BOTH that and a dark webp (`public/route-maps/<slug>.webp`), because
  the pages check the dark file to decide whether a map exists.
- **The run card image is keyed on `runs.route_slug` alone, and need not be a map.**
  All three surfaces resolve it the same way: the site checks
  `public/route-maps/<slug>.webp` exists and renders `<ThemeMapImage>`, and the native
  app hotlinks `<site>/route-maps/light/<slug>.webp` (`apps/rtr/src/lib/format.ts`).
  So a run with no catalogue route can show a PHOTO by inventing a slug
  (`social--boggart-hole-clough`, Aug 2026, an athletics track) and dropping an
  800x450 dark+light webp pair in under that name. Deliberately do NOT add such a
  slug to `ROUTES` in `lib/routes.ts`: `tests/routeAssets.test.ts` demands a GPX for
  every entry, and every consumer guards on `ROUTES.find()`, so a non-catalogue slug
  cleanly omits the route description, interactive map and GPX button instead of
  half-rendering them. Because the app resolves the image by URL, a new photo reaches
  phones without an app release. Consequently a `route_slug` on a run does NOT imply a
  GPX or a catalogue route: anything offering a GPX download, a route description or
  route-based tracking must check `GET /api/routes` (the authoritative catalogue)
  rather than the slug's presence. The native app shipped that exact bug - its run
  detail screen offered a GPX button and a "Track this run" action for any run with a
  slug set, both of which 404'd on the Boggart social - fixed app-side 4 Aug 2026 by
  gating both on the catalogue (`hasRoute`, `apps/rtr/src/app/run/[id].tsx`). The next
  photo slug added will silently do the same to any other consumer that made the same
  assumption.
- **No em dashes anywhere in source files.** Use a plain hyphen. (The block at the
  top of this file is third-party managed and exempt.)

## Build and deploy

- **Staging-first, mandatory.** Push to `staging` (Vercel preview), get explicit approval,
  then merge `staging` into `main`. Never push directly to `main`.
- **Every change becomes a real git commit on a branch cut from fresh `origin/main`.**
  Past breakage came from branches cut from stale main reverting already-deployed fixes.
- **One canonical working copy: `/Users/paulcox/Dev for radcliffe run/radcliffe-run`.**
  Do not create or work from other clones, FUSE mounts, or stray worktrees. `git pull`
  (fast-forward) before starting work so local `main` always tracks live. This folder once
  drifted 21 commits behind live because deploys were made elsewhere and it was never pulled.
- **Commit and push with normal git from that folder**, authenticating via the macOS
  keychain (`git config --global credential.helper osxkeychain`). Do NOT use API-push
  scripts that write commits straight to GitHub (they show committer `GitHub
  <noreply@github.com>`, bypass local `main`, and cause it to drift). NEVER embed a personal
  access token in the remote URL - it leaks via `git remote -v`; keep the remote as the clean
  `https://github.com/Runtogetherradcliffe/radcliffe-run.git`. The repo is public, so reads
  (fetch/pull/clone) need no auth and never prompt; only push uses the token. A new PAT needs
  scopes `repo` + `workflow` (CI workflow files under `.github/workflows/` get pushed).
- **The assistant performs the push itself** using normal git once the user authorises it -
  `staging` on request, `main` only after explicit approval of the staging build. The keychain
  supplies the token, so there is no manual token entry or terminal step for the user; never
  fall back to the API-push script.
- Run `npm run typecheck`, `npm run lint`, and `npm test` before pushing. GitHub
  Actions CI enforces all three on every push to staging and main. Note: Next 16 no
  longer runs ESLint during `next build`, so a green Vercel build does NOT mean
  lint-clean - CI is the lint gate.
- **Docs-only pushes do not build on Vercel (3 Dec 2026).** `vercel.json`'s
  `ignoreCommand` runs `scripts/vercel-ignore-build.sh`, which skips the build when
  everything changed since the branch's last successful deploy is under `docs/`, a
  `*.md` file, or `scripts/c25k_promo.py`. It diffs against `VERCEL_GIT_PREVIOUS_SHA`,
  never `HEAD^` (a multi-commit push ending in a docs commit would skip real changes),
  and builds on any doubt. A wrong entry on that list means a site change silently
  never deploys, so only ever add files the site does not read. Such commits still go
  via `staging` -> `main`; with no preview to check they merge once CI is green.
- **Vercel Hobby plan: max one cron schedule per day.** A more frequent schedule fails
  the entire deployment. Current crons: send-emails 8am, gdpr-cleanup 3am. Hobby crons are
  best-effort and CAN silently skip a run (a weekly send was missed this way). A cron-job.org
  job therefore also triggers send-emails daily as a backstop; the claim-lock makes the
  overlap safe, so keep both.
- **Off-Vercel callers (cron-job.org etc.) must use `https://www.radcliffe.run/...`**, not
  the apex. `radcliffe.run` 307-redirects to `www`, and external callers do not follow the
  redirect and drop the `Authorization` header across it. The cron routes authenticate via
  `Authorization: Bearer <CRON_SECRET>`.
- **`https://www.radcliffe.run` is the canonical host (Aug 2026)** - the apex redirects to
  www, and flipping that direction in Vercel would break every external cron caller (see
  the bullet above), so www it is. Consequences: `metadataBase`, per-page
  `alternates.canonical`, all JSON-LD urls, `robots.ts`, the sitemap and `public/llms.txt`
  all use the www form, and `NEXT_PUBLIC_SITE_URL` in Vercel must be set to
  `https://www.radcliffe.run` (it feeds the sitemap and email links). Never reintroduce a
  bare-apex absolute URL in code, and give every new public page an
  `alternates.canonical` entry.
- **Not every cron is a Vercel cron.** `/api/cron/send-push` and `/api/cron/awards` are
  deliberately NOT in `vercel.json` - they are triggered by their own cron-job.org jobs
  (same `CRON_SECRET` bearer auth, same www-host rule above), specifically so they don't
  count against the Hobby one-cron-per-day budget. Only `send-emails` and `gdpr-cleanup`
  are true Vercel crons.
- **`CRON_SECRET` is marked Sensitive in Vercel (write-only)** - you cannot read it back, and
  it is not in `.env.local`. If it is needed and not recorded, rotate it (set a new value in
  Vercel, redeploy, update every caller). Record the current value in the credentials
  document so next time is a copy-paste.
- Do NOT run `npm audit fix --force` - it downgrades Next.js to an ancient version.
- Tailwind v4: `@import "tailwindcss"` in globals.css, not `@tailwind base/components`.

## When adding a page or a third-party service

- **New public page:** add it to `app/sitemap.ts` (discoverability) and, if user-facing,
  to the nav (`components/layout/Nav.tsx`); give it a `metadata` export with a localised
  title and description ("... in Radcliffe / Bury"). The /walks page shipped without a
  sitemap entry once - do not repeat that.
- **Any UI change:** use the CSS variables (see Styling and theming) and test BOTH light and
  dark mode and BOTH mobile and desktop before shipping - several walks-page issues were
  dark-mode-only or mobile-only.
- **New third-party service** (tile provider, API, embed, analytics): if it receives visitor
  data, disclose it in the privacy policy services table (`app/privacy/page.tsx`) - e.g. map
  tile providers receive visitor IPs, so they belong there. `NEXT_PUBLIC_` keys must be set
  in Vercel before the build and must NOT be marked "Sensitive" (or they will not inline into
  the client bundle); they are exposed in the bundle, so restrict them by origin where the
  provider allows it.

## Environments

- `.env.local` points at the DEV Supabase project. Production credentials live in
  Vercel env vars and the production Supabase project. Local sends only ever touch dev
  data. `.env.production` in this repo has blank secrets - do not use it.
- **The dev Supabase project is free-tier and auto-pauses on LOW activity, not on
  zero activity.** Two things are easy to get wrong here, and both have bitten:
  (1) Supabase counts only API-gateway traffic (REST/Auth); direct Postgres
  connections do NOT count - the weekly db-drift job connects to dev every Monday
  and a pause warning still arrived (27 Jul 2026). (2) The bar is a VOLUME, not a
  heartbeat: Supabase pauses a project showing "low activity over a 7-day period"
  and says "a few user requests to the database each day over the previous week" is
  what keeps it off the list. A twice-weekly single ping cleared (1) but not (2) -
  both scheduled pings returned 200 and dev was paused anyway on 3 Aug 2026, a week
  after the warning. `.github/workflows/supabase-dev-keepalive.yml` therefore runs
  DAILY (06:23 UTC) and makes five spaced PostgREST reads per run; it FAILS on any
  non-200, because a keepalive that silently stops working looks exactly like one
  that is working. Do NOT thin it back to a weekly/twice-weekly single request.
  Needs repo secret `SUPABASE_DEV_ANON_KEY` (the dev publishable/anon key - same
  value as `NEXT_PUBLIC_SUPABASE_ANON_KEY` in `.env.local`). Note GitHub also
  disables scheduled workflows in a repo with no commits for 60 days, which would
  stop the job with no failure to notice. If Supabase pauses dev anyway, restore it
  within 90 days or the project is unrecoverable (Supabase MCP `restore_project`,
  or Resume from the dashboard).
