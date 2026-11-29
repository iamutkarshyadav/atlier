'use client'

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import { createBrowserClient } from '@repo/supabase/browser'
import {
  EMPTY_ADMIN_METRICS,
  type AdminMetricsSummary,
  type AdminNotificationAlert,
} from '@repo/supabase/utils'
import { useLocation } from '@/context/LocationContext'

interface AdminMetricsContextValue {
  metrics: AdminMetricsSummary
  alerts: AdminNotificationAlert[]
  totalAlertCount: number
  isLoading: boolean
  isRefreshing: boolean
  lastUpdatedAt: string | null
  refreshMetrics: () => Promise<void>
}

const AdminMetricsContext = createContext<AdminMetricsContextValue | undefined>(undefined)

const REALTIME_TABLES = [
  'orders',
  'pos_sessions',
  'stock_transfers',
  'purchase_orders',
  'return_requests',
  'product_reviews',
  'inventory_levels',
  'shelf_inventory',
] as const

export function AdminMetricsProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const { activeLocationId } = useLocation()

  const [metrics, setMetrics] = useState<AdminMetricsSummary>(EMPTY_ADMIN_METRICS)
  const [alerts, setAlerts] = useState<AdminNotificationAlert[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null)
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const isMountedRef = useRef(true)

  const refreshMetrics = useCallback(async () => {
    setIsRefreshing(true)
    try {
      const params = new URLSearchParams()
      if (activeLocationId) {
        params.set('locationId', activeLocationId)
      }
      const query = params.toString() ? `?${params.toString()}` : ''
      const res = await fetch(`/api/admin/metrics${query}`, { cache: 'no-store' })
      if (!res.ok) return
      const json = await res.json()
      if (json.success && json.metrics && isMountedRef.current) {
        setMetrics(json.metrics)
        setAlerts(Array.isArray(json.alerts) ? json.alerts : [])
        setLastUpdatedAt(json.updatedAt || new Date().toISOString())
      }
    } catch {
      // Fail gracefully without inventing metrics
    } finally {
      if (isMountedRef.current) {
        setIsLoading(false)
        setIsRefreshing(false)
      }
    }
  }, [activeLocationId])

  const scheduleRealtimeRefresh = useCallback(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current)
    }
    debounceTimerRef.current = setTimeout(() => {
      refreshMetrics()
    }, 350)
  }, [refreshMetrics])

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current)
    }
  }, [])

  // Refresh immediately when active hub changes or user navigates between Admin views
  useEffect(() => {
    refreshMetrics()
  }, [refreshMetrics, pathname])

  // Subscribe to Supabase Realtime across live OMS/WMS tables + 60s resilient fallback
  useEffect(() => {
    const supabase = createBrowserClient()
    let channel = supabase.channel(`admin_live_metrics_${activeLocationId || 'all'}`)

    for (const table of REALTIME_TABLES) {
      channel = channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table },
        scheduleRealtimeRefresh
      )
    }
    channel.subscribe()

    const fallbackInterval = setInterval(refreshMetrics, 60000)

    return () => {
      clearInterval(fallbackInterval)
      supabase.removeChannel(channel)
    }
  }, [activeLocationId, refreshMetrics, scheduleRealtimeRefresh])

  const totalAlertCount = useMemo(
    () => alerts.reduce((sum, item) => sum + item.count, 0),
    [alerts]
  )

  const value = useMemo<AdminMetricsContextValue>(
    () => ({
      metrics,
      alerts,
      totalAlertCount,
      isLoading,
      isRefreshing,
      lastUpdatedAt,
      refreshMetrics,
    }),
    [metrics, alerts, totalAlertCount, isLoading, isRefreshing, lastUpdatedAt, refreshMetrics]
  )

  return <AdminMetricsContext.Provider value={value}>{children}</AdminMetricsContext.Provider>
}

export function useAdminMetrics(): AdminMetricsContextValue {
  const ctx = useContext(AdminMetricsContext)
  if (!ctx) {
    throw new Error('useAdminMetrics must be used inside <AdminMetricsProvider />')
  }
  return ctx
}
