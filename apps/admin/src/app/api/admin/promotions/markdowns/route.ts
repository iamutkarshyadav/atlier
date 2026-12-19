import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { z } from 'zod'
import { triggerStorefrontRevalidation } from '@/lib/revalidate'
import { requireAdminStaff } from '@/lib/adminAuth'
import { optionalUuidSchema, parseJsonBody, uuidSchema } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const createMarkdownSchema = z
  .object({
    product_id: uuidSchema,
    variant_id: optionalUuidSchema,
    promotional_price: z.coerce.number().min(0).optional(),
    scheduled_price: z.coerce.number().min(0).optional(),
    original_price: z.coerce.number().min(0).default(0),
    starts_at: z.string().trim().min(1, 'starts_at is required'),
    ends_at: z.string().trim().nullable().optional(),
    campaign_name: z.string().trim().max(200).optional(),
    reason: z.string().trim().max(500).optional(),
    is_active: z.boolean().default(true),
  })
  .refine(
    (d) => d.scheduled_price !== undefined || d.promotional_price !== undefined,
    { message: 'scheduled_price or promotional_price is required' }
  )

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const supabase = createServiceRoleClient()

    const { data: schedules, error } = await supabase
      .from('price_schedules')
      .select(`
        *,
        product:products(id, title, price, cost_price),
        variant:product_variants(id, sku, size)
      `)
      .order('starts_at', { ascending: true })

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }

    return NextResponse.json({ schedules: schedules || [] }, { status: 200 })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to list markdown schedules' },
      { status: 500 }
    )
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, createMarkdownSchema)
    if (!parsed.ok) return parsed.response

    const {
      product_id,
      variant_id = null,
      promotional_price,
      scheduled_price,
      original_price,
      starts_at,
      ends_at = null,
      campaign_name,
      reason,
      is_active,
    } = parsed.data

    const targetPrice = scheduled_price !== undefined ? scheduled_price : promotional_price!

    const supabase = createServiceRoleClient()

    // Fetch original product price if not supplied
    let actualOriginalPrice = Number(original_price)
    if (!actualOriginalPrice) {
      const { data: prod } = await supabase
        .from('products')
        .select('price')
        .eq('id', product_id)
        .single()
      actualOriginalPrice = prod?.price || 0
    }

    const defaultEndDate = ends_at
      ? new Date(ends_at).toISOString()
      : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()

    const { data, error } = await supabase
      .from('price_schedules')
      .insert({
        product_id,
        variant_id,
        original_price: actualOriginalPrice,
        scheduled_price: Number(targetPrice),
        starts_at: new Date(starts_at).toISOString(),
        ends_at: defaultEndDate,
        reason: reason || campaign_name || 'Promotional Markdown',
        is_active,
        created_at: new Date().toISOString(),
      })
      .select('*')
      .single()

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }

    await triggerStorefrontRevalidation({ path: `/product/${product_id}` }).catch(() => {})
    await triggerStorefrontRevalidation({ path: '/shop' }).catch(() => {})

    return NextResponse.json({ success: true, schedule: data }, { status: 201 })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to schedule markdown' },
      { status: 500 }
    )
  }
}
