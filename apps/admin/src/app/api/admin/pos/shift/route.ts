import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { parseJsonBody, uuidSchema } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const POS_ALLOWED_ROLES = ['admin', 'warehouse_manager', 'store_manager', 'pos_cashier'] as const

const closeShiftSchema = z.object({
  sessionId: uuidSchema.optional().nullable(),
  locationId: uuidSchema,
  terminalId: z.string().trim().min(1).max(64).optional(),
  cashDrop: z.number().finite().min(0).default(0),
})

export async function GET(req: NextRequest) {
  const auth = await requireAdminStaff({ allowedRoles: POS_ALLOWED_ROLES })
  if (!auth.ok) return auth.response

  try {
    const { searchParams } = new URL(req.url)
    const locationId = searchParams.get('locationId')?.trim() || ''
    const supabase = createServiceRoleClient()

    let query = supabase
      .from('pos_sessions')
      .select('*')
      .eq('is_active', true)
      .order('opened_at', { ascending: false })
      .limit(1)

    if (locationId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(locationId)) {
      query = query.eq('location_id', locationId)
    }

    const { data: session, error } = await query.maybeSingle()
    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 400 })
    }

    return NextResponse.json({ success: true, session: session || null })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to fetch active POS shift' },
      { status: 500 }
    )
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAdminStaff({ allowedRoles: POS_ALLOWED_ROLES })
  if (!auth.ok) return auth.response

  const parsed = await parseJsonBody(req, closeShiftSchema)
  if (!parsed.ok) return parsed.response

  try {
    const { sessionId, locationId, cashDrop } = parsed.data
    const supabase = createServiceRoleClient()

    let targetSessionId = sessionId || null
    if (!targetSessionId) {
      const { data: active } = await supabase
        .from('pos_sessions')
        .select('id')
        .eq('location_id', locationId)
        .eq('is_active', true)
        .order('opened_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      targetSessionId = active?.id || null
    }

    if (!targetSessionId) {
      return NextResponse.json({ success: true, closed: false, message: 'No active shift found to close' })
    }

    const { data: updated, error } = await supabase
      .from('pos_sessions')
      .update({
        is_active: false,
        closed_at: new Date().toISOString(),
        closing_cash_balance: cashDrop,
      } as any)
      .eq('id', targetSessionId)
      .select()
      .maybeSingle()

    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 400 })
    }

    return NextResponse.json({ success: true, closed: true, session: updated })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to close POS shift' },
      { status: 500 }
    )
  }
}
