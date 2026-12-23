import { describe, it, expect } from 'vitest'
import { pickLeader, pickMember, sameName, tidyName } from '@/lib/memberPick'

const row = (id: string, o: object = {}) => ({ id, status: 'active', is_run_leader: false, created_at: '2026-06-01', ...o })

describe('choosing a record on a shared email address', () => {
  it('a later sign-up on a leader\'s address never displaces the leader', () => {
    const leader = row('leader', { is_run_leader: true, created_at: '2026-07-01' })
    const other = row('other', { created_at: '2026-01-01' })
    for (const rows of [[leader, other], [other, leader]]) {
      expect(pickLeader(rows)?.id).toBe('leader')
      expect(pickMember(rows)?.id).toBe('leader')
    }
  })
  it('a deactivated leader is not a leader', () => {
    expect(pickLeader([row('a', { is_run_leader: true, status: 'deactivated' }), row('b')])).toBeNull()
  })
  it('prefers an active record, then the oldest, whatever order the rows arrive in', () => {
    const rows = [row('new', { created_at: '2026-09-01' }), row('old', { status: 'deactivated', created_at: '2025-01-01' }), row('first')]
    expect(pickMember(rows)?.id).toBe('first')
    expect(pickMember([...rows].reverse())?.id).toBe('first')
  })
  it('no rows means no member', () => {
    expect(pickMember([])).toBeNull()
    expect(pickMember(null)).toBeNull()
    expect(pickLeader([])).toBeNull()
  })
})

describe('names', () => {
  it('ignores case and stray spaces, so nobody registers twice by accident', () => {
    expect(tidyName('  Mary  Ann ')).toBe('Mary Ann')
    expect(sameName({ first_name: 'Sam ', last_name: 'Test' }, { first_name: 'sam', last_name: ' Test ' })).toBe(true)
  })
  it('keeps two people on one address apart', () => {
    expect(sameName({ first_name: 'Sam', last_name: 'Test' }, { first_name: 'Alex', last_name: 'Test' })).toBe(false)
  })
})
