/**
 * Phones that can get the native app (iPhone, Android) are offered the store
 * listing by InstallPrompt, and must NOT also get the "Run reminders" web-push
 * box (NotificationOptIn): both sit in the same fixed spot and the reminders
 * box covered the app prompt (Dec 2026). Both components key off this helper.
 */
import { describe, expect, it } from 'vitest'
import { appPlatformFromUserAgent } from '@/lib/appStores'

const UA = {
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  iphoneChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1',
  android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36',
  ipad: 'Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
}

describe('appPlatformFromUserAgent', () => {
  it('treats iPhones as iphone in any browser', () => {
    expect(appPlatformFromUserAgent(UA.iphone)).toBe('iphone')
    expect(appPlatformFromUserAgent(UA.iphoneChrome)).toBe('iphone')
  })
  it('treats Android phones as android', () => {
    expect(appPlatformFromUserAgent(UA.android)).toBe('android')
  })
  it('gives no app platform to iPad or desktop (they keep the web prompts)', () => {
    expect(appPlatformFromUserAgent(UA.ipad)).toBeNull()
    expect(appPlatformFromUserAgent(UA.mac)).toBeNull()
    expect(appPlatformFromUserAgent(UA.windows)).toBeNull()
  })
})
