import { describe, expect, it } from 'vitest'
import {
  calculateWeightedAverageCost,
  computeGrossMarginPercent,
  INBOUND_CSV_TEMPLATE,
  parseInboundCsvRows,
  validateStorefrontPublishReadiness,
} from './inboundAndMerchandising'

describe('inboundAndMerchandising helpers', () => {
  it('computes Weighted Average Cost (WAC) accurately across restocks', () => {
    // 10 units @ ₹1000 + 10 units @ ₹1500 => ₹1250
    expect(
      calculateWeightedAverageCost({
        existingOnHand: 10,
        existingCost: 1000,
        incomingQty: 10,
        incomingCost: 1500,
      })
    ).toBe(1250)

    // 0 existing stock takes incoming vendor unit cost cleanly
    expect(
      calculateWeightedAverageCost({
        existingOnHand: 0,
        existingCost: 500,
        incomingQty: 25,
        incomingCost: 840.5,
      })
    ).toBe(840.5)
  })

  it('blocks Storefront publishing when images are missing or selling price <= 0', () => {
    const draftWithoutMediaOrPrice = validateStorefrontPublishReadiness({
      price: 0,
      image_url: null,
      media: [],
      is_archived: false,
    })
    expect(draftWithoutMediaOrPrice.ready).toBe(false)
    expect(draftWithoutMediaOrPrice.reasons).toHaveLength(2)

    const readyProduct = validateStorefrontPublishReadiness({
      price: 4500,
      image_url: 'https://cdn.example.com/kurta.jpg',
      media: [{ url: 'https://cdn.example.com/kurta.jpg' }],
      is_archived: false,
    })
    expect(readyProduct.ready).toBe(true)
    expect(readyProduct.reasons).toEqual([])
  })

  it('computes retail gross margin percentage safely', () => {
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
