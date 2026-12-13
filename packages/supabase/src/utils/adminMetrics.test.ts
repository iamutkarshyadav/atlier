import { describe, expect, it } from 'vitest'
import {
  EMPTY_ADMIN_METRICS,
  buildAdminNotificationAlerts,
  type AdminMetricsSummary,
} from './adminMetrics'

describe('adminMetrics & dynamic alert builder', () => {
  it('emits zero alerts when all operational metrics are zero (no hardcoded dots)', () => {
    expect(buildAdminNotificationAlerts(EMPTY_ADMIN_METRICS)).toEqual([])
  })

  it('builds dynamic prioritized alerts only for non-zero queues using new Inbound & Storefront routes', () => {
    const sample: AdminMetricsSummary = {
      ...EMPTY_ADMIN_METRICS,
      activePosSessionsCount: 1,
      openOrdersCount: 3,
      pendingPickOrdersCount: 2,
      inboundPendingPublishCount: 2,
      lowStockCount: 4,
      storefrontAttentionCount: 6,
      pendingTransfersCount: 1,
      openPoCount: 0,
      quarantineItemsCount: 1,
    }

    const alerts = buildAdminNotificationAlerts(sample)
    expect(alerts.map((a) => a.id)).toEqual([
      'open-orders',
      'quarantine-holds',
      'outbound-picks',
      'inbound-merchandising',
      'low-stock',
      'active-pos',
      'pending-transfers',
    ])
    expect(alerts.find((a) => a.id === 'inbound-merchandising')?.href).toBe(
      '/storefront-inventory?tab=inbound'
    )
    expect(alerts.find((a) => a.id === 'pending-transfers')?.href).toBe('/transfers')
    expect(alerts.find((a) => a.id === 'open-pos')).toBeUndefined()
  })
})
