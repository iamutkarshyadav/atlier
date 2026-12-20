import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { z } from 'zod'
import { triggerStorefrontRevalidation } from '@/lib/revalidate'
import { requireAdminStaff } from '@/lib/adminAuth'
import { optionalUuidSchema, parseJsonBody, uuidSchema } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const patchMarkdownSchema = z.object({
  variant_id: optionalUuidSchema,
  original_price: z.coerce.number().min(0).optional(),
  scheduled_price: z.coerce.number().min(0).optional(),
  promotional_price: z.coerce.number().min(0).optional(),
  starts_at: z.string().trim().min(1).optional(),
  ends_at: z.string().trim().nullable().optional(),
  reason: z.string().trim().max(500).nullable().optional(),
  campaign_name: z.string().trim().max(200).nullable().optional(),
  is_active: z.boolean().optional(),
})

export async function PATCH(
  req: NextRequest,
  context: { params: { id: string } }
) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsedId = uuidSchema.safeParse(context.params?.id)
    if (!parsedId.success) {
      return NextResponse.json({ error: 'Invalid schedule ID' }, { status: 400 })
    }

    const parsed = await parseJsonBody(req, patchMarkdownSchema)
    if (!parsed.ok) return parsed.response

    const body = parsed.data
    const patch: Record<string, any> = {}

    if (body.variant_id !== undefined) patch.variant_id = body.variant_id || null
    if (body.original_price !== undefined) patch.original_price = Number(body.original_price)
    if (body.scheduled_price !== undefined) patch.scheduled_price = Number(body.scheduled_price)
    else if (body.promotional_price !== undefined) patch.scheduled_price = Number(body.promotional_price)
    if (body.starts_at !== undefined) patch.starts_at = new Date(body.starts_at).toISOString()
    if (body.ends_at !== undefined) {
      patch.ends_at = body.ends_at ? new Date(body.ends_at).toISOString() : null
    }
    if (body.reason !== undefined) patch.reason = body.reason
    else if (body.campaign_name !== undefined) patch.reason = body.campaign_name
    if (body.is_active !== undefined) patch.is_active = body.is_active

    if (Object.keys(patch).length === 0) {
      return NextResponse.json({ error: 'No fields to update' }, { status: 400 })
    }

    const supabase = createServiceRoleClient()
    const { data, error } = await (supabase as any)
      .from('price_schedules')
      .update(patch)
      .eq('id', parsedId.data)
      .select(`
        *,
        product:products(id, title, price, cost_price),
        variant:product_variants(id, sku, size)
      `)
      .single()

    if (error || !data) {
      return NextResponse.json({ error: error?.message || 'Schedule not found' }, { status: 400 })
    }

    await Promise.allSettled([
      triggerStorefrontRevalidation({ path: `/product/${data.product_id}` }),
      triggerStorefrontRevalidation({ path: '/shop' }),
    ])

    return NextResponse.json({ success: true, schedule: data })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to update markdown schedule' },
      { status: 500 }
    )
  }
}

export async function DELETE(
  _req: NextRequest,
  context: { params: { id: string } }
) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsedId = uuidSchema.safeParse(context.params?.id)
    if (!parsedId.success) {
      return NextResponse.json({ error: 'Invalid schedule ID' }, { status: 400 })
    }

    const supabase = createServiceRoleClient()
    const { data: existing } = await supabase
      .from('price_schedules')
      .select('id, product_id')
      .eq('id', parsedId.data)
      .maybeSingle()

    const { error } = await supabase
      .from('price_schedules')
      .delete()
      .eq('id', parsedId.data)

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }

    if (existing?.product_id) {
      await Promise.allSettled([
        triggerStorefrontRevalidation({ path: `/product/${existing.product_id}` }),
        triggerStorefrontRevalidation({ path: '/shop' }),
      ])
    }

    return NextResponse.json({ success: true })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to delete markdown schedule' },
      { status: 500 }
    )
  }
}
