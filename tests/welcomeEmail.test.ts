import { describe, expect, it } from 'vitest'
import { buildWelcomeEmail } from '@/lib/welcomeEmail'

// Placeholder invite only: the real link must never be committed (public repo).
const INVITE = 'https://chat.whatsapp.com/AbC123xyz'
const context = {
  siteUrl: 'https://www.radcliffe.run',
  whatsappUrl: INVITE,
  run: { title: 'Canal Loop', date: '2027-01-07', meeting_point: 'Radcliffe Market' },
}

describe('the welcome email', () => {
  it('an existing member joining C25K gets the invite, programme and app links', () => {
    const { subject, html, text } = buildWelcomeEmail(
      { firstName: 'Sam', cohort: 'c25k', c25kSession: 'tuesday', existingMember: true },
      context,
    )
    expect(subject).toBe("You're on the Couch to 5K programme, Sam!")
    for (const part of [html, text]) {
      expect(part).toContain(INVITE)
      expect(part).toContain('/c25k/programme')
      expect(part).toContain('apps.apple.com')
      expect(part).toContain('play.google.com')
      expect(part).toContain('Tuesday evenings at 7pm')
      // Already in the club: not welcomed to it again, no club run
      expect(part).not.toMatch(/welcome/i)
      expect(part).not.toContain('Canal Loop')
    }
  })

  it('a new C25K registrant is still welcomed to the club', () => {
    const { subject, html } = buildWelcomeEmail({ firstName: 'Sam', cohort: 'c25k', c25kSession: 'both' }, context)
    expect(subject).toBe('Welcome to Run Together Radcliffe, Sam!')
    expect(html).toContain('Welcome, Sam!')
    expect(html).toContain(INVITE)
  })

  it('a regular registrant never sees the C25K invite', () => {
    const { html, text } = buildWelcomeEmail({ firstName: 'Sam', cohort: null }, context)
    for (const part of [html, text]) {
      expect(part).not.toContain('chat.whatsapp.com')
      expect(part).toContain('Canal Loop')
    }
  })

  it('leaves the WhatsApp block out when there is no link, and escapes names', () => {
    const { html, text } = buildWelcomeEmail(
      { firstName: '<b>Sam</b>', cohort: 'c25k', existingMember: true },
      { ...context, whatsappUrl: null },
    )
    expect(html + text).not.toMatch(/whatsapp/i)
    expect(html).not.toContain('<b>Sam')
  })
})
