import { describe, it, expect } from 'vitest'
import { c25kWhatsappUrl } from '@/lib/c25kWhatsapp'

// Placeholder invite codes only: the real link must never be committed (public repo).
describe('c25kWhatsappUrl', () => {
  it('is null when unset or blank', () => {
    expect(c25kWhatsappUrl(undefined)).toBeNull()
    expect(c25kWhatsappUrl('   ')).toBeNull()
  })

  it('keeps a WhatsApp invite and drops tracking parameters', () => {
    expect(c25kWhatsappUrl('https://chat.whatsapp.com/AbC123xyz?s=cl&p=i&iam=2')).toBe('https://chat.whatsapp.com/AbC123xyz')
    expect(c25kWhatsappUrl(' https://chat.whatsapp.com/AbC123xyz/ ')).toBe('https://chat.whatsapp.com/AbC123xyz')
  })

  it('rejects anything that is not an https WhatsApp invite', () => {
    expect(c25kWhatsappUrl('http://chat.whatsapp.com/AbC123xyz')).toBeNull()
    expect(c25kWhatsappUrl('https://evil.example/AbC123xyz')).toBeNull()
    expect(c25kWhatsappUrl('https://chat.whatsapp.com/')).toBeNull()
    expect(c25kWhatsappUrl('https://chat.whatsapp.com/a"><script>')).toBeNull()
    expect(c25kWhatsappUrl('not a url')).toBeNull()
  })
})
