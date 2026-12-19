import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { roundCurrency } from '@repo/supabase'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { optionalUuidSchema, parseJsonBody } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const simulateRuleSchema = z.object({
  target_type: z.string().trim().min(1),
  match_operator: z.enum(['include', 'exclude']).default('include'),
  target_values: z.array(z.string().trim()).optional().default([]),
})

const simulatePromotionSchema = z.object({
  discount_type: z
    .enum(['percentage', 'fixed', 'fixed_amount', 'fixed_price', 'free_shipping'])
    .default('percentage'),
  discount_value: z.coerce.number().min(0).default(0),
  max_discount_amount: z.coerce.number().min(0).nullable().optional(),
  enforce_margin_floor: z.boolean().default(true),
  category_id: optionalUuidSchema,
  collection_id: optionalUuidSchema,
  min_order_subtotal: z.coerce.number().min(0).default(0),
  rules: z.array(simulateRuleSchema).optional().default([]),
})

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, simulatePromotionSchema)
    if (!parsed.ok) return parsed.response

    const {
      discount_type,
      discount_value,
      max_discount_amount = null,
      enforce_margin_floor,
      category_id,
      collection_id,
      rules,
    } = parsed.data

    const supabase = createServiceRoleClient()

    // Query catalog products with variants and costs using service role
    let query = supabase
      .from('products')
      .select(`
        id,
        title,
        price,
        cost_price,
        category_id,
        category,
        is_try_on_eligible,
        variants:product_variants(id, sku, size, cost_price)
      `)
      .order('price', { ascending: false })
      .limit(100)

    if (category_id) {
      query = query.eq('category_id', category_id)
    }

    const { data: rawProducts, error } = await query

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }

    // Resolve collection memberships when rules reference collections
    const collectionTargetIds = new Set<string>(
      collection_id ? [collection_id] : []
    )
    for (const r of rules) {
      if (r.target_type === 'collection') {
        r.target_values.forEach((v) => v && collectionTargetIds.add(v))
      }
    }

    const collectionProductMap = new Map<string, Set<string>>()
    const collectionCategoryMap = new Map<string, Set<string>>()
    if (collectionTargetIds.size > 0) {
      const colIds = Array.from(collectionTargetIds)
      const [{ data: colProds }, { data: colCats }] = await Promise.all([
        supabase
          .from('collection_products')
          .select('collection_id, product_id')
          .in('collection_id', colIds),
        supabase
          .from('collection_categories')
          .select('collection_id, category_id')
          .in('collection_id', colIds),
      ])
      for (const cp of colProds || []) {
        if (!collectionProductMap.has(cp.collection_id)) {
          collectionProductMap.set(cp.collection_id, new Set())
        }
        collectionProductMap.get(cp.collection_id)!.add(cp.product_id)
      }
      for (const cc of colCats || []) {
        if (!collectionCategoryMap.has(cc.collection_id)) {
          collectionCategoryMap.set(cc.collection_id, new Set())
        }
        collectionCategoryMap.get(cc.collection_id)!.add(cc.category_id)
      }
    }

    const matchesRule = (prod: any, rule: z.infer<typeof simulateRuleSchema>) => {
      const vals = rule.target_values || []
      switch (rule.target_type) {
        case 'entire_order':
          return true
        case 'category':
          return Boolean(prod.category_id && vals.includes(prod.category_id))
        case 'subcategory':
          return Boolean(
            (prod.category_id && vals.includes(prod.category_id)) ||
              (prod.category && vals.some((v) => v.toLowerCase() === String(prod.category).toLowerCase()))
          )
        case 'collection':
          return vals.some(
            (colId) =>
              collectionProductMap.get(colId)?.has(prod.id) ||
              (prod.category_id && collectionCategoryMap.get(colId)?.has(prod.category_id))
          )
        case 'try_on_eligible':
          return prod.is_try_on_eligible !== false
        case 'specific_sku': {
          const skus = (prod.variants || []).map((v: any) => String(v.sku || '').toUpperCase())
          return vals.some((v) => skus.includes(v.toUpperCase()))
        }
        default:
          return true
      }
    }

    const includeRules = rules.filter((r) => r.match_operator === 'include')
    const excludeRules = rules.filter((r) => r.match_operator === 'exclude')

    const products = (rawProducts || []).filter((prod: any) => {
      if (excludeRules.some((r) => matchesRule(prod, r))) return false
      if (includeRules.length === 0) return true
      // Group include rules by target_type: AND across types, OR within the same type
      const byType = new Map<string, z.infer<typeof simulateRuleSchema>[]>()
      for (const r of includeRules) {
        if (!byType.has(r.target_type)) byType.set(r.target_type, [])
        byType.get(r.target_type)!.push(r)
      }
      return Array.from(byType.values()).every((group) => group.some((r) => matchesRule(prod, r)))
    })

    if (!products || products.length === 0) {
      return NextResponse.json({
        totalAnalyzed: 0,
        marginFloorHits: 0,
        averageMarginBeforePct: 0,
        averageMarginAfterPct: 0,
        sampleItems: [],
      })
    }

    let totalMarginFloorHits = 0
    let totalMarginBeforeSum = 0
    let totalMarginAfterSum = 0
    let analyzedCount = 0

    const sampleItems = []

    for (const prod of products) {
      const price = prod.price || 0
      if (price <= 0) continue

      // Variant cost override or base product cost
      const baseCost = prod.cost_price || 0
      const variant = prod.variants?.[0]
      const effectiveCost = variant?.cost_price || baseCost

      // Calculate candidate discount
      let discountAmount = 0
      if (discount_type === 'percentage') {
        discountAmount = roundCurrency((price * discount_value) / 100)
        if (max_discount_amount && discountAmount > max_discount_amount) {
          discountAmount = max_discount_amount
        }
      } else {
        discountAmount = Math.min(price, roundCurrency(discount_value))
      }

      const initialMarginRupees = roundCurrency(price - effectiveCost)
      const initialMarginPct = price > 0 ? roundCurrency((initialMarginRupees / price) * 100) : 0

      let finalPrice = roundCurrency(price - discountAmount)
      let clamped = false

      if (enforce_margin_floor && finalPrice < effectiveCost) {
        clamped = true
        totalMarginFloorHits++
        finalPrice = effectiveCost
        discountAmount = Math.max(0, roundCurrency(price - effectiveCost))
      } else if (finalPrice <= effectiveCost && discountAmount > 0) {
        totalMarginFloorHits++
        clamped = true
      }

      const finalMarginRupees = roundCurrency(finalPrice - effectiveCost)
      const finalMarginPct = finalPrice > 0 ? roundCurrency((finalMarginRupees / finalPrice) * 100) : 0

      totalMarginBeforeSum += initialMarginPct
      totalMarginAfterSum += finalMarginPct
      analyzedCount++

      if (sampleItems.length < 8) {
        sampleItems.push({
          productId: prod.id,
          title: prod.title,
          sku: variant?.sku || 'SKU-GEN',
          retailPrice: price,
          costPrice: effectiveCost,
          proposedDiscount: discountAmount,
          finalSellingPrice: finalPrice,
          marginFloorHit: clamped,
          marginPctBefore: initialMarginPct,
          marginPctAfter: finalMarginPct,
        })
      }
    }

    const averageMarginBeforePct = analyzedCount > 0 ? roundCurrency(totalMarginBeforeSum / analyzedCount) : 0
    const averageMarginAfterPct = analyzedCount > 0 ? roundCurrency(totalMarginAfterSum / analyzedCount) : 0

    return NextResponse.json({
      totalAnalyzed: analyzedCount,
      marginFloorHits: totalMarginFloorHits,
      floorHitPercentage: analyzedCount > 0 ? roundCurrency((totalMarginFloorHits / analyzedCount) * 100) : 0,
      averageMarginBeforePct,
      averageMarginAfterPct,
      marginCompressionPct: roundCurrency(averageMarginBeforePct - averageMarginAfterPct),
      sampleItems,
    })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to simulate margin impact' },
      { status: 500 }
    )
  }
}
