import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { C25K_SESSIONS, checkC25kRegistration } from '@/lib/c25kRegistration'
import { membersByEmail } from '@/lib/memberLookup'
import { sameName, tidyName } from '@/lib/memberPick'
import { sendWelcomeEmail } from '@/lib/welcomeEmail'

export async function POST(req: NextRequest) {
  try {
    const body = await req.json()

    const {
      firstName, lastName, email, mobile,
      emergencyName, emergencyPhone, emergencyRelationship,
      healthDeclaration, healthNotes, consentData,
      consentEmail, consentPhoto, consentMedical,
      cohort, c25kSession,
    } = body

    // Basic server-side validation
    if (!firstName || !lastName || !email || !emergencyName || !emergencyPhone || !emergencyRelationship) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 })
    }
    if (!consentData || !healthDeclaration) {
      return NextResponse.json({ error: 'Consent and health declaration required' }, { status: 400 })
    }

    const normalEmail = email.trim().toLowerCase()
    const db = supabaseAdmin()

    // The only cohort is c25k, and joining it hands out the WhatsApp invite:
    // refuse unless registration is open (and not full), whatever the form sent
    if (cohort && cohort !== 'c25k') {
      return NextResponse.json({ error: 'Unknown cohort' }, { status: 400 })
    }
    if (c25kSession && !C25K_SESSIONS.includes(c25kSession)) {
      return NextResponse.json({ error: 'Invalid session' }, { status: 400 })
    }
    if (cohort === 'c25k') {
      const refusal = await checkC25kRegistration()
      if (refusal) return NextResponse.json({ error: refusal }, { status: 409 })
    }

    // Check for existing registration before inserting - match on email + name
    // (email alone is not unique: family members may share an email address)
    const name = { first_name: tidyName(firstName), last_name: tidyName(lastName) }
    const onAddress = await membersByEmail<{ first_name: string; last_name: string }>(normalEmail, 'first_name, last_name')
    const existing = onAddress.some(m => sameName(m, name))

    if (existing) {
      // Already registered - fire an OTP so they can sign in, then tell the frontend
      await supabaseAdmin().auth.signInWithOtp({ email: normalEmail })
        .catch(() => {/* best-effort */})
      return NextResponse.json({ alreadyRegistered: true })
    }

    const { error } = await db.from('members').insert({
      first_name:               name.first_name,
      last_name:                name.last_name,
      email:                    normalEmail,
      mobile:                   mobile || null,
      emergency_name:           emergencyName,
      emergency_phone:          emergencyPhone,
      emergency_relationship:   emergencyRelationship,
      medical_info:             healthNotes || null,
      consent_data:             consentData,
      health_declaration:       healthDeclaration,
      email_opt_out:            !consentEmail,
      photo_consent:            !!consentPhoto,
      consent_medical:          !!consentMedical,
      cohort:                   cohort || null,
      c25k_session:             c25kSession || null,
    })

    if (error) {
      console.error('Supabase insert error:', error)
      return NextResponse.json({ error: 'Failed to save registration' }, { status: 500 })
    }

    // Create a confirmed auth user so subsequent signInWithOtp sends a code (not a confirmation email)
    await supabaseAdmin().auth.admin.createUser({
      email: normalEmail,
      email_confirm: true,
    }).catch(err => console.error('Auth user creation failed (may already exist):', err))

    // Send welcome email (fire and forget - don't block the response)
    sendWelcomeEmail({ firstName, email: normalEmail, cohort, c25kSession }).catch(err =>
      console.error('Welcome email failed:', err)
    )

    return NextResponse.json({ success: true })
  } catch (err) {
    console.error('Join API error:', err)
    return NextResponse.json({ error: 'Server error' }, { status: 500 })
  }
}
