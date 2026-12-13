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
} from 'lucide-react'
import { Button } from '@repo/ui'
import {
  calculateWeightedAverageCost,
  formatINR,
  INBOUND_CSV_TEMPLATE,
  parseInboundCsvRows,
  type InboundLineItemPayload,
  type StoreLocation,
  type Supplier,
} from '@repo/supabase/utils'
import { useLocation } from '@/context/LocationContext'
import { SlideOverDrawer } from '@/components/ui/SlideOverDrawer'
import { PurchaseOrdersWorkbench } from '@/components/inbound/PurchaseOrdersWorkbench'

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

type InboundTab = 'intake' | 'receipts' | 'po'

function createBlankRow(defaultShelfId?: string): DraftRow {
  return {
    rowKey: `row-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    sku: '',
    vendor_sku: '',
    title: '',
    size: 'M',
    color: '',
    quantity: 10,
    unit_cost: 0,
    hsn_code: '610910',
    tax_rate_percent: 12,
    target_shelf_id: defaultShelfId || '',
    material: '',
  }
}

function InboundPageContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { activeLocationId } = useLocation()

  const initialTabParam = searchParams?.get('tab')
  const [activeTab, setActiveTab] = useState<InboundTab>(
    initialTabParam === 'po' ? 'po' : initialTabParam === 'receipts' ? 'receipts' : 'intake'
  )

  useEffect(() => {
    const param = searchParams?.get('tab')
    if (param === 'po' || param === 'receipts' || param === 'intake') {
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
  const [isLoading, setIsLoading] = useState(true)

  // Intake Form Header
  const [selectedSupplierId, setSelectedSupplierId] = useState('')
  const [receivingLocationId, setReceivingLocationId] = useState('')
  const [defaultShelfId, setDefaultShelfId] = useState('')
  const [supplierInvoiceNo, setSupplierInvoiceNo] = useState('')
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
      const res = await fetch('/api/admin/inbound', { cache: 'no-store' })
      const json = await res.json()
      if (json.success) {
        const sups: Supplier[] = json.suppliers || []
        const locs: StoreLocation[] = json.locations || []
        const shvs: InboundShelfOption[] = json.shelves || []
        setSuppliers(sups)
        setLocations(locs)
        setShelves(shvs)
        setCatalogVariants(json.catalogVariants || [])
        setShipments(json.shipments || [])

        setSelectedSupplierId((prev) => prev || sups[0]?.id || '')
        const preferredLoc =
          locs.find((l) => l.id === activeLocationId)?.id || locs[0]?.id || ''
        setReceivingLocationId((prev) => prev || preferredLoc)
      }
    } catch {
      // Fail safely
    } finally {
      setIsLoading(false)
    }
  }, [activeLocationId])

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
    setRows((prev) => prev.map((r) => (r.rowKey === rowKey ? { ...r, ...patch } : r)))
  }

  const removeRow = (rowKey: string) => {
    setRows((prev) => (prev.length > 1 ? prev.filter((r) => r.rowKey !== rowKey) : prev))
  }

  const addExistingRestockRow = (v: CatalogVariantOption) => {
    const newRow: DraftRow = {
      rowKey: `restock-${v.id}-${Date.now()}`,
      sku: v.sku,
      vendor_sku: v.vendor_sku || '',
      title: v.product?.title || v.sku,
      size: v.size || 'OS',
      quantity: 10,
      unit_cost: Number(v.cost_price) || 0,
      hsn_code: v.hsn_code || '610910',
      tax_rate_percent: 12,
      target_shelf_id: defaultShelfId,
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
    const generated: DraftRow[] = sizes.map((sz) => ({
      rowKey: `sr-${prefix}-${sz}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      sku: `${prefix}-${sz}`,
      vendor_sku: '',
      title,
      size: sz,
      quantity: qty,
      unit_cost: cost,
      hsn_code: '610910',
      tax_rate_percent: 12,
      target_shelf_id: defaultShelfId,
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
        ...item,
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
          notes: notes.trim() || null,
          items: validRows.map(({ rowKey: _rk, ...rest }) => rest),
        }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to commit inbound receipt')
      }

      setFeedback({
        type: 'success',
        inboundNumber: json.inboundNumber,
        newProductsCreated: json.newProductsCreated,
        message: `Receipt ${json.inboundNumber} committed: ${json.totalUnits} units put away into warehouse stock (${
          json.newProductsCreated || 0
        } new staged item(s) sent to Storefront Inventory for media & pricing).`,
      })
      setSupplierInvoiceNo('')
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
    <div className="space-y-4 font-mono pb-16">
      {/* Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 border-b border-chrome-800 pb-3">
        <div>
          <h1 className="text-base font-semibold text-zinc-100 flex items-center gap-2">
            <PackageCheck className="w-4 h-4 text-emerald-400" />
            <span>Inbound & Vendor Intake Desk</span>
          </h1>
          <p className="text-2xs text-zinc-400">
            Ingest vendor deliveries by Supplier ID, SKU & unit cost (WAC). New garments stage privately until published in Storefront Inventory.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Link href="/suppliers">
            <Button
              variant="terminal"
              size="sm"
              className="h-7 px-2.5 text-2xs bg-chrome-900 text-zinc-300 border border-chrome-800 hover:bg-chrome-850 flex items-center gap-1.5 rounded-none"
            >
              <Building2 className="w-3 h-3 text-zinc-400" /> Suppliers
            </Button>
          </Link>
          <Link href="/storefront-inventory?tab=inbound">
            <Button
              variant="terminal"
              size="sm"
              className="h-7 px-2.5 text-2xs bg-emerald-950/50 text-emerald-300 border border-emerald-700/70 hover:bg-emerald-900/60 flex items-center gap-1.5 rounded-none"
            >
              <Sparkles className="w-3 h-3" /> Storefront Inventory Queue
            </Button>
          </Link>
          <button
            type="button"
            onClick={loadInboundWorkspace}
            className="h-7 px-2.5 bg-chrome-900 hover:bg-chrome-850 border border-chrome-800 text-zinc-300 text-2xs flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3 h-3 ${isLoading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Mode Tabs */}
      <div className="flex items-center gap-1 border-b border-chrome-800">
        {[
          { id: 'intake' as const, label: 'Vendor Direct Intake', icon: Plus },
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
              className={`px-3.5 py-2 text-xs flex items-center gap-1.5 border-b-2 transition-colors ${
                active
                  ? 'border-emerald-500 text-white bg-chrome-900/70 font-semibold'
                  : 'border-transparent text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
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
                Vendor / Supplier *
              </label>
              <select
                value={selectedSupplierId}
                onChange={(e) => setSelectedSupplierId(e.target.value)}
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
                Supplier Invoice / Challan #
              </label>
              <input
                type="text"
                value={supplierInvoiceNo}
                onChange={(e) => setSupplierInvoiceNo(e.target.value)}
                placeholder="e.g. INV-VND-2026-841"
                className="w-full h-8 bg-chrome-950 border border-chrome-800 px-2.5 text-xs text-zinc-100 placeholder-zinc-600 focus:outline-none focus:border-emerald-500"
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
              <Button
                type="button"
                variant="terminal"
                size="sm"
                onClick={handleDownloadCsvTemplate}
                className="h-8 px-2.5 text-2xs bg-chrome-950 border-chrome-800 text-zinc-300 hover:text-white flex items-center gap-1.5 rounded-none"
              >
                <Download className="w-3 h-3 text-zinc-400" /> CSV Template
              </Button>
              <Button
                type="button"
                variant="terminal"
                size="sm"
                onClick={() => csvInputRef.current?.click()}
                className="h-8 px-2.5 text-2xs bg-chrome-950 border-emerald-800/70 text-emerald-300 hover:bg-emerald-950/40 flex items-center gap-1.5 rounded-none"
              >
                <Upload className="w-3 h-3" /> Bulk CSV Import (100+ SKUs)
              </Button>
              <Button
                type="button"
                variant="terminal"
                size="sm"
                onClick={() => setSizeRunOpen(true)}
                className="h-8 px-2.5 text-2xs bg-chrome-950 border-chrome-800 text-amber-300 hover:bg-chrome-850 flex items-center gap-1.5 rounded-none"
              >
                <Layers className="w-3 h-3" /> + Size Run (S–XL)
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => setRows((prev) => [...prev, createBlankRow(defaultShelfId)])}
                className="h-8 px-3 text-2xs bg-zinc-100 hover:bg-white text-zinc-950 font-semibold flex items-center gap-1 rounded-none"
              >
                <Plus className="w-3.5 h-3.5" /> Add Row
              </Button>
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

          {/* Manifest Entry Grid */}
          <div className="bg-chrome-900 border border-chrome-800 overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-chrome-800 bg-chrome-950 text-3xs uppercase tracking-wider text-zinc-400">
                  <th className="py-2 px-2.5">SKU *</th>
                  <th className="py-2 px-2.5">Vendor SKU</th>
                  <th className="py-2 px-2.5">Garment Style / Title *</th>
                  <th className="py-2 px-2.5 w-20">Size</th>
                  <th className="py-2 px-2.5 w-20">Qty *</th>
                  <th className="py-2 px-2.5 w-28">Unit Cost (₹) *</th>
                  <th className="py-2 px-2.5 w-24">HSN</th>
                  <th className="py-2 px-2.5">Putaway Bin</th>
                  <th className="py-2 px-2.5">Cost / WAC Mode</th>
                  <th className="py-2 px-2 w-10"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-chrome-800">
                {rows.map((r) => {
                  const matched = r.sku.trim()
                    ? variantBySku.get(r.sku.trim().toUpperCase())
                    : undefined
                  const wacPreview = matched
                    ? calculateWeightedAverageCost({
                        existingOnHand: matched.stock,
                        existingCost: Number(matched.cost_price) || 0,
                        incomingQty: r.quantity,
                        incomingCost: r.unit_cost,
                      })
                    : null

                  return (
                    <tr key={r.rowKey} className="hover:bg-chrome-850/40">
                      <td className="p-2">
                        <input
                          type="text"
                          value={r.sku}
                          onChange={(e) => updateRow(r.rowKey, { sku: e.target.value.toUpperCase() })}
                          placeholder="TG-VND-001-M"
                          className="w-36 h-8 bg-chrome-950 border border-chrome-800 px-2 text-xs text-white placeholder-zinc-600 focus:outline-none focus:border-emerald-500"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="text"
                          value={r.vendor_sku || ''}
                          onChange={(e) => updateRow(r.rowKey, { vendor_sku: e.target.value })}
                          placeholder="SUP-SKU"
                          className="w-28 h-8 bg-chrome-950 border border-chrome-800 px-2 text-xs text-zinc-200 placeholder-zinc-600 focus:outline-none focus:border-emerald-500"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="text"
                          value={r.title}
                          onChange={(e) => updateRow(r.rowKey, { title: e.target.value })}
                          placeholder="Garment title..."
                          className="w-52 h-8 bg-chrome-950 border border-chrome-800 px-2 text-xs text-white placeholder-zinc-600 focus:outline-none focus:border-emerald-500"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="text"
                          value={r.size}
                          onChange={(e) => updateRow(r.rowKey, { size: e.target.value.toUpperCase() })}
                          placeholder="M"
                          className="w-16 h-8 bg-chrome-950 border border-chrome-800 px-2 text-xs text-white text-center focus:outline-none focus:border-emerald-500"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="number"
                          min={1}
                          value={r.quantity}
                          onChange={(e) =>
                            updateRow(r.rowKey, { quantity: Math.max(1, parseInt(e.target.value, 10) || 1) })
                          }
                          className="w-16 h-8 bg-chrome-950 border border-chrome-800 px-2 text-xs text-white text-right tabular-nums focus:outline-none focus:border-emerald-500"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          value={r.unit_cost}
                          onChange={(e) =>
                            updateRow(r.rowKey, { unit_cost: Math.max(0, parseFloat(e.target.value) || 0) })
                          }
                          className="w-24 h-8 bg-chrome-950 border border-chrome-800 px-2 text-xs text-white text-right tabular-nums focus:outline-none focus:border-emerald-500"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="text"
                          value={r.hsn_code || ''}
                          onChange={(e) => updateRow(r.rowKey, { hsn_code: e.target.value })}
                          placeholder="610910"
                          className="w-20 h-8 bg-chrome-950 border border-chrome-800 px-2 text-xs text-zinc-300 focus:outline-none focus:border-emerald-500"
                        />
                      </td>
                      <td className="p-2">
                        <select
                          value={r.target_shelf_id || defaultShelfId}
                          onChange={(e) => updateRow(r.rowKey, { target_shelf_id: e.target.value })}
                          className="w-36 h-8 bg-chrome-950 border border-chrome-800 px-2 text-2xs text-zinc-200 focus:outline-none focus:border-emerald-500"
                        >
                          {locationShelves.map((sh) => (
                            <option key={sh.id} value={sh.id}>
                              {sh.coordinate}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="p-2 text-2xs">
                        {matched ? (
                          <div className="space-y-0.5">
                            <span className="px-1.5 py-0.5 bg-cyan-950/60 text-cyan-300 border border-cyan-800/60 text-3xs inline-block">
                              RESTOCK ({matched.stock} on hand)
                            </span>
                            <div className="text-3xs text-zinc-400">
                              WAC: {formatINR(Number(matched.cost_price) || 0)} &rarr;{' '}
                              <span className="text-emerald-400 font-semibold">
                                {formatINR(wacPreview ?? r.unit_cost)}
                              </span>
                            </div>
                          </div>
                        ) : (
                          <span className="px-1.5 py-0.5 bg-amber-950/50 text-amber-300 border border-amber-800/60 text-3xs">
                            NEW STAGED ITEM
                          </span>
                        )}
                      </td>
                      <td className="p-2 text-center">
                        <button
                          type="button"
                          onClick={() => removeRow(r.rowKey)}
                          className="p-1 text-zinc-500 hover:text-rose-400 transition-colors"
                          title="Remove row"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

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
                    <span className="text-2xs text-zinc-500">
                      {new Date(sh.received_at).toLocaleString()}
                    </span>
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

      {/* TAB 3: PURCHASE ORDERS & SPLIT-GRN */}
      {activeTab === 'po' && <PurchaseOrdersWorkbench />}

      {/* Size Run Generator Drawer */}
      <SlideOverDrawer
        isOpen={sizeRunOpen}
        onClose={() => setSizeRunOpen(false)}
        title="Add Vendor Size Run (S–XL)"
        description="Auto-generate 4 SKU lines grouped into one staged garment batch."
        width="md"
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
        width="sm"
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
