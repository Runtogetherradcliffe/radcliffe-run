/**
 * Did an auth check fail because the auth SERVICE did, rather than because the
 * sign-in is bad? supabase-js returns both the same way (no user, plus an
 * error). They must not be treated alike: the app reads a refusal from a leader
 * route as "no longer a leader" and wipes the offline emergency contacts.
 */
export function isAuthOutage(error: { name?: string; status?: number } | null | undefined): boolean {
  if (!error) return false
  if (error.name === 'AuthRetryableFetchError') return true // network failure, 502-504
  if (error.name === 'AuthUnknownError') return true // an error page that wasn't JSON; carries no status
  return error.status === 429 || (error.status ?? 0) >= 500
}
