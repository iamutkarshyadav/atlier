import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { withIdempotency } from '@/lib/idempotency'
import { parseJsonBody, uuidSchema } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const wavePickSchema = z.object({
  pickTaskId: uuidSchema,
  scannedBinBarcode: z.string().trim().max(100).optional().nullable(),
  scannedItemBarcode: z.string().trim().max(100).optional().nullable(),
})

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, wavePickSchema)
    if (!parsed.ok) return parsed.response

    const { pickTaskId, scannedBinBarcode, scannedItemBarcode } = parsed.data
    const adminClient = createServiceRoleClient()

    return withIdempotency(
      adminClient,
      req,
      '/api/admin/dispatch/waves/pick',
      auth.staff.userId,
      async () => {
        const { data, error } = await adminClient.rpc('confirm_wave_pick_task', {
          p_pick_task_id: pickTaskId,
          p_scanned_bin_barcode: scannedBinBarcode ? scannedBinBarcode.trim() : null,
          p_scanned_item_barcode: scannedItemBarcode ? scannedItemBarcode.trim() : null,
          p_operator_id: auth.staff.userId || null,
        })

        if (error) {
          return NextResponse.json(
            { success: false, error: error.message || 'Wave pick confirmation failed' },
            { status: 422 }
          )
        }

        return NextResponse.json({ success: true, result: data }, { status: 200 })
      }
    )
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Wave pick confirmation failed' },
      { status: 500 }
    )
  }
}
