import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { createPromotionWithRules, getLocalPromotions, extractBannerImageUrl, cleanPromotionDescription } from '@repo/supabase/utils'
import { saveStorefrontPopup } from '@repo/supabase'
import { z } from 'zod'
import { triggerStorefrontRevalidation } from '@/lib/revalidate'
import { requireAdminStaff } from '@/lib/adminAuth'
import { parseJsonBody, parseSearchParams } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const promotionsQuerySchema = z.object({
  status: z.enum(['active', 'inactive', 'all']).optional(),
  type: z.string().trim().max(64).optional(),
})

const ruleTargetTypeSchema = z.enum([
  'entire_order',
  'category',
  'subcategory',
  'collection',
  'product',
  'variant',
  'try_on_eligible',
  'specific_sku',
  'delivery_mode',
  'customer_tier',
])

const promotionRuleInputSchema = z.object({
  target_type: ruleTargetTypeSchema.default('entire_order'),
  match_operator: z.enum(['include', 'exclude']).default('include'),
  target_id: z.string().trim().max(200).nullable().optional(),
  target_values: z.array(z.string().trim().max(200)).optional().default([]),
  rule_group_id: z
    .union([
      z.string().trim().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i),
      z.null(),
    ])
    .optional()
    .default(null),
  min_quantity: z.coerce.number().int().min(1).nullable().optional(),
})

const createPromotionSchema = z.object({
  promotion: z
    .object({
      name: z.string().trim().min(1, 'Promotion name is required').max(200),
      slug: z.string().trim().min(1, 'Promotion slug is required').max(200),
    })
    .passthrough(),
  rules: z.array(promotionRuleInputSchema).optional().default([]),
  coupons: z.array(z.record(z.string(), z.unknown())).optional().default([]),
  nudgeCampaign: z.record(z.string(), z.unknown()).nullable().optional(),
})

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const queryParsed = parseSearchParams(req.url, promotionsQuerySchema)
    if (!queryParsed.ok) return queryParsed.response

    const { status, type } = queryParsed.data

    const supabase = createServiceRoleClient()

    let query = supabase
      .from('promotions')
      .select(`
        *,
        rules:promotion_rules(*),
        coupons:promotion_coupons(id, code, is_single_use, max_uses, times_used, is_active, assigned_customer_email),
        redemptions:promotion_redemptions(id, discount_applied, margin_clamped, status)
      `)
      .order('priority', { ascending: false })
      .order('created_at', { ascending: false })

    if (status === 'active') {
      query = query.eq('is_active', true)
    } else if (status === 'inactive') {
      query = query.eq('is_active', false)
    }

    if (type) {
      query = query.eq('promotion_type', type as any)
    }

    const { data, error } = await query

    if (error) {
      if (error.code === 'PGRST205' || error.message?.includes('schema cache')) {
        const local = getLocalPromotions(status === 'active')
        return NextResponse.json({ promotions: local }, { status: 200 })
      }
      return NextResponse.json({ error: error.message }, { status: 400 })
    }

    const normalized = (data || []).map((p: any) => {
      const activeRedemptions = Array.isArray(p.redemptions)
        ? p.redemptions.filter((r: any) => r.status !== 'voided')
        : []
      const totalDiscountApplied = activeRedemptions.reduce(
        (sum: number, r: any) => sum + (Number(r.discount_applied) || 0),
        0
      )
      const marginClampedCount = activeRedemptions.filter((r: any) => Boolean(r.margin_clamped)).length

      return {
        ...p,
        banner_image_url: extractBannerImageUrl(p),
        description: cleanPromotionDescription(p.description),
        total_redemptions_count: activeRedemptions.length,
        total_discount_applied: totalDiscountApplied,
        margin_clamped_count: marginClampedCount,
      }
    })

    return NextResponse.json({ promotions: normalized }, { status: 200 })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to list promotions' },
      { status: 500 }
    )
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, createPromotionSchema)
    if (!parsed.ok) return parsed.response

    const { promotion, rules, coupons, nudgeCampaign } = parsed.data

    const supabase = createServiceRoleClient()

    const result = await createPromotionWithRules(
      supabase,
      promotion as any,
      rules as any,
      coupons as any
    )

    if (!result.success || !result.promotion) {
      return NextResponse.json(
        { error: result.error || 'Failed to create promotion' },
        { status: 400 }
      )
    }

    // Auto-generate linked Storefront Nudge if requested
    if (nudgeCampaign) {
      try {
        await saveStorefrontPopup(supabase, {
          ...nudgeCampaign,
          promotion_id: result.promotion.id,
          type: 'sale',
          is_active: result.promotion.is_active ?? true,
          start_at: result.promotion.starts_at,
          end_at: result.promotion.ends_at,
        } as any)
      } catch (nudgeErr) {
        console.warn('Failed to auto-generate linked popup nudge:', nudgeErr)
      }
    }

    // Trigger ISR revalidation on storefront so active banners/markdowns refresh
    await triggerStorefrontRevalidation({ path: '/' }).catch(() => {})
    await triggerStorefrontRevalidation({ path: '/shop' }).catch(() => {})
    await triggerStorefrontRevalidation({ path: '/offers' }).catch(() => {})

    return NextResponse.json(
      { success: true, promotion: result.promotion },
      { status: 201 }
    )
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Internal server error creating promotion' },
      { status: 500 }
    )
  }
}
