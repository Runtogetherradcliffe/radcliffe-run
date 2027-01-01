import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { isAdminEmail } from '@/lib/adminEmails'

afterEach(() => vi.unstubAllEnvs())

describe('who counts as an admin', () => {
  it('accepts a listed address, whatever the case or spacing', () => {
    vi.stubEnv('ADMIN_EMAILS', 'one@example.com, Two@Example.com ')
    expect(isAdminEmail('one@example.com')).toBe(true)
    expect(isAdminEmail('TWO@example.com')).toBe(true)
  })

  it('refuses everyone else, including part of a listed address', () => {
    vi.stubEnv('ADMIN_EMAILS', 'one@example.com,two@example.com')
    for (const email of ['three@example.com', 'one@example', 'example.com', 'one@example.com,two@example.com']) {
      expect(isAdminEmail(email), email).toBe(false)
    }
  })

  it('a missing or empty setting means nobody is an admin', () => {
    for (const setting of [undefined, '', ' , ']) {
      vi.stubEnv('ADMIN_EMAILS', setting)
      for (const email of ['one@example.com', '', ' ', null, undefined]) {
        expect(isAdminEmail(email)).toBe(false)
      }
    }
  })

  it('the code that decides holds no addresses of its own', () => {
    for (const file of ['lib/adminEmails.ts', 'lib/admin.ts', 'middleware.ts', 'app/api/me/route.ts']) {
      const src = readFileSync(path.resolve(__dirname, '..', file), 'utf8')
      expect(src, file).not.toMatch(/[\w.+-]+@[\w-]+\.[a-z]{2,}/i)
    }
  })
})
