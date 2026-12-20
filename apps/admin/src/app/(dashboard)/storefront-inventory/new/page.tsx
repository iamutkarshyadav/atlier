'use client'

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import Image from 'next/image'
import { useRouter, useSearchParams } from 'next/navigation'
import {
  ArrowLeft,
  ArrowUp,
  ArrowDown,
  AlertCircle,
  AlertTriangle,
  Building2,
  CheckCircle2,
  Globe,
  Image as ImageIcon,
  IndianRupee,
  Layers,
  PackageCheck,
  RefreshCw,
  Search,
  Sparkles,
  Tag,
  Trash2,
  UploadCloud,
  Warehouse,
} from 'lucide-react'
import { Button } from '@repo/ui'
import {
  computeGrossMarginPercent,
  formatINR,
  normalizeProductSlug,
  partitionCategoryTree,
  validateStorefrontPricingBounds,
  validateStorefrontPublishReadiness,
  type Category,
  type CompleteInventoryProduct,
  type Supplier,
} from '@repo/supabase/utils'
import { CategorySubcategorySelector } from '@/components/CategorySubcategorySelector'
import { triggerStorefrontRevalidation } from '@/lib/revalidate'

interface EnrichedInboundProduct extends CompleteInventoryProduct {
  supplier?: Supplier | null
  slug?: string | null
  latest_inbound?: {
    inboundNumber: string
    receivedAt: string
    supplierInvoiceNo: string | null
    shelfCoordinates: string[]
  } | null
}

function ListInboundToStorefrontContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const preselectedProductId = searchParams?.get('productId') || ''

  const [candidates, setCandidates] = useState<EnrichedInboundProduct[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [isLoading, setIsLoading] = useState(true)

  // Selector Filters
  const [queueFilter, setQueueFilter] = useState<'unlisted' | 'all'>('unlisted')
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedId, setSelectedId] = useState<string>(preselectedProductId)

  // Merchandising & Website Pricing State
  const [title, setTitle] = useState('')
  const [slug, setSlug] = useState('')
  const [slugManuallyEdited, setSlugManuallyEdited] = useState(false)
  const [categoryId, setCategoryId] = useState('')
  const [sellingPrice, setSellingPrice] = useState('')
  const [compareAtMrp, setCompareAtMrp] = useState('')
  const [variantOverrides, setVariantOverrides] = useState<Record<string, string>>({})
  const [confirmBelowCost, setConfirmBelowCost] = useState(false)
  const [material, setMaterial] = useState('')
  const [edition, setEdition] = useState('')
  const [hsnCode, setHsnCode] = useState('')
  const [hsnSearchResults, setHsnSearchResults] = useState<Array<{ code: string; description: string }>>([])
  const [isSearchingHsn, setIsSearchingHsn] = useState(false)
  const [description, setDescription] = useState('')
  const [isTryOnEligible, setIsTryOnEligible] = useState(true)

  useEffect(() => {
    const q = hsnCode.trim()
    if (q.length < 2) {
      setHsnSearchResults([])
      return
    }
    const timer = setTimeout(async () => {
      setIsSearchingHsn(true)
      try {
        const res = await fetch(`/api/admin/gst/lookup?hsn=${encodeURIComponent(q)}`)
        const json = await res.json().catch(() => ({}))
        if (res.ok && json.success) {
          if (json.mode === 'hsn_code' && json.result?.code) {
            setHsnSearchResults([{ code: json.result.code, description: json.result.description || '' }])
          } else if (Array.isArray(json.result?.results)) {
            setHsnSearchResults(json.result.results.slice(0, 8))
          }
        }
      } finally {
        setIsSearchingHsn(false)
      }
    }, 400)
    return () => clearTimeout(timer)
  }, [hsnCode])

  // Gallery (0..10 real photos)
  const [mediaGallery, setMediaGallery] = useState<
    Array<{ url: string; alt_text?: string; is_primary?: boolean }>
  >([])
  const [manualImageUrl, setManualImageUrl] = useState('')
  const [isUploadingMedia, setIsUploadingMedia] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const [isSubmitting, setIsSubmitting] = useState(false)
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null
  )

  const loadWorkspace = useCallback(async () => {
    setIsLoading(true)
    try {
      const [invRes, catRes] = await Promise.all([
        fetch('/api/admin/storefront-inventory?includeInbound=true', { cache: 'no-store' }).then(
          (r) => r.json()
        ),
        fetch('/api/admin/categories', { cache: 'no-store' }).then((r) => r.json()),
      ])

      const allProds: EnrichedInboundProduct[] = Array.isArray(invRes?.products)
        ? invRes.products.filter((p: EnrichedInboundProduct) => !p.is_archived)
        : []
      const cats: Category[] = Array.isArray(catRes?.categories) ? catRes.categories : []

      setCandidates(allProds)
      setCategories(cats)

      // Auto-select preselected ?productId=... or first unpublished inbound item
      const target =
        (preselectedProductId && allProds.find((p) => p.id === preselectedProductId)) ||
        allProds.find((p) => (p as any).is_published === false) ||
        null

      if (target) {
        if ((target as any).is_published !== false) {
          setQueueFilter('all')
        }
        setSelectedId((prev) => prev || target.id)
      }
    } catch {
      setFeedback({ type: 'error', message: 'Failed to load Inbound Desk candidates.' })
    } finally {
      setIsLoading(false)
    }
  }, [preselectedProductId])

  useEffect(() => {
    loadWorkspace()
  }, [loadWorkspace])

  const selectedProduct = useMemo(
    () => candidates.find((p) => p.id === selectedId) || null,
    [candidates, selectedId]
  )

  // Hydrate merchandising fields whenever admin selects an Inbound Desk item
  useEffect(() => {
    if (!selectedProduct) return
    const isUnpublished = (selectedProduct as any).is_published === false
    const { parents } = partitionCategoryTree(categories)

    setTitle(selectedProduct.title || '')
    setSlug(
      selectedProduct.slug || normalizeProductSlug(selectedProduct.title || selectedProduct.id)
    )
    setSlugManuallyEdited(!isUnpublished && Boolean(selectedProduct.slug))
    setCategoryId(selectedProduct.category_id || parents[0]?.id || '')
    setSellingPrice(
      Number(selectedProduct.price) > 0 ? String(Number(selectedProduct.price)) : ''
    )
    setCompareAtMrp(
      selectedProduct.compare_at_price ? String(Number(selectedProduct.compare_at_price)) : ''
    )
    const overrides: Record<string, string> = {}
    for (const v of selectedProduct.variants) {
      overrides[v.id] =
        v.price_override !== null && v.price_override !== undefined
          ? String(v.price_override)
          : ''
    }
    setVariantOverrides(overrides)
    setConfirmBelowCost(false)
    setMaterial(selectedProduct.material || '')
    setEdition(selectedProduct.edition || '')
    const existingHsn =
      (selectedProduct.variants.find((v: any) => v.hsn_code) as any)?.hsn_code || ''
    setHsnCode(String(existingHsn))
    setDescription(selectedProduct.description || '')
    setIsTryOnEligible((selectedProduct as any).is_try_on_eligible !== false)

    const existingMedia =
      selectedProduct.media && selectedProduct.media.length > 0
        ? selectedProduct.media.map((m) => ({
            url: m.url,
            alt_text: m.alt_text || selectedProduct.title,
            is_primary: m.is_primary,
          }))
        : selectedProduct.image_url
          ? [{ url: selectedProduct.image_url, alt_text: selectedProduct.title, is_primary: true }]
          : []
    setMediaGallery(existingMedia)
    setFeedback(null)
  }, [selectedProduct, categories])

  // Auto-sync slug while product has never been published and slug was not manually overridden
  const handleTitleChange = (nextTitle: string) => {
    setTitle(nextTitle)
    const isNeverPublished = !selectedProduct || (selectedProduct as any).is_published === false
    if (isNeverPublished && !slugManuallyEdited) {
      setSlug(normalizeProductSlug(nextTitle))
    }
  }

  const filteredCandidates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return candidates.filter((p) => {
      const isPublished = (p as any).is_published !== false
      if (queueFilter === 'unlisted' && isPublished) return false
      if (!q) return true
      return (
        p.title.toLowerCase().includes(q) ||
        (p.supplier?.name && p.supplier.name.toLowerCase().includes(q)) ||
        (p.supplier?.vendor_code && p.supplier.vendor_code.toLowerCase().includes(q)) ||
        (p.latest_inbound?.inboundNumber &&
          p.latest_inbound.inboundNumber.toLowerCase().includes(q)) ||
        p.variants.some(
          (v) =>
            v.sku.toLowerCase().includes(q) ||
            (v.vendor_sku && v.vendor_sku.toLowerCase().includes(q))
        )
      )
    })
  }, [candidates, queueFilter, searchQuery])

  const unlistedCount = useMemo(
    () => candidates.filter((p) => (p as any).is_published === false).length,
    [candidates]
  )

  // Live Pricing, MRP & Below-Cost WAC Guardrails
  const numericSellingPrice = parseFloat(sellingPrice) || 0
  const numericCompareAtMrp = compareAtMrp.trim() ? parseFloat(compareAtMrp) : null
  const vendorWac = Number((selectedProduct as any)?.cost_price) || 0

  const pricingValidation = useMemo(() => {
    if (!selectedProduct) {
      return {
        validMrp: true,
        mrpError: null,
        belowCost: false,
        affectedSkus: [] as string[],
        lowestMarginPercent: null as number | null,
      }
    }
    return validateStorefrontPricingBounds({
      price: numericSellingPrice,
      compareAtPrice: numericCompareAtMrp,
      costPrice: vendorWac,
      variants: selectedProduct.variants.map((v) => ({
        sku: v.sku,
        size: v.size,
        cost_price: Number(v.cost_price ?? vendorWac),
        price_override: variantOverrides[v.id]?.trim()
          ? parseFloat(variantOverrides[v.id]!)
          : null,
      })),
    })
  }, [selectedProduct, numericSellingPrice, numericCompareAtMrp, vendorWac, variantOverrides])

  const baseMarginPercent = computeGrossMarginPercent(numericSellingPrice, vendorWac)

  const publishReadiness = useMemo(
    () =>
      validateStorefrontPublishReadiness({
        price: numericSellingPrice,
        category_id: categoryId,
        image_url: mediaGallery[0]?.url || null,
        media: mediaGallery,
        is_archived: false,
      }),
    [numericSellingPrice, categoryId, mediaGallery]
  )

  // Upload up to 10 studio photos
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = Array.from(e.target.files || [])
    e.target.value = ''
    if (selectedFiles.length === 0) return

    const remaining = 10 - mediaGallery.length
    if (remaining <= 0) {
      setFeedback({ type: 'error', message: 'Maximum 10 studio photos allowed per listing.' })
      return
    }

    setIsUploadingMedia(true)
    setFeedback(null)
    try {
      const batch = selectedFiles.slice(0, remaining)
      const urls: string[] = []
      for (const file of batch) {
        const fd = new FormData()
        fd.append('file', file)
        fd.append('folder', 'products')
        const res = await fetch('/api/admin/upload', { method: 'POST', body: fd })
        const json = await res.json()
        if (!res.ok || !json.success || !json.publicUrl) {
          throw new Error(json.error || `Failed to upload ${file.name}`)
        }
        urls.push(json.publicUrl)
      }
      setMediaGallery((prev) => [
        ...prev,
        ...urls.map((url, idx) => ({
          url,
          alt_text: title || 'Storefront Garment',
          is_primary: prev.length === 0 && idx === 0,
        })),
      ])
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Image upload failed.' })
    } finally {
      setIsUploadingMedia(false)
    }
  }

  const handleSubmitListing = async (publishLive: boolean) => {
    if (!selectedProduct) {
      setFeedback({ type: 'error', message: 'Select an Inbound Desk item first.' })
      return
    }

    if (!pricingValidation.validMrp) {
      setFeedback({
        type: 'error',
        message: pricingValidation.mrpError || 'Listing Price / MRP must be >= Selling Price.',
      })
      return
    }

    if (publishLive) {
      if (!publishReadiness.ready) {
        setFeedback({
          type: 'error',
          message: `Cannot publish live: ${publishReadiness.reasons.join(' ')}`,
        })
        return
      }
      if (pricingValidation.belowCost && !confirmBelowCost) {
        setFeedback({
          type: 'error',
          message: `Selling below Vendor Cost (WAC) on ${pricingValidation.affectedSkus.join(', ')}. Check the confirmation box before publishing.`,
        })
        return
      }
    }

    setIsSubmitting(true)
    setFeedback(null)

    try {
      const normalizedMedia = mediaGallery.map((m, idx) => ({
        url: m.url,
        alt_text: m.alt_text || title,
        is_primary: idx === 0,
        display_order: idx,
      }))

      const variantsPayload = selectedProduct.variants.map((v) => ({
        id: v.id,
        price_override: variantOverrides[v.id]?.trim()
          ? parseFloat(variantOverrides[v.id]!)
          : null,
      }))

      const res = await fetch(
        `/api/admin/storefront-inventory/${selectedProduct.id}/merchandise`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: title.trim() || selectedProduct.title,
            slug: normalizeProductSlug(slug || title || selectedProduct.title),
            category_id: categoryId || null,
            price: Math.max(0, numericSellingPrice),
            compare_at_price: numericCompareAtMrp,
            confirmBelowCost,
            is_published: publishLive,
            is_try_on_eligible: isTryOnEligible,
            material: material.trim(),
            edition: edition.trim(),
            hsn_code: hsnCode.trim() || null,
            description: description.trim(),
            image_url: normalizedMedia[0]?.url || null,
            media: normalizedMedia,
            variants: variantsPayload,
          }),
        }
      )
      const json = await res.json()
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to save Storefront listing')
      }

      await triggerStorefrontRevalidation({ tag: 'products', path: '/shop' })

      setFeedback({
        type: 'success',
        message: publishLive
          ? `"${title || selectedProduct.title}" is now LIVE on Storefront at ${formatINR(numericSellingPrice)}!`
          : `Saved draft pricing & media for "${title || selectedProduct.title}".`,
      })

      setTimeout(() => {
        router.push('/storefront-inventory')
      }, 1200)
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Submission failed.' })
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-20 font-mono">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-chrome-800 pb-4">
        <div>
          <Link
            href="/storefront-inventory"
            className="inline-flex items-center gap-1.5 text-2xs text-zinc-400 hover:text-white mb-2"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Storefront Inventory
          </Link>
          <h1 className="text-xl sm:text-2xl font-semibold text-white tracking-tight uppercase">
            List Inbound Item to Storefront
          </h1>
          <p className="text-2xs text-zinc-400 font-sans mt-0.5">
            Select an existing garment batch received on the Inbound Desk, set the website price & MRP, attach photography, and publish live.
          </p>
        </div>

        <Link href="/inbound">
          <Button
            type="button"
            variant="terminal"
            size="sm"
            className="h-8 px-3 text-2xs bg-chrome-900 border-chrome-800 text-zinc-300 hover:text-white rounded-none flex items-center gap-1.5"
          >
            <PackageCheck className="w-3.5 h-3.5 text-emerald-400" />
            <span>Need to log new vendor stock? Open Inbound Desk</span>
          </Button>
        </Link>
      </div>

      {feedback && (
        <div
          className={`p-3.5 border text-xs flex items-center gap-2.5 ${
            feedback.type === 'success'
              ? 'bg-emerald-950/40 border-emerald-700 text-emerald-300'
              : 'bg-rose-950/40 border-rose-700 text-rose-300'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{feedback.message}</span>
        </div>
      )}

      {/* SECTION 1: SELECT EXISTING ITEM FROM INBOUND DESK */}
      <section className="bg-chrome-900 border border-chrome-800 p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-chrome-800 pb-3">
          <div>
            <h2 className="text-xs uppercase tracking-wider font-semibold text-white flex items-center gap-2">
              <PackageCheck className="w-4 h-4 text-emerald-400" />
              <span>1. Select Item from Inbound Desk</span>
            </h2>
            <p className="text-[11px] font-sans text-zinc-400 mt-0.5">
              Warehouse stock, SKUs, supplier provenance, and cost basis come directly from Inbound Putaway.
            </p>
          </div>

          <div className="flex items-center gap-1 bg-chrome-950 p-1 border border-chrome-800">
            <button
              type="button"
              onClick={() => setQueueFilter('unlisted')}
              className={`px-2.5 py-1 text-2xs transition-colors ${
                queueFilter === 'unlisted'
                  ? 'bg-emerald-800 text-white font-semibold'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Awaiting Listing ({unlistedCount})
            </button>
            <button
              type="button"
              onClick={() => setQueueFilter('all')}
              className={`px-2.5 py-1 text-2xs transition-colors ${
                queueFilter === 'all'
                  ? 'bg-chrome-800 text-white font-semibold'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              All Inbound Items ({candidates.length})
            </button>
          </div>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-2.5" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by Garment Style, SKU, Vendor SKU, Supplier Name/Code, or INB- Batch #..."
            className="w-full h-9 bg-chrome-950 border border-chrome-800 pl-9 pr-3 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-emerald-500"
          />
        </div>

        {isLoading ? (
          <div className="py-10 text-center text-xs text-zinc-400 flex items-center justify-center gap-2">
            <RefreshCw className="w-4 h-4 animate-spin text-emerald-400" />
            <span>Loading Inbound Desk items...</span>
          </div>
        ) : filteredCandidates.length === 0 ? (
          <div className="py-10 px-4 text-center border border-dashed border-chrome-800 bg-chrome-950 space-y-3">
            <p className="text-xs text-zinc-300">
              {queueFilter === 'unlisted'
                ? 'All received vendor items are already published — or no new vendor deliveries have been recorded yet.'
                : 'No matching Inbound Desk items found.'}
            </p>
            <div className="flex items-center justify-center gap-2">
              <Link href="/inbound">
                <Button
                  type="button"
                  size="sm"
                  className="h-8 px-3 bg-emerald-700 hover:bg-emerald-600 text-white text-2xs rounded-none"
                >
                  Record Stock in Inbound Desk &rarr;
                </Button>
              </Link>
              {queueFilter === 'unlisted' && candidates.length > 0 && (
                <Button
                  type="button"
                  variant="terminal"
                  size="sm"
                  onClick={() => setQueueFilter('all')}
                  className="h-8 px-3 text-2xs rounded-none"
                >
                  View Already Live Items
                </Button>
              )}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-64 overflow-y-auto pr-1">
            {filteredCandidates.map((item) => {
              const isSelected = item.id === selectedId
              const isPublished = (item as any).is_published !== false
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSelectedId(item.id)}
                  className={`text-left p-3 border transition-colors space-y-1.5 ${
                    isSelected
                      ? 'bg-emerald-950/35 border-emerald-500'
                      : 'bg-chrome-950 border-chrome-800 hover:border-chrome-700'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-semibold text-xs text-zinc-100 line-clamp-1">
                      {item.title}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 text-[9px] uppercase border shrink-0 ${
                        isPublished
                          ? 'bg-emerald-950/60 text-emerald-300 border-emerald-800'
                          : 'bg-amber-950/60 text-amber-300 border-amber-700'
                      }`}
                    >
                      {isPublished ? 'Live' : 'Awaiting Listing'}
                    </span>
                  </div>

                  <div className="text-[11px] text-zinc-400 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    {item.supplier && (
                      <span className="text-zinc-300">
                        {item.supplier.name} [{item.supplier.vendor_code}]
                      </span>
                    )}
                    {item.latest_inbound && (
                      <span className="text-emerald-400">{item.latest_inbound.inboundNumber}</span>
                    )}
                  </div>

                  <div className="flex items-center justify-between text-[11px] pt-1 border-t border-chrome-850">
                    <span className="text-zinc-400">
                      {item.variants.length} SKUs &bull;{' '}
                      <strong className="text-zinc-200">{item.stock} units</strong>
                    </span>
                    <span className="text-zinc-300">
                      WAC: {formatINR(Number((item as any).cost_price) || 0)}
                    </span>
                  </div>
                </button>
              )
            })}
          </div>
        )}

        {/* Selected Inbound Item Read-Only Provenance Summary */}
        {selectedProduct && (
          <div className="p-3.5 bg-chrome-950 border border-emerald-800/60 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                <span className="px-2 py-0.5 bg-emerald-950 border border-emerald-700 text-emerald-300 text-2xs font-bold">
                  SELECTED INBOUND ITEM
                </span>
                {selectedProduct.supplier && (
                  <span className="text-zinc-300 flex items-center gap-1 text-2xs">
                    <Building2 className="w-3 h-3 text-zinc-400" />
                    {selectedProduct.supplier.name} [{selectedProduct.supplier.vendor_code}]
                  </span>
                )}
                {selectedProduct.latest_inbound && (
                  <span className="text-zinc-400 text-2xs flex items-center gap-1">
                    <Warehouse className="w-3 h-3 text-cyan-400" />
                    {selectedProduct.latest_inbound.inboundNumber}
                    {selectedProduct.latest_inbound.shelfCoordinates.length > 0 &&
                      ` -> Bins: ${selectedProduct.latest_inbound.shelfCoordinates.join(', ')}`}
                  </span>
                )}
              </div>
              <span className="text-2xs text-zinc-400">
                Warehouse Stock Locked:{' '}
                <strong className="text-zinc-100">{selectedProduct.stock} units</strong>
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {selectedProduct.variants.map((v) => (
                <span
                  key={v.id}
                  className="px-2 py-1 bg-chrome-900 border border-chrome-800 text-2xs text-zinc-300"
                >
                  <strong>{v.size}</strong> &middot; {v.sku} &middot;{' '}
                  <span className="text-emerald-400">{v.stock} in bin</span> &middot; WAC{' '}
                  {formatINR(Number(v.cost_price ?? vendorWac))}
                </span>
              ))}
            </div>
          </div>
        )}
      </section>

      {selectedProduct && (
        <>
          {/* SECTION 2: WEBSITE PRICING, MRP & MARGIN GUARDRAILS */}
          <section className="bg-chrome-900 border border-chrome-800 p-5 space-y-5">
            <div className="flex items-center justify-between border-b border-chrome-800 pb-3">
              <h2 className="text-xs uppercase tracking-wider font-semibold text-white flex items-center gap-2">
                <IndianRupee className="w-4 h-4 text-emerald-400" />
                <span>2. Website Pricing, Compare-At MRP & Margin Floor</span>
              </h2>
              <div className="text-2xs text-zinc-400">
                Vendor Unit Cost (WAC):{' '}
                <strong className="text-zinc-100">{formatINR(vendorWac)}</strong>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="space-y-1.5">
                <label className="text-2xs uppercase text-zinc-300 font-medium block">
                  Website Selling Price (INR) <span className="text-emerald-400">*</span>
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-2.5 text-xs text-zinc-500">₹</span>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={sellingPrice}
                    onChange={(e) => setSellingPrice(e.target.value)}
                    placeholder="e.g. 4999"
                    className="w-full h-10 bg-chrome-950 border border-chrome-750 pl-7 pr-3 text-xs text-white focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <span className="text-[11px] font-sans text-zinc-500 block">
                  Exact live checkout price shown on customer Storefront.
                </span>
              </div>

              <div className="space-y-1.5">
                <label className="text-2xs uppercase text-zinc-300 font-medium block">
                  Listing Price / MRP (Optional)
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-2.5 text-xs text-zinc-500">₹</span>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={compareAtMrp}
                    onChange={(e) => setCompareAtMrp(e.target.value)}
                    placeholder="Must be >= Selling Price"
                    className={`w-full h-10 bg-chrome-950 border pl-7 pr-3 text-xs text-white focus:outline-none ${
                      !pricingValidation.validMrp
                        ? 'border-rose-500'
                        : 'border-chrome-750 focus:border-emerald-500'
                    }`}
                  />
                </div>
                {!pricingValidation.validMrp ? (
                  <span className="text-[11px] text-rose-400 block">
                    {pricingValidation.mrpError}
                  </span>
                ) : (
                  <span className="text-[11px] font-sans text-zinc-500 block">
                    {numericCompareAtMrp && numericCompareAtMrp > numericSellingPrice && numericSellingPrice > 0
                      ? `Struck through live (Save ${Math.round(
                          ((numericCompareAtMrp - numericSellingPrice) / numericCompareAtMrp) * 100
                        )}% OFF)`
                      : 'Optional crossed-out MRP (>= Selling Price).'}
                  </span>
                )}
              </div>

              <div className="p-3 bg-chrome-950 border border-chrome-800 flex flex-col justify-center space-y-1">
                <span className="text-3xs uppercase text-zinc-500">Live Unit Margin Preview</span>
                <div className="flex items-baseline justify-between">
                  <span
                    className={`text-sm font-bold ${
                      pricingValidation.belowCost
                        ? 'text-rose-400'
                        : baseMarginPercent !== null && baseMarginPercent >= 35
                          ? 'text-emerald-400'
                          : 'text-amber-300'
                    }`}
                  >
                    {numericSellingPrice > 0
                      ? `${formatINR(numericSellingPrice - vendorWac)} / unit`
                      : 'Enter Selling Price'}
                  </span>
                  <span className="text-xs font-semibold text-zinc-300">
                    {baseMarginPercent !== null ? `${baseMarginPercent}%` : '—'}
                  </span>
                </div>
              </div>
            </div>

            {/* Per-Size Website Price Overrides */}
            {selectedProduct.variants.length > 0 && (
              <div className="space-y-2">
                <span className="text-3xs uppercase text-zinc-400 block">
                  Optional Per-Size Website Price Overrides (Leave blank to inherit {formatINR(numericSellingPrice)})
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {selectedProduct.variants.map((v) => {
                    const vCost = Number(v.cost_price ?? vendorWac)
                    const effPrice = variantOverrides[v.id]?.trim()
                      ? parseFloat(variantOverrides[v.id]!)
                      : numericSellingPrice
                    const isVariantBelowCost = vCost > 0 && effPrice > 0 && effPrice < vCost

                    return (
                      <div
                        key={v.id}
                        className={`p-2 bg-chrome-950 border flex items-center justify-between gap-2 ${
                          isVariantBelowCost ? 'border-rose-600/80' : 'border-chrome-800'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-xs text-zinc-100 font-semibold">
                            Size {v.size}{' '}
                            <span className="text-3xs text-zinc-500 font-normal">({v.sku})</span>
                          </div>
                          <div className="text-[10px] text-zinc-500">
                            WAC: {formatINR(vCost)} &bull; Stock: {v.stock}
                          </div>
                        </div>
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          placeholder={sellingPrice || 'Base'}
                          value={variantOverrides[v.id] ?? ''}
                          onChange={(e) =>
                            setVariantOverrides((prev) => ({
                              ...prev,
                              [v.id]: e.target.value,
                            }))
                          }
                          className="w-24 h-8 bg-chrome-900 border border-chrome-800 px-2 text-xs text-right text-white"
                        />
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            {/* Explicit Below-Cost Confirmation Checkbox */}
            {pricingValidation.belowCost && (
              <label className="flex items-start gap-3 p-3.5 bg-rose-950/30 border border-rose-700/80 cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmBelowCost}
                  onChange={(e) => setConfirmBelowCost(e.target.checked)}
                  className="w-4 h-4 mt-0.5 accent-rose-600 shrink-0"
                />
                <div className="space-y-1 text-xs">
                  <div className="font-semibold text-rose-300 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    <span>
                      Pricing Below Vendor Cost (WAC) on: {pricingValidation.affectedSkus.join(', ')}
                    </span>
                  </div>
                  <p className="text-[11px] font-sans text-rose-200/80">
                    Lowest gross margin is {pricingValidation.lowestMarginPercent ?? 0}%. Check this box to explicitly confirm selling below cost before publishing live.
                  </p>
                </div>
              </label>
            )}
          </section>

          {/* SECTION 3: STOREFRONT TAXONOMY, SLUG, EDITORIAL COPY & STUDIO PHOTOGRAPHY */}
          <section className="bg-chrome-900 border border-chrome-800 p-5 space-y-5">
            <div className="flex items-center justify-between border-b border-chrome-800 pb-3">
              <h2 className="text-xs uppercase tracking-wider font-semibold text-white flex items-center gap-2">
                <Tag className="w-4 h-4 text-emerald-400" />
                <span>3. Category, Clean PDP Slug, Editorial Copy & Studio Photos</span>
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="text-2xs uppercase text-zinc-300 font-medium block">
                  Website Display Title <span className="text-emerald-400">*</span>
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => handleTitleChange(e.target.value)}
                  className="w-full h-10 bg-chrome-950 border border-chrome-750 px-3 text-xs text-white focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-2xs uppercase text-zinc-300 font-medium flex items-center gap-1.5">
                  <Globe className="w-3 h-3 text-emerald-400" />
                  <span>Clean PDP URL Slug</span>
                </label>
                <div className="flex items-center bg-chrome-950 border border-chrome-750 h-10 px-3">
                  <span className="text-2xs text-zinc-500 shrink-0 mr-1">/product/</span>
                  <input
                    type="text"
                    value={slug}
                    onChange={(e) => {
                      setSlugManuallyEdited(true)
                      setSlug(normalizeProductSlug(e.target.value))
                    }}
                    placeholder="ivory-silk-structured-kurta"
                    className="w-full bg-transparent text-xs text-emerald-300 focus:outline-none"
                  />
                </div>
              </div>
            </div>

            <div>
              <CategorySubcategorySelector
                categories={categories}
                value={categoryId}
                onChange={(effectiveId) => setCategoryId(effectiveId)}
                onCategoryCreated={(created) =>
                  setCategories((prev) =>
                    prev.some((c) => c.id === created.id) ? prev : [...prev, created]
                  )
                }
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="text-2xs uppercase text-zinc-300 font-medium block">
                  Fabric & Material Specification
                </label>
                <input
                  type="text"
                  value={material}
                  onChange={(e) => setMaterial(e.target.value)}
                  placeholder="e.g. 100% Mulberry Silk / 480 GSM Terry"
                  className="w-full h-10 bg-chrome-950 border border-chrome-750 px-3 text-xs text-white focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-2xs uppercase text-zinc-300 font-medium block">
                  Drop / Edition Tag
                </label>
                <input
                  type="text"
                  value={edition}
                  onChange={(e) => setEdition(e.target.value)}
                  placeholder="e.g. ARCHIVE-2026"
                  className="w-full h-10 bg-chrome-950 border border-chrome-750 px-3 text-xs text-white focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            {/* HSN/SAC Search Autocomplete */}
            <div className="space-y-1.5 relative">
              <label className="text-2xs uppercase text-zinc-300 font-medium flex items-center justify-between">
                <span>HSN / SAC Code (GST Classification)</span>
                {isSearchingHsn && <span className="text-3xs text-cyan-400">Searching HSN master...</span>}
              </label>
              <input
                type="text"
                value={hsnCode}
                onChange={(e) => setHsnCode(e.target.value)}
                placeholder="Type 2+ chars (e.g. 6201 or cotton)..."
                className="w-full h-10 bg-chrome-950 border border-chrome-750 px-3 text-xs text-white focus:outline-none focus:border-emerald-500"
              />
              {hsnSearchResults.length > 0 && (
                <div className="border border-chrome-750 bg-chrome-950 max-h-40 overflow-y-auto divide-y divide-chrome-800">
                  {hsnSearchResults.map((item) => (
                    <button
                      key={item.code}
                      type="button"
                      onClick={() => {
                        setHsnCode(item.code)
                        setHsnSearchResults([])
                      }}
                      className="w-full text-left px-3 py-1.5 text-2xs hover:bg-chrome-850 flex justify-between gap-3"
                    >
                      <span className="font-bold text-emerald-400 shrink-0">{item.code}</span>
                      <span className="text-zinc-300 truncate">{item.description}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="text-2xs uppercase text-zinc-300 font-medium block">
                Customer-Facing Description
              </label>
              <textarea
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Describe cut, drape, artisan craft, and care instructions for customers..."
                className="w-full bg-chrome-950 border border-chrome-750 p-3 text-xs text-white focus:outline-none focus:border-emerald-500"
              />
            </div>

            <label className="flex items-center justify-between p-3 bg-chrome-950 border border-chrome-800 cursor-pointer">
              <div>
                <div className="text-xs font-semibold text-zinc-100">
                  Enable Bolt 45-Min Doorstep Try-On Eligibility
                </div>
                <div className="text-[11px] font-sans text-zinc-400">
                  Allow customers in serviceable Bolt zones to try before buying.
                </div>
              </div>
              <input
                type="checkbox"
                checked={isTryOnEligible}
                onChange={(e) => setIsTryOnEligible(e.target.checked)}
                className="w-4 h-4 accent-emerald-600"
              />
            </label>

            {/* Multi-Image Studio Uploader */}
            <div className="space-y-3 pt-2 border-t border-chrome-800">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-2xs uppercase text-zinc-200 font-semibold flex items-center gap-1.5">
                    <ImageIcon className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Studio Image Gallery ({mediaGallery.length}/10) *</span>
                  </span>
                  <span className="text-[11px] font-sans text-zinc-500">
                    Image #1 is used as the primary Storefront catalog cover.
                  </span>
                </div>

                <div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept="image/*"
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                  <Button
                    type="button"
                    size="sm"
                    isLoading={isUploadingMedia}
                    disabled={mediaGallery.length >= 10}
                    onClick={() => fileInputRef.current?.click()}
                    className="h-8 px-3 bg-emerald-700 hover:bg-emerald-600 text-white text-2xs rounded-none flex items-center gap-1.5"
                  >
                    <UploadCloud className="w-3.5 h-3.5" />
                    <span>Upload Photos (Up to 10)</span>
                  </Button>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="url"
                  value={manualImageUrl}
                  onChange={(e) => setManualImageUrl(e.target.value)}
                  placeholder="Or paste CDN / image URL..."
                  className="flex-1 h-9 bg-chrome-950 border border-chrome-800 px-3 text-xs text-white placeholder-zinc-500"
                />
                <Button
                  type="button"
                  variant="terminal"
                  size="sm"
                  disabled={!manualImageUrl.trim() || mediaGallery.length >= 10}
                  onClick={() => {
                    const url = manualImageUrl.trim()
                    if (!url) return
                    setMediaGallery((prev) => [
                      ...prev,
                      { url, alt_text: title, is_primary: prev.length === 0 },
                    ])
                    setManualImageUrl('')
                  }}
                  className="h-9 px-3 text-2xs rounded-none"
                >
                  Add Image URL
                </Button>
              </div>

              {mediaGallery.length === 0 ? (
                <div className="py-8 text-center border border-dashed border-chrome-800 text-xs text-zinc-500">
                  No studio images attached yet. Upload at least 1 photo to enable Storefront publishing.
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 gap-3">
                  {mediaGallery.map((m, idx) => (
                    <div
                      key={`${m.url}-${idx}`}
                      className={`bg-chrome-950 border p-1.5 space-y-1.5 ${
                        idx === 0 ? 'border-emerald-500' : 'border-chrome-800'
                      }`}
                    >
                      <div className="aspect-[4/5] relative bg-black overflow-hidden">
                        <Image
                          src={m.url}
                          alt={m.alt_text || 'Studio asset'}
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
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() =>
                              setMediaGallery((prev) => {
                                const copy = [...prev]
                                const tmp = copy[idx]!
                                copy[idx] = copy[idx - 1]!
                                copy[idx - 1] = tmp
                                return copy
                              })
                            }
                            className="p-1 text-zinc-400 hover:text-white disabled:opacity-30"
                          >
                            <ArrowUp className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === mediaGallery.length - 1}
                            onClick={() =>
                              setMediaGallery((prev) => {
                                const copy = [...prev]
                                const tmp = copy[idx]!
                                copy[idx] = copy[idx + 1]!
                                copy[idx + 1] = tmp
                                return copy
                              })
                            }
                            className="p-1 text-zinc-400 hover:text-white disabled:opacity-30"
                          >
                            <ArrowDown className="w-3 h-3" />
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setMediaGallery((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="p-1 text-zinc-500 hover:text-rose-400"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* BOTTOM ACTION STRIP */}
          <div className="bg-chrome-900 border border-chrome-800 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="text-xs text-zinc-400">
              {publishReadiness.ready ? (
                <span className="text-emerald-400 flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4" />
                  Ready to publish live to Storefront ({formatINR(numericSellingPrice)})
                </span>
              ) : (
                <span className="text-amber-300 flex items-center gap-1.5">
                  <Layers className="w-4 h-4" />
                  Checklist before publish: {publishReadiness.reasons.join(' ')}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <Button
                type="button"
                variant="terminal"
                size="sm"
                isLoading={isSubmitting}
                disabled={!pricingValidation.validMrp}
                onClick={() => handleSubmitListing(false)}
                className="h-9 px-4 text-2xs rounded-none"
              >
                Save Draft Price & Media
              </Button>
              <Button
                type="button"
                size="sm"
                isLoading={isSubmitting}
                disabled={
                  !publishReadiness.ready ||
                  !pricingValidation.validMrp ||
                  (pricingValidation.belowCost && !confirmBelowCost)
                }
                onClick={() => handleSubmitListing(true)}
                className="h-9 px-5 bg-emerald-700 hover:bg-emerald-600 text-white font-semibold text-2xs uppercase tracking-wider rounded-none flex items-center gap-1.5 disabled:opacity-40"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Publish Live to Storefront</span>
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
  )
}

export default function ListInboundToStorefrontPage() {
  return (
    <Suspense
      fallback={
        <div className="py-16 text-center text-xs font-mono text-zinc-400">
          Loading Inbound Storefront Listing Builder...
        </div>
      }
    >
      <ListInboundToStorefrontContent />
    </Suspense>
  )
}
