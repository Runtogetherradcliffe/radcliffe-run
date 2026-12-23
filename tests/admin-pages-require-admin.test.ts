/**
 * Every /admin PAGE must check for an admin itself (requireAdminPage), not only
 * rely on middleware.ts: these pages read with the service role, so if the
 * middleware were ever skipped, "is anyone signed in" would show any member the
 * whole club's emergency contacts. Companion to admin-routes-require-admin.
 *
 * Second check: members.email is not unique (families share addresses), so no
 * member lookup by email may insist on exactly one row. Use lib/memberLookup.ts.
 */
import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync } from 'fs'
import path from 'path'

const ROOT = path.resolve(__dirname, '..')
const files = (dir: string) => readdirSync(path.join(ROOT, dir), { recursive: true, encoding: 'utf8' }).map(f => path.join(dir, f))
const read = (f: string) => readFileSync(path.join(ROOT, f), 'utf8')

describe('every /admin page checks for an admin itself', () => {
  const pages = files('app/admin').filter(f => f.endsWith('page.tsx') && f !== path.join('app/admin/login/page.tsx'))
  it('finds the pages', () => expect(pages.length).toBeGreaterThan(10))
  for (const f of pages) {
    it(`${f} awaits requireAdminPage() before reading anything`, () => {
      const src = read(f)
      const guard = src.indexOf('await requireAdminPage()')
      expect(guard, 'must await requireAdminPage()').toBeGreaterThan(-1)
      const firstRead = src.search(/\.from\(/)
      if (firstRead > -1) expect(guard).toBeLessThan(firstRead)
    })
  }
})

describe('member lookups by email cope with a shared address', () => {
  const sources = ['app', 'lib', 'components'].flatMap(files).filter(f => /\.tsx?$/.test(f))
  it('none of them demands a single row', () => {
    const bad = sources.filter(f => /\.(eq|ilike)\(['"]email['"],[^\n]*\)(\s*\.\w+\([^\n]*\))*\s*\.(single|maybeSingle)\(/.test(read(f)))
    expect(bad).toEqual([])
  })
})
