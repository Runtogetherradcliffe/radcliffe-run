import { supabaseAdmin } from '@/lib/supabase'
import { pickLeader, pickMember, type PickableMember } from '@/lib/memberPick'

/** Columns the picking rules need; always fetched alongside the caller's own. */
const PICK_COLUMNS = ['id', 'status', 'is_run_leader', 'created_at']

/**
 * Every member record on an email address (service role). Server only.
 *
 * THROWS if the read fails. It must never look like "no member": the native
 * app treats a 403 from a leader route as a revoked leader and wipes the
 * offline emergency contacts, so a database blip has to surface as a 500.
 */
export async function membersByEmail<T extends object>(
  email: string,
  columns: string,
): Promise<(T & PickableMember & { id: string })[]> {
  const wanted = columns.split(',').map(c => c.trim()).filter(Boolean)
  const select = [...new Set([...PICK_COLUMNS, ...wanted])].join(', ')
  const { data, error } = await supabaseAdmin()
    .from('members')
    .select(select)
    .eq('email', email.toLowerCase())
    // Same order as pickMember, so the API's row limit can never cut off the
    // record that matters, however many sit on one address
    .order('status', { ascending: true }) // 'active' sorts before 'inactive'
    .order('is_run_leader', { ascending: false, nullsFirst: false })
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
  if (error) throw new Error(`Member lookup failed: ${error.message}`)
  return (data ?? []) as unknown as (T & PickableMember & { id: string })[]
}

/** The record this signed-in address acts as (see pickMember). */
export async function memberByEmail<T extends object>(email: string, columns: string) {
  return pickMember(await membersByEmail<T>(email, columns))
}

/** The active leader record on this address, or null when there is none. */
export async function leaderByEmail<T extends object>(email: string, columns = 'id') {
  return pickLeader(await membersByEmail<T>(email, columns))
}
