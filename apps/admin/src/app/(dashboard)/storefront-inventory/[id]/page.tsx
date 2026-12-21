'use client'

import React, { useState, useEffect } from 'react'
import { useParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import Image from 'next/image'
import {
  ArrowLeft,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Plus,
  Trash2,
  UploadCloud,
  Printer,
  Barcode as BarcodeIcon,
  Tag,
  Scissors,
  Layers,
  Save,
  Check,
} from 'lucide-react'
import { Button, Input, Badge, Barcode } from '@repo/ui'
import { createBrowserClient } from '@repo/supabase/browser'
import {
  getCategories,
  partitionCategoryTree,
  generateStandardBarcode,
  generateBarcodeDataUrl,
  computeGrossMarginPercent,
  normalizeProductSlug,
  validateStorefrontPricingBounds,
  validateStorefrontPublishReadiness,
  formatINR,
  type Product,
  type Category,
  type ProductVariant,
  type ProductMedia,
  type Supplier,
} from '@repo/supabase/utils'
import { CategorySubcategorySelector } from '@/components/CategorySubcategorySelector'
import { triggerStorefrontRevalidation } from '@/lib/revalidate'

export default function GarmentEditStudioPage() {
  const params = useParams()
  const router = useRouter()
  const productId = params?.id as string

  const [isLoading, setIsLoading] = useState(true)
  const [isSaving, setIsSaving] = useState(false)
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null)

  // Product Form State
  const [categories, setCategories] = useState<Category[]>([])
  const [title, setTitle] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [description, setDescription] = useState('')
  const [price, setPrice] = useState<number>(0)
  const [compareAtPrice, setCompareAtPrice] = useState<number | ''>('')
  const [isTryOnEligible, setIsTryOnEligible] = useState<boolean>(true)
  const [material, setMaterial] = useState('')
  const [edition, setEdition] = useState('')
  const [hsnCode, setHsnCode] = useState('')
  const [primaryImageUrl, setPrimaryImageUrl] = useState('')
  const [isPublished, setIsPublished] = useState(true)
  const [slug, setSlug] = useState('')
  const [slugManuallyEdited, setSlugManuallyEdited] = useState(false)
  const [confirmBelowCost, setConfirmBelowCost] = useState(false)
  const [costPrice, setCostPrice] = useState(0)
  const [supplier, setSupplier] = useState<Supplier | null>(null)

  // Variants & Media State
  const [variants, setVariants] = useState<ProductVariant[]>([])
  const [mediaList, setMediaList] = useState<Array<{ url: string; alt_text?: string; is_primary?: boolean }>>([])
  const [isUploadingMedia, setIsUploadingMedia] = useState(false)
  const [updatingVariantId, setUpdatingVariantId] = useState<string | null>(null)

  // Load Garment Dossier via service_role API (works cleanly for unpublished inbound items too)
  useEffect(() => {
    async function loadGarment() {
      setIsLoading(true)
      try {
        const [catRes, dossier] = await Promise.all([
          fetch('/api/admin/categories', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
          fetch(`/api/admin/storefront-inventory/${productId}/merchandise`, { cache: 'no-store' })
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null),
        ])
        const cats: Category[] =
          catRes?.success && Array.isArray(catRes.categories) ? catRes.categories : await getCategories(createBrowserClient())
        setCategories(cats)

        if (dossier?.product) {
          const { parents } = partitionCategoryTree(cats)
          const p = dossier.product as Product & { supplier?: Supplier | null }
          setTitle(p.title)
          setSlug((p as any).slug || normalizeProductSlug(p.title))
          setSlugManuallyEdited(Boolean((p as any).slug && (p as any).is_published !== false))
          setCategoryId(p.category_id || (parents[0]?.id ?? cats[0]?.id ?? ''))
          setDescription(p.description || '')
          setPrice(Number(p.price) || 0)
          setCompareAtPrice(
            (p as any).compare_at_price ? Number((p as any).compare_at_price) : ''
          )
          setCostPrice(Number((p as any).cost_price) || 0)
          setSupplier((p as any).supplier || null)
          setIsPublished((p as any).is_published !== false)
          setMaterial(p.material || '')
          setEdition(p.edition || '')
          setIsTryOnEligible((p as any).is_try_on_eligible !== false)
          setPrimaryImageUrl(p.image_url || '')
        }

        const loadedVars: ProductVariant[] = Array.isArray(dossier?.variants) ? dossier.variants : []
        const loadedMedia: ProductMedia[] = Array.isArray(dossier?.media) ? dossier.media : []

        setVariants(loadedVars)
        const existingHsn = loadedVars.find((v: any) => v.hsn_code)?.hsn_code || ''
        setHsnCode(String(existingHsn))
        setMediaList(
          loadedMedia.length > 0
            ? loadedMedia.map((m) => ({
                url: m.url,
                alt_text: m.alt_text || '',
                is_primary: m.is_primary,
              }))
            : dossier?.product?.image_url
            ? [{ url: dossier.product.image_url, is_primary: true }]
            : []
        )
      } finally {
        setIsLoading(false)
      }
    }

    if (productId) {
      loadGarment()
    }
  }, [productId])

  // Multi-image upload handler via unified server endpoint
  const handleMultiFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files
    if (!files || files.length === 0) return

    setIsUploadingMedia(true)
    setFeedback(null)
    try {
      const newUploads: string[] = []

      for (let i = 0; i < files.length; i++) {
        const file = files[i]!
        const formData = new FormData()
        formData.append('file', file)
        formData.append('folder', 'products')

        const res = await fetch('/api/admin/upload', {
          method: 'POST',
          body: formData,
        })
        const data = await res.json()

        if (res.ok && data.success && data.publicUrl) {
          newUploads.push(data.publicUrl)
        } else {
          setFeedback({ type: 'error', message: `Upload error for ${file.name}: ${data.error || 'Server error'}` })
        }
      }

      if (newUploads.length > 0) {
        setMediaList((prev) => [
          ...prev,
          ...newUploads.map((u, idx) => ({
            url: u,
            is_primary: prev.length === 0 && idx === 0,
          })),
        ])
        if (!primaryImageUrl && newUploads[0]) {
          setPrimaryImageUrl(newUploads[0])
        }
        setFeedback({ type: 'success', message: `Uploaded ${newUploads.length} product image(s) to Supabase Storage.` })
      }
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Error uploading media' })
    } finally {
      setIsUploadingMedia(false)
    }
  }

  // Adjust stock for an individual variant via shelf-backed BFF ledger endpoint
  const handleVariantStockChange = async (variantId: string, delta: number) => {
    const target = variants.find((v) => v.id === variantId)
    if (!target || delta === 0) return
    const prevStock = target.stock
    const nextStock = Math.max(0, prevStock + delta)
    const appliedDelta = nextStock - prevStock
    if (appliedDelta === 0) return

    // Optimistic UI update
    setVariants((prev) =>
      prev.map((v) => (v.id === variantId ? { ...v, stock: nextStock } : v))
    )

    setUpdatingVariantId(variantId)
    setFeedback(null)
    try {
      const response = await fetch('/api/admin/storefront-inventory/adjust', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key':
            typeof crypto !== 'undefined' && crypto.randomUUID
              ? crypto.randomUUID()
              : `${Date.now()}-${Math.random()}`,
        },
        body: JSON.stringify({
          variantId,
          delta: appliedDelta,
          notes: 'Garment Studio variant stock adjustment',
        }),
      })

      const data = await response.json()
      if (!response.ok || !data.success) {
        throw new Error(data?.error || 'Failed to adjust shelf-backed stock')
      }

      if (typeof data.newStock === 'number') {
        setVariants((prev) =>
          prev.map((v) => (v.id === variantId ? { ...v, stock: data.newStock } : v))
        )
      }
    } catch (err: any) {
      setVariants((prev) =>
        prev.map((v) => (v.id === variantId ? { ...v, stock: prevStock } : v))
      )
      setFeedback({
        type: 'error',
        message: err?.message || 'Failed to adjust shelf-backed stock',
      })
    } finally {
      setUpdatingVariantId(null)
    }
  }

  // Save all changes via Storefront Inventory Merchandise API (enforces publish guardrails + ISR revalidation)
  const saveGarmentMerchandising = async (nextPublishState = isPublished) => {
    setIsSaving(true)
    setFeedback(null)

    try {
      const readiness = validateStorefrontPublishReadiness({
        price,
        category_id: categoryId,
        image_url: primaryImageUrl || mediaList[0]?.url,
        media: mediaList,
        is_archived: false,
      })

      const pricingBounds = validateStorefrontPricingBounds({
        price,
        compareAtPrice: compareAtPrice === '' ? null : Number(compareAtPrice),
        costPrice,
        variants: variants.map((v) => ({
          sku: v.sku,
          size: v.size,
          cost_price: Number((v as any).cost_price ?? costPrice),
          price_override: v.price_override,
        })),
      })

      if (!pricingBounds.validMrp) {
        throw new Error(pricingBounds.mrpError || 'Listing Price / MRP must be >= Selling Price')
      }

      if (nextPublishState && !readiness.ready) {
        throw new Error(`Cannot publish to Storefront: ${readiness.reasons.join(' ')}`)
      }

      if (nextPublishState && pricingBounds.belowCost && !confirmBelowCost) {
        throw new Error(
          `Pricing below Vendor Cost (WAC) on: ${pricingBounds.affectedSkus.join(', ')}. Confirm below-cost publish first.`
        )
      }

      const payload = {
        title,
        slug: normalizeProductSlug(slug || title),
        category_id: categoryId,
        description,
        price,
        compare_at_price: compareAtPrice === '' ? null : Number(compareAtPrice),
        is_published: nextPublishState,
        confirmBelowCost,
        is_try_on_eligible: isTryOnEligible,
        material,
        edition,
        hsn_code: hsnCode.trim() || null,
        image_url: primaryImageUrl || mediaList[0]?.url || null,
        variants: variants.map((v) => ({
          id: v.id,
          size: v.size,
          color: v.color || undefined,
          sku: v.sku,
          stock: v.stock,
          price_override: v.price_override,
        })),
        media: mediaList.map((m, idx) => ({
          url: m.url,
          alt_text: m.alt_text || title,
          is_primary: primaryImageUrl ? m.url === primaryImageUrl : idx === 0,
          display_order: idx,
        })),
      }

      const apiRes = await fetch(`/api/admin/storefront-inventory/${productId}/merchandise`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const res = await apiRes.json()
      if (!apiRes.ok || !res.success) {
        throw new Error(res.error || 'Failed to update garment')
      }

      setIsPublished(nextPublishState)
      await triggerStorefrontRevalidation({ tag: 'products', path: `/product/${productId}` })

      setFeedback({
        type: 'success',
        message: nextPublishState
          ? 'Garment specifications, images, pricing & publish state synchronized live to Storefront!'
          : 'Changes saved to staged draft (not yet live on Storefront).',
      })
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Error saving changes.' })
    } finally {
      setIsSaving(false)
    }
  }

  const handleSaveChanges = async (e: React.FormEvent) => {
    e.preventDefault()
    await saveGarmentMerchandising(isPublished)
  }

  // Print single variant warehouse label
  const handlePrintVariantLabel = (variant: ProductVariant) => {
    const printWindow = window.open('', '_blank', 'width=450,height=300')
    if (!printWindow) return

    const barcodeVal = variant.barcode || variant.barcode_data || generateStandardBarcode(variant.sku)
    const barcodeSvg = generateBarcodeDataUrl(barcodeVal)

    printWindow.document.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>Warehouse Tag • ${variant.sku}</title>
          <style>
            @page { size: 2.25in 1.25in; margin: 0; }
            body { font-family: monospace; margin: 0; padding: 8px 12px; box-sizing: border-box; text-align: center; }
            .brand { font-size: 9px; letter-spacing: 2px; font-weight: bold; text-transform: uppercase; }
            .title { font-size: 11px; font-weight: 800; text-transform: uppercase; margin: 2px 0; }
            .meta { font-size: 10px; display: flex; justify-content: space-between; margin: 2px 0 4px 0; font-weight: 600; }
            .barcode-img { width: 100%; max-height: 40px; object-fit: contain; }
          </style>
        </head>
        <body onload="window.print(); window.close();">
          <div class="brand">ATELIER • DROP 01</div>
          <div class="title">${title}</div>
          <div class="meta">
            <span>SIZE: <strong>${variant.size}</strong></span>
            <span>SKU: ${variant.sku}</span>
            <span>₹${price.toLocaleString("en-IN")}</span>
          </div>
          <img class="barcode-img" src="${barcodeSvg}" alt="${barcodeVal}" />
        </body>
      </html>
    `)
    printWindow.document.close()
  }

  const totalVariantStock = variants.reduce((sum, v) => sum + (Number(v.stock) || 0), 0)
  const grossMargin = computeGrossMarginPercent(price, costPrice)
  const publishReadiness = validateStorefrontPublishReadiness({
    price,
    category_id: categoryId,
    image_url: primaryImageUrl || mediaList[0]?.url,
    media: mediaList,
    is_archived: false,
  })
  const pricingBounds = validateStorefrontPricingBounds({
    price,
    compareAtPrice: compareAtPrice === '' ? null : Number(compareAtPrice),
    costPrice,
    variants: variants.map((v) => ({
      sku: v.sku,
      size: v.size,
      cost_price: Number((v as any).cost_price ?? costPrice),
      price_override: v.price_override,
    })),
  })

  if (isLoading) {
    return (
      <div className="py-20 flex flex-col items-center justify-center space-y-3 font-mono text-xs text-neutral-400">
        <RefreshCw className="w-6 h-6 animate-spin text-amber-400" />
        <span>Loading Storefront Merchandising Studio...</span>
      </div>
    )
  }

  return (
    <div className="max-w-6xl mx-auto space-y-8 pb-24 font-mono">
      {/* Top Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-chrome-800">
        <div>
          <Link
            href="/storefront-inventory"
            className="inline-flex items-center gap-1.5 text-xs text-neutral-400 hover:text-white transition-colors mb-2"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Storefront Inventory
          </Link>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl sm:text-3xl font-light text-white tracking-tight uppercase">
              {title || 'Edit Garment'}
            </h1>
            <Badge variant="terminal" className="text-amber-400 border-amber-800">
              {totalVariantStock} Units In Production
            </Badge>
            <span
              className={`px-2 py-0.5 text-[10px] font-mono uppercase border ${
                isPublished
                  ? 'bg-emerald-950/60 text-emerald-300 border-emerald-700'
                  : 'bg-amber-950/60 text-amber-300 border-amber-700'
              }`}
            >
              {isPublished ? 'Live on Storefront' : 'Unpublished Inbound Draft'}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs text-neutral-400 font-sans mt-1.5">
            <span>
              Product ID: <span className="text-neutral-300 font-mono">{productId}</span>
            </span>
            {supplier && (
              <span>
                Vendor:{' '}
                <span className="text-zinc-200 font-mono">
                  {supplier.name} [{supplier.vendor_code}]
                </span>
              </span>
            )}
            <span>
              Vendor Cost (WAC):{' '}
              <span className="text-zinc-200 font-mono">{formatINR(costPrice)}</span>
            </span>
            {grossMargin !== null && (
              <span>
                Gross Margin:{' '}
                <span
                  className={`font-mono font-semibold ${
                    grossMargin >= 35 ? 'text-emerald-400' : 'text-amber-400'
                  }`}
                >
                  {grossMargin}%
                </span>
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Link href={`/media-studio?productId=${encodeURIComponent(productId)}`}>
            <Button
              variant="terminal"
              size="sm"
              className="text-xs border border-emerald-600/70 text-emerald-300 hover:bg-emerald-950/40 flex items-center gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5" /> AI Media Studio
            </Button>
          </Link>
          <Link href="/storefront-inventory">
            <Button variant="terminal" size="sm" className="bg-chrome-850 border-chrome-750 text-xs">
              Cancel
            </Button>
          </Link>
          <Button
            type="button"
            disabled={isSaving}
            onClick={() => saveGarmentMerchandising(!isPublished)}
            variant="terminal"
            size="sm"
            className={`text-xs border ${
              isPublished
                ? 'border-amber-700 text-amber-300 hover:bg-amber-950/40'
                : 'border-emerald-600 text-emerald-300 hover:bg-emerald-950/40'
            }`}
          >
            {isPublished ? 'Unpublish from Storefront' : 'Publish to Storefront'}
          </Button>
          <Button
            onClick={handleSaveChanges}
            disabled={isSaving}
            className="bg-[#166534] hover:bg-[#14532d] text-white font-semibold text-xs border-none flex items-center gap-2"
          >
            {isSaving ? (
              <>
                <RefreshCw className="w-3.5 h-3.5 animate-spin" /> Saving Changes...
              </>
            ) : (
              <>
                <Save className="w-3.5 h-3.5" /> Save & Synchronize Storefront
              </>
            )}
          </Button>
        </div>
      </div>

      {!isPublished && !publishReadiness.ready && (
        <div className="p-3 bg-amber-950/30 border border-amber-800/70 text-xs text-amber-300 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>
            Inbound Readiness Checklist before publishing: {publishReadiness.reasons.join(' ')}
          </span>
        </div>
      )}

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`p-4 text-xs flex items-center gap-2.5 border ${
            feedback.type === 'success'
              ? 'bg-[#166534]/15 border-[#166534]/30 text-[#166534]'
              : 'bg-rose-950/30 border-rose-800 text-rose-300'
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

      {/* Main Grid: Specification Form + Media & Variant Barcodes */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left Column (7 cols): Base Garment Specifications */}
        <div className="lg:col-span-7 space-y-6">
          <div className="p-6 bg-chrome-900 border border-chrome-800 space-y-5">
            <div className="flex items-center gap-2 text-xs text-neutral-300 font-semibold border-b border-chrome-800 pb-3">
              <Scissors className="w-4 h-4 text-amber-400" />
              <span className="uppercase tracking-caps">Garment Provenance & Materiality</span>
            </div>

            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[10px] uppercase text-neutral-400 mb-1">Garment Title</label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => {
                      const next = e.target.value
                      setTitle(next)
                      if (!isPublished && !slugManuallyEdited) {
                        setSlug(normalizeProductSlug(next))
                      }
                    }}
                    className="w-full bg-chrome-950 border border-chrome-750 px-3.5 py-2 text-xs text-white focus:border-amber-400 focus:outline-none"
                    required
                  />
                </div>
                <div>
                  <label className="block text-[10px] uppercase text-neutral-400 mb-1">Clean PDP URL Slug</label>
                  <input
                    type="text"
                    value={slug}
                    onChange={(e) => {
                      setSlugManuallyEdited(true)
                      setSlug(normalizeProductSlug(e.target.value))
                    }}
                    placeholder="ivory-silk-structured-kurta"
                    className="w-full bg-chrome-950 border border-chrome-750 px-3.5 py-2 text-xs text-emerald-300 focus:border-amber-400 focus:outline-none"
                  />
                </div>
              </div>

              {pricingBounds.belowCost && (
                <label className="flex items-start gap-2.5 p-3 bg-rose-950/30 border border-rose-700/80 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={confirmBelowCost}
                    onChange={(e) => setConfirmBelowCost(e.target.checked)}
                    className="w-4 h-4 mt-0.5 accent-rose-600 shrink-0"
                  />
                  <span className="text-rose-300">
                    Below Vendor Cost (WAC) on: {pricingBounds.affectedSkus.join(', ')}. Confirm below-cost publish.
                  </span>
                </label>
              )}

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

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[10px] uppercase text-neutral-400 mb-1">Selling Price (INR)</label>
                  <input
                    type="number"
                    step="0.01"
                    value={price}
                    onChange={(e) => setPrice(parseFloat(e.target.value) || 0)}
                    className="w-full bg-chrome-950 border border-chrome-750 px-3.5 py-2 text-xs text-white focus:border-amber-400 focus:outline-none font-mono"
                    required
                  />
                  <span className="text-[10px] text-neutral-500 font-sans mt-0.5 block">Active price shoppers pay</span>
                </div>

                <div>
                  <label className="block text-[10px] uppercase text-neutral-400 mb-1">Listing Price / MRP (Compare-At)</label>
                  <input
                    type="number"
                    step="0.01"
                    value={compareAtPrice}
                    onChange={(e) => setCompareAtPrice(e.target.value === '' ? '' : parseFloat(e.target.value) || 0)}
                    placeholder="e.g. 12499"
                    className="w-full bg-chrome-950 border border-chrome-750 px-3.5 py-2 text-xs text-white focus:border-amber-400 focus:outline-none font-mono"
                  />
                  <span className="text-[10px] text-neutral-500 font-sans mt-0.5 block">
                    {compareAtPrice && Number(compareAtPrice) > price
                      ? `Struck through (Save ${Math.round(((Number(compareAtPrice) - price) / Number(compareAtPrice)) * 100)}% OFF)`
                      : 'Crossed-out MRP when > Selling Price'}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[10px] uppercase text-neutral-400 mb-1">Fabric & GSM Specification</label>
                  <input
                    type="text"
                    value={material}
                    onChange={(e) => setMaterial(e.target.value)}
                    placeholder="e.g. 480 GSM Organic Cotton French Terry"
                    className="w-full bg-chrome-950 border border-chrome-750 px-3.5 py-2 text-xs text-white focus:border-amber-400 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[10px] uppercase text-neutral-400 mb-1">Drop / Edition Tag</label>
                  <input
                    type="text"
                    value={edition}
                    onChange={(e) => setEdition(e.target.value)}
                    placeholder="Drop 01 // Limited 150 Pieces"
                    className="w-full bg-chrome-950 border border-chrome-750 px-3.5 py-2 text-xs text-white focus:border-amber-400 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[10px] uppercase text-neutral-400 mb-1">HSN / SAC Code (GST Classification)</label>
                <input
                  type="text"
                  value={hsnCode}
                  onChange={(e) => setHsnCode(e.target.value)}
                  placeholder="e.g. 62064000"
                  className="w-full bg-chrome-950 border border-chrome-750 px-3.5 py-2 text-xs text-emerald-300 focus:border-amber-400 focus:outline-none font-mono"
                />
                <span className="text-[10px] text-neutral-500 font-sans mt-0.5 block">Applied to all variants of this garment for GSTR-1 HSN summary and E-Invoicing.</span>
              </div>

              {/* Bolt 45-Min Doorstep Try-On Service Eligibility */}
              <div className="flex items-center justify-between p-4 bg-chrome-950/80 border border-chrome-750 rounded">
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-full bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-500 font-bold text-sm">
                    ⚡
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <label htmlFor="edit_is_try_on_eligible" className="text-xs font-semibold text-white uppercase cursor-pointer">
                        Enable Bolt 45-Min Doorstep Try-On
                      </label>
                      <span className="text-[10px] uppercase font-mono px-1.5 py-0.5 bg-amber-500/20 text-amber-300 border border-amber-500/30 rounded">
                        Bolt Concierge
                      </span>
                    </div>
                    <p className="text-[11px] text-neutral-400 mt-0.5 font-sans">
                      Allow shoppers in serviceable PIN codes to order up to 3 pieces for 45-minute at-home fitting before purchase settlement.
                    </p>
                  </div>
                </div>
                <input
                  id="edit_is_try_on_eligible"
                  type="checkbox"
                  checked={isTryOnEligible}
                  onChange={(e) => setIsTryOnEligible(e.target.checked)}
                  className="w-4 h-4 rounded border-chrome-700 bg-chrome-900 text-[#166534] focus:ring-[#166534] cursor-pointer"
                />
              </div>

              <div>
                <label className="block text-[10px] uppercase text-neutral-400 mb-1">Provenance Description</label>
                <textarea
                  rows={4}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full bg-chrome-950 border border-chrome-750 p-3 text-xs text-white focus:border-amber-400 focus:outline-none font-sans leading-relaxed"
                />
              </div>
            </div>
          </div>

          {/* Multi-Image Gallery Asset Studio */}
          <div className="p-6 bg-chrome-900 border border-chrome-800 space-y-5">
            <div className="flex items-center justify-between border-b border-chrome-800 pb-3">
              <div className="flex items-center gap-2 text-xs text-neutral-300 font-semibold">
                <UploadCloud className="w-4 h-4 text-emerald-400" />
                <span className="uppercase tracking-caps">Multi-Image Gallery & Supabase Storage</span>
              </div>
              <label className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 bg-chrome-850 hover:bg-[#252530] border border-[#2E2E3A] text-xs text-neutral-200 transition-colors">
                <Plus className="w-3.5 h-3.5 text-emerald-400" />
                <span>Upload Media</span>
                <input
                  type="file"
                  multiple
                  accept="image/*"
                  onChange={handleMultiFileUpload}
                  className="hidden"
                  disabled={isUploadingMedia}
                />
              </label>
            </div>

            {isUploadingMedia && (
              <div className="p-3 bg-chrome-850 border border-chrome-750 text-xs text-amber-400 flex items-center gap-2">
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                <span>Uploading high-resolution assets to Supabase Storage bucket 'products'...</span>
              </div>
            )}

            {/* Media Thumbnails Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {mediaList.map((m, idx) => {
                const isPrimary = primaryImageUrl ? m.url === primaryImageUrl : idx === 0
                return (
                  <div
                    key={idx}
                    className={`relative aspect-[3/4] bg-chrome-950 border ${
                      isPrimary ? 'border-amber-400' : 'border-chrome-800'
                    } overflow-hidden group`}
                  >
                    <Image src={m.url} alt={m.alt_text || 'Media'} fill unoptimized className="object-cover" sizes="120px" />
                    {isPrimary && (
                      <span className="absolute top-1.5 left-1.5 bg-amber-400 text-black text-[9px] font-bold px-1.5 py-0.5 uppercase">
                        Primary
                      </span>
                    )}
                    <div className="absolute inset-0 bg-black/70 opacity-0 group-hover:opacity-100 flex flex-col items-center justify-center gap-2 transition-opacity p-2">
                      {!isPrimary && (
                        <button
                          type="button"
                          onClick={() => setPrimaryImageUrl(m.url)}
                          className="px-2 py-1 bg-white text-black text-[10px] font-bold uppercase hover:bg-neutral-200"
                        >
                          Set Primary
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setMediaList((prev) => prev.filter((_, i) => i !== idx))}
                        className="p-1 text-rose-400 hover:text-rose-300"
                        title="Remove image"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </div>

        {/* Right Column (5 cols): Per-Variant Stock Matrix & Barcode Tagging */}
        <div className="lg:col-span-5 space-y-6">
          <div className="p-6 bg-chrome-900 border border-chrome-800 space-y-5">
            <div className="flex items-center justify-between border-b border-chrome-800 pb-3">
              <div className="flex items-center gap-2 text-xs text-neutral-300 font-semibold">
                <BarcodeIcon className="w-4 h-4 text-amber-400" />
                <span className="uppercase tracking-caps">Size Matrix & Barcode Tagging</span>
              </div>
              <span className="text-[10px] text-neutral-400 font-mono">Code 128 Compliant</span>
            </div>

            <div className="space-y-3">
              {variants.map((v) => {
                const barcodeValue = v.barcode || v.barcode_data || generateStandardBarcode(v.sku)
                return (
                  <div
                    key={v.id}
                    className="p-3.5 bg-chrome-950 border border-chrome-750 space-y-3 hover:border-chrome-700 transition-colors"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="w-8 h-8 bg-chrome-850 text-foreground border border-chrome-750 flex items-center justify-center font-bold text-xs font-mono">
                          {v.size}
                        </span>
                        <div>
                          <p className="text-xs font-bold text-foreground font-mono">{v.sku}</p>
                          <span className="text-[10px] text-muted-foreground font-mono">
                            Allocated Stock: <strong className="text-foreground">{v.stock}</strong> units
                          </span>
                        </div>
                      </div>

                      {/* Quick Adjust Stepper */}
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleVariantStockChange(v.id, -1)}
                          disabled={updatingVariantId === v.id || v.stock <= 0}
                          className="w-7 h-7 bg-chrome-850 hover:bg-chrome-800 text-foreground border border-chrome-750 text-xs flex items-center justify-center active:scale-95 disabled:opacity-30 cursor-pointer"
                        >
                          -
                        </button>
                        <span className="w-8 text-center text-xs font-bold text-foreground font-mono">{v.stock}</span>
                        <button
                          type="button"
                          onClick={() => handleVariantStockChange(v.id, 1)}
                          disabled={updatingVariantId === v.id}
                          className="w-7 h-7 bg-chrome-850 hover:bg-chrome-800 text-foreground border border-chrome-750 text-xs flex items-center justify-center active:scale-95 cursor-pointer"
                        >
                          +
                        </button>
                      </div>
                    </div>

                    {/* Rendered Code 128 Barcode & Print Action */}
                    <div className="pt-2 border-t border-border flex items-center justify-between gap-3">
                      <div className="overflow-hidden bg-chrome-900 p-1.5 border border-chrome-750 rounded-none">
                        <Barcode value={barcodeValue} height={28} barWidth={1.3} theme="terminal" />
                      </div>

                      <button
                        type="button"
                        onClick={() => handlePrintVariantLabel(v)}
                        className="px-2.5 py-1.5 bg-slate-50 hover:bg-slate-100 dark:bg-chrome-850 dark:hover:bg-chrome-800 border border-slate-200 dark:border-chrome-750 text-foreground text-[10px] font-mono flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer"
                        title="Print 2x1 inch physical thermal tag"
                      >
                        <Printer className="w-3 h-3 text-amber-500" />
                        <span>Print Tag</span>
                      </button>
                    </div>
                  </div>
                )
              })}

              {variants.length === 0 && (
                <div className="py-8 text-center text-xs text-neutral-500">
                  No size variants allocated for this garment.
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
