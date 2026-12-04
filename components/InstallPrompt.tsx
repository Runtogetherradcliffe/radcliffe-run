'use client'

import { useEffect, useState } from 'react'
import { ANDROID_APP_URL, IOS_APP_URL } from '@/lib/appStores'

const STORAGE_KEY    = 'rtr-install-dismissed'
// Separate keys for the native app prompts (iPhone Nov 2026, Android Dec 2026):
// people who dismissed the old "Add to Home Screen" prompt should still hear
// about the native app once.
const APP_STORAGE_KEYS = {
  iphone:  'rtr-ios-app-dismissed',
  android: 'rtr-android-app-dismissed',
} as const
const VISIT_KEY      = 'rtr-visit-count'
const VISITS_NEEDED  = 2   // show after this many page loads

// 'iphone' / 'android' = the native app from the App Store / Google Play.
// 'ios' = Add to Home Screen, kept for iPad, where the app is not offered (it
// is iPhone-only).
type AppPlatform = keyof typeof APP_STORAGE_KEYS
type Platform = AppPlatform | 'ios' | null

const APP_PROMPT: Record<AppPlatform, { title: string; store: string; url: string }> = {
  iphone:  { title: 'Get the iPhone app',  store: 'the App Store', url: IOS_APP_URL },
  android: { title: 'Get the Android app', store: 'Google Play',   url: ANDROID_APP_URL },
}

export default function InstallPrompt() {
  const [platform, setPlatform]       = useState<Platform>(null)
  const [visible, setVisible]         = useState(false)

  useEffect(() => {
    const ua = navigator.userAgent
    const isIPhone = /iPhone|iPod/.test(ua)
    const isAndroid = /Android/.test(ua)
    const appPlatform: AppPlatform | null = isIPhone ? 'iphone' : isAndroid ? 'android' : null
    const standalone = window.matchMedia('(display-mode: standalone)').matches

    // iPhone and Android: offer the native app - in any browser, and also
    // inside the saved home-screen site, whose users are the most regular
    // visitors.
    if (appPlatform) {
      if (localStorage.getItem(APP_STORAGE_KEYS[appPlatform])) return
    } else {
      // Already installed (running in standalone mode)
      if (standalone) return
      // Already permanently dismissed
      if (localStorage.getItem(STORAGE_KEY)) return
    }

    // Increment visit counter once per session (not per page navigation)
    const alreadyCountedThisSession = sessionStorage.getItem(VISIT_KEY)
    const visits = parseInt(localStorage.getItem(VISIT_KEY) ?? '0', 10)
    const newVisits = alreadyCountedThisSession ? visits : visits + 1
    if (!alreadyCountedThisSession) {
      localStorage.setItem(VISIT_KEY, String(newVisits))
      sessionStorage.setItem(VISIT_KEY, '1')
    }
    if (newVisits < VISITS_NEEDED) return

    // Detect platform
    const isIOS = /iPhone|iPad|iPod/.test(ua) && !(window as Window & { MSStream?: unknown }).MSStream

    /* eslint-disable react-hooks/set-state-in-effect -- one-time platform detection on mount; browser APIs are unavailable during SSR render */
    if (appPlatform) {
      setPlatform(appPlatform)
      setVisible(true)
      return
    }

    if (isIOS) {
      // iOS Safari - only show if not already in standalone
      const isSafari = /Safari/.test(ua) && !/CriOS|FxiOS/.test(ua)
      if (isSafari) {
        setPlatform('ios')
        setVisible(true)
      }
    }
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [])

  function dismiss() {
    localStorage.setItem(platform === 'iphone' || platform === 'android' ? APP_STORAGE_KEYS[platform] : STORAGE_KEY, '1')
    setVisible(false)
  }

  if (!visible) return null

  return (
    <div style={{
      position: 'fixed', bottom: 20, left: '50%', transform: 'translateX(-50%)',
      zIndex: 490, width: 'calc(100% - 40px)', maxWidth: 440,
      background: 'var(--card)', border: '1px solid var(--border-2)',
      borderRadius: 14, padding: '16px 20px',
      boxShadow: '0 8px 32px rgba(0,0,0,0.6)',
      fontFamily: 'Inter, sans-serif',
    }}>
      {platform === 'iphone' || platform === 'android' ? (
        /* ── iPhone / Android: the native app on the App Store / Google Play ──
           The buttons wrap onto their own row on a phone-width screen; side by
           side they squeezed the text into a narrow column (Dec 2026). */
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', columnGap: 14, rowGap: 12 }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/icon-192.png" alt="" style={{ width: 40, height: 40, borderRadius: 10, flexShrink: 0 }} />
          <div style={{ flex: '1 1 200px', minWidth: 0 }}>
            <p style={{ fontSize: 'var(--text-sm)', fontWeight: 700, color: 'var(--white)', marginBottom: 2 }}>{APP_PROMPT[platform].title}</p>
            <p style={{ fontSize: 'var(--text-xs)', color: 'var(--muted)', lineHeight: 1.4 }}>This week&apos;s runs, route maps and run tracking. Free on {APP_PROMPT[platform].store}.</p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexShrink: 0, marginLeft: 'auto' }}>
            <button
              onClick={dismiss}
              style={{
                padding: '7px 12px', borderRadius: 7, border: '1px solid var(--border)',
                background: 'transparent', color: 'var(--faint)', fontSize: 'var(--text-xs)',
                fontFamily: 'inherit', cursor: 'pointer', fontWeight: 500,
              }}
            >
              Not now
            </button>
            <a
              href={APP_PROMPT[platform].url}
              onClick={() => { localStorage.setItem(APP_STORAGE_KEYS[platform], '1'); setVisible(false) }}
              style={{
                padding: '7px 14px', borderRadius: 7, border: 'none',
                background: 'var(--orange)', color: 'var(--bg)', fontSize: 'var(--text-xs)',
                fontFamily: 'inherit', fontWeight: 700, whiteSpace: 'nowrap', textDecoration: 'none',
              }}
            >
              Get the app
            </a>
          </div>
        </div>
      ) : (
        /* ── iOS: explain the Share → Add to Home Screen flow ── */
        <div>
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, marginBottom: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/icon-192.png" alt="" style={{ width: 40, height: 40, borderRadius: 10, flexShrink: 0 }} />
              <div>
                <p style={{ fontSize: 'var(--text-sm)', fontWeight: 700, color: 'var(--white)', marginBottom: 2 }}>Add to Home Screen</p>
                <p style={{ fontSize: 12, color: 'var(--muted)', lineHeight: 1.4 }}>Get quick access to radcliffe.run like an app.</p>
              </div>
            </div>
            <button
              onClick={dismiss}
              style={{ background: 'none', border: 'none', color: 'var(--muted)', fontSize: 18, cursor: 'pointer', flexShrink: 0, lineHeight: 1, padding: 0 }}
              aria-label="Dismiss"
            >×</button>
          </div>

          {/* Step-by-step instruction */}
          <div style={{ background: 'var(--card)', borderRadius: 10, padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 10 }}>
            <Step n={1}>
              Tap the{' '}
              <ShareIcon />{' '}
              <span style={{ color: 'var(--dim)' }}>Share</span> button at the bottom of Safari
            </Step>
            <Step n={2}>
              Scroll down and tap{' '}
              <span style={{ color: 'var(--white)', fontWeight: 600 }}>Add to Home Screen</span>
            </Step>
            <Step n={3}>
              Tap <span style={{ color: 'var(--white)', fontWeight: 600 }}>Add</span> to confirm
            </Step>
          </div>
        </div>
      )}
    </div>
  )
}

function Step({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
      <span style={{
        width: 20, height: 20, borderRadius: '50%', background: 'var(--card-hi)',
        border: '1px solid var(--border-2)', display: 'flex', alignItems: 'center',
        justifyContent: 'center', fontSize: 'var(--text-xs)', fontWeight: 700, color: '#f5a623',
        flexShrink: 0, marginTop: 1,
      }}>{n}</span>
      <p style={{ fontSize: 12, color: 'var(--muted)', lineHeight: 1.5, margin: 0 }}>{children}</p>
    </div>
  )
}

/** Safari share icon, inline SVG */
function ShareIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="14" height="14"
      style={{ display: 'inline', verticalAlign: 'middle', margin: '0 2px' }}
      fill="none"
      stroke="#6b9fd4"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" />
      <polyline points="16 6 12 2 8 6" />
      <line x1="12" y1="2" x2="12" y2="15" />
    </svg>
  )
}
