'use client'

import React, { useMemo, useState } from 'react'
import Link from 'next/link'
import {
  Zap,
  Truck,
  Package,
  CheckCircle2,
  ArrowRight,
  ExternalLink,
  RefreshCw,
  Clock,
  Store,
  AlertCircle,
} from 'lucide-react'
import type { OrderWithItems, OrderStatus } from '@repo/supabase/utils'
import { evaluateOrderPipeline } from '@/lib/courier/pipeline'
import type { CourierRuntimeStatus, PipelineStage } from '@/lib/courier/types'

interface OrderPipelineStripProps {
  orders: OrderWithItems[]
  runtime: CourierRuntimeStatus | null
  activeStageFilter: PipelineStage | 'all'
  onStageFilterChange: (stage: PipelineStage | 'all') => void
  onRefresh: () => Promise<void>
  onOrderStatusChange: (orderId: string, nextStatus: OrderStatus) => Promise<void>
  onNotify: (msg: string) => void
}

const STAGE_CARDS: Array<{
  id: PipelineStage
  label: string
  hint: string
  accent: string
}> = [
  { id: 'new', label: '1. New / Unrouted', hint: 'Auto-assign hub & prep', accent: 'text-rose-400 border-rose-700/70' },
  { id: 'pick', label: '2. Pick from Shelf', hint: 'Wave / auto-pick', accent: 'text-amber-400 border-amber-700/70' },
  { id: 'pack_awb', label: '3. Pack & Ekart AWB', hint: 'Book courier pickup', accent: 'text-cyan-400 border-cyan-700/70' },
  { id: 'in_transit', label: '4. Pickup / Transit', hint: 'In courier hands', accent: 'text-blue-400 border-blue-700/70' },
  { id: 'delivered', label: '5. Delivered', hint: 'Complete & invoiced', accent: 'text-emerald-400 border-emerald-700/70' },
  { id: 'offline_complete', label: 'Offline / POS', hint: 'Walk-in counter orders', accent: 'text-violet-400 border-violet-700/70' },
]

export function OrderPipelineStrip({
  orders,
  runtime,
  activeStageFilter,
  onStageFilterChange,
  onRefresh,
  onOrderStatusChange,
  onNotify,
}: OrderPipelineStripProps) {
  const [busyId, setBusyId] = useState<string | null>(null)
  const [isBatchRunning, setIsBatchRunning] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const evaluated = useMemo(
    () =>
      orders.map((order) => ({
        order,
        info: evaluateOrderPipeline(order as any),
      })),
    [orders]
  )

  const stageCounts = useMemo(() => {
    const map: Record<PipelineStage, number> = {
      new: 0,
      pick: 0,
      pack_awb: 0,
      in_transit: 0,
      delivered: 0,
      offline_complete: 0,
      cancelled: 0,
    }
    for (const e of evaluated) {
      map[e.info.stage] = (map[e.info.stage] || 0) + 1
    }
    return map
  }, [evaluated])

  const autoRoutableIds = useMemo(
    () =>
      evaluated
        .filter((e) => !e.info.isOfflinePos && (e.info.stage === 'new' || e.info.stage === 'pick'))
        .map((e) => e.order.id),
    [evaluated]
  )

  const actionQueue = useMemo(
    () => evaluated.filter((e) => e.info.needsAttention).slice(0, 6),
    [evaluated]
  )

  const handleAutoRouteAll = async () => {
    if (autoRoutableIds.length === 0) return
    setIsBatchRunning(true)
    setErrorMsg(null)
    try {
      const res = await fetch('/api/admin/orders/pipeline', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'auto_route_batch',
          orderIds: autoRoutableIds,
          autoBookEkart: true,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Auto-route batch failed')
      }
      onNotify(
        `Auto-routed ${json.routedCount} order(s) — booked ${json.awbCount} Ekart AWB(s)${
          json.failedCount ? `, ${json.failedCount} need review` : ''
        }.`
      )
      await onRefresh()
    } catch (err: any) {
      setErrorMsg(err?.message || 'Batch auto-routing failed')
    } finally {
      setIsBatchRunning(false)
    }
  }

  const handleSingleAction = async (
    orderId: string,
    action: 'auto_route' | 'book_ekart' | 'mark_delivered'
  ) => {
    setBusyId(orderId)
    setErrorMsg(null)
    try {
      if (action === 'mark_delivered') {
        await onOrderStatusChange(orderId, 'delivered')
        return
      }
      const res = await fetch('/api/admin/orders/pipeline', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          action === 'book_ekart'
            ? { action: 'book_ekart', orderId }
            : { action: 'auto_route_order', orderId, autoBookEkart: true }
        ),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Action failed')
      }
      const msg =
        action === 'book_ekart'
          ? `Ekart pickup booked: AWB ${json.shipment?.awbCode || ''}`
          : `Order routed${json.assignedLocationCode ? ` → ${json.assignedLocationCode}` : ''}${
              json.awbCode ? ` • AWB ${json.awbCode}` : ''
            }${json.pickNote ? ` (${json.pickNote})` : ''}`
      onNotify(msg)
      await onRefresh()
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to advance order')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <section className="bg-chrome-900 border border-chrome-800 p-4 space-y-4">
      {/* Header Row */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-bold text-zinc-100 flex items-center gap-2">
              <Zap className="w-4 h-4 text-emerald-400" />
              Orders → Outbound Auto-Routing Pipeline
            </h2>
            {runtime && (
              <span
                className={`text-3xs uppercase px-2 py-0.5 border font-bold ${
                  runtime.testMode
                    ? 'bg-amber-950/50 text-amber-300 border-amber-700/70'
                    : 'bg-emerald-950/50 text-emerald-300 border-emerald-700/70'
                }`}
              >
                {runtime.testMode ? 'Ekart Test Mode (Mock)' : 'Ekart Live API'}
              </span>
            )}
          </div>
          <p className="text-2xs text-zinc-400">
            Every online, Bolt 45-min, and offline/POS order lands here with its exact next step and 1-click routing to Outbound Dispatch &amp; Ekart pickup.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={autoRoutableIds.length === 0 || isBatchRunning}
            onClick={handleAutoRouteAll}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-2xs font-bold bg-emerald-500 hover:bg-emerald-400 text-zinc-950 disabled:opacity-45 transition-colors"
          >
            {isBatchRunning ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Zap className="w-3.5 h-3.5" />
            )}
            Auto-Route Ready ({autoRoutableIds.length})
          </button>

          <Link
            href="/dispatch"
            className="inline-flex items-center gap-1.5 px-3 py-2 text-2xs font-semibold bg-chrome-950 hover:bg-chrome-850 border border-chrome-750 text-zinc-200 transition-colors"
          >
            <Truck className="w-3.5 h-3.5 text-cyan-400" />
            Open Outbound Dispatch
            <ExternalLink className="w-3 h-3" />
          </Link>
        </div>
      </div>

      {errorMsg && (
        <div className="p-2.5 bg-rose-950/40 border border-rose-700/70 text-rose-200 text-2xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Stage Stepper Cards (Click to Filter Manifest Below) */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2">
        {STAGE_CARDS.map((card) => {
          const count = stageCounts[card.id] || 0
          const active = activeStageFilter === card.id
          return (
            <button
              key={card.id}
              type="button"
              onClick={() => onStageFilterChange(active ? 'all' : card.id)}
              className={`p-3 border text-left transition-all ${
                active
                  ? 'bg-emerald-950/35 border-emerald-500 ring-1 ring-emerald-500/40'
                  : 'bg-chrome-950 border-chrome-800 hover:border-chrome-700'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-3xs font-bold text-zinc-300 truncate">{card.label}</span>
                <span
                  className={`text-sm font-bold tabular-nums ${
                    count > 0 ? card.accent.split(' ')[0] : 'text-zinc-500'
                  }`}
                >
                  {count}
                </span>
              </div>
              <div className="text-3xs text-zinc-400 mt-0.5 truncate">{card.hint}</div>
            </button>
          )
        })}
      </div>

      {activeStageFilter !== 'all' && (
        <div className="flex items-center justify-between px-3 py-1.5 bg-cyan-950/30 border border-cyan-800/60 text-2xs text-cyan-200">
          <span>
            Filtering manifest by pipeline stage: <strong className="uppercase">{activeStageFilter.replace('_', ' ')}</strong>
          </span>
          <button
            type="button"
            onClick={() => onStageFilterChange('all')}
            className="text-3xs underline font-semibold"
          >
            Show all stages
          </button>
        </div>
      )}

      {/* Next-Step Action Queue */}
      {actionQueue.length > 0 ? (
        <div className="space-y-2">
          <div className="text-3xs uppercase font-bold tracking-wider text-zinc-400 flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-amber-400" />
            Next Steps Requiring Action ({actionQueue.length})
          </div>
          <div className="divide-y divide-chrome-800 border border-chrome-800 bg-chrome-950">
            {actionQueue.map(({ order, info }) => (
              <div
                key={order.id}
                className="p-3 flex flex-col md:flex-row md:items-center justify-between gap-3 hover:bg-chrome-900/70 transition-colors"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold text-zinc-100 tabular-nums">
                      {order.order_number}
                    </span>
                    <span
                      className={`text-3xs px-1.5 py-0.5 border font-bold uppercase ${
                        info.isOfflinePos
                          ? 'bg-violet-950/50 text-violet-300 border-violet-700/70'
                          : info.isBolt
                            ? 'bg-amber-950/50 text-amber-300 border-amber-700/70'
                            : 'bg-cyan-950/50 text-cyan-300 border-cyan-700/70'
                      }`}
                    >
                      {info.isOfflinePos ? (
                        <span className="inline-flex items-center gap-1">
                          <Store className="w-3 h-3" /> Offline / POS
                        </span>
                      ) : info.isBolt ? (
                        'Bolt 45m'
                      ) : (
                        'Online'
                      )}
                    </span>
                    <span className="text-3xs px-1.5 py-0.5 bg-chrome-900 border border-chrome-750 text-zinc-300 font-semibold">
                      Route: {info.routeLabel}
                    </span>
                    {(order as any).awb_code && (
                      <span className="text-3xs px-1.5 py-0.5 bg-emerald-950/50 border border-emerald-700/60 text-emerald-300 font-semibold">
                        AWB: {(order as any).awb_code}
                      </span>
                    )}
                  </div>
                  <p className="text-2xs text-zinc-300 flex items-center gap-1.5">
                    <ArrowRight className="w-3 h-3 text-emerald-400 shrink-0" />
                    <span>{info.nextStep}</span>
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {info.primaryAction === 'open_bolt' ? (
                    <Link
                      href="/bolt"
                      className="px-3 py-1.5 text-2xs font-bold bg-amber-500 text-zinc-950 hover:bg-amber-400"
                    >
                      {info.primaryActionLabel}
                    </Link>
                  ) : info.primaryAction !== 'none' ? (
                    <button
                      type="button"
                      disabled={busyId === order.id}
                      onClick={() => handleSingleAction(order.id, info.primaryAction as any)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-2xs font-bold bg-zinc-100 hover:bg-white text-zinc-950 disabled:opacity-50"
                    >
                      {busyId === order.id ? (
                        <RefreshCw className="w-3 h-3 animate-spin" />
                      ) : (
                        <Package className="w-3 h-3" />
                      )}
                      {info.primaryActionLabel}
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="p-3 bg-emerald-950/25 border border-emerald-800/60 text-emerald-300 text-2xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>All caught up! Every order is routed, dispatched, or completed.</span>
        </div>
      )}
    </section>
  )
}
