import { supabaseAdmin } from '@/lib/supabase'

export const C25K_SESSIONS = ['tuesday', 'thursday', 'both'] as const

export interface C25kRegistrationSettings {
  c25k_enabled: boolean | null
  c25k_registration_open: boolean | null
  c25k_max_registrations: number | null
}

/**
 * Why a Couch to 5K sign-up must be refused, or null to let it through.
 * Missing settings refuse: joining the cohort hands out the WhatsApp invite,
 * so "could not check" must not mean "open".
 */
export function c25kRefusal(settings: C25kRegistrationSettings | null, registered: number): string | null {
  if (!settings?.c25k_enabled || !settings.c25k_registration_open) {
    return 'Couch to 5K registration is currently closed.'
  }
  const cap = settings.c25k_max_registrations
  if (cap && registered >= cap) return 'Sorry, this cohort is now full.'
  return null
}

/**
 * The server-side gate for BOTH routes that can put someone in the cohort
 * (/api/join and /api/c25k/join). The switch in admin only hides the form;
 * this is what actually closes registration.
 */
export async function checkC25kRegistration(): Promise<string | null> {
  const db = supabaseAdmin()
  const [settings, registered] = await Promise.all([
    db.from('site_settings').select('c25k_enabled, c25k_registration_open, c25k_max_registrations').single(),
    db.from('members').select('*', { count: 'exact', head: true }).eq('cohort', 'c25k').eq('status', 'active'),
  ])
  if (settings.error || registered.error) {
    // Refuse, but don't claim it is closed: an outage must not look like the switch
    console.error('[c25k] registration check failed:', settings.error ?? registered.error)
    return 'Sorry, we could not check registration just now. Please try again in a few minutes.'
  }
  return c25kRefusal(settings.data, registered.count ?? 0)
}
