'use client'

import React, { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  ShoppingBag,
  AlertTriangle,
  RefreshCw,
  ArrowRight,
  Store,
  Warehouse,
} from 'lucide-react'
import { Button } from '@repo/ui'
import {
  formatINR,
  type Order,
  type Product,
} from '@repo/supabase/utils'
import { useLocation } from '@/context/LocationContext'
import { StatusBadge } from '@/components/ui/StatusBadge'

export default function DashboardOverviewPage() {
  const { activeLocationCode, activeLocationId, locations } = useLocation()
  const [orders, setOrders] = useState<Order[]>([])
  const [products, setProducts] = useState<Array<Product & { primary_shelf_coordinate?: string | null }>>([])
  const [primaryBinByProductId, setPrimaryBinByProductId] = useState<Record<string, string>>({})
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [period, setPeriod] = useState<'today' | '7d' | '30d'>('7d')

  const loadData = useCallback(async () => {
    setIsLoading(true)
    setLoadError(null)
    try {
      const invUrl = activeLocationId
        ? `/api/admin/storefront-inventory?locationId=${encodeURIComponent(activeLocationId)}`
        : '/api/admin/storefront-inventory'

      const [ordersRes, invRes] = await Promise.all([
        fetch('/api/orders', { cache: 'no-store' }),
        fetch(invUrl, { cache: 'no-store' }),
      ])

      const ordersJson = await ordersRes.json().catch(() => ({}))
      if (!ordersRes.ok || !ordersJson.success) {
        throw new Error(ordersJson?.error || 'Failed to load orders feed')
      }

      const invJson = await invRes.json().catch(() => ({}))
      if (!invRes.ok || !invJson.success) {
        throw new Error(invJson?.error || 'Failed to load inventory catalog')
      }

      const fetchedOrders: Order[] = Array.isArray(ordersJson.orders) ? ordersJson.orders : []
      const fetchedProducts: any[] = Array.isArray(invJson.products) ? invJson.products : []

      const binMap: Record<string, string> = {}
      for (const p of fetchedProducts) {
        const firstCoord = (p.variants || []).find((v: any) => v.primary_shelf_coordinate)?.primary_shelf_coordinate
        if (firstCoord) binMap[p.id] = firstCoord
      }

      setOrders(fetchedOrders)
      setProducts(fetchedProducts)
      setPrimaryBinByProductId(binMap)
    } catch (err: any) {
      setLoadError(err?.message || 'Failed to refresh omnichannel dashboard telemetry')
    } finally {
      setIsLoading(false)
    }
  }, [activeLocationId])

  useEffect(() => {
    loadData()
  }, [loadData])

  const scopedOrders = useMemo(() => {
    const now = new Date()
    const cutoffMs =
      period === 'today'
        ? new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
        : now.getTime() - (period === '7d' ? 7 : 30) * 86400000

    return orders.filter((o) => {
      if (
        activeLocationId &&
        o.source_location_id !== activeLocationId &&
        o.fulfillment_location_id !== activeLocationId
      ) {
        return false
      }
      const ts = o.created_at ? new Date(o.created_at).getTime() : now.getTime()
      return ts >= cutoffMs
    })
  }, [orders, activeLocationId, period])

  const trendSeries = useMemo(() => {
    const days = period === 'today' ? 1 : period === '7d' ? 7 : 30
    const buckets: Array<{ label: string; revenue: number; count: number }> = []
    const now = new Date()
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(now.getTime() - i * 86400000)
      const key = d.toISOString().slice(0, 10)
      const label =
        days === 1
          ? 'Today'
          : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })
      buckets.push({ label: key, revenue: 0, count: 0 })
      buckets[buckets.length - 1]!.label = label
    }
    const indexByDate = new Map<string, number>()
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(now.getTime() - i * 86400000)
      indexByDate.set(d.toISOString().slice(0, 10), days - 1 - i)
    }
    for (const o of scopedOrders) {
      if (o.status === 'cancelled') continue
      const key = o.created_at ? String(o.created_at).slice(0, 10) : now.toISOString().slice(0, 10)
      const idx = indexByDate.get(key)
      if (idx !== undefined && buckets[idx]) {
        buckets[idx]!.revenue += Number(o.total) || 0
        buckets[idx]!.count += 1
      }
    }
    const maxRev = Math.max(1, ...buckets.map((b) => b.revenue))
    const maxCnt = Math.max(1, ...buckets.map((b) => b.count))
    return { buckets, maxRev, maxCnt }
  }, [scopedOrders, period])

  // Derived metrics (exclude cancelled orders from realized gross revenue)
  const grossRevenue = scopedOrders
    .filter((ord) => ord.status !== 'cancelled')
    .reduce((sum, ord) => sum + (Number(ord.total) || 0), 0)
  const openOrdersCount = scopedOrders.filter(
    (o) => o.status === 'pending' || o.status === 'processing' || o.status === 'out_for_delivery'
  ).length
  const lowStockItems = products.filter((p) => {
    if ((p as any).is_archived) return false
    const qty =
      typeof (p as any).local_stock === 'number'
        ? (p as any).local_stock
        : typeof (p as any).totalVariantStock === 'number'
          ? (p as any).totalVariantStock
          : p.stock
    return qty <= 5
  })
  const activeNodesCount = locations.filter((l) => l.is_active !== false).length

  return (
    <div className="space-y-4 font-mono">
      {/* Top Title & Actions Bar */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 border-b border-chrome-800 pb-3">
        <div>
          <h1 className="text-base font-semibold text-zinc-100 flex items-center gap-2">
            <span>Omnichannel Operations Control</span>
            <span className="text-2xs font-normal text-zinc-500 bg-chrome-900 px-1.5 py-0.5 border border-chrome-800">
              {activeLocationCode}
            </span>
          </h1>
          <p className="text-2xs text-zinc-400">
            Realtime supply chain, inventory levels, online dispatch, and boutique POS stream
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center border border-chrome-800 bg-chrome-950 p-0.5 text-3xs">
            {([
              { id: 'today', label: 'Today' },
              { id: '7d', label: '7D' },
              { id: '30d', label: '30D' },
            ] as const).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPeriod(p.id)}
                className={`px-2 py-1 uppercase font-semibold transition-colors ${
                  period === p.id
                    ? 'bg-emerald-950/60 text-emerald-400 border border-emerald-800/60'
                    : 'text-zinc-500 hover:text-zinc-200 border border-transparent'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
          <Button
            variant="terminal"
            size="sm"
            onClick={loadData}
            isLoading={isLoading}
            className="h-7 px-2.5 text-2xs flex items-center gap-1.5"
          >
            <RefreshCw className="w-3 h-3" /> Refresh
          </Button>
          <Link href="/pos">
            <Button
              variant="terminal"
              size="sm"
              className="h-7 px-2.5 text-2xs bg-emerald-950/40 text-emerald-400 border border-emerald-800/60 hover:bg-emerald-900/40 flex items-center gap-1.5"
            >
              <Store className="w-3 h-3" /> POS Terminal
            </Button>
          </Link>
          <Link href="/locations">
            <Button
              variant="terminal"
              size="sm"
              className="h-7 px-2.5 text-2xs bg-chrome-900 text-zinc-300 border border-chrome-800 hover:bg-chrome-850 flex items-center gap-1.5"
            >
              <Warehouse className="w-3 h-3" /> Shelf WMS
            </Button>
          </Link>
        </div>
      </div>

      {/* Error Banner */}
      {loadError && (
        <div className="p-3 bg-rose-950/60 border border-rose-800/80 text-rose-300 text-xs flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{loadError}</span>
          </div>
          <Button variant="terminal" size="sm" onClick={loadData} className="h-6 px-2 text-3xs">
            Retry
          </Button>
        </div>
      )}

      {/* Dense 44px Horizontal Operational Metric Ribbon */}
      <div className="h-11 bg-chrome-900 border border-chrome-800 grid grid-cols-2 lg:grid-cols-4 divide-x divide-chrome-800 items-center px-1">
        {/* Metric 1: Realized Revenue */}
        <div className="px-3 flex items-center justify-between">
          <span className="text-3xs uppercase tracking-wider text-zinc-500 font-semibold">
            Realized Gross
          </span>
          <span className="text-sm font-semibold text-zinc-100 tabular-nums">
            {formatINR(grossRevenue)}
          </span>
        </div>

        {/* Metric 2: Open In-Flight Orders */}
        <div className="px-3 flex items-center justify-between">
          <span className="text-3xs uppercase tracking-wider text-zinc-500 font-semibold">
            In-Flight Orders
          </span>
          <div className="flex items-center gap-1.5">
            <span className="text-sm font-semibold text-amber-400 tabular-nums">
              {openOrdersCount}
            </span>
            <span className="text-3xs text-zinc-500">/ {scopedOrders.length} total</span>
          </div>
        </div>

        {/* Metric 3: Low-Stock Alerts */}
        <div className="px-3 flex items-center justify-between">
          <span className="text-3xs uppercase tracking-wider text-zinc-500 font-semibold">
            Low Stock SKUs
          </span>
          <span className={`text-sm font-semibold tabular-nums ${lowStockItems.length > 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
            {lowStockItems.length}
          </span>
        </div>

        {/* Metric 4: Active Locations & Nodes */}
        <div className="px-3 flex items-center justify-between">
          <span className="text-3xs uppercase tracking-wider text-zinc-500 font-semibold">
            Operational Nodes
          </span>
          <span className="text-sm font-semibold text-cyan-400 tabular-nums">
            {activeNodesCount} Active
          </span>
        </div>
      </div>

      {/* Split View: Revenue & Order Trend Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-chrome-900 border border-chrome-800 p-3 space-y-2">
          <div className="flex items-center justify-between text-3xs uppercase tracking-wider text-zinc-400 font-semibold">
            <span>Revenue Trend ({period.toUpperCase()})</span>
            <span className="text-emerald-400 tabular-nums">{formatINR(grossRevenue)}</span>
          </div>
          <div className="h-28 flex items-end gap-1 pt-2 border-t border-chrome-800">
            {trendSeries.buckets.map((b, idx) => {
              const pct = Math.max(b.revenue > 0 ? 6 : 2, Math.round((b.revenue / trendSeries.maxRev) * 100))
              return (
                <div
                  key={idx}
                  className="flex-1 flex flex-col items-center justify-end h-full group"
                  title={`${b.label}: ${formatINR(b.revenue)} (${b.count} orders)`}
                >
                  <div
                    className={`w-full transition-all ${b.revenue > 0 ? 'bg-emerald-500/80 group-hover:bg-emerald-400' : 'bg-chrome-800'}`}
                    style={{ height: `${pct}%` }}
                  />
                </div>
              )
            })}
          </div>
          <div className="flex justify-between text-[9px] text-zinc-500">
            <span>{trendSeries.buckets[0]?.label}</span>
            <span>{trendSeries.buckets[trendSeries.buckets.length - 1]?.label}</span>
          </div>
        </div>

        <div className="bg-chrome-900 border border-chrome-800 p-3 space-y-2">
          <div className="flex items-center justify-between text-3xs uppercase tracking-wider text-zinc-400 font-semibold">
            <span>Order Volume Trend ({period.toUpperCase()})</span>
            <span className="text-cyan-400 tabular-nums">
              {scopedOrders.filter((o) => o.status !== 'cancelled').length} orders
            </span>
          </div>
          <div className="h-28 flex items-end gap-1 pt-2 border-t border-chrome-800">
            {trendSeries.buckets.map((b, idx) => {
              const pct = Math.max(b.count > 0 ? 8 : 2, Math.round((b.count / trendSeries.maxCnt) * 100))
              return (
                <div
                  key={idx}
                  className="flex-1 flex flex-col items-center justify-end h-full group"
                  title={`${b.label}: ${b.count} orders`}
                >
                  <div
                    className={`w-full transition-all ${b.count > 0 ? 'bg-cyan-500/80 group-hover:bg-cyan-400' : 'bg-chrome-800'}`}
                    style={{ height: `${pct}%` }}
                  />
                </div>
              )
            })}
          </div>
          <div className="flex justify-between text-[9px] text-zinc-500">
            <span>{trendSeries.buckets[0]?.label}</span>
            <span>{trendSeries.buckets[trendSeries.buckets.length - 1]?.label}</span>
          </div>
        </div>
      </div>

      {/* Split View: Live Omnichannel Orders (60%) & Low-Stock Alerts (40%) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left Column: Live Omnichannel Orders */}
        <div className="lg:col-span-7 bg-chrome-900 border border-chrome-800 flex flex-col">
          <div className="h-9 px-3 border-b border-chrome-800 flex items-center justify-between bg-chrome-950">
            <span className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold flex items-center gap-2">
              <ShoppingBag className="w-3.5 h-3.5 text-zinc-400" />
              Live Omnichannel Orders
            </span>
            <Link
              href="/orders"
              className="text-2xs text-zinc-500 hover:text-zinc-200 transition-colors flex items-center gap-1"
            >
              All Orders <ArrowRight className="w-3 h-3" />
            </Link>
          </div>

          <div className="divide-y divide-chrome-800 flex-1 overflow-y-auto max-h-[460px]">
            {isLoading && scopedOrders.length === 0 ? (
              <div className="p-4 space-y-2.5 animate-pulse">
                {[1, 2, 3, 4].map((n) => (
                  <div key={n} className="h-10 bg-chrome-850/70 border border-chrome-800" />
                ))}
              </div>
            ) : (
              scopedOrders.slice(0, 8).map((ord) => {
              const isPOS = ord.order_number?.startsWith('POS-')
              return (
                <div
                  key={ord.id}
                  className="px-3 py-2 flex items-center justify-between hover:bg-chrome-850 transition-colors text-xs"
                >
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-zinc-100 tabular-nums">
                        {ord.order_number || `ORD-${ord.id.slice(0, 8).toUpperCase()}`}
                      </span>
                      <span className="text-3xs font-mono uppercase bg-chrome-800 text-zinc-300 px-1 py-0.2 border border-chrome-750">
                        {isPOS ? 'POS Boutique' : 'Online Store'}
                      </span>
                      <StatusBadge variant={ord.status} dot />
                    </div>
                    <p className="text-2xs text-zinc-500 truncate max-w-sm">
                      {ord.shipping_address || 'Walk-in Boutique Client'}
                    </p>
                  </div>

                  <div className="text-right">
                    <p className="font-semibold text-zinc-100 tabular-nums">
                      {formatINR(ord.total)}
                    </p>
                    <p className="text-3xs text-zinc-500 tabular-nums">
                      {ord.created_at ? new Date(ord.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Just now'}
                    </p>
                  </div>
                </div>
              )
            })
            )}

            {scopedOrders.length === 0 && !isLoading && (
              <div className="p-8 text-center text-xs text-zinc-500">
                No active orders recorded. Checkouts from POS or Storefront will populate here.
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Low Stock Shelf Alerts */}
        <div className="lg:col-span-5 bg-chrome-900 border border-chrome-800 flex flex-col">
          <div className="h-9 px-3 border-b border-chrome-800 flex items-center justify-between bg-chrome-950">
            <span className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold flex items-center gap-2">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
              Low Stock & Replenishment Alerts
            </span>
            <Link
              href="/storefront-inventory"
              className="text-2xs text-zinc-500 hover:text-zinc-200 transition-colors flex items-center gap-1"
            >
              Storefront Inventory <ArrowRight className="w-3 h-3" />
            </Link>
          </div>

          <div className="divide-y divide-chrome-800 flex-1 overflow-y-auto max-h-[460px]">
            {isLoading && lowStockItems.length === 0 ? (
              <div className="p-4 space-y-2.5 animate-pulse">
                {[1, 2, 3, 4].map((n) => (
                  <div key={n} className="h-10 bg-chrome-850/70 border border-chrome-800" />
                ))}
              </div>
            ) : lowStockItems.length > 0 ? (
              lowStockItems.map((prod) => {
                const qty =
                  typeof (prod as any).local_stock === 'number'
                    ? (prod as any).local_stock
                    : typeof (prod as any).totalVariantStock === 'number'
                      ? (prod as any).totalVariantStock
                      : prod.stock
                return (
                <div
                  key={prod.id}
                  className="px-3 py-2 flex items-center justify-between hover:bg-chrome-850 transition-colors text-xs"
                >
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-zinc-200 truncate max-w-[180px]">
                        {prod.title}
                      </span>
                      <span className="text-3xs text-zinc-500 uppercase">{prod.category || 'Garment'}</span>
                    </div>
                    <div className="flex items-center gap-2 text-2xs text-zinc-500">
                      <span>Primary Bin:</span>
                      <span className="text-zinc-300 font-semibold">
                        {primaryBinByProductId[prod.id] || 'Unassigned'}
                      </span>
                    </div>
                  </div>

                  <div className="text-right space-y-1">
                    <span className="inline-block px-1.5 py-0.5 text-2xs font-semibold tabular-nums bg-rose-950/40 text-rose-400 border border-rose-800/60">
                      {qty} units remaining
                    </span>
                    <Link
                      href={`/transfers?product=${prod.id}`}
                      className="block text-3xs text-zinc-400 hover:text-emerald-400 underline"
                    >
                      Initiate Transfer
                    </Link>
                  </div>
                </div>
                )
              })
            ) : (
              <div className="p-8 text-center text-xs text-zinc-500">
                All shelf inventories exceed safety reorder thresholds.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
