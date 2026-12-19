import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { receiveSplitGrnAndPutaway, type SplitItemReceivePayload } from '@repo/supabase/utils'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { withIdempotency } from '@/lib/idempotency'
import { triggerStorefrontRevalidation } from '@/lib/revalidate'
import { optionalUuidSchema, parseJsonBody, UUID_REGEX, uuidSchema } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const destinationSchema = z.object({
  locationId: uuidSchema,
  shelfId: uuidSchema,
  qtyReceived: z.coerce.number().int().min(0).default(0),
  qtyRejected: z.coerce.number().int().min(0).default(0),
  rejectionNotes: z.string().trim().max(500).optional().nullable(),
})

const grnItemSchema = z.object({
  poItemId: optionalUuidSchema,
  variantId: uuidSchema,
  unitCost: z.coerce.number().min(0).optional(),
  rejectedQty: z.coerce.number().int().min(0).optional(),
  rejectionNotes: z.string().trim().max(500).optional().nullable(),
  destinations: z.array(destinationSchema).default([]),
})

const splitGrnBodySchema = z.object({
  challanNumber: z.string().trim().max(50).optional().nullable(),
  freightCost: z.coerce.number().min(0).optional().default(0),
  dutyCost: z.coerce.number().min(0).optional().default(0),
  otherLandedCost: z.coerce.number().min(0).optional().default(0),
  asnId: optionalUuidSchema,
  items: z.array(grnItemSchema).min(1, 'At least one GRN item is required'),
})

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> | { id: string } }
) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const resolvedParams = await Promise.resolve(context.params)
    const poId = resolvedParams?.id
    if (!poId || !UUID_REGEX.test(poId)) {
      return NextResponse.json({ success: false, error: 'Invalid Purchase Order ID' }, { status: 400 })
    }

    const parsed = await parseJsonBody(req, splitGrnBodySchema)
    if (!parsed.ok) return parsed.response

    const { challanNumber, freightCost, dutyCost, otherLandedCost, asnId, items } = parsed.data
    const adminClient = createServiceRoleClient()

    return withIdempotency(
      adminClient,
      req,
      `/api/admin/purchase-orders/${poId}/grn`,
      auth.staff.userId,
      async () => {
        const { data: poRow, error: poErr } = await adminClient
          .from('purchase_orders')
          .select('id, destination_location_id')
          .eq('id', poId)
          .maybeSingle()

        if (poErr || !poRow) {
          return NextResponse.json(
            { success: false, error: 'Purchase Order not found' },
            { status: 404 }
          )
        }

        // Resolve quarantine shelf at PO destination if any item carries top-level rejectedQty without destination entry
        let defaultDestShelfId: string | null = null
        if (items.some((it) => (it.rejectedQty || 0) > 0 && it.destinations.every((d) => d.qtyRejected === 0))) {
          const { data: qrnShelf } = await adminClient
            .from('shelves')
            .select('id, location_zones!inner(type, zone_type)')
            .eq('location_id', poRow.destination_location_id)
            .eq('is_active', true)
            .limit(20)

          const match = (qrnShelf || []).find((s: any) => {
            const zt = String(s.location_zones?.type || s.location_zones?.zone_type || '')
            return zt === 'quarantine' || zt === 'damaged_quarantine'
          })
          defaultDestShelfId = match?.id || null
        }

        const splitsPayload: SplitItemReceivePayload[] = []
        for (const item of items) {
          const destinations = item.destinations
            .filter((d) => d.qtyReceived > 0 || d.qtyRejected > 0)
            .map((d) => ({
              location_id: d.locationId,
              shelf_id: d.shelfId,
              qty_accepted: d.qtyReceived,
              qty_rejected: d.qtyRejected,
              rejection_notes: d.rejectionNotes ?? undefined,
            }))

          const topRejected = item.rejectedQty || 0
          const alreadyRejected = destinations.reduce((s, d) => s + (d.qty_rejected || 0), 0)
          const remainingRejected = Math.max(0, topRejected - alreadyRejected)

          if (remainingRejected > 0) {
            if (destinations.length > 0 && destinations[0]) {
              destinations[0].qty_rejected += remainingRejected
              if (!destinations[0].rejection_notes && item.rejectionNotes) {
                destinations[0].rejection_notes = item.rejectionNotes
              }
            } else {
              if (!defaultDestShelfId) {
                return NextResponse.json(
                  {
                    success: false,
                    error: 'QUARANTINE_SHELF_MISSING: Location has no active quarantine shelf for rejected units',
                  },
                  { status: 422 }
                )
              }
              destinations.push({
                location_id: poRow.destination_location_id,
                shelf_id: defaultDestShelfId,
                qty_accepted: 0,
                qty_rejected: remainingRejected,
                rejection_notes: item.rejectionNotes ?? undefined,
              })
            }
          }

          if (destinations.length > 0) {
            splitsPayload.push({
              order_item_id: item.poItemId || undefined,
              variant_id: item.variantId,
              unit_cost: item.unitCost,
              destinations,
            })
          }
        }

        if (splitsPayload.length === 0) {
          return NextResponse.json(
            { success: false, error: 'At least one accepted or rejected quantity > 0 is required' },
            { status: 400 }
          )
        }

        const res = await receiveSplitGrnAndPutaway(adminClient, {
          poId,
          challanNumber: challanNumber || undefined,
          operatorId: auth.staff.userId || undefined,
          splits: splitsPayload,
          freightCost,
          dutyCost,
          otherLandedCost,
          asnId: asnId || null,
        })

        if (!res.success) {
          return NextResponse.json(
            { success: false, error: res.error || 'Failed to commit split GRN' },
            { status: 422 }
          )
        }

        await Promise.allSettled([
          triggerStorefrontRevalidation({ path: '/' }),
          triggerStorefrontRevalidation({ path: '/shop' }),
          triggerStorefrontRevalidation({ tag: 'products' }),
        ])

        return NextResponse.json(
          {
            success: true,
            grnId: res.grnId,
            grnNumber: res.grnNumber,
            totalAccepted: res.totalAccepted,
            totalRejected: res.totalRejected,
            totalLandedCost: res.totalLandedCost ?? 0,
            poStatus: res.poStatus,
          },
          { status: 201 }
        )
      }
    )
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'GRN processing failed' },
      { status: 500 }
    )
  }
}
