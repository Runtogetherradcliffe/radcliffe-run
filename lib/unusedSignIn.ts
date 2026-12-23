import type { SupabaseClient } from '@supabase/supabase-js'

const PAGE = 1000

/**
 * Delete the sign-in for an address, but only once no member record is left on
 * it: families share addresses, so removing one person must not sign out (and
 * lock out) another, who may be a leader. Returns whether it was deleted.
 * Throws if it cannot tell who is left.
 */
export async function deleteUnusedSignIn(db: SupabaseClient, email: string): Promise<boolean> {
  const { count, error } = await db
    .from('members')
    .select('id', { count: 'exact', head: true })
    .eq('email', email)
  if (error || count === null) throw new Error(`Could not check who is left on an address: ${error?.message ?? 'no count'}`)
  if (count > 0) return false

  for (let page = 1; ; page++) {
    const { data, error: listError } = await db.auth.admin.listUsers({ page, perPage: PAGE })
    if (listError) throw new Error(`Could not list sign-ins: ${listError.message}`)
    const user = data.users.find(u => u.email === email)
    if (user) {
      const { error: deleteError } = await db.auth.admin.deleteUser(user.id)
      if (deleteError) throw new Error(`Could not delete a sign-in: ${deleteError.message}`)
      return true
    }
    if (data.users.length < PAGE) return false
  }
}
