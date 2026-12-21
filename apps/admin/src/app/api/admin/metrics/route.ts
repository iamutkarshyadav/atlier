import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import {
  buildAdminNotificationAlerts,
  ORDER_OPEN_STATUSES,
  ORDER_PICK_QUEUE_STATUSES,
  PO_OPEN_STATUSES,
  QUARANTINE_ZONE_TYPES,
  TRANSFER_PENDING_STATUSES,
  type AdminMetricsSummary,
} from '@repo/supabase/utils'
import { resolveAdminStaffContext } from '@/lib/adminAuth'

export const dynamic = 'force-dynamic'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function GET(req: NextRequest) {
  try {
    const auth = await resolveAdminStaffContext()
    if (!auth.authorized && process.env.NODE_ENV === 'production') {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
    }

    const { searchParams } = new URL(req.url)
    const rawLocationId = searchParams.get('locationId')
    const locationId =
      rawLocationId && UUID_REGEX.test(rawLocationId.trim()) ? rawLocationId.trim() : null

    const supabase = createServiceRoleClient()

    // 1. POS active register shifts
    let posQuery = supabase
      .from('pos_sessions')
      .select('id', { count: 'exact', head: true })
      .eq('is_active', true)
    if (locationId) {
      posQuery = posQuery.eq('location_id', locationId)
    }

    // 2. Open / in-flight omnichannel orders
    let openOrdersQuery = supabase
      .from('orders')
      .select('id', { count: 'exact', head: true })
      .in('status', [...ORDER_OPEN_STATUSES])
    if (locationId) {
      openOrdersQuery = openOrdersQuery.eq('fulfillment_location_id', locationId)
    }

    // 3. Orders awaiting pick / pack / dispatch
    let pickOrdersQuery = supabase
      .from('orders')
      .select('id', { count: 'exact', head: true })
      .in('status', [...ORDER_PICK_QUEUE_STATUSES])
    if (locationId) {
      pickOrdersQuery = pickOrdersQuery.eq('fulfillment_location_id', locationId)
    }

    // 4. Active Bolt Concierge Try-On orders
    let boltOrdersQuery = supabase
      .from('orders')
      .select('id', { count: 'exact', head: true })
      .in('status', [...ORDER_OPEN_STATUSES])
      .or('delivery_mode.eq.try_on,order_type.eq.bolt_try_on')
    if (locationId) {
      boltOrdersQuery = boltOrdersQuery.eq('fulfillment_location_id', locationId)
    }

    // 5. Low-stock items (location-scoped inventory_levels when a facility is active, else global products)
    const lowStockPromise = locationId
      ? supabase
          .from('inventory_levels')
          .select('id', { count: 'exact', head: true })
          .eq('location_id', locationId)
          .lte('available', 15)
      : supabase
          .from('products')
          .select('id', { count: 'exact', head: true })
          .lte('stock', 15)
          .eq('is_archived', false)

    // 5b. Inbound garments staged privately waiting for Storefront photos / price / publish
    const inboundPendingPromise = supabase
      .from('products')
      .select('id', { count: 'exact', head: true })
      .eq('is_published', false)
      .eq('is_archived', false)

    // 6. Pending stock transfers
    let transfersQuery = supabase
      .from('stock_transfers')
      .select('id', { count: 'exact', head: true })
      .in('status', [...TRANSFER_PENDING_STATUSES])
    if (locationId) {
      transfersQuery = transfersQuery.or(
        `source_location_id.eq.${locationId},destination_location_id.eq.${locationId}`
      )
    }

    // 7. Open purchase orders awaiting GRN
    let poQuery = supabase
      .from('purchase_orders')
      .select('id', { count: 'exact', head: true })
      .in('status', [...PO_OPEN_STATUSES])
    if (locationId) {
      poQuery = poQuery.eq('destination_location_id', locationId)
    }

    // 8. Pending return requests
    const returnsPromise = supabase
      .from('return_requests')
      .select('id', { count: 'exact', head: true })
      .in('status', ['requested', 'approved'])

    // 9. Pending customer reviews
    const reviewsPromise = supabase
      .from('product_reviews')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'pending')

    // 10. Quarantine shelf holds (active shelves in quarantine zones with quantity > 0)
    let shelvesQuery = supabase.from('shelves').select('id, zone_id, location_id').eq('is_active', true)
    if (locationId) {
      shelvesQuery = shelvesQuery.eq('location_id', locationId)
    }

    // 11. MSME Sec 43B(h) urgent vendor payables (overdue or due within 7 days)
    const msmeCutoffIso = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10)
    const msmePromise = (supabase as any)
      .from('purchase_tax_invoices')
      .select('id, payment_status, msme_due_date')
      .not('msme_due_date', 'is', null)
      .lte('msme_due_date', msmeCutoffIso)

    // 12. Lightweight SLA & exception counters (graceful if optional sprint tables missing)
    const openWavesPromise = (() => {
      let q = (supabase as any)
        .from('pick_waves')
        .select('id', { count: 'exact', head: true })
        .in('status', ['open', 'in_progress'])
      if (locationId) q = q.eq('location_id', locationId)
      return q
    })()

    const openReplenPromise = (() => {
      let q = (supabase as any)
        .from('replenishment_tasks')
        .select('id', { count: 'exact', head: true })
        .in('status', ['pending', 'in_progress'])
      if (locationId) q = q.eq('location_id', locationId)
      return q
    })()

    const openCyclePromise = (() => {
      let q = (supabase as any)
        .from('cycle_count_sessions')
        .select('id', { count: 'exact', head: true })
        .in('status', ['open', 'in_progress', 'pending_approval'])
      if (locationId) q = q.eq('location_id', locationId)
      return q
    })()

    const gstRetryPromise = (supabase as any)
      .from('gst_einvoices')
      .select('id', { count: 'exact', head: true })
      .eq('cancel_retry_pending', true)

    const [
      posRes,
      openOrdersRes,
      pickOrdersRes,
      boltOrdersRes,
      lowStockRes,
      inboundPendingRes,
      transfersRes,
      poRes,
      returnsRes,
      reviewsRes,
      shelvesRes,
      zonesRes,
      quarantineInvRes,
      msmeRes,
      openWavesRes,
      openReplenRes,
      openCycleRes,
      gstRetryRes,
    ] = await Promise.all([
      posQuery,
      openOrdersQuery,
      pickOrdersQuery,
      boltOrdersQuery,
      lowStockPromise,
      inboundPendingPromise,
      transfersQuery,
      poQuery,
      returnsPromise,
      reviewsPromise,
      shelvesQuery,
      supabase.from('location_zones').select('id, type, zone_type'),
      supabase.from('shelf_inventory').select('shelf_id, quantity').gt('quantity', 0),
      msmePromise,
      openWavesPromise,
      openReplenPromise,
      openCyclePromise,
      gstRetryPromise,
    ])

    const zoneTypes = new Map<string, string>(
      ((zonesRes.data || []) as Array<Record<string, any>>).map((z) => [
        z.id,
        String(z.type || z.zone_type || 'bulk_storage'),
      ])
    )
    const quarantineShelfIds = new Set<string>()
    for (const sh of shelvesRes.data || []) {
      const zt = zoneTypes.get(sh.zone_id) || 'bulk_storage'
      if ((QUARANTINE_ZONE_TYPES as readonly string[]).includes(zt)) {
        quarantineShelfIds.add(sh.id)
      }
    }

    let quarantineItemsCount = 0
    for (const row of quarantineInvRes.data || []) {
      if (quarantineShelfIds.has(row.shelf_id) && (row.quantity || 0) > 0) {
        quarantineItemsCount += 1
      }
    }

    const pendingPickOrdersCount = pickOrdersRes.error ? 0 : pickOrdersRes.count ?? 0
    const pendingReturnsCount = returnsRes.error ? 0 : returnsRes.count ?? 0
    const inboundPendingPublishCount = inboundPendingRes.error
      ? 0
      : inboundPendingRes.count ?? 0
    const lowStockCount = lowStockRes.error ? 0 : lowStockRes.count ?? 0

    const pendingReviewsCount = reviewsRes.error ? 0 : reviewsRes.count ?? 0
    const msmeUrgentCount = msmeRes.error
      ? 0
      : (msmeRes.data || []).filter((r: any) => r.payment_status !== 'paid').length
    const exceptionCount =
      (openWavesRes.error ? 0 : openWavesRes.count ?? 0) +
      (openReplenRes.error ? 0 : openReplenRes.count ?? 0) +
      (openCycleRes.error ? 0 : openCycleRes.count ?? 0) +
      (gstRetryRes.error ? 0 : gstRetryRes.count ?? 0) +
      quarantineItemsCount

    const metrics: AdminMetricsSummary = {
      activePosSessionsCount: posRes.error ? 0 : posRes.count ?? 0,
      openOrdersCount: openOrdersRes.error ? 0 : openOrdersRes.count ?? 0,
      pendingPickOrdersCount,
      activeBoltCount: boltOrdersRes.error ? 0 : boltOrdersRes.count ?? 0,
      pendingReturnsCount,
      quarantineItemsCount,
      outboundQueueCount: pendingPickOrdersCount + pendingReturnsCount + quarantineItemsCount,
      inboundPendingPublishCount,
      lowStockCount,
      storefrontAttentionCount: inboundPendingPublishCount + lowStockCount,
      pendingTransfersCount: transfersRes.error ? 0 : transfersRes.count ?? 0,
      openPoCount: poRes.error ? 0 : poRes.count ?? 0,
      pendingReviewsCount,
      msmeUrgentCount,
      exceptionCount,
    }

    const alerts = buildAdminNotificationAlerts(metrics)

    return NextResponse.json({
      success: true,
      locationId: locationId || 'ALL',
      metrics,
      alerts,
      updatedAt: new Date().toISOString(),
    })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to fetch metrics' },
      { status: 500 }
    )
  }
}
