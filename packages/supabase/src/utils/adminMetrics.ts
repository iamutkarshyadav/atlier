export const ORDER_OPEN_STATUSES = ['pending', 'processing', 'out_for_delivery'] as const
export const ORDER_PICK_QUEUE_STATUSES = ['pending', 'processing'] as const
export const TRANSFER_PENDING_STATUSES = ['draft', 'requested', 'picked', 'in_transit'] as const
export const PO_OPEN_STATUSES = ['issued', 'partially_received'] as const
export const QUARANTINE_ZONE_TYPES = ['quarantine', 'damaged_quarantine'] as const

export interface AdminMetricsSummary {
  activePosSessionsCount: number
  openOrdersCount: number
  pendingPickOrdersCount: number
  activeBoltCount: number
  pendingReturnsCount: number
  quarantineItemsCount: number
  outboundQueueCount: number
  lowStockCount: number
  pendingTransfersCount: number
  openPoCount: number
  pendingReviewsCount: number
}

export type AdminAlertSeverity = 'critical' | 'warning' | 'info' | 'live'

export interface AdminNotificationAlert {
  id: string
  category:
    | 'orders'
    | 'outbound'
    | 'bolt'
    | 'returns'
    | 'quarantine'
    | 'inventory'
    | 'transfers'
    | 'procurement'
    | 'reviews'
    | 'pos'
  severity: AdminAlertSeverity
  title: string
  detail: string
  count: number
  href: string
}

export const EMPTY_ADMIN_METRICS: AdminMetricsSummary = {
  activePosSessionsCount: 0,
  openOrdersCount: 0,
  pendingPickOrdersCount: 0,
  activeBoltCount: 0,
  pendingReturnsCount: 0,
  quarantineItemsCount: 0,
  outboundQueueCount: 0,
  lowStockCount: 0,
  pendingTransfersCount: 0,
  openPoCount: 0,
  pendingReviewsCount: 0,
}

/**
 * Derive live operational alerts from current database metrics.
 * Emits zero placeholder/hardcoded alerts: an entry only exists when its live count > 0.
 */
export function buildAdminNotificationAlerts(
  metrics: AdminMetricsSummary
): AdminNotificationAlert[] {
  const alerts: AdminNotificationAlert[] = []

  if (metrics.openOrdersCount > 0) {
    alerts.push({
      id: 'open-orders',
      category: 'orders',
      severity: 'critical',
      title: `${metrics.openOrdersCount} Open Order${metrics.openOrdersCount === 1 ? '' : 's'}`,
      detail: `${metrics.pendingPickOrdersCount} awaiting pick/pack & dispatch`,
      count: metrics.openOrdersCount,
      href: '/orders',
    })
  }

  if (metrics.pendingPickOrdersCount > 0) {
    alerts.push({
      id: 'outbound-picks',
      category: 'outbound',
      severity: 'warning',
      title: `${metrics.pendingPickOrdersCount} Outbound Order${metrics.pendingPickOrdersCount === 1 ? '' : 's'} to Pick/Dispatch`,
      detail: 'Ready for shelf picking, carrier AWB & handoff',
      count: metrics.pendingPickOrdersCount,
      href: '/dispatch',
    })
  }

  if (metrics.activeBoltCount > 0) {
    alerts.push({
      id: 'bolt-active',
      category: 'bolt',
      severity: 'live',
      title: `${metrics.activeBoltCount} Active Bolt Try-On${metrics.activeBoltCount === 1 ? '' : 's'}`,
      detail: 'Concierge try-on sessions in flight',
      count: metrics.activeBoltCount,
      href: '/orders',
    })
  }

  if (metrics.pendingReturnsCount > 0) {
    alerts.push({
      id: 'pending-returns',
      category: 'returns',
      severity: 'warning',
      title: `${metrics.pendingReturnsCount} Return Request${metrics.pendingReturnsCount === 1 ? '' : 's'}`,
      detail: 'Awaiting dock inwarding, QC, or exchange fulfillment',
      count: metrics.pendingReturnsCount,
      href: '/dispatch?tab=returns',
    })
  }

  if (metrics.quarantineItemsCount > 0) {
    alerts.push({
      id: 'quarantine-holds',
      category: 'quarantine',
      severity: 'critical',
      title: `${metrics.quarantineItemsCount} Quarantine Shelf Hold${metrics.quarantineItemsCount === 1 ? '' : 's'}`,
      detail: 'Inspect damaged/quarantined stock for release or write-off',
      count: metrics.quarantineItemsCount,
      href: '/dispatch?tab=quarantine',
    })
  }

  if (metrics.lowStockCount > 0) {
    alerts.push({
      id: 'low-stock',
      category: 'inventory',
      severity: 'warning',
      title: `${metrics.lowStockCount} Low-Stock Garment${metrics.lowStockCount === 1 ? '' : 's'}`,
      detail: 'On-hand / available balance at or below 15 units',
      count: metrics.lowStockCount,
      href: '/inventory',
    })
  }

  if (metrics.pendingTransfersCount > 0) {
    alerts.push({
      id: 'pending-transfers',
      category: 'transfers',
      severity: 'info',
      title: `${metrics.pendingTransfersCount} Pending Stock Transfer${metrics.pendingTransfersCount === 1 ? '' : 's'}`,
      detail: 'Inter-hub transfers awaiting dispatch or destination receive',
      count: metrics.pendingTransfersCount,
      href: '/inventory/transfers',
    })
  }

  if (metrics.openPoCount > 0) {
    alerts.push({
      id: 'open-pos',
      category: 'procurement',
      severity: 'info',
      title: `${metrics.openPoCount} Open Purchase Order${metrics.openPoCount === 1 ? '' : 's'}`,
      detail: 'Awaiting GRN putaway from supplier',
      count: metrics.openPoCount,
      href: '/procurement',
    })
  }

  if (metrics.pendingReviewsCount > 0) {
    alerts.push({
      id: 'pending-reviews',
      category: 'reviews',
      severity: 'info',
      title: `${metrics.pendingReviewsCount} Pending Customer Review${metrics.pendingReviewsCount === 1 ? '' : 's'}`,
      detail: 'Awaiting moderation approval before appearing on Storefront',
      count: metrics.pendingReviewsCount,
      href: '/reviews',
    })
  }

  if (metrics.activePosSessionsCount > 0) {
    alerts.push({
      id: 'active-pos',
      category: 'pos',
      severity: 'live',
      title: `${metrics.activePosSessionsCount} Active POS Shift${metrics.activePosSessionsCount === 1 ? '' : 's'}`,
      detail: 'Boutique register session currently open',
      count: metrics.activePosSessionsCount,
      href: '/pos',
    })
  }

  const rank: Record<AdminAlertSeverity, number> = {
    critical: 0,
    warning: 1,
    live: 2,
    info: 3,
  }
  return alerts.sort((a, b) => rank[a.severity] - rank[b.severity])
}
