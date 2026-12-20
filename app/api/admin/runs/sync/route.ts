import { requireAdmin } from '@/lib/admin'
import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { resolveMapCoords } from '@/lib/mapLink'
import { isNoRunTitle, syncCancelledUpdate } from '@/lib/noRun'
import { defaultHasJeffing } from '@/lib/jeffing'

/* ── Sheet URLs ── */
const THURSDAY_SHEET =
  'https://docs.google.com/spreadsheets/d/1ncT1NCbSnFsAokyFBkMWBVsk7yrJTiUfG0iBRxyUCTw/export?format=csv'

const SOCIAL_SHEET =
  'https://docs.google.com/spreadsheets/d/19_174EJY0Vlr4syA7m5RDWzeQb94n15OCHHLMA0uDYo/export?format=csv'

/* ── Thursday sheet columns ── */
const TC = {
  date: 0, r1Name: 2, r1Terrain: 4, r1Distance: 5,
  r1StravaUrl: 7,  // "Route 1 - Route Link (Source URL)"
  r2Name: 12, r2Terrain: 14, r2Distance: 15,
  r2StravaUrl: 17, // "Route 2 - Route Link (Source URL)"
  notes: 22, meetingMapUrl: 33,
  r1RtrPage: 34, // AI - "8k RTR page" - maps to r1Name
  r2RtrPage: 35, // AJ - "5k RTR page" - maps to r2Name
  eventId: 28,   // AC - Google Calendar Event ID (stable across title/route changes)
}

/* ── Social sheet columns ── */
const SC = {
  date: 0, title: 1, startTime: 2, endTime: 3, location: 4, routeUrl: 5,
  distance: 6, notes: 7, cancelled: 8,
  eventId: 9,    // Google Calendar Event ID
  mapUrl: 10,    // K - "Map link" - Google Maps share link for the meeting point
}

/* ── Helpers ── */
function parseCSV(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') { field += '"'; i++ }
      else inQuotes = !inQuotes
    } else if (ch === ',' && !inQuotes) {
      row.push(field); field = ''
    } else if ((ch === '\n' || ch === '\r') && !inQuotes) {
      row.push(field); field = ''
      if (row.some(c => c)) rows.push(row)
      row = []
      if (ch === '\r' && text[i + 1] === '\n') i++
    } else {
      field += ch
    }
  }
  if (field || row.length) { row.push(field); if (row.some(c => c)) rows.push(row) }
  return rows
}

const MONTHS: Record<string, string> = {
  january: '01', february: '02', march: '03', april: '04',
  may: '05', june: '06', july: '07', august: '08',
  september: '09', october: '10', november: '11', december: '12',
}

/** Parse flexible date strings → YYYY-MM-DD, or null */
function parseDate(raw: string): string | null {
  raw = raw.trim()

  // Already ISO: "2025-08-21 00:00:00" or "2025-08-21"
  const isoMatch = raw.match(/^(\d{4}-\d{2}-\d{2})/)
  if (isoMatch) return isoMatch[1]

  // "Monday, 6 April 2026" or "Saturday 14 March 2026" or "Sunday 19 July 26"
  const namedMatch = raw.match(/(?:\w+,?\s+)?(\d{1,2})\s+(\w+)\s+(\d{2,4})/)
  if (namedMatch) {
    const day   = namedMatch[1].padStart(2, '0')
    const month = MONTHS[namedMatch[2].toLowerCase()]
    let year    = namedMatch[3]
    if (year.length === 2) year = '20' + year
    if (!month) return null
    return `${year}-${month}-${day}`
  }

  return null
}

function extractMeetingPoint(notes: string): string {
  const m = notes.match(/Meeting:\s*([^|]+)/i)
  return m ? m[1].trim() : 'Radcliffe Market, Blackburn Street, M26 1PN'
}

function extractNotes(notes: string): string | null {
  const cleaned = notes.split('|').map(s => s.trim())
    .filter(s => s && !s.match(/^Meeting:/i)).join(' · ')
  return cleaned || null
}

function extractSlug(url: string): string | null {
  if (!url) return null
  const hash = url.split('#')[1]
  return hash ?? null
}

function normalise(t: string): 'road' | 'trail' | 'mixed' | null {
  const l = t.toLowerCase().trim()
  if (l === 'road')  return 'road'
  if (l === 'trail') return 'trail'
  if (l === 'mixed') return 'mixed'
  return null
}

/** "10:30" | "9:00" | "09:00:00" -> "10:30:00"; anything else -> null */
export function parseTime(raw: string): string | null {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(raw.trim())
  if (!m) return null
  const h = Number(m[1]), min = Number(m[2])
  if (h > 23 || min > 59) return null
  return `${String(h).padStart(2, '0')}:${m[2]}:${m[3] ?? '00'}`
}

function parseDistance(s: string): number | null {
  if (!s) return null
  const n = parseFloat(s.replace(/[^\d.]/g, ''))
  return isNaN(n) ? null : n
}

type RunRow = {
  date: string
  title: string
  /** NULL means the club convention applies - see supabase-migration-run-times.sql */
  start_time: string | null
  end_time: string | null
  description: string | null
  terrain: 'road' | 'trail' | 'mixed' | null
  distance_km: number | null
  route_slug: string | null
  strava_url: string | null
  meeting_point: string
  meeting_map_url: string | null
  meeting_lat: number | null
  meeting_lng: number | null
  leader_name: null
  cancelled: boolean
  on_tour: boolean
  has_jeffing: boolean
  run_type: string
  google_event_id: string | null
}

async function fetchCSV(url: string): Promise<string[][]> {
  const res = await fetch(url, { next: { revalidate: 0 } })
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`)
  return parseCSV(await res.text())
}

/* ── Parse Thursday sheet ── */
function parseThursdayRows(rows: string[][]): RunRow[] {
  const out: RunRow[] = []
  for (const row of rows.slice(1)) {
    const date = parseDate(row[TC.date] ?? '')
    if (!date) continue

    const r1Name    = (row[TC.r1Name]     ?? '').trim()
    const r1Terrain = (row[TC.r1Terrain]  ?? '').trim()
    const r1Dist    = (row[TC.r1Distance] ?? '').trim()
    const r2Name    = (row[TC.r2Name]     ?? '').trim()
    const r2Terrain = (row[TC.r2Terrain]  ?? '').trim()
    const r2Dist    = (row[TC.r2Distance] ?? '').trim()
    const notes     = (row[TC.notes]      ?? '').trim()
    const r1Page      = (row[TC.r1RtrPage]   ?? '').trim()
    const r2Page      = (row[TC.r2RtrPage]   ?? '').trim()
    const r1StravaUrl = (row[TC.r1StravaUrl] ?? '').trim() || null
    const r2StravaUrl = (row[TC.r2StravaUrl] ?? '').trim() || null
    const mapUrl      = (row[TC.meetingMapUrl] ?? '').trim()
    const eventId   = (row[TC.eventId]    ?? '').trim()
    const onTour    = /RTR on tour/i.test(notes)

    if (!r1Name && !r2Name) continue

    const meetingPoint = extractMeetingPoint(notes)
    const notesText    = extractNotes(notes)
    // A week off is written as "No run" in the route name(s): store it
    // cancelled so nothing treats it as a run (lib/noRun.ts).
    const noRun = [r1Name, r2Name].filter(Boolean).every(isNoRunTitle)
    const sharedBase = {
      meeting_point:   meetingPoint,
      meeting_map_url: mapUrl || null,
      meeting_lat:     null as number | null,
      meeting_lng:     null as number | null,
      leader_name:     null,
      cancelled:       noRun,
      on_tour:         onTour,
      has_jeffing:     false,
      run_type:        'regular',
      description:     notesText,
      // The Thursday sheet has no time column: NULL = the club convention (7pm).
      start_time:      null,
      end_time:        null,
    }

    // Route 1 (shorter / primary route)
    if (r1Name) {
      out.push({
        ...sharedBase,
        date,
        title:            r1Name,
        terrain:          normalise(r1Terrain),
        distance_km:      parseDistance(r1Dist),
        // Set on insert only (not in the UPDATE list): see lib/jeffing.ts.
        has_jeffing:      defaultHasJeffing(parseDistance(r1Dist), noRun),
        route_slug:       extractSlug(r1Page),
        strava_url:       r1StravaUrl,
        google_event_id:  eventId ? `${eventId}_1` : null,
      })
    }

    // Route 2 (longer route - separate card)
    if (r2Name) {
      out.push({
        ...sharedBase,
        date,
        title:            r2Name,
        terrain:          normalise(r2Terrain),
        distance_km:      parseDistance(r2Dist),
        has_jeffing:      defaultHasJeffing(parseDistance(r2Dist), noRun),
        route_slug:       extractSlug(r2Page),
        strava_url:       r2StravaUrl,
        google_event_id:  eventId ? `${eventId}_2` : null,
      })
    }
  }
  return out
}

/* ── Parse social sheet ── */
export function parseSocialRows(rows: string[][]): RunRow[] {
  const out: RunRow[] = []
  for (const row of rows.slice(1)) {
    const date = parseDate(row[SC.date] ?? '')
    if (!date) continue

    const title     = (row[SC.title]     ?? '').trim()
    const location  = (row[SC.location]  ?? '').trim()
    const routeUrl  = (row[SC.routeUrl]  ?? '').trim()
    const distance  = (row[SC.distance]  ?? '').trim()
    const notes     = (row[SC.notes]     ?? '').trim()
    const cancelled = /^(yes|true|1)/i.test((row[SC.cancelled] ?? '').trim())
    const eventId   = (row[SC.eventId]   ?? '').trim()
    const mapUrl    = (row[SC.mapUrl]    ?? '').trim()

    if (!title) continue

    // An outside link (Strava, plotaroute) goes in the description, as it is the
    // only way to reach the route. A link to our own routes page does not: it sets
    // route_slug below, so the run already shows the route, map and GPX.
    const ownRoute = /\/routes(?:\.html)?#./i.test(routeUrl)
    const parts = [notes, routeUrl && !ownRoute ? `Route: ${routeUrl}` : null].filter(Boolean)
    const description = parts.join(' · ') || null

    out.push({
      date,
      title,
      start_time:       parseTime(row[SC.startTime] ?? ''),
      end_time:         parseTime(row[SC.endTime]   ?? ''),
      description,
      terrain:          null,
      distance_km:      parseDistance(distance),
      route_slug:       extractSlug(routeUrl),
      strava_url:       null, // social run route links are not Strava URLs
      meeting_point:    location || 'Radcliffe Market, Blackburn Street, M26 1PN',
      // Links only: a note typed in the column must not become a broken button.
      meeting_map_url:  /^https:\/\//i.test(mapUrl) ? mapUrl : null,
      // Resolved from the link in POST, as for on-tour Thursdays.
      meeting_lat:      null,
      meeting_lng:      null,
      leader_name:      null,
      cancelled,
      on_tour:          false,
      has_jeffing:      false,
      run_type:         'social',
      google_event_id:  eventId || null,
    })
  }
  return out
}

/* ── Main handler ── */
export async function POST() {
  const user = await requireAdmin()
  if (!user) return NextResponse.json({ error: 'Unauthorised' }, { status: 401 })

  // Fetch both sheets in parallel
  let thursdayRows: string[][], socialRows: string[][]
  try {
    ;[thursdayRows, socialRows] = await Promise.all([
      fetchCSV(THURSDAY_SHEET),
      fetchCSV(SOCIAL_SHEET),
    ])
  } catch (err) {
    return NextResponse.json({ error: `Failed to fetch sheets: ${err}` }, { status: 502 })
  }

  const today  = new Date(); today.setHours(0, 0, 0, 0)
  const cutoff = new Date(today); cutoff.setFullYear(cutoff.getFullYear() + 1)

  const allRuns: RunRow[] = [
    ...parseThursdayRows(thursdayRows),
    ...parseSocialRows(socialRows),
  ].filter(r => {
    const d = new Date(r.date + 'T00:00:00')
    return d >= today && d <= cutoff
  })

  if (allRuns.length === 0) {
    return NextResponse.json({ inserted: 0, updated: 0, errors: 0, message: 'No upcoming runs found' })
  }

  // Resolve each distinct meeting_map_url to lat/lng once (r1/r2 rows for the
  // same on-tour run share the same URL) so run pages never need a live fetch.
  const mapUrls = [...new Set(allRuns.map(r => r.meeting_map_url).filter((u): u is string => !!u))]
  const coordsByUrl = new Map(await Promise.all(
    mapUrls.map(async url => [url, await resolveMapCoords(url)] as const)
  ))
  for (const run of allRuns) {
    const coords = run.meeting_map_url ? coordsByUrl.get(run.meeting_map_url) : null
    run.meeting_lat = coords?.lat ?? null
    run.meeting_lng = coords?.lng ?? null
  }

  // Fetch every existing run from today on - include google_event_id for
  // stable matching. Deliberately NOT limited to the dates in the sheet: a run
  // whose date was wrong (a bad paste, then corrected in the sheet) must still
  // be found by its event ID so its date can be moved, rather than left behind
  // with a duplicate inserted at the right date (10 Nov 2026).
  const pad = (n: number) => String(n).padStart(2, '0')
  const todayStr = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`
  const { data: existing } = await supabaseAdmin()
    .from('runs')
    .select('id, date, title, cancelled, has_jeffing, google_event_id')
    .gte('date', todayStr)

  type ExRow = { id: string; date: string; title: string; cancelled: boolean; has_jeffing: boolean; google_event_id: string | null }

  // Primary match: google_event_id (stable across title/route changes)
  const existingByEventId = new Map<string, ExRow>()
  // Fallback match: "date::title" (for rows that predate event ID tracking)
  const existingByDateTitle = new Map<string, ExRow[]>()

  for (const r of existing ?? []) {
    if (r.google_event_id) {
      existingByEventId.set(r.google_event_id, r)
    } else {
      const key = `${r.date}::${r.title}`
      if (!existingByDateTitle.has(key)) existingByDateTitle.set(key, [])
      existingByDateTitle.get(key)!.push(r)
    }
  }

  let inserted = 0, updated = 0, errors = 0
  const errorDetails: string[] = []

  for (const run of allRuns) {
    const ex = (run.google_event_id ? existingByEventId.get(run.google_event_id) : undefined)
      ?? existingByDateTitle.get(`${run.date}::${run.title}`)?.shift()
    if (ex) {
      const { error } = await supabaseAdmin()
        .from('runs')
        .update({
          // The event ID is the run's identity, so the sheet's date wins: a
          // date corrected in the sheet moves the run (10 Nov 2026).
          date:             run.date,
          title:            run.title,
          start_time:       run.start_time,
          end_time:         run.end_time,
          description:      run.description,
          terrain:          run.terrain,
          distance_km:      run.distance_km,
          meeting_point:    run.meeting_point,
          meeting_map_url:  run.meeting_map_url,
          meeting_lat:      run.meeting_lat,
          meeting_lng:      run.meeting_lng,
          on_tour:          run.on_tour,
          run_type:         run.run_type,
          google_event_id:  run.google_event_id,
          // Thursday "No run" weeks only; a hand-cancelled run is left alone.
          ...(run.run_type === 'regular' ? syncCancelledUpdate(run.title, ex.title) : {}),
          ...(run.route_slug ? { route_slug: run.route_slug } : {}),
          ...(run.strava_url ? { strava_url: run.strava_url } : {}),
        })
        .eq('id', ex.id)
      if (error) { errors++; errorDetails.push(`UPDATE ${run.date} "${run.title}": ${error.message}`) }
      else updated++
    } else {
      const { error } = await supabaseAdmin().from('runs').insert(run)
      if (error) { errors++; errorDetails.push(`INSERT ${run.date} "${run.title}": ${error.message}`) }
      else inserted++
    }
  }

  // Sync route names: extract the clean route name from run titles and upsert into route_descriptions
  const routeNames = new Map<string, string>()
  for (const run of allRuns) {
    if (!run.route_slug) continue
    const clean = run.title.replace(/^RTR\s+[58]k\s*/i, '').trim()
    if (clean && !routeNames.has(run.route_slug)) {
      routeNames.set(run.route_slug, clean)
    }
  }

  if (routeNames.size > 0) {
    const upsertRows = Array.from(routeNames.entries()).map(([slug, name]) => ({ slug, name }))
    await supabaseAdmin()
      .from('route_descriptions')
      .upsert(upsertRows, { onConflict: 'slug', ignoreDuplicates: false })
  }

  return NextResponse.json({ inserted, updated, errors, total: allRuns.length, errorDetails })
}
