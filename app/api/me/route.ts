import { createClient } from '@/utils/supabase/server'
import { isAdminEmail } from '@/lib/adminEmails'
import { membersByEmail } from '@/lib/memberLookup'
import { pickLeader } from '@/lib/memberPick'
import { NextResponse } from 'next/server'

export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user?.email) {
    return NextResponse.json({ isLeader: false, isAdmin: false, isC25K: false })
  }

  const isAdmin = isAdminEmail(user.email)

  const active = (await membersByEmail<{ cohort: string | null }>(user.email, 'cohort'))
    .filter(m => m.status === 'active')

  return NextResponse.json({
    isLeader: !!pickLeader(active),
    isAdmin,
    isC25K: active.some(m => m.cohort === 'c25k'),
  })
}
