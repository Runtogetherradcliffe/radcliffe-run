/**
 * A lost C25K week (Paul, 11 Dec 2026): when an early week is called off
 * (ice, usually), the cohort drops week 5 - the bridge week, a repeat of
 * week 4 - and runs the NHS 9-week plan in the remaining calendar weeks,
 * renumbered 1-9, graduating on the original Saturday.
 */
import { describe, expect, it } from 'vitest'
import { BRIDGE_WEEK, PROGRAMME, sanitizeLostWeek, scheduleProgramme } from '@/lib/c25kProgramme'
import { C25K_LOST_TITLE, buildC25kSessions, cancelledUpdate } from '@/lib/c25kSessions'

const START = '2027-01-05' // Tue 5 Jan 2027

describe('scheduleProgramme', () => {
  it('no lost week: the normal 10 weeks, unchanged', () => {
    const s = scheduleProgramme(PROGRAMME, null)
    expect(s.map(w => [w.n, w.calWeek, w.shown])).toEqual(PROGRAMME.map(w => [w.n, w.n, w.n]))
  })

  it('week 3 lost: drops the bridge week, renumbers 1-9, keeps graduation in calendar week 10', () => {
    const s = scheduleProgramme(PROGRAMME, 3)
    expect(s).toHaveLength(9)
    expect(s.map(w => w.n)).toEqual([1, 2, 3, 4, 6, 7, 8, 9, 10])
    expect(s.map(w => w.calWeek)).toEqual([1, 2, 4, 5, 6, 7, 8, 9, 10])
    expect(s.map(w => w.shown)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9])
    expect(s.some(w => w.n === BRIDGE_WEEK)).toBe(false)
  })

  it('week 1 lost: everything starts a week later', () => {
    const s = scheduleProgramme(PROGRAMME, 1)
    expect(s.map(w => [w.n, w.calWeek])).toEqual([[1, 2], [2, 3], [3, 4], [4, 5], [6, 6], [7, 7], [8, 8], [9, 9], [10, 10]])
  })

  it('week 5 lost: only the bridge week goes, nothing else moves', () => {
    const s = scheduleProgramme(PROGRAMME, 5)
    for (const w of s) expect(w.calWeek).toBe(w.n)
    expect(s.map(w => w.shown)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9])
  })

  it('only weeks 1-5 can be lost', () => {
    expect(sanitizeLostWeek(3)).toBe(3)
    expect(sanitizeLostWeek('2')).toBe(2)
    for (const bad of [0, 6, 10, 2.5, '', 'x', null, undefined]) expect(sanitizeLostWeek(bad)).toBeNull()
    expect(scheduleProgramme(PROGRAMME, 7)).toHaveLength(10) // invalid = ignored
  })
})

describe('buildC25kSessions with a lost week', () => {
  const rows = buildC25kSessions(START, PROGRAMME, 3)
  const byKey = (k: string) => rows.find(r => r.key === `c25k-2027:${k}`)!

  it('keeps the same 21 keys and dates as the normal build', () => {
    const normal = buildC25kSessions(START, PROGRAMME)
    expect(rows.map(r => [r.key, r.date])).toEqual(normal.map(r => [r.key, r.date]))
    expect(normal.every(r => !r.lost)).toBe(true)
  })

  it('marks the lost week\'s two sessions as no session', () => {
    for (const slot of ['tue', 'thu']) {
      const r = byKey(`w03:${slot}`)
      expect(r.lost).toBe(true)
      expect(r.title).toBe(C25K_LOST_TITLE)
    }
    expect(rows.filter(r => r.lost)).toHaveLength(2)
  })

  it('later sessions carry the renumbered 9-week plan', () => {
    expect(byKey('w04:tue').title).toBe('C25K week 3 - Tuesday')
    expect(byKey('w04:tue').description).toContain(PROGRAMME[2].sessions[0].intervals)
    expect(byKey('w06:thu').title).toBe('C25K week 5 - Thursday')
    expect(byKey('w10:tue').title).toBe('C25K week 9 - Tuesday')
  })

  it('graduation stays on the original Saturday', () => {
    expect(byKey('w10:grad').date).toBe('2027-03-13')
    expect(byKey('w10:grad').lost).toBe(false)
  })
})

describe('cancelledUpdate', () => {
  it('cancels a lost row, restores one the generator cancelled, leaves the rest alone', () => {
    expect(cancelledUpdate({ lost: true }, 'C25K week 3 - Tuesday')).toBe(true)
    expect(cancelledUpdate({ lost: false }, C25K_LOST_TITLE)).toBe(false)
    expect(cancelledUpdate({ lost: false }, 'C25K week 4 - Tuesday')).toBeUndefined()
    expect(cancelledUpdate({ lost: false }, null)).toBeUndefined()
  })
})
