'use client'

import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import {
  AlertTriangle,
  Box,
  CheckCircle2,
  Clock,
  ExternalLink,
  Layers,
  MapPin,
  Printer,
  RefreshCw,
  RotateCcw,
  Scan,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Truck,
} from 'lucide-react'
import { Button } from '@repo/ui'
import type { QcStatus, Shelf } from '@repo/supabase/utils'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { useLocation } from '@/context/LocationContext'
import { ShippingLabelModal, type ShippingLabelData } from '@/components/ui/PrintTemplates'

interface CandidateBin {
  shelf_id: string
  coordinate: string
  barcode: string
  zone_name: string
  quantity: number
}

interface PickTask {
  id: string
  orderId: string
  orderNumber: string
  orderStatus: string
  orderItemId: string
  productTitle: string
  variantId: string
  variantBarcode: string
  size: string
  sku: string
  quantity: number
  shelfId: string
  shelfCoordinate: string
  shelfBarcode: string
  zoneName: string
  availableBins: CandidateBin[]
  toteId: string | null
  pickedAt: string | null
  isPicked: boolean
}

interface BoltReturnRow {
  orderId: string
  orderNumber: string
  orderItemId: string
  productId: string
  variantId: string
  customerName: string
  customerAddress: string
  productTitle: string
  size: string
  sku: string
  quantity: number
  unitPrice: number
  rejectionReason: string
  qcCondition: QcStatus
  targetShelfId: string
  refundMode: 'original_payment' | 'store_credit'
  isRestocked: boolean
  returnInwardedAt: string | null
}

interface StorefrontReturnRow {
  id: string
  order_id: string
  order_item_id: string
  orderNumber: string
  customerName: string
  productTitle: string
  sku: string
  size: string
  quantity: number
  unitPrice: number
  request_type: 'exchange' | 'return'
  replacement_size: string | null
  replacementAvailableStock: number | null
  reason: string
  notes: string | null
  status: string
  returnInwardedAt: string | null
  qcCondition: QcStatus
  targetShelfId: string
  productId?: string
}

interface QuarantineRow {
  id: string
  locationId: string
  locationCode: string
  quarantineShelfId: string
  quarantineCoordinate: string
  variantId: string
  productId: string | null
  productTitle: string
  sku: string
  size: string
  quantity: number
  releaseQty: number
  targetShelfId: string
  actionNotes: string
}

function OutboundDispatchWorkbench() {
  const searchParams = useSearchParams()
  const urlOrderId = searchParams.get('orderId')
  const { activeLocationCode, activeLocationId } = useLocation()

  const [activeTab, setActiveTab] = useState<
    'pick_waves' | 'packing_station' | 'unified_returns' | 'quarantine'
  >('pick_waves')

  const [orders, setOrders] = useState<any[]>([])
  const [pickTasks, setPickTasks] = useState<PickTask[]>([])
  const [sellableShelves, setSellableShelves] = useState<Shelf[]>([])
  const [quarantineShelf, setQuarantineShelf] = useState<Shelf | null>(null)
  const [couriers, setCouriers] = useState<Array<{ id: string; name: string; phone?: string }>>([])

  const [boltReturns, setBoltReturns] = useState<BoltReturnRow[]>([])
  const [storefrontReturns, setStorefrontReturns] = useState<StorefrontReturnRow[]>([])
  const [quarantineRows, setQuarantineRows] = useState<QuarantineRow[]>([])
  const [qrnShelvesByLoc, setQrnShelvesByLoc] = useState<Record<string, Shelf[]>>({})

  const [isLoading, setIsLoading] = useState(true)
  const [toast, setToast] = useState<{ kind: 'info' | 'error'; message: string } | null>(null)

  // Pick Wave Controls
  const [currentToteId, setCurrentToteId] = useState('TOTE-042')
  const [scannedBarcode, setScannedBarcode] = useState('')
  const [pickFilter, setPickFilter] = useState<'all' | 'pending' | 'picked'>('all')
  const [selectedBinByTask, setSelectedBinByTask] = useState<Record<string, string>>({})
  const [manualShelfInput, setManualShelfInput] = useState<Record<string, string>>({})
  const [pickingTaskId, setPickingTaskId] = useState<string | null>(null)
  const [batchPickingOrderId, setBatchPickingOrderId] = useState<string | null>(null)

  // Packing Station State
  const [selectedPackingOrderId, setSelectedPackingOrderId] = useState<string | null>(urlOrderId)
  const [packageWeightKg, setPackageWeightKg] = useState('1.25')
  const [packageDimensions, setPackageDimensions] = useState('32 x 24 x 10 cm')
  const [carrierName, setCarrierName] = useState('Bluedart Express')
  const [awbCode, setAwbCode] = useState('')
  const [assignedCourierId, setAssignedCourierId] = useState('unassigned')
  const [isPackingSubmitting, setIsPackingSubmitting] = useState(false)
  const [isShippingLabelOpen, setIsShippingLabelOpen] = useState(false)
  const [shippingLabelData, setShippingLabelData] = useState<ShippingLabelData | null>(null)

  // Returns & Quarantine State
  const [processingReturnId, setProcessingReturnId] = useState<string | null>(null)
  const [processingQrnKey, setProcessingQrnKey] = useState<string | null>(null)

  const showToast = (kind: 'info' | 'error', message: string) => {
    setToast({ kind, message })
    setTimeout(() => setToast(null), 5000)
  }

  const loadData = useCallback(async () => {
    setIsLoading(true)
    try {
      const locQuery = activeLocationId ? `?locationId=${encodeURIComponent(activeLocationId)}` : ''
      const [dispatchRes, returnsRes, qrnRes] = await Promise.all([
        fetch(`/api/admin/dispatch${locQuery}`, { cache: 'no-store' }).then((r) => r.json()).catch(() => ({})),
        fetch(`/api/admin/returns${locQuery}`, { cache: 'no-store' }).then((r) => r.json()).catch(() => ({})),
        fetch(`/api/admin/quarantine${locQuery}`, { cache: 'no-store' }).then((r) => r.json()).catch(() => ({})),
      ])

      const loadedOrders = Array.isArray(dispatchRes?.orders) ? dispatchRes.orders : []
      const loadedShelves: Shelf[] = Array.isArray(dispatchRes?.sellableShelves)
        ? dispatchRes.sellableShelves
        : []

      setOrders(loadedOrders)
      setPickTasks(Array.isArray(dispatchRes?.pickTasks) ? dispatchRes.pickTasks : [])
      setSellableShelves(loadedShelves)
      setQuarantineShelf(dispatchRes?.quarantineShelf || null)
      setCouriers(Array.isArray(dispatchRes?.couriers) ? dispatchRes.couriers : [])

      const defaultSellableId = loadedShelves[0]?.id || ''

      setBoltReturns(
        (Array.isArray(returnsRes?.boltReturns) ? returnsRes.boltReturns : []).map((row: any) => ({
          ...row,
          qcCondition: 'accepted' as QcStatus,
          targetShelfId: defaultSellableId,
          refundMode: row.refundMode === 'store_credit' ? 'store_credit' : 'original_payment',
        }))
      )

      setStorefrontReturns(
        (Array.isArray(returnsRes?.storefrontReturns) ? returnsRes.storefrontReturns : []).map((row: any) => ({
          ...row,
          productId: row.order_item?.product_id,
          qcCondition: 'accepted' as QcStatus,
          targetShelfId: defaultSellableId,
        }))
      )

      const qrnMap: Record<string, Shelf[]> = qrnRes?.sellableShelvesByLoc || {}
      setQrnShelvesByLoc(qrnMap)
      setQuarantineRows(
        (Array.isArray(qrnRes?.items) ? qrnRes.items : []).map((it: any) => ({
          ...it,
          releaseQty: it.quantity || 1,
          targetShelfId: qrnMap[it.locationId]?.[0]?.id || '',
          actionNotes: '',
        }))
      )
    } finally {
      setIsLoading(false)
    }
  }, [activeLocationId])

  useEffect(() => {
    loadData()
  }, [loadData])

  // Sync packing fields when selecting an order
  const activePackingOrder = useMemo(() => {
    if (selectedPackingOrderId) {
      const found = orders.find((o) => o.id === selectedPackingOrderId)
      if (found) return found
    }
    return orders.find((o) => o.status === 'processing') || orders[0] || null
  }, [orders, selectedPackingOrderId])

  useEffect(() => {
    if (!activePackingOrder) return
    setCarrierName(activePackingOrder.carrier_name || 'Bluedart Express')
    setAwbCode(
      activePackingOrder.awb_code ||
        activePackingOrder.tracking_barcode ||
        `AWB-${(activePackingOrder.order_number || activePackingOrder.id.slice(0, 6)).replace(/[^A-Z0-9]/gi, '').slice(-8).toUpperCase()}`
    )
    setPackageWeightKg(
      activePackingOrder.package_weight_kg ? String(activePackingOrder.package_weight_kg) : '1.25'
    )
    setPackageDimensions(activePackingOrder.package_dimensions || '32 x 24 x 10 cm')
    setAssignedCourierId(activePackingOrder.delivery_partner_id || 'unassigned')
  }, [activePackingOrder])

  // Way 1 & Way 2: Confirm Individual Pick (Barcode Scan OR Alternate Shelf Dropdown)
  const handleConfirmPick = async (task: PickTask, overrideBarcode?: string) => {
    setPickingTaskId(task.id)
    try {
      const shelfToScan =
        overrideBarcode?.trim() ||
        manualShelfInput[task.id]?.trim() ||
        selectedBinByTask[task.id] ||
        task.shelfBarcode ||
        task.shelfCoordinate

      if (!shelfToScan || shelfToScan === 'UNASSIGNED') {
        showToast('error', `No shelf barcode selected or stock available for ${task.sku}.`)
        return
      }

      const res = await fetch('/api/admin/dispatch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'pick_item',
          orderItemId: task.orderItemId,
          scannedShelfBarcode: shelfToScan,
          scannedVariantBarcode: task.variantBarcode || null,
          toteId: currentToteId,
        }),
      })

      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.success) {
        showToast('error', data?.error || 'Pick confirmation failed')
        return
      }

      showToast('info', `Pick verified: ${task.sku} into ${currentToteId}`)
      await loadData()
    } finally {
      setPickingTaskId(null)
    }
  }

  // Way 1: Hardware Barcode Wedge Scan Submit
  const handleBarcodeScanSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const raw = scannedBarcode.trim().toUpperCase()
    if (!raw) return

    const match = pickTasks.find(
      (t) =>
        !t.isPicked &&
        (t.shelfBarcode.toUpperCase() === raw ||
          t.shelfCoordinate.toUpperCase() === raw ||
          (t.variantBarcode && t.variantBarcode.toUpperCase() === raw) ||
          t.sku.toUpperCase() === raw ||
          t.orderNumber.toUpperCase() === raw ||
          t.availableBins.some(
            (b) => b.barcode.toUpperCase() === raw || b.coordinate.toUpperCase() === raw
          ))
    )

    if (match) {
      const matchedBin = match.availableBins.find(
        (b) => b.barcode.toUpperCase() === raw || b.coordinate.toUpperCase() === raw
      )
      handleConfirmPick(match, matchedBin?.barcode || match.shelfBarcode || raw)
      setScannedBarcode('')
    } else {
      showToast('error', `No pending pick task matched scan "${raw}".`)
    }
  }

  // Way 3: One-Click Batch Pick Whole Order
  const handleBatchPickOrder = async (orderId: string) => {
    setBatchPickingOrderId(orderId)
    try {
      const res = await fetch('/api/admin/dispatch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'pick_order_batch',
          orderId,
          toteId: currentToteId,
          locationId: activeLocationId || null,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || (!data.success && !data.alreadyPicked)) {
        showToast('error', data?.error || 'Batch pick failed')
        return
      }

      showToast('info', `Batch picked ${data.pickedCount || 0} item(s) into ${currentToteId}.`)
      await loadData()
    } finally {
      setBatchPickingOrderId(null)
    }
  }

  // Packing: Print 4x6 Thermal Label
  const handleOpenShippingLabel = () => {
    if (!activePackingOrder) return
    setShippingLabelData({
      orderNumber: activePackingOrder.order_number || activePackingOrder.id.slice(0, 8),
      awbNumber: awbCode || activePackingOrder.tracking_barcode || 'PENDING-AWB',
      carrierName,
      deliveryMode:
        activePackingOrder.delivery_mode === 'try_on' ? '45M TRY-ON EXPRESS' : 'STANDARD DELIVERY',
      originHub: `${activeLocationCode} FULFILLMENT HUB`,
      recipientName: activePackingOrder.shipping_address?.split(',')[0] || 'Client',
      recipientPhone: activePackingOrder.shipping_address_json?.phone || '+91',
      addressLine1: activePackingOrder.shipping_address || 'Address on dossier',
      city: activePackingOrder.bolt_pincode ? 'Metro Hub' : 'India',
      state: '',
      pincode: activePackingOrder.bolt_pincode || '560038',
      weightKg: parseFloat(packageWeightKg) || 1.25,
      itemCount: activePackingOrder.order_items?.length || 1,
    })
    setIsShippingLabelOpen(true)
  }

  // Packing: Persist Carrier, AWB, Package Specs, Courier & Mark Out for Delivery
  const handleCompletePacking = async () => {
    if (!activePackingOrder) return
    setIsPackingSubmitting(true)
    try {
      const res = await fetch('/api/admin/dispatch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'pack_and_dispatch',
          orderId: activePackingOrder.id,
          carrierName,
          awbCode,
          packageWeightKg,
          packageDimensions,
          deliveryPartnerId: assignedCourierId,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.success) {
        showToast('error', data?.error || 'Failed to dispatch order')
        return
      }
      showToast(
        'info',
        `${activePackingOrder.order_number} packed & dispatched via ${carrierName} (AWB: ${awbCode}).`
      )
      await loadData()
    } finally {
      setIsPackingSubmitting(false)
    }
  }

  // Phase 4 Stream 1: Bolt Return Inward
  const handleInwardBoltReturn = async (item: BoltReturnRow) => {
    setProcessingReturnId(item.orderItemId)
    try {
      const res = await fetch('/api/admin/returns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          stream: 'bolt',
          orderId: item.orderId,
          orderItemId: item.orderItemId,
          variantId: item.variantId,
          productId: item.productId,
          qcCondition: item.qcCondition,
          targetShelfId:
            item.qcCondition === 'accepted' ? item.targetShelfId : quarantineShelf?.id || null,
          refundMode: item.refundMode,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.success) {
        showToast('error', data?.error || 'Failed to inward Bolt return')
        return
      }
      showToast(
        'info',
        item.qcCondition === 'accepted'
          ? `Restocked ${item.sku} onto sellable shelf.`
          : `Isolated ${item.sku} in Quarantine (${quarantineShelf?.coordinate || 'Quarantine Zone'}).`
      )
      await loadData()
    } finally {
      setProcessingReturnId(null)
    }
  }

  // Phase 4 Stream 2: Storefront Return / Exchange Action
  const handleProcessStorefrontReturn = async (
    row: StorefrontReturnRow,
    action: 'approve_pickup' | 'reject' | 'inward_complete'
  ) => {
    setProcessingReturnId(row.id)
    try {
      const res = await fetch('/api/admin/returns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          stream: 'storefront',
          returnRequestId: row.id,
          action,
          qcCondition: row.qcCondition,
          targetShelfId:
            row.qcCondition === 'accepted' ? row.targetShelfId : quarantineShelf?.id || null,
          productId: row.productId,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.success) {
        showToast('error', data?.error || 'Return action failed')
        return
      }

      if (data.exchangeOutOfStock) {
        showToast(
          'error',
          `${row.orderNumber} garment inwarded safely, but replacement size "${row.replacement_size}" is out of stock. Issue refund or store credit.`
        )
      } else {
        showToast('info', `Return request updated (${data.status}).`)
      }
      await loadData()
    } finally {
      setProcessingReturnId(null)
    }
  }

  // Phase 4: Quarantine Workbench Release / Write-Off
  const handleQuarantineAction = async (row: QuarantineRow, action: 'release' | 'write_off') => {
    setProcessingQrnKey(row.id)
    try {
      const res = await fetch('/api/admin/quarantine', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          locationId: row.locationId,
          quarantineShelfId: row.quarantineShelfId,
          targetShelfId: action === 'release' ? row.targetShelfId : undefined,
          variantId: row.variantId,
          quantity: row.releaseQty,
          notes: row.actionNotes || undefined,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.success) {
        showToast('error', data?.error || `Quarantine ${action} failed`)
        return
      }

      showToast(
        'info',
        action === 'release'
          ? `Released ${data.quantityReleased}u of ${row.sku} back to sellable stock (ledger logged & storefront synced).`
          : `Wrote off ${data.quantityWrittenOff}u of ${row.sku} as shrinkage_writeoff.`
      )
      await loadData()
    } finally {
      setProcessingQrnKey(null)
    }
  }

  const filteredPickTasks = useMemo(() => {
    if (pickFilter === 'pending') return pickTasks.filter((t) => !t.isPicked)
    if (pickFilter === 'picked') return pickTasks.filter((t) => t.isPicked)
    return pickTasks
  }, [pickTasks, pickFilter])

  const pickedCount = pickTasks.filter((t) => t.isPicked).length
  const totalCount = pickTasks.length
  const pickPercentage = totalCount > 0 ? Math.round((pickedCount / totalCount) * 100) : 0

  const pendingReturnsCount =
    boltReturns.filter((r) => !r.isRestocked).length +
    storefrontReturns.filter((r) => r.status !== 'completed' && r.status !== 'rejected').length

  const pendingOrdersWithUnpicked = useMemo(() => {
    const map = new Map<string, { orderId: string; orderNumber: string; pendingItems: number }>()
    for (const t of pickTasks) {
      if (t.isPicked) continue
      const prev = map.get(t.orderId) || {
        orderId: t.orderId,
        orderNumber: t.orderNumber,
        pendingItems: 0,
      }
      prev.pendingItems += 1
      map.set(t.orderId, prev)
    }
    return Array.from(map.values())
  }, [pickTasks])

  return (
    <div className="space-y-4 font-mono pb-16">
      {/* Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 border-b border-chrome-800 pb-3">
        <div>
          <h1 className="text-base font-semibold text-zinc-100 flex items-center gap-2">
            <Truck className="w-4 h-4 text-cyan-400" />
            <span>Outbound Pick-Pack-Dispatch &amp; Reverse Logistics</span>
          </h1>
          <p className="text-2xs text-zinc-400">
            Active Hub: <span className="text-cyan-300 font-bold">{activeLocationCode}</span> · Quarantine Bin:{' '}
            <span className="text-amber-300">{quarantineShelf?.coordinate || 'Not Configured'}</span>
          </p>
        </div>

        <Button
          variant="terminal"
          size="sm"
          onClick={loadData}
          isLoading={isLoading}
          className="h-7 px-2.5 text-2xs flex items-center gap-1.5"
        >
          <RefreshCw className="w-3 h-3" /> Refresh WMS
        </Button>
      </div>

      {toast && (
        <div
          className={`p-2.5 border text-xs flex justify-between items-center ${
            toast.kind === 'error'
              ? 'bg-rose-950/60 border-rose-700 text-rose-200'
              : 'bg-chrome-850 border-cyan-500/60 text-cyan-200'
          }`}
        >
          <span className="font-semibold">{toast.message}</span>
          <button onClick={() => setToast(null)} className="text-zinc-400 hover:text-white ml-4">
            ×
          </button>
        </div>
      )}

      {/* 4 Operational Sub-Tabs */}
      <div className="flex flex-wrap border-b border-chrome-800 bg-chrome-950">
        <button
          onClick={() => setActiveTab('pick_waves')}
          className={`flex items-center gap-2 px-4 py-2 text-2xs font-bold uppercase tracking-wider border-b-2 transition-colors ${
            activeTab === 'pick_waves'
              ? 'border-cyan-400 text-cyan-400 bg-chrome-900'
              : 'border-transparent text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <Layers className="w-3.5 h-3.5" />
          <span>1. Pick Waves ({pickedCount}/{totalCount})</span>
        </button>

        <button
          onClick={() => setActiveTab('packing_station')}
          className={`flex items-center gap-2 px-4 py-2 text-2xs font-bold uppercase tracking-wider border-b-2 transition-colors ${
            activeTab === 'packing_station'
              ? 'border-cyan-400 text-cyan-400 bg-chrome-900'
              : 'border-transparent text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <Box className="w-3.5 h-3.5" />
          <span>2. Pack &amp; Carrier Dispatch</span>
        </button>

        <button
          onClick={() => setActiveTab('unified_returns')}
          className={`flex items-center gap-2 px-4 py-2 text-2xs font-bold uppercase tracking-wider border-b-2 transition-colors ${
            activeTab === 'unified_returns'
              ? 'border-emerald-400 text-emerald-300 bg-chrome-900'
              : 'border-transparent text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>3. Returns &amp; Exchanges ({pendingReturnsCount})</span>
        </button>

        <button
          onClick={() => setActiveTab('quarantine')}
          className={`flex items-center gap-2 px-4 py-2 text-2xs font-bold uppercase tracking-wider border-b-2 transition-colors ${
            activeTab === 'quarantine'
              ? 'border-amber-400 text-amber-300 bg-chrome-900'
              : 'border-transparent text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <ShieldAlert className="w-3.5 h-3.5" />
          <span>4. Quarantine Workbench ({quarantineRows.length})</span>
        </button>
      </div>

      {/* ========================================================= */}
      {/* TAB 1: MULTI-METHOD BIN-DIRECTED PICK WAVES                */}
      {/* ========================================================= */}
      {activeTab === 'pick_waves' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 p-3 bg-chrome-900 border border-chrome-800 items-center">
            <div className="md:col-span-3 flex items-center gap-2">
              <span className="text-2xs text-zinc-400 uppercase font-semibold">Carrier Tote:</span>
              <input
                type="text"
                value={currentToteId}
                onChange={(e) => setCurrentToteId(e.target.value.toUpperCase())}
                className="bg-chrome-950 border border-chrome-700 px-2 py-1 text-xs text-cyan-300 font-bold w-28 uppercase focus:outline-none"
              />
            </div>

            <form onSubmit={handleBarcodeScanSubmit} className="md:col-span-6 flex items-center gap-2">
              <Scan className="w-4 h-4 text-emerald-400 shrink-0" />
              <input
                type="text"
                placeholder="Scan Shelf Barcode, SKU, or Order # to Confirm Pick..."
                value={scannedBarcode}
                onChange={(e) => setScannedBarcode(e.target.value)}
                className="w-full bg-chrome-950 border border-chrome-700 px-3 py-1 text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-cyan-400 font-mono"
              />
              <Button type="submit" variant="terminal" size="sm" className="h-7 text-3xs shrink-0">
                Match Scan
              </Button>
            </form>

            <div className="md:col-span-3 flex items-center justify-end gap-2 text-2xs">
              <span className="text-zinc-400">Progress:</span>
              <span className="font-bold text-cyan-300 tabular-nums">{pickPercentage}%</span>
              <div className="w-20 bg-chrome-950 h-2 border border-chrome-750 overflow-hidden">
                <div className="bg-cyan-400 h-full transition-all" style={{ width: `${pickPercentage}%` }} />
              </div>
            </div>
          </div>

          {/* Quick Batch Pick Bar by Order */}
          {pendingOrdersWithUnpicked.length > 0 && (
            <div className="p-2.5 bg-chrome-950 border border-chrome-800 flex flex-wrap items-center gap-2 text-2xs">
              <span className="text-zinc-400 font-semibold uppercase tracking-wider mr-1">
                One-Click Order Batch Pick:
              </span>
              {pendingOrdersWithUnpicked.map((po) => (
                <button
                  key={po.orderId}
                  onClick={() => handleBatchPickOrder(po.orderId)}
                  disabled={batchPickingOrderId === po.orderId}
                  className="px-2.5 py-1 bg-cyan-950/40 hover:bg-cyan-900/50 border border-cyan-800/70 text-cyan-300 font-semibold transition-colors"
                >
                  {batchPickingOrderId === po.orderId
                    ? `Picking ${po.orderNumber}...`
                    : `Pick All · ${po.orderNumber} (${po.pendingItems})`}
                </button>
              ))}
            </div>
          )}

          {/* Filter Pills */}
          <div className="flex gap-2 text-2xs">
            {(['all', 'pending', 'picked'] as const).map((mode) => (
              <button
                key={mode}
                onClick={() => setPickFilter(mode)}
                className={`px-2.5 py-1 border capitalize ${
                  pickFilter === mode
                    ? 'bg-chrome-800 text-zinc-100 border-chrome-600 font-semibold'
                    : 'bg-chrome-950 text-zinc-400 border-chrome-800 hover:text-zinc-200'
                }`}
              >
                {mode === 'all'
                  ? `All Items (${totalCount})`
                  : mode === 'pending'
                    ? `Pending Pick (${totalCount - pickedCount})`
                    : `Picked (${pickedCount})`}
              </button>
            ))}
          </div>

          {/* Pick Table */}
          <div className="bg-chrome-900 border border-chrome-800 overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-chrome-800 bg-chrome-950 text-3xs uppercase tracking-wider text-zinc-400">
                  <th className="py-2 px-3 font-semibold text-cyan-400">Shelf Bin / Override</th>
                  <th className="py-2 px-3 font-semibold">Garment Piece</th>
                  <th className="py-2 px-3 font-semibold">Size &amp; SKU</th>
                  <th className="py-2 px-3 font-semibold">Order Ref</th>
                  <th className="py-2 px-3 font-semibold text-center">Tote</th>
                  <th className="py-2 px-3 font-semibold">Status</th>
                  <th className="py-2 px-3 font-semibold text-right">Pick Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-chrome-800">
                {filteredPickTasks.map((task) => {
                  const chosenBin = selectedBinByTask[task.id] ?? task.shelfBarcode
                  return (
                    <tr
                      key={task.id}
                      className={`hover:bg-chrome-850 transition-colors ${
                        task.isPicked ? 'bg-chrome-950/60 opacity-75' : ''
                      }`}
                    >
                      <td className="py-2.5 px-3">
                        {task.isPicked ? (
                          <div className="flex items-center gap-1.5">
                            <MapPin className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                            <span className="font-bold text-emerald-300 text-xs tabular-nums">
                              {task.shelfCoordinate}
                            </span>
                          </div>
                        ) : task.availableBins.length > 0 ? (
                          <select
                            value={chosenBin}
                            onChange={(e) =>
                              setSelectedBinByTask((prev) => ({
                                ...prev,
                                [task.id]: e.target.value,
                              }))
                            }
                            className="bg-chrome-950 border border-chrome-700 px-2 py-1 text-2xs text-cyan-300 font-mono focus:outline-none"
                          >
                            {task.availableBins.map((b) => (
                              <option key={b.shelf_id} value={b.barcode}>
                                {b.coordinate} ({b.quantity}u)
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="text-3xs text-rose-400 font-semibold">
                            No Sellable Bin Stock
                          </span>
                        )}
                      </td>

                      <td className="py-2.5 px-3 font-semibold text-zinc-200">
                        {task.productTitle}
                      </td>

                      <td className="py-2.5 px-3 text-2xs">
                        <span className="text-amber-300 font-bold">{task.size}</span>
                        <span className="text-zinc-500 ml-1.5 tabular-nums">
                          ({task.sku}) · ×{task.quantity}
                        </span>
                      </td>

                      <td className="py-2.5 px-3 text-2xs text-zinc-300 font-mono">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedPackingOrderId(task.orderId)
                            setActiveTab('packing_station')
                          }}
                          className="hover:text-cyan-300 underline underline-offset-2"
                        >
                          {task.orderNumber}
                        </button>
                      </td>

                      <td className="py-2.5 px-3 text-center text-2xs">
                        <span className="px-1.5 py-0.5 bg-chrome-800 border border-chrome-700 text-zinc-300 uppercase font-semibold">
                          {task.toteId || currentToteId}
                        </span>
                      </td>

                      <td className="py-2.5 px-3 text-2xs">
                        {task.isPicked ? (
                          <span className="inline-flex items-center gap-1 text-emerald-400 bg-emerald-950/40 border border-emerald-900/60 px-1.5 py-0.5">
                            <CheckCircle2 className="w-3 h-3" /> Picked
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-amber-400 bg-amber-950/40 border border-amber-900/60 px-1.5 py-0.5">
                            <Clock className="w-3 h-3" /> Awaiting Pick
                          </span>
                        )}
                      </td>

                      <td className="py-2.5 px-3 text-right">
                        {task.isPicked ? (
                          <span className="text-3xs text-zinc-500 uppercase">Verified</span>
                        ) : (
                          <div className="flex items-center justify-end gap-1.5">
                            <input
                              type="text"
                              placeholder="Shelf barcode..."
                              value={manualShelfInput[task.id] || ''}
                              onChange={(e) =>
                                setManualShelfInput((prev) => ({
                                  ...prev,
                                  [task.id]: e.target.value,
                                }))
                              }
                              className="w-24 bg-chrome-950 border border-chrome-700 px-1.5 py-0.5 text-3xs text-zinc-200 font-mono focus:border-cyan-400 focus:outline-none"
                            />
                            <Button
                              variant="terminal"
                              size="sm"
                              onClick={() => handleConfirmPick(task)}
                              isLoading={pickingTaskId === task.id}
                              className="h-6 px-2.5 text-3xs border-cyan-500/60 text-cyan-300 hover:bg-cyan-950/40"
                            >
                              Confirm Pick
                            </Button>
                          </div>
                        )}
                      </td>
                    </tr>
                  )
                })}

                {filteredPickTasks.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-xs text-zinc-500">
                      No pick tasks match this filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* TAB 2: PACKING STATION & PERSISTENT CARRIER HANDOFF       */}
      {/* ========================================================= */}
      {activeTab === 'packing_station' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-5 space-y-3">
            <h2 className="text-2xs font-bold uppercase tracking-wider text-zinc-400">
              Active Orders ({orders.length})
            </h2>

            <div className="bg-chrome-900 border border-chrome-800 divide-y divide-chrome-800 max-h-[560px] overflow-y-auto">
              {orders.map((ord) => {
                const isSelected = activePackingOrder?.id === ord.id
                const items = ord.order_items || []
                const pickedItems = items.filter((it: any) => Boolean(it.picked_from_shelf_id)).length

                return (
                  <div
                    key={ord.id}
                    onClick={() => setSelectedPackingOrderId(ord.id)}
                    className={`p-3 cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-cyan-950/30 border-l-2 border-cyan-400'
                        : 'hover:bg-chrome-850'
                    }`}
                  >
                    <div className="flex justify-between items-center text-xs">
                      <span className="font-bold text-zinc-100 tabular-nums">
                        {ord.order_number || ord.id.slice(0, 8)}
                      </span>
                      <StatusBadge variant={ord.status} dot />
                    </div>
                    <div className="flex justify-between items-center text-2xs text-zinc-400 mt-1">
                      <span>
                        Picked {pickedItems}/{items.length} ·{' '}
                        {ord.delivery_mode === 'try_on' ? 'Bolt 45m' : 'Standard'}
                      </span>
                      <span className="text-cyan-300 font-mono">
                        {ord.awb_code || ord.tracking_barcode || 'No AWB'}
                      </span>
                    </div>
                    <p className="text-3xs text-zinc-500 truncate mt-1">
                      {ord.shipping_address || 'Studio Indiranagar'}
                    </p>
                  </div>
                )
              })}
            </div>
          </div>

          <div className="lg:col-span-7 bg-chrome-900 border border-chrome-800 p-4 space-y-4">
            {activePackingOrder ? (
              <>
                <div className="flex justify-between items-center border-b border-chrome-800 pb-3">
                  <div>
                    <span className="text-3xs uppercase tracking-wider text-cyan-400 font-bold block">
                      Packing &amp; Manifest Persistence
                    </span>
                    <h3 className="text-sm font-bold text-zinc-100">
                      {activePackingOrder.order_number || activePackingOrder.id.slice(0, 8)}
                    </h3>
                  </div>
                  <div className="text-right text-2xs">
                    <span className="text-zinc-500 block">PINCODE:</span>
                    <strong className="text-zinc-200 font-mono">
                      {activePackingOrder.bolt_pincode || 'Pan-India'}
                    </strong>
                  </div>
                </div>

                {/* Items & Pick Status */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-3xs uppercase text-zinc-400 font-semibold">
                      Order Line Items Pick Status
                    </span>
                    {(activePackingOrder.order_items || []).some((it: any) => !it.picked_from_shelf_id) && (
                      <button
                        type="button"
                        onClick={() => handleBatchPickOrder(activePackingOrder.id)}
                        disabled={batchPickingOrderId === activePackingOrder.id}
                        className="text-3xs px-2.5 py-1 bg-amber-950/40 border border-amber-700/70 text-amber-300 font-semibold hover:bg-amber-900/40"
                      >
                        {batchPickingOrderId === activePackingOrder.id
                          ? 'Picking...'
                          : 'Batch Pick Unpicked Items'}
                      </button>
                    )}
                  </div>

                  <div className="border border-chrome-800 bg-chrome-950 p-2 space-y-1 text-2xs">
                    {(activePackingOrder.order_items || []).map((it: any, idx: number) => (
                      <div
                        key={it.id || idx}
                        className="flex justify-between items-center py-1 border-b border-chrome-850 last:border-0"
                      >
                        <div>
                          <span className="font-semibold text-zinc-200">
                            {it.product?.title || 'Garment'} (Size {it.size || 'OS'}) × {it.quantity}
                          </span>
                          <span className="block text-3xs text-zinc-500">
                            {it.picked_from_shelf_id ? 'Picked & Verified' : 'Not yet picked from shelf'}
                          </span>
                        </div>
                        {it.picked_from_shelf_id ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        ) : (
                          <Clock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                {/* Persistent Carrier, AWB & Courier Assignment */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-2xs">
                  <div className="space-y-1">
                    <label className="text-zinc-400 font-semibold block">Logistics Carrier *</label>
                    <select
                      value={carrierName}
                      onChange={(e) => setCarrierName(e.target.value)}
                      className="w-full bg-chrome-950 border border-chrome-750 px-2.5 py-1.5 text-zinc-100 focus:outline-none focus:border-cyan-400"
                    >
                      <option value="Bluedart Express">Bluedart Express (Air Cargo)</option>
                      <option value="Delhivery Surface">Delhivery Surface Express</option>
                      <option value="Shadowfax Hyperlocal">Shadowfax Hyperlocal</option>
                      <option value="Maison TG Bolt Fleet">Maison TG Bolt Fleet</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-zinc-400 font-semibold block">AWB Tracking Code *</label>
                    <input
                      type="text"
                      value={awbCode}
                      onChange={(e) => setAwbCode(e.target.value.toUpperCase())}
                      className="w-full bg-chrome-950 border border-chrome-750 px-2.5 py-1.5 text-cyan-300 font-mono uppercase focus:outline-none focus:border-cyan-400"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-zinc-400 font-semibold block">Assign In-House Courier (Optional)</label>
                    <select
                      value={assignedCourierId}
                      onChange={(e) => setAssignedCourierId(e.target.value)}
                      className="w-full bg-chrome-950 border border-chrome-750 px-2.5 py-1.5 text-zinc-100 focus:outline-none focus:border-cyan-400"
                    >
                      <option value="unassigned">— External 3PL Only —</option>
                      {couriers.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <label className="text-zinc-400 font-semibold block">Weight (KG)</label>
                      <input
                        type="text"
                        value={packageWeightKg}
                        onChange={(e) => setPackageWeightKg(e.target.value)}
                        className="w-full bg-chrome-950 border border-chrome-750 px-2 py-1.5 text-zinc-100 tabular-nums focus:outline-none"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-zinc-400 font-semibold block">Dimensions</label>
                      <input
                        type="text"
                        value={packageDimensions}
                        onChange={(e) => setPackageDimensions(e.target.value)}
                        className="w-full bg-chrome-950 border border-chrome-750 px-2 py-1.5 text-zinc-100 focus:outline-none"
                      />
                    </div>
                  </div>
                </div>

                {/* Print Triggers */}
                <div className="p-3 bg-chrome-950 border border-chrome-800 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-3xs text-zinc-400">
                    4x6&quot; Thermal Shipping Label &amp; GST Tax Invoice
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="terminal"
                      size="sm"
                      onClick={handleOpenShippingLabel}
                      className="h-7 px-3 text-2xs flex items-center gap-1.5 border-cyan-500/60 text-cyan-300"
                    >
                      <Printer className="w-3.5 h-3.5" /> Print 4x6&quot; Label
                    </Button>
                    <Link
                      href={`/invoice/${activePackingOrder.id}?print=true`}
                      target="_blank"
                      className="inline-flex items-center gap-1.5 px-3 py-1 bg-chrome-800 hover:bg-chrome-750 text-zinc-200 border border-chrome-700 text-2xs"
                    >
                      <ExternalLink className="w-3.5 h-3.5" /> Tax Invoice
                    </Link>
                  </div>
                </div>

                <div className="pt-1 flex justify-end">
                  <Button
                    variant="default"
                    size="sm"
                    onClick={handleCompletePacking}
                    isLoading={isPackingSubmitting}
                    className="bg-cyan-500 hover:bg-cyan-400 text-zinc-950 font-bold rounded-none flex items-center gap-1.5 px-4"
                  >
                    <ShieldCheck className="w-4 h-4" /> Persist Carrier &amp; Dispatch Order
                  </Button>
                </div>
              </>
            ) : (
              <div className="py-20 text-center text-xs text-zinc-500">
                No active orders in packing queue.
              </div>
            )}
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* TAB 3: UNIFIED RETURNS & STOREFRONT EXCHANGES             */}
      {/* ========================================================= */}
      {activeTab === 'unified_returns' && (
        <div className="space-y-6">
          {/* Stream A: Storefront Return & Size Exchange Requests */}
          <div className="space-y-2">
            <div className="p-3 bg-chrome-900 border border-chrome-800 flex justify-between items-center text-2xs">
              <div>
                <span className="text-zinc-100 font-bold block">
                  Storefront Standard Returns &amp; Size Exchanges
                </span>
                <span className="text-zinc-400">
                  Approve pickup, inspect returned garment, restock or isolate in quarantine, and reserve exchange sizes automatically.
                </span>
              </div>
              <span className="px-2 py-0.5 bg-chrome-800 border border-chrome-700 text-zinc-200 uppercase font-bold">
                {storefrontReturns.length} Total Requests
              </span>
            </div>

            <div className="bg-chrome-900 border border-chrome-800 overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-chrome-800 bg-chrome-950 text-3xs uppercase tracking-wider text-zinc-400">
                    <th className="py-2 px-3">Order &amp; Client</th>
                    <th className="py-2 px-3">Item &amp; Type</th>
                    <th className="py-2 px-3">Reason</th>
                    <th className="py-2 px-3">QC &amp; Putaway Shelf</th>
                    <th className="py-2 px-3">Status</th>
                    <th className="py-2 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-chrome-800">
                  {storefrontReturns.map((row) => {
                    const isClosed = row.status === 'completed' || row.status === 'rejected'
                    return (
                      <tr key={row.id} className="hover:bg-chrome-850">
                        <td className="py-2.5 px-3 text-2xs">
                          <span className="font-bold text-zinc-100 block">{row.orderNumber}</span>
                          <span className="text-zinc-400">{row.customerName}</span>
                        </td>

                        <td className="py-2.5 px-3 text-2xs">
                          <span className="font-semibold text-zinc-200 block">{row.productTitle}</span>
                          <span className="text-zinc-400">
                            Size {row.size} ({row.sku}) ·{' '}
                            <strong
                              className={
                                row.request_type === 'exchange' ? 'text-cyan-300' : 'text-amber-300'
                              }
                            >
                              {row.request_type === 'exchange'
                                ? `Exchange -> ${row.replacement_size}`
                                : 'Refund Return'}
                            </strong>
                          </span>
                          {row.request_type === 'exchange' &&
                            row.replacementAvailableStock !== null &&
                            row.replacementAvailableStock < row.quantity && (
                              <span className="block text-3xs text-rose-400 font-semibold mt-0.5">
                                Replacement size OOS (inward will flag for refund/credit)
                              </span>
                            )}
                        </td>

                        <td className="py-2.5 px-3 text-2xs text-zinc-400 max-w-xs">
                          {row.reason}
                        </td>

                        <td className="py-2.5 px-3 text-2xs space-y-1">
                          {!isClosed && !row.returnInwardedAt ? (
                            <>
                              <select
                                value={row.qcCondition}
                                onChange={(e) => {
                                  const val = e.target.value as QcStatus
                                  setStorefrontReturns((prev) =>
                                    prev.map((r) => (r.id === row.id ? { ...r, qcCondition: val } : r))
                                  )
                                }}
                                className="w-full bg-chrome-950 border border-chrome-750 px-2 py-1 text-2xs text-zinc-200"
                              >
                                <option value="accepted">Accepted (Restock Sellable)</option>
                                <option value="pending_qc">Pending QC ({quarantineShelf?.coordinate || 'Quarantine'})</option>
                                <option value="rejected_damaged">Damaged ({quarantineShelf?.coordinate || 'Quarantine'})</option>
                              </select>
                              {row.qcCondition === 'accepted' && (
                                <select
                                  value={row.targetShelfId}
                                  onChange={(e) => {
                                    const val = e.target.value
                                    setStorefrontReturns((prev) =>
                                      prev.map((r) => (r.id === row.id ? { ...r, targetShelfId: val } : r))
                                    )
                                  }}
                                  className="w-full bg-chrome-950 border border-chrome-750 px-2 py-1 text-2xs text-cyan-300 font-mono"
                                >
                                  {sellableShelves.map((sh) => (
                                    <option key={sh.id} value={sh.id}>
                                      {sh.coordinate}
                                    </option>
                                  ))}
                                </select>
                              )}
                            </>
                          ) : (
                            <span className="text-3xs text-zinc-400">
                              {row.returnInwardedAt ? 'Inwarded & Logged' : '—'}
                            </span>
                          )}
                        </td>

                        <td className="py-2.5 px-3">
                          <StatusBadge variant={row.status} dot />
                        </td>

                        <td className="py-2.5 px-3 text-right">
                          {!isClosed ? (
                            <div className="flex items-center justify-end gap-1.5">
                              {row.status === 'requested' && (
                                <button
                                  onClick={() => handleProcessStorefrontReturn(row, 'approve_pickup')}
                                  disabled={processingReturnId === row.id}
                                  className="px-2 py-1 text-3xs bg-amber-950/40 border border-amber-700 text-amber-300 font-semibold"
                                >
                                  Approve Pickup
                                </button>
                              )}
                              {!row.returnInwardedAt && (
                                <button
                                  onClick={() => handleProcessStorefrontReturn(row, 'inward_complete')}
                                  disabled={processingReturnId === row.id}
                                  className="px-2 py-1 text-3xs bg-emerald-950/40 border border-emerald-700 text-emerald-300 font-semibold"
                                >
                                  Inward &amp; Complete
                                </button>
                              )}
                              <button
                                onClick={() => handleProcessStorefrontReturn(row, 'reject')}
                                disabled={processingReturnId === row.id}
                                className="px-2 py-1 text-3xs bg-chrome-950 border border-chrome-750 text-zinc-400 hover:text-rose-300"
                              >
                                Reject
                              </button>
                            </div>
                          ) : (
                            <span className="text-3xs text-zinc-500 uppercase">{row.status}</span>
                          )}
                        </td>
                      </tr>
                    )
                  })}

                  {storefrontReturns.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-xs text-zinc-500">
                        No storefront return or exchange requests logged.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Stream B: Bolt 45m Try-On Doorstep Rejections */}
          <div className="space-y-2">
            <div className="p-3 bg-chrome-900 border border-chrome-800 flex justify-between items-center text-2xs">
              <div>
                <span className="text-zinc-100 font-bold block">
                  Bolt 45-Minute Doorstep Rejections (Dock Inwarding)
                </span>
                <span className="text-zinc-400">
                  Idempotent dock verification: Accepted Grade A items restock to sellable bins; Pending QC &amp; Damaged route dynamically to quarantine.
                </span>
              </div>
              <span className="px-2 py-0.5 bg-chrome-800 border border-chrome-700 text-zinc-200 uppercase font-bold">
                {boltReturns.filter((r) => !r.isRestocked).length} Awaiting Dock Inward
              </span>
            </div>

            <div className="bg-chrome-900 border border-chrome-800 overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-chrome-800 bg-chrome-950 text-3xs uppercase tracking-wider text-zinc-400">
                    <th className="py-2 px-3">Order &amp; Customer</th>
                    <th className="py-2 px-3">Returned SKU</th>
                    <th className="py-2 px-3">Rejection Reason</th>
                    <th className="py-2 px-3">QC Inspection</th>
                    <th className="py-2 px-3">Putaway Bin</th>
                    <th className="py-2 px-3">Settlement Mode</th>
                    <th className="py-2 px-3 text-right">Dock Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-chrome-800">
                  {boltReturns.map((item) => (
                    <tr
                      key={item.orderItemId}
                      className={item.isRestocked ? 'bg-chrome-950/60 opacity-65' : 'hover:bg-chrome-850'}
                    >
                      <td className="py-2.5 px-3 text-2xs">
                        <span className="font-bold text-zinc-100 block">{item.orderNumber}</span>
                        <span className="text-zinc-400">{item.customerName}</span>
                      </td>

                      <td className="py-2.5 px-3 text-2xs">
                        <span className="font-semibold text-zinc-200 block">{item.productTitle}</span>
                        <span className="text-amber-300 font-bold">Size {item.size}</span>
                        <span className="text-zinc-500 ml-1">({item.sku})</span>
                      </td>

                      <td className="py-2.5 px-3 text-2xs text-zinc-400 italic max-w-xs">
                        &ldquo;{item.rejectionReason}&rdquo;
                      </td>

                      <td className="py-2.5 px-3 text-2xs">
                        {item.isRestocked ? (
                          <span className="text-zinc-400">Completed</span>
                        ) : (
                          <select
                            value={item.qcCondition}
                            onChange={(e) => {
                              const val = e.target.value as QcStatus
                              setBoltReturns((prev) =>
                                prev.map((r) =>
                                  r.orderItemId === item.orderItemId ? { ...r, qcCondition: val } : r
                                )
                              )
                            }}
                            className="bg-chrome-950 border border-chrome-750 px-2 py-1 text-2xs text-zinc-200"
                          >
                            <option value="accepted">Accepted (Grade A - Restock)</option>
                            <option value="pending_qc">Pending QC / Dry Clean (Quarantine)</option>
                            <option value="rejected_damaged">Damaged (Quarantine)</option>
                          </select>
                        )}
                      </td>

                      <td className="py-2.5 px-3 text-2xs">
                        {item.isRestocked ? (
                          <span className="text-emerald-400 font-semibold">Locked</span>
                        ) : item.qcCondition !== 'accepted' ? (
                          <span className="text-amber-300 font-mono flex items-center gap-1">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            {quarantineShelf?.coordinate || 'Dynamic Quarantine Bin'}
                          </span>
                        ) : (
                          <select
                            value={item.targetShelfId}
                            onChange={(e) => {
                              const val = e.target.value
                              setBoltReturns((prev) =>
                                prev.map((r) =>
                                  r.orderItemId === item.orderItemId ? { ...r, targetShelfId: val } : r
                                )
                              )
                            }}
                            className="bg-chrome-950 border border-chrome-750 px-2 py-1 text-2xs text-cyan-300 font-mono"
                          >
                            {sellableShelves.map((sh) => (
                              <option key={sh.id} value={sh.id}>
                                {sh.coordinate}
                              </option>
                            ))}
                          </select>
                        )}
                      </td>

                      <td className="py-2.5 px-3 text-2xs">
                        {item.isRestocked ? (
                          <span className="uppercase text-zinc-400">{item.refundMode}</span>
                        ) : (
                          <select
                            value={item.refundMode}
                            onChange={(e) => {
                              const val = e.target.value as 'original_payment' | 'store_credit'
                              setBoltReturns((prev) =>
                                prev.map((r) =>
                                  r.orderItemId === item.orderItemId ? { ...r, refundMode: val } : r
                                )
                              )
                            }}
                            className="bg-chrome-950 border border-chrome-750 px-2 py-1 text-2xs text-zinc-200"
                          >
                            <option value="original_payment">Original Payment / Hold</option>
                            <option value="store_credit">Store Credit</option>
                          </select>
                        )}
                      </td>

                      <td className="py-2.5 px-3 text-right">
                        {item.isRestocked ? (
                          <span className="inline-flex items-center gap-1 text-emerald-400 text-3xs font-bold uppercase">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Inwarded
                          </span>
                        ) : (
                          <Button
                            variant="terminal"
                            size="sm"
                            onClick={() => handleInwardBoltReturn(item)}
                            isLoading={processingReturnId === item.orderItemId}
                            className="h-6 px-2.5 text-3xs border-emerald-500/60 text-emerald-300 hover:bg-emerald-950/40"
                          >
                            Inward at Dock
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}

                  {boltReturns.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-xs text-zinc-500">
                        No Bolt doorstep rejections recorded.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* TAB 4: QUARANTINE WORKBENCH (RELEASE OR SHRINKAGE AUDIT)  */}
      {/* ========================================================= */}
      {activeTab === 'quarantine' && (
        <div className="space-y-4">
          <div className="p-3 bg-chrome-900 border border-chrome-800 flex justify-between items-center text-2xs">
            <div>
              <span className="text-zinc-100 font-bold block">
                Quarantine Isolation &amp; QC Resolution Workbench
              </span>
              <span className="text-zinc-400">
                Items here are excluded from storefront ATP. Pass QC to release back onto a sellable bin (triggers storefront sync) or write off permanently as shrinkage.
              </span>
            </div>
            <span className="px-2 py-0.5 bg-amber-950/40 border border-amber-700 text-amber-300 uppercase font-bold">
              {quarantineRows.reduce((acc, r) => acc + r.quantity, 0)} Units Isolated
            </span>
          </div>

          <div className="bg-chrome-900 border border-chrome-800 overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-chrome-800 bg-chrome-950 text-3xs uppercase tracking-wider text-zinc-400">
                  <th className="py-2 px-3">Hub &amp; Bin</th>
                  <th className="py-2 px-3">Garment &amp; SKU</th>
                  <th className="py-2 px-3 text-center">Qty Isolated</th>
                  <th className="py-2 px-3">Process Qty</th>
                  <th className="py-2 px-3">Target Sellable Bin</th>
                  <th className="py-2 px-3">Audit Notes</th>
                  <th className="py-2 px-3 text-right">Resolution</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-chrome-800">
                {quarantineRows.map((row) => {
                  const hubShelves = qrnShelvesByLoc[row.locationId] || sellableShelves
                  const isBusy = processingQrnKey === row.id

                  return (
                    <tr key={row.id} className="hover:bg-chrome-850">
                      <td className="py-2.5 px-3 text-2xs">
                        <span className="font-bold text-amber-300 block">{row.locationCode}</span>
                        <span className="text-zinc-400 font-mono">{row.quarantineCoordinate}</span>
                      </td>

                      <td className="py-2.5 px-3 text-2xs">
                        <span className="font-semibold text-zinc-100 block">{row.productTitle}</span>
                        <span className="text-zinc-400">
                          {row.sku} · Size {row.size}
                        </span>
                      </td>

                      <td className="py-2.5 px-3 text-center font-bold text-amber-300 tabular-nums">
                        {row.quantity}
                      </td>

                      <td className="py-2.5 px-3">
                        <input
                          type="number"
                          min={1}
                          max={row.quantity}
                          value={row.releaseQty}
                          onChange={(e) => {
                            const val = Math.min(row.quantity, Math.max(1, parseInt(e.target.value, 10) || 1))
                            setQuarantineRows((prev) =>
                              prev.map((r) => (r.id === row.id ? { ...r, releaseQty: val } : r))
                            )
                          }}
                          className="w-16 bg-chrome-950 border border-chrome-750 px-2 py-1 text-xs text-zinc-100 tabular-nums"
                        />
                      </td>

                      <td className="py-2.5 px-3">
                        <select
                          value={row.targetShelfId}
                          onChange={(e) => {
                            const val = e.target.value
                            setQuarantineRows((prev) =>
                              prev.map((r) => (r.id === row.id ? { ...r, targetShelfId: val } : r))
                            )
                          }}
                          className="bg-chrome-950 border border-chrome-750 px-2 py-1 text-2xs text-cyan-300 font-mono"
                        >
                          {hubShelves.map((sh) => (
                            <option key={sh.id} value={sh.id}>
                              {sh.coordinate}
                            </option>
                          ))}
                        </select>
                      </td>

                      <td className="py-2.5 px-3">
                        <input
                          type="text"
                          value={row.actionNotes}
                          placeholder="Steamed / QC passed / tear..."
                          onChange={(e) => {
                            const val = e.target.value
                            setQuarantineRows((prev) =>
                              prev.map((r) => (r.id === row.id ? { ...r, actionNotes: val } : r))
                            )
                          }}
                          className="w-40 bg-chrome-950 border border-chrome-750 px-2 py-1 text-2xs text-zinc-200"
                        />
                      </td>

                      <td className="py-2.5 px-3 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <Button
                            variant="terminal"
                            size="sm"
                            onClick={() => handleQuarantineAction(row, 'release')}
                            isLoading={isBusy}
                            className="h-6 px-2.5 text-3xs border-emerald-500/70 text-emerald-300 hover:bg-emerald-950/40"
                          >
                            Release to Sellable
                          </Button>
                          <Button
                            variant="terminal"
                            size="sm"
                            onClick={() => handleQuarantineAction(row, 'write_off')}
                            disabled={isBusy}
                            className="h-6 px-2 text-3xs border-rose-700/70 text-rose-300 hover:bg-rose-950/40 inline-flex items-center gap-1"
                          >
                            <Trash2 className="w-3 h-3" /> Write Off
                          </Button>
                        </div>
                      </td>
                    </tr>
                  )
                })}

                {quarantineRows.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-xs text-zinc-500">
                      Zero units currently held in quarantine bins.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {shippingLabelData && (
        <ShippingLabelModal
          isOpen={isShippingLabelOpen}
          onClose={() => setIsShippingLabelOpen(false)}
          data={shippingLabelData}
        />
      )}
    </div>
  )
}

export default function OutboundDispatchPage() {
  return (
    <Suspense
      fallback={
        <div className="py-20 text-center text-xs font-mono text-zinc-400">
          Loading WMS Dispatch Workbench...
        </div>
      }
    >
      <OutboundDispatchWorkbench />
    </Suspense>
  )
}
