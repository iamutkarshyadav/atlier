'use client'

import React, { useState, useEffect, useCallback } from 'react'
import { useParams } from 'next/navigation'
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
  Scissors,
  Save,
  Check,
  FolderOpen,
  Wand2,
  X,
  ExternalLink,
} from 'lucide-react'
import { Barcode } from '@repo/ui'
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
import { STUDIO_PHOTO_PRESETS } from '@/lib/ai/presets'

interface VaultFolder {
  id: string
  name: string
  full_path: string
}

interface VaultAsset {
  id: string
  folder_id: string | null
  asset_kind: 'raw_sample' | 'ai_generated'
  url: string
  original_filename: string | null
  product_id: string | null
}

export default function GarmentEditStudioPage() {
  const params = useParams()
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

  // Integrated AI Media Studio & Folder Vault State
  const [isWritingAi, setIsWritingAi] = useState(false)
  const [isGeneratingAiPhoto, setIsGeneratingAiPhoto] = useState(false)
  const [aiPresetOpen, setAiPresetOpen] = useState(false)
  const [selectedPresetId, setSelectedPresetId] = useState<string>(STUDIO_PHOTO_PRESETS[0]!.id)
  const [vaultOpen, setVaultOpen] = useState(false)
  const [vaultFolders, setVaultFolders] = useState<VaultFolder[]>([])
  const [vaultAssets, setVaultAssets] = useState<VaultAsset[]>([])
  const [vaultFolderFilter, setVaultFolderFilter] = useState<string>('ALL')
  const [isLoadingVault, setIsLoadingVault] = useState(false)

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
          setCompareAtPrice((p as any).compare_at_price ? Number((p as any).compare_at_price) : '')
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

    if (productId) loadGarment()
  }, [productId])

  const loadFolderVault = useCallback(async () => {
    setIsLoadingVault(true)
    try {
      const [fRaw, aRaw] = await Promise.all([
        fetch('/api/admin/media-studio/folders', { cache: 'no-store' }),
        fetch('/api/admin/media-studio/assets', { cache: 'no-store' }),
      ])
      const [fRes, aRes] = await Promise.all([
        fRaw.json().catch(() => ({})),
        aRaw.json().catch(() => ({})),
      ])
      setVaultFolders(Array.isArray(fRes?.folders) ? fRes.folders : [])
      setVaultAssets(Array.isArray(aRes?.assets) ? aRes.assets : [])
    } finally {
      setIsLoadingVault(false)
    }
  }, [])

  const openVaultPicker = async () => {
    setVaultOpen(true)
    await loadFolderVault()
  }

  const handleAttachFromVault = (asset: VaultAsset) => {
    setMediaList((prev) => {
      if (prev.some((m) => m.url === asset.url)) return prev
      const next = [
        ...prev,
        {
          url: asset.url,
          alt_text: title || asset.original_filename || 'Garment photo',
          is_primary: prev.length === 0,
        },
      ]
      if (!primaryImageUrl) setPrimaryImageUrl(asset.url)
      return next
    })
    setFeedback({
      type: 'success',
      message: `Attached "${asset.original_filename || 'photo'}" from Folder Vault. Click Save Changes to persist.`,
    })
  }

  const handleWriteWithAi = async () => {
    if (!productId) return
    setIsWritingAi(true)
    setFeedback(null)
    try {
      const res = await fetch('/api/admin/media-studio/ai/generate-copy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success || !json.copy) {
        throw new Error(json.error || 'AI copywriting failed')
      }
      const c = json.copy
      if (c.title) setTitle(c.title)
      if (c.description) setDescription(c.description)
      if (c.material) setMaterial(c.material)
      if (c.edition) setEdition(c.edition)
      if (c.suggested_hsn_code && !hsnCode.trim()) setHsnCode(c.suggested_hsn_code)

      setFeedback({
        type: 'success',
        message: json.testMode
          ? 'AI filled draft copy (Test Mode). Review the fields below and click Save Changes.'
          : `AI copy drafted via ${json.provider} (${json.model}). Review and click Save Changes.`,
      })
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'AI copywriting failed' })
    } finally {
      setIsWritingAi(false)
    }
  }

  const handleGenerateAiPhotoInline = async () => {
    if (!productId) return
    setIsGeneratingAiPhoto(true)
    setFeedback(null)
    try {
      const preset = STUDIO_PHOTO_PRESETS.find((p) => p.id === selectedPresetId) || STUDIO_PHOTO_PRESETS[0]!
      const res = await fetch('/api/admin/media-studio/ai/generate-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId,
          presetId: preset.id,
          aspectRatio: preset.defaultAspect,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success || !json.asset?.url) {
        throw new Error(json.error || 'AI studio photo generation failed')
      }
      const newUrl = json.asset.url as string
      setMediaList((prev) => [
        ...prev,
        { url: newUrl, alt_text: title || preset.label, is_primary: prev.length === 0 },
      ])
      if (!primaryImageUrl) setPrimaryImageUrl(newUrl)
      setAiPresetOpen(false)
      setFeedback({
        type: 'success',
        message: json.testMode
          ? `Added AI Studio preview (${preset.label}) in Test Mode. Click Save Changes to persist.`
          : `Generated "${preset.label}" studio photo and added it to your gallery!`,
      })
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'AI photo generation failed' })
    } finally {
      setIsGeneratingAiPhoto(false)
    }
  }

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

        const res = await fetch('/api/admin/upload', { method: 'POST', body: formData })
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
          ...newUploads.map((u, idx) => ({ url: u, is_primary: prev.length === 0 && idx === 0 })),
        ])
        if (!primaryImageUrl && newUploads[0]) setPrimaryImageUrl(newUploads[0])
        setFeedback({ type: 'success', message: `Uploaded ${newUploads.length} photo(s) to storage.` })
      }
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Error uploading media' })
    } finally {
      setIsUploadingMedia(false)
    }
  }

  const handleVariantStockChange = async (variantId: string, delta: number) => {
    const target = variants.find((v) => v.id === variantId)
    if (!target || delta === 0) return
    const prevStock = target.stock
    const nextStock = Math.max(0, prevStock + delta)
    const appliedDelta = nextStock - prevStock
    if (appliedDelta === 0) return

    setVariants((prev) => prev.map((v) => (v.id === variantId ? { ...v, stock: nextStock } : v)))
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
        setVariants((prev) => prev.map((v) => (v.id === variantId ? { ...v, stock: data.newStock } : v)))
      }
    } catch (err: any) {
      setVariants((prev) => prev.map((v) => (v.id === variantId ? { ...v, stock: prevStock } : v)))
      setFeedback({ type: 'error', message: err?.message || 'Failed to adjust shelf-backed stock' })
    } finally {
      setUpdatingVariantId(null)
    }
  }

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
        throw new Error(`Cannot publish live yet: ${readiness.reasons.join(' ')}`)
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
          ? 'Saved and published live to Storefront!'
          : 'Saved as draft (not yet visible on Storefront).',
      })
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Error saving changes.' })
    } finally {
      setIsSaving(false)
    }
  }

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
          <div class="brand">ATELIER</div>
          <div class="title">${title}</div>
          <div class="meta">
            <span>SIZE: <strong>${variant.size}</strong></span>
            <span>SKU: ${variant.sku}</span>
            <span>₹${price.toLocaleString('en-IN')}</span>
          </div>
          <img class="barcode-img" src="${barcodeSvg}" alt="${barcodeVal}" />
        </body>
      </html>
    `)
    printWindow.document.close()
  }

  const totalVariantStock = variants.reduce((sum, v) => sum + (Number(v.stock) || 0), 0)
  const grossMargin = computeGrossMarginPercent(price, costPrice)
  const hasCategory = Boolean(categoryId)
  const hasPhoto = mediaList.length > 0 || Boolean(primaryImageUrl)
  const hasPrice = Number(price) > 0
  const hasHsn = Boolean(hsnCode.trim())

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

  const filteredVaultAssets =
    vaultFolderFilter === 'ALL'
      ? vaultAssets
      : vaultAssets.filter((a) => a.folder_id === vaultFolderFilter)

  if (isLoading) {
    return (
      <div className="py-20 flex flex-col items-center justify-center gap-3 text-xs text-zinc-400">
        <RefreshCw className="w-5 h-5 animate-spin text-emerald-500" />
        <span>Loading Merchandising Studio...</span>
      </div>
    )
  }

  return (
    <div className="max-w-[1440px] mx-auto space-y-5 pb-20">
      {/* Clean Single-Row Header */}
      <div className="pb-4 border-b border-chrome-800 space-y-3">
        <Link
          href="/storefront-inventory"
          className="inline-flex items-center gap-1.5 text-2xs text-zinc-400 hover:text-zinc-100 transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Back to Storefront Inventory
        </Link>

        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-xl font-semibold text-zinc-100 truncate">
                {title || 'Untitled Garment'}
              </h1>
              <span
                className={`px-2 py-0.5 rounded-full text-3xs font-medium border ${
                  isPublished
                    ? 'bg-emerald-950/50 text-emerald-300 border-emerald-700/60'
                    : 'bg-amber-950/50 text-amber-300 border-amber-700/60'
                }`}
              >
                {isPublished ? 'Live on Storefront' : 'Draft'}
              </span>
              <span className="px-2 py-0.5 rounded-full text-3xs font-medium bg-chrome-900 border border-chrome-800 text-zinc-300 tabular-nums">
                {totalVariantStock} {totalVariantStock === 1 ? 'unit' : 'units'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-2xs text-zinc-400">
              <span>
                Vendor: <strong className="text-zinc-200">{supplier ? `${supplier.name} (${supplier.vendor_code})` : '—'}</strong>
              </span>
              <span>
                WAC Cost: <strong className="text-zinc-200 tabular-nums">{formatINR(costPrice)}</strong>
              </span>
              {grossMargin !== null && (
                <span>
                  Margin: <strong className={grossMargin >= 35 ? 'text-emerald-400' : 'text-amber-400'}>{grossMargin}%</strong>
                </span>
              )}
              <span className="text-zinc-500 font-mono tabular-nums">ID: {productId.slice(0, 8)}</span>
            </div>
          </div>

          {/* Aligned Horizontal Action Row */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Link
              href={`/media-studio?productId=${encodeURIComponent(productId)}`}
              className="min-h-[36px] px-3 py-1.5 rounded-md text-xs font-medium bg-chrome-900 hover:bg-chrome-850 border border-chrome-800 text-zinc-200 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5 text-emerald-500" />
              <span>AI Studio</span>
            </Link>
            <button
              type="button"
              disabled={isSaving}
              onClick={() => saveGarmentMerchandising(!isPublished)}
              className="min-h-[36px] px-3 py-1.5 rounded-md text-xs font-medium bg-chrome-900 hover:bg-chrome-850 border border-chrome-800 text-zinc-200 whitespace-nowrap disabled:opacity-50"
            >
              {isPublished ? 'Unpublish' : 'Publish Live'}
            </button>
            <button
              type="button"
              disabled={isSaving}
              onClick={() => saveGarmentMerchandising(isPublished)}
              className="min-h-[36px] px-4 py-1.5 rounded-md text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
            >
              {isSaving ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>Saving...</span>
                </>
              ) : (
                <>
                  <Save className="w-3.5 h-3.5" />
                  <span>Save Changes</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`px-4 py-3 rounded-lg border text-xs flex items-center justify-between gap-2.5 ${
            feedback.type === 'success'
              ? 'bg-emerald-950/40 border-emerald-700/60 text-emerald-200'
              : 'bg-rose-950/40 border-rose-700/60 text-rose-200'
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
          <button type="button" onClick={() => setFeedback(null)} className="opacity-70 hover:opacity-100">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Main 12-Col Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left (8 cols): Details + Media Gallery */}
        <div className="lg:col-span-8 space-y-5">
          {/* Card 1: Details, Category & Pricing */}
          <section className="bg-chrome-900 border border-chrome-800 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-chrome-800 flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
                <Scissors className="w-4 h-4 text-emerald-500" />
                <span>Product Details &amp; Pricing</span>
              </h2>
              <button
                type="button"
                disabled={isWritingAi}
                onClick={handleWriteWithAi}
                className="min-h-[32px] px-3 py-1 rounded-md text-2xs font-medium bg-chrome-950 hover:bg-chrome-850 border border-chrome-800 text-zinc-100 inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
              >
                {isWritingAi ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin text-emerald-500" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5 text-emerald-500" />
                )}
                <span>{isWritingAi ? 'Writing...' : 'Write with AI'}</span>
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="block text-2xs font-medium text-zinc-300">Garment Title</label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => {
                      const next = e.target.value
                      setTitle(next)
                      if (!isPublished && !slugManuallyEdited) setSlug(normalizeProductSlug(next))
                    }}
                    className="w-full h-9 rounded-md bg-chrome-950 border border-chrome-800 px-3 text-xs text-zinc-100 focus:border-emerald-500 focus:outline-none"
                    required
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-2xs font-medium text-zinc-300">Storefront URL Slug</label>
                  <input
                    type="text"
                    value={slug}
                    onChange={(e) => {
                      setSlugManuallyEdited(true)
                      setSlug(normalizeProductSlug(e.target.value))
                    }}
                    placeholder="ivory-silk-kurta"
                    className="w-full h-9 rounded-md bg-chrome-950 border border-chrome-800 px-3 text-xs text-zinc-100 font-mono focus:border-emerald-500 focus:outline-none"
                  />
                </div>
              </div>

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

              {pricingBounds.belowCost && (
                <label className="flex items-start gap-2.5 p-3 rounded-md bg-rose-950/40 border border-rose-700/70 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={confirmBelowCost}
                    onChange={(e) => setConfirmBelowCost(e.target.checked)}
                    className="w-4 h-4 mt-0.5 accent-rose-600 shrink-0"
                  />
                  <span className="text-rose-200">
                    Selling below Vendor Cost (WAC) on: {pricingBounds.affectedSkus.join(', ')}. Check to confirm.
                  </span>
                </label>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="space-y-1">
                  <label className="block text-2xs font-medium text-zinc-300">Selling Price (₹)</label>
                  <input
                    type="number"
                    step="0.01"
                    value={price}
                    onChange={(e) => setPrice(parseFloat(e.target.value) || 0)}
                    className="w-full h-9 rounded-md bg-chrome-950 border border-chrome-800 px-3 text-xs text-zinc-100 font-mono tabular-nums focus:border-emerald-500 focus:outline-none"
                    required
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-2xs font-medium text-zinc-300">MRP / Compare-At (₹)</label>
                  <input
                    type="number"
                    step="0.01"
                    value={compareAtPrice}
                    onChange={(e) => setCompareAtPrice(e.target.value === '' ? '' : parseFloat(e.target.value) || 0)}
                    placeholder="e.g. 1500"
                    className="w-full h-9 rounded-md bg-chrome-950 border border-chrome-800 px-3 text-xs text-zinc-100 font-mono tabular-nums focus:border-emerald-500 focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-2xs font-medium text-zinc-300">HSN Code (GST)</label>
                  <input
                    type="text"
                    value={hsnCode}
                    onChange={(e) => setHsnCode(e.target.value)}
                    placeholder="e.g. 62064000"
                    className="w-full h-9 rounded-md bg-chrome-950 border border-chrome-800 px-3 text-xs text-zinc-100 font-mono focus:border-emerald-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="block text-2xs font-medium text-zinc-300">Fabric &amp; Material</label>
                  <input
                    type="text"
                    value={material}
                    onChange={(e) => setMaterial(e.target.value)}
                    placeholder="e.g. Organic Cotton, Pure Katan Silk"
                    className="w-full h-9 rounded-md bg-chrome-950 border border-chrome-800 px-3 text-xs text-zinc-100 focus:border-emerald-500 focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-2xs font-medium text-zinc-300">Edition / Drop Tag</label>
                  <input
                    type="text"
                    value={edition}
                    onChange={(e) => setEdition(e.target.value)}
                    placeholder="Drop 01"
                    className="w-full h-9 rounded-md bg-chrome-950 border border-chrome-800 px-3 text-xs text-zinc-100 focus:border-emerald-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-2xs font-medium text-zinc-300">Product Description</label>
                  <span className="text-3xs text-zinc-500">Shown on storefront product page</span>
                </div>
                <textarea
                  rows={4}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Describe fabric feel, silhouette, weave details, and care..."
                  className="w-full rounded-md bg-chrome-950 border border-chrome-800 p-3 text-xs text-zinc-100 leading-relaxed focus:border-emerald-500 focus:outline-none"
                />
              </div>

              <label className="flex items-center justify-between gap-4 p-3.5 rounded-md bg-chrome-950 border border-chrome-800 cursor-pointer">
                <div className="space-y-0.5">
                  <div className="text-xs font-semibold text-zinc-100">
                    Enable Bolt 45-Min Doorstep Try-On
                  </div>
                  <p className="text-2xs text-zinc-400">
                    Allow shoppers in serviceable PIN codes to book this garment for at-home fitting.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={isTryOnEligible}
                  onChange={(e) => setIsTryOnEligible(e.target.checked)}
                  className="w-4 h-4 accent-emerald-600 shrink-0"
                />
              </label>
            </div>
          </section>

          {/* Card 2: Unified Media Gallery + Folder Vault + AI Photo Studio */}
          <section className="bg-chrome-900 border border-chrome-800 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-chrome-800 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
                  <UploadCloud className="w-4 h-4 text-emerald-500" />
                  <span>Gallery Photos ({mediaList.length}/10)</span>
                </h2>
                <p className="text-3xs text-zinc-400 mt-0.5">
                  Upload directly, pick from your AI Media Studio folders, or generate a studio shot.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={openVaultPicker}
                  className="min-h-[34px] px-3 py-1.5 rounded-md text-2xs font-medium bg-chrome-950 hover:bg-chrome-850 border border-chrome-800 text-zinc-200 inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-zinc-400" />
                  <span>From Folder Vault</span>
                </button>
                <button
                  type="button"
                  onClick={() => setAiPresetOpen((v) => !v)}
                  className="min-h-[34px] px-3 py-1.5 rounded-md text-2xs font-medium bg-chrome-950 hover:bg-chrome-850 border border-chrome-800 text-zinc-200 inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Wand2 className="w-3.5 h-3.5 text-emerald-500" />
                  <span>Generate AI Photo</span>
                </button>
                <label className="cursor-pointer min-h-[34px] px-3 py-1.5 rounded-md text-2xs font-semibold bg-zinc-100 hover:bg-white text-zinc-950 inline-flex items-center gap-1.5 whitespace-nowrap">
                  <Plus className="w-3.5 h-3.5" />
                  <span>Upload</span>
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
            </div>

            <div className="p-5 space-y-4">
              {aiPresetOpen && (
                <div className="p-3.5 rounded-md bg-chrome-950 border border-chrome-800 flex flex-col sm:flex-row sm:items-center gap-3">
                  <select
                    value={selectedPresetId}
                    onChange={(e) => setSelectedPresetId(e.target.value)}
                    className="flex-1 h-9 rounded-md bg-chrome-900 border border-chrome-800 px-3 text-xs text-zinc-100"
                  >
                    {STUDIO_PHOTO_PRESETS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label} ({p.defaultAspect}) — {p.bestFor}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={isGeneratingAiPhoto}
                    onClick={handleGenerateAiPhotoInline}
                    className="min-h-[36px] px-4 py-1.5 rounded-md text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                  >
                    {isGeneratingAiPhoto ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    <span>{isGeneratingAiPhoto ? 'Generating...' : 'Generate & Add'}</span>
                  </button>
                </div>
              )}

              {isUploadingMedia && (
                <div className="p-3 rounded-md bg-chrome-950 border border-chrome-800 text-xs text-zinc-300 flex items-center gap-2">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin text-emerald-500" />
                  <span>Uploading image(s)...</span>
                </div>
              )}

              {mediaList.length === 0 ? (
                <div className="py-10 px-4 rounded-md border border-dashed border-chrome-750 bg-chrome-950/60 text-center space-y-2">
                  <p className="text-xs font-medium text-zinc-200">No photos attached yet</p>
                  <p className="text-2xs text-zinc-400">
                    Upload a photo, pull one from your AI Media Studio Folder Vault, or generate a studio render above.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {mediaList.map((m, idx) => {
                    const isPrimary = primaryImageUrl ? m.url === primaryImageUrl : idx === 0
                    return (
                      <div
                        key={idx}
                        className={`relative aspect-[3/4] rounded-md bg-chrome-950 border ${
                          isPrimary ? 'border-emerald-500 ring-1 ring-emerald-500/40' : 'border-chrome-800'
                        } overflow-hidden group`}
                      >
                        <Image src={m.url} alt={m.alt_text || 'Media'} fill unoptimized className="object-cover" sizes="180px" />
                        {isPrimary && (
                          <span className="absolute top-2 left-2 rounded-md bg-emerald-600 text-white text-3xs font-semibold px-2 py-0.5">
                            Primary
                          </span>
                        )}
                        <div className="absolute inset-0 bg-black/70 opacity-0 group-hover:opacity-100 flex flex-col items-center justify-center gap-2 transition-opacity p-2">
                          {!isPrimary && (
                            <button
                              type="button"
                              onClick={() => setPrimaryImageUrl(m.url)}
                              className="px-2.5 py-1 rounded-md bg-white text-black text-3xs font-semibold hover:bg-zinc-200"
                            >
                              Set Primary
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setMediaList((prev) => prev.filter((_, i) => i !== idx))}
                            className="p-1.5 rounded-md bg-rose-600 text-white hover:bg-rose-500"
                            title="Remove image"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </section>
        </div>

        {/* Right (4 cols): Sticky Readiness Checklist + Size Matrix */}
        <div className="lg:col-span-4 space-y-5 lg:sticky lg:top-4">
          {/* Publish Readiness */}
          <section className="bg-chrome-900 border border-chrome-800 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-chrome-800 flex items-center justify-between">
              <h2 className="text-xs font-semibold text-zinc-100">Publish Readiness</h2>
              <span
                className={`text-3xs font-semibold px-2 py-0.5 rounded-full border ${
                  publishReadiness.ready
                    ? 'bg-emerald-950/50 text-emerald-300 border-emerald-700/60'
                    : 'bg-amber-950/50 text-amber-300 border-amber-700/60'
                }`}
              >
                {publishReadiness.ready ? 'Ready' : 'Incomplete'}
              </span>
            </div>
            <ul className="p-4 space-y-2 text-2xs">
              {[
                { ok: hasCategory, label: 'Category assigned' },
                { ok: hasPhoto, label: 'At least 1 gallery photo' },
                { ok: hasPrice, label: 'Selling price greater than ₹0' },
                { ok: hasHsn, label: 'HSN code added (recommended for GST)' },
              ].map((item) => (
                <li key={item.label} className="flex items-center gap-2">
                  <span
                    className={`w-4 h-4 rounded-full flex items-center justify-center shrink-0 border ${
                      item.ok
                        ? 'bg-emerald-600 border-emerald-600 text-white'
                        : 'border-chrome-750 bg-chrome-950 text-transparent'
                    }`}
                  >
                    <Check className="w-2.5 h-2.5" />
                  </span>
                  <span className={item.ok ? 'text-zinc-200' : 'text-zinc-400'}>{item.label}</span>
                </li>
              ))}
            </ul>
          </section>

          {/* Size Matrix & Barcodes */}
          <section className="bg-chrome-900 border border-chrome-800 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-chrome-800 flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold text-zinc-100 flex items-center gap-2 whitespace-nowrap">
                <BarcodeIcon className="w-4 h-4 text-emerald-500 shrink-0" />
                <span>Size Matrix &amp; Barcodes</span>
              </h2>
              <span className="text-3xs text-zinc-400 whitespace-nowrap">Code 128</span>
            </div>

            <div className="p-4 space-y-3">
              {variants.map((v) => {
                const barcodeValue = v.barcode || v.barcode_data || generateStandardBarcode(v.sku)
                return (
                  <div
                    key={v.id}
                    className="p-3 rounded-md bg-chrome-950 border border-chrome-800 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-8 h-8 rounded-md bg-chrome-900 border border-chrome-800 text-zinc-100 flex items-center justify-center font-semibold text-xs shrink-0">
                          {v.size}
                        </span>
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-zinc-100 font-mono truncate">{v.sku}</p>
                          <p className="text-3xs text-zinc-400 tabular-nums">
                            Stock: <strong className="text-zinc-200">{v.stock}</strong> units
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleVariantStockChange(v.id, -1)}
                          disabled={updatingVariantId === v.id || v.stock <= 0}
                          className="w-7 h-7 rounded-md bg-chrome-900 hover:bg-chrome-850 text-zinc-100 border border-chrome-800 flex items-center justify-center disabled:opacity-40"
                        >
                          −
                        </button>
                        <span className="w-8 text-center text-xs font-semibold text-zinc-100 tabular-nums">{v.stock}</span>
                        <button
                          type="button"
                          onClick={() => handleVariantStockChange(v.id, 1)}
                          disabled={updatingVariantId === v.id}
                          className="w-7 h-7 rounded-md bg-chrome-900 hover:bg-chrome-850 text-zinc-100 border border-chrome-800 flex items-center justify-center"
                        >
                          +
                        </button>
                      </div>
                    </div>

                    <div className="pt-2.5 border-t border-chrome-800 flex items-center justify-between gap-2">
                      <div className="overflow-hidden bg-white p-1.5 rounded-md border border-chrome-800">
                        <Barcode value={barcodeValue} height={26} barWidth={1.2} theme="light" />
                      </div>
                      <button
                        type="button"
                        onClick={() => handlePrintVariantLabel(v)}
                        className="min-h-[32px] px-2.5 py-1 rounded-md bg-chrome-900 hover:bg-chrome-850 border border-chrome-800 text-zinc-200 text-3xs font-medium inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap"
                      >
                        <Printer className="w-3 h-3 text-zinc-400" />
                        <span>Print Tag</span>
                      </button>
                    </div>
                  </div>
                )
              })}

              {variants.length === 0 && (
                <div className="py-6 text-center text-xs text-zinc-400">
                  No size variants allocated for this garment.
                </div>
              )}
            </div>
          </section>
        </div>
      </div>

      {/* Folder Vault Picker Modal */}
      {vaultOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          onClick={() => setVaultOpen(false)}
        >
          <div
            className="bg-chrome-900 border border-chrome-800 rounded-lg max-w-4xl w-full max-h-[82vh] flex flex-col shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-chrome-800 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-zinc-100">Pick Photos from AI Media Studio Vault</h3>
                <p className="text-3xs text-zinc-400">
                  Click any uploaded sample or AI studio image to attach it to this garment.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Link
                  href={`/media-studio?productId=${encodeURIComponent(productId)}`}
                  className="text-2xs text-emerald-500 hover:underline inline-flex items-center gap-1 whitespace-nowrap"
                >
                  Open Full Vault <ExternalLink className="w-3 h-3" />
                </Link>
                <button
                  type="button"
                  onClick={() => setVaultOpen(false)}
                  className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-chrome-850"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="px-5 py-2.5 border-b border-chrome-800 bg-chrome-950 flex items-center gap-2 overflow-x-auto">
              <button
                type="button"
                onClick={() => setVaultFolderFilter('ALL')}
                className={`px-2.5 py-1 rounded-md text-3xs font-medium border whitespace-nowrap ${
                  vaultFolderFilter === 'ALL'
                    ? 'bg-emerald-600 text-white border-emerald-600'
                    : 'bg-chrome-900 text-zinc-300 border-chrome-800'
                }`}
              >
                All Folders ({vaultAssets.length})
              </button>
              {vaultFolders.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setVaultFolderFilter(f.id)}
                  className={`px-2.5 py-1 rounded-md text-3xs font-medium border whitespace-nowrap ${
                    vaultFolderFilter === f.id
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-chrome-900 text-zinc-300 border-chrome-800'
                  }`}
                >
                  {f.full_path}
                </button>
              ))}
            </div>

            <div className="p-5 overflow-y-auto admin-scroller flex-1">
              {isLoadingVault ? (
                <div className="py-12 text-center text-xs text-zinc-400 flex items-center justify-center gap-2">
                  <RefreshCw className="w-4 h-4 animate-spin" /> Loading uploaded folders...
                </div>
              ) : filteredVaultAssets.length === 0 ? (
                <div className="py-12 text-center text-xs text-zinc-400 space-y-2">
                  <p>No photos found in this folder yet.</p>
                  <Link
                    href={`/media-studio?productId=${encodeURIComponent(productId)}`}
                    className="inline-flex items-center gap-1.5 text-emerald-500 font-medium hover:underline"
                  >
                    Drop photo folders in AI Media Studio <ExternalLink className="w-3.5 h-3.5" />
                  </Link>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {filteredVaultAssets.map((asset) => {
                    const alreadyAdded = mediaList.some((m) => m.url === asset.url)
                    return (
                      <button
                        key={asset.id}
                        type="button"
                        onClick={() => handleAttachFromVault(asset)}
                        className={`text-left rounded-md border overflow-hidden transition-all ${
                          alreadyAdded
                            ? 'border-emerald-500 ring-1 ring-emerald-500/40'
                            : 'border-chrome-800 hover:border-chrome-700'
                        }`}
                      >
                        <div className="relative aspect-[3/4] bg-chrome-950">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={asset.url} alt="" className="w-full h-full object-cover" />
                          {alreadyAdded && (
                            <span className="absolute top-1.5 right-1.5 rounded-full bg-emerald-600 text-white w-5 h-5 flex items-center justify-center">
                              <Check className="w-3 h-3" />
                            </span>
                          )}
                        </div>
                        <div className="p-2 text-3xs text-zinc-300 truncate bg-chrome-950">
                          {asset.original_filename || 'photo'}
                        </div>
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
