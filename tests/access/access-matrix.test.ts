/**
 * Role-matrix access audit.
 *
 * Asserts the TARGET access-control state of the site across four personas
 * (anon, member, run leader, admin) at both enforcement layers:
 *
 *   Layer A - PostgREST/RLS: what each persona can read/write in the database
 *             directly, using the public anon key + their own JWT.
 *   Layer B - API routes: what each persona gets from the Next.js endpoints,
 *             called over HTTP with real session cookies.
 *
 * Written BEFORE the admin-API/RLS hardening. Run against the un-hardened
 * site, the tests tagged [HOLE] are EXPECTED TO FAIL - that is the baseline
 * proving the harness detects the holes. The untagged tests are the
 * legitimate paths (member self-access, leader emergency contacts, admin
 * tooling) and must be green BEFORE and AFTER the hardening. After the
 * hardening, everything must be green.
 *
 * How to run (NOT part of `npm test` / CI - needs credentials and a server):
 *
 *   1. Ensure .env.local points at the DEV Supabase project (it does by
 *      default) and includes SUPABASE_SERVICE_ROLE_KEY.
 *   2. Start the dev server: npm run dev  (localhost:3000)
 *   3. npm run test:access
 *
 * Environment overrides (all optional):
 *   ACCESS_SITE_URL          target server (default http://localhost:3000)
 *   ACCESS_SUPABASE_URL      target Supabase (default from .env.local)
 *   ACCESS_SUPABASE_ANON_KEY / ACCESS_SERVICE_ROLE_KEY
 *   ACCESS_ALLOW_PRODUCTION=1  required to run against the production
 *                              project (the harness creates and deletes
 *                              probe rows; be deliberate about this)
 *
 * Identities: the harness creates/reuses three fixed test identities on the
 * target project (access-test-member@ / access-test-leader@ radcliffe.run,
 * plus the admin email, which must be in ADMIN_EMAILS for the target
 * server). Sessions are minted with the service role via generateLink -
 * no OTP emails are sent. Probe rows are created in setup and removed in
 * teardown; the three identities persist between runs.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { readFileSync } from 'fs'
import path from 'path'
import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js'
import { createServerClient } from '@supabase/ssr'

const ENABLED = process.env.ACCESS_AUDIT === '1'
const suite = describe.runIf(ENABLED)

const PRODUCTION_REF = 'qpdymxagloeghypntpct'
const MEMBER_EMAIL = 'access-test-member@radcliffe.run'
const LEADER_EMAIL = 'access-test-leader@radcliffe.run'
const VICTIM_EMAIL = 'access-test-victim@radcliffe.run'
const ANON_INSERT_EMAIL = 'access-test-anon-insert@radcliffe.run'
const JWT_INSERT_EMAIL = 'access-test-jwt-insert@radcliffe.run'
const SHARED_EMAIL = 'access-test-shared@radcliffe.run'
const SHARED_SURNAME = 'SharedAddress'
const PROBE_SLUG = 'access-audit--probe'
const PROBE_ENDPOINT = 'https://example.com/access-audit-probe'
const PROBE_SNIPPET = 'ACCESS-AUDIT probe snippet'

function loadEnvLocal(): Record<string, string> {
  const out: Record<string, string> = {}
  try {
    const raw = readFileSync(path.resolve(__dirname, '../../.env.local'), 'utf8')
    for (const line of raw.split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
      if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '')
    }
  } catch {
    // no .env.local - overrides must supply everything
  }
  return out
}

type Persona = 'anon' | 'member' | 'leader' | 'admin'

suite('access matrix', () => {
  const envFile = loadEnvLocal()
  const SUPABASE_URL = process.env.ACCESS_SUPABASE_URL ?? envFile.NEXT_PUBLIC_SUPABASE_URL ?? ''
  const ANON_KEY = process.env.ACCESS_SUPABASE_ANON_KEY ?? envFile.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? ''
  const SERVICE_KEY = process.env.ACCESS_SERVICE_ROLE_KEY ?? envFile.SUPABASE_SERVICE_ROLE_KEY ?? ''
  const SITE_URL = process.env.ACCESS_SITE_URL ?? 'http://localhost:3000'
  const ADMIN_EMAIL = process.env.ACCESS_ADMIN_EMAIL ?? (envFile.ADMIN_EMAILS ?? '').split(',')[0].trim()

  let svc: SupabaseClient
  const sessions: Partial<Record<Persona, Session>> = {}
  const cookies: Partial<Record<Persona, string>> = {}
  const restClients: Partial<Record<Persona, SupabaseClient>> = {}

  // Fixture ids captured during setup
  let memberRowId = ''
  let leaderRowId = ''
  let victimRowId = ''
  let probeRunId = ''
  let probePostId = ''
  let probeEmailId = ''
  let settingsRowId = ''
  let settingsSubject: string | null = null

  function anonClient(): SupabaseClient {
    return createClient(SUPABASE_URL, ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
  }

  async function mintSession(email: string): Promise<Session> {
    const created = await svc.auth.admin.createUser({ email, email_confirm: true })
    if (created.error && !/already/i.test(created.error.message)) {
      throw new Error(`createUser(${email}): ${created.error.message}`)
    }
    const link = await svc.auth.admin.generateLink({ type: 'magiclink', email })
    if (link.error) throw new Error(`generateLink(${email}): ${link.error.message}`)
    const verifier = anonClient()
    const { data, error } = await verifier.auth.verifyOtp({
      type: 'magiclink',
      token_hash: link.data.properties.hashed_token,
    })
    if (error || !data.session) throw new Error(`verifyOtp(${email}): ${error?.message}`)
    return data.session
  }

  /** Serialise a session into cookies exactly as @supabase/ssr does. */
  async function cookieHeaderFor(session: Session): Promise<string> {
    const jar = new Map<string, string>()
    const ssr = createServerClient(SUPABASE_URL, ANON_KEY, {
      cookies: {
        getAll: () => [...jar].map(([name, value]) => ({ name, value })),
        setAll: (list) => list.forEach((c) => jar.set(c.name, c.value)),
      },
    })
    await ssr.auth.setSession({
      access_token: session.access_token,
      refresh_token: session.refresh_token,
    })
    return [...jar].map(([name, value]) => `${name}=${value}`).join('; ')
  }

  async function restFor(session: Session): Promise<SupabaseClient> {
    const client = anonClient()
    const { error } = await client.auth.setSession({
      access_token: session.access_token,
      refresh_token: session.refresh_token,
    })
    if (error) throw new Error(`setSession: ${error.message}`)
    return client
  }

  function api(persona: Persona, method: string, apiPath: string, init: { json?: unknown; form?: FormData } = {}) {
    const headers: Record<string, string> = {}
    if (persona !== 'anon') headers.cookie = cookies[persona]!
    let body: BodyInit | undefined
    if (init.form) {
      body = init.form
    } else if (init.json !== undefined) {
      headers['content-type'] = 'application/json'
      body = JSON.stringify(init.json)
    }
    return fetch(`${SITE_URL}${apiPath}`, { method, headers, body, redirect: 'manual' })
  }

  beforeAll(async () => {
    if (!SUPABASE_URL || !ANON_KEY || !SERVICE_KEY) {
      throw new Error('Missing Supabase credentials: need NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY in .env.local (or ACCESS_* overrides)')
    }
    if (SUPABASE_URL.includes('test-project')) {
      throw new Error('Refusing to run against the vitest dummy Supabase URL - is .env.local present?')
    }
    if (SUPABASE_URL.includes(PRODUCTION_REF) && process.env.ACCESS_ALLOW_PRODUCTION !== '1') {
      throw new Error('Refusing to run against PRODUCTION Supabase without ACCESS_ALLOW_PRODUCTION=1 (the harness writes probe rows)')
    }

    svc = createClient(SUPABASE_URL, SERVICE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    })

    // Server reachability check up front, so Layer B failures are legible.
    try {
      await fetch(`${SITE_URL}/api/me`)
    } catch {
      throw new Error(`Cannot reach ${SITE_URL} - start the dev server (npm run dev) first`)
    }

    // Test identities (persist between runs; upsert keeps them canonical)
    const identity = (email: string, isLeader: boolean) => ({
      email,
      first_name: 'Access',
      last_name: isLeader ? 'TestLeader' : email === VICTIM_EMAIL ? 'TestVictim' : 'TestMember',
      mobile: '07000000000',
      emergency_name: 'Access Test EC',
      emergency_phone: '07000000001',
      emergency_relationship: 'test',
      consent_data: true,
      health_declaration: true,
      consent_medical: true,
      photo_consent: false,
      email_opt_out: true, // never include test identities in newsletters
      status: 'active',
      is_run_leader: isLeader,
    })

    // Not using upsert/onConflict: the dev members table has no unique
    // constraint on email, so ON CONFLICT is unavailable. Select-then-write.
    const upsert = async (email: string, isLeader: boolean): Promise<string> => {
      const existing = await svc.from('members').select('id').eq('email', email).maybeSingle()
      if (existing.error) throw new Error(`lookup member ${email}: ${existing.error.message}`)
      if (existing.data) {
        const { error } = await svc.from('members').update(identity(email, isLeader)).eq('id', existing.data.id)
        if (error) throw new Error(`update member ${email}: ${error.message}`)
        return existing.data.id
      }
      const { data, error } = await svc.from('members').insert(identity(email, isLeader)).select('id').single()
      if (error) throw new Error(`insert member ${email}: ${error.message}`)
      return data.id
    }

    memberRowId = await upsert(MEMBER_EMAIL, false)
    leaderRowId = await upsert(LEADER_EMAIL, true)
    victimRowId = await upsert(VICTIM_EMAIL, false)

    // Sessions + cookie jars + REST clients (anon = bare anon-key client)
    restClients.anon = anonClient()
    for (const [persona, email] of [
      ['member', MEMBER_EMAIL],
      ['leader', LEADER_EMAIL],
      ['admin', ADMIN_EMAIL],
    ] as const) {
      const session = await mintSession(email)
      sessions[persona] = session
      cookies[persona] = await cookieHeaderFor(session)
      restClients[persona] = await restFor(session)
    }

    // Probe rows (removed in teardown)
    {
      const { data, error } = await svc
        .from('runs')
        .insert({ date: '2030-01-01', title: 'ACCESS-AUDIT probe run', meeting_point: 'Radcliffe Market' })
        .select('id')
        .single()
      if (error) throw new Error(`probe run: ${error.message}`)
      probeRunId = data.id
    }
    {
      const { data, error } = await svc
        .from('posts')
        .insert({ type: 'news', title: 'ACCESS-AUDIT probe post', status: 'draft' })
        .select('id')
        .single()
      if (error) throw new Error(`probe post: ${error.message}`)
      probePostId = data.id
    }
    {
      const { data, error } = await svc
        .from('scheduled_emails')
        .insert({ status: 'draft', subject: 'ACCESS-AUDIT probe email' })
        .select('id')
        .single()
      if (error) throw new Error(`probe email: ${error.message}`)
      probeEmailId = data.id
      const log = await svc
        .from('email_send_log')
        .insert({ email_id: probeEmailId, recipient: 'access-audit-probe@example.com', status: 'sent' })
      if (log.error) throw new Error(`probe send log: ${log.error.message}`)
    }
    {
      await svc.from('push_subscriptions').delete().eq('endpoint', PROBE_ENDPOINT)
      const { error } = await svc
        .from('push_subscriptions')
        .insert({ endpoint: PROBE_ENDPOINT, p256dh: 'probe', auth: 'probe' })
      if (error) throw new Error(`probe subscription: ${error.message}`)
    }
    {
      const { error } = await svc
        .from('email_snippets')
        .insert({ title: PROBE_SNIPPET, body: 'ACCESS-AUDIT probe snippet', active: false })
      if (error) throw new Error(`probe snippet: ${error.message}`)
    }
    {
      const { data, error } = await svc.from('site_settings').select('id, email_default_subject').limit(1).single()
      if (error) throw new Error(`read site_settings: ${error.message}`)
      settingsRowId = data.id
      settingsSubject = data.email_default_subject
    }
  }, 120_000)

  afterAll(async () => {
    if (!svc) return
    if (probeRunId) await svc.from('runs').delete().eq('id', probeRunId)
    if (probePostId) await svc.from('posts').delete().eq('id', probePostId)
    if (probeEmailId) {
      await svc.from('email_send_log').delete().eq('email_id', probeEmailId)
      await svc.from('scheduled_emails').delete().eq('id', probeEmailId)
    }
    await svc.from('push_subscriptions').delete().eq('endpoint', PROBE_ENDPOINT)
    await svc.from('email_snippets').delete().eq('title', PROBE_SNIPPET)
    await svc.from('route_descriptions').delete().eq('slug', PROBE_SLUG)
    await svc.from('members').delete().eq('email', ANON_INSERT_EMAIL)
    await svc.from('members').delete().eq('email', JWT_INSERT_EMAIL)
    await svc.from('members').delete().eq('email', VICTIM_EMAIL)
    await svc.from('members').delete().eq('last_name', SHARED_SURNAME)
  }, 60_000)

  // ────────────────────────────────────────────────────────────────────────
  // Layer A - PostgREST / RLS
  // ────────────────────────────────────────────────────────────────────────

  describe('RLS: anon (public site data + registration)', () => {
    it('anon can read runs', async () => {
      const { data, error } = await anonClient().from('runs').select('id').eq('id', probeRunId)
      expect(error).toBeNull()
      expect(data?.length).toBe(1)
    })

    it('anon can read route_descriptions', async () => {
      const { error } = await anonClient().from('route_descriptions').select('slug').limit(1)
      expect(error).toBeNull()
    })

    it('anon can read site_settings', async () => {
      const { data, error } = await anonClient().from('site_settings').select('id').limit(1)
      expect(error).toBeNull()
      expect(data?.length).toBe(1)
    })

    it('anon cannot read members', async () => {
      const { data } = await anonClient().from('members').select('id').limit(5)
      expect(data ?? []).toHaveLength(0)
    })

    it('anon cannot see the draft probe post', async () => {
      const { data } = await anonClient().from('posts').select('id').eq('id', probePostId)
      expect(data ?? []).toHaveLength(0)
    })

    it('anon cannot INSERT a member (registration is service-role via /api/join)', async () => {
      // The "Anon can register" WITH CHECK (true) policy is gone and anon has no
      // INSERT grant: anon must not be able to plant a members row at all - not a
      // leader row, and not a duplicate-email row that would lock a leader out of
      // the register (unique key is email+first+last, lookups use maybeSingle).
      const { error } = await anonClient().from('members').insert({
        email: ANON_INSERT_EMAIL,
        first_name: 'Access',
        last_name: 'TestAnonInsert',
        mobile: '07000000002',
        emergency_name: 'Access Test EC',
        emergency_phone: '07000000003',
        emergency_relationship: 'test',
        consent_data: true,
        health_declaration: true,
        consent_medical: true,
        photo_consent: false,
        email_opt_out: true,
        is_run_leader: true,
      })
      expect(error).not.toBeNull()
      // Belt and braces: nothing landed.
      const { data } = await svc.from('members').select('id').eq('email', ANON_INSERT_EMAIL)
      expect(data ?? []).toHaveLength(0)
      await svc.from('members').delete().eq('email', ANON_INSERT_EMAIL)
    })

    it('anon cannot UPDATE a run', async () => {
      const { count } = await anonClient()
        .from('runs')
        .update({ title: 'ACCESS-AUDIT probe run' }, { count: 'exact' })
        .eq('id', probeRunId)
      expect(count ?? 0).toBe(0)
    })
  })

  describe('RLS: member self-access (must stay green through the hardening)', () => {
    it('member can read their own row', async () => {
      const { data, error } = await restClients.member!.from('members').select('id, email').eq('email', MEMBER_EMAIL)
      expect(error).toBeNull()
      expect(data?.length).toBe(1)
    })

    it('member cannot write their own row via PostgREST (self-edits go through /api/profile, service role)', async () => {
      // members writes are service-role only; the member JWT has SELECT but no
      // UPDATE grant, so even a self-edit of a harmless column (theme) is denied.
      const theme = async () => (await svc.from('members').select('theme').eq('id', memberRowId).single()).data?.theme
      const before = await theme()
      const { error } = await restClients.member!
        .from('members')
        .update({ theme: before === 'dark' ? 'light' : 'dark' })
        .eq('email', MEMBER_EMAIL)
      expect(error).not.toBeNull()
      expect(await theme()).toBe(before)
    })

    it("member cannot read another member's row", async () => {
      const { data } = await restClients.member!.from('members').select('id').eq('email', LEADER_EMAIL)
      expect(data ?? []).toHaveLength(0)
    })

    it('leader can read their own row (nav is_run_leader lookup path)', async () => {
      const { data, error } = await restClients.leader!
        .from('members')
        .select('is_run_leader')
        .eq('email', LEADER_EMAIL)
      expect(error).toBeNull()
      expect(data?.length).toBe(1)
      expect(data?.[0]?.is_run_leader).toBe(true)
    })

    it("leader cannot read another member's row via RLS (contacts come from the server, not RLS)", async () => {
      const { data } = await restClients.leader!.from('members').select('id').eq('email', MEMBER_EMAIL)
      expect(data ?? []).toHaveLength(0)
    })

    it('member CAN read runs (the homepage and join flow read runs with the member JWT)', async () => {
      const { data, error } = await restClients.member!.from('runs').select('id').eq('id', probeRunId)
      expect(error).toBeNull()
      expect(data?.length).toBe(1)
    })

    it('member cannot read a draft post via their JWT (no authenticated posts grant)', async () => {
      // App code reads posts on the service role; nothing reads posts by member
      // JWT, so authenticated has no posts policy. The draft must not leak.
      const { data } = await restClients.member!.from('posts').select('id').eq('id', probePostId)
      expect(data ?? []).toHaveLength(0)
    })
  })

  describe('RLS: authenticated member must NOT have admin-grade table access', () => {
    /**
     * Verify a write-hole by whether the row ACTUALLY changed (read back with
     * the service role), never by the count the member's own client returns.
     * A policy can grant UPDATE but not SELECT (site_settings does), so the
     * write lands while PostgREST returns count 0 - trusting that count would
     * be a false "blocked". Restores the column afterwards regardless.
     * Returns true if the member managed to mutate the row (i.e. hole open).
     */
    const memberCanMutate = async (
      table: string,
      id: string,
      column: string,
      original: unknown,
    ): Promise<boolean> => {
      const sentinel = `ACCESS-AUDIT ${table} ${Date.now()}`
      await restClients.member!.from(table).update({ [column]: sentinel }).eq('id', id)
      const { data } = await svc.from(table).select(column).eq('id', id).single()
      const mutated = (data as Record<string, unknown> | null)?.[column] === sentinel
      if (mutated) await svc.from(table).update({ [column]: original }).eq('id', id)
      return mutated
    }

    it('[HOLE] member cannot UPDATE a run', async () => {
      expect(await memberCanMutate('runs', probeRunId, 'title', 'ACCESS-AUDIT probe run')).toBe(false)
    })

    it('[HOLE] member cannot UPDATE a post', async () => {
      expect(await memberCanMutate('posts', probePostId, 'title', 'ACCESS-AUDIT probe post')).toBe(false)
    })

    // NOT a [HOLE]: already secure at the RLS layer. site_settings grants
    // Jul 2026: the historical inert "Authenticated can update settings"
    // grant is DROPPED and authenticated SELECT added (the native app reads
    // the C25K flags under a member JWT). Members can read settings but the
    // update must still locate no writable rows - now because no UPDATE
    // policy exists at all.
    it('member cannot UPDATE site_settings directly (no UPDATE policy)', async () => {
      expect(await memberCanMutate('site_settings', settingsRowId, 'email_default_subject', settingsSubject)).toBe(false)
    })

    it('member CAN read site_settings (C25K flags for the app)', async () => {
      const { data } = await restClients.member!.from('site_settings').select('c25k_enabled').limit(1)
      expect((data ?? []).length).toBe(1)
    })

    // Privilege-escalation guards (Jul 2026 fix): the member self-access policy
    // is FOR ALL scoped by email, so RLS alone would let a member touch their OWN
    // row - the ONLY thing keeping them from writing privileged columns (or any
    // column) is the write-lockdown (no INSERT/UPDATE/DELETE grant). Verify the
    // write did not land by reading back with the service role (never trust the
    // member client's own response). These would all succeed on the un-hardened DB.
    it('member cannot escalate to is_run_leader via PostgREST', async () => {
      await restClients.member!.from('members').update({ is_run_leader: true }).eq('email', MEMBER_EMAIL)
      const { data } = await svc.from('members').select('is_run_leader').eq('id', memberRowId).single()
      expect(data?.is_run_leader).toBe(false)
    })

    it('member cannot change their own status via PostgREST', async () => {
      await restClients.member!.from('members').update({ status: 'inactive' }).eq('email', MEMBER_EMAIL)
      const { data } = await svc.from('members').select('status').eq('id', memberRowId).single()
      expect(data?.status).toBe('active')
    })

    it('member cannot INSERT a members row via their JWT (no INSERT grant - blocks DELETE+re-INSERT escalation)', async () => {
      const { error } = await restClients.member!.from('members').insert({
        email: JWT_INSERT_EMAIL,
        first_name: 'Access',
        last_name: 'JwtInsert',
        emergency_name: 'Access Test EC',
        emergency_phone: '07000000006',
        emergency_relationship: 'test',
        consent_data: true,
        health_declaration: true,
        is_run_leader: true,
      })
      expect(error).not.toBeNull()
      await svc.from('members').delete().eq('email', JWT_INSERT_EMAIL)
    })

    it('[HOLE] member cannot read scheduled_emails', async () => {
      const { data } = await restClients.member!.from('scheduled_emails').select('id').eq('id', probeEmailId)
      expect(data ?? []).toHaveLength(0)
    })

    it('[HOLE] member cannot read email_send_log (recipient addresses)', async () => {
      const { data } = await restClients.member!.from('email_send_log').select('id').eq('email_id', probeEmailId)
      expect(data ?? []).toHaveLength(0)
    })

    it('[HOLE] member cannot read email_snippets', async () => {
      const { data } = await restClients.member!.from('email_snippets').select('id').limit(1)
      expect(data ?? []).toHaveLength(0)
    })

    it('[HOLE] member cannot read push_subscriptions', async () => {
      const { data } = await restClients.member!
        .from('push_subscriptions')
        .select('endpoint')
        .eq('endpoint', PROBE_ENDPOINT)
      expect(data ?? []).toHaveLength(0)
    })

    it('[HOLE] member cannot INSERT route_descriptions', async () => {
      const { error } = await restClients.member!
        .from('route_descriptions')
        .insert({ slug: PROBE_SLUG, name: 'ACCESS-AUDIT probe' })
      await svc.from('route_descriptions').delete().eq('slug', PROBE_SLUG)
      expect(error).not.toBeNull()
    })

    // attendance + push_tokens (native app, Jul 2026): service-role only -
    // RLS enabled with NO policies. Reads return empty, writes error.
    it('member cannot read attendance', async () => {
      const { data } = await restClients.member!.from('attendance').select('id').limit(1)
      expect(data ?? []).toHaveLength(0)
    })

    it('member cannot INSERT attendance', async () => {
      const { error } = await restClients.member!
        .from('attendance')
        .insert({ run_id: '00000000-0000-0000-0000-000000000000', member_id: '00000000-0000-0000-0000-000000000000' })
      expect(error).not.toBeNull()
    })

    it('member cannot read push_tokens', async () => {
      const { data } = await restClients.member!.from('push_tokens').select('id').limit(1)
      expect(data ?? []).toHaveLength(0)
    })

    it('anon cannot read attendance or push_tokens', async () => {
      const a = await restClients.anon!.from('attendance').select('id').limit(1)
      const p = await restClients.anon!.from('push_tokens').select('id').limit(1)
      expect(a.data ?? []).toHaveLength(0)
      expect(p.data ?? []).toHaveLength(0)
    })

    // attendance recognition (Jul 2026): seeds, led-by records and awards are
    // personal data, service-role only - RLS enabled with NO policies.
    it('member cannot read attendance_seeds, run_leadership or awards', async () => {
      const s = await restClients.member!.from('attendance_seeds').select('id').limit(1)
      const l = await restClients.member!.from('run_leadership').select('id').limit(1)
      const a = await restClients.member!.from('awards').select('id').limit(1)
      expect(s.data ?? []).toHaveLength(0)
      expect(l.data ?? []).toHaveLength(0)
      expect(a.data ?? []).toHaveLength(0)
    })

    it('member cannot INSERT attendance_seeds', async () => {
      const { error } = await restClients.member!
        .from('attendance_seeds')
        .insert({ member_id: '00000000-0000-0000-0000-000000000000', kind: 'run', count: 999, as_of: '2026-01-01', source: 'manual' })
      expect(error).not.toBeNull()
    })

    it('anon cannot read attendance_seeds, run_leadership or awards', async () => {
      const s = await restClients.anon!.from('attendance_seeds').select('id').limit(1)
      const l = await restClients.anon!.from('run_leadership').select('id').limit(1)
      const a = await restClients.anon!.from('awards').select('id').limit(1)
      expect(s.data ?? []).toHaveLength(0)
      expect(l.data ?? []).toHaveLength(0)
      expect(a.data ?? []).toHaveLength(0)
    })
  })

  // ────────────────────────────────────────────────────────────────────────
  // Layer B - API routes over HTTP (needs the dev server)
  // ────────────────────────────────────────────────────────────────────────

  describe('API: role identification (/api/me)', () => {
    it('anon is neither leader nor admin', async () => {
      const res = await api('anon', 'GET', '/api/me')
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.isLeader).toBe(false)
      expect(body.isAdmin).toBe(false)
    })

    it('member is neither leader nor admin', async () => {
      const body = await (await api('member', 'GET', '/api/me')).json()
      expect(body.isLeader).toBe(false)
      expect(body.isAdmin).toBe(false)
    })

    it('leader is a leader', async () => {
      const body = await (await api('leader', 'GET', '/api/me')).json()
      expect(body.isLeader).toBe(true)
    })

    it('admin is an admin', async () => {
      const body = await (await api('admin', 'GET', '/api/me')).json()
      expect(body.isAdmin).toBe(true)
    })
  })

  describe('API: attendance recognition summary (Jul 2026)', () => {
    it('anon gets 401 from /api/attendance/summary', async () => {
      const res = await api('anon', 'GET', '/api/attendance/summary')
      expect(res.status).toBe(401)
    })

    it('member gets own ladders (and only their own - route takes no member param)', async () => {
      const res = await api('member', 'GET', '/api/attendance/summary')
      expect(res.status).toBe(200)
      const body = await res.json()
      for (const kind of ['run', 'volunteer'] as const) {
        expect(body[kind].total).toBeTypeOf('number')
        expect(body[kind].total).toBe(body[kind].seed + body[kind].recorded)
        expect(Array.isArray(body[kind].rungs)).toBe(true)
        expect(body[kind].nextRung).toBeGreaterThan(body[kind].total)
      }
      expect(body.awardsPublic).toBeTypeOf('boolean')
    })

    it('member can toggle awards_public via PATCH /api/profile and it reflects in the summary', async () => {
      const flip = async (value: boolean) => {
        const res = await api('member', 'PATCH', '/api/profile', { json: { awards_public: value } })
        expect(res.status).toBe(200)
        const summary = await (await api('member', 'GET', '/api/attendance/summary')).json()
        expect(summary.awardsPublic).toBe(value)
      }
      await flip(true)
      await flip(false) // leave the fixture in the private-by-default state
    })

    it('anon cannot PATCH awards_public', async () => {
      const res = await api('anon', 'PATCH', '/api/profile', { json: { awards_public: true } })
      expect(res.status).toBe(401)
    })
  })

  describe('API: leader emergency contacts (must stay green through the hardening)', () => {
    it('anon is redirected away from /leader', async () => {
      const res = await api('anon', 'GET', '/leader')
      expect([301, 302, 303, 307, 308]).toContain(res.status)
    })

    it('plain member is redirected away from /leader', async () => {
      const res = await api('member', 'GET', '/leader')
      expect([301, 302, 303, 307, 308]).toContain(res.status)
    })

    it('leader can load /leader (the emergency contacts page)', async () => {
      const res = await api('leader', 'GET', '/leader')
      expect(res.status).toBe(200)
    })

    it('leader can fetch a member emergency contact via the API', async () => {
      const res = await api('leader', 'GET', `/api/leader/member/${memberRowId}`)
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.emergency_name).toBe('Access Test EC')
    })

    it('plain member is forbidden from the emergency contact API', async () => {
      const res = await api('member', 'GET', `/api/leader/member/${leaderRowId}`)
      expect(res.status).toBe(403)
    })

    it('anon is unauthorized on the emergency contact API', async () => {
      const res = await api('anon', 'GET', `/api/leader/member/${leaderRowId}`)
      expect(res.status).toBe(401)
    })
  })

  describe('API: admin endpoints reject non-admins (the 8 unguarded routes)', () => {
    // Control: a route that already uses requireAdmin(), proving the
    // harness's member session is a normal session (not somehow broken).
    it('control: /api/admin/emails already rejects a member (401)', async () => {
      const res = await api('member', 'GET', '/api/admin/emails')
      expect(res.status).toBe(401)
    })

    it('control: /api/admin/emails admits the admin', async () => {
      const res = await api('admin', 'GET', '/api/admin/emails')
      expect(res.status).not.toBe(401)
    })

    const memberRejected = (name: string, call: () => Promise<Response>) => {
      it(`[HOLE] ${name} rejects a plain member with 401`, async () => {
        const res = await call()
        expect(res.status).toBe(401)
      })
    }

    memberRejected('GET /api/admin/posts', () => api('member', 'GET', '/api/admin/posts'))
    memberRejected('GET /api/admin/snippets', () => api('member', 'GET', '/api/admin/snippets'))
    memberRejected('POST /api/admin/notify', () => api('member', 'POST', '/api/admin/notify', { json: {} }))
    memberRejected('PATCH /api/admin/settings', () => api('member', 'PATCH', '/api/admin/settings', { json: {} }))
    memberRejected('POST /api/admin/upload', () => api('member', 'POST', '/api/admin/upload', { form: new FormData() }))
    memberRejected('PATCH /api/admin/posts/[id]', () => api('member', 'PATCH', `/api/admin/posts/${probePostId}`, { json: {} }))
    memberRejected('PATCH /api/admin/members/[id]', () => api('member', 'PATCH', `/api/admin/members/${victimRowId}`, { json: {} }))

    it('[HOLE] PATCH /api/admin/members/[id] status=inactive (deactivate a member) rejects a plain member with 401', async () => {
      // The damaging vector is PATCH (the route has no DELETE handler): setting
      // status=inactive deactivates and wipes a member's emergency data. Runs
      // against a sacrificial row (re-created active in setup each run). On the
      // un-hardened site this succeeds - the vulnerability being demonstrated.
      const res = await api('member', 'PATCH', `/api/admin/members/${victimRowId}`, { json: { status: 'inactive' } })
      expect(res.status).toBe(401)
    })

    it('admin passes the auth gate on the unguarded routes (not rejected with 401)', async () => {
      // Asserts only that the admin clears AUTH - not what happens afterwards
      // (e.g. /api/admin/notify 500s on dev where VAPID keys are unset; that is
      // downstream of the auth gate and irrelevant to access control).
      const notify = await api('admin', 'POST', '/api/admin/notify', { json: {} })
      expect(notify.status).not.toBe(401)
      const members = await api('admin', 'PATCH', `/api/admin/members/${memberRowId}`, { json: {} })
      expect(members.status).toBe(400) // past auth, stopped by "No valid fields to update"
      const posts = await api('admin', 'GET', '/api/admin/posts')
      expect(posts.status).not.toBe(401)
      const snippets = await api('admin', 'GET', '/api/admin/snippets')
      expect(snippets.status).not.toBe(401)
    })
  })

  // members.email is not unique: families share an address (Dec 2026)
  describe('a second registration on an address', () => {
    const extra = (email: string, first: string) => ({
      email, first_name: first, last_name: SHARED_SURNAME, mobile: '07000000000',
      emergency_name: 'Access Test EC', emergency_phone: '07000000001', emergency_relationship: 'test',
      consent_data: true, health_declaration: true, consent_medical: true, photo_consent: false,
      email_opt_out: true, status: 'active', is_run_leader: false,
    })

    it('does not lock a leader out, and gives an ordinary member nothing', async () => {
      const { error } = await svc.from('members').insert([extra(LEADER_EMAIL, 'Second'), extra(MEMBER_EMAIL, 'Second')])
      expect(error).toBeNull()
      const bearer = await fetch(`${SITE_URL}/api/leader/contacts`, {
        headers: { authorization: `Bearer ${sessions.leader!.access_token}` },
      })
      expect(bearer.status).toBe(200)
      expect((await api('leader', 'GET', `/api/leader/member/${memberRowId}`)).status).toBe(200)
      expect((await api('leader', 'GET', '/leader')).status).toBe(200)
      expect((await (await api('leader', 'GET', '/api/me')).json()).isLeader).toBe(true)
      expect((await api('member', 'GET', '/api/leader/contacts')).status).toBe(403)
      expect((await api('member', 'GET', '/api/home')).status).toBe(200)
      expect((await api('member', 'GET', '/profile')).status).toBe(200)
    })

    it('a profile edit changes only one of them', async () => {
      expect((await api('member', 'PATCH', '/api/profile', { json: { mobile: '07000000009' } })).status).toBe(200)
      const { data } = await svc.from('members').select('id, mobile').eq('email', MEMBER_EMAIL)
      expect(data?.filter(r => r.mobile === '07000000009').map(r => r.id)).toEqual([memberRowId])
    })

    it('deleting an account removes that person (every copy) and nobody else', async () => {
      await svc.from('members').delete().eq('email', SHARED_EMAIL)
      for (const first of ['One', 'One ', 'Two']) {
        expect((await svc.from('members').insert(extra(SHARED_EMAIL, first))).error).toBeNull()
      }
      const session = await mintSession(SHARED_EMAIL)
      const remove = (body?: object) => fetch(`${SITE_URL}/api/profile`, {
        method: 'DELETE', headers: { authorization: `Bearer ${session.access_token}`, 'content-type': 'application/json' },
        body: body && JSON.stringify(body),
      })
      const left = async () => (await svc.from('members').select('first_name').eq('email', SHARED_EMAIL)).data?.map(r => r.first_name)
      // Somebody else's record cannot be named
      expect((await remove({ id: victimRowId })).status).toBe(404)
      expect((await remove({ id: 7 })).status).toBe(400)
      expect((await remove({ id: '' })).status).toBe(404)
      expect((await left())?.length).toBe(3)
      const first = await remove() // the app sends no body
      expect(first.status).toBe(200)
      expect((await first.json()).remaining).toBe(1)
      expect(await left()).toEqual(['Two'])
      expect((await svc.auth.admin.getUserById(session.user.id)).data.user?.email).toBe(SHARED_EMAIL)
      // The website names the person it shows, even when they are not the default
      await svc.from('members').insert(extra(SHARED_EMAIL, 'Three'))
      const three = await svc.from('members').select('id').eq('email', SHARED_EMAIL).eq('first_name', 'Three').single()
      expect((await remove({ id: three.data!.id })).status).toBe(200)
      expect(await left()).toEqual(['Two'])
      expect((await remove()).status).toBe(200)
      expect(await left()).toEqual([])
      expect((await svc.auth.admin.getUserById(session.user.id)).data.user).toBeNull()
    })
  })

  describe('closing Couch to 5K registration closes it on the server', () => {
    it('refuses both sign-up routes, and adds nobody', async () => {
      const before = await svc.from('site_settings').select('c25k_registration_open').eq('id', settingsRowId).single()
      expect(before.error).toBeNull()
      try {
        await svc.from('site_settings').update({ c25k_registration_open: false }).eq('id', settingsRowId)
        const join = await api('anon', 'POST', '/api/join', { json: {
          firstName: 'Closed', lastName: SHARED_SURNAME, email: SHARED_EMAIL,
          emergencyName: 'x', emergencyPhone: '07000000001', emergencyRelationship: 'x',
          consentData: true, healthDeclaration: true, cohort: 'c25k', c25kSession: 'both',
        } })
        expect(join.status).toBe(409)
        expect((await api('member', 'POST', '/api/c25k/join', { json: { session: 'both' } })).status).toBe(409)
      } finally {
        await svc.from('site_settings').update(before.data!).eq('id', settingsRowId)
      }
      const { data } = await svc.from('members').select('id').eq('email', SHARED_EMAIL)
      expect(data).toEqual([])
      const { data: rows } = await svc.from('members').select('cohort').eq('email', MEMBER_EMAIL)
      expect(rows?.some(r => r.cohort === 'c25k')).toBe(false)
    })
  })

  // Each page checks for itself: this block also passes with middleware.ts removed
  describe('admin pages turn a plain member away', () => {
    const pages = ['', '/members', '/runs', '/routes', '/recognition', '/notify', '/posts', '/posts/new', '/emails', '/emails/new', '/snippets']
    it('every one redirects the member, and lets the admin in', async () => {
      const results = await Promise.all(pages.flatMap(p => (['member', 'admin'] as const).map(async who => {
        const res = await api(who, 'GET', `/admin${p}`)
        return `${who} /admin${p} ${res.status} ${res.headers.get('location')?.replace(/^https?:\/\/[^/]+/, '') ?? ''}`.trim()
      })))
      expect(results).toEqual(pages.flatMap(p => [`member /admin${p} 307 /admin/login`, `admin /admin${p} 200`]))
    }, 60_000)
  })
})
