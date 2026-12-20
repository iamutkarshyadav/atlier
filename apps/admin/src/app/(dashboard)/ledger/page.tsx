'use client'

import React, { useCallback, useEffect, useState, useMemo } from 'react'
import Link from 'next/link'
import {
  RefreshCw,
  Search,
  ArrowDownLeft,
  ArrowUpRight,
  History,
  AlertCircle,
  Download,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react'
import { Button } from '@repo/ui'
import {
  type InventoryLedgerEntry,
  type StoreLocation,
} from '@repo/supabase/utils'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { useLocation } from '@/context/LocationContext'

interface EnrichedLedgerMeta {
  skuByVariantId: Record<string, string>
  shelfCoordById: Record<string, string>
}

const PAGE_SIZE = 50

function resolveReferenceHref(docType?: string | null, docId?: string | null): string | null {
  const ref = String(docId || '').trim()
  const type = String(docType || '').toUpperCase()
  if (!ref) return null
  if (type.includes('ORDER') || type === 'POS' || /^ORD-|^POS-/.test(ref)) {
    return `/orders?search=${encodeURIComponent(ref)}`
  }
  if (type === 'PO' || /^PO-/.test(ref)) {
    return `/inbound?tab=po`
  }
  if (type === 'GRN' || type === 'INBOUND' || /^GRN-|^INB-|^ASN-/.test(ref)) {
    return `/inbound?tab=history`
  }
  if (type === 'TRF' || type.includes('TRANSFER') || /^TRF-/.test(ref)) {
    return `/transfers`
  }
  return null
}

export default function InventoryLedgerPage() {
  const { activeLocationId } = useLocation()
  const [ledgerEntries, setLedgerEntries] = useState<InventoryLedgerEntry[]>([])
  const [locations, setLocations] = useState<StoreLocation[]>([])
  const [meta, setMeta] = useState<EnrichedLedgerMeta>({ skuByVariantId: {}, shelfCoordById: {} })
  const [totalCount, setTotalCount] = useState(0)
  const [page, setPage] = useState(1)
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [movementTypeFilter, setMovementTypeFilter] = useState<string>('all')

  const loadLedger = useCallback(async () => {
    setIsLoading(true)
    setLoadError(null)
    try {
      const offset = (page - 1) * PAGE_SIZE
      const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset) })
      if (activeLocationId) params.set('locationId', activeLocationId)

      const res = await fetch(`/api/admin/ledger?${params.toString()}`, { cache: 'no-store' })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        throw new Error(json?.error || 'Failed to load inventory audit ledger')
      }

      setMeta({
        skuByVariantId: json.skuByVariantId || {},
        shelfCoordById: json.shelfCoordById || {},
      })
      setLedgerEntries(json.entries || [])
      setLocations(json.locations || [])
      setTotalCount(Number(json.totalCount) || (json.entries || []).length)
    } catch (err: any) {
      setLoadError(err?.message || 'Failed to load inventory audit ledger')
    } finally {
      setIsLoading(false)
    }
  }, [activeLocationId, page])

  useEffect(() => {
    setPage(1)
  }, [activeLocationId])

  const handleExportCsv = () => {
    const escape = (v: unknown) => {
      const s = String(v ?? '')
      return s.includes(',') || s.includes('"') || s.includes('\n') ? `"${s.replace(/"/g, '""')}"` : s
    }
    const headers = ['Timestamp', 'Movement Type', 'SKU', 'From Bin', 'To Bin', 'Location', 'Delta', 'Balance After', 'Doc Type', 'Doc Ref', 'Notes']
    const rows = filteredEntries.map((entry) => {
      const loc = locations.find((l) => l.id === entry.location_id)
      return [
        entry.transaction_timestamp || '',
        entry.movement_type,
        meta.skuByVariantId[entry.variant_id] || entry.variant_id,
        entry.from_shelf_id ? meta.shelfCoordById[entry.from_shelf_id] || '' : '',
        entry.to_shelf_id ? meta.shelfCoordById[entry.to_shelf_id] || '' : '',
        loc?.code || '',
        entry.quantity,
        entry.balance_after ?? '',
        entry.reference_doc_type || '',
        entry.reference_doc_id || '',
        entry.notes || '',
      ].map(escape).join(',')
    })
    const blob = new Blob([[headers.join(','), ...rows].join('\n')], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `inventory-ledger-page-${page}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  useEffect(() => {
    loadLedger()
  }, [loadLedger])

  const filteredEntries = useMemo(() => {
    return ledgerEntries.filter((entry) => {
      if (movementTypeFilter !== 'all' && entry.movement_type !== movementTypeFilter) {
        return false
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim()
        const sku = (meta.skuByVariantId[entry.variant_id] || '').toLowerCase()
        const fromCoord = (entry.from_shelf_id ? meta.shelfCoordById[entry.from_shelf_id] || '' : '').toLowerCase()
        const toCoord = (entry.to_shelf_id ? meta.shelfCoordById[entry.to_shelf_id] || '' : '').toLowerCase()
        const matchesRef = (entry.reference_doc_id || '').toLowerCase().includes(q)
        const matchesType = entry.movement_type.toLowerCase().includes(q)
        const matchesNotes = (entry.notes || '').toLowerCase().includes(q)
        return (
          matchesRef ||
          matchesType ||
          matchesNotes ||
          sku.includes(q) ||
          fromCoord.includes(q) ||
          toCoord.includes(q)
        )
      }
      return true
    })
  }, [ledgerEntries, movementTypeFilter, searchQuery, meta])

  return (
    <div className="space-y-4 font-mono">
      {/* Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 border-b border-chrome-800 pb-3">
        <div>
          <h1 className="text-base font-semibold text-zinc-100 flex items-center gap-2">
            <History className="w-4 h-4 text-cyan-400" />
            <span>Immutable Inventory Audit Ledger</span>
          </h1>
          <p className="text-2xs text-zinc-400">
            Append-only double-entry transaction journal capturing every shelf movement, GRN, sale, and return
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="terminal"
            size="sm"
            onClick={handleExportCsv}
            disabled={filteredEntries.length === 0}
            className="h-7 px-2.5 text-2xs flex items-center gap-1.5"
          >
            <Download className="w-3 h-3" /> Export CSV
          </Button>
          <Button
            variant="terminal"
            size="sm"
            onClick={loadLedger}
            isLoading={isLoading}
            className="h-7 px-2.5 text-2xs flex items-center gap-1.5"
          >
            <RefreshCw className="w-3 h-3" /> Refresh
          </Button>
        </div>
      </div>

      {loadError && (
        <div className="p-3 bg-rose-950/50 border border-rose-800/70 text-rose-300 text-xs flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{loadError}</span>
          </div>
          <Button variant="terminal" size="sm" onClick={loadLedger} className="h-6 px-2 text-3xs">
            Retry
          </Button>
        </div>
      )}

      {/* Filter Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2 p-2 bg-chrome-900 border border-chrome-800 text-xs">
        <div className="flex-1 max-w-sm relative">
          <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-2.5" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search SKU, Shelf Bin, Reference #, Notes..."
            className="w-full bg-chrome-950 border border-chrome-800 pl-8 pr-3 py-1.5 text-xs text-zinc-100 placeholder-zinc-500 focus:outline-none focus:border-zinc-400"
          />
        </div>

        <div className="flex items-center gap-2">
          <select
            value={movementTypeFilter}
            onChange={(e) => setMovementTypeFilter(e.target.value)}
            className="bg-chrome-950 border border-chrome-800 px-3 py-1.5 text-2xs text-zinc-300 focus:outline-none"
          >
            <option value="all">All Movement Types</option>
            <option value="inbound_grn">Inbound Goods Receipt (GRN)</option>
            <option value="grn_rejected_quarantine">GRN Rejected to Quarantine</option>
            <option value="shelf_putaway">Shelf Putaway</option>
            <option value="shelf_transfer">Inter-Shelf Transfer</option>
            <option value="pos_sale">Boutique POS Sale</option>
            <option value="pos_return_restock">In-Store Return Restock (BORIS)</option>
            <option value="online_reservation">Online Order Reservation</option>
            <option value="allocation_reserved">Allocation Reserved</option>
            <option value="online_pick">Online Shelf Pick</option>
            <option value="outbound_pick">Outbound Pick</option>
            <option value="online_dispatch">Online Dispatch</option>
            <option value="order_cancellation_restock">Order Cancellation Restock</option>
            <option value="tryon_return_restock">Try-On Return Restock</option>
            <option value="try_on_restock">Try-On Restock</option>
            <option value="transfer_out">Stock Transfer (Out)</option>
            <option value="transfer_in">Stock Transfer (In)</option>
            <option value="transfer_discrepancy">Transfer Discrepancy</option>
            <option value="transit_loss">Transfer Transit Loss</option>
            <option value="cycle_count_adjustment">Cycle Count Adjustment</option>
            <option value="damaged_quarantine">Damaged / Quarantine</option>
            <option value="quarantine_isolate">Quarantine Isolation</option>
            <option value="quarantine_release">Quarantine Release to Sellable</option>
            <option value="shrinkage_writeoff">Shrinkage / Write-Off</option>
          </select>
        </div>
      </div>

      {/* Ledger Table */}
      <div className="bg-chrome-900 border border-chrome-800 overflow-x-auto">
        <table className="w-full text-left text-xs border-collapse">
          <thead>
            <tr className="border-b border-chrome-800 bg-chrome-950 text-3xs uppercase tracking-wider text-zinc-400">
              <th className="py-2.5 px-3 font-semibold">Timestamp</th>
              <th className="py-2.5 px-3 font-semibold">Movement Type</th>
              <th className="py-2.5 px-3 font-semibold">SKU &amp; Bin Coordinates</th>
              <th className="py-2.5 px-3 font-semibold">Location</th>
              <th className="py-2.5 px-3 font-semibold text-center">Delta (&Delta; Qty)</th>
              <th className="py-2.5 px-3 font-semibold text-center">Balance After</th>
              <th className="py-2.5 px-3 font-semibold">Document Reference</th>
              <th className="py-2.5 px-3 font-semibold">Audit Notes</th>
            </tr>
          </thead>
          <tbody className="divide-y border-chrome-800">
            {filteredEntries.map((entry) => {
              const loc = locations.find((l) => l.id === entry.location_id)
              const isPositive = entry.quantity > 0
              const skuLabel = meta.skuByVariantId[entry.variant_id] || entry.variant_id.slice(0, 8)
              const fromCoord = entry.from_shelf_id ? meta.shelfCoordById[entry.from_shelf_id] : null
              const toCoord = entry.to_shelf_id ? meta.shelfCoordById[entry.to_shelf_id] : null
              const shelfPath =
                fromCoord && toCoord
                  ? `${fromCoord} → ${toCoord}`
                  : toCoord || fromCoord || '—'

              return (
                <tr key={entry.id} className="hover:bg-chrome-850 transition-colors">
                  {/* Timestamp */}
                  <td className="py-2 px-3 font-mono text-2xs text-zinc-400 tabular-nums">
                    {entry.transaction_timestamp
                      ? new Date(entry.transaction_timestamp).toLocaleString([], {
                          year: 'numeric',
                          month: '2-digit',
                          day: '2-digit',
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                        })
                      : '—'}
                  </td>

                  {/* Movement Type */}
                  <td className="py-2 px-3">
                    <StatusBadge variant={entry.movement_type} dot>
                      {entry.movement_type.replace(/_/g, ' ')}
                    </StatusBadge>
                  </td>

                  {/* SKU & Shelf Coordinate */}
                  <td className="py-2 px-3 font-mono text-2xs">
                    <div className="font-semibold text-zinc-100">{skuLabel}</div>
                    <div className="text-3xs text-zinc-500">{shelfPath}</div>
                  </td>

                  {/* Location */}
                  <td className="py-2 px-3 font-mono text-2xs text-zinc-300">
                    <span className="font-semibold text-zinc-100">{loc?.code || '—'}</span>
                  </td>

                  {/* Quantity */}
                  <td className="py-2 px-3 text-center">
                    <span
                      className={`inline-flex items-center gap-0.5 font-bold tabular-nums text-xs px-2 py-0.5 border ${
                        isPositive
                          ? 'bg-emerald-950/40 text-emerald-400 border-emerald-800/60'
                          : 'bg-rose-950/40 text-rose-400 border-rose-800/60'
                      }`}
                    >
                      {isPositive ? <ArrowDownLeft className="w-3 h-3" /> : <ArrowUpRight className="w-3 h-3" />}
                      <span>{isPositive ? `+${entry.quantity}` : entry.quantity}</span>
                    </span>
                  </td>

                  {/* Balance After */}
                  <td className="py-2 px-3 text-center font-bold text-zinc-200 tabular-nums">
                    {entry.balance_after !== null && entry.balance_after !== undefined
                      ? entry.balance_after
                      : '—'}
                  </td>

                  {/* Document Reference */}
                  <td className="py-2 px-3 font-mono text-2xs text-zinc-300">
                    {(() => {
                      const href = resolveReferenceHref(entry.reference_doc_type, entry.reference_doc_id)
                      const label = entry.reference_doc_id || entry.reference_doc_type || '—'
                      if (href) {
                        return (
                          <Link
                            href={href}
                            className="bg-chrome-800 hover:bg-chrome-750 text-cyan-300 px-1.5 py-0.5 border border-cyan-800/60 hover:underline inline-block"
                          >
                            {label}
                          </Link>
                        )
                      }
                      return (
                        <span className="bg-chrome-800 px-1.5 py-0.5 border border-chrome-750">
                          {label}
                        </span>
                      )
                    })()}
                  </td>

                  {/* Audit Notes */}
                  <td className="py-2 px-3 text-2xs text-zinc-400 max-w-xs truncate">
                    {entry.notes || '—'}
                  </td>
                </tr>
              )
            })}

            {filteredEntries.length === 0 && !isLoading && (
              <tr>
                <td colSpan={8} className="py-12 text-center text-xs text-zinc-500">
                  No audit ledger transactions recorded matching filter.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Server-Side Pagination Controls */}
      <div className="flex items-center justify-between text-2xs text-zinc-400">
        <span>
          Showing {ledgerEntries.length === 0 ? 0 : (page - 1) * PAGE_SIZE + 1}–{(page - 1) * PAGE_SIZE + ledgerEntries.length} of {totalCount} ledger entries
        </span>
        <div className="flex items-center gap-2">
          <Button
            variant="terminal"
            size="sm"
            disabled={page <= 1 || isLoading}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="h-7 px-2.5 text-3xs flex items-center gap-1"
          >
            <ChevronLeft className="w-3 h-3" /> Prev
          </Button>
          <span className="text-zinc-300 font-semibold px-1 tabular-nums">
            Page {page} / {Math.max(1, Math.ceil(totalCount / PAGE_SIZE))}
          </span>
          <Button
            variant="terminal"
            size="sm"
            disabled={page >= Math.max(1, Math.ceil(totalCount / PAGE_SIZE)) || isLoading}
            onClick={() => setPage((p) => p + 1)}
            className="h-7 px-2.5 text-3xs flex items-center gap-1"
          >
            Next <ChevronRight className="w-3 h-3" />
          </Button>
        </div>
      </div>
    </div>
  )
}
