import { describe, it, expect, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { isAuthOutage } from '@/lib/authOutage'
import { deleteUnusedSignIn } from '@/lib/unusedSignIn'

describe('an auth outage is not a refusal', () => {
  it('network failures, server errors and rate limits are outages', () => {
    expect(isAuthOutage({ name: 'AuthRetryableFetchError', status: 0 })).toBe(true)
    expect(isAuthOutage({ name: 'AuthUnknownError' })).toBe(true) // non-JSON error page, no status
    for (const status of [429, 500, 503]) expect(isAuthOutage({ name: 'AuthApiError', status })).toBe(true)
  })
  it('a bad or missing sign-in is a real refusal', () => {
    expect(isAuthOutage({ name: 'AuthApiError', status: 403 })).toBe(false)
    expect(isAuthOutage({ name: 'AuthSessionMissingError', status: 400 })).toBe(false)
    expect(isAuthOutage(null)).toBe(false)
  })
})

describe('removing a sign-in after a clean-up', () => {
  const EMAIL = 'shared@example.com'
  function fake(left: number | null, pages: { id: string; email: string }[][]) {
    const deleteUser = vi.fn(async () => ({ error: null }))
    const db = {
      from: () => ({ select: () => ({ eq: async () => ({ count: left, error: left === null ? { message: 'down' } : null }) }) }),
      auth: { admin: { listUsers: async ({ page }: { page: number }) => ({ data: { users: pages[page - 1] ?? [] }, error: null }), deleteUser } },
    } as unknown as SupabaseClient
    return { db, deleteUser }
  }
  const user = { id: 'u1', email: EMAIL }

  it('keeps it while anyone is still registered on the address', async () => {
    const { db, deleteUser } = fake(1, [[user]])
    expect(await deleteUnusedSignIn(db, EMAIL)).toBe(false)
    expect(deleteUser).not.toHaveBeenCalled()
  })
  it('keeps it when it cannot tell who is left', async () => {
    const { db, deleteUser } = fake(null, [[user]])
    await expect(deleteUnusedSignIn(db, EMAIL)).rejects.toThrow()
    expect(deleteUser).not.toHaveBeenCalled()
  })
  it('removes it once nobody is, even beyond the first page of sign-ins', async () => {
    const full = Array.from({ length: 1000 }, (_, i) => ({ id: `x${i}`, email: `x${i}@example.com` }))
    const { db, deleteUser } = fake(0, [full, [user]])
    expect(await deleteUnusedSignIn(db, EMAIL)).toBe(true)
    expect(deleteUser).toHaveBeenCalledWith('u1')
  })
})
