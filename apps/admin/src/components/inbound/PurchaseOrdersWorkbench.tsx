'use client'

import React, { useEffect, useState, useMemo } from 'react'
import {
  ClipboardList,
  Plus,
  RefreshCw,
  Building2,
  Warehouse,
  CheckCircle2,
  AlertCircle,
  Printer,
  Barcode as BarcodeIcon,
  Search,
  Scan,
  PackageCheck,
  Check,
  Tag,
  ArrowRight,
  ShieldCheck,
  Store,
  Layers,
  Sparkles,
  Split,
  Filter,
  X,
  Package,
} from 'lucide-react'
import { Button } from '@repo/ui'
import { createBrowserClient } from '@repo/supabase/browser'
import {
  getPurchaseOrderItems,
  type PurchaseOrder,
  type PurchaseOrderItem,
  type Supplier,
  type StoreLocation,
  type Shelf,
  type Product,
  type Category,
  type PutawaySuggestion,
} from '@repo/supabase/utils'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { SlideOverDrawer } from '@/components/ui/SlideOverDrawer'
import { useBarcodeScanner } from '@/lib/useBarcodeScanner'
import { PurchaseOrderPrintModal, type PurchaseOrderPrintData } from '@/components/ui/PrintTemplates'

const isUuid = (val: any): boolean =>
  typeof val === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val)

export interface VariantCatalogOption {
  id: string
  sku: string
  size: string
  cost_price: number | null
  stock: number
  hsn_code: string | null
  product_id: string
  product?: {
    id: string
    title: string
    price: number
    image_url: string | null
    category_id?: string | null
    category?: string | null
    material?: string | null
    edition?: string | null
    description?: string | null
  }
}

interface LineItemDraft {
  variantId: string
  sku: string
  title: string
  size: string
  hsn: string
  quantity: number
  unitCost: number
  gstPercent: number
  destinationLocationId?: string
  category?: string
  material?: string
}

interface LocationAllocationDraft {
  locationId: string
  locationCode: string
  locationName: string
  locationType: string
  shelfId: string
  qty: number
}

interface GrnLineItemState {
  orderItemId?: string
  variantId: string
  sku: string
  title: string
  size: string
  orderedQty: number
  receivedSoFar: number
  acceptedQty: number
  rejectedQty: number
  rejectionReason?: string
  unitCost: number
  allocations: LocationAllocationDraft[]
}

export interface LaunchGrnFromAsn {
  poId: string
  asnId: string
  challanNo?: string
  freightCost?: number
  dutyCost?: number
  otherLandedCost?: number
}

interface PurchaseOrdersWorkbenchProps {
  launchGrnFromAsn?: LaunchGrnFromAsn | null
  onAsnGrnLaunched?: () => void
}

export function PurchaseOrdersWorkbench({
  launchGrnFromAsn,
  onAsnGrnLaunched,
}: PurchaseOrdersWorkbenchProps = {}) {
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>([])
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const [locations, setLocations] = useState<StoreLocation[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [availableVariants, setAvailableVariants] = useState<VariantCatalogOption[]>([])
  const [shelvesByLocation, setShelvesByLocation] = useState<Record<string, Shelf[]>>({})
  const [isLoading, setIsLoading] = useState(true)
  const [searchQuery, setSearchQuery] = useState('')

  // Drawer 1: Create Purchase Order & Omnisearch Filter States
  const [createDrawerOpen, setCreateDrawerOpen] = useState(false)
  const [selectedSupplierId, setSelectedSupplierId] = useState('')
  const [destLocationId, setDestLocationId] = useState('')
  const [expectedDate, setExpectedDate] = useState('')
  const [lineItems, setLineItems] = useState<LineItemDraft[]>([])
  const [variantSearchQuery, setVariantSearchQuery] = useState('')
  const [variantCategoryFilter, setVariantCategoryFilter] = useState('all')
  const [showCatalogPicker, setShowCatalogPicker] = useState(false)
  const [isSubmittingPO, setIsSubmittingPO] = useState(false)
  const [createPoError, setCreatePoError] = useState<string | null>(null)

  // Drawer 2: Receive GRN & Multi-Location Split Putaway Workspace
  const [grnDrawerOpen, setGrnDrawerOpen] = useState(false)
  const [activePOForGrn, setActivePOForGrn] = useState<PurchaseOrder | null>(null)
  const [grnItems, setGrnItems] = useState<GrnLineItemState[]>([])
  const [grnChallanNumber, setGrnChallanNumber] = useState('')
  const [grnSupplierInvoiceDate, setGrnSupplierInvoiceDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [grnSupplierIrn, setGrnSupplierIrn] = useState('')
  const [grnIncomingEwbNo, setGrnIncomingEwbNo] = useState('')
  const [grnFreightCost, setGrnFreightCost] = useState('0')
  const [grnDutyCost, setGrnDutyCost] = useState('0')
  const [grnOtherCost, setGrnOtherCost] = useState('0')
  const [grnAsnId, setGrnAsnId] = useState<string | null>(null)
  const [isCommittingGrn, setIsCommittingGrn] = useState(false)
  const [grnError, setGrnError] = useState<string | null>(null)
  const [grnSuccess, setGrnSuccess] = useState<string | null>(null)
  const [grnSuggestions, setGrnSuggestions] = useState<Record<string, PutawaySuggestion | null>>({})

  // Modal 3: Print A4 Purchase Order
  const [printData, setPrintData] = useState<PurchaseOrderPrintData | null>(null)

  const loadData = async () => {
    setIsLoading(true)
    try {
      const [poRes, supRes, locRes, invRes, inboundRes, catRes] = await Promise.all([
        fetch('/api/admin/purchase-orders').then((r) => r.json()).catch(() => ({ purchaseOrders: [] })),
        fetch('/api/admin/suppliers').then((r) => r.json()).catch(() => ({ suppliers: [] })),
        fetch('/api/admin/locations').then((r) => r.json()).catch(() => ({ locations: [] })),
        fetch('/api/admin/storefront-inventory').then((r) => r.json()).catch(() => ({ products: [] })),
        fetch('/api/admin/inbound').then((r) => r.json()).catch(() => ({ catalogVariants: [] })),
        fetch('/api/admin/categories').then((r) => r.json()).catch(() => ({ categories: [] })),
      ])

      const pos: PurchaseOrder[] = Array.isArray(poRes?.purchaseOrders) ? poRes.purchaseOrders : []
      const sups: Supplier[] = Array.isArray(supRes?.suppliers) ? supRes.suppliers : []
      const locs: StoreLocation[] = Array.isArray(locRes?.locations) ? locRes.locations : []
      const prods: Product[] = Array.isArray(invRes?.products) ? invRes.products : []
      const vars: VariantCatalogOption[] = Array.isArray(inboundRes?.catalogVariants)
        ? inboundRes.catalogVariants
        : []
      const cats: Category[] = Array.isArray(catRes?.categories) ? catRes.categories : []

      setPurchaseOrders(pos)
      setSuppliers(sups)
      setLocations(locs)
      setProducts(prods)
      setAvailableVariants(vars)
      setCategories(cats)

      if (sups.length > 0 && !selectedSupplierId) setSelectedSupplierId(sups[0]?.id || '')
      if (locs.length > 0 && !destLocationId) setDestLocationId(locs[0]?.id || '')

      // Pre-fetch shelves for all active locations
      const shelfMap: Record<string, Shelf[]> = {}
      await Promise.all(
        locs.map(async (l) => {
          try {
            const shRes = await fetch(`/api/admin/shelves?locationId=${l.id}`).then((r) => r.json()).catch(() => ({ shelves: [] }))
            shelfMap[l.id] = Array.isArray(shRes?.shelves) ? shRes.shelves : []
          } catch {
            shelfMap[l.id] = []
          }
        })
      )
      setShelvesByLocation(shelfMap)
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    loadData()
  }, [])

  useEffect(() => {
    if (!launchGrnFromAsn || purchaseOrders.length === 0) return
    const targetPo = purchaseOrders.find((p) => p.id === launchGrnFromAsn.poId)
    if (targetPo) {
      void openGrnWorkspace(targetPo, launchGrnFromAsn)
      onAsnGrnLaunched?.()
    }
  }, [launchGrnFromAsn, purchaseOrders])

  // Hardware Scanner Integration for GRN Putaway Workspace
  useBarcodeScanner({
    onScan: (scanned) => {
      const code = scanned.trim().toUpperCase()
      if (!grnDrawerOpen) return

      // Scan garment SKU to increment accepted quantity
      setGrnItems((prev) =>
        prev.map((item) => {
          if (item.sku.toUpperCase() === code) {
            const nextAccepted = Math.min(item.orderedQty, item.acceptedQty + 1)
            // Auto-increment storefront allocation first
            const updatedAllocations = item.allocations.map((a, idx) => {
              if (idx === 0) return { ...a, qty: a.qty + 1 }
              return a
            })
            return {
              ...item,
              acceptedQty: nextAccepted,
              allocations: updatedAllocations,
            }
          }
          return item
        })
      )
    },
  })

  // Group available variants by parent product title for clean optgroup dropdowns
  const groupedVariants = useMemo(() => {
    const groups: Record<string, VariantCatalogOption[]> = {}
    for (const v of availableVariants) {
      const title = v.product?.title || 'Catalog Garments'
      if (!groups[title]) groups[title] = []
      groups[title].push(v)
    }
    return Object.entries(groups)
  }, [availableVariants])

  // Omnisearch filter matching title, SKU, size, category, material, edition, HSN, and description
  const filteredCatalogVariants = useMemo(() => {
    const q = variantSearchQuery.toLowerCase().trim()
    const catFilter = variantCategoryFilter.toLowerCase().trim()

    return availableVariants.filter((v) => {
      const p = v.product

      // Category filter check
      if (catFilter !== 'all') {
        const catDirect = (p?.category || '').toLowerCase()
        const catObj = categories.find((c) => c.id === p?.category_id)
        const catObjName = (catObj?.name || '').toLowerCase()
        if (!catDirect.includes(catFilter) && !catObjName.includes(catFilter)) {
          return false
        }
      }

      if (!q) return true

      // Omnisearch matching EVERYTHING
      const titleMatch = (p?.title || '').toLowerCase().includes(q)
      const skuMatch = (v.sku || '').toLowerCase().includes(q)
      const sizeMatch = (v.size || '').toLowerCase().includes(q)
      const categoryMatch = (p?.category || '').toLowerCase().includes(q)
      const materialMatch = (p?.material || '').toLowerCase().includes(q)
      const editionMatch = (p?.edition || '').toLowerCase().includes(q)
      const hsnMatch = (v.hsn_code || '').toLowerCase().includes(q)
      const descMatch = (p?.description || '').toLowerCase().includes(q)

      return (
        titleMatch ||
        skuMatch ||
        sizeMatch ||
        categoryMatch ||
        materialMatch ||
        editionMatch ||
        hsnMatch ||
        descMatch
      )
    })
  }, [availableVariants, variantSearchQuery, variantCategoryFilter, categories])

  // Add specific variant directly to PO line items
  const addVariantToPO = (v: VariantCatalogOption, qty: number = 10) => {
    const existingIndex = lineItems.findIndex((li) => li.variantId === v.id)
    if (existingIndex >= 0) {
      setLineItems((prev) =>
        prev.map((it, idx) =>
          idx === existingIndex ? { ...it, quantity: it.quantity + qty } : it
        )
      )
      return
    }

    const defaultCost =
      Number(v.cost_price) > 0
        ? Number(v.cost_price)
        : Math.round(Number(v.product?.price || 1000) * 0.4)

    setLineItems((prev) => [
      ...prev,
      {
        variantId: v.id,
        sku: v.sku,
        title: v.product?.title || 'Garment Item',
        size: v.size || 'OS',
        hsn: v.hsn_code || '6201.11',
        quantity: qty,
        unitCost: defaultCost,
        gstPercent: 12,
        destinationLocationId: destLocationId || locations[0]?.id,
        category: v.product?.category || '',
        material: v.product?.material || '',
      },
    ])
  }

  // Quick add all sizes belonging to a specific product
  const addAllSizesForProduct = (productId: string) => {
    const prodsVars = availableVariants.filter((v) => v.product_id === productId)
    for (const v of prodsVars) {
      addVariantToPO(v, 10)
    }
  }

  // Open Create PO Drawer
  const openCreatePo = () => {
    setCreatePoError(null)
    setVariantSearchQuery('')
    setVariantCategoryFilter('all')
    setShowCatalogPicker(false)

    const today = new Date()
    today.setDate(today.getDate() + 14)
    setExpectedDate(today.toISOString().slice(0, 10))

    if (availableVariants.length > 0) {
      const first = availableVariants[0]!
      const defaultCost =
        Number(first.cost_price) > 0
          ? Number(first.cost_price)
          : Math.round(Number(first.product?.price || 1000) * 0.4)

      setLineItems([
        {
          variantId: first.id,
          sku: first.sku,
          title: first.product?.title || 'Garment Item',
          size: first.size || 'OS',
          hsn: first.hsn_code || '6201.11',
          quantity: 20,
          unitCost: defaultCost,
          gstPercent: 12,
          destinationLocationId: destLocationId || locations[0]?.id,
          category: first.product?.category || '',
          material: first.product?.material || '',
        },
      ])
    } else {
      setLineItems([])
    }
    setCreateDrawerOpen(true)
  }

  const addLineItem = () => {
    if (availableVariants.length === 0) {
      setCreatePoError('No catalog product variants found in database. Please create products under Catalog first.')
      return
    }

    // Pick first variant not already in the line items, or fallback to first
    const selectedVariantIds = new Set(lineItems.map((li) => li.variantId))
    const candidate = availableVariants.find((v) => !selectedVariantIds.has(v.id)) || availableVariants[0]!
    addVariantToPO(candidate, 10)
  }

  const removeLineItem = (index: number) => {
    setLineItems((prev) => prev.filter((_, idx) => idx !== index))
  }

  // Calculated PO totals
  const poSubtotal = useMemo(() => {
    return lineItems.reduce((sum, it) => sum + it.quantity * it.unitCost, 0)
  }, [lineItems])

  const poTaxAmount = useMemo(() => {
    return lineItems.reduce((sum, it) => sum + it.quantity * it.unitCost * (it.gstPercent / 100), 0)
  }, [lineItems])

  const poGrandTotal = poSubtotal + poTaxAmount

  // Create PO with real Line Items persisted in Supabase
  const handleCreatePO = async (e: React.FormEvent) => {
    e.preventDefault()
    if (lineItems.length === 0) {
      setCreatePoError('Please add at least one line item to the Purchase Order.')
      return
    }

    // Validate that every line item has a real UUID
    for (const it of lineItems) {
      if (!isUuid(it.variantId)) {
        setCreatePoError(
          `Line item "${it.title}" does not have a valid variant selected. Please select a valid garment and size.`
        )
        return
      }
    }

    setIsSubmittingPO(true)
    setCreatePoError(null)

    try {
      const today = new Date().toISOString().slice(0, 10).replace(/-/g, '')
      const randSeq = Math.floor(1000 + Math.random() * 9000)
      const poNumber = `PO-${today}-${randSeq}`

      const supabase = createBrowserClient()
      const {
        data: { session },
      } = await supabase.auth.getSession()
      const currentUserId = session?.user?.id && isUuid(session.user.id) ? session.user.id : null

      const res = await fetch('/api/admin/purchase-orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          poData: {
            po_number: poNumber,
            supplier_id: selectedSupplierId,
            destination_location_id: destLocationId,
            status: 'issued',
            expected_delivery_date: expectedDate,
            subtotal: poSubtotal,
            tax_amount: poTaxAmount,
            total_amount: poGrandTotal,
            created_by: currentUserId,
          },
          items: lineItems.map((it) => ({
            variant_id: it.variantId,
            hsn_code: it.hsn || '610910',
            quantity_ordered: it.quantity,
            unit_cost: it.unitCost,
            tax_rate_percent: it.gstPercent,
            tax_amount: it.quantity * it.unitCost * (it.gstPercent / 100),
            line_total: it.quantity * it.unitCost * (1 + it.gstPercent / 100),
            destination_location_id: it.destinationLocationId || destLocationId,
          })),
        }),
      })

      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to create purchase order')
      }

      setCreateDrawerOpen(false)
      loadData()
    } catch (err: any) {
      setCreatePoError(err?.message || 'Failed to issue Purchase Order')
    } finally {
      setIsSubmittingPO(false)
    }
  }

  // Open Receive GRN & Multi-Location Split Putaway Workspace
  const openGrnWorkspace = async (po: PurchaseOrder, asnOverrides?: LaunchGrnFromAsn | null) => {
    setActivePOForGrn(po)
    setGrnError(null)
    setGrnSuccess(null)
    setGrnChallanNumber(asnOverrides?.challanNo || `DC-${po.po_number.replace('PO-', '')}`)
    setGrnSupplierInvoiceDate(new Date().toISOString().slice(0, 10))
    setGrnSupplierIrn('')
    setGrnIncomingEwbNo('')
    setGrnFreightCost(String(asnOverrides?.freightCost ?? 0))
    setGrnDutyCost(String(asnOverrides?.dutyCost ?? 0))
    setGrnOtherCost(String(asnOverrides?.otherLandedCost ?? 0))
    setGrnAsnId(asnOverrides?.asnId || null)

    try {
      const supabase = createBrowserClient()
      // Fetch actual line items belonging to this PO from authenticated server API
      const itemsRes = await fetch(`/api/admin/purchase-orders?poId=${encodeURIComponent(po.id)}`, {
        cache: 'no-store',
      }).then((r) => r.json()).catch(() => null)
      const poItems =
        Array.isArray(itemsRes?.items) && itemsRes.items.length > 0
          ? itemsRes.items
          : await getPurchaseOrderItems(supabase, po.id)

      if (poItems && poItems.length > 0) {
        setGrnItems(
          poItems.map((item: any) => {
            const pendingQty = Math.max(0, item.quantity_ordered - (item.quantity_received || 0))
            const initialAllocations: LocationAllocationDraft[] = locations.map((loc) => {
              const locShelves = shelvesByLocation[loc.id] || []
              const isWarehouse = loc.type === 'warehouse' || loc.code.includes('WH')
              return {
                locationId: loc.id,
                locationCode: loc.code,
                locationName: loc.name,
                locationType: loc.type,
                shelfId: locShelves[0]?.id || '',
                qty: isWarehouse ? pendingQty : 0,
              }
            })

            return {
              orderItemId: item.id,
              variantId: item.variant_id,
              sku: item.variant?.sku || `SKU-ITEM-${item.id.slice(0, 4)}`,
              title: item.variant?.product?.title || 'Garment Item',
              size: item.variant?.size || 'OS',
              orderedQty: item.quantity_ordered,
              receivedSoFar: item.quantity_received || 0,
              acceptedQty: pendingQty,
              rejectedQty: 0,
              unitCost: Number(item.unit_cost) || 0,
              allocations: initialAllocations,
            }
          })
        )

        // Fetch directed putaway suggestions for each item x location in background
        const pairs: Array<{ key: string; locationId: string; variantId: string; qty: number }> = []
        for (const item of poItems) {
          if (!item?.variant_id) continue
          const pendingQty = Math.max(1, item.quantity_ordered - (item.quantity_received || 0))
          for (const loc of locations) {
            pairs.push({
              key: `${loc.id}:${item.variant_id}`,
              locationId: loc.id,
              variantId: item.variant_id,
              qty: pendingQty,
            })
          }
        }
        void Promise.all(
          pairs.map(async (pair) => {
            try {
              const res = await fetch(
                `/api/admin/shelves/suggest-putaway?locationId=${encodeURIComponent(pair.locationId)}&variantId=${encodeURIComponent(pair.variantId)}&quantity=${pair.qty}`,
                { cache: 'no-store' }
              )
              const json = await res.json().catch(() => ({}))
              const top: PutawaySuggestion | null =
                res.ok && json?.success && Array.isArray(json.suggestions) && json.suggestions.length > 0
                  ? json.suggestions[0]
                  : null
              return [pair.key, top] as const
            } catch {
              return [pair.key, null] as const
            }
          })
        ).then((entries) => {
          setGrnSuggestions(Object.fromEntries(entries))
        })
      } else {
        setGrnItems([])
        setGrnError(`Purchase Order ${po.po_number} has no line items configured. Cannot receive GRN without line items.`)
      }

      setGrnDrawerOpen(true)
    } catch (err: any) {
      setGrnError('Failed to initialize GRN workspace: ' + err.message)
    }
  }

  // Quick Split Helper Preset
  const applyPresetSplit = (itemIdx: number, preset: '100_storefront' | 'equal_boutiques' | '50_50') => {
    setGrnItems((prev) =>
      prev.map((item, idx) => {
        if (idx !== itemIdx) return item

        const total = item.acceptedQty
        const whLoc = item.allocations.find((a) => a.locationType === 'warehouse' || a.locationCode.includes('WH'))
        const boutiqueLocs = item.allocations.filter((a) => a.locationType !== 'warehouse' && !a.locationCode.includes('WH'))

        let newAllocations = [...item.allocations]

        if (preset === '100_storefront') {
          newAllocations = item.allocations.map((a) => ({
            ...a,
            qty: a.locationId === whLoc?.locationId ? total : 0,
          }))
        } else if (preset === 'equal_boutiques') {
          const count = Math.max(1, boutiqueLocs.length)
          const share = Math.floor(total / count)
          let remainder = total % count
          newAllocations = item.allocations.map((a) => {
            if (a.locationId === whLoc?.locationId) return { ...a, qty: 0 }
            const allocated = share + (remainder > 0 ? 1 : 0)
            if (remainder > 0) remainder--
            return { ...a, qty: allocated }
          })
        } else if (preset === '50_50') {
          const whQty = Math.ceil(total / 2)
          const remainingForStores = total - whQty
          const count = Math.max(1, boutiqueLocs.length)
          const storeShare = Math.floor(remainingForStores / count)
          let rem = remainingForStores % count
          newAllocations = item.allocations.map((a) => {
            if (a.locationId === whLoc?.locationId) return { ...a, qty: whQty }
            const allocated = storeShare + (rem > 0 ? 1 : 0)
            if (rem > 0) rem--
            return { ...a, qty: allocated }
          })
        }

        return { ...item, allocations: newAllocations }
      })
    )
  }

  // Commit Multi-Location Split GRN Putaway via Atomic RPC
  const handleCommitGrn = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!activePOForGrn) return
    if (grnItems.length === 0) {
      setGrnError('No purchase order line items are present to receive.')
      return
    }

    // Validation: Verify that each item's split allocations sum to acceptedQty
    for (const item of grnItems) {
      const sumAllocated = item.allocations.reduce((sum, a) => sum + (Number(a.qty) || 0), 0)
      if (sumAllocated !== item.acceptedQty) {
        setGrnError(
          `Allocation mismatch for "${item.title} (${item.sku})": Accepted units = ${item.acceptedQty}, but total allocated across locations = ${sumAllocated}. Please balance all units before committing.`
        )
        return
      }

      // Verify that any destination with qty > 0 has a valid shelf selected
      for (const alloc of item.allocations) {
        if (alloc.qty > 0 && !alloc.shelfId) {
          setGrnError(
            `Please select a valid putaway shelf for location "${alloc.locationCode}" for item "${item.title}".`
          )
          return
        }
      }
    }

    setIsCommittingGrn(true)
    setGrnError(null)
    setGrnSuccess(null)

    try {
      const itemsPayload = grnItems
        .filter((item) => item.acceptedQty > 0 || (item.rejectedQty || 0) > 0)
        .map((item) => ({
          poItemId: item.orderItemId && isUuid(item.orderItemId) ? item.orderItemId : null,
          variantId: item.variantId,
          unitCost: item.unitCost,
          rejectedQty: item.rejectedQty || 0,
          destinations: item.allocations
            .filter((a) => a.qty > 0)
            .map((a) => ({
              locationId: a.locationId,
              shelfId: a.shelfId,
              qtyReceived: a.qty,
              qtyRejected: 0,
            })),
        }))

      const response = await fetch(`/api/admin/purchase-orders/${activePOForGrn.id}/grn`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key':
            typeof crypto !== 'undefined' && crypto.randomUUID
              ? crypto.randomUUID()
              : `${Date.now()}-${Math.random()}`,
        },
        body: JSON.stringify({
          challanNumber: grnChallanNumber || null,
          supplierInvoiceNo: grnChallanNumber || null,
          supplierInvoiceDate: grnSupplierInvoiceDate || null,
          supplierIrn: grnSupplierIrn.trim() || null,
          incomingEwbNo: grnIncomingEwbNo.trim() || null,
          freightCost: Math.max(0, parseFloat(grnFreightCost) || 0),
          dutyCost: Math.max(0, parseFloat(grnDutyCost) || 0),
          otherLandedCost: Math.max(0, parseFloat(grnOtherCost) || 0),
          asnId: grnAsnId || null,
          items: itemsPayload,
        }),
      })

      const res = await response.json()
      if (!response.ok || !res.success) {
        throw new Error(res?.error || 'Failed to commit split GRN')
      }

      const totalAccepted =
        typeof res.totalAccepted === 'number'
          ? res.totalAccepted
          : grnItems.reduce((acc, it) => acc + it.acceptedQty, 0)
      const totalRejected =
        typeof res.totalRejected === 'number'
          ? res.totalRejected
          : grnItems.reduce((acc, it) => acc + (it.rejectedQty || 0), 0)
      const dbnNote =
        Array.isArray(res.draftDebitNoteIds) && res.draftDebitNoteIds.length > 0
          ? ` Draft Purchase Debit Note(s) created for rejected qty.`
          : ''
      const bridgeNote = res.purchaseTaxInvoiceId
        ? ` Tax ledger recorded (ITC: ${res.itcEligibility || 'eligible'}).`
        : ''
      const warningNote = res.taxBridgeWarning ? ` Note: ${res.taxBridgeWarning}` : ''
      setGrnSuccess(
        `GRN ${res.grnNumber} Confirmed! ${totalAccepted} units stocked into sellable shelves; ${totalRejected > 0 ? `${totalRejected} QC-rejected units routed to Quarantine` : '0 defects'} (Landed Cost Prorated: ₹${(res.totalLandedCost ?? 0).toLocaleString()}).${bridgeNote}${dbnNote}${warningNote}`
      )
      setTimeout(() => {
        setGrnDrawerOpen(false)
        loadData()
      }, 1500)
    } catch (err: any) {
      setGrnError(err?.message || 'GRN multi-location putaway transaction failed')
    } finally {
      setIsCommittingGrn(false)
    }
  }

  // Print A4 Commercial PO using real purchase_order_items
  const handlePrintPO = async (po: PurchaseOrder) => {
    const sup = suppliers.find((s) => s.id === po.supplier_id)
    const loc = locations.find((l) => l.id === po.destination_location_id)

    let poItems: any[] = []
    try {
      const res = await fetch(`/api/admin/purchase-orders?poId=${encodeURIComponent(po.id)}`, {
        cache: 'no-store',
      })
      const json = await res.json().catch(() => ({}))
      if (Array.isArray(json?.items)) {
        poItems = json.items
      }
    } catch {
      // Fall back to direct helper only if API fetch failed
      try {
        poItems = await getPurchaseOrderItems(createBrowserClient(), po.id)
      } catch {}
    }

    if (poItems.length === 0) {
      setGrnError(`PO ${po.po_number} has no line items to print.`)
      return
    }

    setPrintData({
      poNumber: po.po_number,
      createdDate: po.created_at ? new Date(po.created_at).toLocaleDateString() : 'Today',
      expectedDate: po.expected_delivery_date,
      vendorCode: sup?.vendor_code || 'SUP-01',
      vendorName: sup?.name || 'Supplier',
      vendorGstin: sup?.gstin || '—',
      vendorAddress: [sup?.address_line1, sup?.city, sup?.state].filter(Boolean).join(', ') || '—',
      deliveryLocationCode: loc?.code || 'HUB',
      deliveryLocationName: loc?.name || 'Destination Hub',
      deliveryGstin: loc?.gstin || '—',
      deliveryAddress: [loc?.address_line1, loc?.city].filter(Boolean).join(', ') || '—',
      items: poItems.map((item) => {
        const qty = Number(item.quantity_ordered) || 0
        const unitCost = Number(item.unit_cost) || 0
        const gstPercent = Number(item.tax_rate_percent) || 12
        return {
          sku: item.variant?.sku || `VAR-${String(item.variant_id || '').slice(0, 6)}`,
          title: item.variant?.product?.title || 'Garment Item',
          size: item.variant?.size || 'OS',
          hsn: item.hsn_code || '6201.11',
          quantity: qty,
          unitCost,
          gstPercent,
          lineTotal: Number(item.line_total) || qty * unitCost,
        }
      }),
      subtotal: po.subtotal,
      taxAmount: po.tax_amount,
      totalAmount: po.total_amount,
    })
  }

  const filteredPOs = purchaseOrders.filter((po) => {
    if (!searchQuery.trim()) return true
    const q = searchQuery.toLowerCase().trim()
    return po.po_number.toLowerCase().includes(q) || po.status.toLowerCase().includes(q)
  })

  return (
    <div className="space-y-4 font-mono pb-16">
      {/* Top Header Bar */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 border-b border-chrome-800 pb-3">
        <div>
          <h1 className="text-base font-semibold text-zinc-100 flex items-center gap-2">
            <ClipboardList className="w-4 h-4 text-emerald-400" />
            <span>Inbound Supply Chain — PO & Multi-Location Split Putaway</span>
          </h1>
          <p className="text-2xs text-zinc-400">
            Issue vendor POs, split incoming stock between Storefront (App Inventory) and Physical Stores, and execute shelf putaway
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
            onClick={openCreatePo}
            className="h-7 px-3 text-2xs bg-zinc-100 hover:bg-white text-zinc-950 font-semibold flex items-center gap-1.5 rounded-none"
          >
            <Plus className="w-3.5 h-3.5" /> Issue Purchase Order
          </Button>
        </div>
      </div>

      {/* Filter / Search Bar */}
      <div className="p-2 bg-chrome-900 border border-chrome-800 flex items-center justify-between gap-3 text-xs">
        <div className="flex-1 max-w-sm relative">
          <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-2.5" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search PO Number, Status..."
            className="w-full bg-chrome-950 border border-chrome-800 pl-8 pr-3 py-1.5 text-xs text-zinc-100 placeholder-zinc-500 focus:outline-none focus:border-zinc-400"
          />
        </div>
        <div className="text-2xs text-zinc-500 tabular-nums">
          {filteredPOs.length} Procurement Manifests
        </div>
      </div>

      {/* Purchase Orders Table */}
      <div className="bg-chrome-900 border border-chrome-800 overflow-x-auto">
        <table className="w-full text-left text-xs border-collapse">
          <thead>
            <tr className="border-b border-chrome-800 bg-chrome-950 text-3xs uppercase tracking-wider text-zinc-400">
              <th className="py-2.5 px-3 font-semibold">PO Number</th>
              <th className="py-2.5 px-3 font-semibold">Vendor Partner</th>
              <th className="py-2.5 px-3 font-semibold">Default Destination</th>
              <th className="py-2.5 px-3 font-semibold">Expected Delivery</th>
              <th className="py-2.5 px-3 font-semibold text-right">Committed Value</th>
              <th className="py-2.5 px-3 font-semibold">Status</th>
              <th className="py-2.5 px-3 font-semibold text-right">Inbound / Print Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-chrome-800">
            {filteredPOs.map((po) => {
              const sup = suppliers.find((s) => s.id === po.supplier_id)
              const dest = locations.find((l) => l.id === po.destination_location_id)

              return (
                <tr key={po.id} className="hover:bg-chrome-850 transition-colors">
                  {/* PO # */}
                  <td className="py-2.5 px-3 font-bold text-zinc-100 tabular-nums">
                    <div className="flex items-center gap-1.5">
                      <ClipboardList className="w-3.5 h-3.5 text-zinc-500" />
                      <span>{po.po_number}</span>
                    </div>
                  </td>

                  {/* Supplier */}
                  <td className="py-2.5 px-3">
                    <div className="font-semibold text-zinc-200">{sup?.name || 'Lanificio Cerruti'}</div>
                    <div className="text-3xs text-zinc-500 uppercase">{sup?.vendor_code || 'SUP-01'}</div>
                  </td>

                  {/* Destination */}
                  <td className="py-2.5 px-3 font-mono text-2xs text-zinc-300">
                    <div className="flex items-center gap-1">
                      <Warehouse className="w-3 h-3 text-cyan-400" />
                      <span className="font-semibold">{dest?.code || 'BLR-WH01'}</span>
                    </div>
                    <span className="text-3xs text-zinc-500 truncate block max-w-[120px]">{dest?.name}</span>
                  </td>

                  {/* Expected Date */}
                  <td className="py-2.5 px-3 text-2xs text-zinc-400 tabular-nums">
                    {po.expected_delivery_date}
                  </td>

                  {/* Committed Value */}
                  <td className="py-2.5 px-3 text-right font-bold text-zinc-100 tabular-nums">
                    ₹{Number(po.total_amount).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </td>

                  {/* Status */}
                  <td className="py-2.5 px-3">
                    <StatusBadge variant={po.status} dot />
                  </td>

                  {/* Actions */}
                  <td className="py-2.5 px-3 text-right">
                    <div className="flex items-center justify-end gap-1.5">
                      {/* Draft PO: Approve/Issue & Edit Date */}
                      {po.status === 'draft' && (
                        <>
                          <button
                            type="button"
                            onClick={async () => {
                              const nextDate = window.prompt(
                                `Edit expected delivery date for ${po.po_number} (YYYY-MM-DD):`,
                                po.expected_delivery_date || ''
                              )
                              if (!nextDate || !nextDate.trim()) return
                              const res = await fetch('/api/admin/purchase-orders', {
                                method: 'PATCH',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({
                                  action: 'edit',
                                  poId: po.id,
                                  expected_delivery_date: nextDate.trim(),
                                }),
                              })
                              const json = await res.json().catch(() => ({}))
                              if (!res.ok) {
                                alert(json.error || 'Failed to update draft PO')
                              } else {
                                void loadData()
                              }
                            }}
                            className="px-2 py-1 text-2xs bg-chrome-800 hover:bg-chrome-750 text-zinc-200 border border-chrome-700 transition-colors"
                          >
                            Edit Draft
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              if (!confirm(`Approve and issue ${po.po_number}?`)) return
                              const res = await fetch('/api/admin/purchase-orders', {
                                method: 'PATCH',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ action: 'approve', poId: po.id }),
                              })
                              const json = await res.json().catch(() => ({}))
                              if (!res.ok) {
                                alert(json.error || 'Failed to approve PO')
                              } else {
                                void loadData()
                              }
                            }}
                            className="px-2 py-1 text-2xs bg-cyan-950/50 hover:bg-cyan-900/50 text-cyan-300 border border-cyan-700/70 transition-colors font-semibold"
                          >
                            Approve & Issue
                          </button>
                        </>
                      )}

                      {/* Receive & Split GRN Trigger */}
                      {po.status !== 'received' && po.status !== 'cancelled' && po.status !== 'draft' && (
                        <button
                          onClick={() => openGrnWorkspace(po)}
                          className="px-2 py-1 text-2xs bg-emerald-950/40 hover:bg-emerald-900/40 text-emerald-400 border border-emerald-800/60 transition-colors flex items-center gap-1 font-semibold"
                        >
                          <Split className="w-3 h-3" />
                          <span>Receive & Split GRN</span>
                        </button>
                      )}

                      {/* Cancel PO */}
                      {po.status !== 'received' && po.status !== 'cancelled' && (
                        <button
                          type="button"
                          onClick={async () => {
                            if (!confirm(`Cancel Purchase Order ${po.po_number}? This cannot be undone.`)) return
                            const res = await fetch('/api/admin/purchase-orders', {
                              method: 'PATCH',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ action: 'cancel', poId: po.id }),
                            })
                            const json = await res.json().catch(() => ({}))
                            if (!res.ok) {
                              alert(json.error || 'Failed to cancel PO')
                            } else {
                              void loadData()
                            }
                          }}
                          className="px-2 py-1 text-2xs bg-rose-950/30 hover:bg-rose-900/40 text-rose-400 border border-rose-800/60 transition-colors"
                        >
                          Cancel
                        </button>
                      )}

                      {/* Print A4 Commercial PO */}
                      <button
                        onClick={() => handlePrintPO(po)}
                        className="p-1 text-zinc-400 hover:text-zinc-100 hover:bg-chrome-800 transition-colors border border-transparent hover:border-chrome-700"
                        title="Print A4 Commercial Purchase Order"
                      >
                        <Printer className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              )
            })}

            {filteredPOs.length === 0 && !isLoading && (
              <tr>
                <td colSpan={7} className="py-12 text-center text-xs text-zinc-500">
                  No purchase orders found matching criteria.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* DRAWER 1: Issue Purchase Order */}
      <SlideOverDrawer
        isOpen={createDrawerOpen}
        onClose={() => setCreateDrawerOpen(false)}
        title="Issue Commercial Purchase Order"
        description="Specify manufacturing partner, destination receiving warehouse, line items, and wholesale terms."
        width="max-w-3xl"
      >
        <form onSubmit={handleCreatePO} className="space-y-4">
          {createPoError && (
            <div className="p-3 bg-rose-950/40 border border-rose-800/60 text-rose-300 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{createPoError}</span>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
                Supplier Vendor *
              </label>
              <select
                value={selectedSupplierId}
                onChange={(e) => setSelectedSupplierId(e.target.value)}
                required
                className="w-full bg-chrome-950 border border-chrome-800 px-3 py-1.5 text-xs text-zinc-100 focus:outline-none"
              >
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.vendor_code})
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
                Default Receiving Node *
              </label>
              <select
                value={destLocationId}
                onChange={(e) => setDestLocationId(e.target.value)}
                required
                className="w-full bg-chrome-950 border border-chrome-800 px-3 py-1.5 text-xs text-zinc-100 focus:outline-none"
              >
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.code} — {l.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
              Expected Delivery Date *
            </label>
            <input
              type="date"
              value={expectedDate}
              onChange={(e) => setExpectedDate(e.target.value)}
              required
              className="w-full bg-chrome-950 border border-chrome-800 px-3 py-1.5 text-xs text-zinc-100 focus:outline-none"
            />
          </div>

          {/* Catalog Omnisearch & Category Filter Bar */}
          <div className="pt-2 border-t border-chrome-800 space-y-2">
            <div className="flex justify-between items-center">
              <div>
                <span className="text-2xs uppercase tracking-wider text-zinc-200 font-semibold block flex items-center gap-1.5">
                  <Search className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Search Catalog Garments</span>
                </span>
                <span className="text-3xs text-zinc-500">
                  Filter by category, garment name, SKU, size, material, or fabric
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowCatalogPicker((prev) => !prev)}
                className={`px-2.5 py-1 text-2xs border flex items-center gap-1.5 font-semibold transition-colors shrink-0 ${
                  showCatalogPicker || variantSearchQuery || variantCategoryFilter !== 'all'
                    ? 'bg-cyan-950/60 border-cyan-700/60 text-cyan-300'
                    : 'bg-chrome-800 border-chrome-700 text-zinc-300 hover:bg-chrome-750'
                }`}
              >
                <Filter className="w-3 h-3" />
                <span>
                  {showCatalogPicker ? 'Collapse Catalog' : 'Browse Catalog'} (
                  {filteredCatalogVariants.length})
                </span>
              </button>
            </div>

            {/* Filter Controls Row */}
            <div className="bg-chrome-900 border border-chrome-800 p-2 space-y-2">
              <div className="flex flex-col sm:flex-row gap-2">
                {/* Category Selector Filter */}
                <div className="sm:w-52 shrink-0">
                  <select
                    value={variantCategoryFilter}
                    onChange={(e) => {
                      setVariantCategoryFilter(e.target.value)
                      setShowCatalogPicker(true)
                    }}
                    className="w-full bg-chrome-950 border border-chrome-800 px-2 py-1.5 text-xs text-zinc-200 focus:outline-none focus:border-cyan-400 font-mono"
                  >
                    <option value="all">All Categories ({categories.length})</option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Omnisearch Input */}
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-2.5" />
                  <input
                    type="text"
                    value={variantSearchQuery}
                    onChange={(e) => {
                      setVariantSearchQuery(e.target.value)
                      setShowCatalogPicker(true)
                    }}
                    placeholder="Search garment title, SKU, size, category, fabric, material..."
                    className="w-full pl-8 pr-7 py-1.5 bg-chrome-950 border border-chrome-800 text-xs text-zinc-100 placeholder-zinc-500 focus:outline-none focus:border-cyan-400 font-mono"
                  />
                  {variantSearchQuery && (
                    <button
                      type="button"
                      onClick={() => setVariantSearchQuery('')}
                      className="absolute right-2 top-2 text-zinc-500 hover:text-zinc-200"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Active Filter Pill Strip */}
              {(variantSearchQuery || variantCategoryFilter !== 'all') && (
                <div className="flex items-center justify-between text-3xs text-zinc-400 pt-1 border-t border-chrome-800/60 font-mono">
                  <span>
                    Found <strong className="text-cyan-300">{filteredCatalogVariants.length}</strong> matching item variants
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setVariantSearchQuery('')
                      setVariantCategoryFilter('all')
                    }}
                    className="text-cyan-400 hover:underline"
                  >
                    Clear Search & Filters
                  </button>
                </div>
              )}
            </div>

            {/* Quick-Add Results Cards Panel */}
            {(showCatalogPicker || variantSearchQuery || variantCategoryFilter !== 'all') && (
              <div className="border border-cyan-900/60 bg-chrome-950 p-2.5 space-y-2 max-h-64 overflow-y-auto">
                <div className="flex justify-between items-center text-3xs uppercase tracking-wider text-cyan-400 font-semibold">
                  <span>Catalog Garments & Variants</span>
                  <span>Click to add directly to PO</span>
                </div>

                {filteredCatalogVariants.length === 0 ? (
                  <div className="py-6 text-center text-xs text-zinc-500 font-mono">
                    No garments match your search criteria. Try a different keyword or category.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {filteredCatalogVariants.slice(0, 24).map((v) => {
                      const isAlreadyInPo = lineItems.some((li) => li.variantId === v.id)
                      const defaultCost =
                        Number(v.cost_price) > 0
                          ? Number(v.cost_price)
                          : Math.round(Number(v.product?.price || 1000) * 0.4)

                      return (
                        <div
                          key={v.id}
                          className={`p-2 border transition-colors flex items-center justify-between gap-2 text-xs ${
                            isAlreadyInPo
                              ? 'bg-emerald-950/20 border-emerald-800/40'
                              : 'bg-chrome-900 border-chrome-800 hover:border-chrome-700'
                          }`}
                        >
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-semibold text-zinc-200 truncate">
                                {v.product?.title || 'Garment Item'}
                              </span>
                              {v.product?.category && (
                                <span className="px-1 py-0.2 text-3xs bg-chrome-800 text-zinc-400 uppercase font-mono">
                                  {v.product.category}
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5 text-3xs text-zinc-400 font-mono flex-wrap">
                              <span className="text-cyan-300 font-bold">Size {v.size}</span>
                              <span>&bull;</span>
                              <span>{v.sku}</span>
                              <span>&bull;</span>
                              <span>Cost: ₹{defaultCost}</span>
                            </div>
                            {v.product?.material && (
                              <div className="text-3xs text-zinc-500 truncate font-mono">
                                {v.product.material}
                              </div>
                            )}
                          </div>

                          <button
                            type="button"
                            onClick={() => addVariantToPO(v, 10)}
                            className={`px-2 py-1 text-2xs font-semibold shrink-0 flex items-center gap-1 transition-colors ${
                              isAlreadyInPo
                                ? 'bg-emerald-900/50 hover:bg-emerald-800/60 text-emerald-300 border border-emerald-700/60'
                                : 'bg-chrome-800 hover:bg-chrome-750 text-zinc-100 border border-chrome-700'
                            }`}
                          >
                            {isAlreadyInPo ? (
                              <>
                                <Check className="w-3 h-3 text-emerald-400" />
                                <span>+10</span>
                              </>
                            ) : (
                              <>
                                <Plus className="w-3 h-3" />
                                <span>Add</span>
                              </>
                            )}
                          </button>
                        </div>
                      )
                    })}
                  </div>
                )}
                {filteredCatalogVariants.length > 24 && (
                  <div className="text-center text-3xs text-zinc-500 pt-1 font-mono">
                    Showing 24 of {filteredCatalogVariants.length} matching variants. Refine search to narrow down.
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Line Items Table */}
          <div className="space-y-2 pt-2 border-t border-chrome-800">
            <div className="flex justify-between items-center">
              <div>
                <span className="text-2xs uppercase tracking-wider text-zinc-300 font-semibold block">
                  Ordered Garments & Fabrics ({lineItems.length})
                </span>
                <span className="text-3xs text-zinc-500">
                  Review quantities and negotiated wholesale costs
                </span>
              </div>
              <button
                type="button"
                onClick={addLineItem}
                className="px-2.5 py-1 text-2xs bg-chrome-800 hover:bg-chrome-750 text-zinc-200 border border-chrome-700 flex items-center gap-1 font-semibold"
              >
                <Plus className="w-3 h-3" /> Add Variant Line
              </button>
            </div>

            {lineItems.length === 0 ? (
              <div className="p-6 text-center text-xs text-zinc-500 border border-dashed border-chrome-800 bg-chrome-950">
                <p>No garments added to this purchase order yet.</p>
                <button
                  type="button"
                  onClick={addLineItem}
                  className="mt-2.5 px-3 py-1 text-2xs bg-chrome-800 hover:bg-chrome-700 text-zinc-200 border border-chrome-700 font-semibold inline-flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" /> Add Garment from Catalog
                </button>
              </div>
            ) : (
              <div className="border border-chrome-800 divide-y divide-chrome-800 bg-chrome-950 max-h-72 overflow-y-auto">
                {lineItems.map((item, idx) => (
                  <div key={idx} className="p-2.5 grid grid-cols-12 gap-2 items-center text-xs">
                    <div className="col-span-5 space-y-1">
                      <select
                        value={item.variantId}
                        onChange={(e) => {
                          const selected = availableVariants.find((v) => v.id === e.target.value)
                          if (selected) {
                            const defCost =
                              Number(selected.cost_price) > 0
                                ? Number(selected.cost_price)
                                : Math.round(Number(selected.product?.price || 1000) * 0.4)
                            setLineItems((prev) =>
                              prev.map((it, i) =>
                                i === idx
                                  ? {
                                      ...it,
                                      variantId: selected.id,
                                      sku: selected.sku,
                                      title: selected.product?.title || 'Garment Item',
                                      size: selected.size || 'OS',
                                      hsn: selected.hsn_code || '6201.11',
                                      unitCost: defCost,
                                      category: selected.product?.category || '',
                                      material: selected.product?.material || '',
                                    }
                                  : it
                              )
                            )
                          }
                        }}
                        className="w-full bg-chrome-900 border border-chrome-800 px-2 py-1 text-2xs text-zinc-100 focus:outline-none focus:border-zinc-400 font-mono truncate"
                      >
                        <option value="" disabled>
                          -- Choose Garment & Size --
                        </option>
                        {groupedVariants.map(([prodTitle, vList]) => {
                          const catLabel = vList[0]?.product?.category ? `[${vList[0].product.category}] ` : ''
                          return (
                            <optgroup key={prodTitle} label={`${catLabel}${prodTitle}`}>
                              {vList.map((v) => (
                                <option key={v.id} value={v.id}>
                                  {catLabel}{prodTitle} &bull; Size {v.size} ({v.sku})
                                </option>
                              ))}
                            </optgroup>
                          )
                        })}
                      </select>
                      <div className="flex items-center gap-1.5 text-3xs text-zinc-500 font-mono truncate">
                        {item.category && (
                          <>
                            <span className="text-zinc-400 uppercase">{item.category}</span>
                            <span>&bull;</span>
                          </>
                        )}
                        <span>SKU: {item.sku || 'N/A'}</span>
                        <span>&bull;</span>
                        <span>Size: {item.size || 'OS'}</span>
                        <span>&bull;</span>
                        <span>HSN: {item.hsn || '6201.11'}</span>
                      </div>
                    </div>

                    <div className="col-span-2">
                      <label className="text-3xs text-zinc-500 block">Qty</label>
                      <input
                        type="number"
                        min="1"
                        value={item.quantity}
                        onChange={(e) => {
                          const val = parseInt(e.target.value, 10) || 1
                          setLineItems((prev) =>
                            prev.map((it, i) => (i === idx ? { ...it, quantity: val } : it))
                          )
                        }}
                        className="w-full bg-chrome-900 border border-chrome-800 px-1.5 py-1 text-2xs text-zinc-100 text-center font-mono"
                      />
                    </div>

                    <div className="col-span-2">
                      <label className="text-3xs text-zinc-500 block">Cost (₹)</label>
                      <input
                        type="number"
                        min="1"
                        value={item.unitCost}
                        onChange={(e) => {
                          const val = parseFloat(e.target.value) || 0
                          setLineItems((prev) =>
                            prev.map((it, i) => (i === idx ? { ...it, unitCost: val } : it))
                          )
                        }}
                        className="w-full bg-chrome-900 border border-chrome-800 px-1.5 py-1 text-2xs text-zinc-100 text-center font-mono"
                      />
                    </div>

                    <div className="col-span-2 text-right">
                      <label className="text-3xs text-zinc-500 block">Total</label>
                      <span className="font-bold text-zinc-200 tabular-nums text-2xs">
                        ₹{(item.quantity * item.unitCost).toFixed(2)}
                      </span>
                    </div>

                    <div className="col-span-1 text-right">
                      <button
                        type="button"
                        onClick={() => removeLineItem(idx)}
                        className="text-zinc-500 hover:text-rose-400 p-1 text-sm leading-none"
                        title="Remove Line"
                      >
                        &times;
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Subtotal & Taxes */}
          <div className="p-3 bg-chrome-950 border border-chrome-800 space-y-1 text-xs">
            <div className="flex justify-between text-zinc-400 text-2xs">
              <span>Subtotal:</span>
              <span className="tabular-nums font-mono">₹{poSubtotal.toFixed(2)}</span>
            </div>
            <div className="flex justify-between text-zinc-400 text-2xs">
              <span>Estimated GST Tax (12%):</span>
              <span className="tabular-nums font-mono">₹{poTaxAmount.toFixed(2)}</span>
            </div>
            <div className="flex justify-between text-sm font-bold text-zinc-100 pt-1 border-t border-chrome-800">
              <span>Grand Total:</span>
              <span className="tabular-nums text-emerald-400 font-mono">₹{poGrandTotal.toFixed(2)}</span>
            </div>
          </div>

          <div className="pt-2 flex justify-end gap-2 border-t border-chrome-800">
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
              isLoading={isSubmittingPO}
              className="bg-zinc-100 hover:bg-white text-zinc-950 font-semibold rounded-none"
            >
              Commit & Issue PO
            </Button>
          </div>
        </form>
      </SlideOverDrawer>

      {/* DRAWER 2: Multi-Location Inbound Split & Shelf Putaway Workspace */}
      <SlideOverDrawer
        isOpen={grnDrawerOpen}
        onClose={() => setGrnDrawerOpen(false)}
        title={`Multi-Location Inbound Split: ${activePOForGrn?.po_number}`}
        description="Arbitrarily distribute arriving supplier inventory between Storefront App Inventory and Physical Offline Boutiques."
        width="max-w-3xl"
      >
        <form onSubmit={handleCommitGrn} className="space-y-4">
          {grnError && (
            <div className="p-3 bg-rose-950/40 border border-rose-800/60 text-rose-300 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{grnError}</span>
            </div>
          )}

          {grnSuccess && (
            <div className="p-3 bg-emerald-950/40 border border-emerald-800/60 text-emerald-300 text-xs flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{grnSuccess}</span>
            </div>
          )}

          {/* Delivery Challan Input & ASN Mode */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
                Vendor Delivery Challan / Invoice # *
              </label>
              <input
                type="text"
                value={grnChallanNumber}
                onChange={(e) => setGrnChallanNumber(e.target.value.toUpperCase())}
                placeholder="DC-9842"
                required
                className="w-full bg-chrome-950 border border-chrome-800 px-3 py-1.5 text-xs text-zinc-100 focus:outline-none uppercase font-mono"
              />
            </div>
            <div className="space-y-1">
              <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
                Inbound Receiving Mode
              </label>
              <div className="w-full bg-chrome-950 border border-emerald-800/60 px-3 py-1.5 text-xs text-emerald-400 flex items-center gap-2 font-mono">
                <Split className="w-3.5 h-3.5" />
                <span className="font-semibold">
                  {grnAsnId ? 'ASN Linked Split-GRN Putaway' : 'Dynamic Multi-Store Split Putaway'}
                </span>
              </div>
            </div>
          </div>

          {/* GST Tax Invoice Capture (IRN + Incoming EWB) */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3 bg-chrome-950 border border-chrome-800">
            <div className="space-y-1">
              <label className="text-3xs uppercase text-zinc-400 block">Supplier Invoice Date</label>
              <input
                type="date"
                value={grnSupplierInvoiceDate}
                onChange={(e) => setGrnSupplierInvoiceDate(e.target.value)}
                className="w-full bg-chrome-900 border border-chrome-750 px-2 py-1 text-xs text-zinc-100 focus:outline-none focus:border-emerald-400"
              />
            </div>
            <div className="space-y-1">
              <label className="text-3xs uppercase text-zinc-400 block">Supplier IRN (64-char hex)</label>
              <input
                type="text"
                value={grnSupplierIrn}
                onChange={(e) => setGrnSupplierIrn(e.target.value.trim().toLowerCase())}
                maxLength={64}
                placeholder="Optional / E-Inv vendors"
                className="w-full bg-chrome-900 border border-chrome-750 px-2 py-1 text-xs text-zinc-100 font-mono focus:outline-none focus:border-emerald-400"
              />
            </div>
            <div className="space-y-1">
              <label className="text-3xs uppercase text-zinc-400 block">Incoming E-Way Bill No.</label>
              <input
                type="text"
                value={grnIncomingEwbNo}
                onChange={(e) => setGrnIncomingEwbNo(e.target.value.trim())}
                maxLength={32}
                placeholder="12-digit EWB No."
                className="w-full bg-chrome-900 border border-chrome-750 px-2 py-1 text-xs text-zinc-100 font-mono focus:outline-none focus:border-emerald-400"
              />
            </div>
          </div>

          {/* Landed Cost Allocation Inputs */}
          <div className="p-3 bg-chrome-950 border border-chrome-800 space-y-2">
            <div className="flex items-center justify-between text-2xs">
              <span className="uppercase tracking-wider text-zinc-300 font-semibold">
                Landed Cost Proration (WAC Adder)
              </span>
              <span className="text-emerald-400 font-bold tabular-nums">
                Total Landed: ₹
                {(
                  (parseFloat(grnFreightCost) || 0) +
                  (parseFloat(grnDutyCost) || 0) +
                  (parseFloat(grnOtherCost) || 0)
                ).toLocaleString()}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div className="space-y-1">
                <label className="text-3xs uppercase text-zinc-400 block">Freight (₹)</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={grnFreightCost}
                  onChange={(e) => setGrnFreightCost(e.target.value)}
                  className="w-full bg-chrome-900 border border-chrome-750 px-2 py-1 text-xs text-zinc-100 tabular-nums focus:outline-none focus:border-emerald-400"
                />
              </div>
              <div className="space-y-1">
                <label className="text-3xs uppercase text-zinc-400 block">Customs / Duty (₹)</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={grnDutyCost}
                  onChange={(e) => setGrnDutyCost(e.target.value)}
                  className="w-full bg-chrome-900 border border-chrome-750 px-2 py-1 text-xs text-zinc-100 tabular-nums focus:outline-none focus:border-emerald-400"
                />
              </div>
              <div className="space-y-1">
                <label className="text-3xs uppercase text-zinc-400 block">Other Handling (₹)</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={grnOtherCost}
                  onChange={(e) => setGrnOtherCost(e.target.value)}
                  className="w-full bg-chrome-900 border border-chrome-750 px-2 py-1 text-xs text-zinc-100 tabular-nums focus:outline-none focus:border-emerald-400"
                />
              </div>
            </div>
          </div>

          {/* Realtime Barcode Scanner Indicator */}
          <div className="p-2.5 bg-chrome-950 border border-chrome-800 flex items-center justify-between text-2xs text-zinc-400">
            <div className="flex items-center gap-2">
              <Scan className="w-4 h-4 text-emerald-400" />
              <span>Scan garment SKU or carton barcode to automatically increment verified stock</span>
            </div>
            <span className="text-3xs text-emerald-400 font-semibold">CADENCE &lt;35MS</span>
          </div>

          {/* Inbound Line Items & Multi-Location Splitters */}
          <div className="space-y-4">
            <div className="flex justify-between items-center">
              <span className="text-2xs uppercase tracking-wider text-zinc-300 font-semibold block">
                Carton Verification & Multi-Store Split Allocation
              </span>
            </div>

            <div className="space-y-3">
              {grnItems.map((item, idx) => {
                const totalAllocated = item.allocations.reduce((acc, a) => acc + (Number(a.qty) || 0), 0)
                const isBalanced = totalAllocated === item.acceptedQty
                const unallocated = item.acceptedQty - totalAllocated
                const totalLanded =
                  Math.max(0, parseFloat(grnFreightCost) || 0) +
                  Math.max(0, parseFloat(grnDutyCost) || 0) +
                  Math.max(0, parseFloat(grnOtherCost) || 0)
                const totalAcceptedUnitsAll = grnItems.reduce((acc, it) => acc + (Number(it.acceptedQty) || 0), 0)
                const totalMerchValAll = grnItems.reduce(
                  (acc, it) => acc + (Number(it.acceptedQty) || 0) * (Number(it.unitCost) || 0),
                  0
                )
                const proratedPerUnit =
                  totalLanded > 0 && totalAcceptedUnitsAll > 0
                    ? totalMerchValAll > 0
                      ? totalLanded * ((Number(item.unitCost) || 0) / totalMerchValAll)
                      : totalLanded / totalAcceptedUnitsAll
                    : 0
                const effectiveUnitCost = Math.round(((Number(item.unitCost) || 0) + proratedPerUnit) * 100) / 100

                return (
                  <div
                    key={idx}
                    className="p-3.5 bg-chrome-950 border border-chrome-800 space-y-3 rounded-none"
                  >
                    {/* Item Manifest Bar */}
                    <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 pb-2.5 border-b border-chrome-850">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-zinc-100 text-xs">{item.title}</span>
                          <span className="px-1.5 py-0.2 text-3xs font-mono bg-chrome-850 text-cyan-400 border border-cyan-800/40">
                            Size {item.size}
                          </span>
                        </div>
                        <span className="text-3xs text-zinc-500 font-mono block">
                          {item.sku} &bull; Ordered: {item.orderedQty} pcs &bull; Base Cost: ₹{item.unitCost.toLocaleString()}
                        </span>
                        <span className="text-3xs text-emerald-400 font-mono block tabular-nums">
                          Effective Landed WAC: ₹{effectiveUnitCost.toLocaleString()}/u
                        </span>
                      </div>

                      {/* Accepted / Rejected verification */}
                      {(() => {
                        const pendingQty = Math.max(0, item.orderedQty - (item.receivedSoFar || 0))
                        return (
                      <div className="flex items-center gap-3">
                        <div className="text-right">
                          <label className="text-3xs text-emerald-400 font-semibold block">Accepted</label>
                          <input
                            type="number"
                            min="0"
                            max={pendingQty}
                            value={item.acceptedQty}
                            onChange={(e) => {
                              const rawVal = parseInt(e.target.value, 10) || 0
                              const val = Math.min(Math.max(0, rawVal), pendingQty)
                              setGrnItems((prev) =>
                                prev.map((it, i) => {
                                  if (i !== idx) return it
                                  const updatedAllocs = it.allocations.map((a, aIdx) =>
                                    aIdx === 0 ? { ...a, qty: val } : { ...a, qty: 0 }
                                  )
                                  return {
                                    ...it,
                                    acceptedQty: val,
                                    rejectedQty: Math.max(0, pendingQty - val),
                                    allocations: updatedAllocs,
                                  }
                                })
                              )
                            }}
                            className="w-16 bg-chrome-900 border border-emerald-700/60 text-emerald-400 px-2 py-0.5 text-xs text-center font-mono font-bold"
                          />
                        </div>

                        <div className="text-right">
                          <label className="text-3xs text-rose-400 font-semibold block">Damaged/Reject</label>
                          <input
                            type="number"
                            min="0"
                            max={pendingQty}
                            value={item.rejectedQty}
                            onChange={(e) => {
                              const rawVal = parseInt(e.target.value, 10) || 0
                              const val = Math.min(Math.max(0, rawVal), pendingQty)
                              const nextAccepted = Math.max(0, pendingQty - val)
                              setGrnItems((prev) =>
                                prev.map((it, i) => {
                                  if (i !== idx) return it
                                  const updatedAllocs = it.allocations.map((a, aIdx) =>
                                    aIdx === 0 ? { ...a, qty: nextAccepted } : { ...a, qty: 0 }
                                  )
                                  return {
                                    ...it,
                                    rejectedQty: val,
                                    acceptedQty: nextAccepted,
                                    allocations: updatedAllocs,
                                  }
                                })
                              )
                            }}
                            className="w-16 bg-chrome-900 border border-rose-800/60 text-rose-400 px-2 py-0.5 text-xs text-center font-mono font-bold"
                          />
                        </div>
                      </div>
                        )
                      })()}
                    </div>

                    {/* Split Allocation Presets & Balance Bar */}
                    <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 p-2 bg-chrome-900 border border-chrome-850 text-2xs">
                      <div className="flex items-center gap-2">
                        <span className="text-zinc-400 text-3xs uppercase font-semibold">Quick Split:</span>
                        <button
                          type="button"
                          onClick={() => applyPresetSplit(idx, '100_storefront')}
                          className="px-1.5 py-0.5 text-3xs bg-chrome-950 hover:bg-chrome-800 text-zinc-300 border border-chrome-750"
                        >
                          100% Storefront
                        </button>
                        <button
                          type="button"
                          onClick={() => applyPresetSplit(idx, 'equal_boutiques')}
                          className="px-1.5 py-0.5 text-3xs bg-chrome-950 hover:bg-chrome-800 text-zinc-300 border border-chrome-750"
                        >
                          All to Boutiques
                        </button>
                        <button
                          type="button"
                          onClick={() => applyPresetSplit(idx, '50_50')}
                          className="px-1.5 py-0.5 text-3xs bg-chrome-950 hover:bg-chrome-800 text-zinc-300 border border-chrome-750"
                        >
                          50/50 Split
                        </button>
                      </div>

                      <div className="flex items-center gap-2">
                        {isBalanced ? (
                          <span className="text-emerald-400 text-3xs font-semibold flex items-center gap-1">
                            <Check className="w-3 h-3" /> All {item.acceptedQty} units allocated
                          </span>
                        ) : (
                          <span className="text-amber-400 text-3xs font-semibold flex items-center gap-1">
                            <AlertCircle className="w-3 h-3" />
                            {unallocated > 0 ? `${unallocated} unallocated units` : `${Math.abs(unallocated)} over-allocated units`}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Destination Rows Matrix */}
                    <div className="space-y-2 pt-1">
                      <div className="text-3xs uppercase tracking-wider text-zinc-500 font-semibold grid grid-cols-12 gap-2 px-1">
                        <span className="col-span-5">Destination Location (Channel)</span>
                        <span className="col-span-4">Putaway Shelf Bin</span>
                        <span className="col-span-3 text-right">Units Allocated</span>
                      </div>

                      {item.allocations.map((alloc, aIdx) => {
                        const isWh = alloc.locationType === 'warehouse' || alloc.locationCode.includes('WH')
                        const availableShelves = shelvesByLocation[alloc.locationId] || []

                        return (
                          <div
                            key={alloc.locationId}
                            className={`grid grid-cols-12 gap-2 items-center p-2 border ${alloc.qty > 0 ? 'bg-chrome-900/60 border-chrome-750' : 'bg-chrome-950 border-chrome-850'
                              }`}
                          >
                            {/* Destination Label */}
                            <div className="col-span-5 flex items-center gap-2">
                              {isWh ? (
                                <Warehouse className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                              ) : (
                                <Store className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                              )}
                              <div className="truncate">
                                <span className="font-semibold text-zinc-200 text-2xs block truncate">
                                  {alloc.locationName}
                                </span>
                                <span className="text-3xs text-zinc-500 font-mono">
                                  {alloc.locationCode} &bull; {isWh ? 'Online Storefront' : 'Offline Boutique'}
                                </span>
                              </div>
                            </div>

                            {/* Shelf Selector */}
                            <div className="col-span-4 space-y-1">
                              <select
                                value={alloc.shelfId}
                                onChange={(e) => {
                                  const sId = e.target.value
                                  setGrnItems((prev) =>
                                    prev.map((it, i) => {
                                      if (i !== idx) return it
                                      return {
                                        ...it,
                                        allocations: it.allocations.map((a) =>
                                          a.locationId === alloc.locationId ? { ...a, shelfId: sId } : a
                                        ),
                                      }
                                    })
                                  )
                                }}
                                disabled={alloc.qty === 0}
                                className="w-full bg-chrome-950 border border-chrome-800 px-2 py-1 text-3xs text-zinc-200 font-mono focus:outline-none disabled:opacity-40"
                              >
                                <option value="">Select shelf...</option>
                                {availableShelves.map((sh) => (
                                  <option key={sh.id} value={sh.id}>
                                    {sh.coordinate}
                                  </option>
                                ))}
                              </select>
                              {(() => {
                                const topSugg = grnSuggestions[`${alloc.locationId}:${item.variantId}`]
                                if (!topSugg) return null
                                const isApplied = alloc.shelfId === topSugg.shelf_id
                                return (
                                  <button
                                    type="button"
                                    disabled={alloc.qty === 0}
                                    onClick={() => {
                                      setGrnItems((prev) =>
                                        prev.map((it, i) => {
                                          if (i !== idx) return it
                                          return {
                                            ...it,
                                            allocations: it.allocations.map((a) =>
                                              a.locationId === alloc.locationId
                                                ? { ...a, shelfId: topSugg.shelf_id }
                                                : a
                                            ),
                                          }
                                        })
                                      )
                                    }}
                                    title={`${topSugg.reason} • Avail Cap: ${topSugg.available_capacity} units • Score ${topSugg.score}`}
                                    className={`w-full px-1.5 py-0.5 text-[10px] border flex items-center gap-1 truncate transition-colors disabled:opacity-40 ${
                                      isApplied
                                        ? 'bg-emerald-950/60 text-emerald-300 border-emerald-700/70'
                                        : 'bg-cyan-950/40 text-cyan-300 border-cyan-700/60 hover:bg-cyan-950/70'
                                    }`}
                                  >
                                    <Sparkles className="w-2.5 h-2.5 shrink-0" />
                                    <span className="truncate">
                                      {isApplied
                                        ? `✓ Suggested: ${topSugg.coordinate}`
                                        : `Suggested Bin: ${topSugg.coordinate}`}
                                    </span>
                                  </button>
                                )
                              })()}
                            </div>

                            {/* Qty Input */}
                            <div className="col-span-3 text-right">
                              <input
                                type="number"
                                min="0"
                                max={item.acceptedQty}
                                value={alloc.qty}
                                onChange={(e) => {
                                  const val = parseInt(e.target.value, 10) || 0
                                  setGrnItems((prev) =>
                                    prev.map((it, i) => {
                                      if (i !== idx) return it
                                      return {
                                        ...it,
                                        allocations: it.allocations.map((a) =>
                                          a.locationId === alloc.locationId ? { ...a, qty: val } : a
                                        ),
                                      }
                                    })
                                  )
                                }}
                                className="w-20 bg-chrome-950 border border-chrome-750 px-2 py-1 text-xs text-center text-zinc-100 font-mono font-bold focus:border-emerald-400 focus:outline-none"
                              />
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>

          <div className="p-3 bg-chrome-950 border border-chrome-800 text-3xs text-zinc-400 space-y-1">
            <span className="font-semibold text-zinc-300 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
              Atomic Double-Entry Inbound Execution:
            </span>
            <p>
              Clicking Commit invokes <strong className="text-zinc-200">receive_split_grn_and_putaway()</strong>:
              stocks exact quantities directly to each destination shelf, ringfences Storefront App vs. Offline Boutique inventory, and commits immutable double-entry ledger audit records in Supabase.
            </p>
          </div>

          <div className="pt-2 flex justify-end gap-2 border-t border-chrome-800">
            <Button
              type="button"
              variant="terminal"
              size="sm"
              onClick={() => setGrnDrawerOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="default"
              size="sm"
              isLoading={isCommittingGrn}
              className="bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-bold rounded-none flex items-center gap-1.5"
            >
              <PackageCheck className="w-4 h-4" /> Commit Multi-Location Split Putaway
            </Button>
          </div>
        </form>
      </SlideOverDrawer>

      {/* Commercial PO Print Modal */}
      {printData && (
        <PurchaseOrderPrintModal
          isOpen={!!printData}
          onClose={() => setPrintData(null)}
          data={printData}
        />
      )}
    </div>
  )
}
