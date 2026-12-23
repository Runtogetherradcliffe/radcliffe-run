import { redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'
import { membersByEmail } from '@/lib/memberLookup'
import { pickMember, sameName } from '@/lib/memberPick'
import Nav from '@/components/layout/Nav'
import Footer from '@/components/layout/Footer'
import ProfileClient from './ProfileClient'

export const metadata = { title: 'My profile - radcliffe.run' }

interface ProfileRow {
  first_name: string; last_name: string; email: string; mobile: string | null
  emergency_name: string; emergency_phone: string; emergency_relationship: string
  medical_info: string | null; status: string; created_at: string
  email_opt_out: boolean | null; photo_consent: boolean | null
  theme: string | null; font_size: string | null
}

export default async function ProfilePage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/signin')

  const rows = await membersByEmail<ProfileRow>(user.email!,
    'first_name, last_name, email, mobile, emergency_name, emergency_phone, emergency_relationship, medical_info, status, created_at, email_opt_out, photo_consent, theme, font_size')

  const member = pickMember(rows)
  if (!member) redirect('/join')

  // Anyone else registered on this address, so deleting can say who stays
  const others = rows.filter(r => !sameName(r, member)).map(r => `${r.first_name.trim()} ${r.last_name.trim()}`)

  const joinedDate = new Date(member.created_at).toLocaleDateString('en-GB', {
    day: 'numeric', month: 'long', year: 'numeric',
  })

  return (
    <>
      <Nav />
      <main style={{ maxWidth: 640, margin: '0 auto', padding: '48px 24px 80px', fontFamily: 'Inter, sans-serif' }}>

        <div style={{ marginBottom: 32 }}>
          <p style={{ fontSize: 'var(--text-xs)', fontWeight: 600, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--orange)', marginBottom: 8 }}>
            Your account
          </p>
          <h1 style={{ fontSize: 28, fontWeight: 800, letterSpacing: '-0.02em', color: 'var(--white)' }}>
            {member.first_name} {member.last_name}
          </h1>
          <p style={{ fontSize: 'var(--text-sm)', color: 'var(--muted)', marginTop: 6 }}>
            Member since {joinedDate} &middot;{' '}
            <span style={{
              fontSize: 'var(--text-xs)', fontWeight: 600, padding: '2px 8px', borderRadius: 4,
              background: member.status === 'active' ? 'var(--green-bg)' : 'var(--card-hi)',
              color: member.status === 'active' ? 'var(--green)' : 'var(--muted)',
              border: `1px solid ${member.status === 'active' ? 'var(--green)' : 'var(--border)'}`,
            }}>
              {member.status}
            </span>
          </p>
        </div>

        <ProfileClient others={others} member={{
          id:                      member.id,
          first_name:              member.first_name,
          last_name:               member.last_name,
          email:                   member.email,
          mobile:                  member.mobile,
          emergency_name:          member.emergency_name,
          emergency_phone:         member.emergency_phone,
          emergency_relationship:  member.emergency_relationship,
          medical_info:            member.medical_info,
          email_opt_out:           member.email_opt_out ?? false,
          photo_consent:           member.photo_consent ?? false,
          theme:                   member.theme ?? 'dark',
          font_size:               member.font_size ?? 'normal',
        }} />

      </main>
      <Footer />
    </>
  )
}
