import type { PipelineStage, RecommendedRoute } from './types'

export interface PipelineOrderLike {
  id: string
  order_number?: string | null
  status?: string | null
  delivery_mode?: string | null
  delivery_notes?: string | null
  is_endless_aisle?: boolean | null
  fulfillment_location_id?: string | null
  source_location_id?: string | null
  delivery_partner_id?: string | null
  awb_code?: string | null
  carrier_name?: string | null
  carrier_tracking_url?: string | null
  order_items?: Array<{
    id: string
    quantity?: number | null
    picked_quantity?: number | null
    pick_status?: string | null
  }> | null
}

export interface PipelineRecommendation {
  stage: PipelineStage
  stageLabel: string
  nextStep: string
  recommendedRoute: RecommendedRoute
  routeLabel: string
  primaryAction:
    | 'auto_route'
    | 'book_ekart'
    | 'open_bolt'
    | 'mark_delivered'
    | 'none'
  primaryActionLabel: string
  needsAttention: boolean
  isOfflinePos: boolean
  isBolt: boolean
  allItemsPicked: boolean
}

export interface LocationCandidate {
  id: string
  code: string
  type?: string | null
  is_active?: boolean | null
  online_fulfillment_priority?: number | null
  pincode?: string | null
}

export function selectBestFulfillmentLocation(
  order: PipelineOrderLike,
  locations: LocationCandidate[]
): LocationCandidate | null {
  const active = locations.filter((l) => l.is_active !== false)
  if (active.length === 0) return null

  if (order.fulfillment_location_id) {
    const match = active.find((l) => l.id === order.fulfillment_location_id)
    if (match) return match
  }
  if (order.source_location_id) {
    const match = active.find((l) => l.id === order.source_location_id)
    if (match) return match
  }

  const sorted = [...active].sort((a, b) => {
    const aWh = a.type === 'warehouse' ? 0 : 1
    const bWh = b.type === 'warehouse' ? 0 : 1
    if (aWh !== bWh) return aWh - bWh
    return Number(a.online_fulfillment_priority ?? 100) - Number(b.online_fulfillment_priority ?? 100)
  })

  return sorted[0] || null
}

export function evaluateOrderPipeline(order: PipelineOrderLike): PipelineRecommendation {
  const ordNum = String(order.order_number || '')
  const status = String(order.status || 'pending').toLowerCase()
  const isOfflinePos = ordNum.startsWith('POS-') || ordNum.startsWith('RCP-')
  const isBolt = order.delivery_mode === 'try_on'
  const items = Array.isArray(order.order_items) ? order.order_items : []
  const allItemsPicked =
    items.length > 0 &&
    items.every(
      (it) =>
        it.pick_status === 'picked' ||
        Number(it.picked_quantity || 0) >= Number(it.quantity || 1)
    )
  const hasAwb = Boolean(order.awb_code && String(order.awb_code).trim().length > 0)

  if (status === 'cancelled') {
    return {
      stage: 'cancelled',
      stageLabel: 'Cancelled',
      nextStep: 'Order cancelled — no outbound action needed.',
      recommendedRoute: 'manual_review',
      routeLabel: 'Closed',
      primaryAction: 'none',
      primaryActionLabel: 'Closed',
      needsAttention: false,
      isOfflinePos,
      isBolt,
      allItemsPicked,
    }
  }

  if (status === 'delivered') {
    if (isOfflinePos) {
      return {
        stage: 'offline_complete',
        stageLabel: 'Offline / POS',
        nextStep: 'Completed at boutique counter — synced to Orders & Ledger.',
        recommendedRoute: 'counter_handoff',
        routeLabel: 'Counter Sale',
        primaryAction: 'none',
        primaryActionLabel: 'Done',
        needsAttention: false,
        isOfflinePos,
        isBolt,
        allItemsPicked: true,
      }
    }
    return {
      stage: 'delivered',
      stageLabel: 'Delivered',
      nextStep: 'Order delivered — ready for invoice / GSTR-1.',
      recommendedRoute: isBolt ? 'bolt_courier' : 'ekart_auto',
      routeLabel: isBolt ? 'Bolt Try-On' : order.carrier_name || 'Ekart',
      primaryAction: 'none',
      primaryActionLabel: 'Done',
      needsAttention: false,
      isOfflinePos,
      isBolt,
      allItemsPicked,
    }
  }

  if (isOfflinePos) {
    return {
      stage: 'offline_complete',
      stageLabel: 'Offline / POS',
      nextStep: 'Walk-in counter order visible here — verify pickup or mark handed over.',
      recommendedRoute: 'counter_handoff',
      routeLabel: 'Counter Handoff',
      primaryAction: 'mark_delivered',
      primaryActionLabel: 'Mark Handed Over',
      needsAttention: true,
      isOfflinePos,
      isBolt,
      allItemsPicked: true,
    }
  }

  if (status === 'out_for_delivery') {
    return {
      stage: 'in_transit',
      stageLabel: 'Pickup / Transit',
      nextStep: hasAwb
        ? `Handed to ${order.carrier_name || 'Ekart'} (${order.awb_code}) — await delivery confirmation.`
        : isBolt
          ? 'Bolt fitting active — track 45-min SLA in Bolt Console.'
          : 'In transit with courier — mark delivered once confirmed.',
      recommendedRoute: isBolt ? 'bolt_courier' : 'ekart_auto',
      routeLabel: isBolt ? 'Bolt 45m' : order.carrier_name || 'Ekart',
      primaryAction: isBolt ? 'open_bolt' : 'mark_delivered',
      primaryActionLabel: isBolt ? 'Track Bolt' : 'Mark Delivered',
      needsAttention: false,
      isOfflinePos,
      isBolt,
      allItemsPicked,
    }
  }

  if (status === 'pending') {
    return {
      stage: 'new',
      stageLabel: 'New / Unrouted',
      nextStep: isBolt
        ? 'Route to nearest hub & assign Bolt courier for 45-min fitting.'
        : 'Auto-assign hub, move to Outbound, and prepare Ekart pickup.',
      recommendedRoute: isBolt ? 'bolt_courier' : 'ekart_auto',
      routeLabel: isBolt ? 'Bolt 45m' : 'Ekart Auto',
      primaryAction: 'auto_route',
      primaryActionLabel: isBolt ? 'Auto-Route Bolt' : 'Auto-Route & Prep',
      needsAttention: true,
      isOfflinePos,
      isBolt,
      allItemsPicked,
    }
  }

  // status === 'processing'
  if (isBolt) {
    return {
      stage: allItemsPicked ? 'pack_awb' : 'pick',
      stageLabel: allItemsPicked ? 'Pack & Ready' : 'Pick from Shelf',
      nextStep: allItemsPicked
        ? 'Items picked — dispatch with Bolt courier (45-min SLA).'
        : 'Pick fitting pieces in Outbound Dispatch, then hand to Bolt rider.',
      recommendedRoute: 'bolt_courier',
      routeLabel: 'Bolt 45m',
      primaryAction: allItemsPicked ? 'open_bolt' : 'auto_route',
      primaryActionLabel: allItemsPicked ? 'Open Bolt' : 'Auto-Pick',
      needsAttention: true,
      isOfflinePos,
      isBolt,
      allItemsPicked,
    }
  }

  if (!allItemsPicked) {
    return {
      stage: 'pick',
      stageLabel: 'Pick from Shelf',
      nextStep: 'Auto-pick from best shelf bin & push straight to Ekart AWB booking.',
      recommendedRoute: 'ekart_auto',
      routeLabel: 'Ekart Auto',
      primaryAction: 'auto_route',
      primaryActionLabel: 'Auto-Pick & Book Ekart',
      needsAttention: true,
      isOfflinePos,
      isBolt,
      allItemsPicked,
    }
  }

  return {
    stage: 'pack_awb',
    stageLabel: 'Pack & Ekart AWB',
    nextStep: hasAwb
      ? `AWB ${order.awb_code} ready — hand box to Ekart pickup rider.`
      : 'Items picked — book Ekart AWB & schedule doorstep warehouse pickup.',
    recommendedRoute: 'ekart_auto',
    routeLabel: 'Ekart Pickup',
    primaryAction: 'book_ekart',
    primaryActionLabel: hasAwb ? 'Refresh Ekart Pickup' : 'Book Ekart Pickup',
    needsAttention: true,
    isOfflinePos,
    isBolt,
    allItemsPicked,
  }
}
