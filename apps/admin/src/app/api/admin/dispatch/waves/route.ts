import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { withIdempotency } from '@/lib/idempotency'
import { parseJsonBody, uuidSchema } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const createWaveSchema = z.object({
  locationId: uuidSchema,
  waveType: z.enum(['bolt_sla', 'batch', 'cluster', 'zone']).default('batch'),
  orderIds: z.array(uuidSchema).optional().nullable(),
  zoneFilter: z.string().trim().max(30).optional().nullable(),
  maxOrders: z.coerce.number().int().min(1).max(100).optional().default(15),
})

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, createWaveSchema)
    if (!parsed.ok) return parsed.response

    const { locationId, waveType, orderIds, zoneFilter, maxOrders } = parsed.data
    const adminClient = createServiceRoleClient()

    return withIdempotency(
      adminClient,
      req,
      '/api/admin/dispatch/waves',
      auth.staff.userId,
      async () => {
        const { data, error } = await adminClient.rpc('create_pick_wave', {
          p_location_id: locationId,
          p_wave_type: waveType,
          p_order_ids: orderIds && orderIds.length > 0 ? orderIds : null,
          p_zone_filter: zoneFilter ? zoneFilter.trim() : null,
          p_max_orders: maxOrders,
          p_operator_id: auth.staff.userId || null,
        })

        if (error) {
          return NextResponse.json(
            { success: false, error: error.message || 'Failed to release pick wave' },
            { status: 422 }
          )
        }

        return NextResponse.json({ success: true, wave: data }, { status: 201 })
      }
    )
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to release pick wave' },
      { status: 500 }
    )
  }
}
