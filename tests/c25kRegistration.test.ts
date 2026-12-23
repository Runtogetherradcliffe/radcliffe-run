import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import path from 'path'
import { c25kRefusal } from '@/lib/c25kRegistration'

const open = { c25k_enabled: true, c25k_registration_open: true, c25k_max_registrations: 40 }

describe('Couch to 5K registration is closed on the server, not just hidden', () => {
  it('lets people in while open', () => expect(c25kRefusal(open, 5)).toBeNull())
  it('refuses when registration is switched off', () =>
    expect(c25kRefusal({ ...open, c25k_registration_open: false }, 0)).toMatch(/closed/))
  it('refuses when Couch to 5K is switched off', () =>
    expect(c25kRefusal({ ...open, c25k_enabled: false }, 0)).toMatch(/closed/))
  it('refuses when the settings could not be read', () => expect(c25kRefusal(null, 0)).toMatch(/closed/))
  it('refuses when full, and only then', () => {
    expect(c25kRefusal(open, 39)).toBeNull()
    expect(c25kRefusal(open, 40)).toMatch(/full/)
    expect(c25kRefusal({ ...open, c25k_max_registrations: null }, 500)).toBeNull()
  })
  for (const f of ['app/api/join/route.ts', 'app/api/c25k/join/route.ts']) {
    it(`${f} uses the gate`, () =>
      expect(readFileSync(path.resolve(__dirname, '..', f), 'utf8')).toMatch(/await checkC25kRegistration\(\)/))
  }
})
