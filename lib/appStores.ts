/** Where the site's install prompt (components/InstallPrompt.tsx) sends phones
 * that can get the native app.
 *
 * iPhone: the App Store (unlisted, released 5 Nov 2026). Safari's Smart App
 * Banner (`itunes: { appId: IOS_APP_ID }` in app/layout.tsx metadata) was tried
 * and held back on 5 Nov: on staging it flashed empty and dismissed itself (a
 * known Apple issue; possibly the brand-new or unlisted app) - retry later.
 *
 * Android: Google Play, public since Android 1.1.0 went live in production on
 * 4 Dec 2026. Until then Android was offered the PWA "Add to Home Screen". */
export const IOS_APP_ID = '6788440560'
export const IOS_APP_URL = `https://apps.apple.com/gb/app/radcliffe-run/id${IOS_APP_ID}`

export const ANDROID_APP_ID = 'com.paulcox.radclifferun'
export const ANDROID_APP_URL = `https://play.google.com/store/apps/details?id=${ANDROID_APP_ID}`

export type AppPlatform = 'iphone' | 'android'

/** The phone platforms that have a native app. On these the app replaces the
 * site's web prompts: InstallPrompt offers the store listing, and
 * NotificationOptIn ("Run reminders" web push) stays hidden, since the app
 * delivers notifications itself and the two prompts share one screen spot.
 * iPad is deliberately null (the app is iPhone-only). */
export function appPlatformFromUserAgent(ua: string): AppPlatform | null {
  if (/iPhone|iPod/.test(ua)) return 'iphone'
  if (/Android/.test(ua)) return 'android'
  return null
}
