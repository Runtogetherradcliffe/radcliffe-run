/**
 * The group shown against a member on a leader register (GET /api/leader/register).
 *
 * Checked in on this run: the group recorded for THIS run, even when that is
 * NULL (checked in without a group). Not checked in: their most recent group
 * from any run, as the pre-select hint. A plain `tonight ?? lastGroup` fell
 * through on a NULL value and labelled a no-group check-in with another
 * night's group (possibly a later one), which mattered once past registers
 * became viewable (Nov 2026).
 */
export function registerGroupKey(
  tonight: Map<string, string | null>,
  lastGroup: Map<string, string>,
  memberId: string,
): string | null {
  if (tonight.has(memberId)) return tonight.get(memberId) ?? null
  return lastGroup.get(memberId) ?? null
}
