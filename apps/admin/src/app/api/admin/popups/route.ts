import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { getStorefrontPopups, saveStorefrontPopup } from '@repo/supabase'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { parseJsonBody } from '@/lib/validation'
import { triggerStorefrontRevalidation } from '@/lib/revalidate'

export const dynamic = 'force-dynamic'

const savePopupSchema = z
  .object({
    title: z.string().trim().min(1, 'Popup title is required').max(200).optional(),
    name: z.string().trim().min(1).max(200).optional(),
    type: z.string().trim().min(1).max(64).optional(),
    is_active: z.boolean().optional(),
  })
  .passthrough()

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const supabase = createServiceRoleClient()
    const popups = await getStorefrontPopups(supabase, { activeOnly: false })
    return NextResponse.json({ success: true, popups })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to fetch popups' },
      { status: 500 }
    )
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, savePopupSchema)
    if (!parsed.ok) return parsed.response

    const supabase = createServiceRoleClient()
    const result = await saveStorefrontPopup(supabase, parsed.data as any)

    if (!result.success) {
      return NextResponse.json({ success: false, error: result.error }, { status: 400 })
    }

    triggerStorefrontRevalidation({ path: '/' }).catch(() => {})
    return NextResponse.json({ success: true, popup: result.popup }, { status: 201 })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to create popup campaign' },
      { status: 500 }
    )
  }
}
