import { describe, expect, it, vi } from 'vitest'
import { createProductWithVariantsAndMedia } from './index'

describe('createProductWithVariantsAndMedia PGRST204 fallback', () => {
  it('retries product creation cleanly when PostgREST returns PGRST204 for compare_at_price', async () => {
    const insertedPayloads: any[] = []

    const supabase: any = {
      from: vi.fn((table: string) => {
        if (table === 'categories') {
          return {
            select: vi.fn(() => ({
              order: vi.fn(async () => ({ data: [{ id: 'cat-1', name: 'Hoodies' }], error: null })),
            })),
          }
        }
        if (table === 'products') {
          return {
            insert: vi.fn((payload: any) => {
              insertedPayloads.push(payload)
              const hasCompare = 'compare_at_price' in payload
              return {
                select: vi.fn(() => ({
                  single: vi.fn(async () =>
                    hasCompare
                      ? {
                          data: null,
                          error: {
                            code: 'PGRST204',
                            message: "Could not find the 'compare_at_price' column of 'products' in the schema cache",
                          },
                        }
                      : {
                          data: { id: 'prod-created-1', ...payload },
                          error: null,
                        }
                  ),
                })),
              }
            }),
          }
        }
        if (table === 'price_schedules') {
          return { insert: vi.fn(async () => ({ error: null })) }
        }
        if (table === 'product_variants') {
          return {
            insert: vi.fn(() => ({
              select: vi.fn(async () => ({ data: [{ id: 'var-1', stock: 5 }], error: null })),
            })),
          }
        }
        if (table === 'locations') {
          return {
            select: vi.fn(() => ({
              eq: vi.fn(() => ({
                order: vi.fn(() => ({
                  limit: vi.fn(() => ({
                    maybeSingle: vi.fn(async () => ({ data: { id: 'loc-1' }, error: null })),
                  })),
                })),
              })),
            })),
          }
        }
        if (table === 'inventory_levels') {
          return { upsert: vi.fn(async () => ({ error: null })) }
        }
        if (table === 'location_zones' || table === 'shelves') {
          return {
            select: vi.fn(() => ({
              eq: vi.fn(() => ({
                eq: vi.fn(() => ({
                  order: vi.fn(async () => ({ data: [], error: null })),
                })),
                order: vi.fn(async () => ({ data: [], error: null })),
              })),
            })),
          }
        }
        if (table === 'product_media') {
          return { insert: vi.fn(async () => ({ error: null })) }
        }
        return { select: vi.fn(async () => ({ data: [], error: null })) }
      }),
    }

    const res = await createProductWithVariantsAndMedia(supabase, {
      title: 'Test Garment',
      category_id: 'cat-1',
      description: 'Test description',
      price: 8000,
      compare_at_price: 15000,
      material: '480 GSM Cotton',
      edition: 'Limited Edition',
      variants: [{ size: 'M', sku: 'TST-M-01', stock: 5 }],
      media: [{ url: 'https://example.com/a.jpg', is_primary: true, display_order: 0 }],
    })

    expect(res.success).toBe(true)
    expect(res.productId).toBe('prod-created-1')
    expect(insertedPayloads).toHaveLength(2)
    expect('compare_at_price' in insertedPayloads[0]).toBe(true)
    expect('compare_at_price' in insertedPayloads[1]).toBe(false)
  })
})
