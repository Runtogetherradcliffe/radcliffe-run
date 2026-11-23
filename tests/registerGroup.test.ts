import { describe, expect, it } from 'vitest'
import { registerGroupKey } from '../lib/registerGroup'

describe('registerGroupKey', () => {
  const last = new Map([['a', 'green'], ['b', 'blue']])
  it('uses the group recorded for this run', () => {
    expect(registerGroupKey(new Map([['a', 'amber']]), last, 'a')).toBe('amber')
  })
  it('keeps a no-group check-in as no group, not another night\'s group', () => {
    expect(registerGroupKey(new Map([['a', null]]), last, 'a')).toBeNull()
  })
  it('offers the last group as a hint when not checked in', () => {
    expect(registerGroupKey(new Map(), last, 'b')).toBe('blue')
  })
  it('is null when not checked in and never grouped', () => {
    expect(registerGroupKey(new Map(), last, 'z')).toBeNull()
  })
})
