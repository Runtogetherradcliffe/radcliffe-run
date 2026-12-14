'use client'

import Link from 'next/link'
import { effectiveProgramme, scheduleProgramme, type ScheduledWeek, type SessionOrder, type WeekOverrides } from '@/lib/c25kProgramme'

/* ── Programme data ─────────────────────────────────────────────────────── */


const SESSION_COLOURS: Record<string, string> = {
  'Tuesday group':  '#4a9eff',
  'Thursday group': '#f5a623',
  'Solo run':       '#4caf76',
  'Graduation run': '#c084fc',
  'All sessions':   '#888',
}

/* ── Date helpers ───────────────────────────────────────────────────────── */

function addDays(base: Date, days: number): Date {
  return new Date(base.getTime() + days * 86_400_000)
}

function fmt(d: Date): string {
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
}

// Returns [tuesdayDate, thursdayDate, saturdayDate] for a given week number (1-based)
function weekDates(startDate: string, weekN: number): [Date, Date, Date] {
  const base   = new Date(startDate + 'T00:00:00')
  const offset = (weekN - 1) * 7
  return [
    addDays(base, offset),         // Tuesday
    addDays(base, offset + 2),     // Thursday
    addDays(base, offset + 4),     // Saturday
  ]
}

/* ── Week row ── */
function WeekRow({ week, startDate }: { week: ScheduledWeek; startDate: string | null }) {
  const varies = week.sessions.length > 1

  return (
    <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 14, overflow: 'hidden' }}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '16px 20px', borderBottom: '1px solid var(--border)' }}>
        <span style={{
          fontSize: 10, fontWeight: 700, letterSpacing: '0.1em', textTransform: 'uppercase',
          color: '#0a0a0a', background: '#f5a623', padding: '3px 10px', borderRadius: 99,
        }}>
          W{String(week.shown).padStart(2, '0')}
        </span>
        <span style={{ fontSize: 'var(--text-md)', fontWeight: 700, letterSpacing: '-0.01em' }}>{week.title}</span>
        {varies && (
          <span style={{
            marginLeft: 'auto', fontSize: 10, fontWeight: 600, letterSpacing: '0.05em', textTransform: 'uppercase',
            color: 'var(--dim)', background: 'var(--card-hi)', border: '1px solid #333', padding: '3px 8px', borderRadius: 99,
          }}>
            sessions vary
          </span>
        )}
      </div>

      {/* Sessions */}
      {week.sessions.map((s, i) => {
        let dateDisplay: string | null = null
        if (startDate) {
          const [tue, thu, sat] = weekDates(startDate, week.calWeek)
          if (s.isSpecial) {
            dateDisplay = fmt(sat)
          } else if (s.label === 'All sessions') {
            dateDisplay = `${fmt(tue)} & ${fmt(thu)}`
          } else if (s.label === 'Tuesday group') {
            dateDisplay = fmt(tue)
          } else if (s.label === 'Thursday group') {
            dateDisplay = fmt(thu)
          }
          // Solo run: no fixed date - dateDisplay stays null
        }

        return (
          <div key={s.label} style={{
            display: 'grid', gridTemplateColumns: '1fr auto',
            gap: 12, padding: '14px 20px',
            borderBottom: i < week.sessions.length - 1 ? '1px solid #161616' : 'none',
          }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                <span style={{ fontSize: 'var(--text-xs)', fontWeight: 600, letterSpacing: '0.04em', color: SESSION_COLOURS[s.label] ?? '#888' }}>
                  {s.label}
                </span>
                {dateDisplay && (
                  <span style={{ fontSize: 'var(--text-xs)', fontWeight: 400, color: 'var(--faint)' }}>· {dateDisplay}</span>
                )}
              </div>
              <span style={{ fontSize: 'var(--text-sm)', fontWeight: 300, color: s.isSpecial ? '#c084fc' : 'var(--dim)', lineHeight: 1.5 }}>
                {s.intervals}
              </span>
            </div>
            <span style={{ fontSize: 'var(--text-xs)', fontWeight: 600, color: 'var(--muted)', textAlign: 'right', whiteSpace: 'nowrap', paddingTop: 20 }}>
              {s.totalRun}
            </span>
          </div>
        )
      })}

      {/* Warm-up note */}
      <div style={{ padding: '8px 20px 12px', borderTop: '1px solid #161616' }}>
        <p style={{ fontSize: 'var(--text-xs)', fontWeight: 300, color: 'var(--muted)', margin: 0 }}>
          {week.sessions.some(x => x.isSpecial)
            ? 'Group sessions: + 5 min warm-up walk · 5 min cool-down walk'
            : '+ 5 min warm-up walk · 5 min cool-down walk'}
        </p>
      </div>
    </div>
  )
}

/* ── The cancelled week (a lost week, Dec 2026) ── */
function LostWeekRow({ startDate, calWeek }: { startDate: string | null; calWeek: number }) {
  const when = startDate ? (() => { const [tue, thu] = weekDates(startDate, calWeek); return `${fmt(tue)} & ${fmt(thu)}` })() : null
  return (
    <div style={{ background: 'var(--card)', border: '1px dashed var(--border-2)', borderRadius: 14, padding: '14px 20px' }}>
      <span style={{ fontSize: 'var(--text-sm)', fontWeight: 600, color: 'var(--muted)' }}>No sessions{when ? ` · ${when}` : ''}</span>
      <p style={{ fontSize: 'var(--text-xs)', fontWeight: 300, color: 'var(--muted)', margin: '4px 0 0', lineHeight: 1.5 }}>
        Called off. The programme carries on the week after as the 9-week plan.
      </p>
    </div>
  )
}

/* ── Main component ─────────────────────────────────────────────────────── */

type Props = {
  firstName: string
  /** The cohort WhatsApp invite. Passed ONLY for signed-in cohort members and
   * leaders (page.tsx) from the server env var; null hides the box. */
  whatsappUrl?: string | null
  session: string | null
  isLeader: boolean
  sessionOrder: SessionOrder
  weekOverrides: WeekOverrides | null
  startDate: string | null
  lostWeek: number | null
}

export default function ProgrammeClient({ firstName, session, isLeader, sessionOrder, weekOverrides, startDate, lostWeek, whatsappUrl }: Props) {
  const sessionLabel = session === 'tuesday'  ? 'Tuesdays'
    : session === 'thursday' ? 'Thursdays'
    : 'Tuesdays and Thursdays'

  const programme = scheduleProgramme(effectiveProgramme(sessionOrder, weekOverrides), lostWeek)
  const weekCount = programme.length
  // A lost week moves the varied weeks (6 and 7) to 5 and 6 in the 9-week plan.
  const variedWeeks = programme.filter(w => w.n === 6 || w.n === 7).map(w => w.shown).join(' and ')
  const lostCal = programme.length < 10
    ? Array.from({ length: 10 }, (_, i) => i + 1).find(c => !programme.some(w => w.calWeek === c)) ?? null
    : null

  return (
    <div>
      <div style={{ marginBottom: 40 }}>
        <Link href="/c25k" style={{ fontSize: 'var(--text-sm)', color: '#f5a623', textDecoration: 'none' }}>← Back to Couch to 5K</Link>
      </div>

      <div style={{ marginBottom: 48 }}>
        {isLeader ? (
          <>
            <div style={{
              display: 'inline-flex', alignItems: 'center', gap: 8,
              background: 'rgba(245,166,35,0.1)', border: '1px solid rgba(245,166,35,0.25)',
              borderRadius: 99, padding: '5px 12px', marginBottom: 20,
            }}>
              <span style={{ fontSize: 'var(--text-xs)', fontWeight: 600, letterSpacing: '0.08em', textTransform: 'uppercase', color: '#f5a623' }}>
                Run leader view
              </span>
            </div>
            <h1 style={{ fontSize: 'clamp(32px, 6vw, 52px)', fontWeight: 800, letterSpacing: '-0.04em', lineHeight: 1.05, margin: '0 0 16px' }}>
              Full programme - {firstName}
            </h1>
            <p style={{ fontSize: 'var(--text-md)', fontWeight: 300, color: 'var(--dim)', lineHeight: 1.7, margin: 0 }}>
              Leader view of all {weekCount} weeks. Weeks {variedWeeks} show the runs set in admin Settings.
              {startDate && ' Dates are shown based on the configured start date.'}
            </p>
          </>
        ) : (
          <>
            <p style={{ fontSize: 'var(--text-sm)', fontWeight: 500, color: '#f5a623', margin: '0 0 16px' }}>Welcome back, {firstName} 👋</p>
            <h1 style={{ fontSize: 'clamp(32px, 6vw, 52px)', fontWeight: 800, letterSpacing: '-0.04em', lineHeight: 1.05, margin: '0 0 16px' }}>
              Your {weekCount}-week programme
            </h1>
            <p style={{ fontSize: 'var(--text-md)', fontWeight: 300, color: 'var(--dim)', lineHeight: 1.7, margin: '0 0 8px' }}>
              You&rsquo;re signed up for <strong style={{ color: 'var(--dim)' }}>{sessionLabel}</strong>.
              Every session begins with a 5-minute warm-up walk and ends with a 5-minute cool-down.
            </p>
            <p style={{ fontSize: 'var(--text-base)', fontWeight: 300, color: 'var(--muted)', lineHeight: 1.7, margin: 0 }}>
              Weeks {variedWeeks} have a different workout each session - check which one applies to your day that week.
            </p>
          </>
        )}
      </div>

      {whatsappUrl && (
        <div style={{ marginBottom: 36, padding: '16px 20px', background: 'var(--green-bg)', border: '1px solid var(--border)', borderLeft: '3px solid var(--green)', borderRadius: 12, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 16, justifyContent: 'space-between' }}>
          <div style={{ flex: '1 1 260px' }}>
            <p style={{ fontSize: 'var(--text-xs)', fontWeight: 600, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--green)', margin: '0 0 6px' }}>Cohort WhatsApp group</p>
            <p style={{ fontSize: 'var(--text-sm)', fontWeight: 300, color: 'var(--dim)', lineHeight: 1.6, margin: 0 }}>
              Meet the rest of the group and the leaders, ask questions and get updates. Please keep the link to yourself.
            </p>
          </div>
          <a href={whatsappUrl} target="_blank" rel="noopener noreferrer" style={{ display: 'inline-block', background: 'var(--green)', color: 'var(--bg)', fontSize: 'var(--text-sm)', fontWeight: 700, padding: '10px 18px', borderRadius: 8, textDecoration: 'none', whiteSpace: 'nowrap' }}>
            Join the WhatsApp group &rarr;
          </a>
        </div>
      )}

      {/* Legend */}
      <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap', marginBottom: 28 }}>
        {[
          { label: 'Tuesday group',  colour: '#4a9eff' },
          { label: 'Thursday group', colour: '#f5a623' },
          { label: 'Solo run',       colour: '#4caf76' },
          { label: 'Graduation run', colour: '#c084fc' },
        ].map(({ label, colour }) => (
          <div key={label} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <div style={{ width: 8, height: 8, borderRadius: '50%', background: colour }} />
            <span style={{ fontSize: 12, color: 'var(--dim)', fontWeight: 300 }}>{label}</span>
          </div>
        ))}
      </div>

      {/* Programme rows */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {programme.map(w => (
          <div key={w.n} style={{ display: 'contents' }}>
            {lostCal !== null && w.calWeek === lostCal + 1 && <LostWeekRow startDate={startDate} calWeek={lostCal} />}
            <WeekRow week={w} startDate={startDate} />
          </div>
        ))}
      </div>

      <div style={{ marginTop: 32, padding: '16px 20px', background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 12 }}>
        <p style={{ fontSize: 'var(--text-sm)', fontWeight: 300, color: 'var(--muted)', margin: 0, lineHeight: 1.6 }}>
          <strong style={{ color: 'var(--dim)' }}>Can&rsquo;t make a session?</strong>{' '}
          No problem - just come along to the next one. The leaders will help you pick up where the group is, and there is an extra week built into the programme to help you catch up.
        </p>
      </div>
    </div>
  )
}
