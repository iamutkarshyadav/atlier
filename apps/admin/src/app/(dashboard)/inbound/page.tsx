'use client'

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import {
  PackageCheck,
  Plus,
  Trash2,
  Upload,
  Download,
  RefreshCw,
  Search,
  Building2,
  Warehouse,
  ArrowRight,
  CheckCircle2,
  AlertCircle,
  ClipboardList,
  Edit3,
  Layers,
  ExternalLink,
  Sparkles,
  Copy,
  Columns,
} from 'lucide-react'
import { Button } from '@repo/ui'
import {
  calculateWeightedAverageCost,
  computeBuyingCosting,
  deriveDateFormat,
  deriveInvoiceFormat,
  deriveProductCodePd,
  formatINR,
  formatMrpHangtagLabel,
  INBOUND_CSV_TEMPLATE,
  parseBuyingSheetRows,
  parseInboundCsvRows,
  type InboundLineItemPayload,
  type PurchaseOrder,
  type PutawaySuggestion,
  type StoreLocation,
  type Supplier,
} from '@repo/supabase/utils'
import { useLocation } from '@/context/LocationContext'
import { SlideOverDrawer } from '@/components/ui/SlideOverDrawer'
import { PurchaseOrdersWorkbench, type LaunchGrnFromAsn } from '@/components/inbound/PurchaseOrdersWorkbench'

interface InboundShelfOption {
  id: string
  location_id: string
  coordinate: string
  barcode: string
  zone_name: string
  zone_type: string
  max_unit_capacity: number
}

interface CatalogVariantOption {
  id: string
  product_id: string
  sku: string
  vendor_sku?: string | null
  size: string
  cost_price?: number | null
  hsn_code?: string | null
  stock: number
  product?: {
    id: string
    title: string
    supplier_id?: string | null
    is_published?: boolean
    material?: string | null
  } | null
}

interface DraftRow extends InboundLineItemPayload {
  rowKey: string
  serial_number: string
  article_code: string
  base_price: number
  discount_percent: number
  purchase_price: number
  transportation_cost: number
  cgst_percent: number
  igst_percent: number
  final_pp: number
  margin_percent: number
  suggested_mrp: number
  final_mrp: number
  barcode_pd: string
  mrp_design: string
  mrp_suffix: string
}

interface InboundShipmentRow {
  id: string
  inbound_number: string
  supplier_id: string
  location_id: string
  supplier_invoice_no: string | null
  notes: string | null
  status: string
  received_at: string
  supplier?: { id: string; name: string; vendor_code: string; gstin: string } | null
  location?: { id: string; code: string; name: string } | null
  items?: Array<{
    id: string
    product_id: string
    variant_id: string
    sku: string
    vendor_sku: string | null
    size: string
    quantity_received: number
    unit_cost: number
    hsn_code: string | null
    tax_rate_percent: number | null
    target_shelf?: { id: string; coordinate: string; barcode: string } | null
    product?: {
      id: string
      title: string
      price: number
      compare_at_price?: number | null
      is_published?: boolean
      is_archived?: boolean
      image_url?: string | null
    } | null
  }>
}

type InboundTab = 'intake' | 'receipts' | 'po' | 'asn'

interface AsnRow {
  id: string
  asn_number: string | null
  inbound_number: string
  purchase_order_id: string | null
  supplier_id: string
  location_id: string
  receiving_mode: string
  asn_status: string
  expected_arrival_at: string | null
  dock_arrived_at: string | null
  carrier_name: string | null
  tracking_number: string | null
  freight_cost: number
  duty_cost: number
  other_landed_cost: number
  created_at: string
  supplier?: { id: string; name: string; vendor_code: string } | null
  location?: { id: string; code: string; name: string } | null
  purchase_order?: { id: string; po_number: string; status: string } | null
  items?: Array<{ id: string; sku: string; size: string; expected_qty: number }>
}

function createBlankRow(
  defaultShelfId?: string,
  defaults?: { discountPercent?: number; marginPercent?: number; cgstPercent?: number; igstPercent?: number; serial?: string }
): DraftRow {
  const disc = defaults?.discountPercent ?? 0
  const mgn = defaults?.marginPercent ?? 70
  const cgst = defaults?.cgstPercent ?? 0
  const igst = defaults?.igstPercent ?? 5
  return {
    rowKey: `row-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    sku: '',
    vendor_sku: '',
    title: '',
    size: 'M',
    color: '',
    quantity: 1,
    unit_cost: 0,
    hsn_code: '62064000',
    tax_rate_percent: cgst + igst,
    target_shelf_id: defaultShelfId || '',
    material: '',
    serial_number: defaults?.serial || '1',
    article_code: 'SK',
    base_price: 0,
    discount_percent: disc,
    purchase_price: 0,
    transportation_cost: 0,
    cgst_percent: cgst,
    igst_percent: igst,
    final_pp: 0,
    margin_percent: mgn,
    suggested_mrp: 0,
    final_mrp: 0,
    barcode_pd: '',
    mrp_design: 'MRP-',
    mrp_suffix: '/-',
  }
}

function InboundPageContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { activeLocationId } = useLocation()

  const initialTabParam = searchParams?.get('tab')
  const [activeTab, setActiveTab] = useState<InboundTab>(
    initialTabParam === 'po'
      ? 'po'
      : initialTabParam === 'receipts'
        ? 'receipts'
        : initialTabParam === 'asn'
          ? 'asn'
          : 'intake'
  )

  useEffect(() => {
    const param = searchParams?.get('tab')
    if (param === 'po' || param === 'receipts' || param === 'intake' || param === 'asn') {
      setActiveTab(param)
    }
  }, [searchParams])

  const switchTab = (tab: InboundTab) => {
    setActiveTab(tab)
    router.replace(`/inbound?tab=${tab}`, { scroll: false })
  }

  // Workspace Data
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const [locations, setLocations] = useState<StoreLocation[]>([])
  const [shelves, setShelves] = useState<InboundShelfOption[]>([])
  const [catalogVariants, setCatalogVariants] = useState<CatalogVariantOption[]>([])
  const [shipments, setShipments] = useState<InboundShipmentRow[]>([])
  const [asns, setAsns] = useState<AsnRow[]>([])
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>([])
  const [isLoading, setIsLoading] = useState(true)

  // ASN Registration & Dock Controls
  const [asnDrawerOpen, setAsnDrawerOpen] = useState(false)
  const [asnMode, setAsnMode] = useState<'po_asn' | 'blind'>('po_asn')
  const [asnPoId, setAsnPoId] = useState('')
  const [asnSupplierId, setAsnSupplierId] = useState('')
  const [asnLocationId, setAsnLocationId] = useState('')
  const [asnCarrier, setAsnCarrier] = useState('')
  const [asnTracking, setAsnTracking] = useState('')
  const [asnEta, setAsnEta] = useState('')
  const [asnFreight, setAsnFreight] = useState('0')
  const [asnDuty, setAsnDuty] = useState('0')
  const [asnOtherCost, setAsnOtherCost] = useState('0')
  const [asnBlindVariantId, setAsnBlindVariantId] = useState('')
  const [asnBlindQty, setAsnBlindQty] = useState('10')
  const [isSavingAsn, setIsSavingAsn] = useState(false)
  const [updatingAsnId, setUpdatingAsnId] = useState<string | null>(null)
  const [launchGrnFromAsn, setLaunchGrnFromAsn] = useState<LaunchGrnFromAsn | null>(null)

  // Intake Form Header
  const [selectedSupplierId, setSelectedSupplierId] = useState('')
  const [receivingLocationId, setReceivingLocationId] = useState('')
  const [defaultShelfId, setDefaultShelfId] = useState('')
  const [supplierInvoiceNo, setSupplierInvoiceNo] = useState('')
  const [supplierIrn, setSupplierIrn] = useState('')
  const [incomingEwbNo, setIncomingEwbNo] = useState('')
  const [orderDate, setOrderDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [invoiceDate, setInvoiceDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [receivingDate, setReceivingDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [isReceived, setIsReceived] = useState(true)
  const [headerTransportCost, setHeaderTransportCost] = useState('0')
  const [pasteSheetOpen, setPasteSheetOpen] = useState(false)
  const [pasteSheetText, setPasteSheetText] = useState('')
  const [showHeaderEchoCols, setShowHeaderEchoCols] = useState(false)
  const [incomingEwbOpen, setIncomingEwbOpen] = useState(false)
  const [incomingEwbDate, setIncomingEwbDate] = useState(() => {
    const d = new Date()
    return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`
  })
  const [incomingEwbs, setIncomingEwbs] = useState<any[]>([])
  const [isSyncingEwb, setIsSyncingEwb] = useState(false)
  const [incomingEwbError, setIncomingEwbError] = useState<string | null>(null)
  const [notes, setNotes] = useState('')
  const [rows, setRows] = useState<DraftRow[]>([createBlankRow()])
  const [isCommitting, setIsCommitting] = useState(false)
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error'
    message: string
    inboundNumber?: string
    newProductsCreated?: number
  } | null>(null)
  const [csvErrors, setCsvErrors] = useState<string[]>([])
  const csvInputRef = useRef<HTMLInputElement>(null)

  // Size-run generator drawer state
  const [sizeRunOpen, setSizeRunOpen] = useState(false)
  const [sizeRunTitle, setSizeRunTitle] = useState('')
  const [sizeRunPrefix, setSizeRunPrefix] = useState('')
  const [sizeRunCost, setSizeRunCost] = useState('1250')
  const [sizeRunQtyPerSize, setSizeRunQtyPerSize] = useState('10')
  const [sizeRunMaterial, setSizeRunMaterial] = useState('')

  // Catalog Restock Picker
  const [restockQuery, setRestockQuery] = useState('')
  const [putawaySuggestions, setPutawaySuggestions] = useState<Record<string, PutawaySuggestion[]>>({})
  const inFlightSuggestionsRef = useRef<Set<string>>(new Set())

  // Receipts Registry Filters & Inline Edit Drawer
  const [receiptSearch, setReceiptSearch] = useState('')
  const [receiptSupplierFilter, setReceiptSupplierFilter] = useState('all')
  const [receiptPublishFilter, setReceiptPublishFilter] = useState<'all' | 'needs_merch' | 'live'>('all')
  const [editingItem, setEditingItem] = useState<{
    id: string
    sku: string
    vendorSku: string
    unitCost: string
    title: string
  } | null>(null)
  const [isSavingEdit, setIsSavingEdit] = useState(false)

  const loadInboundWorkspace = useCallback(async () => {
    setIsLoading(true)
    try {
      const [res, asnRes, poRes] = await Promise.all([
        fetch('/api/admin/inbound', { cache: 'no-store' }),
        fetch('/api/admin/inbound/asn', { cache: 'no-store' }).catch(() => null),
        fetch('/api/admin/purchase-orders', { cache: 'no-store' }).catch(() => null),
      ])
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        throw new Error(json?.error || 'Failed to load inbound workspace')
      }
      const asnJson = asnRes ? await asnRes.json().catch(() => ({})) : {}
      const poJson = poRes ? await poRes.json().catch(() => ({})) : {}

      const sups: Supplier[] = json.suppliers || []
      const locs: StoreLocation[] = json.locations || []
      const shvs: InboundShelfOption[] = json.shelves || []
      setSuppliers(sups)
      setLocations(locs)
      setShelves(shvs)
      setCatalogVariants(json.catalogVariants || [])
      setShipments(json.shipments || [])
      setAsns(Array.isArray(asnJson?.asns) ? asnJson.asns : [])
      setPurchaseOrders(Array.isArray(poJson?.purchaseOrders) ? poJson.purchaseOrders : [])

      setSelectedSupplierId((prev) => prev || sups[0]?.id || '')
      setAsnSupplierId((prev) => prev || sups[0]?.id || '')
      const preferredLoc =
        locs.find((l) => l.id === activeLocationId)?.id || locs[0]?.id || ''
      setReceivingLocationId((prev) => prev || preferredLoc)
      setAsnLocationId((prev) => prev || preferredLoc)
    } catch (err: any) {
      setFeedback({
        type: 'error',
        message: err?.message || 'Unable to load inbound workspace data. Please retry.',
      })
    } finally {
      setIsLoading(false)
    }
  }, [activeLocationId])

  const handleCreateAsn = async (e: React.FormEvent) => {
    e.preventDefault()
    setIsSavingAsn(true)
    setFeedback(null)
    try {
      const payload =
        asnMode === 'po_asn'
          ? {
              receivingMode: 'po_asn',
              purchaseOrderId: asnPoId,
              locationId: asnLocationId || undefined,
              carrierName: asnCarrier || null,
              trackingNumber: asnTracking || null,
              expectedArrivalAt: asnEta ? new Date(asnEta).toISOString() : null,
              freightCost: parseFloat(asnFreight) || 0,
              dutyCost: parseFloat(asnDuty) || 0,
              otherLandedCost: parseFloat(asnOtherCost) || 0,
            }
          : {
              receivingMode: 'blind',
              supplierId: asnSupplierId,
              locationId: asnLocationId,
              carrierName: asnCarrier || null,
              trackingNumber: asnTracking || null,
              expectedArrivalAt: asnEta ? new Date(asnEta).toISOString() : null,
              freightCost: parseFloat(asnFreight) || 0,
              dutyCost: parseFloat(asnDuty) || 0,
              otherLandedCost: parseFloat(asnOtherCost) || 0,
              items: [
                {
                  variantId: asnBlindVariantId,
                  expectedQty: Math.max(1, parseInt(asnBlindQty, 10) || 1),
                },
              ],
            }

      const res = await fetch('/api/admin/inbound/asn', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key':
            typeof crypto !== 'undefined' && crypto.randomUUID
              ? crypto.randomUUID()
              : `${Date.now()}-${Math.random()}`,
        },
        body: JSON.stringify(payload),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        throw new Error(json?.error || 'Failed to register ASN')
      }
      setAsnDrawerOpen(false)
      setFeedback({
        type: 'success',
        message: `Registered ASN ${json.asn?.asn_number || ''} in dock schedule.`,
      })
      await loadInboundWorkspace()
    } catch (err: any) {
      setFeedback({
        type: 'error',
        message: err?.message || 'ASN registration failed',
      })
    } finally {
      setIsSavingAsn(false)
    }
  }

  const handleUpdateAsnStatus = async (asnId: string, asnStatus: string) => {
    setUpdatingAsnId(asnId)
    try {
      const res = await fetch('/api/admin/inbound/asn', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: asnId, asnStatus }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        throw new Error(json?.error || 'Failed to update ASN status')
      }
      await loadInboundWorkspace()
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'ASN status update failed' })
    } finally {
      setUpdatingAsnId(null)
    }
  }

  useEffect(() => {
    loadInboundWorkspace()
  }, [loadInboundWorkspace])

  const locationShelves = useMemo(
    () => shelves.filter((s) => s.location_id === receivingLocationId),
    [shelves, receivingLocationId]
  )

  useEffect(() => {
    if (locationShelves.length === 0) {
      setDefaultShelfId('')
      return
    }
    if (!locationShelves.some((s) => s.id === defaultShelfId)) {
      const preferred =
        locationShelves.find((s) => s.zone_type === 'receiving_dock' || s.zone_type === 'bulk_storage') ||
        locationShelves[0]!
      setDefaultShelfId(preferred.id)
    }
  }, [locationShelves, defaultShelfId])

  const variantBySku = useMemo(() => {
    const map = new Map<string, CatalogVariantOption>()
    for (const v of catalogVariants) {
      map.set(v.sku.trim().toUpperCase(), v)
    }
    return map
  }, [catalogVariants])

  const fetchPutawaySuggestion = useCallback(
    async (locationId: string, variantId: string, quantity: number) => {
      if (!locationId || !variantId) return
      const key = `${locationId}:${variantId}`
      if (inFlightSuggestionsRef.current.has(key)) return
      inFlightSuggestionsRef.current.add(key)
      try {
        const res = await fetch(
          `/api/admin/shelves/suggest-putaway?locationId=${encodeURIComponent(locationId)}&variantId=${encodeURIComponent(variantId)}&quantity=${Math.max(1, quantity)}`,
          { cache: 'no-store' }
        )
        const json = await res.json().catch(() => ({}))
        if (res.ok && json?.success && Array.isArray(json.suggestions)) {
          setPutawaySuggestions((prev) => ({ ...prev, [key]: json.suggestions }))
        }
      } finally {
        inFlightSuggestionsRef.current.delete(key)
      }
    },
    []
  )

  useEffect(() => {
    if (!receivingLocationId) return
    for (const r of rows) {
      const skuKey = r.sku.trim().toUpperCase()
      if (!skuKey) continue
      const matched = variantBySku.get(skuKey)
      if (!matched?.id) continue
      const cacheKey = `${receivingLocationId}:${matched.id}`
      if (putawaySuggestions[cacheKey] === undefined) {
        void fetchPutawaySuggestion(receivingLocationId, matched.id, r.quantity || 1)
      }
    }
  }, [receivingLocationId, rows, variantBySku, putawaySuggestions, fetchPutawaySuggestion])

  const filteredRestockVariants = useMemo(() => {
    const q = restockQuery.trim().toLowerCase()
    if (!q) return []
    return catalogVariants
      .filter(
        (v) =>
          v.sku.toLowerCase().includes(q) ||
          (v.vendor_sku && v.vendor_sku.toLowerCase().includes(q)) ||
          (v.product?.title && v.product.title.toLowerCase().includes(q))
      )
      .slice(0, 8)
  }, [catalogVariants, restockQuery])

  const updateRow = (rowKey: string, patch: Partial<DraftRow>) => {
    setRows((prev) =>
      prev.map((r) => {
        if (r.rowKey !== rowKey) return r
        const next = { ...r, ...patch }
        const costingKeys = [
          'base_price',
          'discount_percent',
          'transportation_cost',
          'cgst_percent',
          'igst_percent',
          'margin_percent',
        ]
        if (costingKeys.some((k) => k in patch)) {
          const calc = computeBuyingCosting({
            basePrice: next.base_price,
            discountPercent: next.discount_percent,
            transportCost: next.transportation_cost,
            cgstPercent: next.cgst_percent,
            igstPercent: next.igst_percent,
            marginPercent: next.margin_percent,
          })
          next.purchase_price = calc.pp
          next.final_pp = calc.finalPp
          next.unit_cost = calc.finalPp
          next.suggested_mrp = calc.suggestedMrp
          if (!('final_mrp' in patch) && (r.final_mrp === 0 || r.final_mrp === r.suggested_mrp)) {
            next.final_mrp = calc.suggestedMrp
          }
          next.tax_rate_percent = (Number(next.cgst_percent) || 0) + (Number(next.igst_percent) || 0)
        }
        return next
      })
    )
  }

  const removeRow = (rowKey: string) => {
    setRows((prev) => (prev.length > 1 ? prev.filter((r) => r.rowKey !== rowKey) : prev))
  }

  const duplicateRow = (rowKey: string) => {
    setRows((prev) => {
      const idx = prev.findIndex((r) => r.rowKey === rowKey)
      if (idx === -1) return prev
      const src = prev[idx]!
      const nextSerial = String(prev.length + 1)
      const clone: DraftRow = {
        ...src,
        rowKey: `dup-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        serial_number: nextSerial,
        barcode_pd: '',
        sku: src.sku ? `${src.sku}-COPY` : '',
      }
      const next = [...prev]
      next.splice(idx + 1, 0, clone)
      return next
    })
  }

  const addExistingRestockRow = (v: CatalogVariantOption) => {
    const cost = Number(v.cost_price) || 0
    const newRow: DraftRow = {
      ...createBlankRow(defaultShelfId),
      rowKey: `restock-${v.id}-${Date.now()}`,
      sku: v.sku,
      vendor_sku: v.vendor_sku || '',
      title: v.product?.title || v.sku,
      size: v.size || 'OS',
      quantity: 10,
      unit_cost: cost,
      base_price: cost,
      purchase_price: cost,
      final_pp: cost,
      hsn_code: v.hsn_code || '62064000',
      material: v.product?.material || '',
    }
    setRows((prev) => {
      const hasOnlyEmptyPlaceholder =
        prev.length === 1 && !prev[0]!.sku.trim() && !prev[0]!.title.trim()
      return hasOnlyEmptyPlaceholder ? [newRow] : [...prev, newRow]
    })
    setRestockQuery('')
  }

  const handleGenerateSizeRun = () => {
    const title = sizeRunTitle.trim()
    const prefix = sizeRunPrefix.trim().toUpperCase()
    if (!title || !prefix) return
    const qty = Math.max(1, parseInt(sizeRunQtyPerSize, 10) || 10)
    const cost = Math.max(0, parseFloat(sizeRunCost) || 0)
    const sizes = ['S', 'M', 'L', 'XL']
    const activeSup = suppliers.find((s) => s.id === selectedSupplierId) as any
    const disc = Number(activeSup?.default_discount_percent ?? 0)
    const mgn = Number(activeSup?.default_margin_percent ?? 70)
    const isCgst = activeSup?.tax_regime === 'cgst_sgst'
    const cgst = isCgst ? 2.5 : 0
    const igst = isCgst ? 0 : 5
    const calc = computeBuyingCosting({
      basePrice: cost,
      discountPercent: disc,
      transportCost: 0,
      cgstPercent: cgst,
      igstPercent: igst,
      marginPercent: mgn,
    })
    const generated: DraftRow[] = sizes.map((sz, i) => ({
      ...createBlankRow(defaultShelfId, {
        serial: String(i + 1),
        discountPercent: disc,
        marginPercent: mgn,
        cgstPercent: cgst,
        igstPercent: igst,
      }),
      rowKey: `sr-${prefix}-${sz}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      sku: `${prefix}-${sz}`,
      title,
      size: sz,
      quantity: qty,
      unit_cost: calc.finalPp,
      base_price: cost,
      purchase_price: calc.pp,
      final_pp: calc.finalPp,
      suggested_mrp: calc.suggestedMrp,
      final_mrp: calc.suggestedMrp,
      material: sizeRunMaterial.trim(),
    }))
    setRows((prev) => {
      const hasOnlyEmptyPlaceholder =
        prev.length === 1 && !prev[0]!.sku.trim() && !prev[0]!.title.trim()
      return hasOnlyEmptyPlaceholder ? generated : [...prev, ...generated]
    })
    setSizeRunOpen(false)
    setSizeRunTitle('')
    setSizeRunPrefix('')
    setSizeRunMaterial('')
  }

  const handlePasteBuyingSheet = () => {
    const parsed = parseBuyingSheetRows(pasteSheetText)
    if (parsed.length === 0) {
      setFeedback({ type: 'error', message: 'No valid buying sheet rows detected.' })
      return
    }
    const first = parsed[0]!
    if (first.orderDate) setOrderDate(first.orderDate)
    if (first.invoiceDate) setInvoiceDate(first.invoiceDate)
    if (first.receivingDate) setReceivingDate(first.receivingDate)
    if (first.invoiceNumber) setSupplierInvoiceNo(first.invoiceNumber)
    if (first.receiving !== undefined) setIsReceived(first.receiving)
    if (first.partyCode) {
      const matchedSup = suppliers.find(
        (s) => s.vendor_code.toLowerCase() === first.partyCode!.toLowerCase()
      )
      if (matchedSup) setSelectedSupplierId(matchedSup.id)
    }

    const mapped: DraftRow[] = parsed.map((p, idx) => {
      const calc = computeBuyingCosting({
        basePrice: p.basePrice,
        discountPercent: p.discountPercent,
        transportCost: p.transportCost,
        cgstPercent: p.cgstPercent,
        igstPercent: p.igstPercent,
        marginPercent: p.marginPercent,
      })
      const cleanItemCode = p.purchaseItemCode.replace(/[^a-zA-Z0-9-]/g, '').toUpperCase()
      return {
        ...createBlankRow(defaultShelfId),
        rowKey: `paste-${Date.now()}-${idx}`,
        sku: p.barcode || `${cleanItemCode}-${p.size}`,
        vendor_sku: p.purchaseItemCode,
        title: `${p.article} ${p.purchaseItemCode}`.trim(),
        size: p.size,
        color: p.color,
        quantity: p.quantity,
        unit_cost: calc.finalPp,
        hsn_code: p.hsnCode || '62064000',
        tax_rate_percent: p.cgstPercent + p.igstPercent,
        serial_number: p.serialNumber,
        article_code: p.article,
        base_price: p.basePrice,
        discount_percent: p.discountPercent,
        purchase_price: calc.pp,
        transportation_cost: p.transportCost,
        cgst_percent: p.cgstPercent,
        igst_percent: p.igstPercent,
        final_pp: calc.finalPp,
        margin_percent: p.marginPercent,
        suggested_mrp: calc.suggestedMrp,
        final_mrp: p.finalMrp || calc.suggestedMrp,
        barcode_pd: p.barcode,
      }
    })

    setRows((prev) => {
      const hasOnlyEmptyPlaceholder =
        prev.length === 1 && !prev[0]!.sku.trim() && !prev[0]!.title.trim()
      return hasOnlyEmptyPlaceholder ? mapped : [...prev, ...mapped]
    })
    setPasteSheetOpen(false)
    setPasteSheetText('')
    setFeedback({ type: 'success', message: `Imported ${mapped.length} buying-sheet row(s) with full costing.` })
  }

  const handleDownloadCsvTemplate = () => {
    const blob = new Blob([INBOUND_CSV_TEMPLATE], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'atelier-vendor-inbound-template.csv'
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  }

  const handleCsvUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return

    const text = await file.text()
    const parsed = parseInboundCsvRows(text)
    setCsvErrors(parsed.errors)

    if (parsed.items.length > 0) {
      const mapped: DraftRow[] = parsed.items.map((item, i) => ({
        ...createBlankRow(defaultShelfId, { serial: String(i + 1) }),
        ...item,
        base_price: item.unit_cost,
        purchase_price: item.unit_cost,
        final_pp: item.unit_cost,
        rowKey: `csv-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
        target_shelf_id: defaultShelfId,
      }))
      setRows((prev) => {
        const hasOnlyEmptyPlaceholder =
          prev.length === 1 && !prev[0]!.sku.trim() && !prev[0]!.title.trim()
        return hasOnlyEmptyPlaceholder ? mapped : [...prev, ...mapped]
      })
      setFeedback({
        type: 'success',
        message: `Imported ${mapped.length} vendor SKU row(s) from CSV${
          parsed.errors.length > 0 ? ` (${parsed.errors.length} row warnings)` : ''
        }. Review shelf assignments and commit receipt.`,
      })
    } else if (parsed.errors.length > 0) {
      setFeedback({ type: 'error', message: parsed.errors[0]! })
    }
  }

  const totals = useMemo(() => {
    const validRows = rows.filter((r) => r.sku.trim() && Number(r.quantity) > 0)
    const totalUnits = validRows.reduce((s, r) => s + (Number(r.quantity) || 0), 0)
    const totalCost = validRows.reduce(
      (s, r) => s + (Number(r.quantity) || 0) * (Number(r.unit_cost) || 0),
      0
    )
    return { skuCount: validRows.length, totalUnits, totalCost }
  }, [rows])

  const handleSyncIncomingEwbs = async () => {
    const loc = locations.find((l) => l.id === receivingLocationId) || locations[0]
    const gstin = String((loc as any)?.gstin || '').trim().toUpperCase()
    if (!gstin) {
      setIncomingEwbError('Selected receiving hub has no GSTIN configured.')
      return
    }
    setIsSyncingEwb(true)
    setIncomingEwbError(null)
    try {
      const res = await fetch('/api/admin/gst/incoming-ewb', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'sync', gstin, date: incomingEwbDate }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        setIncomingEwbError(json.error || 'Failed to sync incoming E-Way Bills')
        return
      }
      setIncomingEwbs(Array.isArray(json.ewaybills) ? json.ewaybills : [])
    } finally {
      setIsSyncingEwb(false)
    }
  }

  const handleIncomingEwbCreateAsn = async (ewb: any) => {
    if (!receivingLocationId) return
    setIsSyncingEwb(true)
    setIncomingEwbError(null)
    try {
      const res = await fetch('/api/admin/gst/incoming-ewb', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_asn',
          locationId: receivingLocationId,
          supplierGstin: String(ewb.genGstin || ''),
          ewaybillNo: String(ewb.ewbNo || ''),
          docNo: ewb.docNo || undefined,
          docDate: ewb.docDate || undefined,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        setIncomingEwbError(json.error || 'Could not pre-fill ASN from EWB')
        return
      }
      setFeedback({ type: 'success', message: `Draft ASN created from incoming EWB #${ewb.ewbNo}.` })
      setIncomingEwbOpen(false)
      await loadInboundWorkspace()
    } finally {
      setIsSyncingEwb(false)
    }
  }

  const handleRejectIncomingEwb = async (ewb: any) => {
    const loc = locations.find((l) => l.id === receivingLocationId) || locations[0]
    const gstin = String((loc as any)?.gstin || '').trim().toUpperCase()
    if (!gstin) return
    setIsSyncingEwb(true)
    setIncomingEwbError(null)
    try {
      const res = await fetch('/api/admin/gst/incoming-ewb', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reject', gstin, ewaybillNo: String(ewb.ewbNo) }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        setIncomingEwbError(json.error || 'Reject failed')
        return
      }
      setIncomingEwbs((prev) => prev.filter((item) => String(item.ewbNo) !== String(ewb.ewbNo)))
      setFeedback({ type: 'success', message: `Incoming EWB #${ewb.ewbNo} rejected on NIC portal.` })
    } finally {
      setIsSyncingEwb(false)
    }
  }

  const handleCommitReceipt = async () => {
    const validRows = rows.filter((r) => r.sku.trim() && Number(r.quantity) > 0)
    if (!selectedSupplierId) {
      setFeedback({ type: 'error', message: 'Select a Vendor / Supplier first.' })
      return
    }
    if (!receivingLocationId) {
      setFeedback({ type: 'error', message: 'Select a Receiving Hub / Location.' })
      return
    }
    if (validRows.length === 0) {
      setFeedback({
        type: 'error',
        message: 'Add at least one valid SKU line item with quantity > 0.',
      })
      return
    }

    setIsCommitting(true)
    setFeedback(null)
    try {
      const res = await fetch('/api/admin/inbound', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          supplierId: selectedSupplierId,
          locationId: receivingLocationId,
          defaultShelfId: defaultShelfId || null,
          supplierInvoiceNo: supplierInvoiceNo.trim() || null,
          supplierIrn: supplierIrn.trim() || null,
          incomingEwbNo: incomingEwbNo.trim() || null,
          notes: notes.trim() || null,
          orderDate: orderDate || null,
          invoiceDate: invoiceDate || null,
          receivingDate: receivingDate || null,
          isReceived,
          transportationCost: parseFloat(headerTransportCost) || 0,
          items: validRows.map(({ rowKey: _rk, ...rest }) => ({
            ...rest,
            mrp_final_label: rest.final_mrp > 0 ? formatMrpHangtagLabel(rest.final_mrp, rest.mrp_design, rest.mrp_suffix) : null,
          })),
        }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to commit inbound receipt')
      }

      const bridgeNote = json.purchaseTaxInvoiceId
        ? ` · Purchase Tax Invoice logged (${json.effectiveTaxRegime === 'cgst_sgst' ? 'CGST+SGST' : 'IGST'}, ITC: ${json.itcEligibility})`
        : ''
      const warningNote = json.taxBridgeWarning ? ` · Notice: ${json.taxBridgeWarning}` : ''
      setFeedback({
        type: 'success',
        inboundNumber: json.inboundNumber,
        newProductsCreated: json.newProductsCreated,
        message: `Receipt ${json.inboundNumber} committed: ${json.totalUnits} units put away into warehouse stock (${
          json.newProductsCreated || 0
        } new staged item(s) sent to Storefront Inventory for media & pricing).${bridgeNote}${warningNote}`,
      })
      setSupplierInvoiceNo('')
      setSupplierIrn('')
      setIncomingEwbNo('')
      setNotes('')
      setCsvErrors([])
      setRows([createBlankRow(defaultShelfId)])
      await loadInboundWorkspace()
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Inbound commit failed' })
    } finally {
      setIsCommitting(false)
    }
  }

  const filteredShipments = useMemo(() => {
    const q = receiptSearch.trim().toLowerCase()
    return shipments.filter((sh) => {
      if (receiptSupplierFilter !== 'all' && sh.supplier_id !== receiptSupplierFilter) {
        return false
      }
      const items = sh.items || []
      if (receiptPublishFilter === 'needs_merch') {
        if (!items.some((it) => !it.product?.is_published)) return false
      } else if (receiptPublishFilter === 'live') {
        if (!items.some((it) => it.product?.is_published)) return false
      }
      if (!q) return true
      return (
        sh.inbound_number.toLowerCase().includes(q) ||
        (sh.supplier_invoice_no && sh.supplier_invoice_no.toLowerCase().includes(q)) ||
        (sh.supplier?.name && sh.supplier.name.toLowerCase().includes(q)) ||
        items.some(
          (it) =>
            it.sku.toLowerCase().includes(q) ||
            (it.vendor_sku && it.vendor_sku.toLowerCase().includes(q)) ||
            (it.product?.title && it.product.title.toLowerCase().includes(q))
        )
      )
    })
  }, [shipments, receiptSearch, receiptSupplierFilter, receiptPublishFilter])

  const handleSaveEditedInboundItem = async () => {
    if (!editingItem) return
    setIsSavingEdit(true)
    try {
      const res = await fetch(`/api/admin/inbound/${editingItem.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetType: 'item',
          sku: editingItem.sku,
          vendorSku: editingItem.vendorSku,
          unitCost: parseFloat(editingItem.unitCost) || 0,
        }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Update failed')
      }
      setEditingItem(null)
      await loadInboundWorkspace()
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Failed to update inbound line item' })
    } finally {
      setIsSavingEdit(false)
    }
  }

  return (
    <div className="space-y-5 max-w-[1600px] mx-auto pb-16">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-chrome-800 pb-4">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold text-zinc-100 flex items-center gap-2">
            <PackageCheck className="w-5 h-5 text-emerald-500 shrink-0" />
            <span>Inbound &amp; Vendor Intake Desk</span>
          </h1>
          <p className="text-xs text-zinc-400 mt-1">
            Ingest vendor deliveries by Supplier ID, SKU &amp; unit cost (WAC). New garments stage privately until published in Storefront Inventory.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setIncomingEwbOpen(true)}
            className="min-h-[34px] px-3 py-1.5 rounded-md text-xs font-medium bg-chrome-900 text-zinc-200 border border-chrome-800 hover:bg-chrome-850 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5 text-zinc-400" />
            <span>Sync Incoming EWBs</span>
          </button>
          <Link
            href="/suppliers"
            className="min-h-[34px] px-3 py-1.5 rounded-md text-xs font-medium bg-chrome-900 text-zinc-200 border border-chrome-800 hover:bg-chrome-850 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
          >
            <Building2 className="w-3.5 h-3.5 text-zinc-400" />
            <span>Suppliers</span>
          </Link>
          <Link
            href="/storefront-inventory?tab=inbound"
            className="min-h-[34px] px-3 py-1.5 rounded-md text-xs font-medium bg-chrome-900 text-zinc-200 border border-chrome-800 hover:bg-chrome-850 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5 text-emerald-500" />
            <span>Storefront Queue</span>
          </Link>
          <button
            type="button"
            onClick={loadInboundWorkspace}
            className="min-h-[34px] px-3 py-1.5 rounded-md text-xs font-medium bg-chrome-900 text-zinc-200 border border-chrome-800 hover:bg-chrome-850 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Mode Tabs */}
      <div className="flex items-center gap-1 border-b border-chrome-800 overflow-x-auto">
        {[
          { id: 'intake' as const, label: 'Vendor Direct Intake', icon: Plus },
          {
            id: 'asn' as const,
            label: `ASN Dock Schedule (${asns.filter((a) => a.asn_status !== 'putaway_complete' && a.asn_status !== 'cancelled').length})`,
            icon: Warehouse,
          },
          {
            id: 'receipts' as const,
            label: `Inbound Receipts (${shipments.length})`,
            icon: Layers,
          },
          { id: 'po' as const, label: 'Purchase Orders & Split-GRN', icon: ClipboardList },
        ].map((t) => {
          const Icon = t.icon
          const active = activeTab === t.id
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => switchTab(t.id)}
              className={`whitespace-nowrap shrink-0 -mb-px px-3.5 py-2.5 text-xs flex items-center gap-2 border-b-2 transition-colors ${
                active
                  ? 'border-emerald-500 text-zinc-100 font-semibold'
                  : 'border-transparent text-zinc-400 hover:text-zinc-100 hover:border-chrome-700'
              }`}
            >
              <Icon className={`w-3.5 h-3.5 ${active ? 'text-emerald-500' : ''}`} />
              <span>{t.label}</span>
            </button>
          )
        })}
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`p-3 border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
            feedback.type === 'success'
              ? 'bg-emerald-950/30 border-emerald-700/70 text-emerald-300'
              : 'bg-rose-950/30 border-rose-700/70 text-rose-300'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{feedback.message}</span>
          </div>
          {feedback.type === 'success' && (
            <Link
              href="/storefront-inventory/new"
              className="px-2.5 py-1 bg-emerald-700 hover:bg-emerald-600 text-white text-2xs font-semibold inline-flex items-center gap-1 shrink-0"
            >
              <span>List on Storefront</span>
              <ArrowRight className="w-3 h-3" />
            </Link>
          )}
        </div>
      )}

      {/* TAB 1: VENDOR DIRECT INTAKE */}
      {activeTab === 'intake' && (
        <div className="space-y-4">
          {/* Header Metadata Card */}
          <div className="bg-chrome-900 border border-chrome-800 p-4 grid grid-cols-1 md:grid-cols-4 gap-3">
            <div className="space-y-1">
              <label className="text-3xs uppercase text-zinc-400 font-semibold block">
                Party Name & Code *
              </label>
              <select
                value={selectedSupplierId}
                onChange={(e) => {
                  const id = e.target.value
                  setSelectedSupplierId(id)
                  const sup = suppliers.find((s) => s.id === id) as any
                  if (sup) {
                    const disc = Number(sup.default_discount_percent ?? 0)
                    const mgn = Number(sup.default_margin_percent ?? 70)
                    const isCgst = sup.tax_regime === 'cgst_sgst'
                    setRows((prev) =>
                      prev.map((row) => {
                        const cgst = isCgst ? 2.5 : 0
                        const igst = isCgst ? 0 : 5
                        const calc = computeBuyingCosting({
                          basePrice: row.base_price,
                          discountPercent: disc,
                          transportCost: row.transportation_cost,
                          cgstPercent: cgst,
                          igstPercent: igst,
                          marginPercent: mgn,
                        })
                        return {
                          ...row,
                          discount_percent: disc,
                          margin_percent: mgn,
                          cgst_percent: cgst,
                          igst_percent: igst,
                          purchase_price: calc.pp,
                          final_pp: calc.finalPp,
                          unit_cost: calc.finalPp,
                          suggested_mrp: calc.suggestedMrp,
                          final_mrp: row.final_mrp || calc.suggestedMrp,
                        }
                      })
                    )
                  }
                }}
                className="w-full h-8 bg-chrome-950 border border-chrome-800 px-2.5 text-xs text-zinc-100 focus:outline-none focus:border-emerald-500"
              >
                {suppliers.length === 0 && <option value="">No active suppliers</option>}
                {suppliers.map((sup) => (
                  <option key={sup.id} value={sup.id}>
                    {sup.name} [{sup.vendor_code}]
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-3xs uppercase text-zinc-400 font-semibold block">
                Receiving Hub / Location *
              </label>
              <select
                value={receivingLocationId}
                onChange={(e) => setReceivingLocationId(e.target.value)}
                className="w-full h-8 bg-chrome-950 border border-chrome-800 px-2.5 text-xs text-zinc-100 focus:outline-none focus:border-emerald-500"
              >
                {locations.map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.code} — {loc.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-3xs uppercase text-zinc-400 font-semibold block">
                Default Shelf Bin
              </label>
              <select
                value={defaultShelfId}
                onChange={(e) => setDefaultShelfId(e.target.value)}
                className="w-full h-8 bg-chrome-950 border border-chrome-800 px-2.5 text-xs text-zinc-100 focus:outline-none focus:border-emerald-500"
              >
                {locationShelves.length === 0 && (
                  <option value="">No sellable shelves configured</option>
                )}
                {locationShelves.map((sh) => (
                  <option key={sh.id} value={sh.id}>
                    {sh.coordinate} ({sh.zone_name})
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-3xs uppercase text-zinc-400 font-semibold block">
                Invoice Number *
              </label>
              <input
                type="text"
                value={supplierInvoiceNo}
                onChange={(e) => setSupplierInvoiceNo(e.target.value)}
                placeholder="e.g. MN/PI-003377"
                className="w-full h-8 bg-chrome-950 border border-chrome-800 px-2.5 text-xs text-zinc-100 placeholder-zinc-600 focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div className="space-y-1">
              <label className="text-3xs uppercase text-zinc-400 font-semibold block">
                Order Date
              </label>
              <input
                type="date"
                value={orderDate}
                onChange={(e) => setOrderDate(e.target.value)}
                className="w-full h-8 bg-chrome-950 border border-chrome-800 px-2 text-xs text-zinc-100"
              />
            </div>

            <div className="space-y-1">
              <label className="text-3xs uppercase text-zinc-400 font-semibold block">
                Invoice Date
              </label>
              <input
                type="date"
                value={invoiceDate}
                onChange={(e) => setInvoiceDate(e.target.value)}
                className="w-full h-8 bg-chrome-950 border border-chrome-800 px-2 text-xs text-zinc-100"
              />
            </div>

            <div className="space-y-1">
              <label className="text-3xs uppercase text-zinc-400 font-semibold block">
                Receiving (Yes / No) & Date
              </label>
              <div className="flex gap-1.5">
                <select
                  value={isReceived ? 'yes' : 'no'}
                  onChange={(e) => setIsReceived(e.target.value === 'yes')}
                  className="w-20 h-8 bg-chrome-950 border border-chrome-800 px-2 text-xs text-zinc-100"
                >
                  <option value="yes">Yes</option>
                  <option value="no">No</option>
                </select>
                <input
                  type="date"
                  value={receivingDate}
                  onChange={(e) => setReceivingDate(e.target.value)}
                  className="flex-1 h-8 bg-chrome-950 border border-chrome-800 px-2 text-xs text-zinc-100"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-3xs uppercase text-zinc-400 font-semibold block">
                Derived Inv / Date Format
              </label>
              <div className="h-8 bg-chrome-950 border border-chrome-800 px-2.5 flex items-center justify-between text-xs font-mono">
                <span className="text-cyan-300">Inv: {deriveInvoiceFormat(supplierInvoiceNo)}</span>
                <span className="text-emerald-300">Dt: {deriveDateFormat(invoiceDate)}</span>
              </div>
            </div>

            <div className="md:col-span-2 space-y-1">
              <label className="text-3xs uppercase text-zinc-400 font-semibold block">
                Supplier IRN (64-char hex)
                {(() => {
                  const sup = suppliers.find((s) => s.id === selectedSupplierId) as any
                  if (sup?.einvoice_enabled) {
                    return <span className="ml-2 text-amber-400">E-Inv Required</span>
                  }
                  return null
                })()}
              </label>
              <input
                type="text"
                value={supplierIrn}
                onChange={(e) => setSupplierIrn(e.target.value.trim().toLowerCase())}
                maxLength={64}
                placeholder="64-char hex IRN from supplier B2B tax invoice (validated locally)"
                className="w-full h-8 bg-chrome-950 border border-chrome-800 px-2.5 text-xs text-zinc-100 placeholder-zinc-600 font-mono focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div className="md:col-span-2 space-y-1">
              <label className="text-3xs uppercase text-zinc-400 font-semibold block">
                Incoming E-Way Bill No. (Optional)
              </label>
              <input
                type="text"
                value={incomingEwbNo}
                onChange={(e) => setIncomingEwbNo(e.target.value.trim())}
                maxLength={32}
                placeholder="12-digit EWB No. raised by supplier"
                className="w-full h-8 bg-chrome-950 border border-chrome-800 px-2.5 text-xs text-zinc-100 placeholder-zinc-600 font-mono focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div className="md:col-span-4 space-y-1">
              <label className="text-3xs uppercase text-zinc-400 font-semibold block">
                Batch Remarks (Optional)
              </label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Delivery dock QC notes, season drop tag, or transport reference..."
                className="w-full h-8 bg-chrome-950 border border-chrome-800 px-2.5 text-xs text-zinc-100 placeholder-zinc-600 focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          {/* Manifest Toolbar: Restock Search, Size Run & Bulk CSV Upload */}
          <div className="bg-chrome-900 border border-chrome-800 p-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-2.5" />
              <input
                type="text"
                value={restockQuery}
                onChange={(e) => setRestockQuery(e.target.value)}
                placeholder="Quick restock: search existing SKU, vendor SKU, or garment..."
                className="w-full h-8 bg-chrome-950 border border-chrome-800 pl-8 pr-3 text-xs text-zinc-100 placeholder-zinc-500 focus:outline-none focus:border-emerald-500"
              />
              {filteredRestockVariants.length > 0 && (
                <div className="absolute left-0 right-0 top-9 z-30 bg-chrome-900 border border-chrome-750 shadow-2xl divide-y divide-chrome-800 max-h-60 overflow-y-auto">
                  {filteredRestockVariants.map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => addExistingRestockRow(v)}
                      className="w-full text-left px-3 py-2 hover:bg-chrome-850 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="text-zinc-100 font-semibold truncate">
                          {v.product?.title || v.sku}
                        </div>
                        <div className="text-3xs text-zinc-400">
                          SKU: {v.sku} &middot; Size {v.size} &middot; Stock: {v.stock}
                        </div>
                      </div>
                      <span className="text-2xs text-emerald-400 shrink-0">
                        Cost: {formatINR(Number(v.cost_price) || 0)}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={csvInputRef}
                type="file"
                accept=".csv,text/csv"
                onChange={handleCsvUpload}
                className="hidden"
              />
              <button
                type="button"
                onClick={handleDownloadCsvTemplate}
                className="min-h-[34px] px-3 py-1.5 rounded-md text-xs font-medium bg-chrome-950 border border-chrome-800 text-zinc-200 hover:bg-chrome-850 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
              >
                <Download className="w-3.5 h-3.5 text-zinc-400" />
                <span>CSV Template</span>
              </button>
              <button
                type="button"
                onClick={() => csvInputRef.current?.click()}
                className="min-h-[34px] px-3 py-1.5 rounded-md text-xs font-medium bg-chrome-950 border border-chrome-800 text-zinc-200 hover:bg-chrome-850 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
              >
                <Upload className="w-3.5 h-3.5 text-zinc-400" />
                <span>Bulk CSV Import</span>
              </button>
              <button
                type="button"
                onClick={() => setPasteSheetOpen(true)}
                className="min-h-[34px] px-3 py-1.5 rounded-md text-xs font-medium bg-chrome-950 border border-chrome-800 text-zinc-200 hover:bg-chrome-850 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
              >
                <ClipboardList className="w-3.5 h-3.5 text-zinc-400" />
                <span>Paste Buying Sheet</span>
              </button>
              <button
                type="button"
                onClick={() => setSizeRunOpen(true)}
                className="min-h-[34px] px-3 py-1.5 rounded-md text-xs font-medium bg-chrome-950 border border-chrome-800 text-zinc-200 hover:bg-chrome-850 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
              >
                <Layers className="w-3.5 h-3.5 text-zinc-400" />
                <span>Size Run (S–XL)</span>
              </button>
              <button
                type="button"
                onClick={() => setRows((prev) => [...prev, createBlankRow(defaultShelfId)])}
                className="min-h-[34px] px-3.5 py-1.5 rounded-md text-xs font-semibold bg-zinc-100 hover:bg-white text-zinc-950 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Row</span>
              </button>
            </div>
          </div>

          {csvErrors.length > 0 && (
            <div className="p-2.5 bg-amber-950/30 border border-amber-700/60 text-amber-300 text-2xs space-y-1">
              <div className="font-semibold">CSV Import Warnings ({csvErrors.length}):</div>
              <ul className="list-disc pl-4 space-y-0.5 max-h-24 overflow-y-auto">
                {csvErrors.map((err, i) => (
                  <li key={i}>{err}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Manifest Entry Grid (Excel-Grade 31-Column Retail Buying Sheet) */}
          {(() => {
            const activeSup = suppliers.find((s) => s.id === selectedSupplierId)
            const partyCode = activeSup?.vendor_code || ''
            const partyName = activeSup?.name || ''
            const invFmt = deriveInvoiceFormat(supplierInvoiceNo)
            const dtFmt = deriveDateFormat(invoiceDate)
            const totalQty = rows.reduce((s, r) => s + (Number(r.quantity) || 0), 0)
            const totalPp = rows.reduce((s, r) => s + (Number(r.quantity) || 0) * (Number(r.purchase_price) || 0), 0)
            const totalFinalPp = rows.reduce((s, r) => s + (Number(r.quantity) || 0) * (Number(r.final_pp) || 0), 0)
            const totalMrp = rows.reduce(
              (s, r) => s + (Number(r.quantity) || 0) * (Number(r.final_mrp || r.suggested_mrp) || 0),
              0
            )
            const cellInputCls =
              'h-7 bg-transparent border border-transparent hover:border-chrome-750 focus:bg-chrome-950 focus:border-emerald-500 focus:outline-none px-1.5 text-2xs text-zinc-100 rounded-[2px] transition-colors'

            return (
              <div className="bg-chrome-900 border border-chrome-800 overflow-hidden">
                {/* Sheet Context & Column View Toggle Bar */}
                <div className="px-3 py-2 bg-chrome-950 border-b border-chrome-800 flex flex-wrap items-center justify-between gap-2 text-2xs">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span id="buying-sheet-caption" className="font-semibold uppercase tracking-wider text-zinc-200">
                      Buying Sheet Grid
                    </span>
                    <span className="px-1.5 py-0.5 bg-chrome-900 border border-chrome-800 text-3xs font-mono text-zinc-300">
                      {rows.length} row{rows.length === 1 ? '' : 's'}
                    </span>
                    {!showHeaderEchoCols && (
                      <div className="flex flex-wrap items-center gap-1.5 text-3xs text-zinc-400">
                        <span className="text-zinc-500">·</span>
                        <span className={partyCode ? 'font-mono font-semibold text-cyan-300' : 'italic text-amber-400'}>
                          {partyCode ? `${partyName} [${partyCode}]` : 'Select Supplier'}
                        </span>
                        <span className="text-zinc-500">·</span>
                        <span className="font-mono">Inv: {supplierInvoiceNo || 'Unset'}</span>
                        <span className="text-zinc-500">·</span>
                        <span className="font-mono tabular-nums">{invoiceDate}</span>
                        <span className="text-zinc-500">·</span>
                        <span className={isReceived ? 'text-emerald-400 font-semibold' : 'text-amber-400'}>
                          {isReceived ? 'Recv: Yes' : 'Recv: No'}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setShowHeaderEchoCols((v) => !v)}
                      aria-pressed={showHeaderEchoCols}
                      className={`h-6 px-2 text-3xs border flex items-center gap-1 transition-colors ${
                        showHeaderEchoCols
                          ? 'bg-cyan-950/50 border-cyan-700/70 text-cyan-300 font-semibold'
                          : 'bg-chrome-900 border-chrome-800 text-zinc-400 hover:text-zinc-200'
                      }`}
                      title="Toggle the 7 repeated header columns (Order Date, Party Name, Party Code, Receiving, Rec Date, Invoice No, Invoice Date)"
                    >
                      <Columns className="w-3 h-3" />
                      <span>{showHeaderEchoCols ? 'All 31 Sheet Cols' : 'Compact View (+7 Header Cols)'}</span>
                    </button>
                  </div>
                </div>

                {/* Native Datalists for rapid keyboard entry */}
                <datalist id="bs-size-options">
                  <option value="XS" />
                  <option value="S" />
                  <option value="M" />
                  <option value="L" />
                  <option value="XL" />
                  <option value="XXL" />
                  <option value="3XL" />
                  <option value="OS" />
                </datalist>
                <datalist id="bs-article-options">
                  <option value="SK" />
                  <option value="MIDI" />
                  <option value="CO-ORD" />
                  <option value="SAREE" />
                  <option value="KURTI" />
                  <option value="TOP" />
                  <option value="PANT" />
                  <option value="DRESS" />
                  <option value="SET" />
                </datalist>

                <div
                  tabIndex={0}
                  role="region"
                  aria-labelledby="buying-sheet-caption"
                  className="buying-sheet-scroller focus:outline-none focus-visible:ring-1 focus-visible:ring-emerald-500/60"
                >
                  <table className="w-full text-left text-xs border-separate border-spacing-0 whitespace-nowrap">
                    <thead>
                      {/* Row 1: Grouped Section Bands */}
                      <tr className="text-[10px] uppercase tracking-wider font-semibold text-zinc-400 bg-chrome-950">
                        <th scope="col" rowSpan={2} className="bs-sticky-left py-2 px-2 text-center border-b border-chrome-800 bg-chrome-950 w-9">
                          #
                        </th>
                        {showHeaderEchoCols && (
                          <th colSpan={7} className="py-1 px-2 border-b border-r border-chrome-800 text-zinc-400 bg-chrome-950">
                            Invoice & Party (Echoed)
                          </th>
                        )}
                        <th colSpan={8} className="py-1 px-2 border-b border-r border-chrome-800 text-cyan-400 bg-cyan-950/20">
                          Garment Identity
                        </th>
                        <th colSpan={7} className="py-1 px-2 border-b border-r border-chrome-800 text-amber-400 bg-amber-950/20">
                          Costing Waterfall
                        </th>
                        <th colSpan={3} className="py-1 px-2 border-b border-r border-chrome-800 text-emerald-400 bg-emerald-950/20">
                          Margin & MRP
                        </th>
                        <th colSpan={7} className="py-1 px-2 border-b border-r border-chrome-800 text-zinc-300 bg-chrome-950">
                          Barcode & Hangtag (PD)
                        </th>
                        <th colSpan={1} className="py-1 px-2 border-b border-r border-chrome-800 text-zinc-400 bg-chrome-950">
                          WMS
                        </th>
                        <th scope="col" rowSpan={2} className="bs-sticky-right py-2 px-2 text-center border-b border-chrome-800 bg-chrome-950 w-[68px]">
                          Act
                        </th>
                      </tr>

                      {/* Row 2: Individual Column Labels */}
                      <tr className="border-b border-chrome-800 bg-chrome-950 text-[10px] uppercase tracking-wider text-zinc-400">
                        {showHeaderEchoCols && (
                          <>
                            <th scope="col" className="py-1.5 px-2 border-b border-r border-chrome-800 font-semibold">Order Dt</th>
                            <th scope="col" className="py-1.5 px-2 border-b border-r border-chrome-800 font-semibold">Party Name</th>
                            <th scope="col" className="py-1.5 px-2 border-b border-r border-chrome-800 font-semibold">Code</th>
                            <th scope="col" className="py-1.5 px-2 border-b border-r border-chrome-800 font-semibold">Recv</th>
                            <th scope="col" className="py-1.5 px-2 border-b border-r border-chrome-800 font-semibold">Rec. Dt</th>
                            <th scope="col" className="py-1.5 px-2 border-b border-r border-chrome-800 font-semibold">Inv No</th>
                            <th scope="col" className="py-1.5 px-2 border-b border-r border-chrome-800 font-semibold">Inv Dt</th>
                          </>
                        )}
                        <th scope="col" className="py-1.5 px-2 border-b border-r border-chrome-800 font-semibold">HSN</th>
                        <th scope="col" className="py-1.5 px-2 border-b border-r border-chrome-800 font-semibold">Item Code</th>
                        <th scope="col" className="py-1.5 px-1.5 border-b border-r border-chrome-800 font-semibold text-center">Sr</th>
                        <th scope="col" className="py-1.5 px-2 border-b border-r border-chrome-800 font-semibold">Article</th>
                        <th scope="col" className="py-1.5 px-2 border-b border-r border-chrome-800 font-semibold">Color</th>
                        <th scope="col" className="py-1.5 px-1.5 border-b border-r border-chrome-800 font-semibold text-center">Size</th>
                        <th scope="col" className="py-1.5 px-1.5 border-b border-r border-chrome-800 font-semibold text-right">Qty</th>
                        <th scope="col" className="py-1.5 px-2 border-b border-r border-chrome-800 font-semibold text-zinc-200">SKU *</th>
                        <th scope="col" className="py-1.5 px-2 border-b border-r border-chrome-800 font-semibold text-right">Price ₹</th>
                        <th scope="col" className="py-1.5 px-1.5 border-b border-r border-chrome-800 font-semibold text-right">Disc %</th>
                        <th scope="col" className="py-1.5 px-2 border-b border-r border-chrome-800 font-semibold text-right bg-chrome-900/60">PP ₹</th>
                        <th scope="col" className="py-1.5 px-1.5 border-b border-r border-chrome-800 font-semibold text-right">Transp ₹</th>
                        <th scope="col" className="py-1.5 px-1.5 border-b border-r border-chrome-800 font-semibold text-right">CGST %</th>
                        <th scope="col" className="py-1.5 px-1.5 border-b border-r border-chrome-800 font-semibold text-right">IGST %</th>
                        <th scope="col" className="py-1.5 px-2 border-b border-r border-chrome-800 font-semibold text-right text-amber-400 bg-chrome-900/60">Final PP</th>
                        <th scope="col" className="py-1.5 px-1.5 border-b border-r border-chrome-800 font-semibold text-right">Mgn %</th>
                        <th scope="col" className="py-1.5 px-2 border-b border-r border-chrome-800 font-semibold text-right bg-chrome-900/60">MRP ₹</th>
                        <th scope="col" className="py-1.5 px-2 border-b border-r border-chrome-800 font-semibold text-right text-emerald-400">Final MRP</th>
                        <th scope="col" className="py-1.5 px-2 border-b border-r border-chrome-800 font-semibold bg-chrome-900/60">Inv Fmt</th>
                        <th scope="col" className="py-1.5 px-2 border-b border-r border-chrome-800 font-semibold bg-chrome-900/60">Dt Fmt</th>
                        <th scope="col" className="py-1.5 px-2 border-b border-r border-chrome-800 font-semibold">Barcode</th>
                        <th scope="col" className="py-1.5 px-2 border-b border-r border-chrome-800 font-semibold bg-chrome-900/60">Product Code PD</th>
                        <th scope="col" className="py-1.5 px-1.5 border-b border-r border-chrome-800 font-semibold">Design</th>
                        <th scope="col" className="py-1.5 px-1.5 border-b border-r border-chrome-800 font-semibold">Sfx</th>
                        <th scope="col" className="py-1.5 px-2 border-b border-r border-chrome-800 font-semibold bg-chrome-900/60">MRP-1</th>
                        <th scope="col" className="py-1.5 px-2 border-b border-r border-chrome-800 font-semibold">Putaway Bin</th>
                      </tr>
                    </thead>

                    <tbody>
                      {rows.map((r, rowIdx) => {
                        const rowNo = rowIdx + 1
                        const missingSku = !r.sku.trim()
                        const productCodePd = deriveProductCodePd({
                          partyCode: partyCode || 'SUP',
                          invoiceFormat: invFmt,
                          dateFormat: dtFmt,
                          serialNumber: r.serial_number,
                          size: r.size,
                        })
                        const mrp1 = formatMrpHangtagLabel(
                          r.final_mrp || r.suggested_mrp,
                          r.mrp_design,
                          r.mrp_suffix
                        )

                        return (
                          <tr key={r.rowKey} className="group hover:bg-chrome-850/40 text-2xs">
                            <th
                              scope="row"
                              className="bs-sticky-left py-1 px-2 text-center font-mono text-3xs font-semibold border-b border-chrome-800 tabular-nums text-zinc-400"
                              title={missingSku ? 'SKU required before committing' : `Row ${rowNo}`}
                            >
                              <span className="inline-flex items-center gap-1">
                                {missingSku && <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />}
                                {rowNo}
                              </span>
                            </th>

                            {showHeaderEchoCols && (
                              <>
                                <td className="py-1 px-2 border-b border-r border-chrome-800 text-zinc-400 tabular-nums bg-chrome-950/30">{orderDate}</td>
                                <td className="py-1 px-2 border-b border-r border-chrome-800 text-zinc-300 max-w-[130px] truncate bg-chrome-950/30">{partyName || '—'}</td>
                                <td className="py-1 px-2 border-b border-r border-chrome-800 font-mono text-cyan-300 font-semibold bg-chrome-950/30">{partyCode || '—'}</td>
                                <td className="py-1 px-2 border-b border-r border-chrome-800 text-zinc-300 bg-chrome-950/30">{isReceived ? 'Yes' : 'No'}</td>
                                <td className="py-1 px-2 border-b border-r border-chrome-800 text-zinc-400 tabular-nums bg-chrome-950/30">{receivingDate}</td>
                                <td className="py-1 px-2 border-b border-r border-chrome-800 font-mono text-zinc-300 bg-chrome-950/30">{supplierInvoiceNo || '—'}</td>
                                <td className="py-1 px-2 border-b border-r border-chrome-800 text-zinc-400 tabular-nums bg-chrome-950/30">{invoiceDate}</td>
                              </>
                            )}

                            <td className="p-0.5 border-b border-r border-chrome-800">
                              <input
                                type="text"
                                aria-label={`Row ${rowNo} HSN code`}
                                value={r.hsn_code || ''}
                                onChange={(e) => updateRow(r.rowKey, { hsn_code: e.target.value })}
                                placeholder="62064000"
                                className={`${cellInputCls} w-[76px] font-mono`}
                              />
                            </td>
                            <td className="p-0.5 border-b border-r border-chrome-800">
                              <input
                                type="text"
                                aria-label={`Row ${rowNo} purchase item code`}
                                value={r.vendor_sku || ''}
                                onChange={(e) => {
                                  const vSku = e.target.value
                                  updateRow(r.rowKey, {
                                    vendor_sku: vSku,
                                    title: r.title || `${r.article_code} ${vSku}`.trim(),
                                    sku: r.sku || `${vSku.replace(/[^a-zA-Z0-9-]/g, '').toUpperCase()}-${r.size}`,
                                  })
                                }}
                                placeholder="K-5198"
                                className={`${cellInputCls} w-[88px] font-mono`}
                              />
                            </td>
                            <td className="p-0.5 border-b border-r border-chrome-800">
                              <input
                                type="text"
                                aria-label={`Row ${rowNo} serial number`}
                                value={r.serial_number}
                                onChange={(e) => updateRow(r.rowKey, { serial_number: e.target.value })}
                                className={`${cellInputCls} w-[42px] text-center tabular-nums`}
                              />
                            </td>
                            <td className="p-0.5 border-b border-r border-chrome-800">
                              <input
                                type="text"
                                list="bs-article-options"
                                aria-label={`Row ${rowNo} article code`}
                                value={r.article_code}
                                onChange={(e) => updateRow(r.rowKey, { article_code: e.target.value.toUpperCase() })}
                                placeholder="SK"
                                className={`${cellInputCls} w-[62px] uppercase`}
                              />
                            </td>
                            <td className="p-0.5 border-b border-r border-chrome-800">
                              <input
                                type="text"
                                aria-label={`Row ${rowNo} color`}
                                value={r.color || ''}
                                onChange={(e) => updateRow(r.rowKey, { color: e.target.value })}
                                placeholder="Color"
                                className={`${cellInputCls} w-[72px]`}
                              />
                            </td>
                            <td className="p-0.5 border-b border-r border-chrome-800">
                              <input
                                type="text"
                                list="bs-size-options"
                                aria-label={`Row ${rowNo} size`}
                                value={r.size}
                                onChange={(e) => updateRow(r.rowKey, { size: e.target.value.toUpperCase() })}
                                className={`${cellInputCls} w-[50px] text-center font-semibold uppercase`}
                              />
                            </td>
                            <td className="p-0.5 border-b border-r border-chrome-800">
                              <input
                                type="number"
                                min={1}
                                aria-label={`Row ${rowNo} quantity`}
                                value={r.quantity}
                                onChange={(e) => updateRow(r.rowKey, { quantity: Math.max(1, parseInt(e.target.value, 10) || 1) })}
                                className={`${cellInputCls} w-[48px] text-right font-semibold tabular-nums`}
                              />
                            </td>
                            <td className="p-0.5 border-b border-r border-chrome-800">
                              <input
                                type="text"
                                aria-label={`Row ${rowNo} SKU`}
                                value={r.sku}
                                onChange={(e) => updateRow(r.rowKey, { sku: e.target.value.toUpperCase() })}
                                placeholder="PD0023"
                                className={`${cellInputCls} w-[104px] uppercase font-mono font-semibold`}
                              />
                            </td>
                            <td className="p-0.5 border-b border-r border-chrome-800">
                              <input
                                type="number"
                                min={0}
                                aria-label={`Row ${rowNo} base price`}
                                value={r.base_price}
                                onChange={(e) => updateRow(r.rowKey, { base_price: Math.max(0, parseFloat(e.target.value) || 0) })}
                                className={`${cellInputCls} w-[70px] text-right tabular-nums`}
                              />
                            </td>
                            <td className="p-0.5 border-b border-r border-chrome-800">
                              <input
                                type="number"
                                min={0}
                                max={100}
                                step="0.5"
                                aria-label={`Row ${rowNo} discount percent`}
                                value={r.discount_percent}
                                onChange={(e) => updateRow(r.rowKey, { discount_percent: Math.max(0, parseFloat(e.target.value) || 0) })}
                                className={`${cellInputCls} w-[52px] text-right tabular-nums`}
                              />
                            </td>
                            <td className="py-1 px-2 border-b border-r border-chrome-800 text-right font-mono text-zinc-300 tabular-nums bg-chrome-950/50">
                              {Number(r.purchase_price || 0).toFixed(0)}
                            </td>
                            <td className="p-0.5 border-b border-r border-chrome-800">
                              <input
                                type="number"
                                min={0}
                                aria-label={`Row ${rowNo} transportation cost`}
                                value={r.transportation_cost}
                                onChange={(e) => updateRow(r.rowKey, { transportation_cost: Math.max(0, parseFloat(e.target.value) || 0) })}
                                className={`${cellInputCls} w-[56px] text-right tabular-nums`}
                              />
                            </td>
                            <td className="p-0.5 border-b border-r border-chrome-800">
                              <input
                                type="number"
                                min={0}
                                step="0.5"
                                aria-label={`Row ${rowNo} CGST percent`}
                                value={r.cgst_percent}
                                onChange={(e) => updateRow(r.rowKey, { cgst_percent: Math.max(0, parseFloat(e.target.value) || 0) })}
                                className={`${cellInputCls} w-[50px] text-right tabular-nums`}
                              />
                            </td>
                            <td className="p-0.5 border-b border-r border-chrome-800">
                              <input
                                type="number"
                                min={0}
                                step="0.5"
                                aria-label={`Row ${rowNo} IGST percent`}
                                value={r.igst_percent}
                                onChange={(e) => updateRow(r.rowKey, { igst_percent: Math.max(0, parseFloat(e.target.value) || 0) })}
                                className={`${cellInputCls} w-[50px] text-right tabular-nums`}
                              />
                            </td>
                            <td className="py-1 px-2 border-b border-r border-chrome-800 text-right font-mono font-bold text-amber-300 tabular-nums bg-amber-950/15">
                              {Number(r.final_pp || 0).toFixed(0)}
                            </td>
                            <td className="p-0.5 border-b border-r border-chrome-800">
                              <input
                                type="number"
                                min={0}
                                aria-label={`Row ${rowNo} margin percent`}
                                value={r.margin_percent}
                                onChange={(e) => updateRow(r.rowKey, { margin_percent: Math.max(0, parseFloat(e.target.value) || 0) })}
                                className={`${cellInputCls} w-[50px] text-right tabular-nums`}
                              />
                            </td>
                            <td className="py-1 px-2 border-b border-r border-chrome-800 text-right font-mono text-zinc-400 tabular-nums bg-chrome-950/50">
                              {Number(r.suggested_mrp || 0).toFixed(0)}
                            </td>
                            <td className="p-0.5 border-b border-r border-chrome-800 bg-emerald-950/15">
                              <input
                                type="number"
                                min={0}
                                aria-label={`Row ${rowNo} final MRP`}
                                value={r.final_mrp}
                                onChange={(e) => updateRow(r.rowKey, { final_mrp: Math.max(0, parseFloat(e.target.value) || 0) })}
                                className={`${cellInputCls} w-[72px] text-right font-bold text-emerald-300 tabular-nums`}
                              />
                            </td>
                            <td className="py-1 px-2 border-b border-r border-chrome-800 font-mono text-cyan-300 bg-chrome-950/50">
                              {invFmt || '—'}
                            </td>
                            <td className="py-1 px-2 border-b border-r border-chrome-800 font-mono text-cyan-300 bg-chrome-950/50">
                              {dtFmt || '—'}
                            </td>
                            <td className="p-0.5 border-b border-r border-chrome-800">
                              <input
                                type="text"
                                aria-label={`Row ${rowNo} PD barcode`}
                                value={r.barcode_pd}
                                onChange={(e) => updateRow(r.rowKey, { barcode_pd: e.target.value.toUpperCase() })}
                                placeholder="Auto PD"
                                className={`${cellInputCls} w-[78px] font-mono uppercase`}
                              />
                            </td>
                            <td className="py-1 px-2 border-b border-r border-chrome-800 font-mono font-semibold text-emerald-300 bg-chrome-950/50">
                              {productCodePd}
                            </td>
                            <td className="p-0.5 border-b border-r border-chrome-800">
                              <input
                                type="text"
                                aria-label={`Row ${rowNo} MRP design prefix`}
                                value={r.mrp_design}
                                onChange={(e) => updateRow(r.rowKey, { mrp_design: e.target.value })}
                                className={`${cellInputCls} w-[52px]`}
                              />
                            </td>
                            <td className="p-0.5 border-b border-r border-chrome-800">
                              <input
                                type="text"
                                aria-label={`Row ${rowNo} MRP suffix`}
                                value={r.mrp_suffix}
                                onChange={(e) => updateRow(r.rowKey, { mrp_suffix: e.target.value })}
                                className={`${cellInputCls} w-[36px] text-center`}
                              />
                            </td>
                            <td className="py-1 px-2 border-b border-r border-chrome-800 font-mono font-semibold text-zinc-100 bg-chrome-950/50">
                              {mrp1}
                            </td>
                            <td className="p-0.5 border-b border-r border-chrome-800">
                              <select
                                aria-label={`Row ${rowNo} putaway bin`}
                                value={r.target_shelf_id || defaultShelfId}
                                onChange={(e) => updateRow(r.rowKey, { target_shelf_id: e.target.value })}
                                className="h-7 w-[112px] bg-transparent border border-transparent hover:border-chrome-750 focus:bg-chrome-950 focus:border-emerald-500 px-1 text-2xs text-zinc-200 rounded-[2px]"
                              >
                                {locationShelves.length === 0 && <option value="">No bin</option>}
                                {locationShelves.map((sh) => (
                                  <option key={sh.id} value={sh.id}>
                                    {sh.coordinate}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="bs-sticky-right py-1 px-1.5 text-center border-b border-chrome-800">
                              <div className="inline-flex items-center gap-0.5">
                                <button
                                  type="button"
                                  onClick={() => duplicateRow(r.rowKey)}
                                  className="p-1 text-zinc-500 hover:text-cyan-400 transition-colors"
                                  title="Duplicate row"
                                  aria-label={`Duplicate row ${rowNo}`}
                                >
                                  <Copy className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => removeRow(r.rowKey)}
                                  className="p-1 text-zinc-500 hover:text-rose-400 transition-colors"
                                  title="Remove row"
                                  aria-label={`Remove row ${rowNo}`}
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>

                    <tfoot>
                      <tr className="bg-chrome-950 text-3xs font-mono font-semibold text-zinc-300">
                        <td className="bs-sticky-left py-2 px-2 text-center border-t border-chrome-800 bg-chrome-950">Σ</td>
                        {showHeaderEchoCols && (
                          <td colSpan={7} className="py-2 px-2 border-t border-r border-chrome-800 text-zinc-500">
                            Totals ({rows.length} line{rows.length === 1 ? '' : 's'})
                          </td>
                        )}
                        <td colSpan={6} className="py-2 px-2 border-t border-r border-chrome-800 text-zinc-500 uppercase">
                          {showHeaderEchoCols ? 'Units' : `Totals (${rows.length} line${rows.length === 1 ? '' : 's'})`}
                        </td>
                        <td className="py-2 px-2 border-t border-r border-chrome-800 text-right text-emerald-400 tabular-nums">
                          {totalQty}
                        </td>
                        <td colSpan={3} className="py-2 px-2 border-t border-r border-chrome-800 text-zinc-500" />
                        <td className="py-2 px-2 border-t border-r border-chrome-800 text-right text-zinc-200 tabular-nums">
                          ₹{Math.round(totalPp).toLocaleString('en-IN')}
                        </td>
                        <td colSpan={3} className="py-2 px-2 border-t border-r border-chrome-800 text-zinc-500" />
                        <td className="py-2 px-2 border-t border-r border-chrome-800 text-right text-amber-300 tabular-nums">
                          ₹{Math.round(totalFinalPp).toLocaleString('en-IN')}
                        </td>
                        <td colSpan={2} className="py-2 px-2 border-t border-r border-chrome-800 text-zinc-500" />
                        <td className="py-2 px-2 border-t border-r border-chrome-800 text-right text-emerald-300 tabular-nums">
                          ₹{Math.round(totalMrp).toLocaleString('en-IN')}
                        </td>
                        <td colSpan={8} className="py-2 px-2 border-t border-r border-chrome-800 text-zinc-500 text-right">
                          Scroll horizontally for hangtag & bin fields →
                        </td>
                        <td className="bs-sticky-right py-2 px-1.5 border-t border-chrome-800 bg-chrome-950" />
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            )
          })()}

          {/* Footer Commit Strip */}
          <div className="bg-chrome-900 border border-chrome-800 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-6 text-xs">
              <div>
                <span className="text-zinc-500 block text-3xs uppercase">Line SKUs</span>
                <span className="font-bold text-zinc-100 tabular-nums">{totals.skuCount}</span>
              </div>
              <div>
                <span className="text-zinc-500 block text-3xs uppercase">Total Units</span>
                <span className="font-bold text-emerald-400 tabular-nums">{totals.totalUnits}</span>
              </div>
              <div>
                <span className="text-zinc-500 block text-3xs uppercase">Total Vendor Value</span>
                <span className="font-bold text-zinc-100 tabular-nums">
                  {formatINR(totals.totalCost)}
                </span>
              </div>
            </div>

            <Button
              type="button"
              isLoading={isCommitting}
              disabled={isCommitting || totals.skuCount === 0 || !selectedSupplierId}
              onClick={handleCommitReceipt}
              className="h-9 px-5 bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-semibold uppercase tracking-wider rounded-none flex items-center gap-2"
            >
              <PackageCheck className="w-4 h-4" />
              <span>Commit Inbound Receipt & Putaway</span>
            </Button>
          </div>
        </div>
      )}

      {/* TAB 2: INBOUND RECEIPTS & VENDOR SKUs */}
      {activeTab === 'receipts' && (
        <div className="space-y-3">
          <div className="bg-chrome-900 border border-chrome-800 p-3 flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[240px]">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-2.5" />
              <input
                type="text"
                value={receiptSearch}
                onChange={(e) => setReceiptSearch(e.target.value)}
                placeholder="Search INB #, invoice #, SKU, vendor SKU, or garment..."
                className="w-full h-8 bg-chrome-950 border border-chrome-800 pl-8 pr-3 text-xs text-zinc-100 placeholder-zinc-500 focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <select
                value={receiptSupplierFilter}
                onChange={(e) => setReceiptSupplierFilter(e.target.value)}
                className="h-8 bg-chrome-950 border border-chrome-800 px-2.5 text-2xs text-zinc-300"
              >
                <option value="all">All Suppliers</option>
                {suppliers.map((sup) => (
                  <option key={sup.id} value={sup.id}>
                    {sup.name} [{sup.vendor_code}]
                  </option>
                ))}
              </select>

              <select
                value={receiptPublishFilter}
                onChange={(e) => setReceiptPublishFilter(e.target.value as any)}
                className="h-8 bg-chrome-950 border border-chrome-800 px-2.5 text-2xs text-zinc-300"
              >
                <option value="all">All Listing States</option>
                <option value="needs_merch">Needs Media / Price</option>
                <option value="live">Live on Storefront</option>
              </select>
            </div>
          </div>

          {filteredShipments.length === 0 ? (
            <div className="bg-chrome-900 border border-chrome-800 p-12 text-center text-xs text-zinc-500">
              No vendor inbound receipts match your current filter. Commit a receipt in Tab 1 to inspect batches here.
            </div>
          ) : (
            <div className="space-y-3">
              {filteredShipments.map((sh) => (
                <div key={sh.id} className="bg-chrome-900 border border-chrome-800 overflow-hidden">
                  <div className="px-4 py-2.5 bg-chrome-950 border-b border-chrome-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="font-bold text-zinc-100">{sh.inbound_number}</span>
                      <span className="px-1.5 py-0.5 bg-chrome-900 border border-chrome-800 text-2xs text-zinc-300">
                        {sh.supplier?.name || 'Supplier'} [{sh.supplier?.vendor_code || sh.supplier_id.slice(0, 6)}]
                      </span>
                      <span className="text-2xs text-zinc-400 flex items-center gap-1">
                        <Warehouse className="w-3 h-3 text-emerald-400" />
                        {sh.location?.code || 'HUB'}
                      </span>
                      {sh.supplier_invoice_no && (
                        <span className="text-2xs text-zinc-500">
                          Invoice: {sh.supplier_invoice_no}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={async () => {
                          const nextInv = window.prompt(
                            `Update Supplier Invoice # for ${sh.inbound_number}:`,
                            sh.supplier_invoice_no || ''
                          )
                          if (nextInv === null) return
                          const nextNotes = window.prompt(
                            `Update Notes for ${sh.inbound_number}:`,
                            sh.notes || ''
                          )
                          if (nextNotes === null) return
                          const res = await fetch(`/api/admin/inbound/${sh.id}`, {
                            method: 'PATCH',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                              targetType: 'shipment',
                              supplierInvoiceNo: nextInv.trim() || null,
                              notes: nextNotes.trim() || null,
                            }),
                          })
                          if (res.ok) {
                            await loadInboundWorkspace()
                          } else {
                            const j = await res.json().catch(() => ({}))
                            alert(j.error || 'Failed to update shipment header')
                          }
                        }}
                        className="px-2 py-0.5 text-3xs uppercase border border-chrome-750 bg-chrome-900 hover:bg-chrome-800 text-zinc-300"
                      >
                        Edit Header
                      </button>
                      <span className="text-2xs text-zinc-500">
                        {new Date(sh.received_at).toLocaleString()}
                      </span>
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-chrome-800 text-3xs uppercase text-zinc-500">
                          <th className="py-1.5 px-3">SKU / Vendor SKU</th>
                          <th className="py-1.5 px-3">Garment & Size</th>
                          <th className="py-1.5 px-3 text-right">Qty Recv</th>
                          <th className="py-1.5 px-3 text-right">Vendor Cost</th>
                          <th className="py-1.5 px-3">Putaway Bin</th>
                          <th className="py-1.5 px-3">Storefront Status</th>
                          <th className="py-1.5 px-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-chrome-850">
                        {(sh.items || []).map((it) => {
                          const isLive = Boolean(it.product?.is_published && Number(it.product?.price) > 0)
                          return (
                            <tr key={it.id} className="hover:bg-chrome-850/40">
                              <td className="py-2 px-3">
                                <div className="font-semibold text-zinc-100">{it.sku}</div>
                                {it.vendor_sku && (
                                  <div className="text-3xs text-zinc-500">Vendor: {it.vendor_sku}</div>
                                )}
                              </td>
                              <td className="py-2 px-3">
                                <div className="text-zinc-200">{it.product?.title || it.sku}</div>
                                <span className="text-3xs text-zinc-500">Size: {it.size}</span>
                              </td>
                              <td className="py-2 px-3 text-right font-bold text-zinc-100 tabular-nums">
                                {it.quantity_received}
                              </td>
                              <td className="py-2 px-3 text-right text-zinc-200 tabular-nums">
                                {formatINR(Number(it.unit_cost) || 0)}
                              </td>
                              <td className="py-2 px-3 text-2xs text-zinc-400">
                                {it.target_shelf?.coordinate || '—'}
                              </td>
                              <td className="py-2 px-3">
                                {isLive ? (
                                  <span className="px-1.5 py-0.5 text-3xs bg-emerald-950/60 text-emerald-300 border border-emerald-800/60">
                                    Live &bull; {formatINR(Number(it.product?.price) || 0)}
                                  </span>
                                ) : (
                                  <span className="px-1.5 py-0.5 text-3xs bg-amber-950/60 text-amber-300 border border-amber-800/60">
                                    Needs Media / Price
                                  </span>
                                )}
                              </td>
                              <td className="py-2 px-3 text-right">
                                <div className="flex items-center justify-end gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setEditingItem({
                                        id: it.id,
                                        sku: it.sku,
                                        vendorSku: it.vendor_sku || '',
                                        unitCost: String(it.unit_cost),
                                        title: it.product?.title || it.sku,
                                      })
                                    }
                                    className="px-2 py-1 text-3xs bg-chrome-950 hover:bg-chrome-800 border border-chrome-800 text-zinc-300 inline-flex items-center gap-1"
                                  >
                                    <Edit3 className="w-3 h-3" /> Edit Cost/SKU
                                  </button>
                                  <Link
                                    href={
                                      isLive
                                        ? `/storefront-inventory/${it.product_id}`
                                        : `/storefront-inventory/new?productId=${it.product_id}`
                                    }
                                    className="px-2 py-1 text-3xs bg-emerald-950/60 hover:bg-emerald-900/60 border border-emerald-800/70 text-emerald-300 inline-flex items-center gap-1"
                                  >
                                    <span>{isLive ? 'Edit Studio' : 'List on Website'}</span>
                                    <ExternalLink className="w-2.5 h-2.5" />
                                  </Link>
                                </div>
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 2B: ASN DOCK-TO-STOCK SCHEDULE */}
      {activeTab === 'asn' && (
        <div className="space-y-4">
          <div className="p-3 bg-chrome-900 border border-chrome-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-xs font-semibold text-zinc-100 uppercase tracking-wider">
                Advanced Shipping Notices (ASN) — Dock-to-Stock Schedule
              </h2>
              <p className="text-2xs text-zinc-400">
                Track incoming PO &amp; blind supplier deliveries, check in trucks at dock, and launch Landed-Cost Split-GRN putaway.
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              onClick={() => setAsnDrawerOpen(true)}
              className="h-8 px-3 text-2xs bg-zinc-100 hover:bg-white text-zinc-950 font-semibold rounded-none flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" /> Register ASN
            </Button>
          </div>

          <div className="bg-chrome-900 border border-chrome-800 overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-chrome-800 bg-chrome-950 text-3xs uppercase tracking-wider text-zinc-400">
                  <th className="py-2.5 px-3">ASN # / Mode</th>
                  <th className="py-2.5 px-3">PO / Supplier</th>
                  <th className="py-2.5 px-3">Receiving Hub</th>
                  <th className="py-2.5 px-3">Carrier &amp; ETA</th>
                  <th className="py-2.5 px-3 text-right">Landed Costs</th>
                  <th className="py-2.5 px-3">Dock Status</th>
                  <th className="py-2.5 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-chrome-800">
                {asns.map((asn) => {
                  const totalLanded =
                    (Number(asn.freight_cost) || 0) +
                    (Number(asn.duty_cost) || 0) +
                    (Number(asn.other_landed_cost) || 0)
                  const totalExpected = (asn.items || []).reduce((s, it) => s + (it.expected_qty || 0), 0)
                  return (
                    <tr key={asn.id} className="hover:bg-chrome-850/40">
                      <td className="py-2.5 px-3">
                        <span className="font-bold text-zinc-100 block">{asn.asn_number || asn.inbound_number}</span>
                        <span className="text-3xs uppercase text-cyan-400">
                          {asn.receiving_mode === 'blind' ? 'Blind ASN' : 'PO-Linked ASN'} &bull; {totalExpected}u
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-2xs">
                        <span className="text-zinc-200 font-semibold block">
                          {asn.purchase_order?.po_number || 'Blind / Direct'}
                        </span>
                        <span className="text-zinc-500">{asn.supplier?.name || 'Supplier'}</span>
                      </td>
                      <td className="py-2.5 px-3 text-2xs text-zinc-300">
                        {asn.location?.code || 'HUB'}
                      </td>
                      <td className="py-2.5 px-3 text-2xs text-zinc-400">
                        <span className="block text-zinc-200">{asn.carrier_name || 'Unassigned Carrier'}</span>
                        <span>{asn.tracking_number || (asn.expected_arrival_at ? new Date(asn.expected_arrival_at).toLocaleDateString() : 'No ETA')}</span>
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-2xs text-zinc-200">
                        ₹{totalLanded.toLocaleString()}
                      </td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`px-1.5 py-0.5 text-3xs uppercase border font-semibold ${
                            asn.asn_status === 'putaway_complete'
                              ? 'bg-emerald-950/60 text-emerald-300 border-emerald-700/70'
                              : asn.asn_status === 'dock_arrived' || asn.asn_status === 'inspecting'
                                ? 'bg-amber-950/60 text-amber-300 border-amber-700/70'
                                : 'bg-chrome-950 text-zinc-300 border-chrome-700'
                          }`}
                        >
                          {asn.asn_status.replace('_', ' ')}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {asn.asn_status === 'expected' && (
                            <Button
                              type="button"
                              variant="terminal"
                              size="sm"
                              isLoading={updatingAsnId === asn.id}
                              onClick={() => handleUpdateAsnStatus(asn.id, 'dock_arrived')}
                              className="h-6 px-2 text-3xs border-amber-700/70 text-amber-300"
                            >
                              Mark Arrived
                            </Button>
                          )}
                          {asn.asn_status === 'dock_arrived' && (
                            <Button
                              type="button"
                              variant="terminal"
                              size="sm"
                              isLoading={updatingAsnId === asn.id}
                              onClick={() => handleUpdateAsnStatus(asn.id, 'inspecting')}
                              className="h-6 px-2 text-3xs border-cyan-700/70 text-cyan-300"
                            >
                              Inspect at Dock
                            </Button>
                          )}
                          {asn.purchase_order_id &&
                            asn.asn_status !== 'putaway_complete' &&
                            asn.asn_status !== 'cancelled' && (
                              <Button
                                type="button"
                                size="sm"
                                onClick={() => {
                                  setLaunchGrnFromAsn({
                                    poId: asn.purchase_order_id!,
                                    asnId: asn.id,
                                    challanNo: asn.asn_number || asn.inbound_number,
                                    freightCost: Number(asn.freight_cost) || 0,
                                    dutyCost: Number(asn.duty_cost) || 0,
                                    otherLandedCost: Number(asn.other_landed_cost) || 0,
                                  })
                                  switchTab('po')
                                }}
                                className="h-6 px-2.5 text-3xs bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold rounded-none"
                              >
                                Launch Split-GRN
                              </Button>
                            )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
                {asns.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-xs text-zinc-500">
                      No Advanced Shipping Notices registered yet. Click &quot;Register ASN&quot; to schedule an inbound shipment.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: PURCHASE ORDERS & SPLIT-GRN */}
      {activeTab === 'po' && (
        <PurchaseOrdersWorkbench
          launchGrnFromAsn={launchGrnFromAsn}
          onAsnGrnLaunched={() => setLaunchGrnFromAsn(null)}
        />
      )}

      {/* Register ASN Drawer */}
      <SlideOverDrawer
        isOpen={asnDrawerOpen}
        onClose={() => setAsnDrawerOpen(false)}
        title="Register Inbound ASN"
        description="Schedule a PO-linked or blind dock shipment with estimated freight and duty costs."
        width="max-w-lg"
      >
        <form onSubmit={handleCreateAsn} className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setAsnMode('po_asn')}
              className={`py-1.5 border text-2xs font-semibold ${
                asnMode === 'po_asn'
                  ? 'bg-emerald-950/60 border-emerald-600 text-emerald-300'
                  : 'bg-chrome-950 border-chrome-800 text-zinc-400'
              }`}
            >
              PO-Linked ASN
            </button>
            <button
              type="button"
              onClick={() => setAsnMode('blind')}
              className={`py-1.5 border text-2xs font-semibold ${
                asnMode === 'blind'
                  ? 'bg-cyan-950/60 border-cyan-600 text-cyan-300'
                  : 'bg-chrome-950 border-chrome-800 text-zinc-400'
              }`}
            >
              Blind ASN
            </button>
          </div>

          {asnMode === 'po_asn' ? (
            <div>
              <label className="text-3xs uppercase text-zinc-400 block mb-1">Open Purchase Order *</label>
              <select
                value={asnPoId}
                onChange={(e) => setAsnPoId(e.target.value)}
                required
                className="w-full h-9 bg-chrome-950 border border-chrome-800 px-2.5 text-xs text-white"
              >
                <option value="">Select Purchase Order...</option>
                {purchaseOrders
                  .filter((p) => p.status === 'issued' || p.status === 'partially_received')
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.po_number} ({p.status})
                    </option>
                  ))}
              </select>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-3xs uppercase text-zinc-400 block mb-1">Supplier *</label>
                  <select
                    value={asnSupplierId}
                    onChange={(e) => setAsnSupplierId(e.target.value)}
                    required
                    className="w-full h-9 bg-chrome-950 border border-chrome-800 px-2.5 text-xs text-white"
                  >
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-3xs uppercase text-zinc-400 block mb-1">Receiving Hub *</label>
                  <select
                    value={asnLocationId}
                    onChange={(e) => setAsnLocationId(e.target.value)}
                    required
                    className="w-full h-9 bg-chrome-950 border border-chrome-800 px-2.5 text-xs text-white"
                  >
                    {locations.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.code} — {l.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2">
                  <label className="text-3xs uppercase text-zinc-400 block mb-1">Expected SKU *</label>
                  <select
                    value={asnBlindVariantId}
                    onChange={(e) => setAsnBlindVariantId(e.target.value)}
                    required
                    className="w-full h-9 bg-chrome-950 border border-chrome-800 px-2.5 text-xs text-white"
                  >
                    <option value="">Select Variant...</option>
                    {catalogVariants.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.sku} ({v.size}) — {v.product?.title || 'Garment'}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-3xs uppercase text-zinc-400 block mb-1">Expected Qty *</label>
                  <input
                    type="number"
                    min="1"
                    value={asnBlindQty}
                    onChange={(e) => setAsnBlindQty(e.target.value)}
                    required
                    className="w-full h-9 bg-chrome-950 border border-chrome-800 px-2.5 text-xs text-white tabular-nums"
                  />
                </div>
              </div>
            </div>
          )}

          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="text-3xs uppercase text-zinc-400 block mb-1">Carrier</label>
              <input
                type="text"
                value={asnCarrier}
                onChange={(e) => setAsnCarrier(e.target.value)}
                placeholder="BlueDart Cargo"
                className="w-full h-8 bg-chrome-950 border border-chrome-800 px-2.5 text-xs text-white"
              />
            </div>
            <div>
              <label className="text-3xs uppercase text-zinc-400 block mb-1">AWB / LR #</label>
              <input
                type="text"
                value={asnTracking}
                onChange={(e) => setAsnTracking(e.target.value)}
                placeholder="LR-88291"
                className="w-full h-8 bg-chrome-950 border border-chrome-800 px-2.5 text-xs text-white"
              />
            </div>
            <div>
              <label className="text-3xs uppercase text-zinc-400 block mb-1">Expected ETA</label>
              <input
                type="date"
                value={asnEta}
                onChange={(e) => setAsnEta(e.target.value)}
                className="w-full h-8 bg-chrome-950 border border-chrome-800 px-2 text-xs text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="text-3xs uppercase text-zinc-400 block mb-1">Est. Freight (₹)</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={asnFreight}
                onChange={(e) => setAsnFreight(e.target.value)}
                className="w-full h-8 bg-chrome-950 border border-chrome-800 px-2.5 text-xs text-white tabular-nums"
              />
            </div>
            <div>
              <label className="text-3xs uppercase text-zinc-400 block mb-1">Customs Duty (₹)</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={asnDuty}
                onChange={(e) => setAsnDuty(e.target.value)}
                className="w-full h-8 bg-chrome-950 border border-chrome-800 px-2.5 text-xs text-white tabular-nums"
              />
            </div>
            <div>
              <label className="text-3xs uppercase text-zinc-400 block mb-1">Handling (₹)</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={asnOtherCost}
                onChange={(e) => setAsnOtherCost(e.target.value)}
                className="w-full h-8 bg-chrome-950 border border-chrome-800 px-2.5 text-xs text-white tabular-nums"
              />
            </div>
          </div>

          <div className="pt-3 flex justify-end gap-2 border-t border-chrome-800">
            <Button
              type="button"
              variant="terminal"
              size="sm"
              onClick={() => setAsnDrawerOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              isLoading={isSavingAsn}
              className="bg-zinc-100 hover:bg-white text-zinc-950 font-semibold rounded-none"
            >
              Schedule ASN
            </Button>
          </div>
        </form>
      </SlideOverDrawer>

      {/* Size Run Generator Drawer */}
      <SlideOverDrawer
        isOpen={sizeRunOpen}
        onClose={() => setSizeRunOpen(false)}
        title="Add Vendor Size Run (S–XL)"
        description="Auto-generate 4 SKU lines grouped into one staged garment batch."
        width="max-w-md"
      >
        <div className="space-y-3 text-xs">
          <div>
            <label className="text-3xs uppercase text-zinc-400 block mb-1">Garment Style Name *</label>
            <input
              type="text"
              value={sizeRunTitle}
              onChange={(e) => setSizeRunTitle(e.target.value)}
              placeholder="e.g. Heavyweight Ivory Sherwani"
              className="w-full h-9 bg-chrome-950 border border-chrome-800 px-3 text-xs text-white"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-3xs uppercase text-zinc-400 block mb-1">SKU Prefix *</label>
              <input
                type="text"
                value={sizeRunPrefix}
                onChange={(e) => setSizeRunPrefix(e.target.value.toUpperCase())}
                placeholder="e.g. VND-SHW-01"
                className="w-full h-9 bg-chrome-950 border border-chrome-800 px-3 text-xs text-white"
              />
            </div>
            <div>
              <label className="text-3xs uppercase text-zinc-400 block mb-1">Vendor Unit Cost (₹)</label>
              <input
                type="number"
                value={sizeRunCost}
                onChange={(e) => setSizeRunCost(e.target.value)}
                className="w-full h-9 bg-chrome-950 border border-chrome-800 px-3 text-xs text-white"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-3xs uppercase text-zinc-400 block mb-1">Qty Per Size</label>
              <input
                type="number"
                min={1}
                value={sizeRunQtyPerSize}
                onChange={(e) => setSizeRunQtyPerSize(e.target.value)}
                className="w-full h-9 bg-chrome-950 border border-chrome-800 px-3 text-xs text-white"
              />
            </div>
            <div>
              <label className="text-3xs uppercase text-zinc-400 block mb-1">Fabric / Material</label>
              <input
                type="text"
                value={sizeRunMaterial}
                onChange={(e) => setSizeRunMaterial(e.target.value)}
                placeholder="e.g. Raw Silk"
                className="w-full h-9 bg-chrome-950 border border-chrome-800 px-3 text-xs text-white"
              />
            </div>
          </div>
          <div className="pt-3 flex justify-end gap-2 border-t border-chrome-800">
            <Button
              type="button"
              variant="terminal"
              size="sm"
              onClick={() => setSizeRunOpen(false)}
              className="rounded-none"
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!sizeRunTitle.trim() || !sizeRunPrefix.trim()}
              onClick={handleGenerateSizeRun}
              className="bg-emerald-700 hover:bg-emerald-600 text-white rounded-none"
            >
              Insert S / M / L / XL Rows
            </Button>
          </div>
        </div>
      </SlideOverDrawer>

      {/* Edit Inbound Cost / SKU Drawer */}
      <SlideOverDrawer
        isOpen={!!editingItem}
        onClose={() => setEditingItem(null)}
        title="Edit Inbound Line Item"
        description={editingItem ? editingItem.title : undefined}
        width="max-w-sm"
      >
        {editingItem && (
          <div className="space-y-4 text-xs">
            <div>
              <label className="text-3xs uppercase text-zinc-400 block mb-1">Internal SKU</label>
              <input
                type="text"
                value={editingItem.sku}
                onChange={(e) =>
                  setEditingItem({ ...editingItem, sku: e.target.value.toUpperCase() })
                }
                className="w-full h-9 bg-chrome-950 border border-chrome-800 px-3 text-xs text-white"
              />
            </div>
            <div>
              <label className="text-3xs uppercase text-zinc-400 block mb-1">Vendor SKU</label>
              <input
                type="text"
                value={editingItem.vendorSku}
                onChange={(e) => setEditingItem({ ...editingItem, vendorSku: e.target.value })}
                className="w-full h-9 bg-chrome-950 border border-chrome-800 px-3 text-xs text-white"
              />
            </div>
            <div>
              <label className="text-3xs uppercase text-zinc-400 block mb-1">Vendor Unit Cost (₹)</label>
              <input
                type="number"
                step="0.01"
                value={editingItem.unitCost}
                onChange={(e) => setEditingItem({ ...editingItem, unitCost: e.target.value })}
                className="w-full h-9 bg-chrome-950 border border-chrome-800 px-3 text-xs text-white"
              />
            </div>
            <div className="pt-3 flex justify-end gap-2 border-t border-chrome-800">
              <Button
                type="button"
                variant="terminal"
                size="sm"
                onClick={() => setEditingItem(null)}
                className="rounded-none"
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                isLoading={isSavingEdit}
                onClick={handleSaveEditedInboundItem}
                className="bg-emerald-700 hover:bg-emerald-600 text-white rounded-none"
              >
                Save Changes
              </Button>
            </div>
          </div>
        )}
      </SlideOverDrawer>

      {/* Paste Buying Sheet (Excel TSV/CSV) Drawer */}
      <SlideOverDrawer
        isOpen={pasteSheetOpen}
        onClose={() => setPasteSheetOpen(false)}
        title="Paste Retail Buying Sheet (Excel / Google Sheets)"
        description="Copy rows directly from your 31-column buying sheet (with or without headers) and paste below."
        width="max-w-2xl"
      >
        <div className="space-y-3 text-xs">
          <textarea
            rows={10}
            value={pasteSheetText}
            onChange={(e) => setPasteSheetText(e.target.value)}
            placeholder="Paste tab-separated rows from Excel/Google Sheets here..."
            className="w-full bg-chrome-950 border border-chrome-800 p-3 text-2xs font-mono text-zinc-100 focus:outline-none focus:border-cyan-400"
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="terminal" size="sm" onClick={() => setPasteSheetOpen(false)}>
              Cancel
            </Button>
            <Button type="button" size="sm" onClick={handlePasteBuyingSheet} className="rounded-none">
              Parse & Populate Grid
            </Button>
          </div>
        </div>
      </SlideOverDrawer>
      {/* Slide-Over Drawer: Incoming E-Way Bill Radar */}
      <SlideOverDrawer
        isOpen={incomingEwbOpen}
        onClose={() => setIncomingEwbOpen(false)}
        title="Incoming E-Way Bill Radar"
        description="Auto-pull E-Way Bills suppliers raised against your hub GSTIN to pre-fill ASNs or reject within 72h."
        width="max-w-2xl"
      >
        <div className="space-y-3 text-2xs">
          <div className="flex items-end gap-2">
            <div className="flex-1 space-y-1">
              <label className="text-3xs uppercase text-zinc-400 block">EWB Generated Date (dd/MM/yyyy)</label>
              <input
                type="text"
                value={incomingEwbDate}
                onChange={(e) => setIncomingEwbDate(e.target.value)}
                placeholder="20/12/2026"
                className="w-full h-8 bg-chrome-950 border border-chrome-800 px-2.5 text-xs text-zinc-100 font-mono"
              />
            </div>
            <Button
              type="button"
              size="sm"
              isLoading={isSyncingEwb}
              onClick={handleSyncIncomingEwbs}
              className="h-8 px-3 rounded-none"
            >
              Sync from NIC
            </Button>
          </div>
          {incomingEwbError && (
            <div className="p-2 bg-rose-950/40 border border-rose-800 text-rose-300">{incomingEwbError}</div>
          )}
          <div className="divide-y divide-chrome-800 border border-chrome-800 bg-chrome-950">
            {incomingEwbs.map((ewb) => (
              <div key={String(ewb.ewbNo)} className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-zinc-100">EWB #{ewb.ewbNo} · Doc {ewb.docNo || '—'}</div>
                  <div className="text-3xs text-zinc-400 font-mono">
                    From GSTIN: {ewb.genGstin} · Date: {ewb.docDate || ewb.ewbDate} · Valid: {ewb.validUpto}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => handleIncomingEwbCreateAsn(ewb)}
                    className="h-7 px-2.5 text-3xs rounded-none"
                  >
                    Pre-fill ASN
                  </Button>
                  <Button
                    type="button"
                    variant="terminal"
                    size="sm"
                    onClick={() => handleRejectIncomingEwb(ewb)}
                    className="h-7 px-2.5 text-3xs text-rose-300 border-rose-800"
                  >
                    Reject (72h)
                  </Button>
                </div>
              </div>
            ))}
            {incomingEwbs.length === 0 && !isSyncingEwb && (
              <div className="p-6 text-center text-zinc-500">
                Enter a date and click &quot;Sync from NIC&quot; to pull supplier-raised E-Way Bills.
              </div>
            )}
          </div>
        </div>
      </SlideOverDrawer>
    </div>
  )
}

export default function InboundDeskPage() {
  return (
    <Suspense
      fallback={
        <div className="py-16 text-center text-xs font-mono text-zinc-400">
          Loading Inbound Desk...
        </div>
      }
    >
      <InboundPageContent />
    </Suspense>
  )
}
