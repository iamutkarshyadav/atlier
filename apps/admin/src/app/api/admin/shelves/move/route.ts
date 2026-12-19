import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { withIdempotency } from '@/lib/idempotency'
import { optionalUuidSchema, parseJsonBody, uuidSchema } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const moveShelfSchema = z
  .object({
    locationId: optionalUuidSchema,
    fromShelfId: uuidSchema,
    toShelfId: uuidSchema,
    variantId: uuidSchema,
    quantity: z.coerce.number().int().positive('Quantity must be at least 1'),
    reason: z.string().trim().max(500).optional().nullable(),
    notes: z.string().trim().max(500).optional().nullable(),
  })
  .refine((data) => data.fromShelfId !== data.toShelfId, {
    message: 'Source and destination shelf cannot be identical',
    path: ['toShelfId'],
  })

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, moveShelfSchema)
    if (!parsed.ok) return parsed.response

    const { locationId, fromShelfId, toShelfId, variantId, quantity, reason, notes } = parsed.data
    const adminClient = createServiceRoleClient()

    return withIdempotency(
      adminClient,
      req,
      '/api/admin/shelves/move',
      auth.staff.userId,
      async () => {
        let resolvedLocationId = locationId
        if (!resolvedLocationId) {
          const { data: sourceShelf, error: shelfErr } = await adminClient
            .from('shelves')
            .select('location_id')
            .eq('id', fromShelfId)
            .maybeSingle()

          if (shelfErr || !sourceShelf?.location_id) {
            return NextResponse.json(
              { success: false, error: 'Source shelf not found' },
              { status: 404 }
            )
          }
          resolvedLocationId = sourceShelf.location_id
        }

        const { data, error } = await (adminClient.rpc as any)('move_shelf_stock', {
          p_location_id: resolvedLocationId,
          p_from_shelf_id: fromShelfId,
          p_to_shelf_id: toShelfId,
          p_variant_id: variantId,
          p_quantity: quantity,
          p_operator_id: auth.staff.userId || null,
          p_notes: notes ?? reason ?? null,
        })

        if (error) {
          return NextResponse.json(
            { success: false, error: error.message || 'Failed to move shelf inventory' },
            { status: 422 }
          )
        }

        return NextResponse.json({
          success: true,
          quantityMoved: data?.quantity_moved ?? quantity,
          locationOnHand: data?.location_on_hand,
          locationId: resolvedLocationId,
        })
      }
    )
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Shelf stock relocation failed' },
      { status: 500 }
    )
  }
}
