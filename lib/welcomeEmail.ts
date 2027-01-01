import { supabaseAdmin } from '@/lib/supabase'
import { sendBrevoEmail } from '@/lib/brevo'
import { ANDROID_APP_URL, IOS_APP_URL } from '@/lib/appStores'
import { c25kWhatsappUrl } from '@/lib/c25kWhatsapp'

const DAYS   = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday']
const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December']

function fmtDate(iso: string) {
  const d = new Date(iso + 'T00:00:00')
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`
}

function escapeHtml(str: string) {
  return str.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;')
}

export interface WelcomeEmailInput {
  firstName: string
  cohort?: string | null
  c25kSession?: string | null
  /** True when someone already in the club joins the C25K cohort: same email,
   * worded as joining the programme rather than the club. */
  existingMember?: boolean
}

interface WelcomeEmailContext {
  siteUrl: string
  whatsappUrl: string | null
  run: { title: string; date: string; meeting_point: string } | null
}

/** The email's words and layout. Pure, so tests can read exactly what goes out. */
export function buildWelcomeEmail(
  { firstName, cohort, c25kSession, existingMember = false }: WelcomeEmailInput,
  { siteUrl, whatsappUrl: inviteUrl, run }: WelcomeEmailContext,
) {
  const isC25K = cohort === 'c25k'
  const heading = existingMember ? `You&rsquo;re in, ${escapeHtml(firstName)}!` : `Welcome, ${escapeHtml(firstName)}!`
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
  const whatsappUrl = isC25K ? inviteUrl : null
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
          <h1 style="margin:0;font-size:24px;font-weight:800;color:#111">${heading} 💜</h1>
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

  const text = `${existingMember ? `You're in, ${firstName}!` : `Welcome to Run Together Radcliffe, ${firstName}!`}\n\n${introPlain}\n\n${isC25K ? `View your full programme at: ${siteUrl}/c25k/programme\n\n` : ''}${whatsappUrl ? `Join the cohort WhatsApp group (please keep the link to yourself): ${whatsappUrl}\n\n` : ''}${run && !isC25K ? `Next run: ${run.title} on ${fmtDate(run.date)} at 7pm, ${run.meeting_point}\n\n` : ''}Get the RTR app: ${appLinePlain} Sign in with this email address.\nApp Store: ${IOS_APP_URL}\nGoogle Play: ${ANDROID_APP_URL}\n\nSign in to your profile: ${siteUrl}/signin\n\nRun Together Radcliffe · Radcliffe Market, Blackburn Street, M26 1PN`

  const subject = existingMember
    ? `You're on the Couch to 5K programme, ${firstName}!`
    : `Welcome to Run Together Radcliffe, ${firstName}!`

  return { subject, html, text }
}

/**
 * Sent when someone registers (/api/join), and when an existing member joins
 * the C25K cohort (/api/c25k/join).
 */
export async function sendWelcomeEmail({ email, ...input }: WelcomeEmailInput & { email: string }) {
  const from     = process.env.EMAIL_FROM
  const fromName = process.env.EMAIL_FROM_NAME ?? 'Run Together Radcliffe'
  const siteUrl  = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://www.radcliffe.run'
  if (!process.env.BREVO_API_KEY || !from) return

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

  const { subject, html, text } = buildWelcomeEmail(input, { siteUrl, whatsappUrl: c25kWhatsappUrl(), run })

  const result = await sendBrevoEmail({
    sender:      { name: fromName, email: from },
    to:          [{ email, name: input.firstName }],
    subject,
    htmlContent: html,
    textContent: text,
  })
  // sendBrevoEmail never throws, so a refused send is otherwise invisible
  if (!result.ok) console.error('Welcome email not accepted by Brevo:', result.status, result.error)
}
