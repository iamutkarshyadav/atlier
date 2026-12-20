import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { processBorisReturn } from '@repo/supabase/utils'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { createOutwardCreditNoteForReturn } from '@/lib/gstOutwardHooks'
import { withIdempotency } from '@/lib/idempotency'
import { triggerStorefrontRevalidation } from '@/lib/revalidate'
import { optionalUuidSchema, parseJsonBody, parseSearchParams, UUID_REGEX, uuidSchema } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const POS_ALLOWED_ROLES = ['admin', 'warehouse_manager', 'store_manager', 'pos_cashier'] as const
const QUARANTINE_ZONES = new Set(['quarantine', 'damaged_quarantine', 'fitting_room_quarantine'])
const EXCLUDED_SELLABLE_ZONES = new Set([
  'quarantine',
  'damaged_quarantine',
  'fitting_room_quarantine',
  'courier_transit',
])

const lookupBorisQuerySchema = z.object({
  orderNumber: z.string().trim().min(1, 'Order or invoice reference is required').max(120),
  locationId: optionalUuidSchema,
})

const borisReturnSchema = z.object({
  orderId: uuidSchema,
  orderItemId: uuidSchema,
  locationId: uuidSchema,
  targetShelfId: optionalUuidSchema,
  condition: z.enum(['accepted', 'rejected_damaged', 'pending_qc']),
  refundMode: z.enum(['store_credit', 'original_payment']),
  notes: z.string().trim().max(500).optional().nullable(),
})

async function resolveLocationShelves(adminClient: ReturnType<typeof createServiceRoleClient>, locationId: string) {
  const { data: shelves } = await adminClient
    .from('shelves')
    .select('id, coordinate, barcode, is_active, location_zones(type, zone_type)')
    .eq('location_id', locationId)
    .eq('is_active', true)

  const list = shelves || []
  const sellableShelves = list.filter((s: any) => {
    const zt = String(s.location_zones?.type || s.location_zones?.zone_type || 'bulk_storage')
    return !EXCLUDED_SELLABLE_ZONES.has(zt)
  })
  const quarantineShelves = list.filter((s: any) => {
    const zt = String(s.location_zones?.type || s.location_zones?.zone_type || '')
    return QUARANTINE_ZONES.has(zt)
  })

  const defaultFloorShelf =
    sellableShelves.find((s: any) => String(s.coordinate || '').includes('FLR')) || sellableShelves[0] || null
  const defaultQuarantineShelf =
    quarantineShelves.find((s: any) => String(s.coordinate || '').includes('QRN')) ||
    quarantineShelves[0] ||
    null

  return { defaultFloorShelf, defaultQuarantineShelf, sellableShelves, quarantineShelves }
}

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAdminStaff({ allowedRoles: POS_ALLOWED_ROLES })
    if (!auth.ok) return auth.response

    const query = parseSearchParams(req.url, lookupBorisQuerySchema)
    if (!query.ok) return query.response

    const cleanRef = query.data.orderNumber
    const adminClient = createServiceRoleClient()

    const selectFields = `
      id,
      order_number,
      invoice_number,
      tracking_barcode,
      status,
      total,
      created_at,
      order_items(
        id,
        product_id,
        variant_id,
        quantity,
        unit_price,
        size,
        return_inwarded_at,
        return_refund_mode,
        product:products(id, title, image_url),
        variant:product_variants(id, sku, size)
      )
    `

    const orderQuery = UUID_REGEX.test(cleanRef)
      ? adminClient.from('orders').select(selectFields).eq('id', cleanRef).maybeSingle()
      : adminClient
          .from('orders')
          .select(selectFields)
          .or(`order_number.eq.${cleanRef},invoice_number.eq.${cleanRef},tracking_barcode.eq.${cleanRef}`)
          .maybeSingle()

    const { data: order, error } = await orderQuery
    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 400 })
    }
    if (!order) {
      return NextResponse.json(
        { success: false, error: `No order found matching "${cleanRef}".` },
        { status: 404 }
      )
    }

    let shelfRecommendations: { floorShelf: any; quarantineShelf: any } | null = null
    if (query.data.locationId) {
      const { defaultFloorShelf, defaultQuarantineShelf } = await resolveLocationShelves(
        adminClient,
        query.data.locationId
      )
      shelfRecommendations = {
        floorShelf: defaultFloorShelf
          ? { id: defaultFloorShelf.id, coordinate: defaultFloorShelf.coordinate }
          : null,
        quarantineShelf: defaultQuarantineShelf
          ? { id: defaultQuarantineShelf.id, coordinate: defaultQuarantineShelf.coordinate }
          : null,
      }
    }

    return NextResponse.json({
      success: true,
      order,
      shelfRecommendations,
    })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to look up order for BORIS return' },
      { status: 500 }
    )
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAdminStaff({ allowedRoles: POS_ALLOWED_ROLES })
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, borisReturnSchema)
    if (!parsed.ok) return parsed.response

    const { orderId, orderItemId, locationId, targetShelfId, condition, refundMode, notes } =
      parsed.data
    const adminClient = createServiceRoleClient()
    const operatorUuid =
      auth.staff.userId && UUID_REGEX.test(auth.staff.userId) ? auth.staff.userId : null

    return withIdempotency(
      adminClient,
      req,
      '/api/admin/pos/boris',
      operatorUuid,
      async () => {
        const { defaultFloorShelf, defaultQuarantineShelf, sellableShelves, quarantineShelves } =
          await resolveLocationShelves(adminClient, locationId)

        let resolvedShelfId: string | null = null
        let resolvedShelfCoord = ''

        if (condition === 'accepted') {
          const matchedSellable = targetShelfId
            ? sellableShelves.find((s: any) => s.id === targetShelfId)
            : null
          const chosen = matchedSellable || defaultFloorShelf
          if (!chosen) {
            return NextResponse.json(
              {
                success: false,
                error: 'No active sellable shelf found at this location for accepted BORIS restock.',
              },
              { status: 422 }
            )
          }
          resolvedShelfId = chosen.id
          resolvedShelfCoord = chosen.coordinate
        } else {
          // Damaged / pending_qc MUST go to a verified quarantine shelf — never floorShelfId
          const matchedQrn = targetShelfId
            ? quarantineShelves.find((s: any) => s.id === targetShelfId)
            : null
          const chosen = matchedQrn || defaultQuarantineShelf
          if (!chosen) {
            return NextResponse.json(
              {
                success: false,
                error: 'QUARANTINE_SHELF_MISSING: No active quarantine bin exists at this location for damaged returns.',
              },
              { status: 422 }
            )
          }
          resolvedShelfId = chosen.id
          resolvedShelfCoord = chosen.coordinate
        }

        const res = await processBorisReturn(adminClient, {
          orderId,
          orderItemId,
          locationId,
          targetShelfId: resolvedShelfId!,
          condition,
          refundMode,
          operatorId: operatorUuid as any,
          notes: notes || null,
        })

        if (!res.success) {
          return NextResponse.json(
            { success: false, error: res.error || 'BORIS return failed' },
            { status: 422 }
          )
        }

        // Auto-issue outward Credit Note for accepted/refunded BORIS return
        if (condition === 'accepted') {
          const { data: oiRow } = await adminClient
            .from('order_items')
            .select('unit_price, quantity')
            .eq('id', orderItemId)
            .maybeSingle()
          const grossAmt = Number(oiRow?.unit_price || 0) * Math.max(1, Number(oiRow?.quantity || 1))
          if (grossAmt > 0) {
            await createOutwardCreditNoteForReturn(adminClient as any, {
              orderId,
              grossRefundAmount: grossAmt,
              reason: notes || `BORIS return (${refundMode})`,
              userId: operatorUuid,
            })
          }
        }

        await Promise.allSettled([
          triggerStorefrontRevalidation({ path: '/' }),
          triggerStorefrontRevalidation({ path: '/shop' }),
          triggerStorefrontRevalidation({ tag: 'products' }),
        ])

        return NextResponse.json({
          success: true,
          refundMode: res.refundMode,
          restockedShelfId: res.restockedShelfId,
          restockedShelfCoordinate: resolvedShelfCoord,
          condition: res.condition,
        })
      }
    )
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'BORIS return processing error' },
      { status: 500 }
    )
  }
}
