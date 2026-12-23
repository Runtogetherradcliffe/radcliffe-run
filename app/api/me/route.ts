import { createClient } from '@/utils/supabase/server'
import { membersByEmail } from '@/lib/memberLookup'
import { pickLeader } from '@/lib/memberPick'
import { NextResponse } from 'next/server'

const ADMIN_EMAILS = (process.env.ADMIN_EMAILS ?? '')
  .split(',').map(e => e.trim().toLowerCase()).filter(Boolean)
const FALLBACK_ADMINS = ['paul.j.cox@gmail.com', 'pjcox@fastmail.fm', 'runtogetherradcliffe@gmail.com']

export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user?.email) {
    return NextResponse.json({ isLeader: false, isAdmin: false, isC25K: false })
  }

  const adminList = ADMIN_EMAILS.length > 0 ? ADMIN_EMAILS : FALLBACK_ADMINS
  const isAdmin = adminList.includes(user.email.toLowerCase())

  const active = (await membersByEmail<{ cohort: string | null }>(user.email, 'cohort'))
    .filter(m => m.status === 'active')

  return NextResponse.json({
    isLeader: !!pickLeader(active),
    isAdmin,
    isC25K: active.some(m => m.cohort === 'c25k'),
  })
}
