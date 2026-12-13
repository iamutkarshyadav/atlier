import { describe, expect, it } from 'vitest'
import {
  calculateWeightedAverageCost,
  computeGrossMarginPercent,
  INBOUND_CSV_TEMPLATE,
  normalizeProductSlug,
  parseInboundCsvRows,
  validateStorefrontPricingBounds,
  validateStorefrontPublishReadiness,
} from './inboundAndMerchandising'

describe('inboundAndMerchandising helpers', () => {
  it('computes Weighted Average Cost (WAC) accurately across restocks', () => {
    expect(
      calculateWeightedAverageCost({
        existingOnHand: 10,
        existingCost: 1000,
        incomingQty: 10,
        incomingCost: 1500,
      })
    ).toBe(1250)

    expect(
      calculateWeightedAverageCost({
        existingOnHand: 0,
        existingCost: 500,
        incomingQty: 25,
        incomingCost: 840.5,
      })
    ).toBe(840.5)
  })

  it('requires positive price, category_id, and at least one image before Storefront publishing', () => {
    const draftMissingAll = validateStorefrontPublishReadiness({
      price: 0,
      category_id: null,
      image_url: null,
      media: [],
      is_archived: false,
    })
    expect(draftMissingAll.ready).toBe(false)
    expect(draftMissingAll.reasons).toHaveLength(3)

    const missingCategory = validateStorefrontPublishReadiness({
      price: 4500,
      category_id: '',
      image_url: 'https://cdn.example.com/kurta.jpg',
      media: [{ url: 'https://cdn.example.com/kurta.jpg' }],
      is_archived: false,
    })
    expect(missingCategory.ready).toBe(false)
    expect(missingCategory.reasons[0]).toContain('Category')

    const readyProduct = validateStorefrontPublishReadiness({
      price: 4500,
      category_id: 'cat-menswear',
      image_url: 'https://cdn.example.com/kurta.jpg',
      media: [{ url: 'https://cdn.example.com/kurta.jpg' }],
      is_archived: false,
    })
    expect(readyProduct.ready).toBe(true)
    expect(readyProduct.reasons).toEqual([])
  })

  it('validates MRP >= Selling Price and catches below-cost base & per-size overrides', () => {
    const invalidMrp = validateStorefrontPricingBounds({
      price: 2500,
      compareAtPrice: 2000,
      costPrice: 1200,
    })
    expect(invalidMrp.validMrp).toBe(false)
    expect(invalidMrp.mrpError).toContain('MRP')

    const overrideBelowCost = validateStorefrontPricingBounds({
      price: 3000,
      compareAtPrice: 3500,
      costPrice: 1800,
      variants: [
        { sku: 'KRT-S', size: 'S', price_override: null, cost_price: 1800 },
        { sku: 'KRT-XL', size: 'XL', price_override: 1500, cost_price: 1800 },
      ],
    })
    expect(overrideBelowCost.validMrp).toBe(true)
    expect(overrideBelowCost.belowCost).toBe(true)
    expect(overrideBelowCost.affectedSkus).toEqual(['KRT-XL'])
  })

  it('normalizes clean URL slugs and computes retail gross margin percentage', () => {
    expect(normalizeProductSlug('  Ivory Silk Structured Kurta // Drop 01  ')).toBe(
      'ivory-silk-structured-kurta-drop-01'
    )
    expect(computeGrossMarginPercent(5000, 2000)).toBe(60)
    expect(computeGrossMarginPercent(0, 2000)).toBeNull()
  })

  it('parses bulk vendor CSV template and flags invalid rows', () => {
    const parsed = parseInboundCsvRows(INBOUND_CSV_TEMPLATE)
    expect(parsed.errors).toEqual([])
    expect(parsed.items).toHaveLength(2)
    expect(parsed.items[0]).toMatchObject({
      sku: 'VND-KURTA-IVR-M',
      title: 'Ivory Silk Structured Kurta',
      size: 'M',
      quantity: 12,
      unit_cost: 1850,
      vendor_sku: 'VEND-881-M',
      hsn_code: '6204',
      tax_rate_percent: 12,
    })

    const badCsv = [
      'sku,title,size,quantity,unit_cost',
      ',Missing SKU,M,5,100',
      'GOOD-1,Heavy Jacket,L,4,2200',
      'BAD-QTY,Bad Qty,S,0,100',
    ].join('\n')
    const res = parseInboundCsvRows(badCsv)
    expect(res.items).toHaveLength(1)
    expect(res.items[0]?.sku).toBe('GOOD-1')
    expect(res.errors).toHaveLength(2)
  })
})
