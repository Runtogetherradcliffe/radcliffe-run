import { redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'
import { isAdminEmail } from '@/lib/adminEmails'

export async function requireAdmin() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user || !isAdminEmail(user.email)) return null
  return user
}

/**
 * requireAdmin() for pages: returns the admin, or redirects to the sign-in.
 * Every page under /admin calls this itself. middleware.ts also gates /admin,
 * but a page that reads with the service role must not depend on that alone.
 */
export async function requireAdminPage() {
  const user = await requireAdmin()
  if (!user) redirect('/admin/login')
  return user
}
