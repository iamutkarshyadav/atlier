'use client'

import React, { useState, useTransition, useMemo, useEffect, useRef } from 'react'
import Link from 'next/link'
import Image from 'next/image'
import { useSearchParams, useRouter } from 'next/navigation'
import {
  ChevronDown,
  ChevronRight,
  Plus,
  Minus,
  Printer,
  Search,
  Edit,
  Copy,
  Check,
  Warehouse,
  Store,
  ArrowRightLeft,
  MapPin,
  Globe,
  Tags,
  X,
  Image as ImageIcon,
  UploadCloud,
  Trash2,
  Eye,
  EyeOff,
  IndianRupee,
  ArrowUp,
  ArrowDown,
  Sparkles,
} from 'lucide-react'
import {
  Button,
  Barcode,
} from '@repo/ui'
import { createBrowserClient } from '@repo/supabase/browser'
import {
  getInventoryLevels,
  getVariantShelfPlacements,
  formatINR,
  DEFAULT_CATEGORIES,
  normalizeCategoryRow,
  partitionCategoryTree,
  resolveProductTaxonomyIds,
  computeGrossMarginPercent,
  validateStorefrontPricingBounds,
  validateStorefrontPublishReadiness,
  type CompleteInventoryProduct,
  type CompleteInventoryVariant,
  type StoreLocation,
  type Category,
  type ShelfInventory,
  type Shelf,
} from '@repo/supabase/utils'
import { useLocation } from '@/context/LocationContext'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { SlideOverDrawer } from '@/components/ui/SlideOverDrawer'
import { CategorySubcategorySelector } from '@/components/CategorySubcategorySelector'

interface InventoryDataGridProps {
  initialProducts: CompleteInventoryProduct[]
  initialCategories?: Category[]
  initialLocations?: StoreLocation[]
}

export function InventoryDataGrid({
  initialProducts,
  initialCategories = [],
  initialLocations = [],
}: InventoryDataGridProps) {
  const searchParams = useSearchParams()
  const router = useRouter()
  const { locations: contextLocations, activeLocationId } = useLocation()
  const activeLocationsList = contextLocations && contextLocations.length > 0 ? contextLocations : initialLocations

  const [products, setProducts] = useState<CompleteInventoryProduct[]>(initialProducts)
  const hasLoadedLiveRef = useRef(false)
  const [categoriesList, setCategoriesList] = useState<Category[]>(() =>
    initialCategories.map(normalizeCategoryRow)
  )
  const [expandedProductIds, setExpandedProductIds] = useState<Set<string>>(
    new Set(initialProducts.slice(0, 3).map((p) => p.id))
  )

  useEffect(() => {
    // Never let a stale RSC prop clobber live API-fetched inventory state
    if (!hasLoadedLiveRef.current && initialProducts.length > 0) {
      setProducts(initialProducts)
    }
  }, [initialProducts])

  useEffect(() => {
    if (initialCategories.length > 0) {
      setCategoriesList(initialCategories.map(normalizeCategoryRow))
    }
  }, [initialCategories])

  // Always fetch live inventory from API on mount & location change to bypass Next.js RSC router cache
  useEffect(() => {
    let active = true
    async function syncLiveInventory() {
      try {
        const url = activeLocationId
          ? `/api/admin/storefront-inventory?locationId=${encodeURIComponent(activeLocationId)}&includeInbound=true`
          : '/api/admin/storefront-inventory?includeInbound=true'
        const res = await fetch(url, { cache: 'no-store' })
        const json = await res.json().catch(() => ({}))
        if (active && res.ok && json.success && Array.isArray(json.products)) {
          hasLoadedLiveRef.current = true
          setProducts(json.products)
        }
      } catch {
        // Keep current products on transient network failure
      }
    }
    syncLiveInventory()
    return () => {
      active = false
    }
  }, [activeLocationId])

  // Workflow Queue Tabs ('all' | 'inbound' | 'published' | 'low_stock')
  const urlTab = searchParams?.get('tab')
  const urlSearch = searchParams?.get('search') || ''
  const [activeQueueTab, setActiveQueueTab] = useState<'all' | 'inbound' | 'published' | 'low_stock'>(
    urlTab === 'inbound'
      ? 'inbound'
      : urlTab === 'published'
        ? 'published'
        : urlTab === 'low_stock'
          ? 'low_stock'
          : 'all'
  )

  useEffect(() => {
    if (urlTab === 'inbound' || urlTab === 'published' || urlTab === 'low_stock' || urlTab === 'all') {
      setActiveQueueTab(urlTab)
    }
  }, [urlTab])

  // Bulk & Inline Category Classification State
  const [selectedProductIds, setSelectedProductIds] = useState<Set<string>>(new Set())
  const [bulkCategoryId, setBulkCategoryId] = useState<string>('')
  const [bulkTaxonomyMeta, setBulkTaxonomyMeta] = useState<{
    parentCategoryId: string
    subcategoryId: string
    effectiveCategoryName: string
  }>({ parentCategoryId: '', subcategoryId: '', effectiveCategoryName: '' })
  const [classifyDrawerProduct, setClassifyDrawerProduct] =
    useState<CompleteInventoryProduct | null>(null)
  const [drawerCategoryId, setDrawerCategoryId] = useState<string>('')
  const [drawerTaxonomyMeta, setDrawerTaxonomyMeta] = useState<{
    parentCategoryId: string
    subcategoryId: string
    effectiveCategoryName: string
  }>({ parentCategoryId: '', subcategoryId: '', effectiveCategoryName: '' })
  const [isAssigningCategory, setIsAssigningCategory] = useState(false)
  const [classificationBanner, setClassificationBanner] = useState<{
    type: 'success' | 'error'
    message: string
  } | null>(null)

  // Quick Merchandising: Media Gallery Drawer (up to 10 images)
  const [mediaDrawerProduct, setMediaDrawerProduct] =
    useState<CompleteInventoryProduct | null>(null)
  const [drawerMediaItems, setDrawerMediaItems] = useState<
    Array<{ url: string; alt_text?: string; is_primary?: boolean }>
  >([])
  const [manualMediaUrl, setManualMediaUrl] = useState('')
  const [isUploadingDrawerMedia, setIsUploadingDrawerMedia] = useState(false)
  const [isSavingMerchandising, setIsSavingMerchandising] = useState(false)
  const drawerFileInputRef = useRef<HTMLInputElement>(null)

  // Quick Merchandising: Inline Price, MRP & Publish Drawer
  const [pricingDrawerProduct, setPricingDrawerProduct] =
    useState<CompleteInventoryProduct | null>(null)
  const [drawerSellingPrice, setDrawerSellingPrice] = useState('0')
  const [drawerCompareAtMrp, setDrawerCompareAtMrp] = useState('')
  const [drawerPublishLive, setDrawerPublishLive] = useState(true)
  const [drawerConfirmBelowCost, setDrawerConfirmBelowCost] = useState(false)
  const [drawerVariantOverrides, setDrawerVariantOverrides] = useState<Record<string, string>>({})
  const [togglingPublishId, setTogglingPublishId] = useState<string | null>(null)

  // Filters
  const [searchQuery, setSearchQuery] = useState(urlSearch)
  const [categoryFilter, setCategoryFilter] = useState<string>('all')
  const [subcategoryFilter, setSubcategoryFilter] = useState<string>('all')
  const [channelFilter, setChannelFilter] = useState<string>('all')
  const [stockStatusFilter, setStockStatusFilter] = useState<'all' | 'low' | 'depleted' | 'optimal'>('all')

  const [adjustingVariantId, setAdjustingVariantId] = useState<string | null>(null)
  const [copiedBarcode, setCopiedBarcode] = useState<string | null>(null)

  // Variant Shelf Details Cache
  const [variantShelves, setVariantShelves] = useState<
    Record<string, Array<ShelfInventory & { shelf?: Shelf & { location?: StoreLocation } }>>
  >({})
  const [loadingShelvesVariantId, setLoadingShelvesVariantId] = useState<string | null>(null)

  // Real inventory levels indexed by variantId -> locationCode -> available stock
  const [inventoryLevels, setInventoryLevels] = useState<Record<string, Record<string, number>>>({})

  // Dynamic location partitioning from LocationContext
  const onlineLocations = useMemo(() => {
    return activeLocationsList.filter(
      (l) => l.type === 'warehouse' || (l.type as string) === 'dark_store' || l.code.toUpperCase().includes('WH')
    )
  }, [activeLocationsList])

  const physicalLocations = useMemo(() => {
    return activeLocationsList.filter(
      (l) =>
        l.type === 'boutique' ||
        (l.type as string) === 'retail_store' ||
        (l.type as string) === 'store' ||
        (!l.code.toUpperCase().includes('WH') && l.type !== 'warehouse')
    )
  }, [activeLocationsList])

  // Build category hierarchy lookup using shared partitioner (handles parent_id & legacy tags)
  const { parents: rootCategories, categoryById } = useMemo(
    () => partitionCategoryTree(categoriesList),
    [categoriesList]
  )

  const allSubcategories = useMemo(
    () => Object.values(categoryById).filter((c) => !!c.parent_id),
    [categoryById]
  )

  // Dynamic cascading subcategories for current category filter
  const availableSubcategories = useMemo(() => {
    if (categoryFilter === 'all') {
      return allSubcategories
    }
    const selectedCategory = Object.values(categoryById).find(
      (c) => c.id === categoryFilter || c.name === categoryFilter
    )
    if (!selectedCategory) return allSubcategories
    return allSubcategories.filter((s) => s.parent_id === selectedCategory.id)
  }, [categoryFilter, categoryById, allSubcategories])

  // Reset subcategory filter when category filter changes
  const handleCategoryFilterChange = (newCat: string) => {
    setCategoryFilter(newCat)
    setSubcategoryFilter('all')
  }

  // Resolve garment's category & subcategory dynamically using shared taxonomy helper
  const resolveGarmentCategory = (product: CompleteInventoryProduct) => {
    const resolved = resolveProductTaxonomyIds(
      categoriesList,
      product.category_id,
      product.category
    )
    if (resolved.parentCategory) {
      return {
        parentCategory: resolved.parentCategory.name,
        parentId: resolved.parentCategory.id,
        subcategory: resolved.subcategory?.name ?? null,
        subcategoryId: resolved.subcategory?.id ?? null,
      }
    }
    return {
      parentCategory: product.category || 'Unassigned',
      parentId: null,
      subcategory: null,
      subcategoryId: null,
    }
  }

  const handleCategoryCreated = (created: Category) => {
    const normalized = normalizeCategoryRow(created)
    setCategoriesList((prev) =>
      prev.some((c) => c.id === normalized.id) ? prev : [...prev, normalized]
    )
  }

  const toggleProductSelection = (productId: string) => {
    setSelectedProductIds((prev) => {
      const next = new Set(prev)
      if (next.has(productId)) next.delete(productId)
      else next.add(productId)
      return next
    })
  }

  const openClassifyDrawer = (product: CompleteInventoryProduct) => {
    const resolved = resolveProductTaxonomyIds(
      categoriesList,
      product.category_id,
      product.category
    )
    const fallbackParent = rootCategories[0]
    const initialEffective =
      resolved.subcategory?.id ||
      resolved.parentCategory?.id ||
      fallbackParent?.id ||
      ''
    setClassifyDrawerProduct(product)
    setDrawerCategoryId(initialEffective)
    setDrawerTaxonomyMeta({
      parentCategoryId: resolved.parentCategoryId || fallbackParent?.id || '',
      subcategoryId: resolved.subcategoryId,
      effectiveCategoryName:
        resolved.subcategory?.name ||
        resolved.parentCategory?.name ||
        fallbackParent?.name ||
        '',
    })
  }

  const submitCategoryAssignment = async (
    targetProductIds: string[],
    meta: { parentCategoryId: string; subcategoryId: string }
  ) => {
    if (targetProductIds.length === 0 || !meta.parentCategoryId) return
    setIsAssigningCategory(true)
    setClassificationBanner(null)
    try {
      const res = await fetch('/api/admin/storefront-inventory/assign-category', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productIds: targetProductIds,
          parentCategoryId: meta.parentCategoryId,
          subcategoryId: meta.subcategoryId || null,
        }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to update category assignment')
      }

      const idSet = new Set(targetProductIds)
      setProducts((prev) =>
        prev.map((p) =>
          idSet.has(p.id)
            ? {
                ...p,
                category_id: json.assignment.categoryId,
                category: json.assignment.categoryName,
              }
            : p
        )
      )

      const targetLabel = json.assignment.subcategoryName
        ? `${json.assignment.parentCategoryName} / ${json.assignment.subcategoryName}`
        : json.assignment.parentCategoryName

      setClassificationBanner({
        type: 'success',
        message: `Assigned ${json.updatedCount} garment${json.updatedCount === 1 ? '' : 's'} to ${targetLabel}.`,
      })

      if (classifyDrawerProduct && idSet.has(classifyDrawerProduct.id)) {
        setClassifyDrawerProduct(null)
      }
      if (targetProductIds.length > 0) {
        setSelectedProductIds((prev) => {
          const next = new Set(prev)
          targetProductIds.forEach((id) => next.delete(id))
          return next
        })
      }
    } catch (err: any) {
      setClassificationBanner({
        type: 'error',
        message: err?.message || 'Error updating category assignment.',
      })
    } finally {
      setIsAssigningCategory(false)
    }
  }

  useEffect(() => {
    const fetchLevels = async () => {
      try {
        const supabase = createBrowserClient()
        const levels = await getInventoryLevels(supabase)
        const map: Record<string, Record<string, number>> = {}
        levels.forEach((lvl: any) => {
          const locCode = lvl.location?.code || lvl.location_id
          if (!map[lvl.variant_id]) map[lvl.variant_id] = {}
          map[lvl.variant_id][locCode] = (lvl.available ?? lvl.on_hand) || 0
        })
        setInventoryLevels(map)
      } catch (err) {
        console.warn('Failed to load live inventory levels:', err)
      }
    }
    fetchLevels()
  }, [])

  const getProductLocationStock = (product: CompleteInventoryProduct, locationCode: string) => {
    let total = 0
    let found = false
    for (const v of product.variants) {
      if (inventoryLevels[v.id]?.[locationCode] !== undefined) {
        total += inventoryLevels[v.id][locationCode]
        found = true
      }
    }
    return found ? total : 0
  }

  const getVariantLocationStock = (variantId: string, locationCode: string) => {
    return inventoryLevels[variantId]?.[locationCode] ?? 0
  }

  // Calculate dynamic Online ATP (Warehouse / Hub aggregate) — never falls back to global stock when online hubs hold 0
  const getProductOnlineATP = (product: CompleteInventoryProduct) => {
    if (onlineLocations.length === 0) return 0
    return onlineLocations.reduce(
      (sum, wh) => sum + getProductLocationStock(product, wh.code),
      0
    )
  }

  // Calculate dynamic Physical Stores total ATP
  const getProductPhysicalATP = (product: CompleteInventoryProduct) => {
    return physicalLocations.reduce(
      (sum, loc) => sum + getProductLocationStock(product, loc.code),
      0
    )
  }

  // Drawer: Relocate Shelf Stock
  const [relocateModalOpen, setRelocateModalOpen] = useState(false)
  const [selectedVariantForMove, setSelectedVariantForMove] = useState<{
    variant: CompleteInventoryVariant
    productTitle: string
    sourceShelfId: string
    maxQty: number
  } | null>(null)
  const [destShelfId, setDestShelfId] = useState('')
  const [moveQuantity, setMoveQuantity] = useState('1')
  const [allShelves, setAllShelves] = useState<Shelf[]>([])
  const [isRelocating, setIsRelocating] = useState(false)
  const [relocateError, setRelocateError] = useState<string | null>(null)

  // Thermal Label Print Engine State
  const [printModalOpen, setPrintModalOpen] = useState(false)
  const [labelsToPrint, setLabelsToPrint] = useState<
    Array<{
      productTitle: string
      productMaterial?: string | null
      productPrice: number
      size: string
      sku: string
      barcode: string
      stock: number
      quantityToPrint: number
    }>
  >([])

  // Toggle parent row expansion
  const toggleRowExpansion = (productId: string) => {
    setExpandedProductIds((prev) => {
      const next = new Set(prev)
      if (next.has(productId)) {
        next.delete(productId)
      } else {
        next.add(productId)
      }
      return next
    })
  }

  const expandAll = () => {
    setExpandedProductIds(new Set(products.map((p) => p.id)))
  }

  const collapseAll = () => {
    setExpandedProductIds(new Set())
  }

  // Fetch variant shelf placements when requested
  const fetchVariantShelves = async (variantId: string) => {
    if (variantShelves[variantId]) return
    setLoadingShelvesVariantId(variantId)
    try {
      const supabase = createBrowserClient()
      const placements = await getVariantShelfPlacements(supabase, variantId)
      setVariantShelves((prev) => ({ ...prev, [variantId]: placements }))
    } finally {
      setLoadingShelvesVariantId(null)
    }
  }

  // Open Relocation Drawer
  const openRelocationDrawer = async (
    variant: CompleteInventoryVariant,
    productTitle: string,
    currentStock: number
  ) => {
    setRelocateError(null)
    setDestShelfId('')
    setMoveQuantity('1')
    setSelectedVariantForMove({
      variant,
      productTitle,
      sourceShelfId: '',
      maxQty: currentStock,
    })
    setRelocateModalOpen(true)

    try {
      const supabase = createBrowserClient()
      const targetLocationId =
        (activeLocationId && activeLocationId !== 'all' ? activeLocationId : undefined) ||
        activeLocationsList[0]?.id

      const shelvesUrl = targetLocationId
        ? `/api/admin/shelves?locationId=${encodeURIComponent(targetLocationId)}`
        : '/api/admin/shelves'

      const [placements, shelvesRes] = await Promise.all([
        variantShelves[variant.id]
          ? Promise.resolve(variantShelves[variant.id])
          : getVariantShelfPlacements(supabase, variant.id),
        fetch(shelvesUrl).then((r) => r.json()).catch(() => null),
      ])

      if (placements) {
        setVariantShelves((prev) => ({ ...prev, [variant.id]: placements }))
        const primaryPlacement = placements.find((p: any) => (p.quantity || 0) > 0) || placements[0]
        if (primaryPlacement?.shelf_id) {
          setSelectedVariantForMove((prev) =>
            prev
              ? {
                  ...prev,
                  sourceShelfId: primaryPlacement.shelf_id,
                  maxQty: Math.max(0, primaryPlacement.quantity || 0),
                }
              : prev
          )
        }
      }

      if (shelvesRes?.success && Array.isArray(shelvesRes.shelves)) {
        setAllShelves(shelvesRes.shelves)
      }
    } catch (err: any) {
      setRelocateError(err?.message || 'Failed to load shelf coordinates')
    }
  }

  const handleExecuteMove = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedVariantForMove || !selectedVariantForMove.sourceShelfId || !destShelfId) {
      setRelocateError('Select both source and destination shelves.')
      return
    }
    if (selectedVariantForMove.sourceShelfId === destShelfId) {
      setRelocateError('Destination shelf must differ from source shelf.')
      return
    }

    setIsRelocating(true)
    setRelocateError(null)
    try {
      const qty = parseInt(moveQuantity, 10) || 1
      const targetLocId =
        (activeLocationId && activeLocationId !== 'all' ? activeLocationId : undefined) ||
        allShelves.find((s) => s.id === destShelfId)?.location_id ||
        activeLocationsList[0]?.id

      const response = await fetch('/api/admin/shelves/move', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key':
            typeof crypto !== 'undefined' && crypto.randomUUID
              ? crypto.randomUUID()
              : `${Date.now()}-${Math.random()}`,
        },
        body: JSON.stringify({
          locationId: targetLocId || null,
          fromShelfId: selectedVariantForMove.sourceShelfId,
          toShelfId: destShelfId,
          variantId: selectedVariantForMove.variant.id,
          quantity: qty,
          notes: 'reorganization',
        }),
      })

      const payload = await response.json()
      if (!response.ok || !payload.success) {
        throw new Error(payload?.error || 'Shelf relocation failed')
      }

      const supabase = createBrowserClient()
      const freshPlacements = await getVariantShelfPlacements(supabase, selectedVariantForMove.variant.id)
      setVariantShelves((prev) => ({ ...prev, [selectedVariantForMove.variant.id]: freshPlacements }))
      setRelocateModalOpen(false)
    } catch (err: any) {
      setRelocateError(err?.message || 'Relocation failed')
    } finally {
      setIsRelocating(false)
    }
  }

  // Shelf-Backed Atomic Variant Stock Adjustment (Single-Source-of-Truth + Storefront Revalidation)
  const handleStockAdjustment = async (
    productId: string,
    variantId: string,
    delta: number
  ) => {
    setAdjustingVariantId(variantId)
    const previousProducts = products

    // 1. Optimistic UI update
    setProducts((prev) =>
      prev.map((prod) => {
        if (prod.id !== productId) return prod
        const updatedVariants = prod.variants.map((v) => {
          if (v.id !== variantId) return v
          return { ...v, stock: Math.max(0, v.stock + delta) }
        })
        const nextTotal = updatedVariants.reduce((sum, v) => sum + v.stock, 0)
        return {
          ...prod,
          stock: nextTotal,
          totalVariantStock: nextTotal,
          variants: updatedVariants,
        }
      })
    )

    try {
      const apiRes = await fetch('/api/admin/storefront-inventory/adjust', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': `adj-${variantId}-${delta}-${Date.now()}`,
        },
        body: JSON.stringify({
          variantId,
          delta,
          locationId: activeLocationId || activeLocationsList[0]?.id || null,
          notes: 'Storefront Inventory inline cycle count adjustment',
        }),
      })
      const res = await apiRes.json().catch(() => ({}))

      if (!apiRes.ok || !res.success) {
        setProducts(previousProducts)
        setClassificationBanner({
          type: 'error',
          message: res?.error || 'Failed to persist stock adjustment. Reverted.',
        })
        return
      }

      if (res.newStock !== undefined) {
        setProducts((prev) =>
          prev.map((prod) => {
            if (prod.id !== productId) return prod
            const updatedVariants = prod.variants.map((v) =>
              v.id === variantId ? { ...v, stock: res.newStock } : v
            )
            const nextTotal =
              res.newProductStock ?? updatedVariants.reduce((sum, v) => sum + v.stock, 0)
            return {
              ...prod,
              stock: nextTotal,
              totalVariantStock: nextTotal,
              variants: updatedVariants,
            }
          })
        )
        // Refresh multi-location levels & expanded shelf placements to stay 100% synced
        const supabase = createBrowserClient()
        const [levels, placements] = await Promise.all([
          getInventoryLevels(supabase),
          variantShelves[variantId]
            ? getVariantShelfPlacements(supabase, variantId)
            : Promise.resolve(null),
        ])
        const map: Record<string, Record<string, number>> = {}
        levels.forEach((lvl: any) => {
          const locCode = lvl.location?.code || lvl.location_id
          if (!map[lvl.variant_id]) map[lvl.variant_id] = {}
          map[lvl.variant_id][locCode] = (lvl.available ?? lvl.on_hand) || 0
        })
        setInventoryLevels(map)
        if (placements) {
          setVariantShelves((prev) => ({ ...prev, [variantId]: placements }))
        }
      }
    } catch (err: any) {
      setProducts(previousProducts)
      setClassificationBanner({
        type: 'error',
        message: err?.message || 'Network error adjusting stock. Reverted.',
      })
    } finally {
      setAdjustingVariantId(null)
    }
  }

  // Copy Barcode to Clipboard
  const copyBarcodeText = (code: string) => {
    navigator.clipboard.writeText(code)
    setCopiedBarcode(code)
    setTimeout(() => setCopiedBarcode(null), 1500)
  }

  // Launch Thermal Label Printer for a Single Variant
  const printSingleVariantLabel = (product: CompleteInventoryProduct, variant: CompleteInventoryVariant) => {
    setLabelsToPrint([
      {
        productTitle: product.title,
        productMaterial: product.material,
        productPrice: Number(product.price) || 0,
        size: variant.size,
        sku: variant.sku,
        barcode: variant.barcode || variant.barcode_data || variant.sku,
        stock: variant.stock,
        quantityToPrint: 1,
      },
    ])
    setPrintModalOpen(true)
  }

  // Launch Bulk Catalog Thermal Label Printing
  const printBulkCatalogLabels = () => {
    const allLabels = products.flatMap((p) =>
      p.variants.map((v) => ({
        productTitle: p.title,
        productMaterial: p.material,
        productPrice: Number(p.price) || 0,
        size: v.size,
        sku: v.sku,
        barcode: v.barcode || v.barcode_data || v.sku,
        stock: v.stock,
        quantityToPrint: 1,
      }))
    )
    setLabelsToPrint(allLabels)
    setPrintModalOpen(true)
  }

  // Open 10-image Media Drawer for any inbound or live item
  const openMediaDrawer = (product: CompleteInventoryProduct) => {
    setMediaDrawerProduct(product)
    setManualMediaUrl('')
    const existing =
      product.media && product.media.length > 0
        ? product.media.map((m) => ({
            url: m.url,
            alt_text: m.alt_text || product.title,
            is_primary: m.is_primary,
          }))
        : product.image_url
          ? [{ url: product.image_url, alt_text: product.title, is_primary: true }]
          : []
    setDrawerMediaItems(existing)
  }

  const handleDrawerMediaUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = Array.from(e.target.files || [])
    e.target.value = ''
    if (selectedFiles.length === 0) return

    const remaining = 10 - drawerMediaItems.length
    if (remaining <= 0) {
      setClassificationBanner({
        type: 'error',
        message: 'Maximum 10 studio images allowed per garment.',
      })
      return
    }

    setIsUploadingDrawerMedia(true)
    try {
      const batch = selectedFiles.slice(0, remaining)
      const uploadedUrls: string[] = []
      const uploadErrors: string[] = []
      for (const file of batch) {
        const fd = new FormData()
        fd.append('file', file)
        fd.append('folder', 'products')
        const res = await fetch('/api/admin/upload', { method: 'POST', body: fd })
        const json = await res.json()
        if (res.ok && json.success && json.publicUrl) {
          uploadedUrls.push(json.publicUrl)
        } else {
          uploadErrors.push(json.error || `Failed to upload ${file.name}`)
        }
      }
      if (uploadedUrls.length > 0) {
        setDrawerMediaItems((prev) => [
          ...prev,
          ...uploadedUrls.map((url, idx) => ({
            url,
            alt_text: mediaDrawerProduct?.title || 'Garment Asset',
            is_primary: prev.length === 0 && idx === 0,
          })),
        ])
      }
      if (uploadErrors.length > 0) {
        setClassificationBanner({
          type: 'error',
          message: uploadErrors[0]!,
        })
      }
    } catch (err: any) {
      setClassificationBanner({
        type: 'error',
        message: err?.message || 'Image upload failed.',
      })
    } finally {
      setIsUploadingDrawerMedia(false)
    }
  }

  const handleSaveDrawerMedia = async () => {
    if (!mediaDrawerProduct) return
    setIsSavingMerchandising(true)
    try {
      const normalized = drawerMediaItems.map((m, idx) => ({
        url: m.url,
        alt_text: m.alt_text || mediaDrawerProduct.title,
        is_primary: idx === 0,
        display_order: idx,
      }))
      const res = await fetch(
        `/api/admin/storefront-inventory/${mediaDrawerProduct.id}/merchandise`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            media: normalized,
            image_url: normalized[0]?.url || null,
          }),
        }
      )
      const json = await res.json()
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to update media gallery')
      }

      setProducts((prev) =>
        prev.map((p) =>
          p.id === mediaDrawerProduct.id
            ? {
                ...p,
                image_url: normalized[0]?.url || null,
                media: json.media || p.media,
                inbound_status: json.product?.inbound_status ?? p.inbound_status,
              }
            : p
        )
      )
      setClassificationBanner({
        type: 'success',
        message: `Updated studio gallery (${normalized.length} image${normalized.length === 1 ? '' : 's'}) for ${mediaDrawerProduct.title}.`,
      })
      setMediaDrawerProduct(null)
    } catch (err: any) {
      setClassificationBanner({
        type: 'error',
        message: err?.message || 'Error saving media gallery.',
      })
    } finally {
      setIsSavingMerchandising(false)
    }
  }

  // Open Inline Pricing, MRP & Publish Drawer
  const openPricingDrawer = (product: CompleteInventoryProduct) => {
    setPricingDrawerProduct(product)
    setDrawerSellingPrice(String(Number(product.price) || 0))
    setDrawerCompareAtMrp(
      product.compare_at_price ? String(Number(product.compare_at_price)) : ''
    )
    setDrawerPublishLive((product as any).is_published !== false)
    setDrawerConfirmBelowCost(false)
    const overrides: Record<string, string> = {}
    for (const v of product.variants) {
      overrides[v.id] =
        v.price_override !== null && v.price_override !== undefined
          ? String(v.price_override)
          : ''
    }
    setDrawerVariantOverrides(overrides)
  }

  const handleSaveDrawerPricing = async () => {
    if (!pricingDrawerProduct) return
    const nextPrice = Math.max(0, parseFloat(drawerSellingPrice) || 0)
    const nextMrp = drawerCompareAtMrp.trim() ? parseFloat(drawerCompareAtMrp) : null
    const pricingBounds = validateStorefrontPricingBounds({
      price: nextPrice,
      compareAtPrice: nextMrp,
      costPrice: Number((pricingDrawerProduct as any).cost_price) || 0,
      variants: pricingDrawerProduct.variants.map((v) => ({
        sku: v.sku,
        size: v.size,
        cost_price: Number(v.cost_price ?? (pricingDrawerProduct as any).cost_price ?? 0),
        price_override: drawerVariantOverrides[v.id]?.trim()
          ? parseFloat(drawerVariantOverrides[v.id]!)
          : null,
      })),
    })

    if (!pricingBounds.validMrp) {
      setClassificationBanner({
        type: 'error',
        message: pricingBounds.mrpError || 'Listing Price / MRP must be >= Selling Price.',
      })
      return
    }

    if (drawerPublishLive) {
      const check = validateStorefrontPublishReadiness({
        price: nextPrice,
        category_id: pricingDrawerProduct.category_id,
        image_url: pricingDrawerProduct.image_url,
        media: pricingDrawerProduct.media,
        is_archived: pricingDrawerProduct.is_archived,
      })
      if (!check.ready) {
        setClassificationBanner({
          type: 'error',
          message: `Cannot publish "${pricingDrawerProduct.title}": ${check.reasons.join(' ')}`,
        })
        return
      }
      if (pricingBounds.belowCost && !drawerConfirmBelowCost) {
        setClassificationBanner({
          type: 'error',
          message: `Below-cost pricing on ${pricingBounds.affectedSkus.join(', ')}. Confirm below-cost publish checkbox first.`,
        })
        return
      }
    }

    setIsSavingMerchandising(true)
    try {
      const variantsPayload = pricingDrawerProduct.variants.map((v) => ({
        id: v.id,
        price_override:
          drawerVariantOverrides[v.id]?.trim()
            ? parseFloat(drawerVariantOverrides[v.id]!)
            : null,
      }))

      const res = await fetch(
        `/api/admin/storefront-inventory/${pricingDrawerProduct.id}/merchandise`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            price: nextPrice,
            compare_at_price: nextMrp,
            is_published: drawerPublishLive,
            confirmBelowCost: drawerConfirmBelowCost,
            variants: variantsPayload,
          }),
        }
      )
      const json = await res.json()
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to save pricing & publish status')
      }

      setProducts((prev) =>
        prev.map((p) =>
          p.id === pricingDrawerProduct.id
            ? {
                ...p,
                price: nextPrice,
                compare_at_price: nextMrp,
                is_published: drawerPublishLive,
                inbound_status: json.product?.inbound_status ?? p.inbound_status,
                variants: json.variants ? json.variants : p.variants,
              }
            : p
        )
      )
      setClassificationBanner({
        type: 'success',
        message: `${pricingDrawerProduct.title} synced at ${formatINR(nextPrice)}${
          drawerPublishLive ? ' — Live on Storefront' : ' — Saved as Draft'
        }.`,
      })
      setPricingDrawerProduct(null)
    } catch (err: any) {
      setClassificationBanner({
        type: 'error',
        message: err?.message || 'Pricing update failed.',
      })
    } finally {
      setIsSavingMerchandising(false)
    }
  }

  const handleTogglePublishRow = async (product: CompleteInventoryProduct) => {
    const currentlyPublished = (product as any).is_published !== false
    const targetPublish = !currentlyPublished

    if (targetPublish) {
      const readiness = validateStorefrontPublishReadiness(product)
      if (!readiness.ready) {
        setClassificationBanner({
          type: 'error',
          message: `Cannot publish "${product.title}": ${readiness.reasons.join(' ')}`,
        })
        if (!product.media?.length && !product.image_url) {
          openMediaDrawer(product)
        } else if (!product.category_id) {
          openClassifyDrawer(product)
        } else {
          openPricingDrawer(product)
        }
        return
      }
    }

    setTogglingPublishId(product.id)
    try {
      const res = await fetch(`/api/admin/storefront-inventory/${product.id}/merchandise`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_published: targetPublish }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Publish state update failed')
      }
      setProducts((prev) =>
        prev.map((p) =>
          p.id === product.id
            ? {
                ...p,
                is_published: targetPublish,
                inbound_status: json.product?.inbound_status ?? p.inbound_status,
              }
            : p
        )
      )
      setClassificationBanner({
        type: 'success',
        message: targetPublish
          ? `"${product.title}" is now LIVE on the Storefront.`
          : `"${product.title}" moved to unpublished draft.`,
      })
    } catch (err: any) {
      setClassificationBanner({
        type: 'error',
        message: err?.message || 'Failed to update Storefront visibility.',
      })
    } finally {
      setTogglingPublishId(null)
    }
  }

  const queueCounts = useMemo(() => {
    const all = products.filter((p) => !p.is_archived)
    return {
      all: all.length,
      inbound: all.filter((p) => (p as any).is_published === false).length,
      published: all.filter((p) => (p as any).is_published !== false).length,
      low_stock: all.filter((p) => p.stock <= 15).length,
    }
  }, [products])

  // Filtered dataset
  const filteredProducts = useMemo(() => {
    return products.filter((p) => {
      if (p.is_archived) return false
      const isPublished = (p as any).is_published !== false
      if (activeQueueTab === 'inbound' && isPublished) return false
      if (activeQueueTab === 'published' && !isPublished) return false
      if (activeQueueTab === 'low_stock' && p.stock > 15) return false

      const hierarchy = resolveGarmentCategory(p)

      // Category filter
      if (categoryFilter !== 'all') {
        const matchesCategory =
          hierarchy.parentId === categoryFilter ||
          hierarchy.parentCategory.toLowerCase() === categoryFilter.toLowerCase()
        if (!matchesCategory) return false
      }

      // Subcategory filter
      if (subcategoryFilter !== 'all') {
        const matchesSubcategory =
          hierarchy.subcategoryId === subcategoryFilter ||
          (hierarchy.subcategory &&
            hierarchy.subcategory.toLowerCase() === subcategoryFilter.toLowerCase())
        if (!matchesSubcategory) return false
      }

      // Channel filter
      if (channelFilter === 'online_only') {
        const onlineStock = getProductOnlineATP(p)
        if (onlineStock <= 0) return false
      } else if (channelFilter === 'physical_only') {
        const physicalStock = getProductPhysicalATP(p)
        if (physicalStock <= 0) return false
      } else if (channelFilter !== 'all') {
        // Specific store location code/id
        const locStock = getProductLocationStock(p, channelFilter)
        if (locStock <= 0) return false
      }

      // Stock status filter
      if (stockStatusFilter === 'depleted' && p.stock > 0) return false
      if (stockStatusFilter === 'low' && (p.stock === 0 || p.stock > 15)) return false
      if (stockStatusFilter === 'optimal' && p.stock <= 15) return false

      // Search query
      if (searchQuery.trim()) {
        const query = searchQuery.toLowerCase().trim()
        const matchesTitle = p.title.toLowerCase().includes(query)
        const matchesParentCat = hierarchy.parentCategory.toLowerCase().includes(query)
        const matchesSubcat = hierarchy.subcategory
          ? hierarchy.subcategory.toLowerCase().includes(query)
          : false
        const matchesMaterial = (p.material || '').toLowerCase().includes(query)
        const matchesVariant = p.variants.some(
          (v) =>
            v.sku.toLowerCase().includes(query) ||
            v.size.toLowerCase().includes(query) ||
            (v.barcode && v.barcode.toLowerCase().includes(query)) ||
            (v.barcode_data && v.barcode_data.toLowerCase().includes(query))
        )
        return (
          matchesTitle ||
          matchesParentCat ||
          matchesSubcat ||
          matchesMaterial ||
          matchesVariant
        )
      }

      return true
    })
  }, [
    products,
    activeQueueTab,
    categoryFilter,
    subcategoryFilter,
    channelFilter,
    stockStatusFilter,
    searchQuery,
    categoriesList,
    inventoryLevels,
    onlineLocations,
    physicalLocations,
  ])

  // Total columns for colSpan
  const totalColumns = 7 + physicalLocations.length

  return (
    <div className="space-y-4">
      {/* Workflow Tabs: Inbound Queue vs Live Storefront (Zero-reload client switching) */}
      <div className="flex flex-wrap items-center gap-1 border-b border-chrome-800 pb-0">
        {[
          { id: 'all' as const, label: 'All Garments', count: queueCounts.all },
          {
            id: 'inbound' as const,
            label: 'Inbound — Needs Media & Price',
            count: queueCounts.inbound,
            highlight: queueCounts.inbound > 0,
          },
          { id: 'published' as const, label: 'Published Live', count: queueCounts.published },
          { id: 'low_stock' as const, label: 'Low Stock (≤15)', count: queueCounts.low_stock },
        ].map((t) => {
          const isActive = activeQueueTab === t.id
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setActiveQueueTab(t.id)
                if (typeof window !== 'undefined') {
                  const nextUrl = new URL(window.location.href)
                  nextUrl.searchParams.set('tab', t.id)
                  window.history.replaceState(null, '', nextUrl.pathname + nextUrl.search)
                }
              }}
              className={`whitespace-nowrap shrink-0 -mb-px px-3.5 py-2.5 text-xs border-b-2 transition-colors flex items-center gap-2 ${
                isActive
                  ? 'border-emerald-500 text-zinc-100 font-semibold'
                  : 'border-transparent text-zinc-400 hover:text-zinc-100 hover:border-chrome-700'
              }`}
            >
              <span>{t.label}</span>
              <span
                className={`px-1.5 py-0.5 rounded-full text-3xs tabular-nums leading-none ${
                  isActive
                    ? 'bg-emerald-950/60 text-emerald-300 border border-emerald-700/60'
                    : t.highlight
                      ? 'bg-amber-950/60 text-amber-300 border border-amber-700/60'
                      : 'bg-chrome-850 text-zinc-400 border border-chrome-800'
                }`}
              >
                {t.count}
              </span>
            </button>
          )
        })}
      </div>

      {/* Clear 3-Step Publish Guide Banner when Inbound Drafts Exist */}
      {queueCounts.inbound > 0 && (activeQueueTab === 'inbound' || activeQueueTab === 'all') && (
        <div className="bg-chrome-900 border border-chrome-800 rounded-lg p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="text-xs font-semibold text-zinc-100 flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-emerald-500 shrink-0" />
              <span>
                {queueCounts.inbound} inbound garment{queueCounts.inbound === 1 ? '' : 's'} waiting to go live on the storefront
              </span>
            </div>
            <p className="text-2xs text-zinc-400">
              Complete the 3 quick badges right inside any draft row below — each badge opens the exact form you need.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-3xs font-medium shrink-0">
            <span className="px-2.5 py-1 rounded-md bg-chrome-950 border border-chrome-800 text-zinc-200">
              1. Assign Category
            </span>
            <span className="text-zinc-500">→</span>
            <span className="px-2.5 py-1 rounded-md bg-chrome-950 border border-chrome-800 text-zinc-200">
              2. Add 1+ Photo (or AI Studio)
            </span>
            <span className="text-zinc-500">→</span>
            <span className="px-2.5 py-1 rounded-md bg-chrome-950 border border-chrome-800 text-zinc-200">
              3. Set Price &amp; Publish Live
            </span>
          </div>
        </div>
      )}

      {/* Dense Controls Ribbon */}
      <div className="flex flex-col lg:flex-row justify-between items-stretch lg:items-center gap-2 p-2 bg-chrome-900 border border-chrome-800 text-xs">
        {/* Search */}
        <div className="flex-1 max-w-sm relative">
          <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-2.5" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search SKU, Barcode, Garment Title..."
            className="w-full bg-chrome-950 border border-chrome-800 pl-8 pr-3 py-1.5 text-xs text-zinc-100 placeholder-zinc-500 focus:outline-none focus:border-zinc-400"
          />
        </div>

        {/* Dynamic Cascading Filters */}
        <div className="flex items-center gap-2 flex-wrap">
          {/* Parent Category Filter */}
          <select
            value={categoryFilter}
            onChange={(e) => handleCategoryFilterChange(e.target.value)}
            className="bg-chrome-950 border border-chrome-800 px-2.5 py-1.5 text-2xs text-zinc-300 focus:outline-none"
            title="Filter by Root Category"
          >
            <option value="all">All Categories</option>
            {rootCategories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          {/* Subcategory Filter (Dynamically populated from public.categories via parent_id) */}
          <select
            value={subcategoryFilter}
            onChange={(e) => setSubcategoryFilter(e.target.value)}
            className="bg-chrome-950 border border-chrome-800 px-2.5 py-1.5 text-2xs text-zinc-300 focus:outline-none"
            title="Filter by Subcategory (Derived from Category Hierarchy)"
          >
            <option value="all">All Subcategories</option>
            {availableSubcategories.map((sc) => (
              <option key={sc.id} value={sc.id}>
                {sc.name}
              </option>
            ))}
          </select>

          {/* Channel Filter (Online vs Physical Stores) */}
          <select
            value={channelFilter}
            onChange={(e) => setChannelFilter(e.target.value)}
            className="bg-chrome-950 border border-chrome-800 px-2.5 py-1.5 text-2xs text-zinc-300 focus:outline-none"
            title="Filter by Fulfillment Channel"
          >
            <option value="all">All Channels</option>
            <option value="online_only">Online Store Available</option>
            <option value="physical_only">Physical Stores Available</option>
            {physicalLocations.map((loc) => (
              <option key={loc.id} value={loc.code}>
                Store: {loc.code} ({loc.city || loc.name})
              </option>
            ))}
          </select>

          {/* Stock Status Filter */}
          <select
            value={stockStatusFilter}
            onChange={(e) => setStockStatusFilter(e.target.value as any)}
            className="bg-chrome-950 border border-chrome-800 px-2.5 py-1.5 text-2xs text-zinc-300 focus:outline-none"
          >
            <option value="all">All Stock Statuses</option>
            <option value="optimal">Optimal (&gt;15)</option>
            <option value="low">Low Stock (&le;15)</option>
            <option value="depleted">Depleted (0)</option>
          </select>

          {/* Expansion & Print Controls */}
          <div className="flex items-center gap-1 border-l border-chrome-800 pl-2">
            <button
              onClick={expandAll}
              className="px-2 py-1 bg-chrome-950 hover:bg-chrome-850 text-zinc-400 hover:text-zinc-200 border border-chrome-800 text-3xs"
            >
              Expand
            </button>
            <button
              onClick={collapseAll}
              className="px-2 py-1 bg-chrome-950 hover:bg-chrome-850 text-zinc-400 hover:text-zinc-200 border border-chrome-800 text-3xs"
            >
              Collapse
            </button>
            <button
              onClick={printBulkCatalogLabels}
              className="px-2.5 py-1 bg-chrome-850 hover:bg-chrome-800 text-zinc-200 border border-chrome-750 text-3xs flex items-center gap-1"
            >
              <Printer className="w-3 h-3 text-emerald-400" />
              <span>Print Barcodes</span>
            </button>
          </div>
        </div>
      </div>

      {/* Classification Feedback Toast Banner */}
      {classificationBanner && (
        <div
          className={`px-3 py-2 border text-xs flex items-center justify-between gap-3 ${
            classificationBanner.type === 'success'
              ? 'bg-emerald-950/40 border-emerald-700/60 text-emerald-300'
              : 'bg-rose-950/40 border-rose-700/60 text-rose-300'
          }`}
        >
          <span>{classificationBanner.message}</span>
          <button
            type="button"
            onClick={() => setClassificationBanner(null)}
            className="text-zinc-400 hover:text-white p-0.5"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Bulk Taxonomy Assignment Bar (visible when 1+ garments checked) */}
      {selectedProductIds.size > 0 && (
        <div className="bg-chrome-900 border border-emerald-700/70 p-3 flex flex-col lg:flex-row lg:items-end justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="px-2 py-0.5 bg-emerald-950 border border-emerald-700 text-emerald-300 text-2xs font-mono font-bold">
              {selectedProductIds.size} SELECTED
            </span>
            <span className="text-xs text-zinc-200 font-medium">
              Bulk Assign Category & Subcategory
            </span>
            <button
              type="button"
              onClick={() => setSelectedProductIds(new Set())}
              className="text-2xs font-mono text-zinc-400 hover:text-zinc-200 underline"
            >
              Clear
            </button>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-end gap-2.5 flex-1 min-w-0 lg:max-w-2xl">
            <div className="flex-1 min-w-0">
              <CategorySubcategorySelector
                compact
                showQuickCreate
                categories={categoriesList}
                value={bulkCategoryId}
                onChange={(effectiveId, meta) => {
                  setBulkCategoryId(effectiveId)
                  setBulkTaxonomyMeta(meta)
                }}
                onCategoryCreated={handleCategoryCreated}
              />
            </div>
            <Button
              type="button"
              size="sm"
              disabled={!bulkTaxonomyMeta.parentCategoryId || isAssigningCategory}
              isLoading={isAssigningCategory}
              onClick={() =>
                submitCategoryAssignment(Array.from(selectedProductIds), bulkTaxonomyMeta)
              }
              className="h-8 px-3 bg-emerald-700 hover:bg-emerald-600 text-white font-mono text-2xs uppercase tracking-wider rounded-none shrink-0"
            >
              Apply Classification
            </Button>
          </div>
        </div>
      )}

      {/* Main Multi-Location Matrix Table */}
      <div className="bg-chrome-900 border border-chrome-800 overflow-x-auto select-none">
        <table className="w-full text-left text-xs border-collapse">
          <thead>
            <tr className="border-b border-chrome-800 bg-chrome-950 text-3xs uppercase tracking-wider text-zinc-400">
              <th className="py-2 px-3 w-14">
                <div className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    aria-label="Select all visible garments"
                    checked={
                      filteredProducts.length > 0 &&
                      filteredProducts.every((p) => selectedProductIds.has(p.id))
                    }
                    onChange={(e) => {
                      if (e.target.checked) {
                        setSelectedProductIds(new Set(filteredProducts.map((p) => p.id)))
                      } else {
                        setSelectedProductIds(new Set())
                      }
                    }}
                    className="w-3.5 h-3.5 accent-emerald-600 cursor-pointer"
                  />
                </div>
              </th>
              <th className="py-2 px-3 font-semibold">SKU / Garment</th>
              <th className="py-2 px-3 font-semibold">Category & Subcategory</th>
              <th className="py-2 px-3 font-semibold text-right">Price / MRP</th>
              <th className="py-2 px-3 font-semibold text-center">Global ATP</th>
              <th className="py-2 px-3 font-semibold text-center">Online Store (ATP)</th>
              {/* Dynamic Physical Store Columns populated from LocationContext */}
              {physicalLocations.map((loc) => (
                <th
                  key={loc.id}
                  className="py-2 px-3 font-semibold text-center text-zinc-400"
                  title={`${loc.name} (${loc.city || 'Store'})`}
                >
                  {loc.code}
                </th>
              ))}
              <th className="py-2 px-3 font-semibold">Status</th>
              <th className="py-2 px-3 font-semibold text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-chrome-800">
            {filteredProducts.map((product) => {
              const isExpanded = expandedProductIds.has(product.id)
              const firstImage = product.media?.[0]?.url || product.image_url
              const isLow = product.stock <= 15 && product.stock > 0
              const isDepleted = product.stock === 0
              const hierarchy = resolveGarmentCategory(product)
              const onlineATP = getProductOnlineATP(product)

              return (
                <React.Fragment key={product.id}>
                  {/* Parent Product Row */}
                  <tr
                    className={`hover:bg-chrome-850 transition-colors ${
                      isExpanded ? 'bg-chrome-850/50' : ''
                    }`}
                  >
                    {/* Selection Checkbox & Expand Toggle */}
                    <td className="py-2 px-3 text-center">
                      <div className="flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          aria-label={`Select ${product.title}`}
                          checked={selectedProductIds.has(product.id)}
                          onChange={() => toggleProductSelection(product.id)}
                          className="w-3.5 h-3.5 accent-emerald-600 cursor-pointer"
                        />
                        <button
                          onClick={() => toggleRowExpansion(product.id)}
                          className="p-1 text-zinc-400 hover:text-zinc-100"
                          title={isExpanded ? 'Collapse Variants' : 'Expand Variants'}
                        >
                          {isExpanded ? (
                            <ChevronDown className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    </td>

                    {/* Garment Title, Thumbnail Drawer Trigger & Supplier Provenance */}
                    <td className="py-2 px-3">
                      <div className="flex items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => openMediaDrawer(product)}
                          title={`Manage Studio Images (${product.media?.length || (firstImage ? 1 : 0)}/10)`}
                          className="w-9 h-9 relative bg-chrome-950 border border-chrome-800 hover:border-emerald-500 shrink-0 overflow-hidden group/img"
                        >
                          {firstImage ? (
                            <Image
                              src={firstImage}
                              alt={product.title}
                              fill
                              unoptimized
                              className="object-cover"
                              sizes="36px"
                            />
                          ) : (
                            <div className="w-full h-full flex flex-col items-center justify-center text-amber-400 text-[9px] bg-amber-950/30">
                              <ImageIcon className="w-3 h-3" />
                              <span>+IMG</span>
                            </div>
                          )}
                        </button>
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <Link
                              href={`/storefront-inventory/${product.id}`}
                              className="font-semibold text-zinc-100 hover:text-white transition-colors text-xs truncate max-w-[190px]"
                            >
                              {product.title}
                            </Link>
                            <span
                              className={`px-1 py-0.2 text-[9px] font-mono border uppercase ${
                                (product as any).is_published === false
                                  ? 'bg-amber-950/60 text-amber-300 border-amber-700/70'
                                  : 'bg-emerald-950/60 text-emerald-300 border-emerald-800/70'
                              }`}
                            >
                              {(product as any).is_published === false ? 'INBOUND DRAFT' : 'LIVE'}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 text-3xs text-zinc-400 flex-wrap">
                            <span>{product.variants.length} Size Variants</span>
                            <button
                              type="button"
                              onClick={() => openMediaDrawer(product)}
                              className="text-emerald-400 hover:text-emerald-300 underline"
                            >
                              {product.media?.length || (firstImage ? 1 : 0)}/10 imgs
                            </button>
                            {product.supplier && (
                              <span className="text-zinc-400">
                                &bull; Vendor: {product.supplier.vendor_code || product.supplier.name}
                              </span>
                            )}
                          </div>
                          {/* Interactive Publish Readiness Checklist for Inbound Drafts */}
                          {(product as any).is_published === false && (() => {
                            const hasCategory = Boolean(product.category_id && hierarchy.parentCategory !== 'Unassigned')
                            const hasPhoto = Boolean(firstImage || (product.media && product.media.length > 0))
                            const hasPrice = Number(product.price) > 0
                            return (
                              <div className="flex items-center gap-1.5 flex-wrap pt-1">
                                <button
                                  type="button"
                                  onClick={() => openClassifyDrawer(product)}
                                  className={`px-2 py-0.5 rounded-md text-3xs font-medium border inline-flex items-center gap-1 transition-colors ${
                                    hasCategory
                                      ? 'bg-emerald-950/40 text-emerald-300 border-emerald-700/60'
                                      : 'bg-amber-950/40 text-amber-300 border-amber-700/60 hover:bg-amber-900/50'
                                  }`}
                                >
                                  {hasCategory ? <Check className="w-3 h-3" /> : <Plus className="w-3 h-3" />}
                                  <span>Category</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openMediaDrawer(product)}
                                  className={`px-2 py-0.5 rounded-md text-3xs font-medium border inline-flex items-center gap-1 transition-colors ${
                                    hasPhoto
                                      ? 'bg-emerald-950/40 text-emerald-300 border-emerald-700/60'
                                      : 'bg-amber-950/40 text-amber-300 border-amber-700/60 hover:bg-amber-900/50'
                                  }`}
                                >
                                  {hasPhoto ? <Check className="w-3 h-3" /> : <Plus className="w-3 h-3" />}
                                  <span>Photo</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openPricingDrawer(product)}
                                  className={`px-2 py-0.5 rounded-md text-3xs font-medium border inline-flex items-center gap-1 transition-colors ${
                                    hasPrice
                                      ? 'bg-emerald-950/40 text-emerald-300 border-emerald-700/60'
                                      : 'bg-amber-950/40 text-amber-300 border-amber-700/60 hover:bg-amber-900/50'
                                  }`}
                                >
                                  {hasPrice ? <Check className="w-3 h-3" /> : <Plus className="w-3 h-3" />}
                                  <span>Price</span>
                                </button>
                                <Link
                                  href={`/media-studio?productId=${encodeURIComponent(product.id)}`}
                                  className="px-2 py-0.5 rounded-md text-3xs font-medium border border-chrome-800 bg-chrome-950 text-zinc-200 hover:bg-chrome-850 inline-flex items-center gap-1 transition-colors"
                                >
                                  <Sparkles className="w-3 h-3 text-emerald-500" />
                                  <span>AI Studio</span>
                                </Link>
                              </div>
                            )
                          })()}
                        </div>
                      </div>
                    </td>

                    {/* Dynamic Category & Subcategory Hierarchy */}
                    <td className="py-2 px-3">
                      <div className="flex items-start justify-between gap-2 group/cat">
                        <div className="space-y-0.5 min-w-0">
                          <span className="text-zinc-200 text-xs font-medium block truncate">
                            {hierarchy.parentCategory}
                          </span>
                          {hierarchy.subcategory ? (
                            <span className="inline-block px-1.5 py-0.5 text-3xs font-mono bg-chrome-950 text-zinc-400 border border-chrome-800">
                              {hierarchy.subcategory}
                            </span>
                          ) : (
                            <span className="text-zinc-600 text-3xs font-mono">—</span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => openClassifyDrawer(product)}
                          title="Move / Reclassify Category & Subcategory"
                          className="p-1 text-zinc-500 hover:text-emerald-400 hover:bg-chrome-800 transition-colors shrink-0"
                        >
                          <Tags className="w-3 h-3" />
                        </button>
                      </div>
                    </td>

                    {/* Price / MRP & Cost / Margin Quick Edit */}
                    <td className="py-2 px-3 text-right tabular-nums">
                      <button
                        type="button"
                        onClick={() => openPricingDrawer(product)}
                        className="text-right group/price hover:opacity-90 ml-auto block"
                        title="Edit Selling Price, MRP & Storefront Publish Status"
                      >
                        <div
                          className={`font-semibold text-xs ${
                            Number(product.price) <= 0 ? 'text-amber-400' : 'text-zinc-100 group-hover/price:text-emerald-300'
                          }`}
                        >
                          {Number(product.price) > 0 ? formatINR(product.price) : 'Set Price'}
                        </div>
                        {product.compare_at_price && Number(product.compare_at_price) > Number(product.price) && (
                          <div className="text-[10px] text-zinc-500 line-through">
                            {formatINR(Number(product.compare_at_price))}
                          </div>
                        )}
                        {Number((product as any).cost_price) > 0 && (
                          <div className="text-[9px] text-zinc-500">
                            Cost: {formatINR(Number((product as any).cost_price))}
                            {computeGrossMarginPercent(product.price, (product as any).cost_price) !== null && (
                              <span className="text-emerald-400 ml-1">
                                ({computeGrossMarginPercent(product.price, (product as any).cost_price)}%)
                              </span>
                            )}
                          </div>
                        )}
                      </button>
                    </td>

                    {/* Global ATP (Available To Promise) */}
                    <td className="py-2 px-3 text-center">
                      <span className="font-bold text-xs tabular-nums text-zinc-100">
                        {product.stock}
                      </span>
                    </td>

                    {/* Online Store (ATP) Aggregated Stock */}
                    <td className="py-2 px-3 text-center tabular-nums text-xs text-zinc-200 font-medium">
                      {onlineATP}
                    </td>

                    {/* Dynamic Physical Store Columns */}
                    {physicalLocations.map((loc) => {
                      const storeStock = getProductLocationStock(product, loc.code)
                      return (
                        <td
                          key={loc.id}
                          className="py-2 px-3 text-center tabular-nums text-2xs text-zinc-400"
                        >
                          {storeStock}
                        </td>
                      )
                    })}

                    {/* Stock Status */}
                    <td className="py-2 px-3">
                      <StatusBadge
                        variant={isDepleted ? 'depleted' : isLow ? 'low_stock' : 'optimal'}
                        dot
                      >
                        {isDepleted ? 'Depleted' : isLow ? 'Low Stock' : 'Optimal'}
                      </StatusBadge>
                    </td>

                    {/* Actions */}
                    <td className="py-2 px-3 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        {(product as any).is_published === false ? (() => {
                          const hasCategory = Boolean(product.category_id && hierarchy.parentCategory !== 'Unassigned')
                          const hasPhoto = Boolean(firstImage || (product.media && product.media.length > 0))
                          const hasPrice = Number(product.price) > 0
                          const isReadyToPublish = hasCategory && hasPhoto && hasPrice
                          return (
                            <button
                              type="button"
                              disabled={togglingPublishId === product.id}
                              onClick={() => {
                                if (isReadyToPublish) {
                                  handleTogglePublishRow(product)
                                } else if (!hasCategory) {
                                  openClassifyDrawer(product)
                                } else if (!hasPhoto) {
                                  openMediaDrawer(product)
                                } else {
                                  openPricingDrawer(product)
                                }
                              }}
                              title={
                                isReadyToPublish
                                  ? 'All checks done — publish live!'
                                  : !hasCategory
                                    ? 'Next step: Assign a category'
                                    : !hasPhoto
                                      ? 'Next step: Add at least 1 photo'
                                      : 'Next step: Set a selling price'
                              }
                              className={`px-2.5 py-1 rounded-md text-3xs font-semibold border whitespace-nowrap inline-flex items-center gap-1 transition-colors ${
                                isReadyToPublish
                                  ? 'bg-emerald-600 hover:bg-emerald-500 text-white border-emerald-600'
                                  : 'bg-chrome-950 hover:bg-chrome-850 text-zinc-200 border-chrome-800'
                              }`}
                            >
                              {isReadyToPublish ? 'Publish Live' : !hasCategory ? '1. Category' : !hasPhoto ? '2. Photo' : '3. Price'}
                            </button>
                          )
                        })() : (
                          <button
                            type="button"
                            disabled={togglingPublishId === product.id}
                            onClick={() => handleTogglePublishRow(product)}
                            title="Unpublish from Storefront"
                            className="p-1.5 rounded-md border border-emerald-800/70 text-emerald-400 hover:bg-emerald-950/40 transition-colors"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openPricingDrawer(product)}
                          className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-chrome-850 transition-colors"
                          title="Edit Price & MRP"
                        >
                          <IndianRupee className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openMediaDrawer(product)}
                          className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-chrome-850 transition-colors"
                          title="Manage Images (Up to 10)"
                        >
                          <ImageIcon className="w-3.5 h-3.5" />
                        </button>
                        <Link
                          href={`/storefront-inventory/${product.id}`}
                          className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-chrome-850 transition-colors"
                          title="Open Full Merchandising Studio"
                        >
                          <Edit className="w-3.5 h-3.5" />
                        </Link>
                        <button
                          onClick={() => {
                            const v = product.variants[0]
                            if (v) printSingleVariantLabel(product, v)
                          }}
                          className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-chrome-850 transition-colors"
                          title="Print Barcode Label"
                        >
                          <Printer className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>

                  {/* Child Variant Rows */}
                  {isExpanded &&
                    product.variants.map((variant) => {
                      const isAdjusting = adjustingVariantId === variant.id
                      const placements = variantShelves[variant.id]

                      return (
                        <tr
                          key={variant.id}
                          className="bg-chrome-950/70 border-b border-chrome-850 hover:bg-chrome-950 transition-colors"
                        >
                          <td className="py-1.5 px-3"></td>

                          {/* Size & SKU */}
                          <td className="py-1.5 px-3 pl-8">
                            <div className="flex items-center gap-2">
                              <span className="w-5 h-5 flex items-center justify-center text-3xs font-bold uppercase bg-chrome-800 text-zinc-200 border border-chrome-750">
                                {variant.size}
                              </span>
                              <span className="font-mono text-2xs text-zinc-300 font-semibold tabular-nums">
                                {variant.sku}
                              </span>
                            </div>
                          </td>

                          {/* 1D Barcode with Copy */}
                          <td className="py-1.5 px-3">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono text-3xs text-zinc-500 tabular-nums">
                                {variant.barcode || variant.barcode_data || variant.sku}
                              </span>
                              <button
                                onClick={() => copyBarcodeText(variant.barcode || variant.sku)}
                                className="p-0.5 text-zinc-600 hover:text-zinc-300"
                                title="Copy barcode string"
                              >
                                {copiedBarcode === (variant.barcode || variant.sku) ? (
                                  <Check className="w-2.5 h-2.5 text-emerald-400" />
                                ) : (
                                  <Copy className="w-2.5 h-2.5" />
                                )}
                              </button>
                            </div>
                          </td>

                          {/* Price Override */}
                          <td className="py-1.5 px-3 text-right text-3xs text-zinc-500 tabular-nums">
                            {variant.price_override ? formatINR(variant.price_override) : '—'}
                          </td>

                          {/* Global Variant Stock Count & Inline Atomic Adjuster */}
                          <td className="py-1.5 px-3 text-center">
                            <div className="inline-flex items-center gap-1 bg-chrome-900 border border-chrome-800 px-1 py-0.5">
                              <button
                                onClick={() => handleStockAdjustment(product.id, variant.id, -1)}
                                disabled={isAdjusting || variant.stock <= 0}
                                className="p-0.5 text-zinc-400 hover:text-zinc-100 disabled:opacity-30"
                                title="Decrement stock (-1)"
                              >
                                <Minus className="w-2.5 h-2.5" />
                              </button>
                              <span className="text-2xs font-bold text-zinc-100 tabular-nums px-1.5 min-w-[20px] text-center">
                                {variant.stock}
                              </span>
                              <button
                                onClick={() => handleStockAdjustment(product.id, variant.id, 1)}
                                disabled={isAdjusting}
                                className="p-0.5 text-zinc-400 hover:text-zinc-100 disabled:opacity-30"
                                title="Increment stock (+1)"
                              >
                                <Plus className="w-2.5 h-2.5" />
                              </button>
                            </div>
                          </td>

                          {/* Online Variant Stock */}
                          <td className="py-1.5 px-3 text-center tabular-nums text-2xs text-zinc-300">
                            {onlineLocations[0]
                              ? getVariantLocationStock(variant.id, onlineLocations[0].code)
                              : variant.stock}
                          </td>

                          {/* Physical Store Variant Stocks */}
                          {physicalLocations.map((loc) => (
                            <td
                              key={loc.id}
                              className="py-1.5 px-3 text-center tabular-nums text-2xs text-zinc-400"
                            >
                              {getVariantLocationStock(variant.id, loc.code)}
                            </td>
                          ))}

                          {/* Multi-Location Shelf Allocations */}
                          <td className="py-1.5 px-3">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {placements && placements.length > 0 ? (
                                placements.map((pl) => (
                                  <span
                                    key={pl.id}
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 text-3xs font-mono bg-chrome-900 text-zinc-300 border border-chrome-800"
                                  >
                                    <MapPin className="w-2.5 h-2.5 text-emerald-400" />
                                    <span>{pl.shelf?.coordinate || pl.shelf_id.slice(0, 8)}</span>
                                    <span className="text-emerald-400 font-semibold tabular-nums">
                                      ({pl.quantity})
                                    </span>
                                  </span>
                                ))
                              ) : (
                                <button
                                  onClick={() => fetchVariantShelves(variant.id)}
                                  className="text-3xs text-zinc-500 hover:text-zinc-300 underline"
                                >
                                  {loadingShelvesVariantId === variant.id
                                    ? 'Loading Bins...'
                                    : 'Show Bins'}
                                </button>
                              )}
                            </div>
                          </td>

                          {/* Actions */}
                          <td className="py-1.5 px-3 text-right">
                            <div className="flex items-center justify-end gap-1">
                              <button
                                onClick={() =>
                                  openRelocationDrawer(
                                    variant,
                                    product.title,
                                    variant.stock
                                  )
                                }
                                className="px-1.5 py-0.5 text-3xs bg-chrome-900 hover:bg-chrome-800 text-zinc-300 border border-chrome-800 flex items-center gap-1"
                                title="Relocate stock between shelves"
                              >
                                <ArrowRightLeft className="w-2.5 h-2.5 text-zinc-400" />
                                <span>Move</span>
                              </button>
                              <button
                                onClick={() => printSingleVariantLabel(product, variant)}
                                className="p-1 text-zinc-500 hover:text-zinc-200"
                                title="Print Variant Barcode Label"
                              >
                                <Printer className="w-3 h-3" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                </React.Fragment>
              )
            })}

            {filteredProducts.length === 0 && (
              <tr>
                <td colSpan={totalColumns} className="py-12 text-center text-xs text-zinc-500">
                  No products or variants matching filter criteria.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Relocate Shelf Stock Slide-Over Drawer */}
      <SlideOverDrawer
        isOpen={relocateModalOpen}
        onClose={() => setRelocateModalOpen(false)}
        title="Inter-Shelf Stock Relocation"
        description="Transfer inventory from current shelf coordinates to another bin with atomic ledger registration."
        width="max-w-lg"
      >
        <form onSubmit={handleExecuteMove} className="space-y-4">
          <div className="p-3 bg-chrome-950 border border-chrome-800 space-y-1 text-2xs">
            <span className="text-zinc-500 uppercase block">Selected Garment</span>
            <div className="font-semibold text-zinc-200 text-xs">
              {selectedVariantForMove?.productTitle} — Size {selectedVariantForMove?.variant.size}
            </div>
            <div className="text-zinc-400 font-mono text-3xs">
              SKU: {selectedVariantForMove?.variant.sku} &bull; Total Available: {selectedVariantForMove?.maxQty} units
            </div>
          </div>

          {relocateError && (
            <div className="p-2.5 bg-red-950/60 border border-red-800/70 text-red-300 text-2xs">
              {relocateError}
            </div>
          )}

          <div className="space-y-1">
            <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
              Source Shelf Coordinate *
            </label>
            <select
              value={selectedVariantForMove?.sourceShelfId || ''}
              onChange={(e) => {
                const chosenId = e.target.value
                const placement = (
                  selectedVariantForMove ? variantShelves[selectedVariantForMove.variant.id] : []
                )?.find((p: any) => p.shelf_id === chosenId)
                setSelectedVariantForMove((prev) =>
                  prev
                    ? {
                        ...prev,
                        sourceShelfId: chosenId,
                        maxQty: Math.max(0, placement?.quantity ?? prev.variant.stock),
                      }
                    : prev
                )
              }}
              required
              className="w-full bg-chrome-950 border border-chrome-800 px-3 py-1.5 text-xs text-zinc-100 focus:outline-none focus:border-zinc-400"
            >
              <option value="">Select source shelf bin...</option>
              {(selectedVariantForMove
                ? variantShelves[selectedVariantForMove.variant.id] || []
                : []
              ).map((p: any) => (
                <option key={p.shelf_id} value={p.shelf_id}>
                  {p.shelf?.coordinate || p.shelf_id} ({p.quantity} units available)
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
              Destination Shelf Coordinate *
            </label>
            <select
              value={destShelfId}
              onChange={(e) => setDestShelfId(e.target.value)}
              required
              className="w-full bg-chrome-950 border border-chrome-800 px-3 py-1.5 text-xs text-zinc-100 focus:outline-none focus:border-zinc-400"
            >
              <option value="">Select target shelf bin...</option>
              {allShelves
                .filter((sh) => sh.id !== selectedVariantForMove?.sourceShelfId)
                .map((sh) => (
                  <option key={sh.id} value={sh.id}>
                    {sh.coordinate} (Cap: {sh.max_unit_capacity})
                  </option>
                ))}
            </select>
          </div>

          <div className="space-y-1">
            <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
              Quantity to Transfer *
            </label>
            <input
              type="number"
              min="1"
              max={selectedVariantForMove?.maxQty || 100}
              value={moveQuantity}
              onChange={(e) => setMoveQuantity(e.target.value)}
              required
              className="w-full bg-chrome-950 border border-chrome-800 px-3 py-1.5 text-xs text-zinc-100 focus:outline-none focus:border-zinc-400 tabular-nums"
            />
          </div>

          <div className="pt-2 flex justify-end gap-2">
            <Button
              type="button"
              variant="terminal"
              size="sm"
              onClick={() => setRelocateModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="default"
              size="sm"
              isLoading={isRelocating}
              className="bg-zinc-100 hover:bg-white text-zinc-950 font-semibold rounded-none"
            >
              Execute Move
            </Button>
          </div>
        </form>
      </SlideOverDrawer>

      {/* Thermal Label Print Engine Modal */}
      {printModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl bg-chrome-900 border border-chrome-800 p-4 shadow-2xl font-mono text-xs space-y-4">
            <div className="flex items-center justify-between border-b border-chrome-800 pb-2">
              <span className="font-semibold text-zinc-200 flex items-center gap-2">
                <Printer className="w-4 h-4 text-emerald-400" />
                Thermal Barcode Label Print Engine ({labelsToPrint.length} labels queued)
              </span>
              <button
                onClick={() => setPrintModalOpen(false)}
                className="text-zinc-500 hover:text-zinc-200"
              >
                ✕
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-96 overflow-y-auto p-2 bg-chrome-950 border border-chrome-800">
              {labelsToPrint.map((lbl, idx) => (
                <div
                  key={idx}
                  className="p-3 bg-white text-black border border-zinc-300 font-mono space-y-1.5 select-none shadow-sm"
                >
                  <div className="flex justify-between items-center text-[10px] border-b border-black pb-0.5">
                    <span className="font-bold">MAISON TG</span>
                    <span className="font-bold uppercase">{formatINR(lbl.productPrice)}</span>
                  </div>
                  <div>
                    <span className="text-xs font-bold block truncate">{lbl.productTitle}</span>
                    <div className="flex justify-between text-[10px] text-zinc-700">
                      <span>SIZE: {lbl.size}</span>
                      <span>{lbl.sku}</span>
                    </div>
                  </div>
                  <div className="flex justify-center py-1 bg-white">
                    <Barcode value={lbl.barcode} height={32} width={1.6} displayValue={false} />
                  </div>
                  <div className="text-center text-[9px] font-mono tracking-widest">
                    {lbl.barcode}
                  </div>
                </div>
              ))}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-chrome-800">
              <Button
                variant="terminal"
                size="sm"
                onClick={() => setPrintModalOpen(false)}
              >
                Close
              </Button>
              <Button
                variant="default"
                size="sm"
                onClick={() => window.print()}
                className="bg-zinc-100 hover:bg-white text-zinc-950 font-semibold rounded-none flex items-center gap-1.5"
              >
                <Printer className="w-3.5 h-3.5" /> Print All Queued Labels
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Single-Garment Category & Subcategory Reclassification Drawer */}
      <SlideOverDrawer
        isOpen={!!classifyDrawerProduct}
        onClose={() => setClassifyDrawerProduct(null)}
        title="Classify Garment Taxonomy"
        description={
          classifyDrawerProduct
            ? `Assign ${classifyDrawerProduct.title} to a Parent Category and optional Subcategory`
            : undefined
        }
        width="md"
      >
        {classifyDrawerProduct && (
          <div className="space-y-5">
            <div className="p-3 bg-chrome-950 border border-chrome-800 space-y-1">
              <div className="text-xs font-semibold text-zinc-100">
                {classifyDrawerProduct.title}
              </div>
              <div className="text-2xs font-mono text-zinc-400">
                Current: {resolveGarmentCategory(classifyDrawerProduct).parentCategory}
                {resolveGarmentCategory(classifyDrawerProduct).subcategory
                  ? ` / ${resolveGarmentCategory(classifyDrawerProduct).subcategory}`
                  : ''}
              </div>
            </div>

            <CategorySubcategorySelector
              categories={categoriesList}
              value={drawerCategoryId}
              onChange={(effectiveId, meta) => {
                setDrawerCategoryId(effectiveId)
                setDrawerTaxonomyMeta(meta)
              }}
              onCategoryCreated={handleCategoryCreated}
            />

            <div className="pt-3 border-t border-chrome-800 flex items-center justify-end gap-2">
              <Button
                type="button"
                variant="terminal"
                size="sm"
                onClick={() => setClassifyDrawerProduct(null)}
                className="h-8 px-3 text-2xs font-mono rounded-none"
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={!drawerTaxonomyMeta.parentCategoryId || isAssigningCategory}
                isLoading={isAssigningCategory}
                onClick={() =>
                  submitCategoryAssignment([classifyDrawerProduct.id], drawerTaxonomyMeta)
                }
                className="h-8 px-4 bg-emerald-700 hover:bg-emerald-600 text-white font-mono text-2xs uppercase tracking-wider rounded-none"
              >
                Save Classification
              </Button>
            </div>
          </div>
        )}
      </SlideOverDrawer>

      {/* Studio 10-Image Gallery Merchandising Drawer */}
      <SlideOverDrawer
        isOpen={!!mediaDrawerProduct}
        onClose={() => setMediaDrawerProduct(null)}
        title="Studio Image Gallery (Up to 10)"
        description={
          mediaDrawerProduct
            ? `Upload photos & set primary cover for ${mediaDrawerProduct.title}`
            : undefined
        }
        width="lg"
      >
        {mediaDrawerProduct && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 p-3 bg-chrome-950 border border-chrome-800">
              <div className="text-2xs text-zinc-400">
                <span className="text-zinc-100 font-semibold">{drawerMediaItems.length}/10</span> images attached
              </div>
              <div className="flex items-center gap-2">
                <input
                  ref={drawerFileInputRef}
                  type="file"
                  multiple
                  accept="image/*"
                  onChange={handleDrawerMediaUpload}
                  className="hidden"
                />
                <Button
                  type="button"
                  size="sm"
                  isLoading={isUploadingDrawerMedia}
                  disabled={drawerMediaItems.length >= 10}
                  onClick={() => drawerFileInputRef.current?.click()}
                  className="h-8 px-3 bg-emerald-700 hover:bg-emerald-600 text-white text-2xs rounded-none flex items-center gap-1.5"
                >
                  <UploadCloud className="w-3.5 h-3.5" />
                  <span>Upload Images</span>
                </Button>
              </div>
            </div>

            {/* Paste Image URL */}
            <div className="flex items-center gap-2">
              <input
                type="url"
                value={manualMediaUrl}
                onChange={(e) => setManualMediaUrl(e.target.value)}
                placeholder="Or paste external / CDN image URL..."
                className="flex-1 h-8 bg-chrome-950 border border-chrome-800 px-2.5 text-xs text-white placeholder-zinc-500"
              />
              <Button
                type="button"
                variant="terminal"
                size="sm"
                disabled={!manualMediaUrl.trim() || drawerMediaItems.length >= 10}
                onClick={() => {
                  const trimmed = manualMediaUrl.trim()
                  if (!trimmed) return
                  setDrawerMediaItems((prev) => [
                    ...prev,
                    {
                      url: trimmed,
                      alt_text: mediaDrawerProduct.title,
                      is_primary: prev.length === 0,
                    },
                  ])
                  setManualMediaUrl('')
                }}
                className="h-8 px-3 text-2xs rounded-none"
              >
                Add URL
              </Button>
            </div>

            {drawerMediaItems.length === 0 ? (
              <div className="py-12 text-center border border-dashed border-chrome-800 text-xs text-zinc-500">
                No studio images uploaded yet. Upload files above before publishing live to Storefront.
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 max-h-[380px] overflow-y-auto pr-1">
                {drawerMediaItems.map((m, idx) => (
                  <div
                    key={`${m.url}-${idx}`}
                    className={`bg-chrome-950 border p-1.5 space-y-1.5 ${
                      idx === 0 ? 'border-emerald-500' : 'border-chrome-800'
                    }`}
                  >
                    <div className="aspect-[4/5] relative bg-black overflow-hidden">
                      <Image
                        src={m.url}
                        alt={m.alt_text || 'Preview'}
                        fill
                        unoptimized
                        className="object-cover"
                      />
                      {idx === 0 && (
                        <span className="absolute top-1 left-1 px-1.5 py-0.5 text-[9px] bg-emerald-700 text-white font-bold">
                          COVER
                        </span>
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-1">
                      <div className="flex items-center gap-0.5">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() =>
                            setDrawerMediaItems((prev) => {
                              const copy = [...prev]
                              const tmp = copy[idx]!
                              copy[idx] = copy[idx - 1]!
                              copy[idx - 1] = tmp
                              return copy
                            })
                          }
                          className="p-1 text-zinc-400 hover:text-white disabled:opacity-30"
                          title="Move Left / Promote"
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === drawerMediaItems.length - 1}
                          onClick={() =>
                            setDrawerMediaItems((prev) => {
                              const copy = [...prev]
                              const tmp = copy[idx]!
                              copy[idx] = copy[idx + 1]!
                              copy[idx + 1] = tmp
                              return copy
                            })
                          }
                          className="p-1 text-zinc-400 hover:text-white disabled:opacity-30"
                          title="Move Right"
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setDrawerMediaItems((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="p-1 text-zinc-500 hover:text-rose-400"
                        title="Remove image"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="pt-3 border-t border-chrome-800 flex justify-end gap-2">
              <Button
                type="button"
                variant="terminal"
                size="sm"
                onClick={() => setMediaDrawerProduct(null)}
                className="h-8 px-3 text-2xs rounded-none"
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                isLoading={isSavingMerchandising}
                onClick={handleSaveDrawerMedia}
                className="h-8 px-4 bg-emerald-700 hover:bg-emerald-600 text-white text-2xs rounded-none"
              >
                Save Gallery & Sync Storefront
              </Button>
            </div>
          </div>
        )}
      </SlideOverDrawer>

      {/* Inline Retail Pricing, MRP & Publish Control Drawer */}
      <SlideOverDrawer
        isOpen={!!pricingDrawerProduct}
        onClose={() => setPricingDrawerProduct(null)}
        title="Storefront Price, MRP & Publish Control"
        description={pricingDrawerProduct?.title}
        width="md"
      >
        {pricingDrawerProduct && (
          <div className="space-y-4">
            <div className="p-3 bg-chrome-950 border border-chrome-800 flex items-center justify-between text-xs">
              <div>
                <span className="text-zinc-500 block text-3xs uppercase">Vendor Unit Cost (WAC)</span>
                <span className="font-bold text-zinc-100">
                  {formatINR(Number((pricingDrawerProduct as any).cost_price) || 0)}
                </span>
              </div>
              <div className="text-right">
                <span className="text-zinc-500 block text-3xs uppercase">Live Gross Margin</span>
                <span className="font-bold text-emerald-400">
                  {(() => {
                    const m = computeGrossMarginPercent(
                      parseFloat(drawerSellingPrice) || 0,
                      (pricingDrawerProduct as any).cost_price
                    )
                    return m === null ? '—' : `${m}%`
                  })()}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-3xs uppercase text-zinc-400 block mb-1">
                  Selling Price (INR) *
                </label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={drawerSellingPrice}
                  onChange={(e) => setDrawerSellingPrice(e.target.value)}
                  className="w-full h-9 bg-chrome-950 border border-chrome-800 px-3 text-xs text-white"
                />
              </div>
              <div>
                <label className="text-3xs uppercase text-zinc-400 block mb-1">
                  Listing Price / MRP (Optional)
                </label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={drawerCompareAtMrp}
                  onChange={(e) => setDrawerCompareAtMrp(e.target.value)}
                  placeholder="Compare-at MRP"
                  className="w-full h-9 bg-chrome-950 border border-chrome-800 px-3 text-xs text-white"
                />
              </div>
            </div>

            {pricingDrawerProduct.variants.length > 0 && (
              <div className="space-y-1.5">
                <span className="text-3xs uppercase text-zinc-400 block">
                  Per-Size Price Overrides (Leave blank to use base Selling Price)
                </span>
                <div className="max-h-40 overflow-y-auto border border-chrome-800 divide-y divide-chrome-800 bg-chrome-950">
                  {pricingDrawerProduct.variants.map((v) => (
                    <div key={v.id} className="flex items-center justify-between px-3 py-1.5 text-xs">
                      <span className="text-zinc-300">
                        Size <strong>{v.size}</strong> ({v.sku})
                      </span>
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        placeholder={drawerSellingPrice || 'Base'}
                        value={drawerVariantOverrides[v.id] ?? ''}
                        onChange={(e) =>
                          setDrawerVariantOverrides((prev) => ({
                            ...prev,
                            [v.id]: e.target.value,
                          }))
                        }
                        className="w-28 h-7 bg-chrome-900 border border-chrome-800 px-2 text-xs text-right text-white"
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}

            {(() => {
              const drawerBounds = validateStorefrontPricingBounds({
                price: parseFloat(drawerSellingPrice) || 0,
                compareAtPrice: drawerCompareAtMrp.trim() ? parseFloat(drawerCompareAtMrp) : null,
                costPrice: Number((pricingDrawerProduct as any).cost_price) || 0,
                variants: pricingDrawerProduct.variants.map((v) => ({
                  sku: v.sku,
                  size: v.size,
                  cost_price: Number(v.cost_price ?? (pricingDrawerProduct as any).cost_price ?? 0),
                  price_override: drawerVariantOverrides[v.id]?.trim()
                    ? parseFloat(drawerVariantOverrides[v.id]!)
                    : null,
                })),
              })

              return (
                <>
                  {!drawerBounds.validMrp && (
                    <div className="p-2.5 bg-rose-950/30 border border-rose-700 text-[11px] text-rose-300">
                      {drawerBounds.mrpError}
                    </div>
                  )}
                  {drawerBounds.belowCost && (
                    <label className="flex items-start gap-2.5 p-2.5 bg-rose-950/30 border border-rose-700/80 text-xs cursor-pointer">
                      <input
                        type="checkbox"
                        checked={drawerConfirmBelowCost}
                        onChange={(e) => setDrawerConfirmBelowCost(e.target.checked)}
                        className="w-3.5 h-3.5 mt-0.5 accent-rose-600 shrink-0"
                      />
                      <span className="text-[11px] text-rose-300">
                        Below Vendor Cost (WAC) on {drawerBounds.affectedSkus.join(', ')}. Confirm below-cost publish.
                      </span>
                    </label>
                  )}
                </>
              )
            })()}

            <label className="flex items-center justify-between p-3 bg-chrome-950 border border-chrome-800 cursor-pointer">
              <div>
                <div className="text-xs font-semibold text-zinc-100 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Publish Live to Customer Storefront</span>
                </div>
                <div className="text-3xs text-zinc-500 mt-0.5">
                  Requires Category, &ge; 1 studio image, and Selling Price &gt; ₹0.
                </div>
              </div>
              <input
                type="checkbox"
                checked={drawerPublishLive}
                onChange={(e) => setDrawerPublishLive(e.target.checked)}
                className="w-4 h-4 accent-emerald-600"
              />
            </label>

            <div className="pt-3 border-t border-chrome-800 flex justify-end gap-2">
              <Button
                type="button"
                variant="terminal"
                size="sm"
                onClick={() => setPricingDrawerProduct(null)}
                className="h-8 px-3 text-2xs rounded-none"
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                isLoading={isSavingMerchandising}
                onClick={handleSaveDrawerPricing}
                className="h-8 px-4 bg-emerald-700 hover:bg-emerald-600 text-white text-2xs rounded-none"
              >
                Save Price & Sync Storefront
              </Button>
            </div>
          </div>
        )}
      </SlideOverDrawer>
    </div>
  )
}
