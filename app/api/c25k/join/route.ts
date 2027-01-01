import { after, NextResponse } from 'next/server'
import { createClient } from '@/utils/supabase/server'
import { supabaseAdmin } from '@/lib/supabase'
import { membersByEmail } from '@/lib/memberLookup'
import { pickMember } from '@/lib/memberPick'
import { C25K_SESSIONS, checkC25kRegistration } from '@/lib/c25kRegistration'
import { sendWelcomeEmail } from '@/lib/welcomeEmail'

export async function POST(req: Request) {
  // Must be signed in
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user?.email) {
    return NextResponse.json({ error: 'Not signed in' }, { status: 401 })
  }

  const { session } = await req.json()
  if (!C25K_SESSIONS.includes(session)) {
    return NextResponse.json({ error: 'Invalid session' }, { status: 400 })
  }

  // Their active record. On a shared address, someone already in the cohort counts
  const active = (await membersByEmail<{
    cohort: string | null
    first_name: string
    email: string
    email_opt_out: boolean | null
  }>(user.email, 'cohort, first_name, email, email_opt_out'))
    .filter(m => m.status === 'active')
  const member = pickMember(active)

  if (!member) {
    return NextResponse.json({ error: 'No active registration found for this email' }, { status: 404 })
  }

  if (active.some(m => m.cohort === 'c25k')) {
    return NextResponse.json({ ok: true, alreadyJoined: true })
  }

  const refusal = await checkC25kRegistration()
  if (refusal) return NextResponse.json({ error: refusal }, { status: 409 })

  // Update their cohort and session preference. Only a row not already in the
  // cohort changes, so a double tap cannot send the email twice
  const { data: joined, error } = await supabaseAdmin()
    .from('members')
    .update({ cohort: 'c25k', c25k_session: session })
    .eq('id', member.id)
    .or('cohort.is.null,cohort.neq.c25k')
    .select('id')

  if (error) {
    console.error('[c25k/join] update error:', error)
    return NextResponse.json({ error: 'Failed to update registration' }, { status: 500 })
  }

  // The WhatsApp invite and app links, as a new registrant gets. Anyone opted
  // out of emails is skipped: the programme page they land on has the invite.
  // after() keeps the function alive for the send without holding up the page
  if (joined?.length && !member.email_opt_out) {
    after(() =>
      sendWelcomeEmail({
        firstName: member.first_name,
        email: member.email,
        cohort: 'c25k',
        c25kSession: session,
        existingMember: true,
      }).catch(err => console.error('[c25k/join] email failed:', err))
    )
  }

  return NextResponse.json({ ok: true })
}
