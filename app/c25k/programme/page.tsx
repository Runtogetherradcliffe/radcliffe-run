import { notFound } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'
import { supabaseAdmin } from '@/lib/supabase'
import { membersByEmail } from '@/lib/memberLookup'
import { pickLeader, pickMember } from '@/lib/memberPick'
import Nav from '@/components/layout/Nav'
import ProgrammeClient from './ProgrammeClient'
import type { WeekOverrides } from '@/lib/c25kProgramme'
import Link from 'next/link'
import { c25kWhatsappUrl } from '@/lib/c25kWhatsapp'

// Rendered per request: the page reads the visitor's session and live settings.
// Without this, Next prerendered it at build time while C25K was switched off,
// and served that 404 even after C25K was switched on.
export const dynamic = 'force-dynamic'

export const metadata = {
  title: 'Programme - Couch to 5K - radcliffe.run',
  description: 'Your full week-by-week Couch to 5K session breakdown.',
}

export default async function ProgrammePage() {
  // C25K must be enabled
  const { data: settings } = await supabaseAdmin()
    .from('site_settings')
    .select('c25k_enabled, c25k_session_order, c25k_week_overrides, c25k_start_date, c25k_lost_week')
    .single()

  if (!settings?.c25k_enabled) notFound()

  const sessionOrder = (settings.c25k_session_order as Record<string, [number, number, number]> | null) ?? {}
  const startDate    = (settings.c25k_start_date as string | null) ?? null

  // Check auth
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  // Not signed in
  if (!user) {
    return (
      <>
        <Nav />
        <main style={{
          background: 'var(--bg)', minHeight: 'calc(100vh - 60px)',
          fontFamily: 'Inter, sans-serif', color: 'var(--white)',
          padding: 'clamp(48px, 8vw, 80px) clamp(20px, 5vw, 64px)',
        }}>
          <div style={{ maxWidth: 520 }}>
            <div style={{ marginBottom: 32 }}>
              <Link href="/c25k" style={{ fontSize: 'var(--text-sm)', color: '#f5a623', textDecoration: 'none' }}>← Back to Couch to 5K</Link>
            </div>
            <div style={{ fontSize: 40, marginBottom: 20 }}>🔒</div>
            <h1 style={{ fontSize: 'clamp(28px, 5vw, 40px)', fontWeight: 800, letterSpacing: '-0.03em', margin: '0 0 16px' }}>
              Sign in to view your programme
            </h1>
            <p style={{ fontSize: 'var(--text-md)', fontWeight: 300, color: 'var(--dim)', lineHeight: 1.7, margin: '0 0 32px' }}>
              The full session breakdown is only available to registered C25K runners.
              Use the link in your welcome email to sign in, or request a new sign-in link below.
            </p>
            <Link
              href="/signin?next=/c25k/programme"
              style={{
                display: 'inline-block',
                background: '#f5a623', color: '#0a0a0a',
                fontSize: 'var(--text-md)', fontWeight: 700, padding: '13px 28px',
                borderRadius: 10, textDecoration: 'none', letterSpacing: '-0.01em',
              }}
            >
              Sign in →
            </Link>
          </div>
        </main>
      </>
    )
  }

  // Signed in - look up their member record
  const active = (await membersByEmail<{ first_name: string; c25k_session: string | null; cohort: string | null }>(
    user.email!, 'first_name, c25k_session, cohort')).filter(m => m.status === 'active')
  const leader = pickLeader(active)
  const runner = pickMember(active.filter(m => m.cohort === 'c25k'))
  const member = leader ?? runner

  const isLeader  = !!leader
  const isC25K    = !!runner
  const canAccess = isLeader || isC25K

  if (!canAccess) {
    return (
      <>
        <Nav />
        <main style={{
          background: 'var(--bg)', minHeight: 'calc(100vh - 60px)',
          fontFamily: 'Inter, sans-serif', color: 'var(--white)',
          padding: 'clamp(48px, 8vw, 80px) clamp(20px, 5vw, 64px)',
        }}>
          <div style={{ maxWidth: 520 }}>
            <div style={{ marginBottom: 32 }}>
              <Link href="/c25k" style={{ fontSize: 'var(--text-sm)', color: '#f5a623', textDecoration: 'none' }}>← Back to Couch to 5K</Link>
            </div>
            <p style={{ fontSize: 'var(--text-md)', color: 'var(--dim)', lineHeight: 1.7 }}>
              This page is for registered Couch to 5K runners. If you think this is a mistake, reply to your welcome email and we&rsquo;ll sort it out.
            </p>
          </div>
        </main>
      </>
    )
  }

  return (
    <>
      <Nav />
      <main style={{
        background: 'var(--bg)', minHeight: 'calc(100vh - 60px)',
        fontFamily: 'Inter, sans-serif', color: 'var(--white)',
        padding: 'clamp(48px, 8vw, 80px) clamp(20px, 5vw, 64px)',
      }}>
        <div style={{ maxWidth: 760, margin: '0 auto' }}>
          <ProgrammeClient
            firstName={member!.first_name}
            session={member!.c25k_session ?? null}
            isLeader={isLeader}
            sessionOrder={sessionOrder}
            weekOverrides={(settings.c25k_week_overrides as WeekOverrides | null) ?? null}
            startDate={startDate}
            lostWeek={(settings.c25k_lost_week as number | null) ?? null}
            // Only reached when canAccess (cohort member or leader): the invite
            // never goes into the page for anyone else. See lib/c25kWhatsapp.ts.
            whatsappUrl={c25kWhatsappUrl()}
          />
        </div>
      </main>
    </>
  )
}
