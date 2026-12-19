import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { updatePromotion, extractBannerImageUrl, cleanPromotionDescription } from '@repo/supabase/utils'
import { saveStorefrontPopup } from '@repo/supabase'
import { z } from 'zod'
import { triggerStorefrontRevalidation } from '@/lib/revalidate'
import { requireAdminStaff } from '@/lib/adminAuth'
import { parseJsonBody, uuidSchema } from '@/lib/validation'

export const dynamic = 'force-dynamic'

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

const promotionRuleSchema = z.object({
  target_type: ruleTargetTypeSchema.default('entire_order'),
  match_operator: z.enum(['include', 'exclude']).default('include'),
  target_id: z.string().trim().max(200).nullable().optional(),
  target_values: z.array(z.string().trim().max(200)).optional().default([]),
  rule_group_id: z
    .union([uuidSchema, z.null()])
    .optional()
    .default(null),
  min_quantity: z.coerce.number().int().min(1).nullable().optional(),
})

const patchPromotionSchema = z
  .object({
    couponCode: z.string().trim().max(100).optional(),
    isPublicCoupon: z.boolean().optional(),
    rules: z.array(promotionRuleSchema).optional(),
    nudgeCampaign: z.record(z.string(), z.unknown()).nullable().optional(),
  })
  .passthrough()

interface RouteContext {
  params: Promise<{ id: string }> | { id: string }
}

export async function GET(req: NextRequest, context: RouteContext) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const resolvedParams = await Promise.resolve(context.params)
    const parsedId = uuidSchema.safeParse(resolvedParams.id)
    if (!parsedId.success) {
      return NextResponse.json({ error: 'Invalid Promotion ID' }, { status: 400 })
    }

    const id = parsedId.data
    const supabase = createServiceRoleClient()

    const { data: promotion, error } = await supabase
      .from('promotions')
      .select(`
        *,
        rules:promotion_rules(*),
        coupons:promotion_coupons(*),
        redemptions:promotion_redemptions(
          id,
          order_id,
          customer_email,
          discount_applied,
          status,
          created_at
        )
      `)
      .eq('id', id)
      .single()

    if (error || !promotion) {
      return NextResponse.json(
        { error: error?.message || 'Promotion not found' },
        { status: 404 }
      )
    }

    const normalizedPromotion = {
      ...promotion,
      banner_image_url: extractBannerImageUrl(promotion),
      description: cleanPromotionDescription(promotion.description),
    }

    return NextResponse.json({ promotion: normalizedPromotion }, { status: 200 })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to fetch promotion' },
      { status: 500 }
    )
  }
}

export async function PATCH(req: NextRequest, context: RouteContext) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const resolvedParams = await Promise.resolve(context.params)
    const parsedId = uuidSchema.safeParse(resolvedParams.id)
    if (!parsedId.success) {
      return NextResponse.json({ error: 'Invalid Promotion ID' }, { status: 400 })
    }

    const parsed = await parseJsonBody(req, patchPromotionSchema)
    if (!parsed.ok) return parsed.response

    const id = parsedId.data
    const { couponCode, isPublicCoupon, rules, nudgeCampaign, ...promoUpdates } = parsed.data
    const supabase = createServiceRoleClient()

    const result = await updatePromotion(supabase, id, promoUpdates as any)

    if (!result.success) {
      return NextResponse.json({ error: result.error }, { status: 400 })
    }

    // If couponCode is provided, update or create the associated code
    if (couponCode !== undefined && typeof couponCode === 'string') {
      const cleanCode = couponCode.trim().toUpperCase()
      if (cleanCode) {
        // Check if a coupon already exists for this promo
        const { data: existingCoupons } = await supabase
          .from('promotion_coupons')
          .select('id')
          .eq('promotion_id', id)
          .limit(1)

        const couponPayload: any = {
          code: cleanCode,
          is_public: isPublicCoupon !== undefined ? Boolean(isPublicCoupon) : false,
        }

        if (existingCoupons && existingCoupons.length > 0) {
          await supabase
            .from('promotion_coupons')
            .update(couponPayload)
            .eq('id', existingCoupons[0].id)
        } else {
          await supabase
            .from('promotion_coupons')
            .insert({
              promotion_id: id,
              code: cleanCode,
              is_public: isPublicCoupon !== undefined ? Boolean(isPublicCoupon) : false,
              is_single_use: false,
              is_active: true,
            })
        }
      }
    }

    // If rules are provided, backup & replace promotion_rules transactionally-safe
    if (Array.isArray(rules)) {
      const { data: previousRules } = await supabase
        .from('promotion_rules')
        .select('promotion_id, target_type, match_operator, target_id, target_values, rule_group_id, min_quantity')
        .eq('promotion_id', id)

      const rulesPayload = rules.map((r) => ({
        promotion_id: id,
        target_type: r.target_type,
        match_operator: r.match_operator,
        target_id: r.target_id ?? (r.target_values[0] || null),
        target_values: r.target_values,
        rule_group_id: r.rule_group_id ?? null,
        min_quantity: r.min_quantity ?? null,
      }))

      const { error: deleteRulesErr } = await supabase
        .from('promotion_rules')
        .delete()
        .eq('promotion_id', id)

      if (deleteRulesErr) {
        return NextResponse.json(
          { error: `Failed to update promotion rules: ${deleteRulesErr.message}` },
          { status: 500 }
        )
      }

      if (rulesPayload.length > 0) {
        const { error: insertRulesErr } = await supabase
          .from('promotion_rules')
          .insert(rulesPayload as any)

        if (insertRulesErr) {
          if (previousRules && previousRules.length > 0) {
            await supabase.from('promotion_rules').insert(previousRules as any)
          }
          return NextResponse.json(
            { error: `Invalid promotion rules: ${insertRulesErr.message}` },
            { status: 400 }
          )
        }
      }
    }

    // If nudgeCampaign is provided, save or update linked popup
    if (nudgeCampaign) {
      try {
        await saveStorefrontPopup(supabase, {
          ...nudgeCampaign,
          promotion_id: id,
          type: 'sale',
          is_active: promoUpdates.is_active !== undefined ? Boolean(promoUpdates.is_active) : true,
          start_at: typeof promoUpdates.starts_at === 'string' ? promoUpdates.starts_at : undefined,
          end_at: typeof promoUpdates.ends_at === 'string' ? promoUpdates.ends_at : undefined,
        } as any)
      } catch (nudgeErr) {
        console.warn('Failed to save linked popup nudge:', nudgeErr)
      }
    }

    await triggerStorefrontRevalidation({ path: '/' }).catch(() => {})
    await triggerStorefrontRevalidation({ path: '/shop' }).catch(() => {})
    await triggerStorefrontRevalidation({ path: '/offers' }).catch(() => {})

    return NextResponse.json({ success: true, promotion: result.promotion }, { status: 200 })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to update promotion' },
      { status: 500 }
    )
  }
}

export async function DELETE(req: NextRequest, context: RouteContext) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const resolvedParams = await Promise.resolve(context.params)
    const parsedId = uuidSchema.safeParse(resolvedParams.id)
    if (!parsedId.success) {
      return NextResponse.json({ error: 'Invalid Promotion ID' }, { status: 400 })
    }

    const id = parsedId.data
    const supabase = createServiceRoleClient()

    const { error } = await supabase.from('promotions').delete().eq('id', id)

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }

    await triggerStorefrontRevalidation({ path: '/' }).catch(() => {})

    return NextResponse.json({ success: true }, { status: 200 })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to delete promotion' },
      { status: 500 }
    )
  }
}
