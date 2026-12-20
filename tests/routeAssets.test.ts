/**
 * Catalogue integrity for lib/routes.ts.
 *
 * Every route needs its GPX file and BOTH theme map images (dark and light) -
 * a route shipped without one of these renders a broken card. Run card image
 * lookups check .webp specifically, so the formats here are load-bearing.
 */
import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync } from 'fs'
import path from 'path'
import { ROUTES } from '@/lib/routes'

const PUB = path.join(__dirname, '..', 'public')

describe('route catalogue integrity', () => {
  it('has no duplicate slugs', () => {
    const slugs = ROUTES.map(r => r.slug)
    const dupes = slugs.filter((s, i) => slugs.indexOf(s) !== i)
    expect(dupes).toEqual([])
  })

  it('every route has its GPX file in public/gpx', () => {
    const missing = ROUTES.filter(r => !existsSync(path.join(PUB, 'gpx', r.file)))
    expect(missing.map(r => r.slug)).toEqual([])
  })

  it('every route has a dark map image (public/route-maps/<slug>.webp)', () => {
    const missing = ROUTES.filter(r => !existsSync(path.join(PUB, 'route-maps', `${r.slug}.webp`)))
    expect(missing.map(r => r.slug)).toEqual([])
  })

  it('every route has a light map image (public/route-maps/light/<slug>.webp)', () => {
    const missing = ROUTES.filter(r => !existsSync(path.join(PUB, 'route-maps', 'light', `${r.slug}.webp`)))
    expect(missing.map(r => r.slug)).toEqual([])
  })

  it('gpx filename matches the slug', () => {
    const mismatched = ROUTES.filter(r => r.file !== `${r.slug}.gpx`)
    expect(mismatched.map(r => r.slug)).toEqual([])
  })

  // The Routes page says "Starts at Radcliffe Market" unless a route has `start`.
  it('every route says truthfully where it starts', () => {
    const MARKET = [53.5584, -2.3257]
    const metres = (a: number[], b: number[]) =>
      111_195 * Math.hypot(a[0] - b[0], (a[1] - b[1]) * Math.cos(a[0] * Math.PI / 180))
    const wrong = ROUTES.filter(r => {
      const pt = readFileSync(path.join(PUB, 'gpx', r.file), 'utf8').match(/<(?:trkpt|rtept)\b[^>]*>/)![0]
      const gpxStart = ['lat', 'lon'].map(k => Number(pt.match(new RegExp(`${k}="([^"]+)"`))![1]))
      // Within 1 km of the market: no start. Further out: start must match the GPX.
      return r.start ? metres(gpxStart, r.start.at) > 50 || metres(gpxStart, MARKET) < 1000
                     : metres(gpxStart, MARKET) >= 1000
    })
    expect(wrong.map(r => r.slug)).toEqual([])
  })
})
