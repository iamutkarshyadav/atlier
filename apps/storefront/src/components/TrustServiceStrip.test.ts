import { describe, expect, it } from 'vitest'
import {
  BOLT_HOLD_FEE,
  BOLT_MAX_TRY_ON_ITEMS,
  FREE_SHIPPING_THRESHOLD,
} from '@repo/supabase/pricing'
import { TRUST_ITEMS } from './TrustServiceStrip'

describe('TrustServiceStrip configuration', () => {
  it('renders exactly 4 Option C architectural service tiles with valid internal links', () => {
    expect(TRUST_ITEMS).toHaveLength(4)
    expect(TRUST_ITEMS.map((item) => item.href)).toEqual([
      '/bolt',
      '/shop',
      '/orders',
      '/about',
    ])
  })

  it('derives Bolt try-on and free shipping numbers from @repo/supabase/pricing constants', () => {
    const boltTile = TRUST_ITEMS[0]!
    const shippingTile = TRUST_ITEMS[1]!

    expect(boltTile.subtitle).toContain(String(BOLT_MAX_TRY_ON_ITEMS))
    expect(boltTile.subtitle).toContain(String(BOLT_HOLD_FEE))
    expect(shippingTile.title).toContain('1,999')
    expect(FREE_SHIPPING_THRESHOLD).toBe(1999)
  })

  it('contains zero emoji characters in titles, kickers, or copy', () => {
    const hasEmoji = (value: string) =>
      Array.from(value).some((ch) => {
        const cp = ch.codePointAt(0) ?? 0
        return (cp >= 0x2600 && cp <= 0x27bf) || (cp >= 0x1f300 && cp <= 0x1faff)
      })

    for (const item of TRUST_ITEMS) {
      expect(hasEmoji(item.title)).toBe(false)
      expect(hasEmoji(item.subtitle)).toBe(false)
      expect(hasEmoji(item.kicker)).toBe(false)
    }
  })
})
