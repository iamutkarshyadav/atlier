'use client'

import React, { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
  AlertOctagon,
  AlertTriangle,
  RefreshCw,
  Search,
  CheckCircle2,
  ExternalLink,
  Clock,
  Check,
  BellOff,
  RotateCcw,
} from 'lucide-react'
import { Button } from '@repo/ui'
import { useLocation } from '@/context/LocationContext'
import {
  ALL_CATEGORIES,
  CATEGORY_LABELS,
  emptyExceptionsSummary,
  type ExceptionCategory,
  type ExceptionItem,
  type ExceptionsSummary,
} from '@/lib/exceptions'

interface EnrichedExceptionRow extends ExceptionItem {
  acknowledged?: boolean
  snoozedUntil?: string | null
  triageNote?: string | null
}

export default function ExceptionsCommandPage() {
  const { activeLocationId, activeLocationCode } = useLocation()
  const [scopeAllHubs, setScopeAllHubs] = useState(false)
  const [severity, setSeverity] = useState<'all' | 'critical' | 'warning'>('all')
  const [category, setCategory] = useState<'all' | ExceptionCategory>('all')
  const [search, setSearch] = useState('')
  const [includeAck, setIncludeAck] = useState(false)

  const [items, setItems] = useState<EnrichedExceptionRow[]>([])
  const [summary, setSummary] = useState<ExceptionsSummary>(emptyExceptionsSummary())
  const [testMode, setTestMode] = useState(true)
  const [isLoading, setIsLoading] = useState(true)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null)

  const loadExceptions = useCallback(async () => {
    setIsLoading(true)
    try {
      const params = new URLSearchParams()
      if (!scopeAllHubs && activeLocationId) params.set('locationId', activeLocationId)
      if (severity !== 'all') params.set('severity', severity)
      if (category !== 'all') params.set('category', category)
      if (search.trim()) params.set('search', search.trim())
      if (includeAck) params.set('includeAck', 'true')

      const res = await fetch(`/api/admin/exceptions?${params.toString()}`, {
        cache: 'no-store',
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to load SLA exceptions')
      }
      setItems(Array.isArray(json.items) ? json.items : [])
      setSummary(json.summary || emptyExceptionsSummary())
      setTestMode(Boolean(json.testMode))
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Unable to load exceptions' })
    } finally {
      setIsLoading(false)
    }
  }, [scopeAllHubs, activeLocationId, severity, category, search, includeAck])

  useEffect(() => {
    loadExceptions()
  }, [loadExceptions])

  const handleTriage = async (
    item: EnrichedExceptionRow,
    action: 'acknowledge' | 'snooze' | 'retry_gst_cancel'
  ) => {
    setBusyId(item.id)
    setFeedback(null)
    try {
      const body =
        action === 'acknowledge'
          ? { action: 'acknowledge', exceptionId: item.id }
          : action === 'snooze'
            ? { action: 'snooze', exceptionId: item.id, snoozeMinutes: 60 }
            : { action: 'retry_gst_cancel', irn: String(item.meta?.irn || '') }

      const res = await fetch('/api/admin/exceptions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        setFeedback({ type: 'error', message: json.error || `Action "${action}" failed` })
        return
      }
      setFeedback({
        type: 'success',
        message:
          json.message ||
          (action === 'acknowledge'
            ? `Acknowledged ${item.reference}.`
            : `Snoozed ${item.reference} for 60 minutes.`),
      })
      await loadExceptions()
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="space-y-4 font-mono pb-16">
      {/* Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 border-b border-chrome-800 pb-3">
        <div>
          <h1 className="text-base font-semibold text-zinc-100 flex items-center gap-2">
            <AlertOctagon className="w-4 h-4 text-rose-400" />
            <span>SLA &amp; Exception Command</span>
            <span className="text-3xs font-normal text-zinc-400 bg-chrome-900 px-1.5 py-0.5 border border-chrome-800">
              {scopeAllHubs ? 'ALL HUBS' : activeLocationCode || 'ALL HUBS'}
            </span>
          </h1>
          <p className="text-2xs text-zinc-400">
            Unified shift-supervisor action queue across Bolt 45m fittings, pick waves, replenishment, cycle counts, quarantine, ASNs &amp; GST cancel retries
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setScopeAllHubs((v) => !v)}
            className={`h-7 px-2.5 text-3xs uppercase font-bold border transition-colors ${
              scopeAllHubs
                ? 'bg-cyan-950/50 text-cyan-300 border-cyan-700'
                : 'bg-chrome-900 text-zinc-300 border-chrome-800 hover:bg-chrome-850'
            }`}
          >
            {scopeAllHubs ? 'Showing All Hubs' : 'Active Hub Only'}
          </button>
          <Button
            variant="terminal"
            size="sm"
            onClick={loadExceptions}
            isLoading={isLoading}
            className="h-7 px-2.5 text-2xs flex items-center gap-1.5"
          >
            <RefreshCw className="w-3 h-3" /> Refresh
          </Button>
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3 border text-xs flex items-center justify-between gap-2 ${
            feedback.type === 'success'
              ? 'bg-emerald-950/40 border-emerald-800 text-emerald-300'
              : 'bg-rose-950/40 border-rose-800 text-rose-300'
          }`}
        >
          <span>{feedback.message}</span>
          <button onClick={() => setFeedback(null)} className="text-zinc-400 hover:text-white font-bold">
            ×
          </button>
        </div>
      )}

      {/* Top KPI Ribbon */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="p-3.5 bg-chrome-900 border border-chrome-800 flex items-center justify-between">
          <div>
            <div className="text-3xs uppercase tracking-wider text-zinc-500 font-semibold">
              Total Open Exceptions
            </div>
            <div className="text-2xl font-bold text-zinc-100 tabular-nums mt-0.5">
              {summary.total}
            </div>
          </div>
          <Clock className="w-5 h-5 text-zinc-500" />
        </div>

        <div className="p-3.5 bg-chrome-900 border border-rose-900/60 flex items-center justify-between">
          <div>
            <div className="text-3xs uppercase tracking-wider text-rose-400 font-semibold">
              Critical (SLA Breached / Blocked)
            </div>
            <div className="text-2xl font-bold text-rose-400 tabular-nums mt-0.5">
              {summary.critical}
            </div>
          </div>
          <AlertOctagon className="w-5 h-5 text-rose-500" />
        </div>

        <div className="p-3.5 bg-chrome-900 border border-amber-900/60 flex items-center justify-between">
          <div>
            <div className="text-3xs uppercase tracking-wider text-amber-400 font-semibold">
              Warning (Action Needed)
            </div>
            <div className="text-2xl font-bold text-amber-400 tabular-nums mt-0.5">
              {summary.warning}
            </div>
          </div>
          <AlertTriangle className="w-5 h-5 text-amber-500" />
        </div>
      </div>

      {/* Category Breakdown Pills */}
      <div className="flex flex-wrap gap-1.5 text-3xs">
        <button
          type="button"
          onClick={() => setCategory('all')}
          className={`px-2.5 py-1 uppercase font-bold border transition-colors ${
            category === 'all'
              ? 'bg-zinc-100 text-zinc-950 border-zinc-100'
              : 'bg-chrome-900 text-zinc-400 border-chrome-800 hover:text-zinc-200'
          }`}
        >
          All ({summary.total})
        </button>
        {ALL_CATEGORIES.map((cat) => {
          const count = summary.byCategory[cat] || 0
          return (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              className={`px-2.5 py-1 uppercase font-bold border transition-colors ${
                category === cat
                  ? 'bg-emerald-500 text-zinc-950 border-emerald-400'
                  : count > 0
                    ? 'bg-chrome-900 text-zinc-200 border-chrome-750 hover:bg-chrome-850'
                    : 'bg-chrome-950 text-zinc-500 border-chrome-850'
              }`}
            >
              {CATEGORY_LABELS[cat]} ({count})
            </button>
          )
        })}
      </div>

      {/* Filter & Search Bar */}
      <div className="p-2.5 bg-chrome-900 border border-chrome-800 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search order, wave, bin, ASN, GSTIN..."
              className="w-full h-8 bg-chrome-950 border border-chrome-800 pl-8 pr-3 text-xs text-zinc-100"
            />
          </div>

          <select
            value={severity}
            onChange={(e) => setSeverity(e.target.value as any)}
            className="h-8 bg-chrome-950 border border-chrome-800 px-2.5 text-2xs text-zinc-200"
          >
            <option value="all">All Severities</option>
            <option value="critical">Critical Only</option>
            <option value="warning">Warning Only</option>
          </select>

          <label className="inline-flex items-center gap-1.5 px-2.5 h-8 bg-chrome-950 border border-chrome-800 text-2xs text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={includeAck}
              onChange={(e) => setIncludeAck(e.target.checked)}
              className="accent-cyan-400"
            />
            <span>Show Ack / Snoozed</span>
          </label>
        </div>

        <span className="text-3xs text-zinc-500 tabular-nums">
          {items.length} shown
        </span>
      </div>

      {/* Action Queue Table */}
      <div className="bg-chrome-900 border border-chrome-800 overflow-x-auto">
        <table className="w-full text-left text-xs border-collapse">
          <thead>
            <tr className="border-b border-chrome-800 bg-chrome-950 text-3xs uppercase tracking-wider text-zinc-400">
              <th className="p-2.5">Severity</th>
              <th className="p-2.5">Category</th>
              <th className="p-2.5">Reference &amp; Title</th>
              <th className="p-2.5">Hub / GSTIN</th>
              <th className="p-2.5">Age / SLA</th>
              <th className="p-2.5">Status &amp; Reason</th>
              <th className="p-2.5 text-right">Quick Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-chrome-800">
            {items.map((item) => (
              <tr
                key={item.id}
                className={`hover:bg-chrome-850/60 transition-colors ${
                  item.acknowledged || item.snoozedUntil ? 'opacity-60' : ''
                }`}
              >
                <td className="p-2.5">
                  <span
                    className={`px-1.5 py-0.5 text-3xs uppercase font-bold border ${
                      item.severity === 'critical'
                        ? 'bg-rose-950/70 text-rose-300 border-rose-700'
                        : 'bg-amber-950/60 text-amber-300 border-amber-700'
                    }`}
                  >
                    {item.severity}
                  </span>
                </td>
                <td className="p-2.5 text-2xs text-zinc-300 whitespace-nowrap">
                  {CATEGORY_LABELS[item.category]}
                </td>
                <td className="p-2.5 space-y-0.5">
                  <div className="font-bold text-zinc-100">{item.reference}</div>
                  <div className="text-3xs text-zinc-400">{item.title}</div>
                </td>
                <td className="p-2.5 text-2xs text-zinc-300">
                  {item.locationCode || 'GLOBAL'}
                </td>
                <td className="p-2.5 text-2xs font-bold tabular-nums whitespace-nowrap">
                  <span className={item.severity === 'critical' ? 'text-rose-400' : 'text-amber-400'}>
                    {item.slaLabel}
                  </span>
                </td>
                <td className="p-2.5 space-y-0.5 max-w-xs">
                  <div className="text-3xs uppercase text-zinc-300 font-semibold">
                    {item.status.replace(/_/g, ' ')}
                  </div>
                  <div className="text-3xs text-zinc-500 truncate" title={item.reason}>
                    {item.reason}
                  </div>
                </td>
                <td className="p-2.5 text-right">
                  <div className="inline-flex items-center gap-1.5">
                    {item.category === 'gst_retry' && testMode && (
                      <Button
                        variant="terminal"
                        size="sm"
                        isLoading={busyId === item.id}
                        onClick={() => handleTriage(item, 'retry_gst_cancel')}
                        className="h-7 px-2 text-3xs border-amber-700 text-amber-300"
                        title="Simulated offline retry (GST_TEST_MODE=true)"
                      >
                        <RotateCcw className="w-3 h-3 mr-1" /> Retry (Test)
                      </Button>
                    )}
                    <button
                      type="button"
                      disabled={busyId === item.id}
                      onClick={() => handleTriage(item, 'acknowledge')}
                      className="p-1.5 border border-chrome-800 text-zinc-400 hover:text-emerald-400 hover:bg-emerald-950/30"
                      title="Acknowledge"
                    >
                      <Check className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      disabled={busyId === item.id}
                      onClick={() => handleTriage(item, 'snooze')}
                      className="p-1.5 border border-chrome-800 text-zinc-400 hover:text-amber-400 hover:bg-amber-950/30"
                      title="Snooze 60 min"
                    >
                      <BellOff className="w-3 h-3" />
                    </button>
                    <Link
                      href={item.href}
                      className="inline-flex items-center gap-1 px-2 py-1 text-3xs border border-cyan-800/70 bg-chrome-950 hover:bg-chrome-800 text-cyan-300"
                    >
                      <span>Open</span>
                      <ExternalLink className="w-3 h-3" />
                    </Link>
                  </div>
                </td>
              </tr>
            ))}

            {items.length === 0 && !isLoading && (
              <tr>
                <td colSpan={7} className="p-12 text-center space-y-2">
                  <CheckCircle2 className="w-7 h-7 text-emerald-400 mx-auto" />
                  <div className="text-sm font-semibold text-zinc-200">All Clear — Zero Open Exceptions</div>
                  <p className="text-2xs text-zinc-500">
                    No SLA breaches, stalled waves, aging quarantine stock, late ASNs, or GST retry holds match the current filter.
                  </p>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
