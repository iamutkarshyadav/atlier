import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createServiceRoleClient } from '@repo/supabase/server'
import { confirmShelfPick } from '@repo/supabase/utils'
import { requireAdminStaff } from '@/lib/adminAuth'
import { parseJsonBody, uuidSchema } from '@/lib/validation'
import { bookEkartShipment, getCourierRuntimeStatus } from '@/lib/courier/router'
import { evaluateOrderPipeline, selectBestFulfillmentLocation } from '@/lib/courier/pipeline'
import { triggerStorefrontRevalidation } from '@/lib/revalidate'

export const dynamic = 'force-dynamic'

const pipelineActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('auto_route_order'),
    orderId: uuidSchema,
    autoBookEkart: z.boolean().optional().default(true),
  }),
  z.object({
    action: z.literal('book_ekart'),
    orderId: uuidSchema,
    weightGrams: z.coerce.number().int().min(100).max(50000).optional(),
  }),
  z.object({
    action: z.literal('auto_route_batch'),
    orderIds: z.array(uuidSchema).min(1).max(50),
    autoBookEkart: z.boolean().optional().default(true),
  }),
])

async function tryBatchPickOrder(
  adminClient: any,
  orderId: string,
  locationId: string | null,
  operatorId: string | null
): Promise<{ pickedCount: number; totalUnpicked: number; note?: string }> {
  const { data: items } = await adminClient
    .from('order_items')
    .select('id, variant_id, quantity, picked_quantity, pick_status')
    .eq('order_id', orderId)

  const unpicked = (items || []).filter(
    (it: any) => it.pick_status !== 'picked' && Number(it.picked_quantity || 0) < Number(it.quantity || 1)
  )
  if (unpicked.length === 0) {
    return { pickedCount: 0, totalUnpicked: 0 }
  }

  const [{ data: shelves }, { data: zones }] = await Promise.all([
    adminClient.from('shelves').select('id, location_id, zone_id, barcode, coordinate').eq('is_active', true),
    adminClient.from('location_zones').select('id, type, zone_type'),
  ])

  const zoneTypes = new Map<string, string>(
    (zones || []).map((z: any) => [z.id, String(z.type || z.zone_type || 'bulk_storage')])
  )

  const validShelfMap = new Map<string, any>()
  for (const sh of shelves || []) {
    if (locationId && sh.location_id !== locationId) continue
    const zt = zoneTypes.get(sh.zone_id) || 'bulk_storage'
    if (
      zt !== 'quarantine' &&
      zt !== 'damaged_quarantine' &&
      zt !== 'courier_transit' &&
      zt !== 'fitting_room_quarantine'
    ) {
      validShelfMap.set(sh.id, sh)
    }
  }

  let pickedCount = 0
  for (const item of unpicked) {
    if (!item.variant_id) continue
    const { data: candidates } = await adminClient
      .from('shelf_inventory')
      .select('shelf_id, quantity')
      .eq('variant_id', item.variant_id)
      .gte('quantity', item.quantity || 1)
      .order('quantity', { ascending: false })

    const chosen = (candidates || []).find((c: any) => validShelfMap.has(c.shelf_id))
    if (!chosen) continue
    const shelf = validShelfMap.get(chosen.shelf_id)

    const pickRes = await confirmShelfPick(adminClient, {
      orderItemId: item.id,
      scannedShelfBarcode: shelf.barcode || shelf.coordinate || shelf.id,
      operatorId,
      toteId: `AUTO-${orderId.slice(0, 6).toUpperCase()}`,
    })
    if (pickRes.success) pickedCount++
  }

  return {
    pickedCount,
    totalUnpicked: unpicked.length,
    note:
      pickedCount < unpicked.length
        ? `${pickedCount}/${unpicked.length} item(s) auto-picked; remaining need shelf stock or manual pick in Outbound Dispatch.`
        : undefined,
  }
}

async function processSingleOrderRoute(
  adminClient: any,
  orderId: string,
  locations: any[],
  operatorId: string | null,
  autoBookEkart: boolean
) {
  const { data: order, error } = await adminClient
    .from('orders')
    .select('*, order_items(id, variant_id, quantity, picked_quantity, pick_status)')
    .eq('id', orderId)
    .maybeSingle()

  if (error || !order) {
    return { orderId, ok: false, error: 'Order not found' }
  }

  const evalRes = evaluateOrderPipeline(order)
  if (evalRes.stage === 'cancelled' || evalRes.stage === 'delivered') {
    return { orderId, orderNumber: order.order_number, ok: true, skipped: true, reason: `Already ${evalRes.stage}` }
  }

  const chosenLoc = selectBestFulfillmentLocation(order, locations)
  const patch: Record<string, any> = { updated_at: new Date().toISOString() }

  if (chosenLoc && !order.fulfillment_location_id) {
    patch.fulfillment_location_id = chosenLoc.id
  }

  if (order.status === 'pending' && !evalRes.isOfflinePos) {
    patch.status = 'processing'
  }

  // Try shelf auto-pick if sellable shelf stock exists
  const pickOutcome = !evalRes.isOfflinePos
    ? await tryBatchPickOrder(adminClient, orderId, chosenLoc?.id || null, operatorId)
    : { pickedCount: 0, totalUnpicked: 0 }

  let awbBooked = false
  let awbCode: string | null = order.awb_code || null
  let carrierName: string | null = order.carrier_name || null
  let trackingUrl: string | null = order.carrier_tracking_url || null

  // Auto-book Ekart for standard online/endless-aisle orders (never Bolt or POS)
  if (autoBookEkart && !evalRes.isOfflinePos && !evalRes.isBolt && !awbCode) {
    const shipment = await bookEkartShipment({
      orderId: order.id,
      orderNumber: order.order_number || order.id.slice(0, 8),
      customerName: order.customer_name || 'Customer',
      customerPhone: order.customer_phone || order.phone || '',
      shippingAddress: order.shipping_address || '',
      pincode: order.shipping_pincode || order.pincode || '560001',
      city: order.shipping_city || order.city || '',
      state: order.shipping_state || order.state || '',
      weightGrams: 500,
      codAmount: order.payment_method === 'cod' ? Number(order.total || 0) : 0,
      declaredValue: Number(order.total || 0),
      originPincode: chosenLoc?.pincode || '560001',
      originLocationCode: chosenLoc?.code || null,
    })

    awbCode = shipment.awbCode
    carrierName = shipment.carrierName
    trackingUrl = shipment.trackingUrl
    patch.awb_code = shipment.awbCode
    patch.carrier_name = shipment.carrierName
    patch.carrier_tracking_url = shipment.trackingUrl
    awbBooked = true

    // If all items are picked, advance cleanly to out_for_delivery / pickup scheduled
    const allPickedNow =
      pickOutcome.totalUnpicked === 0 || pickOutcome.pickedCount === pickOutcome.totalUnpicked
    if (allPickedNow) {
      patch.status = 'out_for_delivery'
    }
  }

  const { data: updated, error: updErr } = await adminClient
    .from('orders')
    .update(patch)
    .eq('id', orderId)
    .select('*, order_items(*)')
    .single()

  if (updErr) {
    return { orderId, orderNumber: order.order_number, ok: false, error: updErr.message }
  }

  return {
    orderId,
    orderNumber: order.order_number,
    ok: true,
    assignedLocationCode: chosenLoc?.code || null,
    pickedCount: pickOutcome.pickedCount,
    pickNote: pickOutcome.note,
    awbBooked,
    awbCode,
    carrierName,
    trackingUrl,
    order: updated,
  }
}

export async function GET() {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response
    return NextResponse.json({ success: true, runtime: getCourierRuntimeStatus() })
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to read courier status' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, pipelineActionSchema)
    if (!parsed.ok) return parsed.response

    const adminClient = createServiceRoleClient()
    const { data: locations } = await adminClient
      .from('locations')
      .select('id, code, type, is_active, online_fulfillment_priority, pincode')
      .eq('is_active', true)

    const locs = locations || []

    if (parsed.data.action === 'book_ekart') {
      const { data: orderRaw } = await adminClient
        .from('orders')
        .select('*, order_items(*)')
        .eq('id', parsed.data.orderId)
        .maybeSingle()

      if (!orderRaw) {
        return NextResponse.json({ error: 'Order not found' }, { status: 404 })
      }
      const order = orderRaw as any

      const chosenLoc = selectBestFulfillmentLocation(order, locs)
      const shipment = await bookEkartShipment({
        orderId: order.id,
        orderNumber: order.order_number || order.id.slice(0, 8),
        customerName: order.customer_name || order.recipient_name || 'Customer',
        customerPhone: order.customer_phone || order.phone || '',
        shippingAddress: order.shipping_address || '',
        pincode: order.shipping_pincode || order.pincode || '560001',
        city: order.shipping_city || order.city || '',
        state: order.shipping_state || order.state || '',
        weightGrams: parsed.data.weightGrams || 500,
        codAmount:
          order.payment_method === 'cod' || order.pos_payment_method === 'cod'
            ? Number(order.total || 0)
            : 0,
        declaredValue: Number(order.total || 0),
        originPincode: chosenLoc?.pincode || '560001',
        originLocationCode: chosenLoc?.code || null,
      })

      const { data: updated, error: updErr } = await (adminClient as any)
        .from('orders')
        .update({
          awb_code: shipment.awbCode,
          carrier_name: shipment.carrierName,
          carrier_tracking_url: shipment.trackingUrl,
          fulfillment_location_id: order.fulfillment_location_id || chosenLoc?.id || null,
          status: order.status === 'pending' || order.status === 'processing' ? 'out_for_delivery' : order.status,
          updated_at: new Date().toISOString(),
        })
        .eq('id', order.id)
        .select('*, order_items(*)')
        .single()

      if (updErr) {
        return NextResponse.json({ error: updErr.message }, { status: 400 })
      }

      await triggerStorefrontRevalidation({ path: '/orders' })
      return NextResponse.json({
        success: true,
        shipment,
        order: updated,
      })
    }

    if (parsed.data.action === 'auto_route_order') {
      const result = await processSingleOrderRoute(
        adminClient,
        parsed.data.orderId,
        locs,
        auth.staff.userId || null,
        parsed.data.autoBookEkart
      )
      if (!result.ok) {
        return NextResponse.json({ error: result.error }, { status: 400 })
      }
      await triggerStorefrontRevalidation({ path: '/orders' })
      return NextResponse.json({ success: true, ...result })
    }

    // auto_route_batch
    const results = []
    for (const orderId of parsed.data.orderIds) {
      const res = await processSingleOrderRoute(
        adminClient,
        orderId,
        locs,
        auth.staff.userId || null,
        parsed.data.autoBookEkart
      )
      results.push(res)
    }

    const routedCount = results.filter((r) => r.ok && !r.skipped).length
    const awbCount = results.filter((r) => r.awbBooked).length
    const failedCount = results.filter((r) => !r.ok).length

    await triggerStorefrontRevalidation({ path: '/orders' })
    return NextResponse.json({
      success: failedCount === 0 || routedCount > 0,
      routedCount,
      awbCount,
      failedCount,
      results,
    })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Pipeline auto-routing failed' },
      { status: 500 }
    )
  }
}
