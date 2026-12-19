import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { confirmShelfPick } from '@repo/supabase/utils'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { withIdempotency } from '@/lib/idempotency'
import { triggerStorefrontRevalidation } from '@/lib/revalidate'
import { optionalUuidSchema, parseJsonBody, UUID_REGEX, uuidSchema } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const pickItemActionSchema = z.object({
  action: z.literal('pick_item'),
  orderItemId: uuidSchema,
  scannedShelfBarcode: z.string().trim().min(1, 'scannedShelfBarcode is required'),
  scannedVariantBarcode: z.string().trim().optional().nullable(),
  toteId: z.string().trim().max(50).optional().nullable(),
})

const pickOrderBatchActionSchema = z.object({
  action: z.literal('pick_order_batch'),
  orderId: uuidSchema,
  toteId: z.string().trim().max(50).optional().nullable(),
  locationId: optionalUuidSchema,
})

const packAndDispatchActionSchema = z.object({
  action: z.literal('pack_and_dispatch'),
  orderId: uuidSchema,
  carrierName: z.string().trim().max(100).optional().nullable(),
  awbCode: z.string().trim().max(100).optional().nullable(),
  packageWeightKg: z.union([z.coerce.number().positive(), z.literal(''), z.null()]).optional(),
  packageDimensions: z.string().trim().max(100).optional().nullable(),
  carrierTrackingUrl: z.string().trim().max(500).optional().nullable(),
  deliveryPartnerId: z.string().trim().optional().nullable(),
})

const dispatchPostSchema = z.discriminatedUnion('action', [
  pickItemActionSchema,
  pickOrderBatchActionSchema,
  packAndDispatchActionSchema,
])

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const { searchParams } = new URL(req.url)
    const rawLocationId = searchParams.get('locationId')
    const requestedLocId =
      rawLocationId && UUID_REGEX.test(rawLocationId) ? rawLocationId : null
    const adminClient = createServiceRoleClient()

    let wavesQuery = adminClient
      .from('pick_waves')
      .select(`
        id,
        wave_number,
        location_id,
        wave_type,
        zone_filter,
        status,
        assigned_operator_id,
        started_at,
        completed_at,
        created_at,
        tasks:pick_tasks (
          id,
          wave_id,
          order_id,
          order_item_id,
          variant_id,
          from_shelf_id,
          pick_sequence,
          quantity_required,
          quantity_picked,
          status,
          picked_by,
          picked_at,
          created_at,
          variant:product_variants (
            id,
            sku,
            barcode,
            size,
            color,
            product:products (id, title)
          ),
          shelf:shelves (
            id,
            coordinate,
            barcode,
            bin_role,
            aisle,
            rack,
            level,
            pick_sequence,
            zone_id
          ),
          order:orders (
            id,
            order_number,
            status,
            delivery_mode,
            try_on_window_start,
            created_at
          )
        )
      `)
      .in('status', ['open', 'in_progress', 'completed'])
      .order('created_at', { ascending: false })
      .limit(20)

    if (requestedLocId) {
      wavesQuery = wavesQuery.eq('location_id', requestedLocId)
    }

    const [locsRes, ordersRes, couriersRes, shelvesRes, zonesRes, shelfInvRes, wavesRes] = await Promise.all([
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
        .select('id, location_id, zone_id, coordinate, barcode, aisle, rack, level, bin_code, bin_role, pick_sequence, max_unit_capacity, is_active')
        .eq('is_active', true)
        .order('pick_sequence', { ascending: true })
        .order('coordinate', { ascending: true }),
      adminClient.from('location_zones').select('id, code, name, type, zone_type'),
      adminClient.from('shelf_inventory').select('shelf_id, variant_id, quantity').gt('quantity', 0),
      wavesQuery,
    ])

    const locations = locsRes.data || []
    const activeLoc = requestedLocId
      ? locations.find((l) => l.id === requestedLocId) || null
      : null
    const targetLocId = requestedLocId

    const zoneById = new Map<string, { code: string; name: string; type: string }>()
    for (const z of (zonesRes.data || []) as Array<Record<string, any>>) {
      zoneById.set(z.id, {
        code: String(z.code || 'GEN'),
        name: String(z.name || 'Bulk Storage'),
        type: String(z.type || z.zone_type || 'bulk_storage'),
      })
    }

    const shelfById = new Map<string, any>()
    const sellableShelves: any[] = []
    let quarantineShelf: any = null

    for (const sh of shelvesRes.data || []) {
      const zoneMeta = zoneById.get(sh.zone_id) || {
        code: 'GEN',
        name: 'Bulk Storage',
        type: 'bulk_storage',
      }
      const enriched = {
        ...sh,
        zone_code: zoneMeta.code,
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

    const candidateBinsByVariant: Record<
      string,
      Array<{
        shelf_id: string
        coordinate: string
        barcode: string
        zone_name: string
        bin_role: string
        pick_sequence: number
        aisle: string | null
        rack: string | null
        level: string | null
        quantity: number
      }>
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
        bin_role: sh.bin_role || 'pick_face',
        pick_sequence: sh.pick_sequence ?? 1000,
        aisle: sh.aisle || null,
        rack: sh.rack || null,
        level: sh.level || null,
        quantity: row.quantity,
      })
    }

    for (const key of Object.keys(candidateBinsByVariant)) {
      candidateBinsByVariant[key].sort((a, b) => {
        const aPref = a.bin_role === 'pick_face' ? 0 : a.bin_role === 'bulk_reserve' ? 1 : 2
        const bPref = b.bin_role === 'pick_face' ? 0 : b.bin_role === 'bulk_reserve' ? 1 : 2
        if (aPref !== bPref) return aPref - bPref
        return a.pick_sequence - b.pick_sequence || b.quantity - a.quantity
      })
    }

    const orders = (ordersRes.data || []).filter((o: any) => {
      if (o.is_pos_order) return false
      if (!targetLocId) return true
      const assignedLoc = o.fulfillment_location_id || o.source_location_id
      if (assignedLoc) return assignedLoc === targetLocId
      return activeLoc?.type === 'warehouse'
    })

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
          deliveryMode: ord.delivery_mode,
          tryOnWindowStart: ord.try_on_window_start || null,
          orderCreatedAt: ord.created_at,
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
          binRole: suggested?.bin_role || 'pick_face',
          pickSequence: suggested?.pick_sequence ?? 1000,
          aisle: suggested?.aisle || null,
          rack: suggested?.rack || null,
          level: suggested?.level || null,
          availableBins: candidates,
          toteId: item.pick_tote_id || null,
          pickedAt: item.picked_at || null,
          isPicked: Boolean(item.picked_from_shelf_id),
        })
      }
    }

    pickTasks.sort((a, b) => {
      if (a.isPicked !== b.isPicked) return a.isPicked ? 1 : -1
      return (a.pickSequence ?? 1000) - (b.pickSequence ?? 1000) ||
        String(a.shelfCoordinate).localeCompare(String(b.shelfCoordinate))
    })

    const pickWaves = (wavesRes.data || []).map((w: any) => {
      const sortedTasks = [...(w.tasks || [])]
        .map((t: any) => ({
          ...t,
          zoneCode: t.shelf?.zone_id ? zoneById.get(t.shelf.zone_id)?.code || 'GEN' : 'GEN',
        }))
        .sort(
          (a: any, b: any) =>
            (a.pick_sequence ?? 1000) - (b.pick_sequence ?? 1000) ||
            String(a.shelf?.coordinate || '').localeCompare(String(b.shelf?.coordinate || ''))
        )
      return {
        ...w,
        tasks: sortedTasks,
      }
    })

    const availableZones = Array.from(
      new Set(
        ((zonesRes.data || []) as Array<Record<string, any>>)
          .filter((z) => !targetLocId || z.location_id === targetLocId)
          .filter(
            (z) =>
              !['quarantine', 'damaged_quarantine', 'courier_transit', 'fitting_room_quarantine'].includes(
                String(z.type || z.zone_type || '')
              )
          )
          .map((z) => String(z.code || '').toUpperCase())
          .filter(Boolean)
      )
    )

    return NextResponse.json({
      orders,
      pickTasks,
      pickWaves,
      availableZones,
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
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, dispatchPostSchema)
    if (!parsed.ok) return parsed.response

    const payload = parsed.data
    const adminClient = createServiceRoleClient()

    return withIdempotency(
      adminClient,
      req,
      '/api/admin/dispatch',
      auth.staff.userId,
      async () => {
        if (payload.action === 'pick_item') {
          const { orderItemId, scannedShelfBarcode, scannedVariantBarcode, toteId } = payload

          const pickRes = await confirmShelfPick(adminClient, {
            orderItemId,
            scannedShelfBarcode: scannedShelfBarcode.trim(),
            scannedVariantBarcode: scannedVariantBarcode ? scannedVariantBarcode.trim() : null,
            operatorId: auth.staff.userId || null,
            toteId: toteId ? toteId.trim() : null,
          })

          if (!pickRes.success) {
            return NextResponse.json(
              { error: pickRes.error || 'Pick confirmation failed' },
              { status: 422 }
            )
          }

          return NextResponse.json({ success: true, result: pickRes.data })
        }

        if (payload.action === 'pick_order_batch') {
          const { orderId, toteId, locationId } = payload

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
              errors.push(
                `No sellable shelf holds >= ${item.quantity}u for variant ${item.variant_id}`
              )
              continue
            }

            const shelf = validShelfMap.get(chosenRow.shelf_id)
            const pickRes = await confirmShelfPick(adminClient, {
              orderItemId: item.id,
              scannedShelfBarcode: shelf.barcode || shelf.coordinate || shelf.id,
              operatorId: auth.staff.userId || null,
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

        // pack_and_dispatch via atomic verify_and_pack_order RPC
        const {
          orderId,
          carrierName,
          awbCode,
          packageWeightKg,
          packageDimensions,
          carrierTrackingUrl,
          deliveryPartnerId,
        } = payload

        const { data: existingOrder } = await adminClient
          .from('orders')
          .select('id, order_number, tracking_barcode, awb_code')
          .eq('id', orderId)
          .maybeSingle()

        if (!existingOrder) {
          return NextResponse.json({ error: 'Order not found' }, { status: 404 })
        }

        const cleanCarrier = carrierName ? carrierName.trim() : 'Bluedart Express'
        const cleanAwb = awbCode
          ? awbCode.trim().toUpperCase()
          : existingOrder.awb_code ||
            existingOrder.tracking_barcode ||
            `AWB-${(existingOrder.order_number || orderId.slice(0, 8)).replace(/[^A-Z0-9]/gi, '').toUpperCase()}`
        const weightGrams =
          typeof packageWeightKg === 'number' && packageWeightKg > 0
            ? Math.round(packageWeightKg * 1000)
            : null

        const { data: packedOrder, error: packError } = await adminClient.rpc(
          'verify_and_pack_order',
          {
            p_order_id: orderId,
            p_carrier: cleanCarrier,
            p_awb: cleanAwb,
            p_weight_grams: weightGrams,
            p_dimensions: packageDimensions ? packageDimensions.trim() : null,
            p_tracking_url: carrierTrackingUrl ? carrierTrackingUrl.trim() : null,
            p_operator_id: auth.staff.userId || null,
          }
        )

        if (packError) {
          return NextResponse.json(
            { error: packError.message || 'Pack and dispatch verification failed' },
            { status: 422 }
          )
        }

        if (deliveryPartnerId !== undefined) {
          await adminClient
            .from('orders')
            .update({
              delivery_partner_id:
                deliveryPartnerId && deliveryPartnerId !== 'unassigned'
                  ? deliveryPartnerId
                  : null,
              updated_at: new Date().toISOString(),
            })
            .eq('id', orderId)
        }

        const { data: updated } = await adminClient
          .from('orders')
          .select('*, order_items(*)')
          .eq('id', orderId)
          .maybeSingle()

        const finalOrder = updated || (packedOrder as Record<string, any>)
        await triggerStorefrontRevalidation({
          path: `/orders/${finalOrder?.order_number || orderId}`,
        })

        return NextResponse.json({
          success: true,
          order: finalOrder,
        })
      }
    )
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Dispatch operation failed' },
      { status: 500 }
    )
  }
}
