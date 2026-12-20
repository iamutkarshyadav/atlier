import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import crypto from 'crypto'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { parseJsonBody, parseSearchParams, uuidSchema } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const couponsQuerySchema = z.object({
  promotion_id: uuidSchema,
})

const createCouponSchema = z.object({
  promotion_id: uuidSchema,
  code: z.string().trim().min(1).max(64).optional(),
  prefix: z.string().trim().min(1).max(24).default('VIP'),
  count: z.coerce.number().int().min(1).max(100).default(1),
  is_single_use: z.boolean().optional(),
  max_uses: z.coerce.number().int().min(1).nullable().optional(),
  assigned_customer_email: z.string().trim().email().nullable().optional(),
})

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const query = parseSearchParams(req.url, couponsQuerySchema)
    if (!query.ok) return query.response

    const promotionId = query.data.promotion_id

    const supabase = createServiceRoleClient()
    const { data, error } = await supabase
      .from('promotion_coupons')
      .select('*')
      .eq('promotion_id', promotionId)
      .order('created_at', { ascending: false })

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }

    return NextResponse.json({ coupons: data || [] }, { status: 200 })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to fetch coupons' },
      { status: 500 }
    )
  }
}

const updateCouponSchema = z.object({
  id: uuidSchema,
  code: z.string().trim().min(1).max(64).optional(),
  is_active: z.boolean().optional(),
  is_single_use: z.boolean().optional(),
  max_uses: z.coerce.number().int().min(1).nullable().optional(),
  assigned_customer_email: z.string().trim().email().nullable().optional(),
})

export async function PATCH(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, updateCouponSchema)
    if (!parsed.ok) return parsed.response

    const { id, code, is_active, is_single_use, max_uses, assigned_customer_email } = parsed.data
    const patch: Record<string, any> = {}
    if (code !== undefined) patch.code = code.toUpperCase()
    if (is_active !== undefined) patch.is_active = is_active
    if (is_single_use !== undefined) patch.is_single_use = is_single_use
    if (max_uses !== undefined) patch.max_uses = max_uses
    if (assigned_customer_email !== undefined) {
      patch.assigned_customer_email = assigned_customer_email ? assigned_customer_email.toLowerCase() : null
    }

    if (Object.keys(patch).length === 0) {
      return NextResponse.json({ error: 'No fields to update' }, { status: 400 })
    }

    const supabase = createServiceRoleClient()
    const { data, error } = await (supabase as any)
      .from('promotion_coupons')
      .update(patch)
      .eq('id', id)
      .select('*')
      .single()

    if (error || !data) {
      return NextResponse.json({ error: error?.message || 'Coupon not found' }, { status: 400 })
    }

    return NextResponse.json({ success: true, coupon: data })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to update coupon' },
      { status: 500 }
    )
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const idParam = new URL(req.url).searchParams.get('id')
    const parsedId = uuidSchema.safeParse(idParam)
    if (!parsedId.success) {
      return NextResponse.json({ error: 'Valid coupon id query param required' }, { status: 400 })
    }

    const supabase = createServiceRoleClient()
    const { error } = await supabase
      .from('promotion_coupons')
      .delete()
      .eq('id', parsedId.data)

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }

    return NextResponse.json({ success: true })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to delete coupon' },
      { status: 500 }
    )
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, createCouponSchema)
    if (!parsed.ok) return parsed.response

    const {
      promotion_id,
      code,
      prefix,
      count,
      is_single_use,
      max_uses = null,
      assigned_customer_email = null,
    } = parsed.data

    const supabase = createServiceRoleClient()

    // 1. Single Custom Code
    if (code) {
      const cleanCode = code.toUpperCase()
      const { data, error } = await supabase
        .from('promotion_coupons')
        .insert({
          promotion_id,
          code: cleanCode,
          is_single_use: is_single_use ?? (max_uses === 1),
          max_uses: max_uses || (is_single_use ? 1 : null),
          assigned_customer_email: assigned_customer_email ? assigned_customer_email.toLowerCase() : null,
          is_active: true,
        })
        .select('*')
        .single()

      if (error) {
        return NextResponse.json({ error: error.message }, { status: 400 })
      }

      return NextResponse.json({ success: true, coupon: data }, { status: 201 })
    }

    // 2. Bulk Generation
    const numToGenerate = Math.min(Math.max(1, count), 100) // Cap batch at 100
    const generatedCoupons = []

    for (let i = 0; i < numToGenerate; i++) {
      const randToken = crypto.randomBytes(3).toString('hex').toUpperCase()
      const bulkCode = `${prefix.toUpperCase()}-${randToken}`

      generatedCoupons.push({
        promotion_id,
        code: bulkCode,
        is_single_use: is_single_use ?? true,
        max_uses: is_single_use ? 1 : max_uses,
        assigned_customer_email: null,
        is_active: true,
      })
    }

    const { data: inserted, error: bulkError } = await supabase
      .from('promotion_coupons')
      .insert(generatedCoupons)
      .select('*')

    if (bulkError) {
      return NextResponse.json({ error: bulkError.message }, { status: 400 })
    }

    return NextResponse.json(
      { success: true, count: inserted?.length || 0, coupons: inserted },
      { status: 201 }
    )
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to generate coupons' },
      { status: 500 }
    )
  }
}
