import { NextResponse } from 'next/server'
import { createClient } from '@/utils/supabase/server'
import { supabaseAdmin } from '@/lib/supabase'
import { membersByEmail } from '@/lib/memberLookup'
import { pickMember } from '@/lib/memberPick'
import { C25K_SESSIONS, checkC25kRegistration } from '@/lib/c25kRegistration'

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
  const active = (await membersByEmail<{ cohort: string | null }>(user.email, 'cohort'))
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

  // Update their cohort and session preference
  const { error } = await supabaseAdmin()
    .from('members')
    .update({ cohort: 'c25k', c25k_session: session })
    .eq('id', member.id)

  if (error) {
    console.error('[c25k/join] update error:', error)
    return NextResponse.json({ error: 'Failed to update registration' }, { status: 500 })
  }

  return NextResponse.json({ ok: true })
}
