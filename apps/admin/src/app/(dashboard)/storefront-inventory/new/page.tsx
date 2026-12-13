'use client'

import React, { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import Image from 'next/image'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import * as z from 'zod'
import {
  ArrowLeft,
  ArrowRight,
  Plus,
  Trash2,
  UploadCloud,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Image as ImageIcon,
  Scissors,
  Layers,
  Tag,
} from 'lucide-react'
import { Button, Input } from '@repo/ui'
import { createBrowserClient } from '@repo/supabase/browser'
import {
  getCategories,
  createProductWithVariantsAndMedia,
  partitionCategoryTree,
  type Category,
} from '@repo/supabase/utils'
import { SizeMatrixInput, type SizeVariantItem } from '@/components/SizeMatrixInput'
import { CategorySubcategorySelector } from '@/components/CategorySubcategorySelector'
import { triggerStorefrontRevalidation } from '@/lib/revalidate'

// Apparel-Specific Zod Validation Schema
const variantSchema = z.object({
  size: z.string().min(1, 'Size is required'),
  sku: z.string().min(2, 'SKU is required'),
  stock: z.number().int().min(0, 'Stock cannot be negative'),
  price_override: z.number().optional().nullable(),
})

const apparelFormSchema = z.object({
  title: z.string().min(2, 'Garment title is required (e.g. Heavyweight Boxy Hoodie)'),
  category_id: z.string().min(1, 'Category is mandatory'),
  description: z.string().min(10, 'A provenance description of the garment is required'),
  price: z.number().positive('Retail price must be greater than zero'),
  compare_at_price: z.number().optional().nullable(),
  is_try_on_eligible: z.boolean(),
  material: z.string().min(2, 'Fabric & GSM specification required (e.g. 480 GSM French Terry)'),
  edition: z.string().min(2, 'Drop / Edition tag required (e.g. Drop 01 // Strict 150 Pieces)'),
  silhouette: z.string().optional(),
  care_instructions: z.string().optional(),
})

type ApparelFormData = z.infer<typeof apparelFormSchema>

export default function CreatorApparelProductStudio() {
  const router = useRouter()
  const [categories, setCategories] = useState<Category[]>([])
  const [isInitializing, setIsInitializing] = useState(true)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null)

  // Size Matrix State
  const [variants, setVariants] = useState<Array<{ size: string; sku: string; stock: number; price_override?: number | null }>>([
    { size: 'XS', sku: 'HD-BOX-BLK-XS', stock: 10, price_override: null },
    { size: 'S', sku: 'HD-BOX-BLK-S', stock: 25, price_override: null },
    { size: 'M', sku: 'HD-BOX-BLK-M', stock: 45, price_override: null },
    { size: 'L', sku: 'HD-BOX-BLK-L', stock: 25, price_override: null },
    { size: 'XL', sku: 'HD-BOX-BLK-XL', stock: 10, price_override: null },
  ])

  // Multi-Image Gallery State (up to 10 lookbook shots)
  const MAX_GALLERY_IMAGES = 10
  const [mediaGallery, setMediaGallery] = useState<
    Array<{ id: string; url: string; alt_text?: string; is_primary: boolean }>
  >([
    {
      id: 'media-init-1',
      url: 'https://images.unsplash.com/photo-1556905055-8f358a7a47b2?auto=format&fit=crop&w=1200&q=85',
      is_primary: true,
    },
    {
      id: 'media-init-2',
      url: '/images/prod3-front.jpg',
      is_primary: false,
    },
  ])
  const [manualImageUrlInput, setManualImageUrlInput] = useState('')
  const [isUploadingImage, setIsUploadingImage] = useState(false)

  const {
    register,
    handleSubmit,
    setValue,
    watch,
    formState: { errors },
  } = useForm<ApparelFormData>({
    resolver: zodResolver(apparelFormSchema),
    defaultValues: {
      title: 'Heavyweight Boxy Hoodie',
      category_id: '',
      description:
        'Custom-milled 480 GSM loopback organic French Terry. Engineered with an exaggerated dropped shoulder, double-layered architectural hood, and concealed side-seam pockets. Mineral washed for a vintage drape.',
      price: 165,
      is_try_on_eligible: true,
      material: '480 GSM 100% Organic Cotton French Terry',
      edition: 'Drop 01 // Limited 150 Pieces',
      silhouette: 'Oversized Boxy Cut with Dropped Shoulders',
      care_instructions: 'Machine wash cold inside out with like colors. Hang dry in shade.',
    },
  })

  const watchedTitle = watch('title')
  const watchedPrice = watch('price')
  const watchedCategoryId = watch('category_id')

  // Load Normalized Category & Subcategory Tree
  useEffect(() => {
    async function loadTaxonomy() {
      try {
        let cats: Category[] = []
        const res = await fetch('/api/admin/categories', { cache: 'no-store' })
        if (res.ok) {
          const json = await res.json()
          if (json.success && Array.isArray(json.categories)) {
            cats = json.categories
          }
        }
        if (cats.length === 0) {
          const supabase = createBrowserClient()
          cats = await getCategories(supabase)
        }
        setCategories(cats)
        const { parents } = partitionCategoryTree(cats)
        const defaultId = parents[0]?.id || cats[0]?.id || ''
        if (defaultId) {
          setValue('category_id', defaultId)
        }
      } finally {
        setIsInitializing(false)
      }
    }
    loadTaxonomy()
  }, [setValue])

  // Batch Multi-Image Upload Handler via unified server endpoint (supports 5-10+ images)
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files
    if (!files || files.length === 0) return

    const remainingSlots = MAX_GALLERY_IMAGES - mediaGallery.length
    if (remainingSlots <= 0) {
      setFeedback({
        type: 'error',
        message: `Maximum ${MAX_GALLERY_IMAGES} gallery images allowed per garment.`,
      })
      e.target.value = ''
      return
    }

    const filesToUpload = Array.from(files).slice(0, remainingSlots)

    try {
      setIsUploadingImage(true)
      setFeedback(null)

      const uploadedUrls: string[] = []
      const errors: string[] = []

      for (const file of filesToUpload) {
        const formData = new FormData()
        formData.append('file', file)
        formData.append('folder', 'products')

        const res = await fetch('/api/admin/upload', {
          method: 'POST',
          body: formData,
        })
        const data = await res.json().catch(() => ({}))

        if (res.ok && data.success && data.publicUrl) {
          uploadedUrls.push(data.publicUrl)
        } else {
          errors.push(`${file.name}: ${data.error || 'Upload failed'}`)
        }
      }

      if (uploadedUrls.length > 0) {
        setMediaGallery((prev) => {
          const next = [
            ...prev,
            ...uploadedUrls.map((url, idx) => ({
              id: `media-${Date.now()}-${idx}`,
              url,
              is_primary: prev.length === 0 && idx === 0,
            })),
          ]
          return next.slice(0, MAX_GALLERY_IMAGES)
        })
      }

      if (errors.length > 0) {
        setFeedback({
          type: 'error',
          message: `Some uploads failed: ${errors.join(' | ')}`,
        })
      } else if (uploadedUrls.length > 0) {
        setFeedback({
          type: 'success',
          message: `Uploaded ${uploadedUrls.length} image(s) to gallery.`,
        })
      }
    } catch (err: any) {
      setFeedback({ type: 'error', message: `Image upload failed: ${err?.message || 'Network error'}` })
    } finally {
      setIsUploadingImage(false)
      e.target.value = ''
    }
  }

  const handleAddImageUrl = () => {
    const clean = manualImageUrlInput.trim()
    if (!clean) return
    if (mediaGallery.length >= MAX_GALLERY_IMAGES) {
      setFeedback({
        type: 'error',
        message: `Maximum ${MAX_GALLERY_IMAGES} images allowed per garment.`,
      })
      return
    }
    setMediaGallery((prev) => [
      ...prev,
      {
        id: `media-url-${Date.now()}`,
        url: clean,
        is_primary: prev.length === 0,
      },
    ])
    setManualImageUrlInput('')
  }

  const handleSetPrimaryMedia = (id: string) => {
    setMediaGallery((prev) => {
      const target = prev.find((m) => m.id === id)
      if (!target) return prev
      const rest = prev.filter((m) => m.id !== id).map((m) => ({ ...m, is_primary: false }))
      return [{ ...target, is_primary: true }, ...rest]
    })
  }

  const handleMoveMedia = (index: number, direction: -1 | 1) => {
    setMediaGallery((prev) => {
      const nextIdx = index + direction
      if (nextIdx < 0 || nextIdx >= prev.length) return prev
      const copy = [...prev]
      const temp = copy[index]!
      copy[index] = copy[nextIdx]!
      copy[nextIdx] = temp
      return copy.map((m, i) => ({ ...m, is_primary: i === 0 }))
    })
  }

  const handleRemoveMedia = (id: string) => {
    setMediaGallery((prev) => {
      const filtered = prev.filter((m) => m.id !== id)
      return filtered.map((m, i) => ({
        ...m,
        is_primary: i === 0 ? true : m.is_primary && i === 0,
      }))
    })
  }

  // Submit Handler
  const onSubmit = async (data: ApparelFormData) => {
    if (variants.length === 0) {
      setFeedback({ type: 'error', message: 'You must allocate stock to at least one size variant.' })
      return
    }
    if (mediaGallery.length === 0) {
      setFeedback({ type: 'error', message: 'Please add at least one product image.' })
      return
    }

    try {
      setIsSubmitting(true)
      setFeedback(null)
      const supabase = createBrowserClient()
      const primaryItem = mediaGallery.find((m) => m.is_primary) || mediaGallery[0]!

      const payload = {
        title: data.title,
        category_id: data.category_id,
        description: data.description,
        price: data.price,
        compare_at_price: data.compare_at_price,
        is_published: true,
        inbound_status: 'published',
        is_try_on_eligible: data.is_try_on_eligible,
        material: data.material,
        edition: data.edition,
        image_url: primaryItem.url,
        variants: variants,
        media: mediaGallery.map((m, idx) => ({
          url: m.url,
          alt_text: m.alt_text || data.title,
          is_primary: idx === 0 || m.id === primaryItem.id,
          display_order: idx,
        })),
      }

      const res = await createProductWithVariantsAndMedia(supabase, payload)

      if (!res.success) {
        setFeedback({ type: 'error', message: res.error || 'Failed to save product in database.' })
        return
      }

      setFeedback({
        type: 'success',
        message: 'Garment successfully published to catalog with all size variant units allocated!',
      })

      // ISR revalidation to live Storefront
      try {
        await triggerStorefrontRevalidation({ tag: 'products', path: '/' })
      } catch (e) {
        // revalidation error non-blocking
      }

      setTimeout(() => {
        router.push('/storefront-inventory')
      }, 1500)
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Submission error.' })
    } finally {
      setIsSubmitting(false)
    }
  }

  const totalBatchUnits = variants.reduce((sum, v) => sum + (Number(v.stock) || 0), 0)

  return (
    <div className="max-w-5xl mx-auto space-y-10 pb-20">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-chrome-800">
        <div>
          <Link
            href="/storefront-inventory"
            className="inline-flex items-center gap-1.5 text-xs text-neutral-400 hover:text-white transition-colors mb-2"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Storefront Inventory
          </Link>
          <h1 className="text-2xl sm:text-3xl font-light text-white tracking-tight uppercase">
            New Garment Specification
          </h1>
          <p className="text-xs text-neutral-400 mt-1">
            Engineered exclusively for clothing creators. Define fabric, cut, and exact units per size.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <Link href="/storefront-inventory">
            <Button variant="outline" size="sm" className="bg-chrome-850 hover:bg-chrome-800 text-foreground border-chrome-750 text-xs">
              Cancel
            </Button>
          </Link>
          <Button
            onClick={handleSubmit(onSubmit)}
            disabled={isSubmitting || isInitializing}
            className="bg-[#166534] hover:bg-[#14532d] text-white font-semibold text-xs border-none flex items-center gap-2"
          >
            {isSubmitting ? (
              <>
                <RefreshCw className="w-3.5 h-3.5 animate-spin" /> Publishing Garment...
              </>
            ) : (
              <>
                <Sparkles className="w-3.5 h-3.5" /> Publish to Storefront
              </>
            )}
          </Button>
        </div>
      </div>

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

      <form onSubmit={handleSubmit(onSubmit)} className="space-y-10">
        {/* SECTION 1: Garment Fundamentals */}
        <section className="bg-chrome-900 border border-chrome-800 p-6 sm:p-8 space-y-6">
          <div className="flex items-center gap-2 pb-4 border-b border-chrome-800">
            <Scissors className="w-4 h-4 text-[#166534]" />
            <h2 className="text-xs uppercase tracking-wider font-semibold text-white">
              Garment Identity & Classification
            </h2>
          </div>

          <div className="space-y-2">
            <label className="text-xs uppercase text-neutral-300 font-medium block">
              Garment Title <span className="text-[#166534]">*</span>
            </label>
            <Input
              {...register('title')}
              placeholder="e.g. Heavyweight Boxy Hoodie"
              className="bg-chrome-950 border-chrome-750 text-white text-xs h-10"
            />
            {errors.title && <p className="text-[11px] text-rose-400">{errors.title.message}</p>}
          </div>

          <div className="space-y-2">
            <CategorySubcategorySelector
              categories={categories}
              value={watchedCategoryId}
              onChange={(effectiveId) =>
                setValue('category_id', effectiveId, { shouldValidate: true, shouldDirty: true })
              }
              onCategoryCreated={(created) =>
                setCategories((prev) =>
                  prev.some((c) => c.id === created.id) ? prev : [...prev, created]
                )
              }
            />
            {errors.category_id && (
              <p className="text-[11px] text-rose-400">{errors.category_id.message}</p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-6">
            <div className="space-y-2">
              <label className="text-xs uppercase text-neutral-300 font-medium block">
                Selling Price (INR) <span className="text-[#166534]">*</span>
              </label>
              <div className="relative">
                <span className="absolute left-3 top-2.5 text-xs text-neutral-500 font-mono">₹</span>
                <Input
                  type="number"
                  step="0.01"
                  {...register('price', { valueAsNumber: true })}
                  placeholder="12345.00"
                  className="bg-chrome-950 border-chrome-750 text-white text-xs h-10 pl-7"
                />
              </div>
              {errors.price && <p className="text-[11px] text-rose-400">{errors.price.message}</p>}
              <span className="text-[10px] text-neutral-500 font-sans block">Active price shoppers pay</span>
            </div>

            <div className="space-y-2">
              <label className="text-xs uppercase text-neutral-300 font-medium block">
                Listing Price / MRP (Compare-At)
              </label>
              <div className="relative">
                <span className="absolute left-3 top-2.5 text-xs text-neutral-500 font-mono">₹</span>
                <Input
                  type="number"
                  step="0.01"
                  {...register('compare_at_price', { valueAsNumber: true })}
                  placeholder="e.g. 15000"
                  className="bg-chrome-950 border-chrome-750 text-white text-xs h-10 pl-7"
                />
              </div>
              <span className="text-[10px] text-neutral-500 font-sans block">
                Crossed-out MRP shown with strikethrough when &gt; Selling Price
              </span>
            </div>

            <div className="space-y-2">
              <label className="text-xs uppercase text-neutral-300 font-medium block">
                Drop / Edition Tag <span className="text-[#166534]">*</span>
              </label>
              <Input
                {...register('edition')}
                placeholder="e.g. Drop 01 // Limited 150 Pieces"
                className="bg-chrome-950 border-chrome-750 text-white text-xs h-10"
              />
              {errors.edition && (
                <p className="text-[11px] text-rose-400">{errors.edition.message}</p>
              )}
            </div>
          </div>

          {/* Bolt 45-Min Doorstep Try-On Service Eligibility */}
          <div className="flex items-center justify-between p-4 bg-chrome-950/80 border border-chrome-750 rounded">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-full bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-500 font-bold text-sm">
                ⚡
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <label htmlFor="is_try_on_eligible" className="text-xs font-semibold text-white uppercase cursor-pointer">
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
              id="is_try_on_eligible"
              type="checkbox"
              {...register('is_try_on_eligible')}
              className="w-4 h-4 rounded border-chrome-700 bg-chrome-900 text-[#166534] focus:ring-[#166534] cursor-pointer"
            />
          </div>

          <div className="space-y-2">
            <label className="text-xs uppercase text-neutral-300 font-medium block">
              Provenance & Design Narrative <span className="text-[#166534]">*</span>
            </label>
            <textarea
              {...register('description')}
              rows={3}
              placeholder="Describe the silhouette drape, wash technique, and inspiration..."
              className="w-full p-3 bg-chrome-950 border border-chrome-750 text-white text-xs focus:outline-none focus:border-[#166534]"
            />
            {errors.description && (
              <p className="text-[11px] text-rose-400">{errors.description.message}</p>
            )}
          </div>
        </section>

        {/* SECTION 2: Fabric Lab & Technical Specifications */}
        <section className="bg-chrome-900 border border-chrome-800 p-6 sm:p-8 space-y-6">
          <div className="flex items-center gap-2 pb-4 border-b border-chrome-800">
            <Tag className="w-4 h-4 text-[#166534]" />
            <h2 className="text-xs uppercase tracking-wider font-semibold text-white">
              Fabric Lab & Materiality
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
            <div className="space-y-2">
              <label className="text-xs uppercase text-neutral-300 font-medium block">
                Fabric Composition & GSM Weight <span className="text-[#166534]">*</span>
              </label>
              <Input
                {...register('material')}
                placeholder="e.g. 480 GSM 100% Organic Cotton French Terry"
                className="bg-chrome-950 border-chrome-750 text-white text-xs h-10"
              />
              {errors.material && (
                <p className="text-[11px] text-rose-400">{errors.material.message}</p>
              )}
            </div>

            <div className="space-y-2">
              <label className="text-xs uppercase text-neutral-300 font-medium block">
                Cut & Silhouette Architecture
              </label>
              <Input
                {...register('silhouette')}
                placeholder="e.g. Oversized Boxy Cut with Dropped Shoulders"
                className="bg-chrome-950 border-chrome-750 text-white text-xs h-10"
              />
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-xs uppercase text-neutral-300 font-medium block">
              Care & Laundering Instructions
            </label>
            <Input
              {...register('care_instructions')}
              placeholder="e.g. Machine wash cold inside out, hang dry in shade"
              className="bg-chrome-950 border-chrome-750 text-white text-xs h-10"
            />
          </div>
        </section>

        {/* SECTION 3: Industry-Standard Size Matrix & Unit Allocation */}
        <section className="space-y-3">
          <SizeMatrixInput
            productTitle={watchedTitle || 'GARMENT'}
            basePrice={watchedPrice || 100}
            onChange={(updatedVariants) => setVariants(updatedVariants)}
          />
        </section>

        {/* SECTION 4: Multi-Image Lookbook & Media Gallery (Up to 10 Images) */}
        <section className="bg-chrome-900 border border-chrome-800 p-6 sm:p-8 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-chrome-800">
            <div className="flex items-center gap-2">
              <ImageIcon className="w-4 h-4 text-[#166534]" />
              <div>
                <h2 className="text-xs uppercase tracking-wider font-semibold text-white">
                  Lookbook Imagery &amp; Multi-Image Gallery ({mediaGallery.length}/{MAX_GALLERY_IMAGES})
                </h2>
                <p className="text-[11px] text-neutral-400 mt-0.5">
                  Image #1 is the Primary Front card cover; Image #2 is the hover cross-fade shot. Upload up to {MAX_GALLERY_IMAGES} PDP gallery angles.
                </p>
              </div>
            </div>

            <label
              className={`inline-flex items-center gap-1.5 px-3 py-2 bg-[#166534] hover:bg-[#14532d] text-white text-xs font-semibold cursor-pointer transition-colors ${
                mediaGallery.length >= MAX_GALLERY_IMAGES || isUploadingImage
                  ? 'opacity-50 pointer-events-none'
                  : ''
              }`}
            >
              <UploadCloud className="w-3.5 h-3.5" />
              <span>{isUploadingImage ? 'Uploading Batch...' : 'Upload Multiple Images'}</span>
              <input
                type="file"
                multiple
                accept="image/*"
                onChange={handleFileUpload}
                className="hidden"
                disabled={isUploadingImage || mediaGallery.length >= MAX_GALLERY_IMAGES}
              />
            </label>
          </div>

          {/* Add Image URL Control */}
          <div className="flex flex-col sm:flex-row gap-2">
            <Input
              type="text"
              value={manualImageUrlInput}
              onChange={(e) => setManualImageUrlInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  handleAddImageUrl()
                }
              }}
              placeholder="Paste image URL (https://... or /images/...) and click Add to Gallery"
              className="flex-1 bg-chrome-950 border-chrome-750 text-foreground text-xs h-10"
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleAddImageUrl}
              disabled={mediaGallery.length >= MAX_GALLERY_IMAGES || !manualImageUrlInput.trim()}
              className="h-10 px-4 bg-chrome-850 hover:bg-chrome-800 border-chrome-750 text-xs text-white flex items-center gap-1.5 shrink-0"
            >
              <Plus className="w-3.5 h-3.5" /> Add URL
            </Button>
          </div>

          {/* Multi-Image Grid */}
          {mediaGallery.length > 0 ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3">
              {mediaGallery.map((item, idx) => {
                const isPrimary = idx === 0 || item.is_primary
                const isSecondary = idx === 1
                return (
                  <div
                    key={item.id}
                    className={`relative aspect-[3/4] bg-chrome-950 border overflow-hidden group ${
                      isPrimary ? 'border-emerald-500' : 'border-chrome-800'
                    }`}
                  >
                    <Image
                      src={item.url}
                      alt={`Lookbook view ${idx + 1}`}
                      fill
                      unoptimized
                      className="object-cover"
                      sizes="220px"
                    />

                    <span
                      className={`absolute top-1.5 left-1.5 text-[9px] uppercase font-bold px-1.5 py-0.5 ${
                        isPrimary
                          ? 'bg-emerald-600 text-white'
                          : isSecondary
                            ? 'bg-zinc-900/90 text-amber-300 border border-amber-500/40'
                            : 'bg-black/80 text-neutral-300 border border-neutral-700'
                      }`}
                    >
                      {isPrimary ? '01 · Primary' : isSecondary ? '02 · Hover' : `0${idx + 1}`}
                    </span>

                    <div className="absolute inset-0 bg-black/75 opacity-0 group-hover:opacity-100 transition-opacity flex flex-col justify-between p-2">
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => handleRemoveMedia(item.id)}
                          className="p-1 bg-rose-950/90 border border-rose-700 text-rose-300 hover:text-white"
                          title="Remove image"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="space-y-1.5">
                        {!isPrimary && (
                          <button
                            type="button"
                            onClick={() => handleSetPrimaryMedia(item.id)}
                            className="w-full py-1 bg-white text-black text-[10px] font-bold uppercase hover:bg-neutral-200"
                          >
                            Set Primary
                          </button>
                        )}
                        <div className="grid grid-cols-2 gap-1">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => handleMoveMedia(idx, -1)}
                            className="py-1 bg-chrome-900 border border-chrome-700 text-neutral-200 disabled:opacity-30 flex items-center justify-center"
                            title="Move earlier"
                          >
                            <ArrowLeft className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === mediaGallery.length - 1}
                            onClick={() => handleMoveMedia(idx, 1)}
                            className="py-1 bg-chrome-900 border border-chrome-700 text-neutral-200 disabled:opacity-30 flex items-center justify-center"
                            title="Move later"
                          >
                            <ArrowRight className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          ) : (
            <div className="py-10 border border-dashed border-chrome-750 text-center text-xs text-neutral-400">
              No images added yet. Upload files or paste image URLs above.
            </div>
          )}
        </section>

        {/* Bottom Actions Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 bg-slate-50 dark:bg-chrome-850 border border-slate-200 dark:border-chrome-750 rounded-sm">
          <div className="text-xs text-muted-foreground">
            Total Batch Allocation:{' '}
            <span className="font-bold text-foreground text-sm">
              {totalBatchUnits} Units Across {variants.length} Sizes
            </span>
          </div>

          <div className="flex items-center gap-3">
            <Link href="/storefront-inventory">
              <Button variant="outline" size="sm" className="bg-white dark:bg-chrome-850 border-slate-200 dark:border-chrome-750 text-xs text-foreground">
                Cancel
              </Button>
            </Link>
            <Button
              type="submit"
              disabled={isSubmitting || isInitializing}
              className="bg-[#166534] hover:bg-[#14532d] text-white font-semibold text-xs border-none flex items-center gap-2"
            >
              {isSubmitting ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" /> Publishing...
                </>
              ) : (
                <>
                  <Sparkles className="w-3.5 h-3.5" /> Publish Garment
                </>
              )}
            </Button>
          </div>
        </div>
      </form>
    </div>
  )
}
