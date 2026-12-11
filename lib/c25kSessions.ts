/**
 * C25K cohort sessions as `runs` rows (Nov 2026).
 *
 * Every C25K session is its own run row, `run_type = 'c25k'` (Paul, 12 Nov
 * 2026), so leaders can check runners in against it and nights count towards
 * milestones. The Thursday C25K group is its OWN session, never a group on the
 * regular Thursday run. Nothing else creates these rows: the C25K programme is
 * not in the Google Sheet, so the sheet sync never will.
 *
 * A cohort is 10 weeks from `site_settings.c25k_start_date` (always a Tuesday):
 * a Tuesday session (Aldi, Higher Lane, Whitefield) and a Thursday session
 * (Radcliffe Market) each week, both at the club's 7pm (`start_time` NULL means
 * the club convention, see AGENTS.md), and the graduation run at Heaton Park
 * parkrun on the Saturday of week 10 at 9am.
 *
 * Each row carries a stable key in `google_event_id` ("c25k-<year>:w03:tue"),
 * so creating the sessions again UPDATES them in place: moving the start date
 * within the same year moves every session instead of duplicating it. The key's
 * week is the CALENDAR week, so it never changes when a week is lost.
 *
 * A lost week (`site_settings.c25k_lost_week`, Dec 2026): that calendar week's
 * two rows become "no session" rows the generator cancels, and the later rows
 * carry the 9-week plan (`scheduleProgramme`), renumbered in their titles.
 */

import { PROGRAMME, scheduleProgramme, slotSession, type WeekData } from '@/lib/c25kProgramme'

export const C25K_WEEKS = 10

export const C25K_TUESDAY_MEETING = 'Aldi, Higher Lane, Whitefield, M45 7EA'
export const C25K_THURSDAY_MEETING = 'Radcliffe Market, Blackburn Street, M26 1PN'
export const C25K_GRADUATION_MEETING = 'Heaton Park parkrun'
export const C25K_GRADUATION_START = '09:00'

export type C25kSlot = 'tue' | 'thu' | 'grad'

export interface C25kSessionRow {
  key: string
  slot: C25kSlot
  week: number
  date: string
  title: string
  meeting_point: string
  start_time: string | null
  /** That session's run, from the programme (weeks 6 and 7 may be the admin's own words). */
  description: string
  /** True for the two rows of a lost week: the generator stores them cancelled. */
  lost: boolean
}

/** Title of a lost week's rows. The generator also uses it to recognise a row
 * IT cancelled, so clearing the lost week can un-cancel exactly those rows and
 * never one an admin cancelled by hand. */
export const C25K_LOST_TITLE = 'C25K - no session this week'
const C25K_LOST_DESCRIPTION = 'Cancelled. The programme carries on next week as the 9-week plan, finishing on the same graduation day.'


/** Every group session starts with a 5-minute warm-up walk and ends with a
 * 5-minute cool-down walk (the programme page says so too). Appended to each
 * Tuesday/Thursday description; the app's C25K card looks for "warm-up" in a
 * row description and skips its own line when it is already there. */
export const C25K_WARMUP_SUFFIX = ', with a 5 min warm-up walk before and a 5 min cool-down walk after.'

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** True when `iso` is a real YYYY-MM-DD date that falls on a Tuesday. */
export function isTuesday(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false
  const d = new Date(`${iso}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso && d.getUTCDay() === 2
}

/** The cohort's 21 sessions: Tuesday and Thursday for weeks 1-10, then graduation.
 * `programme` is the effective programme (lib/c25kProgramme.ts `effectiveProgramme`);
 * `lostWeek` is `site_settings.c25k_lost_week` (null = the normal 10 weeks). */
export function buildC25kSessions(startDate: string, programme: WeekData[] = PROGRAMME, lostWeek: number | null = null): C25kSessionRow[] {
  if (!isTuesday(startDate)) {
    throw new Error(`C25K start date must be a Tuesday (YYYY-MM-DD), got "${startDate}"`)
  }
  const cohort = `c25k-${startDate.slice(0, 4)}`
  const schedule = scheduleProgramme(programme, lostWeek)
  const rows: C25kSessionRow[] = []
  const run = (w: WeekData, slot: 'tue' | 'thu'): string => {
    const sess = slotSession(w, slot)
    const core = sess.totalRun ? `${sess.intervals} (${sess.totalRun})` : sess.intervals
    return `${core}${C25K_WARMUP_SUFFIX}`
  }
  for (let week = 1; week <= C25K_WEEKS; week++) {
    const w = String(week).padStart(2, '0')
    const tuesday = addDays(startDate, (week - 1) * 7)
    const planned = schedule.find(p => p.calWeek === week)
    for (const slot of ['tue', 'thu'] as const) {
      const day = slot === 'tue' ? 'Tuesday' : 'Thursday'
      rows.push({
        key: `${cohort}:w${w}:${slot}`, slot, week,
        date: slot === 'tue' ? tuesday : addDays(tuesday, 2),
        title: planned ? `C25K week ${planned.shown} - ${day}` : C25K_LOST_TITLE,
        meeting_point: slot === 'tue' ? C25K_TUESDAY_MEETING : C25K_THURSDAY_MEETING,
        start_time: null,
        description: planned ? run(planned, slot) : C25K_LOST_DESCRIPTION,
        lost: !planned,
      })
    }
  }
  rows.push({
    key: `${cohort}:w${String(C25K_WEEKS).padStart(2, '0')}:grad`, slot: 'grad', week: C25K_WEEKS,
    date: addDays(startDate, (C25K_WEEKS - 1) * 7 + 4),
    title: 'C25K graduation - Heaton Park parkrun', meeting_point: C25K_GRADUATION_MEETING,
    start_time: C25K_GRADUATION_START,
    description: 'Graduation: run your first 5K together at Heaton Park parkrun.',
    lost: false,
  })
  return rows
}

/** What a (re)build does to an EXISTING row's `cancelled`:
 * true for a lost week's row; false for a row the generator itself cancelled
 * earlier (it still has the lost title) that is no longer lost; undefined
 * (leave it) for everything else, so a session an admin cancelled by hand
 * stays cancelled. */
export function cancelledUpdate(row: Pick<C25kSessionRow, 'lost'>, currentTitle: string | null | undefined): boolean | undefined {
  if (row.lost) return true
  if (currentTitle === C25K_LOST_TITLE) return false
  return undefined
}
