/**
 * Who is an admin: the ADMIN_EMAILS setting and nothing else. There is
 * deliberately no fallback list. The repo is public, and a missing setting
 * must mean nobody is an admin, not a list nobody remembers is there.
 * Read on every call, and free of server imports so middleware.ts can use it.
 */
export function isAdminEmail(email: string | null | undefined): boolean {
  const wanted = (email ?? '').trim().toLowerCase()
  if (!wanted) return false
  return (process.env.ADMIN_EMAILS ?? '')
    .split(',')
    .map(e => e.trim().toLowerCase())
    .includes(wanted)
}
