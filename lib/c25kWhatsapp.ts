/**
 * The C25K cohort's WhatsApp invite link (Dec 2026), from the server-only env
 * var C25K_WHATSAPP_URL. It is deliberately NOT in code or site_settings: the
 * repo is public and site_settings is anon-readable, and anyone holding an
 * invite link can join the group and see members' phone numbers.
 *
 * Returns null when unset or not a WhatsApp invite, so callers just omit the
 * link. Tracking parameters (?s=..&p=..) are dropped; the invite works without.
 */
export function c25kWhatsappUrl(raw: string | undefined = process.env.C25K_WHATSAPP_URL): string | null {
  const value = raw?.trim()
  if (!value) return null
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || url.hostname !== 'chat.whatsapp.com') return null
  const code = url.pathname.replace(/^\/+|\/+$/g, '')
  if (!/^[A-Za-z0-9]+$/.test(code)) return null
  return `https://chat.whatsapp.com/${code}`
}
