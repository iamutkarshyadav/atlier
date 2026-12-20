'use client'

import React, { useCallback, useEffect, useState } from 'react'
import {
  RefreshCw,
  ShieldCheck,
  TrendingDown,
  ShoppingBag,
  Tag,
  Download,
  IndianRupee,
} from 'lucide-react'
import { Button } from '@repo/ui'

interface CampaignRow {
  id: string
  name: string
  type: string
  redemptions: number
  totalDiscount: number
  attributedRevenue: number
  avgOrderValue: number
  marginClampedCount: number
  marginProtected: boolean
}

interface AnalyticsData {
  totalRedemptions: number
  totalDiscountAmount: number
  totalAttributedRevenue: number
  averageOrderValue: number
  averageDiscountValue: number
  marginProtectedCount: number
  marginClampedTotal: number
  campaigns: CampaignRow[]
}

export default function PromotionsAnalyticsPage() {
  const [data, setData] = useState<AnalyticsData | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [rangePreset, setRangePreset] = useState<'7d' | '30d' | '90d' | 'all'>('30d')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')

  const computePresetDates = (preset: '7d' | '30d' | '90d' | 'all') => {
    if (preset === 'all') return { from: '', to: '' }
    const days = preset === '7d' ? 7 : preset === '30d' ? 30 : 90
    const end = new Date()
    const start = new Date(end.getTime() - days * 86400000)
    return {
      from: start.toISOString().slice(0, 10),
      to: end.toISOString().slice(0, 10),
    }
  }

  const loadAnalytics = useCallback(async (from?: string, to?: string) => {
    setIsLoading(true)
    setLoadError(null)
    try {
      const params = new URLSearchParams()
      if (from) params.set('from', from)
      if (to) params.set('to', to)
      const qs = params.toString()
      const res = await fetch(`/api/admin/promotions/analytics${qs ? `?${qs}` : ''}`, {
        cache: 'no-store',
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        throw new Error(json?.error || 'Failed to load promotion analytics')
      }
      setData(json)
    } catch (err: any) {
      setLoadError(err?.message || 'Failed to load analytics')
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    const { from, to } = computePresetDates('30d')
    setFromDate(from)
    setToDate(to)
    loadAnalytics(from, to)
  }, [loadAnalytics])

  const handlePresetClick = (preset: '7d' | '30d' | '90d' | 'all') => {
    setRangePreset(preset)
    const { from, to } = computePresetDates(preset)
    setFromDate(from)
    setToDate(to)
    loadAnalytics(from, to)
  }

  const handleExportCsv = () => {
    if (!data?.campaigns?.length) return
    const headers = [
      'Campaign',
      'Type',
      'Margin Protected',
      'Redemptions',
      'Attributed Revenue (INR)',
      'AOV (INR)',
      'Discount Waived (INR)',
      'Margin Clamps',
    ]
    const escape = (v: unknown) => {
      const s = String(v ?? '')
      return s.includes(',') || s.includes('"') ? `"${s.replace(/"/g, '""')}"` : s
    }
    const csv = [
      headers.join(','),
      ...data.campaigns.map((c) =>
        [
          c.name,
          c.type,
          c.marginProtected ? 'YES' : 'NO',
          c.redemptions,
          c.attributedRevenue,
          c.avgOrderValue,
          c.totalDiscount,
          c.marginClampedCount,
        ]
          .map(escape)
          .join(',')
      ),
    ].join('\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `promotions-analytics-${fromDate || 'all'}-to-${toDate || 'now'}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight uppercase font-mono">
              Promotions & Margin Analytics
            </h1>
            <span className="px-2 py-0.5 text-[10px] font-mono tracking-widest bg-emerald-500/10 text-emerald-500 border border-emerald-500/20 rounded">
              AUDIT ACTIVE
            </span>
          </div>
          <p className="text-xs sm:text-sm text-muted-foreground mt-1">
            Date-filtered redemption attribution, revenue/AOV lift, margin-floor locks, and CSV export.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={handleExportCsv}
            disabled={!data?.campaigns?.length}
            className="font-mono text-xs"
          >
            <Download className="h-3.5 w-3.5 mr-1.5" />
            Export CSV
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => loadAnalytics(fromDate, toDate)}
            disabled={isLoading}
            className="font-mono text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${isLoading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>
      </div>

      {/* Date Range Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg border border-border/60 bg-card text-xs font-mono">
        <div className="flex items-center gap-1.5">
          {(['7d', '30d', '90d', 'all'] as const).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => handlePresetClick(p)}
              className={`px-2.5 py-1 uppercase rounded border transition-colors ${
                rangePreset === p
                  ? 'bg-foreground text-background border-foreground font-semibold'
                  : 'border-border/60 text-muted-foreground hover:text-foreground'
              }`}
            >
              {p === 'all' ? 'All Time' : p.toUpperCase()}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <input
            type="date"
            value={fromDate}
            onChange={(e) => {
              setFromDate(e.target.value)
              setRangePreset('all')
            }}
            className="px-2 py-1 bg-background border border-border/60 rounded text-xs"
          />
          <span className="text-muted-foreground">to</span>
          <input
            type="date"
            value={toDate}
            onChange={(e) => {
              setToDate(e.target.value)
              setRangePreset('all')
            }}
            className="px-2 py-1 bg-background border border-border/60 rounded text-xs"
          />
          <Button
            variant="outline"
            size="sm"
            onClick={() => loadAnalytics(fromDate, toDate)}
            className="h-7 px-2.5 text-xs font-mono"
          >
            Apply
          </Button>
        </div>
      </div>

      {loadError && (
        <div className="p-3 rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-400 text-xs font-mono">
          {loadError}
        </div>
      )}

      {/* KPI Overview */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="p-4 rounded-lg border border-border/60 bg-card">
          <div className="flex items-center justify-between text-muted-foreground mb-2">
            <span className="text-xs uppercase font-mono tracking-wider">Attributed Rev</span>
            <IndianRupee className="h-4 w-4 text-emerald-500" />
          </div>
          <div className="text-2xl font-bold font-mono text-emerald-500">
            ₹{(data?.totalAttributedRevenue ?? 0).toLocaleString('en-IN')}
          </div>
          <p className="text-[11px] text-muted-foreground mt-1">
            AOV: ₹{(data?.averageOrderValue ?? 0).toLocaleString('en-IN')}
          </p>
        </div>

        <div className="p-4 rounded-lg border border-border/60 bg-card">
          <div className="flex items-center justify-between text-muted-foreground mb-2">
            <span className="text-xs uppercase font-mono tracking-wider">Redemptions</span>
            <ShoppingBag className="h-4 w-4 text-primary" />
          </div>
          <div className="text-2xl font-bold font-mono">{data?.totalRedemptions ?? 0}</div>
          <p className="text-[11px] text-muted-foreground mt-1">Selected window</p>
        </div>

        <div className="p-4 rounded-lg border border-border/60 bg-card">
          <div className="flex items-center justify-between text-muted-foreground mb-2">
            <span className="text-xs uppercase font-mono tracking-wider">Privileges Given</span>
            <Tag className="h-4 w-4 text-blue-500" />
          </div>
          <div className="text-2xl font-bold font-mono">
            ₹{(data?.totalDiscountAmount ?? 0).toLocaleString('en-IN')}
          </div>
          <p className="text-[11px] text-muted-foreground mt-1">Net customer savings</p>
        </div>

        <div className="p-4 rounded-lg border border-border/60 bg-card">
          <div className="flex items-center justify-between text-muted-foreground mb-2">
            <span className="text-xs uppercase font-mono tracking-wider">Margin Locks</span>
            <ShieldCheck className="h-4 w-4 text-emerald-500" />
          </div>
          <div className="text-2xl font-bold font-mono text-emerald-500">
            {data?.marginProtectedCount ?? 0}
          </div>
          <p className="text-[11px] text-muted-foreground mt-1">
            {data?.marginClampedTotal ?? 0} order clamp event(s)
          </p>
        </div>

        <div className="p-4 rounded-lg border border-border/60 bg-card">
          <div className="flex items-center justify-between text-muted-foreground mb-2">
            <span className="text-xs uppercase font-mono tracking-wider">Avg Discount</span>
            <TrendingDown className="h-4 w-4 text-amber-500" />
          </div>
          <div className="text-2xl font-bold font-mono">
            ₹{(data?.averageDiscountValue ?? 0).toLocaleString('en-IN')}
          </div>
          <p className="text-[11px] text-muted-foreground mt-1">Per redeemed order</p>
        </div>
      </div>

      {/* Campaign Performance Breakdown */}
      <div className="border border-border/60 rounded-lg overflow-hidden bg-card">
        <div className="p-4 border-b border-border/60 flex items-center justify-between">
          <h3 className="text-xs font-mono font-bold uppercase tracking-wider">
            Campaign Performance & Revenue Attribution Ledger
          </h3>
          <span className="text-[10px] font-mono text-muted-foreground">
            {data?.campaigns.length ?? 0} campaigns
          </span>
        </div>

        {isLoading ? (
          <div className="p-12 text-center text-sm font-mono text-muted-foreground animate-pulse">
            Calculating financial aggregates...
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs font-mono">
              <thead className="bg-muted/40 border-b border-border/60 text-[10px] uppercase text-muted-foreground">
                <tr>
                  <th className="p-3">Campaign</th>
                  <th className="p-3">Type</th>
                  <th className="p-3 text-right">Redemptions</th>
                  <th className="p-3 text-right">Attributed Rev</th>
                  <th className="p-3 text-right">AOV</th>
                  <th className="p-3 text-right">Discount Waived</th>
                  <th className="p-3 text-right">Clamps</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {data?.campaigns.map((camp) => (
                  <tr key={camp.id} className="hover:bg-muted/20">
                    <td className="p-3 font-semibold text-foreground">
                      <div className="flex items-center gap-2">
                        <span>{camp.name}</span>
                        {camp.marginProtected && (
                          <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-500 border border-emerald-500/20">
                            Floor
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="p-3 text-muted-foreground uppercase text-[10px]">
                      {camp.type.replace('_', ' ')}
                    </td>
                    <td className="p-3 text-right tabular-nums">{camp.redemptions}</td>
                    <td className="p-3 text-right tabular-nums text-emerald-500 font-semibold">
                      ₹{camp.attributedRevenue.toLocaleString('en-IN')}
                    </td>
                    <td className="p-3 text-right tabular-nums">
                      ₹{camp.avgOrderValue.toLocaleString('en-IN')}
                    </td>
                    <td className="p-3 text-right tabular-nums">
                      ₹{camp.totalDiscount.toLocaleString('en-IN')}
                    </td>
                    <td className="p-3 text-right tabular-nums text-amber-500">
                      {camp.marginClampedCount}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
