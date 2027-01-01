# radcliffe.run architecture

Reference for how the site fits together. The hard rules distilled from this document
live in `AGENTS.md` - read that first. This file is the background and detail.

Last verified against production: June 2026.

---

## Overview

Next.js App Router site on Vercel, backed by Supabase (Postgres + auth), sending email
through Brevo, with DNS and inbound mail routing at Cloudflare.

```
Browser -> Vercel (Next.js) -> Supabase (dev or production project)
                            -> Brevo API (content email)
Supabase Auth -> Resend SMTP (login OTP / magic links - dashboard config, not code)
Cloudflare    -> DNS, Email Routing (hello@radcliffe.run forwards to group Gmail)
```

Two Supabase projects:

| | Project | Used by |
|---|---|---|
| Dev | `rnbiqxhlqjbahgiwabuv` | `.env.local`, localhost |
| Production | `qpdymxagloeghypntpct` | Vercel env vars, radcliffe.run |

The dev project is on the free tier and auto-pauses after ~7 days of LOW activity - the
bar is "a few user requests each day", not one request a week, and only API-gateway
(REST/Auth) traffic counts. `.github/workflows/supabase-dev-keepalive.yml` runs daily to
stay above it; see the Environments section of `AGENTS.md`. If local dev cannot connect,
restore the project from the Supabase dashboard (Resume project) within 90 days.

---

## Key directories

```
app/                  Pages (App Router). Public pages, /admin, /leader, /c25k, /api
components/           Shared components (AdminShell, Nav, ThemeProvider, ThemeMapImage)
lib/                  Core logic: brevo.ts, buildEmail.ts, sendScheduledEmail.ts,
                      unsubscribe.ts, routes.ts, groups.ts, supabase.ts, database.types.ts
utils/supabase/       client.ts (browser) and server.ts (user-JWT server client)
middleware.ts         Protects /admin/* (each admin page also calls requireAdminPage())
public/gpx/           GPX files, one per route slug
public/route-maps/    Dark route card webps (existence check only); light/ is what is shown
scripts/              generate_route_maps.py (dark + light webp generation)
supabase-*.sql        Schema + migration history (production schema:
                      supabase-schema-production.sql)
vercel.json           Cron config
```

Note: `AdminSidebar.tsx` exists but is unused - `AdminShell.tsx` is the active admin
layout.

---

## Database schema (summary)

Full DDL in `supabase-schema-production.sql`. Tables:

- **members** - the membership register. Notable columns: `email` (unique, the auth
  join key), `emergency_*`, `medical_info`, consent flags (`consent_data`,
  `health_declaration`, `consent_medical`, `photo_consent`, `email_opt_out`), `status`
  ('active'|'deactivated'), `is_run_leader`, `cohort` ('c25k' or null), `c25k_session`,
  `theme`, `font_size`, `deactivated_at`.
- **runs** - the schedule. `date`, `title`, `route_slug`, `terrain` ('road'|'trail'),
  `run_type` ('regular'|'social'|'c25k'|'walk'), `cancelled`, `on_tour`, `has_jeffing`,
  `strava_url`, `meeting_*`, `start_time`/`end_time` (from the social sheet's time
  columns; NULL means the club convention applies - see the runs sync section).
- **route_descriptions** - DB override layer for route names/descriptions (slug PK).
  `lib/routes.ts` is the static base; this table wins where present.
- **site_settings** - single-row config: hero image, email defaults, social calendar
  toggles, the app Home's weekly note (`weekly_note` + `weekly_note_updated_at`,
  stamped on text change by `/api/admin/settings`, served by `/api/home` until
  the morning after the week's last scheduled run), and all C25K settings (`c25k_enabled`, `c25k_registration_open`,
  `c25k_start_date`, `c25k_cohort_label`, `c25k_max_registrations`,
  `c25k_session_order`, and `c25k_week_overrides` (jsonb, 18 Nov 2026,
  `supabase-migration-c25k-week-overrides.sql`: weeks 5, 6 and 7's name and Tuesday /
  Thursday / solo runs in the admin's own words (week 5 is RTR's bridge week and opens
  out into per-day runs only when they differ), edited in Settings; NULL = the NHS plan in the
  chosen order; applied by `lib/c25kProgramme.ts` `effectiveProgramme`, which the
  programme page, the session generator and the C25K email all use), and
  `c25k_lost_week` (smallint 1-5 or NULL, Dec 2026, `supabase-migration-c25k-lost-week.sql`:
  an early week called off, usually for ice. That calendar week's two sessions are
  cancelled, week 5 (the bridge week) is dropped and the other nine weeks run as the NHS
  9-week plan, renumbered 1-9, graduating on the original Saturday. Set by the admin
  Settings "Lost week" control through `POST /api/admin/c25k/sessions` `{ lost_week }`;
  laid out by `lib/c25kProgramme.ts` `scheduleProgramme`, which the session generator and
  the programme page use and the native app copies).
- **scheduled_emails** - newsletter drafts/schedule. `status`
  ('draft'|'scheduled'|'sent'|'cancelled'), content fields, `recipient_filter`
  ('all' | 'selected' | a cohort), `recipient_member_ids uuid[]`.
- **email_send_log** - per-recipient send outcomes.
- **push_subscriptions** - PWA web-push subscriptions (endpoint + keys, nullable
  `member_id`). News and roundups live in the **posts** table (`type` = 'news' |
  'roundup'); the standalone roundup_* tables were scaffolded on dev, never deployed to
  production, and dropped Jul 2026.

### RLS model

`members.id` is a random UUID, NOT the Supabase auth UUID. All member self-access is
matched by email:

```sql
USING ((SELECT auth.email()) = email)
```

with a supporting index on `members(email)`.

Active policies (production, hardened Jul 2026):

- **members**: authenticated SELECT of own row by email. **No write access for
  `authenticated` or `anon`** - all writes are service-role. RLS cannot restrict which
  columns are written and the self-access policy is `FOR ALL`, so any write grant let a
  member set their own `is_run_leader=true` straight to PostgREST (-> leader -> all
  emergency PII), and the old `WITH CHECK (true)` anon INSERT let anyone with the public
  anon key plant a leader row or a duplicate-email row that locks a leader out of the
  register (unique key `(email,first_name,last_name)`; lookups then used `.maybeSingle()`).
  Since Dec 2026 every lookup by email copes with several rows on one address:
  `lib/memberLookup.ts` fetches them all and `lib/memberPick.ts` chooses.
  Registration is service-role via `/api/join`, profile edits via `/api/profile`,
  leader-setting via `/api/admin/members/[id]` (Jul 2026,
  `supabase-migration-members-write-lockdown.sql`).
- **runs**: anon SELECT and authenticated SELECT (the homepage and join flow read runs
  with the member JWT). Writes are service-role only.
- **posts**: anon SELECT of published posts only. No authenticated grant (the app reads
  posts on the service role).
- **route_descriptions**: public SELECT only (writes are service-role).
- **site_settings**: anon SELECT; authenticated UPDATE. **push_subscriptions**: public
  INSERT/DELETE for the subscribe/unsubscribe flow.
- **scheduled_emails, email_send_log, email_snippets**: no policies at all - admin-only,
  read/written exclusively via `supabaseAdmin()`.

Everything else - admin pages, leader lookup, email sending - uses `supabaseAdmin()`
(service role key, `lib/supabase.ts`), which bypasses RLS entirely. See AGENTS.md for the
two invariants this enforces: `/api/admin/*` routes must call `requireAdmin()`, and
admin-only tables never get an `authenticated` policy (admin is an env allowlist, not a
DB role).

**RLS is version-controlled in `supabase-rls-baseline.sql`** (added 5 Jul 2026, hardened
same day). Policies live inside each Supabase project, not in code, and had never been
migrated - dev, production, and the old `supabase-schema-production.sql` snapshot had
drifted to three different `members` self-access policies (dev was on the broken
`auth.uid() = id` form). The baseline was created by capturing production's live policies
verbatim to reconcile that drift, then updated with the security hardening that narrowed
the over-broad `authenticated` grants (the state listed above). It is idempotent and
convergent (safe to apply to any project); dev and production now match byte-for-byte on
the 9 tables. Any future RLS change edits this file, is applied to BOTH projects, and is
verified with the `tests/access` harness.

The `tests/access` harness (`npm run test:access`) is the regression net for all
of this: it signs in as anon/member/leader/admin and asserts access at both the
RLS and API-route layers. Not part of `npm test`/CI. See `tests/access/README.md`.

Because the two Supabase projects are still edited by hand (no migration
pipeline), schema and RLS can drift again. `npm run db-diff`
(`scripts/db-diff.mjs`) is the automated detector: it connects to BOTH projects
read-only, introspects the `public` schema (tables, columns, indexes,
constraints, RLS policies, per-table RLS-enabled, and GRANTs to
`anon`/`authenticated`/`PUBLIC`) and exits non-zero on any
difference, so it can gate a scheduled run. It needs a Postgres connection string
per project (`DBDIFF_DEV_DB_URL` / `DBDIFF_PROD_DB_URL`) because the service-role
key + JS client cannot read the catalogs. `supabase-rls-baseline.sql` remains the
canonical desired RLS state you reconcile back to; `db-diff` is what surfaces the
drift. See `tests/access/README.md`. Its first live run (6 Jul 2026) found 14
schema-level drifts (column nullability/defaults/types, a dev-only `'mixed'`
terrain value in the `runs` check constraint, a prod-only unique constraint);
dev was aligned to production the same day
(`supabase-migration-dev-schema-align.sql`) and both projects now match on all
six categories. Note `runs.terrain` allows only `'road'`/`'trail'` - a sheet row
marked "Mixed" will fail the runs sync in both environments.

Grants became a seventh category on 17 Jul 2026. After the 16 Jul
privilege-escalation fix (`supabase-migration-members-write-lockdown.sql`) the
property "a member cannot make themselves a run leader and read the club's
emergency/medical PII" rests entirely on column/table GRANTs, which db-diff could
not see - and `tests/access`, the named guard, is CI-excluded, needs a live site
and the service key, writes rows, and defaults to dev, so it cannot watch prod.
db-diff being read-only is what makes it the right home. It carries two checks:
the `grants` diff (have the projects drifted apart?) and a **write-lockdown
alarm** checked per project against intent, because both projects can be
identically wrong - before 16 Jul they were, and a pure diff would have said "no
drift".

### Native app tables (Jul 2026)

Added for the native app (`apps/rtr` in the native-apps monorepo; scope in
`docs/NATIVE_APP_SCOPE.md`). All three are service-role only - RLS enabled,
NO policies (the admin-table rule: leader identity is `is_run_leader` checked
server-side, not a Postgres role):

- `attendance` - the check-in system of record (leader one-tap register).
  `run_id` FK -> runs (CASCADE), `member_id` FK -> members (CASCADE - GDPR
  cleanup erases the trail), `recorded_by` FK -> members (SET NULL),
  `source` 'leader'|'self_report', `group_key` '8k'|'5k'|'jeff',
  `UNIQUE(run_id, member_id)` makes re-taps/offline replays idempotent.
  Everything the v1.1 award ladder needs is derivable from this table
  (`supabase-migration-attendance.sql`). An uncheck (`present=false`)
  hard-deletes the row, so it writes an `attendance_deletions` audit row
  first (below).
- `attendance_deletions` - append-only audit of who removed whom from a
  register, written by `POST /api/leader/checkin` before the `present=false`
  hard-delete (`deleted_by`, original `recorded_by`/`recorded_at`, `group_key`,
  `had_leadership_row`). Deliberately NO foreign keys, so it survives a
  member/run deletion - the cascade above is exactly what erased the trace and
  made the 16 Jul phantom uncheck untraceable. Stricter than its siblings: RLS
  on, no policies, AND all anon/authenticated grants revoked
  (`supabase-migration-attendance-deletions.sql`).
- `push_tokens` - Expo push tokens (iOS + Android), nullable `member_id`
  (CASCADE), `prefs` jsonb `{weekly, alerts}`, `last_seen_at` (GDPR cron
  prunes > 1 year unseen). Registered via `POST /api/push/register`
  (`supabase-migration-push-tokens.sql`). Since Sept 2026 also `runtime`,
  `update_id`, `app_build` (all nullable text,
  `supabase-migration-push-device-fields.sql`): what the device reported it
  was running at its last registration - the Expo Updates runtime
  fingerprint, the applied OTA update id (NULL = embedded bundle) and the
  native build id (iOS build number / Android versionCode). Validated by
  `lib/pushDeviceFields.ts` (bad values become NULL, never a 400). This is
  the per-device installed-runtime record for BOTH platforms - Play Console
  has no per-tester version view - so retiring an entry from rtr-app's
  `fleet-runtimes.json` is a query here: `select platform, runtime,
  app_build, count(*) from push_tokens group by 1,2,3`. Coverage is
  push-enabled phones only: the app registers a token only after the
  notifications primer with the OS permission granted, so a phone that never
  opted in (or had the permission revoked) has no row and tells you nothing.
  Accepted limit, 6 Sept 2026 (AGENTS.md).
- `push_send_log` - idempotency claim-lock for automated pushes:
  `UNIQUE(kind, ref_date)`; the insert IS the claim.

Native-app API surface (all in this repo): `GET /api/routes` (public
catalogue - static `lib/routes.ts` merged with `route_descriptions`, light
map webp URLs), `GET /api/leader/contacts` (full active-member emergency set
for the app's encrypted offline cache; each member also carries `cohort` and
`c25k_session`, 'tuesday'|'thursday'|'both' or null, since 12 Dec 2026 so the app
can show the C25K registrations roster like `/leader/c25k`), `GET /api/leader/register?run_id=`
(check-in roster + counters; each member carries `cohort`, 'c25k' or null, since
18 Nov 2026 so a C25K session can show the cohort first; `group_key` is the group recorded for THIS run when checked in, NULL included, else the member's last group as a pre-select hint - `lib/registerGroup.ts`, fixed 23 Nov 2026 when past registers became viewable in the app; works for any run_id, past included), `POST /api/leader/checkin` (idempotent
attendance upsert/delete), `POST/DELETE /api/push/register`,
`GET /api/cron/send-push` (Thursday announcement; cron-job.org, CRON_SECRET,
claim-locked), `GET /api/attendance/summary` (member's own lifetime ladders),
`GET /api/home` (personalised home aggregate), `GET /api/walks` (public
walks catalogue - see "Runner home" below). `lib/apiAuth.ts` adds
Bearer-token auth (`getUserFromRequest`, `requireLeader`): every route above
accepts `Authorization: Bearer <supabase access token>` alongside session
cookies; `/api/profile` PATCH/DELETE gained the same so the in-app
account-deletion screen reuses the web logic.
`lib/expoPush.ts` mirrors `lib/brevo.ts` (never throws, prunes
DeviceNotRegistered tokens); `/api/admin/notify` now broadcasts to web-push
AND Expo tokens with per-channel reach counts. `middleware.ts` answers CORS
preflight and stamps CORS headers on the app-facing API paths (native fetch
ignores CORS - this exists for the app's browser-preview verification loop;
auth is still enforced per-route).

### Attendance recognition (Jul 2026)

The counting + milestone layer over `attendance` (parkrun model; full decision
record in `docs/ATTENDANCE_RECOGNITION_BRIEF.md`). Two lifetime counters per
member - RUN and VOLUNTEER - with rungs at 10/25/50/75/100 then every 25
(Paul, 12 Jul 2026; centuries stay the celebrated tier). The rung list is
generative in `lib/recognition.ts`, not in the DB (`awards.rung` is only
CHECK rung > 0), so revising it needs no migration.
Three more service-role-only tables (RLS enabled, NO policies -
`supabase-migration-attendance-recognition.sql`):

- `attendance_seeds` - era-1 offsets for history that predates the site's
  records: the old-site check-in export (runs, as of 7 May 2026 - the legacy
  site's last counted run) and the
  WhatsApp leader availability polls (volunteer AND run credit, through
  9 Jul 2026), plus `source='manual'` for by-exception adjustments.
  `UNIQUE(member_id, kind, source)` keeps the importer idempotent.
- `run_leadership` - volunteer credit: "this leader was at this night as a
  leader". Written automatically by `POST /api/leader/checkin` when the
  checked-in member has `is_run_leader` (leading implies attending); the rare
  ran-but-didn't-lead night is corrected by deleting that night's row.
  Keyed like attendance: anchor `run_id` + optional `group_key`.
- `awards` - crossed rungs, `UNIQUE(member_id, kind, rung)`; `achieved_on`
  NULL means "crossed inside the seed era" (undatable); `notified_at` makes
  the recognition loop fire once.

Counting rules (implemented in `lib/recognition.ts`, exposed by
`GET /api/attendance/summary` - member self-only, cookie or Bearer):

- The unit is a NIGHT: `COUNT(DISTINCT runs.date)`, never attendance rows
  (8k hangs off the 5k anchor row; Jeffing has no row at all).
- Qualifying runs: `run_type IN ('regular','c25k')`, not cancelled. Socials
  and walks never count; on-tour counts.
- Lifetime total = sum of seeds + distinct recorded nights.
- `members.awards_public` (default false) is the opt-in consent flag for
  public celebration; the summary endpoint only ever returns the caller's own
  counts. Members toggle it via `PATCH /api/profile`
  (`{ "awards_public": true|false }` - whitelisted 11 Jul 2026; cookie or
  Bearer, self-only like every profile field).

Backfill: `scripts/import_attendance_seeds.py` (dry-run by default,
idempotent, re-runnable). Sources live in `data/attendance-backfill/` +
`data/leader-polls/` - both gitignored (names/emails/phone ids; the repo is
public). People in the sources who never registered are reported but NEVER
written to the DB (GDPR minimisation) - re-running the import attaches them
if they register later. The era-2 gap (14 May - 9 Jul 2026, reconstructed from
run photos) imports as real `attendance` rows (`source='photo'`,
ignore-duplicates so live rows always win) and must NOT create
`run_leadership` rows - leader history through 9 Jul is already covered by
the polls seed.

### Runner home (Jul 2026)

Backend for the personalised home screen (decision record:
`docs/RUNNER_HOME_BRIEF.md`; API list also mirrored in
`docs/NATIVE_APP_SCOPE.md` section 5). Backend-first: every surface is
server-derived in `lib/home.ts`, the app never re-derives.

- `members.development_preference` - nullable text, `CHECK IN
  ('get_fitter', 'run_further', 'first_race', 'enjoy_thursdays')`
  (`supabase-migration-runner-home.sql`). The development-preference ask:
  skippable, editable forever via `PATCH /api/profile` (whitelisted
  alongside `awards_public`), app-only for now (no email use).
- `GET /api/home` - member-authed aggregate (cookie or Bearer). 401 signed
  out, 404 signed-in with no active member row. Returns `firstName`,
  `isRunLeader`, `usualGroup` + `groupCounts`, `collectiveStat`,
  `developmentPreference`, `weeklyNote` (the admin-edited line from
  `site_settings.weekly_note` - the API is the single freshness decider,
  the app just renders the string when present; null = expired/cleared/
  unset. Lifespan is SCHEDULE-anchored: alive until the morning after the
  last run dated within 7 days of `weekly_note_updated_at` (ordinary week
  = dead Friday ~4am; a Sunday social extends it; cancelled runs anchor
  too), falling back to a plain 7-day cap when that window holds no runs.
  `freshWeeklyNote`/`weeklyNoteAnchorWindow` in lib/home.ts;
  `supabase-migration-weekly-note.sql` added both columns, Jul 2026). `usualGroup` is the majority
  `attendance.group_key` over live-era check-ins (`group_key IS NOT NULL`
  IS the live-era filter - photo-era backfill mostly lacks it); null until
  3+ check-ins AND a strict majority (cold start and no-majority render the
  same equal tiles), leader-inclusive by design. `collectiveStat` ("38 of us
  ran last Thursday" in the app) is distinct members checked in on the most
  recent Thursday club night (`run_type = 'regular'`, not cancelled) that
  has at least one check-in. Deliberately narrower than the counting
  invariant since 1 Dec 2026: C25K Tuesday sessions must not take over a
  line worded "last Thursday", and requiring a check-in stops tonight's run
  (date = today, nobody checked in yet) showing "0 of us ran" - before the
  fix that happened every Thursday daytime. Cancelled weeks and nights with
  no check-ins keep showing the last real night; looks back 8 nights. Does not duplicate `GET /api/attendance/summary` (the header
  badge's source).
- `GET /api/walks` - anon read, mirrors `GET /api/routes`'s trust level; a
  tiny projection of `lib/walks.ts` for the app's solo card. Draft heritage
  `stages` content is deliberately left out of the payload.

Which client to use:

| Context | Client |
|---|---|
| Admin pages, leader pages, API routes acting on all members | `supabaseAdmin()` |
| Member self-access (profile page etc.) | `createClient()` from `utils/supabase/server.ts` |
| Browser | `utils/supabase/client.ts` |

---

## Auth

Magic link + OTP via Supabase Auth. `/auth/callback` must handle BOTH flows:

```typescript
if (token_hash && type) await supabase.auth.verifyOtp({ token_hash, type })
if (code)              await supabase.auth.exchangeCodeForSession(code)
```

Admin login (`/admin/login`) uses a numeric OTP code; the Supabase email template must
contain `{{ .Token }}` (not `{{ .ConfirmationURL }}`), and `signInWithOtp` must NOT
pass `emailRedirectTo`. `middleware.ts` gates `/admin/*`, and every admin page also calls
`requireAdminPage()` (`lib/admin.ts`); admin identity comes only from the `ADMIN_EMAILS` env var, read by
`isAdminEmail()` (`lib/adminEmails.ts`).

Auth emails ("Your access code", magic links) are delivered by Supabase Auth through
Resend SMTP configured in the Supabase dashboard (Authentication -> Emails -> SMTP).
This is invisible to this codebase. Consequences:

- Closing the Resend account or deleting the `resend._domainkey` DNS record breaks
  sign-in for everyone.
- The planned consolidation is to repoint Supabase SMTP at Brevo
  (`smtp-relay.brevo.com:587`) and then retire Resend.

---

## Email system

### Pipeline

1. Admin composes in `/admin/emails` (EmailComposer). Draft saved to
   `scheduled_emails`.
2. Send happens either manually (`POST /api/admin/emails/[id]/send`) or by the daily
   cron (`GET /api/cron/send-emails`, 8am UTC). Both call `lib/sendScheduledEmail.ts`
   directly - the cron must NOT fetch an internal HTTP route (that timed out on the
   Vercel Hobby plan and left emails stuck in "scheduled").
3. `sendScheduledEmail.ts`: load email -> enrich with that week's runs -> resolve
   recipients -> build HTML/text via `lib/buildEmail.ts` -> send ONE Brevo request per
   member with bounded concurrency 5 -> log to `email_send_log` -> mark sent only if at
   least one send succeeded (total failure leaves it 'scheduled' so the next cron run
   retries; partial success marks sent so delivered members are not re-emailed).
4. `lib/brevo.ts` is the single shared sender for ALL content email (newsletter,
   welcome email in `lib/welcomeEmail.ts`, contact form in
   `app/api/contact/route.ts`). It never throws; it returns
   `{ ok, status, messageId, error }`.

Per-member sending (not batch) is deliberate: Brevo's `messageVersions` cannot vary
`htmlContent` or custom headers per recipient, and each member needs a personalised
unsubscribe URL and `List-Unsubscribe` header. The send and cron routes set
`export const maxDuration = 60` so a full membership send cannot time out mid-loop.

### Recipient selection

`scheduled_emails.recipient_filter`:

- `'all'` - every active, non-opted-out member.
- `'selected'` - exactly the ids in `recipient_member_ids` (picked via the searchable
  MemberPicker in the composer). Send re-filters to active + not opted out. Also the
  safe way to do a staged first send (pick yourself).
- A cohort value (e.g. `'c25k'`) - UI option still disabled, pending the cohorts
  feature.

### Email content rules

- `lib/buildEmail.ts` builds table-based HTML with a light palette (outer `#f0f0f0`,
  card `#ffffff`, orange `#f5a623`) for email client compatibility - NOT the dark site
  theme.
- Run titles/descriptions are HTML-escaped (they originate from Google Sheets).
- Route links must be `/routes#<slug>` (see AGENTS.md - path-style links 404).
- The `{{UNSUBSCRIBE_URL}}` placeholder is replaced per member at send time.
- Same-route merge (mirrors the homepage): when two runs on the same Thursday share a
  `route_slug` OR a `title` (e.g. the 5k and 8k running the same loop), `buildEmail.ts`
  collapses them into ONE block - header lists both distances (`5km & 8km`), one
  description, one route link (to the longer run). Keep this rule in step with the
  homepage's merge in `app/page.tsx` if either changes. Genuinely different routes on the
  same date still render as separate blocks.

### Unsubscribe

Shared HMAC logic in `lib/unsubscribe.ts` (`makeUnsubscribeToken`,
`verifyUnsubscribeToken`, `optOutMember`), keyed by `UNSUBSCRIBE_SECRET`.

- In-body link -> `/unsubscribe` page (friendly confirmation, opts out on GET).
- `List-Unsubscribe` header -> `/api/unsubscribe` (POST = one-click opt-out from the
  mail client; GET = redirect to the page). A `page.tsx` cannot handle POST, hence the
  separate API route.

Both paths set `members.email_opt_out`, keeping our DB the source of truth. Brevo
respects the custom header (verified June 2026) and adds `List-Unsubscribe-Post`.

### DNS and deliverability (Cloudflare)

- Inbound: Cloudflare Email Routing. `hello@radcliffe.run` is NOT a mailbox - it
  forwards to the group Gmail. The contact form sends from hello@ TO hello@; DKIM
  survives the forward so Gmail records a DMARC pass.
- Outbound DKIM, two providers coexist: Brevo (`brevo1`/`brevo2._domainkey`, content)
  and Resend (`resend._domainkey`, Supabase auth). Neither appears in the root SPF;
  both authenticate via their own return path + DKIM.
- Brevo free tier: 300 emails/day, no monthly cap, no branding on transactional sends.
  Revisit (PAYG credits) only near ~250-280 members.

---

## Theming

Light theme + font size are per-member preferences (`members.theme`,
`members.font_size`), applied as CSS custom properties set via JavaScript - not
Tailwind classes (Tailwind v4 layer interactions defeat selector-based overrides).

Three synchronised locations (see AGENTS.md):

1. `components/ThemeProvider.tsx` - `LIGHT_VARS`, applied after hydration from
   localStorage; `applyTheme` also called directly by the profile toggle.
2. `app/layout.tsx` - inline anti-flash `<script>` in `<head>` applies the same vars
   pre-hydration (the `lv` object).
3. `app/globals.css` - `[data-theme="light"]` fallback block + `:root` dark defaults.

Font size vars: `--text-xs` 11/13px, `--text-sm` 13/15px, `--text-base` 14/16px,
`--text-md` 15/17px (normal/large).

Intentionally hardcoded (do not convert to vars): terrain section backgrounds, C25K
gradients and session accents, error reds, map polyline colours, Strava orange.

Route map imagery: every route has a dark webp and a light webp.
`components/ThemeMapImage.tsx` shows the light one in both themes (Dec 2026), as the
native app does. The dark file is only used to check that a map exists.

---

## Runs, routes, and sync

- `lib/routes.ts` - static route catalogue (slug, distance, terrain, GPX path,
  description, Strava URL). `route_descriptions` table overrides names/descriptions.
- `POST /api/admin/runs/sync` upserts upcoming runs from two Google Sheets (Thursday
  schedule + social calendar), preserving `has_jeffing` and any hand-set `cancelled`,
  and upserts route names into `route_descriptions`. Existing runs are matched by
  `google_event_id` (sheet col AC, suffixed `_1`/`_2` per route) across every run from
  today on, then by date+title; a match has its `date` updated too, so a date
  corrected in the sheet moves the run rather than leaving it behind (10 Nov 2026).
  Runs that leave the sheet are never deleted by the sync.
- Registration is gated on the server by `checkC25kRegistration()`
  (`lib/c25kRegistration.ts`: enabled, open, not full), called by both `/api/join` and
  `/api/c25k/join`; a refusal is a 409 with a message to show (Dec 2026).
- `POST /api/admin/c25k/sessions` (admin only, `requireAdmin()`) creates or updates the
  C25K cohort's session rows from the start date on the Settings form, which it also
  saves as `site_settings.c25k_start_date` (no separate Save needed)
  (`lib/c25kSessions.ts`): `run_type = 'c25k'`, a Tuesday (Aldi, Whitefield) and a
  Thursday (Radcliffe Market) row for each of 10 weeks, `start_time` NULL (7pm
  convention), plus the graduation parkrun on the Saturday of week 10 at 09:00.
  Rows are keyed in `google_event_id` as `c25k-<year>:w<NN>:<tue|thu|grad>`, so a
  second press updates them in place; it never changes `cancelled` and never
  deletes. `?dryRun=1` returns the rows without writing. Triggered by the "Create or
  update C25K sessions" button in admin Settings. The sheet sync never creates C25K
  rows (Nov 2026).
- **C25K routes** (Jan 2027): catalogue entries with category `c25k` (the Routes page's
  "Couch to 5K" filter). The sheet never sets them: put the slug in `route_slug` on the
  session's row (admin Runs, or SQL). Rebuilding the sessions leaves `route_slug` alone.
  The app's session page then shows the map, GPX and tracking. The cohort email keeps the
  session's own description (that night's run), not the route's (`lib/emailRuns.ts`).
- **"No run" weeks** (`lib/noRun.ts`). A Thursday row named "No run" is stored
  cancelled on every sync (and un-cancelled if it later gets a real route). The home
  page keeps cancelled runs hidden except these, which show as a single "No run this
  Thursday" card in Upcoming and, when it is this week, in the hero card with the
  next run's date; `app/runs/[id]/page.tsx` renders a plain notice for one. Push,
  check-in, email route blocks and attendance skip them like any cancelled run.
- **Social meeting links.** Column K ("Map link") of the social sheet holds a normal
  Google Maps share link for the meeting point (Dec 2026). The sync stores it in
  `runs.meeting_map_url` and resolves `meeting_lat`/`meeting_lng` from it, exactly as for
  on-tour Thursdays, so the run page shows "Open in maps" and the app opens the exact
  spot. Anything that is not an https link is ignored. It sits after Event ID so the
  columns other systems read do not move.
- **Start times.** The social sheet has "Start Time"/"End Time" columns (cols 2-3);
  `parseTime()` normalises `10:30`, `9:00` and `09:00:00` alike and writes them to
  `runs.start_time`/`end_time`. The Thursday sheet has no time column, so those rows
  are written NULL - which is the meaningful value: NULL means the club convention
  (7:00pm, meet from 6:45pm) applies, and stamping 19:00 on them would make a display
  default indistinguishable from a real sheet value. Both fields are in the sync's
  explicit UPDATE column list, not just the insert, so runs already in the DB pick up
  their times on the next sync. `lib/runTimes.ts` renders them in the native app's
  words - `formatClock()` gives "9:00am", `formatRunTimeLine()` gives "Sets off 9:00am
  - back about 9:30am" - and both return null for a NULL start so the caller keeps its
  own 7pm default. The home page uses them on the social cards (and on the Thursday
  card's date line, where NULL still yields 7pm), and `app/runs/[id]/page.tsx` shows
  the clock beside the date, the full line under the meeting point, and the real
  `startDate`/`endDate` in its `Event` JSON-LD.
- **On-tour meeting map links.** The Thursday sheet's "On tour meeting location map"
  column holds a Google Maps share URL (also read by an external calendar Apps Script
  and the Abingdon app - see `AGENTS.md`, do not change its format). At sync time,
  `lib/mapLink.ts`'s `resolveMapCoords()` follows short-link redirects and extracts the
  lat/lng pin, cached on the run row as `meeting_lat`/`meeting_lng`. The run detail page
  (`app/runs/[id]/page.tsx`) passes those coordinates plus the original URL to
  `components/DirectionsLink.tsx`, which opens Apple Maps on iOS (`maps.apple.com`,
  exact pin via `ll=`) and the Google Maps URL everywhere else - a plain click-time
  user-agent check, since Apple Maps can't parse a Google Maps URL and free-text
  address search can geocode to the wrong nearby place.
- Homepage merges the two Thursday group rows into one card when they share date and
  slug/title. Route card images are checked with `existsSync` against
  `public/route-maps/<slug>.webp` (webp, not png).
- A run's `strava_url` takes priority over the `lib/routes.ts` fallback - when
  repointing a run to a new route, update BOTH `route_slug` and `strava_url` on the run
  row.

### Adding a route

1. Copy GPX to `public/gpx/<slug>.gpx` (slug format: `{category}--{kebab-name}`).
2. Generate both map images:
   `python3 scripts/generate_route_maps.py <slug>` and
   `python3 scripts/generate_route_maps.py --theme light <slug>`
   (OSM tiles + staticmap; CartoDB washes out rural areas).
3. Add the entry to `lib/routes.ts` (no apostrophes or em dashes in descriptions).
   If the route does not start at Radcliffe Market, also give it
   `start: { at: [lat, lng], name: '...', map: '...' }` - `at` is the GPX's first point,
   `map` the schedule's own Google Maps link (leave it out if there is none, and the link
   uses `at`). The Routes page
   says "Starts at Radcliffe Market" for any route without one, and
   `tests/routeAssets.test.ts` fails if a GPX starting over 1 km away has no `start`.
4. Ship GPX + both webps + routes.ts together.
5. Update the run row in Supabase: `route_slug` AND `strava_url`.

---

## Cron

Vercel Hobby allows at most ONE schedule per cron job per day; anything more frequent
fails the whole deployment. Current jobs (`vercel.json`), authenticated via
`CRON_SECRET`:

- `0 8 * * *` `/api/cron/send-emails` - due scheduled newsletters.
- `0 3 * * *` `/api/cron/gdpr-cleanup` - purges members deactivated > 1 year and old
  send logs (the retention promises in the privacy policy are enforced here).

Because of the one-per-day limit, future scheduled work (e.g. leader nudges) must fold
into the existing 8am job rather than adding a schedule.

`GET /api/cron/send-push` (the Thursday ~4pm native run announcement) is NOT a
Vercel cron for this reason - it is DESIGNED to be called by cron-job.org at
`https://www.radcliffe.run/api/cron/send-push` (www host, Bearer CRON_SECRET),
but the cron-job.org entry is NOT YET CREATED (deliberate, 12 Jul 2026: no
members carry the app yet). Switch-on, once leaders/members have the app:
one cron-job.org job, Thursday ~16:00, same header as the awards job.
It is idempotent via the `push_send_log` claim-lock, so retries cannot
double-send. The gdpr-cleanup cron also prunes `push_tokens` unseen > 1 year.

---

## Environments and configuration

### Env vars

| Var | Notes |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Dev project in `.env.local`, production in Vercel |
| `SUPABASE_SERVICE_ROLE_KEY` | Powers `supabaseAdmin()` |
| `ADMIN_EMAILS` | Comma-separated admin allowlist, the only source (`lib/adminEmails.ts`). No fallback in the code: unset means nobody is an admin, so it must be set for both Production and Preview |
| `BREVO_API_KEY` | Content email. Replaced `RESEND_API_KEY` (June 2026) |
| `EMAIL_FROM` / `EMAIL_FROM_NAME` | hello@radcliffe.run / Run Together Radcliffe |
| `UNSUBSCRIBE_SECRET` | HMAC key for unsubscribe tokens |
| `NEXT_PUBLIC_SITE_URL` | localhost:3000 locally, https://radcliffe.run in production |
| `CRON_SECRET` | Vercel cron auth (production only) |
| `C25K_WHATSAPP_URL` | The current C25K cohort's WhatsApp invite link (Dec 2026). Server-only, read by `lib/c25kWhatsapp.ts` for the C25K welcome email (`lib/welcomeEmail.ts`, sent by `/api/join` and `/api/c25k/join`); unset or not a `https://chat.whatsapp.com/` link = the email omits it. NEVER put the link in code (public repo) or `site_settings` (anon-readable): anyone holding it can join and see members' phone numbers. Change it in Vercel (Production + Preview) for each new cohort, then redeploy: Vercel only picks up env changes on a new deployment. Also shown on `/c25k/programme`, rendered server-side only for signed-in cohort members and leaders (the page's existing access check), which is where existing members land after joining via `/c25k/join`. Since Jan 2027 that route emails them the same C25K welcome, worded for an existing member, once and only if they have not opted out of emails |

Supabase keys are the legacy JWT format (`eyJ...`), from the Legacy tab in Supabase
API settings - not the newer `sb_publishable_`/`sb_secret_` format.

Do not create a `.env.production` - production secrets live only in Vercel and in
Paul's local credentials document.

### Privacy

`app/privacy/page.tsx` lists data sub-processors (Supabase, Brevo, Vercel...). Keep it
accurate when providers change - it is a GDPR commitment, not marketing copy.

---

## Cryptography inventory (checked 3 Dec 2026)

Recorded after NSA's 1 Dec 2026 advisory to move to post-quantum cryptography,
which also said AI companies had found weaknesses in "some cryptographic
systems currently in use" without naming them. When the affected algorithms
are named, check this table first. Nothing here is hand-rolled: every
public-key algorithm is run by a provider, so a fix on their side reaches us
without a code change.

| What | Algorithm | Controlled by | Change needs code? |
|---|---|---|---|
| TLS to www.radcliffe.run, Supabase, exp.host (Expo push), api.brevo.com | TLS 1.3; all four accept hybrid post-quantum key exchange X25519MLKEM768 (tested with Node 24 / OpenSSL 3.5, forcing that group only) | Vercel, Supabase, Expo, Brevo | No |
| Supabase session tokens (site cookies, app Bearer) | ES256 (ECDSA P-256), key in the project's JWKS | Supabase | No: the site validates every token with `auth.getUser()` (`lib/apiAuth.ts`, `lib/admin.ts`, `middleware.ts`), never by checking the signature locally, so a key rotation or algorithm change in Supabase is transparent |
| Unsubscribe links | HMAC-SHA256 keyed by `UNSUBSCRIBE_SECRET` (`lib/unsubscribe.ts`) | Us | One line plus a secret rotation; symmetric, so not exposed to the quantum threat |
| Cron routes | Bearer `CRON_SECRET` shared secret | Us | No: rotate in Vercel and update every caller (see Cron) |
| Data at rest | AES-256 | Supabase | No |
| Email DKIM | RSA | Brevo (content), Resend (login codes) | No: DNS records from the provider |
| App binaries | Apple and Google signing | Apple, Google | No |
| Over-the-air app updates (rtr-app) | No Expo code signing configured; relies on TLS to Expo's update server | Expo | n/a |

Signatures (session tokens, certificates, DKIM, app signing) are classic
public-key and not yet post-quantum; a quantum computer could only forge them
once it exists, so recorded traffic gives an attacker nothing. The data whose
later exposure would matter is emergency contacts and medical notes: keep the
GDPR cleanup (deactivated members deleted after a year) as the main defence.
Watch Supabase and Expo security notices once the weakness is named.

---

## Deployment workflow

1. Branch from fresh `origin/main`. Never reuse a stale branch: a branch cut from old
   main once nearly reverted a live fix when it was deployed.
2. Make the change; run `npm run lint` and `npx tsc --noEmit` (unused variables fail
   the Vercel build).
3. Schema check: if any changed file references a new column/table, apply the
   migration to production Supabase FIRST. `app/api/join/route.ts` is the critical
   case (see AGENTS.md).
4. Push the branch to `staging` - Vercel produces a preview URL.
5. Explicit approval on the preview, then merge `staging` -> `main`. Vercel deploys
   production from `main`.

### Docs-only pushes skip the Vercel build (Dec 2026)

`vercel.json` sets `ignoreCommand: bash scripts/vercel-ignore-build.sh`. Vercel runs it
before each build (exit 0 = skip, exit 1 = build). It diffs `VERCEL_GIT_PREVIOUS_SHA`
(the branch's last successful deploy) against `HEAD` and skips only when every changed
file is under `docs/`, is a `*.md` file, or is `scripts/c25k_promo.py` (the social video
script, which only runs on a Mac). Any other file, no previous SHA, or a SHA missing from
the shallow clone means it builds. It deliberately does not compare with `HEAD^`: a push
of several commits ending in a docs-only one would then skip the site changes before
it. Docs and promo-script commits still go via `staging` -> `main` like everything else
(branch hygiene, and GitHub CI still runs typecheck/lint/tests on them); there is just
no preview to approve, so they can be merged once CI is green. Extend the skip list
only with files the site never reads, and never with `app/`, `lib/`, `components/`,
`public/`, package files, `next.config.*`, `vercel.json` or the script itself.

### Git hygiene

Historically some changes were pushed to GitHub via the API without local commits,
leaving the local working tree's git state misleading (files shown "modified" that
were already live). The local tree was reset to `origin/main` in June 2026. From now
on: all changes are real commits, made on branches cut from fresh `origin/main`,
merged via `staging`. If local state ever looks confusing, trust GitHub:
`git fetch origin && git diff origin/main` before assuming anything is unshipped work.

---

## Known gotchas (quick list)

- Dev Supabase project auto-pauses after ~7 days of low activity (free tier). "Low",
  not "zero": a twice-weekly keepalive ping returned 200 every time and dev was paused
  anyway (3 Aug 2026). The keepalive is daily now - restore from dashboard if it slips.
- `npm audit fix --force` downgrades Next.js catastrophically - never run it.
- Dev server: run from the project root (worktree paths break hydration) and use
  `localhost`, not `127.0.0.1` (blocked by Next.js 16).
- Magic-link auth callback must handle both `token_hash` and `code` (see Auth).
- Em dashes are banned in source files; they also break Edit-tool string matching in
  files that already contain them.
- The roundup page still reads static `lib/roundup.ts` (wiring to DB is backlog).
- Web push is small and secondary to the native app. `components/NotificationOptIn.tsx`
  ("Run reminders") subscribes a browser into `push_subscriptions`, and the admin notify
  page (`/api/admin/notify`) sends to those alongside Expo push. Since Dec 2026 phones
  that can get the native app (iPhone, Android - `appPlatformFromUserAgent` in
  `lib/appStores.ts`) never see that box: `InstallPrompt` offers the store listing
  instead, and the two share one fixed screen spot (the reminders box used to cover the
  app prompt). Desktop and iPad still get it. Scheduled web-push sends remain unbuilt.
