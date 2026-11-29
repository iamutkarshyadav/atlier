import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { confirmShelfPick } from '@repo/supabase/utils'
import { resolveAdminStaffContext } from '@/lib/adminAuth'
import { triggerStorefrontRevalidation } from '@/lib/revalidate'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  try {
    const auth = await resolveAdminStaffContext()
    if (!auth.authorized && process.env.NODE_ENV === 'production') {
      return NextResponse.json({ error: 'Unauthorized: Staff session required' }, { status: 401 })
    }

    const { searchParams } = new URL(req.url)
    const requestedLocId = searchParams.get('locationId')
    const adminClient = createServiceRoleClient()

    const [locsRes, ordersRes, couriersRes, shelvesRes, zonesRes, shelfInvRes] = await Promise.all([
      adminClient
        .from('locations')
        .select('*')
        .eq('is_active', true)
        .order('online_fulfillment_priority', { ascending: true }),
      adminClient
        .from('orders')
        .select(
          '*, order_items(*, product:products(id, title, image_url, price, material), variant:product_variants(id, sku, barcode, size, color))'
        )
        .in('status', ['pending', 'processing', 'out_for_delivery'])
        .order('created_at', { ascending: false })
        .limit(120),
      adminClient
        .from('users')
        .select('id, name, phone, email, role')
        .in('role', ['delivery', 'delivery_partner']),
      adminClient
        .from('shelves')
        .select('id, location_id, zone_id, coordinate, barcode, max_unit_capacity, is_active')
        .eq('is_active', true)
        .order('coordinate', { ascending: true }),
      adminClient.from('location_zones').select('*'),
      adminClient.from('shelf_inventory').select('shelf_id, variant_id, quantity'),
    ])

    const locations = locsRes.data || []
    const activeLoc =
      locations.find((l) => l.id === requestedLocId) || locations[0] || null
    const targetLocId = activeLoc?.id || null

    const zoneById = new Map<string, { name: string; type: string }>()
    for (const z of (zonesRes.data || []) as Array<Record<string, any>>) {
      zoneById.set(z.id, {
        name: String(z.name || 'Bulk Storage'),
        type: String(z.type || z.zone_type || 'bulk_storage'),
      })
    }

    const shelfById = new Map<string, any>()
    const sellableShelves: any[] = []
    let quarantineShelf: any = null

    for (const sh of shelvesRes.data || []) {
      const zoneMeta = zoneById.get(sh.zone_id) || { name: 'Bulk Storage', type: 'bulk_storage' }
      const enriched = {
        ...sh,
        zone_name: zoneMeta.name,
        zone_type: zoneMeta.type,
      }
      shelfById.set(sh.id, enriched)

      if (!targetLocId || sh.location_id === targetLocId) {
        if (zoneMeta.type === 'quarantine' || zoneMeta.type === 'damaged_quarantine') {
          if (!quarantineShelf || zoneMeta.type === 'quarantine') {
            quarantineShelf = enriched
          }
        } else if (
          zoneMeta.type !== 'courier_transit' &&
          zoneMeta.type !== 'fitting_room_quarantine'
        ) {
          sellableShelves.push(enriched)
        }
      }
    }

    // Index candidate shelves per variant at active location (only shelves with qty > 0)
    const candidateBinsByVariant: Record<
      string,
      Array<{ shelf_id: string; coordinate: string; barcode: string; zone_name: string; quantity: number }>
    > = {}

    for (const row of shelfInvRes.data || []) {
      if ((row.quantity || 0) <= 0) continue
      const sh = shelfById.get(row.shelf_id)
      if (!sh) continue
      if (targetLocId && sh.location_id !== targetLocId) continue
      if (
        sh.zone_type === 'quarantine' ||
        sh.zone_type === 'damaged_quarantine' ||
        sh.zone_type === 'courier_transit' ||
        sh.zone_type === 'fitting_room_quarantine'
      ) {
        continue
      }

      if (!candidateBinsByVariant[row.variant_id]) {
        candidateBinsByVariant[row.variant_id] = []
      }
      candidateBinsByVariant[row.variant_id].push({
        shelf_id: sh.id,
        coordinate: sh.coordinate,
        barcode: sh.barcode || sh.coordinate,
        zone_name: sh.zone_name,
        quantity: row.quantity,
      })
    }

    for (const key of Object.keys(candidateBinsByVariant)) {
      candidateBinsByVariant[key].sort((a, b) => b.quantity - a.quantity || a.coordinate.localeCompare(b.coordinate))
    }

    const orders = (ordersRes.data || []).filter((o: any) => !o.is_pos_order)

    // Hydrate real pick queue (never mock isPicked)
    const pickTasks: any[] = []
    for (const ord of orders) {
      if (ord.status !== 'pending' && ord.status !== 'processing') continue
      for (const item of ord.order_items || []) {
        const pickedShelf = item.picked_from_shelf_id ? shelfById.get(item.picked_from_shelf_id) : null
        const candidates = item.variant_id ? candidateBinsByVariant[item.variant_id] || [] : []
        const suggested =
          pickedShelf ||
          candidates.find((c) => c.quantity >= (item.quantity || 1)) ||
          candidates[0] ||
          null

        pickTasks.push({
          id: `task-${ord.id}-${item.id}`,
          orderId: ord.id,
          orderNumber: ord.order_number || `ORD-${ord.id.slice(0, 8).toUpperCase()}`,
          orderStatus: ord.status,
          orderItemId: item.id,
          productTitle: item.product?.title || 'Atelier Garment',
          variantId: item.variant_id || '',
          variantBarcode: item.variant?.barcode || '',
          size: item.size || item.variant?.size || 'OS',
          sku: item.variant?.sku || 'SKU',
          quantity: item.quantity || 1,
          shelfId: suggested?.shelf_id || suggested?.id || '',
          shelfCoordinate: suggested?.coordinate || 'UNASSIGNED',
          shelfBarcode: suggested?.barcode || suggested?.coordinate || '',
          zoneName: suggested?.zone_name || 'No Bin Stock',
          availableBins: candidates,
          toteId: item.pick_tote_id || null,
          pickedAt: item.picked_at || null,
          isPicked: Boolean(item.picked_from_shelf_id),
        })
      }
    }

    pickTasks.sort((a, b) => {
      if (a.isPicked !== b.isPicked) return a.isPicked ? 1 : -1
      return String(a.shelfCoordinate).localeCompare(String(b.shelfCoordinate))
    })

    return NextResponse.json({
      orders,
      pickTasks,
      sellableShelves,
      quarantineShelf,
      couriers: couriersRes.data || [],
      activeLocation: activeLoc,
    })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to load dispatch console data' },
      { status: 500 }
    )
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await resolveAdminStaffContext()
    if (!auth.authorized && process.env.NODE_ENV === 'production') {
      return NextResponse.json({ error: 'Unauthorized: Staff session required' }, { status: 401 })
    }

    const body = await req.json()
    const adminClient = createServiceRoleClient()

    if (body.action === 'pick_item') {
      const { orderItemId, scannedShelfBarcode, scannedVariantBarcode, toteId } = body
      if (!orderItemId || !scannedShelfBarcode) {
        return NextResponse.json(
          { error: 'orderItemId and scannedShelfBarcode are required' },
          { status: 400 }
        )
      }

      const pickRes = await confirmShelfPick(adminClient, {
        orderItemId,
        scannedShelfBarcode: String(scannedShelfBarcode).trim(),
        scannedVariantBarcode: scannedVariantBarcode ? String(scannedVariantBarcode).trim() : null,
        operatorId: auth.userId || null,
        toteId: toteId ? String(toteId).trim() : null,
      })

      if (!pickRes.success) {
        return NextResponse.json({ error: pickRes.error || 'Pick confirmation failed' }, { status: 422 })
      }

      return NextResponse.json({ success: true, result: pickRes.data })
    }

    if (body.action === 'pick_order_batch') {
      const { orderId, toteId, locationId } = body
      if (!orderId) {
        return NextResponse.json({ error: 'orderId is required' }, { status: 400 })
      }

      const { data: ord } = await adminClient
        .from('orders')
        .select('id, order_number, fulfillment_location_id, order_items(*)')
        .eq('id', orderId)
        .maybeSingle()

      if (!ord) {
        return NextResponse.json({ error: 'Order not found' }, { status: 404 })
      }

      const locId = ord.fulfillment_location_id || locationId || null
      const unpicked = (ord.order_items || []).filter((it: any) => !it.picked_from_shelf_id)
      if (unpicked.length === 0) {
        return NextResponse.json({ success: true, alreadyPicked: true, pickedCount: 0 })
      }

      const { data: shelves } = await adminClient
        .from('shelves')
        .select('id, location_id, zone_id, coordinate, barcode, is_active')
        .eq('is_active', true)

      const { data: zones } = await adminClient.from('location_zones').select('*')
      const zoneTypes = new Map<string, string>(
        ((zones || []) as Array<Record<string, any>>).map((z) => [
          z.id,
          String(z.type || z.zone_type || 'bulk_storage'),
        ])
      )

      const validShelfMap = new Map<string, any>()
      for (const sh of shelves || []) {
        if (locId && sh.location_id !== locId) continue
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

      const pickedResults: any[] = []
      const errors: string[] = []

      for (const item of unpicked) {
        if (!item.variant_id) {
          errors.push(`Missing variant_id for order item ${item.id}`)
          continue
        }
        const { data: candidates } = await adminClient
          .from('shelf_inventory')
          .select('shelf_id, quantity')
          .eq('variant_id', item.variant_id)
          .gte('quantity', item.quantity || 1)
          .order('quantity', { ascending: false })

        const chosenRow = (candidates || []).find((c) => validShelfMap.has(c.shelf_id))
        if (!chosenRow) {
          errors.push(`No sellable shelf holds >= ${item.quantity}u for variant ${item.variant_id}`)
          continue
        }

        const shelf = validShelfMap.get(chosenRow.shelf_id)
        const pickRes = await confirmShelfPick(adminClient, {
          orderItemId: item.id,
          scannedShelfBarcode: shelf.barcode || shelf.coordinate || shelf.id,
          operatorId: auth.userId || null,
          toteId: toteId || null,
        })

        if (!pickRes.success) {
          errors.push(pickRes.error || `Failed picking item ${item.id}`)
        } else {
          pickedResults.push(pickRes.data)
        }
      }

      if (errors.length > 0 && pickedResults.length === 0) {
        return NextResponse.json({ error: errors.join('; ') }, { status: 422 })
      }

      return NextResponse.json({
        success: errors.length === 0,
        partial: errors.length > 0,
        pickedCount: pickedResults.length,
        errors,
      })
    }

    if (body.action === 'pack_and_dispatch') {
      const {
        orderId,
        carrierName,
        awbCode,
        packageWeightKg,
        packageDimensions,
        deliveryPartnerId,
      } = body

      if (!orderId) {
        return NextResponse.json({ error: 'orderId is required' }, { status: 400 })
      }

      const now = new Date().toISOString()
      const cleanAwb = awbCode ? String(awbCode).trim().toUpperCase() : null
      const cleanCarrier = carrierName ? String(carrierName).trim() : null

      const { data: existingOrder } = await adminClient
        .from('orders')
        .select('id, tracking_barcode, delivery_partner_id, packed_at')
        .eq('id', orderId)
        .maybeSingle()

      if (!existingOrder) {
        return NextResponse.json({ error: 'Order not found' }, { status: 404 })
      }

      const { data: updated, error } = await adminClient
        .from('orders')
        .update({
          status: 'out_for_delivery',
          carrier_name: cleanCarrier,
          awb_code: cleanAwb,
          tracking_barcode: cleanAwb || existingOrder.tracking_barcode,
          package_weight_kg: packageWeightKg ? Number(packageWeightKg) || null : null,
          package_dimensions: packageDimensions ? String(packageDimensions).trim() : null,
          packed_at: existingOrder.packed_at || now,
          dispatched_at: now,
          updated_at: now,
          ...(deliveryPartnerId !== undefined
            ? {
                delivery_partner_id:
                  deliveryPartnerId && deliveryPartnerId !== 'unassigned'
                    ? String(deliveryPartnerId)
                    : null,
              }
            : {}),
        })
        .eq('id', orderId)
        .select('*, order_items(*)')
        .single()

      if (error) {
        return NextResponse.json({ error: error.message }, { status: 400 })
      }

      await triggerStorefrontRevalidation({ path: `/orders/${updated.order_number || orderId}` })

      return NextResponse.json({
        success: true,
        order: updated,
      })
    }

    return NextResponse.json({ error: 'Unsupported dispatch action' }, { status: 400 })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Dispatch operation failed' },
      { status: 500 }
    )
  }
}
