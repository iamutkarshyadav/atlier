'use client'

import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import {
  AlertCircle,
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  CheckCircle2,
  Package,
  Plus,
  RefreshCw,
  ShieldAlert,
  Store,
  Trash2,
  Truck,
  Warehouse,
  XCircle,
} from 'lucide-react'
import { Button } from '@repo/ui'
import { createBrowserClient } from '@repo/supabase/browser'
import type { Shelf, StoreLocation } from '@repo/supabase/utils'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { SlideOverDrawer } from '@/components/ui/SlideOverDrawer'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { useLocation } from '@/context/LocationContext'

interface VariantOption {
  id: string
  product_id?: string | null
  sku: string
  size: string | null
  title: string
}

interface TransferDraftRow {
  rowKey: string
  variantId: string
  sourceShelfId: string
  quantityRequested: number
}

interface EnrichedShelf extends Shelf {
  zone_type?: string
  occupied_units?: number
}

interface DispatchLineForm {
  transferItemId: string
  sku: string
  size: string
  productTitle: string
  variantId: string
  quantityRequested: number
  sourceShelfId: string
}

interface ReceiveLineForm {
  transferItemId: string
  sku: string
  size: string
  productTitle: string
  variantId: string
  quantityShipped: number
  quantityReceived: number
  quantityDamaged: number
  destinationShelfId: string
  discrepancyNotes: string
}

type QueueTab = 'all' | 'outgoing' | 'incoming' | 'completed'

export default function StockTransfersPage() {
  return (
    <Suspense
      fallback={
        <div className="p-8 text-xs font-mono text-zinc-500">
          Loading inter-location transfers...
        </div>
      }
    >
      <StockTransfersContent />
    </Suspense>
  )
}

function StockTransfersContent() {
  const searchParams = useSearchParams()
  const urlSearch = searchParams?.get('search')?.trim() || ''
  const urlProduct = searchParams?.get('product')?.trim() || ''

  const { activeLocationId, activeLocationCode } = useLocation()

  const [transfers, setTransfers] = useState<any[]>([])
  const [locations, setLocations] = useState<StoreLocation[]>([])
  const [variants, setVariants] = useState<VariantOption[]>([])
  const [sellableShelvesByLoc, setSellableShelvesByLoc] = useState<Record<string, EnrichedShelf[]>>({})
  const [quarantineShelfByLoc, setQuarantineShelfByLoc] = useState<Record<string, EnrichedShelf | null>>({})
  const [shelfStockMap, setShelfStockMap] = useState<Record<string, Record<string, number>>>({})
  const [isLoading, setIsLoading] = useState(true)
  const [activeTab, setActiveTab] = useState<QueueTab>('all')
  const [searchFilter, setSearchFilter] = useState(urlSearch)
  const [productFilter, setProductFilter] = useState(urlProduct)
  const [toast, setToast] = useState<{ kind: 'success' | 'error'; message: string } | null>(null)
  const [pendingCancelTransfer, setPendingCancelTransfer] = useState<any | null>(null)
  const prefilledProductRef = React.useRef<string | null>(null)

  useEffect(() => {
    setSearchFilter(urlSearch)
  }, [urlSearch])

  useEffect(() => {
    setProductFilter(urlProduct)
  }, [urlProduct])

  // Drawer 1: Multi-SKU Create Transfer
  const [createDrawerOpen, setCreateDrawerOpen] = useState(false)
  const [sourceLocationId, setSourceLocationId] = useState('')
  const [destLocationId, setDestLocationId] = useState('')
  const [ewayBill, setEwayBill] = useState('')
  const [dispatchImmediately, setDispatchImmediately] = useState(false)
  const [draftRows, setDraftRows] = useState<TransferDraftRow[]>([])
  const [isCreating, setIsCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  // Drawer 2: Origin Dispatch Verification
  const [dispatchTarget, setDispatchTarget] = useState<any | null>(null)
  const [dispatchLines, setDispatchLines] = useState<DispatchLineForm[]>([])
  const [dispatchEway, setDispatchEway] = useState('')
  const [dispatchNotes, setDispatchNotes] = useState('')
  const [isDispatching, setIsDispatching] = useState(false)
  const [dispatchError, setDispatchError] = useState<string | null>(null)

  // Drawer 3: Destination Receive Verification
  const [receiveTarget, setReceiveTarget] = useState<any | null>(null)
  const [receiveLines, setReceiveLines] = useState<ReceiveLineForm[]>([])
  const [receiveNotes, setReceiveNotes] = useState('')
  const [isReceiving, setIsReceiving] = useState(false)
  const [receiveError, setReceiveError] = useState<string | null>(null)

  const [cancellingId, setCancellingId] = useState<string | null>(null)

  const showToast = (kind: 'success' | 'error', message: string) => {
    setToast({ kind, message })
    setTimeout(() => setToast(null), 5000)
  }

  const loadData = useCallback(async () => {
    setIsLoading(true)
    try {
      const supabase = createBrowserClient()
      const [tRes, locRes, varRes] = await Promise.all([
        fetch('/api/admin/transfers', { cache: 'no-store' }).then((r) => r.json()).catch(() => ({})),
        fetch('/api/admin/locations', { cache: 'no-store' }).then((r) => r.json()).catch(() => ({})),
        supabase
          .from('product_variants')
          .select('id, product_id, sku, size, product:products(title)')
          .order('sku', { ascending: true })
          .limit(250),
      ])

      const tList: any[] = Array.isArray(tRes?.transfers) ? tRes.transfers : []
      const locs: StoreLocation[] = Array.isArray(locRes?.locations) ? locRes.locations : []
      const vList: VariantOption[] = (varRes?.data || []).map((v: any) => ({
        id: v.id,
        product_id: v.product_id,
        sku: v.sku,
        size: v.size,
        title: `${v.product?.title || 'Garment'} (${v.size || 'OS'} / ${v.sku})`,
      }))

      setTransfers(tList)
      setLocations(locs)
      setVariants(vList)
      setShelfStockMap(tRes?.shelfStockMap || {})
      setSellableShelvesByLoc(tRes?.sellableShelvesByLoc || {})
      setQuarantineShelfByLoc(tRes?.quarantineShelfByLoc || {})

      if (locs.length >= 2) {
        const defaultSrc = activeLocationId && locs.some((l) => l.id === activeLocationId)
          ? activeLocationId
          : locs[0]?.id || ''
        const defaultDst = locs.find((l) => l.id !== defaultSrc)?.id || locs[1]?.id || ''
        setSourceLocationId((prev) => prev || defaultSrc)
        setDestLocationId((prev) => (prev && prev !== defaultSrc ? prev : defaultDst))
      }

      const matchedVariant = urlProduct
        ? vList.find((v) => v.product_id === urlProduct || v.id === urlProduct)
        : undefined

      setDraftRows((prev) =>
        matchedVariant
          ? [
              {
                rowKey: 'row-1',
                variantId: matchedVariant.id,
                sourceShelfId: '',
                quantityRequested: 1,
              },
            ]
          : prev.length === 0 && vList.length > 0
            ? [
                {
                  rowKey: 'row-1',
                  variantId: vList[0].id,
                  sourceShelfId: '',
                  quantityRequested: 1,
                },
              ]
            : prev
      )

      if (urlProduct && matchedVariant && prefilledProductRef.current !== urlProduct) {
        prefilledProductRef.current = urlProduct
        setCreateDrawerOpen(true)
      }
    } finally {
      setIsLoading(false)
    }
  }, [activeLocationId, urlProduct])

  useEffect(() => {
    loadData()
  }, [loadData])

  const getShelfAvailable = useCallback(
    (shelfId: string, variantId: string): number => {
      if (!shelfId || !variantId) return 0
      return shelfStockMap[shelfId]?.[variantId] ?? 0
    },
    [shelfStockMap]
  )

  const getLocationTotalShelfStock = useCallback(
    (locId: string, variantId: string): number => {
      const shelves = sellableShelvesByLoc[locId] || []
      return shelves.reduce((sum, sh) => sum + (shelfStockMap[sh.id]?.[variantId] ?? 0), 0)
    },
    [sellableShelvesByLoc, shelfStockMap]
  )

  // Keep draft rows assigned to valid highest-stock shelf at origin when location or variant changes
  const pickBestSourceShelf = useCallback(
    (locId: string, variantId: string): string => {
      const shelves = sellableShelvesByLoc[locId] || []
      let bestId = ''
      let bestQty = -1
      for (const sh of shelves) {
        const q = shelfStockMap[sh.id]?.[variantId] ?? 0
        if (q > bestQty) {
          bestQty = q
          bestId = sh.id
        }
      }
      return bestId
    },
    [sellableShelvesByLoc, shelfStockMap]
  )

  // Filtered tabs + deep-link query filters
  const filteredTransfers = useMemo(() => {
    const q = searchFilter.trim().toLowerCase()
    const prodQ = productFilter.trim().toLowerCase()
    return transfers.filter((trf) => {
      if (q) {
        const matchesNum = (trf.transfer_number || '').toLowerCase().includes(q)
        const matchesStatus = (trf.status || '').toLowerCase().includes(q)
        const matchesItems = (trf.stock_transfer_items || []).some(
          (it: any) =>
            (it.variant?.sku || '').toLowerCase().includes(q) ||
            (it.variant?.product?.title || '').toLowerCase().includes(q)
        )
        if (!matchesNum && !matchesStatus && !matchesItems) return false
      }
      if (prodQ) {
        const matchesProduct = (trf.stock_transfer_items || []).some(
          (it: any) =>
            String(it.variant_id || '').toLowerCase() === prodQ ||
            String(it.variant?.product_id || '').toLowerCase() === prodQ
        )
        if (!matchesProduct) return false
      }
      if (activeTab === 'outgoing') {
        const matchesLoc = !activeLocationId || trf.source_location_id === activeLocationId
        return matchesLoc && (trf.status === 'draft' || trf.status === 'requested' || trf.status === 'in_transit')
      }
      if (activeTab === 'incoming') {
        const matchesLoc = !activeLocationId || trf.destination_location_id === activeLocationId
        return matchesLoc && trf.status === 'in_transit'
      }
      if (activeTab === 'completed') {
        return trf.status === 'received' || trf.status === 'cancelled'
      }
      return true
    })
  }, [transfers, activeTab, activeLocationId, searchFilter, productFilter])

  const incomingReadyCount = useMemo(() => {
    return transfers.filter(
      (t) =>
        t.status === 'in_transit' &&
        (!activeLocationId || t.destination_location_id === activeLocationId)
    ).length
  }, [transfers, activeLocationId])

  const outgoingDraftCount = useMemo(() => {
    return transfers.filter(
      (t) =>
        (t.status === 'draft' || t.status === 'requested') &&
        (!activeLocationId || t.source_location_id === activeLocationId)
    ).length
  }, [transfers, activeLocationId])

  // Create Multi-Item Transfer
  const handleAddDraftRow = () => {
    if (variants.length === 0) return
    const nextVariant = variants[0].id
    setDraftRows((prev) => [
      ...prev,
      {
        rowKey: `row-${Date.now()}-${prev.length}`,
        variantId: nextVariant,
        sourceShelfId: pickBestSourceShelf(sourceLocationId, nextVariant),
        quantityRequested: 1,
      },
    ])
  }

  const handleRemoveDraftRow = (rowKey: string) => {
    setDraftRows((prev) => (prev.length > 1 ? prev.filter((r) => r.rowKey !== rowKey) : prev))
  }

  const handleCreateTransfer = async (e: React.FormEvent) => {
    e.preventDefault()
    setCreateError(null)

    if (!sourceLocationId || !destLocationId) {
      setCreateError('Please select both origin and destination locations.')
      return
    }
    if (sourceLocationId === destLocationId) {
      setCreateError('Origin and destination locations cannot be identical.')
      return
    }
    if (draftRows.length === 0) {
      setCreateError('Add at least one SKU to the transfer manifest.')
      return
    }

    const seenVariants = new Set<string>()
    for (const row of draftRows) {
      if (!row.variantId || row.quantityRequested <= 0) {
        setCreateError('Each manifest line must have a valid SKU and quantity >= 1.')
        return
      }
      if (seenVariants.has(row.variantId)) {
        setCreateError('Duplicate SKU rows found. Combine quantities into a single line.')
        return
      }
      seenVariants.add(row.variantId)

      if (dispatchImmediately) {
        const shelfAvail = row.sourceShelfId
          ? getShelfAvailable(row.sourceShelfId, row.variantId)
          : getLocationTotalShelfStock(sourceLocationId, row.variantId)
        if (shelfAvail < row.quantityRequested) {
          setCreateError(
            `Insufficient shelf stock at origin for immediate dispatch (available: ${shelfAvail}, requested: ${row.quantityRequested}).`
          )
          return
        }
      }
    }

    setIsCreating(true)
    try {
      const today = new Date().toISOString().slice(0, 10).replace(/-/g, '')
      const randSeq = Math.floor(1000 + Math.random() * 9000)

      const res = await fetch('/api/admin/transfers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transfer_number: `TRF-${today}-${randSeq}`,
          source_location_id: sourceLocationId,
          destination_location_id: destLocationId,
          eway_bill_number: ewayBill.trim() || null,
          dispatchImmediately,
          items: draftRows.map((row) => ({
            variant_id: row.variantId,
            source_shelf_id: row.sourceShelfId || pickBestSourceShelf(sourceLocationId, row.variantId) || null,
            quantity_requested: row.quantityRequested,
          })),
        }),
      })

      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.success) {
        if (data.draftSaved) {
          loadData()
        }
        throw new Error(data?.error || 'Failed to create stock transfer')
      }

      setCreateDrawerOpen(false)
      setEwayBill('')
      setDispatchImmediately(false)
      setDraftRows([
        {
          rowKey: 'row-reset',
          variantId: variants[0]?.id || '',
          sourceShelfId: '',
          quantityRequested: 1,
        },
      ])
      showToast(
        'success',
        dispatchImmediately
          ? 'Stock transfer created and dispatched cleanly.'
          : 'Draft transfer manifest created.'
      )
      await loadData()
    } catch (err: any) {
      setCreateError(err?.message || 'Transfer creation failed')
    } finally {
      setIsCreating(false)
    }
  }

  // Open Origin Dispatch Drawer
  const openDispatchDrawer = (trf: any) => {
    setDispatchTarget(trf)
    setDispatchError(null)
    setDispatchEway(trf.eway_bill_number || '')
    setDispatchNotes('')
    const lines: DispatchLineForm[] = (trf.stock_transfer_items || []).map((it: any) => ({
      transferItemId: it.id,
      variantId: it.variant_id,
      sku: it.variant?.sku || 'SKU',
      size: it.variant?.size || 'OS',
      productTitle: it.variant?.product?.title || 'Atelier Garment',
      quantityRequested: it.quantity_requested,
      sourceShelfId:
        it.source_shelf_id || pickBestSourceShelf(trf.source_location_id, it.variant_id) || '',
    }))
    setDispatchLines(lines)
  }

  const handleConfirmDispatch = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!dispatchTarget) return
    setIsDispatching(true)
    setDispatchError(null)

    try {
      const res = await fetch(`/api/admin/transfers/${dispatchTarget.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'dispatch',
          ewayBillNumber: dispatchEway,
          notes: dispatchNotes || 'Dispatched from origin terminal',
          items: dispatchLines.map((l) => ({
            transfer_item_id: l.transferItemId,
            source_shelf_id: l.sourceShelfId || null,
            quantity_shipped: l.quantityRequested,
          })),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.success) {
        throw new Error(data?.error || 'Dispatch failed')
      }

      setDispatchTarget(null)
      showToast('success', `${dispatchTarget.transfer_number} dispatched and stock deducted from origin shelves.`)
      await loadData()
    } catch (err: any) {
      setDispatchError(err?.message || 'Failed to dispatch transfer')
    } finally {
      setIsDispatching(false)
    }
  }

  // Open Destination Receive Verification Drawer
  const openReceiveDrawer = (trf: any) => {
    setReceiveTarget(trf)
    setReceiveError(null)
    setReceiveNotes('')
    const destShelves = sellableShelvesByLoc[trf.destination_location_id] || []
    const defaultShelfId = destShelves[0]?.id || ''

    const lines: ReceiveLineForm[] = (trf.stock_transfer_items || []).map((it: any) => {
      const shipped = Number(it.quantity_shipped || it.quantity_requested || 0)
      return {
        transferItemId: it.id,
        variantId: it.variant_id,
        sku: it.variant?.sku || 'SKU',
        size: it.variant?.size || 'OS',
        productTitle: it.variant?.product?.title || 'Atelier Garment',
        quantityShipped: shipped,
        quantityReceived: shipped,
        quantityDamaged: 0,
        destinationShelfId: defaultShelfId,
        discrepancyNotes: '',
      }
    })
    setReceiveLines(lines)
  }

  const handleConfirmReceive = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!receiveTarget) return
    setReceiveError(null)

    for (const line of receiveLines) {
      if (line.quantityReceived < 0 || line.quantityDamaged < 0) {
        setReceiveError('Received and damaged quantities cannot be negative.')
        return
      }
      if (line.quantityReceived + line.quantityDamaged > line.quantityShipped) {
        setReceiveError(
          `${line.sku}: Good (${line.quantityReceived}) + Damaged (${line.quantityDamaged}) cannot exceed shipped (${line.quantityShipped}).`
        )
        return
      }
      if (line.quantityReceived > 0 && !line.destinationShelfId) {
        setReceiveError(`Please select a destination putaway shelf for ${line.sku}.`)
        return
      }
      if (line.quantityDamaged > 0 && !quarantineShelfByLoc[receiveTarget.destination_location_id]) {
        setReceiveError(
          'Destination hub has no active Quarantine zone shelf configured. Create a quarantine shelf before inwarding damaged stock.'
        )
        return
      }
    }

    setIsReceiving(true)
    try {
      const res = await fetch(`/api/admin/transfers/${receiveTarget.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'receive',
          notes: receiveNotes || 'Verified and put away at destination hub',
          items: receiveLines.map((l) => ({
            transfer_item_id: l.transferItemId,
            destination_shelf_id: l.destinationShelfId || null,
            quantity_received: l.quantityReceived,
            quantity_damaged: l.quantityDamaged,
            discrepancy_notes: l.discrepancyNotes || null,
          })),
        }),
      })

      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.success) {
        throw new Error(data?.error || 'Destination receive verification failed')
      }

      const lossCount = Number(data?.result?.total_transit_loss || 0)
      const damagedCount = Number(data?.result?.total_damaged || 0)
      setReceiveTarget(null)

      if (lossCount > 0 || damagedCount > 0) {
        showToast(
          'success',
          `${receiveTarget.transfer_number} received (${damagedCount} quarantined, ${lossCount} logged as transit loss).`
        )
      } else {
        showToast('success', `${receiveTarget.transfer_number} received in full and restocked at destination.`)
      }
      await loadData()
    } catch (err: any) {
      setReceiveError(err?.message || 'Failed to receive transfer')
    } finally {
      setIsReceiving(false)
    }
  }

  const executeCancelDraft = async (trf: any) => {
    setCancellingId(trf.id)
    try {
      const res = await fetch(`/api/admin/transfers/${trf.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'cancel',
          notes: 'Cancelled via Transfers Console',
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.success) {
        showToast('error', data?.error || 'Failed to cancel transfer')
      } else {
        showToast('success', `${trf.transfer_number} cancelled.`)
        await loadData()
      }
    } finally {
      setCancellingId(null)
    }
  }

  return (
    <div className="space-y-4 font-mono pb-16">
      {/* Top Header Bar */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 border-b border-chrome-800 pb-3">
        <div>
          <h1 className="text-base font-semibold text-zinc-100 flex items-center gap-2">
            <ArrowLeftRight className="w-4 h-4 text-amber-400" />
            <span>Inter-Store &amp; Warehouse Stock Transfers</span>
          </h1>
          <p className="text-2xs text-zinc-400">
            Active Hub: <span className="text-cyan-300 font-bold">{activeLocationCode}</span> · Multi-SKU dispatch, destination putaway verification &amp; transit loss audit
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="terminal"
            size="sm"
            onClick={loadData}
            isLoading={isLoading}
            className="h-7 px-2.5 text-2xs flex items-center gap-1.5"
          >
            <RefreshCw className="w-3 h-3" /> Refresh
          </Button>
          <Button
            variant="default"
            size="sm"
            onClick={() => {
              setCreateError(null)
              setCreateDrawerOpen(true)
            }}
            className="h-7 px-3 text-2xs bg-zinc-100 hover:bg-white text-zinc-950 font-semibold flex items-center gap-1.5 rounded-none"
          >
            <Plus className="w-3.5 h-3.5" /> New Stock Transfer
          </Button>
        </div>
      </div>

      {toast && (
        <div
          className={`p-2.5 border text-xs flex justify-between items-center ${
            toast.kind === 'error'
              ? 'bg-rose-950/50 border-rose-700/70 text-rose-200'
              : 'bg-emerald-950/50 border-emerald-700/70 text-emerald-200'
          }`}
        >
          <span>{toast.message}</span>
          <button onClick={() => setToast(null)} className="text-zinc-400 hover:text-white ml-4">
            ×
          </button>
        </div>
      )}

      {/* Location-Aware Operational Tabs */}
      <div className="flex flex-wrap border-b border-chrome-800 bg-chrome-950">
        <button
          onClick={() => setActiveTab('all')}
          className={`flex items-center gap-2 px-4 py-2 text-2xs font-bold uppercase tracking-wider border-b-2 transition-colors ${
            activeTab === 'all'
              ? 'border-zinc-200 text-zinc-100 bg-chrome-900'
              : 'border-transparent text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <Package className="w-3.5 h-3.5" />
          <span>All Transfers ({transfers.length})</span>
        </button>

        <button
          onClick={() => setActiveTab('outgoing')}
          className={`flex items-center gap-2 px-4 py-2 text-2xs font-bold uppercase tracking-wider border-b-2 transition-colors ${
            activeTab === 'outgoing'
              ? 'border-amber-400 text-amber-300 bg-chrome-900'
              : 'border-transparent text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <ArrowUpRight className="w-3.5 h-3.5" />
          <span>Outgoing Queue ({outgoingDraftCount})</span>
        </button>

        <button
          onClick={() => setActiveTab('incoming')}
          className={`flex items-center gap-2 px-4 py-2 text-2xs font-bold uppercase tracking-wider border-b-2 transition-colors ${
            activeTab === 'incoming'
              ? 'border-emerald-400 text-emerald-300 bg-chrome-900'
              : 'border-transparent text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <ArrowDownLeft className="w-3.5 h-3.5" />
          <span>Incoming at Destination ({incomingReadyCount})</span>
        </button>

        <button
          onClick={() => setActiveTab('completed')}
          className={`flex items-center gap-2 px-4 py-2 text-2xs font-bold uppercase tracking-wider border-b-2 transition-colors ${
            activeTab === 'completed'
              ? 'border-cyan-400 text-cyan-300 bg-chrome-900'
              : 'border-transparent text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <CheckCircle2 className="w-3.5 h-3.5" />
          <span>Closed &amp; Discrepancies</span>
        </button>
      </div>

      {/* Transfers Data Grid */}
      <div className="bg-chrome-900 border border-chrome-800 overflow-x-auto">
        <table className="w-full text-left text-xs border-collapse">
          <thead>
            <tr className="border-b border-chrome-800 bg-chrome-950 text-3xs uppercase tracking-wider text-zinc-400">
              <th className="py-2.5 px-3 font-semibold">Transfer #</th>
              <th className="py-2.5 px-3 font-semibold">Origin Node</th>
              <th className="py-2.5 px-3 font-semibold">Destination Node</th>
              <th className="py-2.5 px-3 font-semibold">Manifest Items</th>
              <th className="py-2.5 px-3 font-semibold">Status</th>
              <th className="py-2.5 px-3 font-semibold">e-Way Bill</th>
              <th className="py-2.5 px-3 font-semibold">Timeline</th>
              <th className="py-2.5 px-3 font-semibold text-right">Workflow Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-chrome-800">
            {filteredTransfers.map((trf) => {
              const srcLoc = locations.find((l) => l.id === trf.source_location_id)
              const destLoc = locations.find((l) => l.id === trf.destination_location_id)
              const items = trf.stock_transfer_items || []
              const hasDiscrepancy = items.some(
                (it: any) =>
                  trf.status === 'received' &&
                  ((it.quantity_damaged || 0) > 0 ||
                    (it.quantity_received || 0) + (it.quantity_damaged || 0) < (it.quantity_shipped || 0))
              )

              return (
                <tr key={trf.id} className="hover:bg-chrome-850 transition-colors">
                  <td className="py-2.5 px-3 font-bold text-zinc-100 tabular-nums">
                    <div className="flex items-center gap-1.5">
                      <Truck className="w-3.5 h-3.5 text-zinc-500" />
                      <span>{trf.transfer_number}</span>
                    </div>
                  </td>

                  <td className="py-2.5 px-3">
                    <div className="flex items-center gap-1.5 text-xs text-zinc-200">
                      <Warehouse className="w-3 h-3 text-zinc-400" />
                      <span className="font-semibold">{srcLoc?.code || 'ORIGIN'}</span>
                    </div>
                    <span className="text-3xs text-zinc-500 truncate block max-w-[150px]">
                      {srcLoc?.name || trf.source_location_id}
                    </span>
                  </td>

                  <td className="py-2.5 px-3">
                    <div className="flex items-center gap-1.5 text-xs text-zinc-200">
                      <Store className="w-3 h-3 text-emerald-400" />
                      <span className="font-semibold">{destLoc?.code || 'DEST'}</span>
                    </div>
                    <span className="text-3xs text-zinc-500 truncate block max-w-[150px]">
                      {destLoc?.name || trf.destination_location_id}
                    </span>
                  </td>

                  <td className="py-2.5 px-3">
                    {items.length > 0 ? (
                      <div className="space-y-1">
                        {items.map((it: any, idx: number) => {
                          const lost =
                            trf.status === 'received'
                              ? Math.max(
                                  0,
                                  (it.quantity_shipped || 0) -
                                    ((it.quantity_received || 0) + (it.quantity_damaged || 0))
                                )
                              : 0
                          return (
                            <div key={it.id || idx} className="text-2xs text-zinc-200 font-mono flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-amber-400">
                                {it.variant?.sku || 'SKU'}
                              </span>
                              <span className="text-zinc-500">({it.variant?.size || 'OS'})</span>
                              <span className="text-zinc-100 font-bold">
                                Req {it.quantity_requested}u
                              </span>
                              {trf.status !== 'draft' && (
                                <span className="text-3xs text-zinc-400">
                                  · Ship {it.quantity_shipped}u
                                </span>
                              )}
                              {trf.status === 'received' && (
                                <span className="text-3xs text-emerald-400">
                                  · Recv {it.quantity_received}u
                                  {it.quantity_damaged > 0 ? ` · Dmg ${it.quantity_damaged}u` : ''}
                                  {lost > 0 ? ` · Loss ${lost}u` : ''}
                                </span>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    ) : (
                      <span className="text-3xs text-zinc-500 italic">No manifest lines</span>
                    )}
                  </td>

                  <td className="py-2.5 px-3">
                    <div className="space-y-1">
                      <StatusBadge variant={trf.status} dot />
                      {hasDiscrepancy && (
                        <span className="inline-flex items-center gap-1 text-3xs text-amber-400 block">
                          <AlertTriangle className="w-3 h-3" /> Variance Logged
                        </span>
                      )}
                    </div>
                  </td>

                  <td className="py-2.5 px-3 text-2xs text-zinc-400 font-mono">
                    {trf.eway_bill_number || '—'}
                  </td>

                  <td className="py-2.5 px-3 text-3xs text-zinc-400 tabular-nums space-y-0.5">
                    <div>Created: {trf.created_at ? new Date(trf.created_at).toLocaleDateString() : '—'}</div>
                    {trf.dispatched_at && (
                      <div className="text-amber-300">
                        Sent: {new Date(trf.dispatched_at).toLocaleDateString()}
                      </div>
                    )}
                    {trf.received_at && (
                      <div className="text-emerald-300">
                        Recv: {new Date(trf.received_at).toLocaleDateString()}
                      </div>
                    )}
                  </td>

                  <td className="py-2.5 px-3 text-right">
                    <div className="flex items-center justify-end gap-1.5">
                      {(trf.status === 'draft' || trf.status === 'requested') && (
                        <>
                          <button
                            onClick={() => openDispatchDrawer(trf)}
                            className="px-2.5 py-1 text-2xs bg-amber-950/40 text-amber-300 border border-amber-700/70 hover:bg-amber-900/50 transition-colors font-semibold"
                          >
                            Dispatch
                          </button>
                          <button
                            onClick={() => setPendingCancelTransfer(trf)}
                            disabled={cancellingId === trf.id}
                            className="px-2 py-1 text-2xs bg-chrome-950 text-zinc-400 border border-chrome-800 hover:text-rose-300 hover:border-rose-700/60 transition-colors"
                            title="Cancel draft transfer"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}

                      {trf.status === 'in_transit' && (
                        <button
                          onClick={() => openReceiveDrawer(trf)}
                          className="px-2.5 py-1 text-2xs bg-emerald-950/40 text-emerald-300 border border-emerald-700/70 hover:bg-emerald-900/50 transition-colors font-semibold"
                        >
                          Receive at Destination
                        </button>
                      )}

                      {trf.status === 'received' && (
                        <span className="text-3xs text-zinc-400 font-semibold inline-flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" /> Verified
                        </span>
                      )}

                      {trf.status === 'cancelled' && (
                        <span className="text-3xs text-zinc-500">Cancelled</span>
                      )}
                    </div>
                  </td>
                </tr>
              )
            })}

            {filteredTransfers.length === 0 && !isLoading && (
              <tr>
                <td colSpan={8} className="py-12 text-center text-xs text-zinc-500">
                  No stock transfers found in this queue.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* =================================================================== */}
      {/* DRAWER 1: MULTI-SKU NEW TRANSFER MANIFEST                           */}
      {/* =================================================================== */}
      <SlideOverDrawer
        isOpen={createDrawerOpen}
        onClose={() => setCreateDrawerOpen(false)}
        title="Initiate Multi-SKU Stock Transfer"
        description="Relocate inventory between warehouse hubs and retail boutiques with real shelf stock verification."
        width="max-w-xl"
      >
        <form onSubmit={handleCreateTransfer} className="space-y-4">
          {createError && (
            <div className="p-3 bg-rose-950/40 border border-rose-800/60 text-rose-300 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{createError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
                Origin Location *
              </label>
              <select
                value={sourceLocationId}
                onChange={(e) => {
                  const nextSrc = e.target.value
                  setSourceLocationId(nextSrc)
                  setDraftRows((prev) =>
                    prev.map((row) => ({
                      ...row,
                      sourceShelfId: pickBestSourceShelf(nextSrc, row.variantId),
                    }))
                  )
                }}
                required
                className="w-full bg-chrome-950 border border-chrome-800 px-3 py-1.5 text-xs text-zinc-100 focus:outline-none focus:border-zinc-400"
              >
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.code} — {l.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
                Destination Location *
              </label>
              <select
                value={destLocationId}
                onChange={(e) => setDestLocationId(e.target.value)}
                required
                className="w-full bg-chrome-950 border border-chrome-800 px-3 py-1.5 text-xs text-zinc-100 focus:outline-none focus:border-zinc-400"
              >
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.code} — {l.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold">
                Transfer Manifest Items ({draftRows.length})
              </label>
              <button
                type="button"
                onClick={handleAddDraftRow}
                className="text-2xs font-semibold text-cyan-300 hover:text-cyan-200 inline-flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" /> Add SKU Line
              </button>
            </div>

            <div className="space-y-2 max-h-[280px] overflow-y-auto pr-1">
              {draftRows.map((row) => {
                const originShelves = sellableShelvesByLoc[sourceLocationId] || []
                const availOnSelected = row.sourceShelfId
                  ? getShelfAvailable(row.sourceShelfId, row.variantId)
                  : getLocationTotalShelfStock(sourceLocationId, row.variantId)

                return (
                  <div
                    key={row.rowKey}
                    className="p-2.5 bg-chrome-950 border border-chrome-800 space-y-2"
                  >
                    <div className="flex items-center gap-2">
                      <select
                        value={row.variantId}
                        onChange={(e) => {
                          const nextVar = e.target.value
                          setDraftRows((prev) =>
                            prev.map((r) =>
                              r.rowKey === row.rowKey
                                ? {
                                    ...r,
                                    variantId: nextVar,
                                    sourceShelfId: pickBestSourceShelf(sourceLocationId, nextVar),
                                  }
                                : r
                            )
                          )
                        }}
                        className="flex-1 bg-chrome-900 border border-chrome-800 px-2.5 py-1.5 text-xs text-zinc-100 focus:outline-none"
                      >
                        {variants.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.title}
                          </option>
                        ))}
                      </select>

                      {draftRows.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleRemoveDraftRow(row.rowKey)}
                          className="p-1.5 text-zinc-500 hover:text-rose-400"
                          title="Remove row"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-12 gap-2 items-center">
                      <div className="col-span-8">
                        <select
                          value={row.sourceShelfId}
                          onChange={(e) => {
                            const val = e.target.value
                            setDraftRows((prev) =>
                              prev.map((r) =>
                                r.rowKey === row.rowKey ? { ...r, sourceShelfId: val } : r
                              )
                            )
                          }}
                          className="w-full bg-chrome-900 border border-chrome-800 px-2.5 py-1 text-2xs text-zinc-200 focus:outline-none"
                        >
                          <option value="">
                            Auto Highest-Stock Shelf ({getLocationTotalShelfStock(sourceLocationId, row.variantId)} hub avail)
                          </option>
                          {originShelves.map((sh) => {
                            const qty = getShelfAvailable(sh.id, row.variantId)
                            return (
                              <option key={sh.id} value={sh.id}>
                                {sh.coordinate} ({qty} avail)
                              </option>
                            )
                          })}
                        </select>
                      </div>

                      <div className="col-span-4">
                        <input
                          type="number"
                          min="1"
                          value={row.quantityRequested}
                          onChange={(e) => {
                            const q = Math.max(1, parseInt(e.target.value, 10) || 1)
                            setDraftRows((prev) =>
                              prev.map((r) =>
                                r.rowKey === row.rowKey ? { ...r, quantityRequested: q } : r
                              )
                            )
                          }}
                          className="w-full bg-chrome-900 border border-chrome-800 px-2.5 py-1 text-xs text-zinc-100 tabular-nums focus:outline-none"
                        />
                      </div>
                    </div>

                    {row.quantityRequested > availOnSelected && (
                      <p className="text-3xs text-amber-400 flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3 shrink-0" />
                        <span>
                          Origin shelf availability ({availOnSelected}) is lower than requested ({row.quantityRequested}).
                        </span>
                      </p>
                    )}
                  </div>
                )
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
            <div className="space-y-1">
              <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
                e-Way Bill # (Optional)
              </label>
              <input
                type="text"
                value={ewayBill}
                onChange={(e) => setEwayBill(e.target.value)}
                placeholder="e.g. EWB-20261128-9842"
                className="w-full bg-chrome-950 border border-chrome-800 px-3 py-1.5 text-xs text-zinc-100 focus:outline-none focus:border-zinc-400 font-mono"
              />
            </div>

            <label className="flex items-center gap-2 p-2 bg-chrome-950 border border-chrome-800 text-2xs text-zinc-200 cursor-pointer">
              <input
                type="checkbox"
                checked={dispatchImmediately}
                onChange={(e) => setDispatchImmediately(e.target.checked)}
                className="accent-amber-400"
              />
              <span>Dispatch immediately &amp; deduct origin shelves</span>
            </label>
          </div>

          <div className="pt-2 flex justify-end gap-2">
            <Button
              type="button"
              variant="terminal"
              size="sm"
              onClick={() => setCreateDrawerOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="default"
              size="sm"
              isLoading={isCreating}
              className="bg-zinc-100 hover:bg-white text-zinc-950 font-semibold rounded-none"
            >
              {dispatchImmediately ? 'Create & Dispatch Shipment' : 'Save Draft Manifest'}
            </Button>
          </div>
        </form>
      </SlideOverDrawer>

      {/* =================================================================== */}
      {/* DRAWER 2: ORIGIN DISPATCH VERIFICATION                              */}
      {/* =================================================================== */}
      <SlideOverDrawer
        isOpen={Boolean(dispatchTarget)}
        onClose={() => setDispatchTarget(null)}
        title={`Dispatch Shipment · ${dispatchTarget?.transfer_number || ''}`}
        description="Verify source pick bins before deducting shelf stock and marking shipment In-Transit."
        width="max-w-xl"
      >
        <form onSubmit={handleConfirmDispatch} className="space-y-4">
          {dispatchError && (
            <div className="p-3 bg-rose-950/40 border border-rose-800/60 text-rose-300 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{dispatchError}</span>
            </div>
          )}

          <div className="space-y-2">
            {dispatchLines.map((line) => {
              const originShelves =
                sellableShelvesByLoc[dispatchTarget?.source_location_id || ''] || []
              const avail = line.sourceShelfId
                ? getShelfAvailable(line.sourceShelfId, line.variantId)
                : 0

              return (
                <div
                  key={line.transferItemId}
                  className="p-3 bg-chrome-950 border border-chrome-800 space-y-2"
                >
                  <div className="flex justify-between items-start text-xs">
                    <div>
                      <span className="font-bold text-zinc-100 block">{line.productTitle}</span>
                      <span className="text-2xs text-amber-400">
                        {line.sku} · Size {line.size}
                      </span>
                    </div>
                    <span className="px-2 py-0.5 bg-chrome-900 border border-chrome-700 text-zinc-100 font-bold tabular-nums">
                      Ship: {line.quantityRequested}u
                    </span>
                  </div>

                  <div className="space-y-1">
                    <label className="text-3xs uppercase tracking-wider text-zinc-400 block">
                      Pick From Origin Shelf
                    </label>
                    <select
                      value={line.sourceShelfId}
                      onChange={(e) => {
                        const val = e.target.value
                        setDispatchLines((prev) =>
                          prev.map((l) =>
                            l.transferItemId === line.transferItemId
                              ? { ...l, sourceShelfId: val }
                              : l
                          )
                        )
                      }}
                      className="w-full bg-chrome-900 border border-chrome-800 px-2.5 py-1.5 text-2xs text-zinc-100 focus:outline-none"
                    >
                      <option value="">Auto Select Highest-Stock Shelf</option>
                      {originShelves.map((sh) => (
                        <option key={sh.id} value={sh.id}>
                          {sh.coordinate} ({getShelfAvailable(sh.id, line.variantId)} avail)
                        </option>
                      ))}
                    </select>
                    {line.sourceShelfId && avail < line.quantityRequested && (
                      <p className="text-3xs text-rose-400">
                        Warning: Selected shelf holds {avail}u, but {line.quantityRequested}u requested.
                      </p>
                    )}
                  </div>
                </div>
              )
            })}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
                e-Way Bill #
              </label>
              <input
                type="text"
                value={dispatchEway}
                onChange={(e) => setDispatchEway(e.target.value)}
                placeholder="EWB-..."
                className="w-full bg-chrome-950 border border-chrome-800 px-3 py-1.5 text-xs text-zinc-100 font-mono focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
                Dispatch Notes
              </label>
              <input
                type="text"
                value={dispatchNotes}
                onChange={(e) => setDispatchNotes(e.target.value)}
                placeholder="Sealed bags / courier van ref"
                className="w-full bg-chrome-950 border border-chrome-800 px-3 py-1.5 text-xs text-zinc-100 focus:outline-none"
              />
            </div>
          </div>

          <div className="pt-2 flex justify-end gap-2">
            <Button type="button" variant="terminal" size="sm" onClick={() => setDispatchTarget(null)}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="default"
              size="sm"
              isLoading={isDispatching}
              className="bg-amber-400 hover:bg-amber-300 text-zinc-950 font-bold rounded-none"
            >
              Confirm Dispatch &amp; Deduct Origin Stock
            </Button>
          </div>
        </form>
      </SlideOverDrawer>

      {/* =================================================================== */}
      {/* DRAWER 3: DESTINATION RECEIVE & DISCREPANCY VERIFICATION            */}
      {/* =================================================================== */}
      <SlideOverDrawer
        isOpen={Boolean(receiveTarget)}
        onClose={() => setReceiveTarget(null)}
        title={`Receive at Destination · ${receiveTarget?.transfer_number || ''}`}
        description="Assign destination putaway shelves and verify Good, Damaged (Quarantine), and Transit Loss units."
        width="max-w-2xl"
      >
        <form onSubmit={handleConfirmReceive} className="space-y-4">
          {receiveError && (
            <div className="p-3 bg-rose-950/40 border border-rose-800/60 text-rose-300 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{receiveError}</span>
            </div>
          )}

          {receiveTarget && (
            <div className="p-2.5 bg-chrome-950 border border-chrome-800 text-2xs flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="text-zinc-400">Quarantine Bin at Destination: </span>
                {quarantineShelfByLoc[receiveTarget.destination_location_id] ? (
                  <span className="text-amber-300 font-bold">
                    {quarantineShelfByLoc[receiveTarget.destination_location_id]?.coordinate}
                  </span>
                ) : (
                  <span className="text-rose-400 font-semibold">
                    None configured (configure a quarantine shelf before reporting damaged items)
                  </span>
                )}
              </div>
              <span className="text-zinc-400">
                Rule: Good + Damaged &le; Shipped
              </span>
            </div>
          )}

          <div className="space-y-3 max-h-[360px] overflow-y-auto pr-1">
            {receiveLines.map((line) => {
              const destShelves =
                sellableShelvesByLoc[receiveTarget?.destination_location_id || ''] || []
              const accounted = line.quantityReceived + line.quantityDamaged
              const transitLoss = Math.max(0, line.quantityShipped - accounted)
              const overLimit = accounted > line.quantityShipped

              return (
                <div
                  key={line.transferItemId}
                  className="p-3 bg-chrome-950 border border-chrome-800 space-y-3"
                >
                  <div className="flex justify-between items-start text-xs">
                    <div>
                      <span className="font-bold text-zinc-100 block">{line.productTitle}</span>
                      <span className="text-2xs text-amber-400">
                        {line.sku} · Size {line.size}
                      </span>
                    </div>
                    <span className="px-2 py-0.5 bg-chrome-900 border border-chrome-700 text-zinc-200 font-bold tabular-nums">
                      Shipped: {line.quantityShipped}u
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                    <div className="sm:col-span-6 space-y-1">
                      <label className="text-3xs uppercase tracking-wider text-zinc-400 block">
                        Destination Putaway Shelf *
                      </label>
                      <select
                        value={line.destinationShelfId}
                        onChange={(e) => {
                          const val = e.target.value
                          setReceiveLines((prev) =>
                            prev.map((l) =>
                              l.transferItemId === line.transferItemId
                                ? { ...l, destinationShelfId: val }
                                : l
                            )
                          )
                        }}
                        className="w-full bg-chrome-900 border border-chrome-800 px-2.5 py-1.5 text-2xs text-cyan-300 font-mono focus:outline-none"
                      >
                        <option value="">Select destination shelf...</option>
                        {destShelves.map((sh) => (
                          <option key={sh.id} value={sh.id}>
                            {sh.coordinate} ({sh.occupied_units ?? 0}/{sh.max_unit_capacity ?? 100} used)
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="sm:col-span-3 space-y-1">
                      <label className="text-3xs uppercase tracking-wider text-emerald-400 block">
                        Good Qty *
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={line.quantityShipped}
                        value={line.quantityReceived}
                        onChange={(e) => {
                          const val = Math.max(0, parseInt(e.target.value, 10) || 0)
                          setReceiveLines((prev) =>
                            prev.map((l) =>
                              l.transferItemId === line.transferItemId
                                ? { ...l, quantityReceived: val }
                                : l
                            )
                          )
                        }}
                        className="w-full bg-chrome-900 border border-chrome-800 px-2.5 py-1.5 text-xs text-emerald-300 font-bold tabular-nums focus:outline-none"
                      />
                    </div>

                    <div className="sm:col-span-3 space-y-1">
                      <label className="text-3xs uppercase tracking-wider text-amber-400 block">
                        Damaged Qty
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={line.quantityShipped}
                        value={line.quantityDamaged}
                        onChange={(e) => {
                          const val = Math.max(0, parseInt(e.target.value, 10) || 0)
                          setReceiveLines((prev) =>
                            prev.map((l) =>
                              l.transferItemId === line.transferItemId
                                ? { ...l, quantityDamaged: val }
                                : l
                            )
                          )
                        }}
                        className="w-full bg-chrome-900 border border-chrome-800 px-2.5 py-1.5 text-xs text-amber-300 font-bold tabular-nums focus:outline-none"
                      />
                    </div>
                  </div>

                  {overLimit && (
                    <p className="text-3xs text-rose-400 flex items-center gap-1 font-semibold">
                      <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        Good ({line.quantityReceived}) + Damaged ({line.quantityDamaged}) exceeds shipped ({line.quantityShipped}).
                      </span>
                    </p>
                  )}

                  {!overLimit && transitLoss > 0 && (
                    <div className="p-2 bg-amber-950/30 border border-amber-800/50 space-y-1.5">
                      <p className="text-3xs text-amber-300 font-semibold flex items-center gap-1">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {transitLoss} unit(s) missing vs shipped — will be recorded in Audit Ledger as transit_loss.
                        </span>
                      </p>
                      <input
                        type="text"
                        value={line.discrepancyNotes}
                        onChange={(e) => {
                          const val = e.target.value
                          setReceiveLines((prev) =>
                            prev.map((l) =>
                              l.transferItemId === line.transferItemId
                                ? { ...l, discrepancyNotes: val }
                                : l
                            )
                          )
                        }}
                        placeholder="Shortage / damage reason (recorded on ledger)"
                        className="w-full bg-chrome-900 border border-chrome-800 px-2.5 py-1 text-2xs text-zinc-200 focus:outline-none"
                      />
                    </div>
                  )}
                </div>
              )
            })}
          </div>

          <div className="space-y-1">
            <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
              Destination Receiving Sign-Off Notes
            </label>
            <input
              type="text"
              value={receiveNotes}
              onChange={(e) => setReceiveNotes(e.target.value)}
              placeholder="Verified by store/hub manager at receiving dock"
              className="w-full bg-chrome-950 border border-chrome-800 px-3 py-1.5 text-xs text-zinc-100 focus:outline-none"
            />
          </div>

          <div className="pt-2 flex justify-end gap-2">
            <Button type="button" variant="terminal" size="sm" onClick={() => setReceiveTarget(null)}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="default"
              size="sm"
              isLoading={isReceiving}
              className="bg-emerald-400 hover:bg-emerald-300 text-zinc-950 font-bold rounded-none"
            >
              Verify Receipt &amp; Restock Destination
            </Button>
          </div>
        </form>
      </SlideOverDrawer>

      <ConfirmModal
        isOpen={Boolean(pendingCancelTransfer)}
        title="Cancel Stock Transfer"
        description={`Cancel draft transfer ${pendingCancelTransfer?.transfer_number || ''}? This transfer will move to Completed / Cancelled history and will not dispatch.`}
        confirmLabel="Cancel Transfer"
        variant="danger"
        isLoading={Boolean(pendingCancelTransfer && cancellingId === pendingCancelTransfer.id)}
        onConfirm={async () => {
          if (!pendingCancelTransfer) return
          const target = pendingCancelTransfer
          setPendingCancelTransfer(null)
          await executeCancelDraft(target)
        }}
        onCancel={() => setPendingCancelTransfer(null)}
      />
    </div>
  )
}
