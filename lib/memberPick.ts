/**
 * Which member record a signed-in email address means (Dec 2026).
 *
 * members.email is NOT unique: families share an address on purpose, and the
 * unique key is (email, first_name, last_name). A lookup by email alone can
 * therefore return several rows, and `.maybeSingle()` / `.single()` turn that
 * into an error that callers read as "no such member". Always fetch every row
 * and choose with these helpers. Pure, so the browser can use it too.
 */
export interface PickableMember {
  id?: string | null
  status?: string | null
  is_run_leader?: boolean | null
  created_at?: string | null
}

/** The one record to act as: active first, then a leader, then the oldest. */
export function pickMember<T extends PickableMember>(rows: readonly T[] | null | undefined): T | null {
  if (!rows?.length) return null
  return [...rows].sort((a, b) =>
    Number(b.status === 'active') - Number(a.status === 'active')
    || Number(!!b.is_run_leader) - Number(!!a.is_run_leader)
    || (a.created_at ?? '').localeCompare(b.created_at ?? '')
    || (a.id ?? '').localeCompare(b.id ?? '')
  )[0]
}

/** The active run-leader record, if any row on this address is one. */
export function pickLeader<T extends PickableMember>(rows: readonly T[] | null | undefined): T | null {
  return pickMember((rows ?? []).filter(r => r.status === 'active' && r.is_run_leader === true))
}

/** A name as we store and compare it: trimmed, inner spaces collapsed. */
export function tidyName(name: string): string {
  return name.trim().replace(/\s+/g, ' ')
}

/** Same person's name, ignoring case and stray spaces. */
export function sameName(
  a: { first_name: string; last_name: string },
  b: { first_name: string; last_name: string },
): boolean {
  const key = (m: { first_name: string; last_name: string }) =>
    `${tidyName(m.first_name)}|${tidyName(m.last_name)}`.toLowerCase()
  return key(a) === key(b)
}
