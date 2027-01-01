import { beforeEach, describe, expect, it, vi } from 'vitest'

/** /api/c25k/join emails an existing member once, when they actually join. */
const state = vi.hoisted(() => ({
  members: [] as Record<string, unknown>[],
  changedRows: [] as { id: string }[],
  error: null as { message: string } | null,
  afterTasks: [] as (() => unknown)[],
  send: vi.fn(async () => {}),
}))

vi.mock('next/server', async importOriginal => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: (task: () => unknown) => { state.afterTasks.push(task) },
}))
vi.mock('@/utils/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { email: 'sam@example.com' } } }) } }),
}))
vi.mock('@/lib/supabase', () => {
  const chain = {
    from: () => chain, update: () => chain, eq: () => chain, or: () => chain,
    select: async () => ({ data: state.error ? null : state.changedRows, error: state.error }),
  }
  return { supabaseAdmin: () => chain }
})
vi.mock('@/lib/memberLookup', () => ({ membersByEmail: async () => state.members }))
vi.mock('@/lib/c25kRegistration', () => ({
  C25K_SESSIONS: ['tuesday', 'thursday', 'both'],
  checkC25kRegistration: async () => null,
}))
vi.mock('@/lib/welcomeEmail', () => ({ sendWelcomeEmail: state.send }))

import { POST } from '@/app/api/c25k/join/route'

async function join() {
  const res = await POST(new Request('http://localhost/api/c25k/join', {
    method: 'POST', body: JSON.stringify({ session: 'both' }),
  }))
  for (const task of state.afterTasks) await task()
  return res
}

const sam = {
  id: 'm1', status: 'active', is_run_leader: false, created_at: '2026-05-01',
  first_name: 'Sam', email: 'sam@example.com', cohort: null, email_opt_out: false,
}

beforeEach(() => {
  state.members = [sam]
  state.changedRows = [{ id: 'm1' }]
  state.error = null
  state.afterTasks = []
  state.send.mockClear()
})

describe('an existing member joining C25K', () => {
  it('is emailed once, worded for an existing member', async () => {
    expect((await join()).status).toBe(200)
    expect(state.send).toHaveBeenCalledExactlyOnceWith({
      firstName: 'Sam', email: 'sam@example.com', cohort: 'c25k', c25kSession: 'both', existingMember: true,
    })
  })

  it('is not emailed if they have opted out, but still joins', async () => {
    state.members = [{ ...sam, email_opt_out: true }]
    expect((await join()).status).toBe(200)
    expect(state.send).not.toHaveBeenCalled()
  })

  it('is not emailed again if already in the cohort, or on a double tap', async () => {
    state.members = [{ ...sam, cohort: 'c25k' }]
    expect(await (await join()).json()).toEqual({ ok: true, alreadyJoined: true })
    state.members = [sam]
    state.changedRows = []
    expect((await join()).status).toBe(200)
    expect(state.send).not.toHaveBeenCalled()
  })

  it('is not emailed when the join fails, and a failed email does not fail the join', async () => {
    state.error = { message: 'down' }
    expect((await join()).status).toBe(500)
    expect(state.send).not.toHaveBeenCalled()
    state.error = null
    state.send.mockRejectedValueOnce(new Error('no mail'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect((await join()).status).toBe(200)
  })
})
