import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import {
  approveAndInwardReturnRequest,
  inwardBoltReturnsAtDock,
} from '@repo/supabase/utils'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { createOutwardCreditNoteForReturn } from '@/lib/gstOutwardHooks'
import { withIdempotency } from '@/lib/idempotency'
import { triggerStorefrontRevalidation } from '@/lib/revalidate'
import { optionalUuidSchema, parseJsonBody, uuidSchema } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const qcConditionSchema = z.enum([
  'pass',
  'damaged',
  'pending_qc',
  'accepted',
  'rejected_damaged',
])

const boltReturnSchema = z.object({
  stream: z.literal('bolt'),
  orderId: uuidSchema,
  orderItemId: uuidSchema,
  variantId: uuidSchema,
  qcCondition: qcConditionSchema,
  targetShelfId: optionalUuidSchema,
  refundMode: z.string().trim().max(50).optional().nullable(),
  productId: optionalUuidSchema,
})

const storefrontReturnSchema = z.object({
  stream: z.literal('storefront'),
  returnRequestId: uuidSchema,
  action: z.enum(['approve_pickup', 'reject', 'inward_complete']),
  qcCondition: qcConditionSchema.optional().default('accepted'),
  targetShelfId: optionalUuidSchema,
  notes: z.string().trim().max(500).optional().nullable(),
  productId: optionalUuidSchema,
})

const returnsPostSchema = z.discriminatedUnion('stream', [
  boltReturnSchema,
  storefrontReturnSchema,
])

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const { searchParams } = new URL(req.url)
    const rawLocationId = searchParams.get('locationId')?.trim() || ''
    const locationId =
      rawLocationId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawLocationId)
        ? rawLocationId
        : null
    const adminClient = createServiceRoleClient()

    let ordersQuery = adminClient
      .from('orders')
      .select(
        'id, order_number, delivery_mode, order_type, shipping_address, fulfillment_location_id, updated_at, order_items(*, product:products(id, title), variant:product_variants(id, sku, size, stock))'
      )
      .or('delivery_mode.eq.try_on,order_type.eq.bolt_try_on')
      .order('updated_at', { ascending: false })
      .limit(100)

    if (locationId) {
      ordersQuery = ordersQuery.eq('fulfillment_location_id', locationId)
    }

    let shelvesQuery = adminClient
      .from('shelves')
      .select('id, location_id, zone_id, coordinate, barcode, is_active')
      .eq('is_active', true)
      .order('coordinate', { ascending: true })

    if (locationId) {
      shelvesQuery = shelvesQuery.eq('location_id', locationId)
    }

    const [ordersRes, returnReqRes, shelvesRes, zonesRes] = await Promise.all([
      ordersQuery,
      adminClient
        .from('return_requests')
        .select(
          '*, order:orders(id, order_number, shipping_address, fulfillment_location_id), order_item:order_items(id, product_id, variant_id, size, quantity, unit_price, return_inwarded_at, product:products(id, title), variant:product_variants(id, sku, size, stock))'
        )
        .order('created_at', { ascending: false })
        .limit(150),
      shelvesQuery,
      adminClient.from('location_zones').select('id, type, zone_type'),
    ])

    const zoneTypes = new Map<string, string>(
      ((zonesRes.data || []) as Array<Record<string, any>>).map((z) => [
        z.id,
        String(z.type || z.zone_type || 'bulk_storage'),
      ])
    )

    const sellableShelves: any[] = []
    let quarantineShelf: any = null

    for (const sh of shelvesRes.data || []) {
      if (locationId && sh.location_id !== locationId) continue
      const zt = zoneTypes.get(sh.zone_id) || 'bulk_storage'
      if (zt === 'quarantine' || zt === 'damaged_quarantine') {
        if (!quarantineShelf || zt === 'quarantine') {
          quarantineShelf = { ...sh, zone_type: zt }
        }
      } else if (zt !== 'courier_transit' && zt !== 'fitting_room_quarantine') {
        sellableShelves.push({ ...sh, zone_type: zt })
      }
    }

    const boltReturns: any[] = []
    for (const ord of ordersRes.data || []) {
      for (const item of ord.order_items || []) {
        if (item.is_kept === false || item.try_on_decision === 'rejected') {
          boltReturns.push({
            orderId: ord.id,
            orderNumber: ord.order_number || `ATL-ORD-${ord.id.slice(0, 6).toUpperCase()}`,
            orderItemId: item.id,
            productId: item.product_id,
            variantId: item.variant_id || item.variant?.id || '',
            customerName: ord.shipping_address?.split(',')[0] || 'Customer',
            customerAddress: ord.shipping_address || '',
            productTitle: item.product?.title || 'Tailored Garment',
            size: item.size || item.variant?.size || 'OS',
            sku: item.variant?.sku || 'SKU',
            quantity: item.quantity || 1,
            unitPrice: Number(item.unit_price || 0),
            rejectionReason: item.rejection_reason || 'Doorstep try-on return',
            refundMode: item.return_refund_mode || 'original_payment',
            returnInwardedAt: item.return_inwarded_at || null,
            isRestocked: Boolean(item.return_inwarded_at),
          })
        }
      }
    }

    const filteredReturnReqs = locationId
      ? (returnReqRes.data || []).filter((r: any) => r.order?.fulfillment_location_id === locationId)
      : (returnReqRes.data || [])

    const exchangeProductIds = Array.from(
      new Set(
        filteredReturnReqs
          .filter((r: any) => r.request_type === 'exchange' && r.order_item?.product_id)
          .map((r: any) => r.order_item.product_id as string)
      )
    )

    let variantsAll: Array<{ id: string; product_id: string; size: string; sku: string; stock: number }> = []
    if (exchangeProductIds.length > 0) {
      const { data: vRows } = await adminClient
        .from('product_variants')
        .select('id, product_id, size, sku, stock')
        .in('product_id', exchangeProductIds)
      variantsAll = (vRows || []) as any[]
    }

    const storefrontReturns = filteredReturnReqs.map((reqRow: any) => {
      const oi = reqRow.order_item
      let replacementAvailableStock: number | null = null
      if (reqRow.request_type === 'exchange' && reqRow.replacement_size && oi?.product_id) {
        const replVar = variantsAll.find(
          (v) => v.product_id === oi.product_id && v.size === reqRow.replacement_size
        )
        replacementAvailableStock = replVar ? Number(replVar.stock || 0) : 0
      }

      return {
        ...reqRow,
        orderNumber: reqRow.order?.order_number || reqRow.order_id?.slice(0, 8),
        customerName: reqRow.order?.shipping_address?.split(',')[0] || 'Customer',
        productTitle: oi?.product?.title || 'Garment',
        sku: oi?.variant?.sku || 'SKU',
        size: oi?.size || oi?.variant?.size || 'OS',
        quantity: oi?.quantity || 1,
        unitPrice: Number(oi?.unit_price || 0),
        returnInwardedAt: oi?.return_inwarded_at || null,
        replacementAvailableStock,
      }
    })

    return NextResponse.json({
      boltReturns,
      storefrontReturns,
      sellableShelves,
      quarantineShelf,
    })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to load returns queue' },
      { status: 500 }
    )
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, returnsPostSchema)
    if (!parsed.ok) return parsed.response

    const payload = parsed.data
    const adminClient = createServiceRoleClient()

    return withIdempotency(
      adminClient,
      req,
      '/api/admin/returns',
      auth.staff.userId,
      async () => {
        if (payload.stream === 'bolt') {
          const {
            orderId,
            orderItemId,
            variantId,
            qcCondition,
            targetShelfId,
            refundMode,
            productId,
          } = payload

          const res = await inwardBoltReturnsAtDock(adminClient, {
            orderId,
            returnItems: [
              {
                order_item_id: orderItemId,
                variant_id: variantId,
                qc_condition: qcCondition,
                target_shelf_id: targetShelfId || null,
                refund_mode: refundMode || 'original_payment',
              },
            ],
            operatorId: auth.staff.userId || null,
          })

          if (!res.success) {
            return NextResponse.json(
              { error: res.error || 'Bolt dock inward failed' },
              { status: 422 }
            )
          }

          if (qcCondition === 'pass' || qcCondition === 'accepted') {
            await Promise.all([
              triggerStorefrontRevalidation({ path: '/shop' }),
              productId
                ? triggerStorefrontRevalidation({ path: `/product/${productId}` })
                : Promise.resolve(),
            ])
          }

          return NextResponse.json({ success: true, result: res.data })
        }

        // stream === 'storefront'
        const { returnRequestId, action, qcCondition, targetShelfId, notes, productId } = payload

        const res = await approveAndInwardReturnRequest(adminClient, {
          returnRequestId,
          action,
          qcCondition: qcCondition || 'accepted',
          targetShelfId: targetShelfId || null,
          operatorId: auth.staff.userId || null,
          notes: notes || null,
        })

        if (!res.success) {
          return NextResponse.json(
            { error: res.error || 'Return request action failed' },
            { status: 422 }
          )
        }

        if (action === 'inward_complete') {
          const { data: rrRow } = await adminClient
            .from('return_requests')
            .select('order_id, request_type, order_item:order_items(unit_price, quantity)')
            .eq('id', returnRequestId)
            .maybeSingle()
          if (rrRow?.order_id && rrRow?.request_type !== 'exchange') {
            const oi: any = rrRow.order_item
            const grossAmt = Number(oi?.unit_price || 0) * Math.max(1, Number(oi?.quantity || 1))
            if (grossAmt > 0) {
              await createOutwardCreditNoteForReturn(adminClient as any, {
                orderId: rrRow.order_id,
                grossRefundAmount: grossAmt,
                reason: notes || 'Storefront return inward completed',
                userId: auth.staff.userId || null,
              })
            }
          }

          await Promise.all([
            triggerStorefrontRevalidation({ path: '/shop' }),
            productId
              ? triggerStorefrontRevalidation({ path: `/product/${productId}` })
              : Promise.resolve(),
          ])
        }

        return NextResponse.json({
          success: true,
          status: res.status,
          exchangeOutOfStock: res.exchangeOutOfStock,
          fallbackAction: res.fallbackAction,
          result: res.data,
        })
      }
    )
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Return processing error' },
      { status: 500 }
    )
  }
}
