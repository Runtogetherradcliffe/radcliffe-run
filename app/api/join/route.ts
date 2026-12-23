import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { sendBrevoEmail } from '@/lib/brevo'
import { ANDROID_APP_URL, IOS_APP_URL } from '@/lib/appStores'
import { c25kWhatsappUrl } from '@/lib/c25kWhatsapp'
import { C25K_SESSIONS, checkC25kRegistration } from '@/lib/c25kRegistration'
import { membersByEmail } from '@/lib/memberLookup'
import { sameName, tidyName } from '@/lib/memberPick'

const DAYS   = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday']
const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December']

function fmtDate(iso: string) {
  const d = new Date(iso + 'T00:00:00')
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`
}

function escapeHtml(str: string) {
  return str.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;')
}

async function sendWelcomeEmail(firstName: string, email: string, cohort?: string, c25kSession?: string) {
  const apiKey = process.env.BREVO_API_KEY
  const from   = process.env.EMAIL_FROM
  const fromName = process.env.EMAIL_FROM_NAME ?? 'Run Together Radcliffe'
  const siteUrl  = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://www.radcliffe.run'
  if (!apiKey || !from) return

  // Fetch next upcoming run
  const today = new Date().toISOString().split('T')[0]
  const { data: run } = await supabaseAdmin()
    .from('runs')
    .select('title, date, meeting_point')
    .eq('run_type', 'regular')
    .eq('cancelled', false)
    .gte('date', today)
    .order('date', { ascending: true })
    .limit(1)
    .single()

  const isC25K = cohort === 'c25k'
  const sessionText = c25kSession === 'tuesday' ? 'Tuesday evenings'
    : c25kSession === 'thursday' ? 'Thursday evenings'
    : 'Tuesday and Thursday evenings'

  const introText = isC25K
    ? `You&rsquo;re signed up for our Couch to 5K programme. Sessions run on ${sessionText} at 7pm. Come in comfortable clothes and trainers. From autumn to spring you also need hi-vis and/or a light, as it&rsquo;s dark at 7pm.`
    : `You&rsquo;re now registered with Run Together Radcliffe. We meet every Thursday at 7pm, no need to book, just turn up.`

  const introPlain = isC25K
    ? `You're signed up for our Couch to 5K programme. Sessions run on ${sessionText} at 7pm. Come in comfortable clothes and trainers. From autumn to spring you also need hi-vis and/or a light, as it's dark at 7pm.`
    : `You're now registered with Run Together Radcliffe. We meet every Thursday at 7pm, no need to book, just turn up.`

  const c25kProgrammeBlock = isC25K ? `
    <tr><td style="padding:0 0 24px">
      <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8f8f8;border-radius:8px;border-left:4px solid #f5a623">
        <tr><td style="padding:16px 20px">
          <p style="margin:0 0 6px;font-size:11px;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;color:#f5a623">Your programme</p>
          <p style="margin:0 0 12px;font-size:14px;color:#444;line-height:1.6">View your full week-by-week session breakdown - including which run to do on Tuesdays, Thursdays, and your solo session. Log in with this email address to access it.</p>
          <a href="${siteUrl}/c25k/programme" style="display:inline-block;background:#f5a623;color:#0a0a0a;font-size:13px;font-weight:700;padding:10px 20px;border-radius:6px;text-decoration:none">View your programme &rarr;</a>
        </td></tr>
      </table>
    </td></tr>` : ''

  // The cohort's WhatsApp group (Dec 2026). The invite link lives ONLY in the
  // server env var C25K_WHATSAPP_URL, never in code or site_settings: this repo
  // is public and site_settings is anon-readable, and anyone holding the link
  // can join and see members' phone numbers. Unset = no block. Change it in
  // Vercel for each new cohort, then redeploy (env changes need a new deployment).
  const whatsappUrl = isC25K ? c25kWhatsappUrl() : null
  const whatsappBlock = whatsappUrl ? `
    <tr><td style="padding:0 0 24px">
      <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8f8f8;border-radius:8px;border-left:4px solid #25d366">
        <tr><td style="padding:16px 20px">
          <p style="margin:0 0 6px;font-size:11px;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;color:#1a9e4b">Cohort WhatsApp group</p>
          <p style="margin:0 0 12px;font-size:14px;color:#444;line-height:1.6">Meet the rest of the group and the leaders, ask questions and get updates. Please keep the link to yourself.</p>
          <a href="${whatsappUrl}" style="display:inline-block;background:#25d366;color:#0a0a0a;font-size:13px;font-weight:700;padding:10px 20px;border-radius:6px;text-decoration:none">Join the WhatsApp group &rarr;</a>
        </td></tr>
      </table>
    </td></tr>` : ''

  const runBlock = run && !isC25K ? `
    <tr><td style="padding:0 0 24px">
      <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8f8f8;border-radius:8px;border-left:4px solid #f5a623">
        <tr><td style="padding:16px 20px">
          <p style="margin:0 0 4px;font-size:11px;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;color:#f5a623">Next run</p>
          <p style="margin:0 0 8px;font-size:17px;font-weight:700;color:#111">${escapeHtml(run.title)}</p>
          <p style="margin:0;font-size:13px;color:#555">${fmtDate(run.date)} &middot; 7:00pm &middot; ${escapeHtml(run.meeting_point)}</p>
        </td></tr>
      </table>
    </td></tr>` : ''

  // The app, for everyone: C25K members get their programme tab there too.
  const appLine = isC25K
    ? 'Your C25K programme, session reminders and any cancellations, on your phone.'
    : 'This week&rsquo;s run, route maps, reminders and any cancellations, on your phone.'
  const appLinePlain = isC25K
    ? 'Your C25K programme, session reminders and any cancellations, on your phone.'
    : "This week's run, route maps, reminders and any cancellations, on your phone."
  const appBlock = `
    <tr><td style="padding:0 0 24px">
      <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8f8f8;border-radius:8px;border-left:4px solid #f5a623">
        <tr><td style="padding:16px 20px">
          <p style="margin:0 0 6px;font-size:11px;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;color:#f5a623">Get the RTR app</p>
          <p style="margin:0 0 12px;font-size:14px;color:#444;line-height:1.6">${appLine} Sign in with this email address.</p>
          <a href="${IOS_APP_URL}" style="display:inline-block;background:#0a0a0a;color:#ffffff;font-size:13px;font-weight:700;padding:10px 18px;border-radius:6px;text-decoration:none;margin:0 8px 8px 0">App Store</a>
          <a href="${ANDROID_APP_URL}" style="display:inline-block;background:#0a0a0a;color:#ffffff;font-size:13px;font-weight:700;padding:10px 18px;border-radius:6px;text-decoration:none;margin:0 0 8px 0">Google Play</a>
        </td></tr>
      </table>
    </td></tr>`

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body style="margin:0;padding:0;background:#f0f0f0;font-family:Inter,Arial,sans-serif">
  <table width="100%" cellpadding="0" cellspacing="0"><tr><td style="padding:40px 20px">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#fff;border-radius:12px;overflow:hidden">
    <tr><td style="background:#0a0a0a;padding:24px 32px">
      <p style="margin:0;font-size:20px;font-weight:700;color:#fff">radcliffe.<span style="color:#f5a623">run</span></p>
    </td></tr>
    <tr><td style="padding:32px">
      <table width="100%" cellpadding="0" cellspacing="0">
        <tr><td style="padding:0 0 20px">
          <h1 style="margin:0;font-size:24px;font-weight:800;color:#111">Welcome, ${escapeHtml(firstName)}! 💜</h1>
        </td></tr>
        <tr><td style="padding:0 0 20px">
          <p style="margin:0;font-size:15px;color:#444;line-height:1.7">${introText}</p>
        </td></tr>
        ${c25kProgrammeBlock}
        ${whatsappBlock}
        ${runBlock}
        ${appBlock}
        <tr><td style="padding:0 0 24px;text-align:center">
          <a href="${siteUrl}/signin" style="display:inline-block;background:#f5a623;color:#0a0a0a;font-size:14px;font-weight:700;padding:12px 28px;border-radius:8px;text-decoration:none">Sign in to your profile</a>
        </td></tr>
        <tr><td style="padding:16px 0 0;border-top:1px solid #eee">
          <p style="margin:0;font-size:12px;color:#999;line-height:1.6">Run Together Radcliffe &middot; Radcliffe Market, Blackburn Street, M26 1PN<br>Questions? Reply to this email.</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
  </td></tr></table></body></html>`

  const text = `Welcome to Run Together Radcliffe, ${firstName}!\n\n${introPlain}\n\n${isC25K ? `View your full programme at: ${siteUrl}/c25k/programme\n\n` : ''}${whatsappUrl ? `Join the cohort WhatsApp group (please keep the link to yourself): ${whatsappUrl}\n\n` : ''}${run && !isC25K ? `Next run: ${run.title} on ${fmtDate(run.date)} at 7pm, ${run.meeting_point}\n\n` : ''}Get the RTR app: ${appLinePlain} Sign in with this email address.\nApp Store: ${IOS_APP_URL}\nGoogle Play: ${ANDROID_APP_URL}\n\nSign in to your profile: ${siteUrl}/signin\n\nRun Together Radcliffe · Radcliffe Market, Blackburn Street, M26 1PN`

  await sendBrevoEmail({
    sender:      { name: fromName, email: from },
    to:          [{ email, name: firstName }],
    subject:     `Welcome to Run Together Radcliffe, ${firstName}!`,
    htmlContent: html,
    textContent: text,
  })
}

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
    sendWelcomeEmail(firstName, normalEmail, cohort, c25kSession).catch(err =>
      console.error('Welcome email failed:', err)
    )

    return NextResponse.json({ success: true })
  } catch (err) {
    console.error('Join API error:', err)
    return NextResponse.json({ error: 'Server error' }, { status: 500 })
  }
}
