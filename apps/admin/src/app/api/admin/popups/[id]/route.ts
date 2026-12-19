import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { getStorefrontPopupById, saveStorefrontPopup, deleteStorefrontPopup } from '@repo/supabase'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { parseJsonBody, uuidSchema } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const updatePopupSchema = z.record(z.string(), z.unknown())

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
