import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { getStorefrontPopupById, saveStorefrontPopup, deleteStorefrontPopup } from '@repo/supabase'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { parseJsonBody, uuidSchema } from '@/lib/validation'
import { triggerStorefrontRevalidation } from '@/lib/revalidate'

export const dynamic = 'force-dynamic'

const ctaSchema = z
  .object({
    text: z.string().trim().max(120).optional(),
    action: z.enum(['navigate', 'copy_code', 'copy_and_apply', 'open_review', 'dismiss']).optional(),
    link: z.string().trim().max(500).optional(),
    coupon_code: z.string().trim().max(100).optional(),
    variant: z.enum(['primary', 'secondary', 'ghost']).optional(),
  })
  .passthrough()

const updatePopupSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    name: z.string().trim().min(1).max(200).optional(),
    headline: z.string().trim().max(300).nullable().optional(),
    subheadline: z.string().trim().max(500).nullable().optional(),
    subtitle: z.string().trim().max(500).nullable().optional(),
    content: z.string().trim().max(2000).nullable().optional(),
    type: z.string().trim().min(1).max(64).optional(),
    surface_tier: z.enum(['top_bar', 'bottom_sheet', 'floating_pill', 'center_modal']).optional(),
    badge_text: z.string().trim().max(120).nullable().optional(),
    banner_image_url: z.string().trim().max(1000).nullable().optional(),
    image_url: z.string().trim().max(1000).nullable().optional(),
    bg_color: z.string().trim().max(64).nullable().optional(),
    text_color: z.string().trim().max(64).nullable().optional(),
    position: z.enum(['center_modal', 'bottom_right', 'bottom_left', 'top_banner', 'bottom_bar']).optional(),
    trigger: z.string().trim().max(64).optional(),
    trigger_type: z.string().trim().max(64).optional(),
    trigger_delay_seconds: z.number().int().min(0).max(300).optional(),
    trigger_delay_ms: z.number().int().min(0).max(300000).optional(),
    trigger_scroll_percentage: z.number().int().min(0).max(100).optional(),
    trigger_scroll_percent: z.number().int().min(0).max(100).optional(),
    frequency: z.string().trim().max(64).optional(),
    cooldown_minutes: z.number().int().min(0).max(10080).optional(),
    target_pages: z.array(z.string().trim().max(200)).optional(),
    start_at: z.string().nullable().optional(),
    end_at: z.string().nullable().optional(),
    starts_at: z.string().nullable().optional(),
    ends_at: z.string().nullable().optional(),
    priority_rank: z.number().int().min(0).max(1000).optional(),
    priority: z.number().int().min(0).max(1000).optional(),
    is_active: z.boolean().optional(),
    promotion_id: uuidSchema.nullable().optional(),
    primary_cta: ctaSchema.nullable().optional(),
    secondary_cta: ctaSchema.nullable().optional(),
    cta_label: z.string().trim().max(120).nullable().optional(),
    cta_link: z.string().trim().max(500).nullable().optional(),
    cta_action: z.string().trim().max(64).optional(),
    secondary_cta_label: z.string().trim().max(120).nullable().optional(),
    secondary_cta_link: z.string().trim().max(500).nullable().optional(),
    secondary_cta_action: z.string().trim().max(64).optional(),
    coupon_code: z.string().trim().max(100).nullable().optional(),
    theme: z.record(z.string(), z.unknown()).optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
  })
  .passthrough()

interface RouteContext {
  params: Promise<{ id: string }> | { id: string }
}

export async function GET(_req: NextRequest, { params }: RouteContext) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const { id } = await Promise.resolve(params)
    const parsedId = uuidSchema.safeParse(id)
    if (!parsedId.success) {
      return NextResponse.json({ success: false, error: 'Invalid Popup ID' }, { status: 400 })
    }

    const supabase = createServiceRoleClient()
    const popup = await getStorefrontPopupById(supabase, parsedId.data)

    if (!popup) {
      return NextResponse.json({ success: false, error: 'Popup not found' }, { status: 404 })
    }

    return NextResponse.json({ success: true, popup })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to fetch popup' },
      { status: 500 }
    )
  }
}

export async function PUT(req: NextRequest, { params }: RouteContext) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const { id } = await Promise.resolve(params)
    const parsedId = uuidSchema.safeParse(id)
    if (!parsedId.success) {
      return NextResponse.json({ success: false, error: 'Invalid Popup ID' }, { status: 400 })
    }

    const parsed = await parseJsonBody(req, updatePopupSchema)
    if (!parsed.ok) return parsed.response

    const supabase = createServiceRoleClient()

    const result = await saveStorefrontPopup(supabase, { ...(parsed.data as any), id: parsedId.data })

    if (!result.success) {
      return NextResponse.json({ success: false, error: result.error }, { status: 400 })
    }

    triggerStorefrontRevalidation({ path: '/' }).catch(() => {})
    return NextResponse.json({ success: true, popup: result.popup })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to update popup' },
      { status: 500 }
    )
  }
}

export async function DELETE(_req: NextRequest, { params }: RouteContext) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const { id } = await Promise.resolve(params)
    const parsedId = uuidSchema.safeParse(id)
    if (!parsedId.success) {
      return NextResponse.json({ success: false, error: 'Invalid Popup ID' }, { status: 400 })
    }

    const supabase = createServiceRoleClient()

    const result = await deleteStorefrontPopup(supabase, parsedId.data)

    if (!result.success) {
      return NextResponse.json({ success: false, error: result.error }, { status: 400 })
    }

    return NextResponse.json({ success: true })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to delete popup' },
      { status: 500 }
    )
  }
}
