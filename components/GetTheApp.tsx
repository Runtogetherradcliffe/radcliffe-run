'use client'
import { useEffect, useState } from 'react'
import { ANDROID_APP_URL, IOS_APP_URL, appPlatformFromUserAgent, type AppPlatform } from '@/lib/appStores'

/** "Get the RTR app" box for the join confirmation. Both store buttons always
 * show (people sign up on a laptop and install on their phone); on a phone the
 * matching store comes first. */
export default function GetTheApp({ isC25K }: { isC25K: boolean }) {
  const [platform, setPlatform] = useState<AppPlatform | null>(null)

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time platform detection on mount; navigator is unavailable during SSR render
    setPlatform(appPlatformFromUserAgent(navigator.userAgent))
  }, [])

  const stores = [
    { key: 'iphone' as const, label: 'App Store', href: IOS_APP_URL },
    { key: 'android' as const, label: 'Google Play', href: ANDROID_APP_URL },
  ]
  if (platform === 'android') stores.reverse()

  return (
    <div style={{ background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 12, padding: '20px 24px', marginBottom: 20, textAlign: 'left' }}>
      <p style={{ fontSize: 'var(--text-xs)', fontWeight: 600, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--orange)', marginBottom: 8 }}>
        Get the RTR app
      </p>
      <p style={{ fontSize: 'var(--text-sm)', color: 'var(--dim)', lineHeight: 1.6, margin: '0 0 16px' }}>
        {isC25K
          ? 'Your C25K programme, session reminders and any cancellations, on your phone.'
          : 'This week’s run, route maps, reminders and any cancellations, on your phone.'}
        {' '}Sign in with the same email.
      </p>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        {stores.map(s => (
          <a
            key={s.key}
            href={s.href}
            target="_blank"
            rel="noopener noreferrer"
            style={{
              flex: '1 1 140px', textAlign: 'center',
              fontSize: 'var(--text-sm)', fontWeight: 700, textDecoration: 'none',
              padding: '10px 16px', borderRadius: 8,
              background: platform === s.key ? 'var(--orange)' : 'var(--card)',
              color: platform === s.key ? 'var(--bg)' : 'var(--white)',
              border: platform === s.key ? '1px solid var(--orange)' : '1px solid var(--border-2)',
            }}
          >
            {s.label}
          </a>
        ))}
      </div>
    </div>
  )
}
