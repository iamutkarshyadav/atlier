'use client'

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import {
  Folder,
  FolderPlus,
  FolderOpen,
  UploadCloud,
  Sparkles,
  Image as ImageIcon,
  CheckCircle2,
  AlertCircle,
  Search,
  Trash2,
  ExternalLink,
  RefreshCw,
  Wand2,
  FileText,
  X,
  Check,
  Maximize2,
  Layers,
  Clock,
  ShieldCheck,
  Send,
  Link2,
} from 'lucide-react'
import { Button } from '@repo/ui'
import { STUDIO_PHOTO_PRESETS } from '@/lib/ai/presets'
import type { AiCopyOutput, AiRuntimeStatus } from '@/lib/ai/types'

interface MediaFolder {
  id: string
  parent_id: string | null
  name: string
  full_path: string
  created_at: string
}

interface MediaAsset {
  id: string
  folder_id: string | null
  asset_kind: 'raw_sample' | 'ai_generated'
  url: string
  storage_path: string
  bucket: string
  original_filename: string | null
  mime_type: string | null
  file_size_bytes: number | null
  product_id: string | null
  variant_id: string | null
  is_approved_for_storefront: boolean
  promoted_media_id: string | null
  source_asset_ids?: string[]
  tags?: string[]
  notes?: string | null
  created_at: string
  product?: { id: string; title: string; is_published?: boolean; price?: number } | null
  folder?: { id: string; name: string; full_path: string } | null
}

interface ProductOption {
  id: string
  title: string
  is_published?: boolean
  price?: number
  material?: string | null
  description?: string | null
  edition?: string | null
  image_url?: string | null
  variants?: Array<{ id: string; sku: string; hsn_code?: string | null }>
}

interface AiJob {
  id: string
  job_type: 'copywriting' | 'studio_image'
  status: string
  provider: string
  model_name: string | null
  preset_id: string | null
  estimated_cost_usd: number
  tokens_used: number
  duration_ms: number
  created_at: string
  product?: { id: string; title: string } | null
}

interface UploadQueueItem {
  id: string
  name: string
  relativePath: string
  status: 'pending' | 'uploading' | 'done' | 'skipped' | 'error'
  error?: string
}

const IMAGE_EXT_RE = /\.(jpe?g|png|webp|avif|gif)$/i

async function computeSha256Hex(file: File): Promise<string | null> {
  try {
    if (typeof crypto === 'undefined' || !crypto.subtle) return null
    const buf = await file.arrayBuffer()
    const hash = await crypto.subtle.digest('SHA-256', buf)
    return Array.from(new Uint8Array(hash))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
  } catch {
    return null
  }
}

async function readDroppedEntries(
  items: DataTransferItemList
): Promise<Array<{ file: File; folderPath: string }>> {
  const results: Array<{ file: File; folderPath: string }> = []

  async function traverseEntry(entry: any, prefix: string): Promise<void> {
    if (!entry) return
    if (entry.isFile) {
      await new Promise<void>((resolve) => {
        entry.file(
          (file: File) => {
            if (file.type.startsWith('image/') || IMAGE_EXT_RE.test(file.name)) {
              results.push({ file, folderPath: prefix })
            }
            resolve()
          },
          () => resolve()
        )
      })
      return
    }
    if (entry.isDirectory) {
      const reader = entry.createReader()
      const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name
      const readAll = async (): Promise<void> => {
        await new Promise<void>((resolve) => {
          reader.readEntries(
            async (entries: any[]) => {
              if (!entries || entries.length === 0) {
                resolve()
                return
              }
              for (const child of entries) {
                await traverseEntry(child, nextPrefix)
              }
              await readAll()
              resolve()
            },
            () => resolve()
          )
        })
      }
      await readAll()
    }
  }

  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    const entry = (item as any)?.webkitGetAsEntry?.()
    if (entry) {
      await traverseEntry(entry, '')
    } else {
      const file = item?.getAsFile()
      if (file && (file.type.startsWith('image/') || IMAGE_EXT_RE.test(file.name))) {
        results.push({ file, folderPath: '' })
      }
    }
  }

  return results
}

export default function AiMediaStudioPage() {
  return (
    <Suspense
      fallback={
        <div className="p-8 text-xs font-mono text-zinc-400">Loading AI Media Studio...</div>
      }
    >
      <AiMediaStudioContent />
    </Suspense>
  )
}

function AiMediaStudioContent() {
  const searchParams = useSearchParams()
  const initialProductId = searchParams?.get('productId') || ''

  // Core data
  const [folders, setFolders] = useState<MediaFolder[]>([])
  const [assets, setAssets] = useState<MediaAsset[]>([])
  const [products, setProducts] = useState<ProductOption[]>([])
  const [jobs, setJobs] = useState<AiJob[]>([])
  const [runtime, setRuntime] = useState<AiRuntimeStatus | null>(null)
  const [todayJobCount, setTodayJobCount] = useState(0)
  const [migrationPending, setMigrationPending] = useState(false)

  // View & filters
  const [selectedFolderId, setSelectedFolderId] = useState<string>('ALL')
  const [assetFilter, setAssetFilter] = useState<
    'all' | 'unassigned' | 'assigned' | 'raw_sample' | 'ai_generated'
  >('all')
  const [assetSearch, setAssetSearch] = useState('')
  const [productSearch, setProductSearch] = useState('')
  const [selectedAssetIds, setSelectedAssetIds] = useState<Set<string>>(new Set())
  const [selectedProductId, setSelectedProductId] = useState<string>(initialProductId)
  const [previewAsset, setPreviewAsset] = useState<MediaAsset | null>(null)

  // Folder creation
  const [newFolderName, setNewFolderName] = useState('')
  const [showNewFolderInput, setShowNewFolderInput] = useState(false)

  // Drag & Drop upload queue
  const [isDragging, setIsDragging] = useState(false)
  const [uploadQueue, setUploadQueue] = useState<UploadQueueItem[]>([])
  const folderInputRef = useRef<HTMLInputElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // AI Workbench
  const [aiTab, setAiTab] = useState<'copy' | 'photo' | 'jobs'>('copy')
  const [customCopyPrompt, setCustomCopyPrompt] = useState('')
  const [copyDraft, setCopyDraft] = useState<AiCopyOutput | null>(null)
  const [selectedPresetId, setSelectedPresetId] = useState<string>(STUDIO_PHOTO_PRESETS[0]!.id)
  const [aspectRatio, setAspectRatio] = useState<'3:4' | '4:5' | '1:1'>('3:4')
  const [customPhotoPrompt, setCustomPhotoPrompt] = useState('')
  const [latestGeneratedAsset, setLatestGeneratedAsset] = useState<MediaAsset | null>(null)

  // Status flags
  const [isLoading, setIsLoading] = useState(true)
  const [isGeneratingCopy, setIsGeneratingCopy] = useState(false)
  const [isGeneratingImage, setIsGeneratingImage] = useState(false)
  const [isApplyingCopy, setIsApplyingCopy] = useState(false)
  const [busyAssetId, setBusyAssetId] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null
  )

  const loadWorkspace = useCallback(async () => {
    setIsLoading(true)
    try {
      const sp = new URLSearchParams()
      if (selectedFolderId !== 'ALL') sp.set('folderId', selectedFolderId)
      if (assetFilter !== 'all') sp.set('filter', assetFilter)
      if (assetSearch.trim()) sp.set('search', assetSearch.trim())

      const [fRaw, aRaw, pRaw, jRaw] = await Promise.all([
        fetch('/api/admin/media-studio/folders', { cache: 'no-store' }),
        fetch(`/api/admin/media-studio/assets?${sp.toString()}`, { cache: 'no-store' }),
        fetch('/api/admin/storefront-inventory', { cache: 'no-store' }),
        fetch('/api/admin/media-studio/ai/jobs', { cache: 'no-store' }),
      ])

      const [fRes, aRes, pRes, jRes] = await Promise.all([
        fRaw.json().catch(() => ({})),
        aRaw.json().catch(() => ({})),
        pRaw.json().catch(() => ({})),
        jRaw.json().catch(() => ({})),
      ])

      setFolders(Array.isArray(fRes?.folders) ? fRes.folders : [])
      setAssets(Array.isArray(aRes?.assets) ? aRes.assets : [])
      setMigrationPending(Boolean(fRes?.migrationPending || aRes?.migrationPending))

      const prods: ProductOption[] = Array.isArray(pRes?.products) ? pRes.products : []
      setProducts(prods)
      setSelectedProductId((prev) => {
        if (prev && prods.some((p) => p.id === prev)) return prev
        if (initialProductId && prods.some((p) => p.id === initialProductId)) return initialProductId
        const unpublished = prods.find((p) => p.is_published === false)
        return unpublished?.id || prods[0]?.id || ''
      })

      setJobs(Array.isArray(jRes?.jobs) ? jRes.jobs : [])
      setRuntime(jRes?.runtime || null)
      setTodayJobCount(Number(jRes?.todayJobCount || 0))
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Failed to load Media Studio' })
    } finally {
      setIsLoading(false)
    }
  }, [selectedFolderId, assetFilter, assetSearch, initialProductId])

  useEffect(() => {
    loadWorkspace()
  }, [loadWorkspace])

  const selectedProduct = useMemo(
    () => products.find((p) => p.id === selectedProductId) || null,
    [products, selectedProductId]
  )

  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase()
    if (!q) return products
    return products.filter(
      (p) =>
        p.title.toLowerCase().includes(q) ||
        (p.variants || []).some((v) => v.sku?.toLowerCase().includes(q))
    )
  }, [products, productSearch])

  const productAssignedSamples = useMemo(
    () => assets.filter((a) => a.product_id === selectedProductId && a.asset_kind === 'raw_sample'),
    [assets, selectedProductId]
  )

  const toggleAssetSelect = (id: string) => {
    setSelectedAssetIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  // Recursive upload handler (chunks of 4 concurrent files + SHA-256 dedupe)
  const processUploadBatch = async (items: Array<{ file: File; folderPath: string }>) => {
    if (items.length === 0) return
    if (migrationPending) {
      setFeedback({
        type: 'error',
        message:
          'Apply packages/supabase/migrations/20261224_ai_media_studio.sql on Supabase first to enable folder & asset saving.',
      })
      return
    }

    setFeedback(null)
    const queueInit: UploadQueueItem[] = items.map((it, idx) => ({
      id: `${Date.now()}_${idx}`,
      name: it.file.name,
      relativePath: it.folderPath ? `${it.folderPath}/${it.file.name}` : it.file.name,
      status: 'pending',
    }))
    setUploadQueue(queueInit)

    const folderCache = new Map<string, string>()
    for (const f of folders) folderCache.set(f.full_path, f.id)

    const ensureFolderId = async (folderPath: string): Promise<string | null> => {
      const trimmed = folderPath.trim()
      if (!trimmed) {
        return selectedFolderId !== 'ALL' ? selectedFolderId : null
      }
      if (folderCache.has(trimmed)) return folderCache.get(trimmed)!

      const res = await fetch('/api/admin/media-studio/folders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ full_path: trimmed }),
      })
      const json = await res.json().catch(() => ({}))
      if (res.ok && json.folder?.id) {
        folderCache.set(trimmed, json.folder.id)
        return json.folder.id
      }
      return null
    }

    let uploaded = 0
    let skipped = 0
    let failed = 0

    const worker = async (startIdx: number) => {
      for (let i = startIdx; i < items.length; i += 4) {
        const current = items[i]!
        const qItem = queueInit[i]!
        setUploadQueue((prev) =>
          prev.map((q) => (q.id === qItem.id ? { ...q, status: 'uploading' } : q))
        )

        try {
          const folderId = await ensureFolderId(current.folderPath)
          const sha = await computeSha256Hex(current.file)

          const fd = new FormData()
          fd.append('file', current.file)
          fd.append('folder', 'raw-samples')

          const upRes = await fetch('/api/admin/upload', { method: 'POST', body: fd })
          const upJson = await upRes.json().catch(() => ({}))
          if (!upRes.ok || !upJson.success || !upJson.publicUrl) {
            throw new Error(upJson.error || 'Upload failed')
          }

          const regRes = await fetch('/api/admin/media-studio/assets', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              folder_id: folderId,
              asset_kind: 'raw_sample',
              url: upJson.publicUrl,
              storage_path: upJson.path,
              bucket: upJson.bucket || 'product-media',
              original_filename: current.file.name,
              mime_type: current.file.type || 'image/jpeg',
              file_size_bytes: current.file.size,
              sha256_hash: sha,
            }),
          })
          const regJson = await regRes.json().catch(() => ({}))
          if (!regRes.ok || !regJson.success) {
            throw new Error(regJson.error || 'Failed to register asset')
          }

          if (regJson.deduplicated) {
            skipped++
            setUploadQueue((prev) =>
              prev.map((q) => (q.id === qItem.id ? { ...q, status: 'skipped' } : q))
            )
          } else {
            uploaded++
            setUploadQueue((prev) =>
              prev.map((q) => (q.id === qItem.id ? { ...q, status: 'done' } : q))
            )
          }
        } catch (err: any) {
          failed++
          setUploadQueue((prev) =>
            prev.map((q) =>
              q.id === qItem.id ? { ...q, status: 'error', error: err?.message } : q
            )
          )
        }
      }
    }

    await Promise.all([worker(0), worker(1), worker(2), worker(3)])
    setFeedback({
      type: failed > 0 && uploaded === 0 ? 'error' : 'success',
      message: `Upload finished: ${uploaded} added, ${skipped} duplicate(s) skipped${
        failed > 0 ? `, ${failed} failed` : ''
      }.`,
    })
    await loadWorkspace()
  }

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.stopPropagation()
    setIsDragging(false)
    if (!e.dataTransfer?.items) return
    const items = await readDroppedEntries(e.dataTransfer.items)
    if (items.length === 0) {
      setFeedback({ type: 'error', message: 'No supported image files found in the dropped item.' })
      return
    }
    await processUploadBatch(items)
  }

  const handleFolderPicker = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = Array.from(e.target.files || [])
    e.target.value = ''
    const items = fileList
      .filter((f) => f.type.startsWith('image/') || IMAGE_EXT_RE.test(f.name))
      .map((file) => {
        const rel = (file as any).webkitRelativePath || ''
        const folderPath = rel.includes('/') ? rel.split('/').slice(0, -1).join('/') : ''
        return { file, folderPath }
      })
    if (items.length > 0) await processUploadBatch(items)
  }

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newFolderName.trim()) return
    const base =
      selectedFolderId !== 'ALL'
        ? folders.find((f) => f.id === selectedFolderId)?.full_path || ''
        : ''
    const fullPath = base ? `${base}/${newFolderName.trim()}` : newFolderName.trim()
    const res = await fetch('/api/admin/media-studio/folders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ full_path: fullPath }),
    })
    const json = await res.json().catch(() => ({}))
    if (!res.ok || !json.success) {
      setFeedback({ type: 'error', message: json.error || 'Could not create folder' })
      return
    }
    setNewFolderName('')
    setShowNewFolderInput(false)
    await loadWorkspace()
  }

  const handleDeleteFolder = async (folder: MediaFolder) => {
    const res = await fetch(`/api/admin/media-studio/folders?id=${encodeURIComponent(folder.id)}`, {
      method: 'DELETE',
    })
    if (res.ok) {
      if (selectedFolderId === folder.id) setSelectedFolderId('ALL')
      await loadWorkspace()
    }
  }

  const handleAssignSelectedToProduct = async () => {
    if (selectedAssetIds.size === 0 || !selectedProductId) return
    const res = await fetch('/api/admin/media-studio/assets', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        assetIds: Array.from(selectedAssetIds),
        product_id: selectedProductId,
      }),
    })
    const json = await res.json().catch(() => ({}))
    if (!res.ok || !json.success) {
      setFeedback({ type: 'error', message: json.error || 'Failed to assign photos' })
      return
    }
    setFeedback({
      type: 'success',
      message: `Assigned ${selectedAssetIds.size} photo(s) to "${selectedProduct?.title || 'item'}".`,
    })
    setSelectedAssetIds(new Set())
    await loadWorkspace()
  }

  const handleDeleteAsset = async (assetId: string) => {
    setBusyAssetId(assetId)
    try {
      const res = await fetch(`/api/admin/media-studio/assets?id=${encodeURIComponent(assetId)}`, {
        method: 'DELETE',
      })
      if (res.ok) {
        setSelectedAssetIds((prev) => {
          const next = new Set(prev)
          next.delete(assetId)
          return next
        })
        await loadWorkspace()
      }
    } finally {
      setBusyAssetId(null)
    }
  }

  const handlePromoteAsset = async (asset: MediaAsset, setAsPrimary: boolean) => {
    const targetProductId = asset.product_id || selectedProductId
    if (!targetProductId) {
      setFeedback({ type: 'error', message: 'Select an inventory item first.' })
      return
    }
    setBusyAssetId(asset.id)
    setFeedback(null)
    try {
      const res = await fetch(`/api/admin/media-studio/assets/${asset.id}/promote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId: targetProductId,
          setAsPrimary,
          altText: copyDraft?.alt_text || selectedProduct?.title || undefined,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to add image to product')
      }
      setFeedback({
        type: 'success',
        message: setAsPrimary
          ? 'Approved and set as the primary storefront photo!'
          : 'Approved and added to the product gallery!',
      })
      await loadWorkspace()
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Promotion failed' })
    } finally {
      setBusyAssetId(null)
    }
  }

  const handleGenerateCopy = async () => {
    if (!selectedProductId) {
      setFeedback({ type: 'error', message: 'Select an inventory item first.' })
      return
    }
    setIsGeneratingCopy(true)
    setFeedback(null)
    try {
      const inputIds =
        selectedAssetIds.size > 0
          ? Array.from(selectedAssetIds)
          : productAssignedSamples.map((a) => a.id)

      const res = await fetch('/api/admin/media-studio/ai/generate-copy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId: selectedProductId,
          assetIds: inputIds,
          customInstructions: customCopyPrompt || undefined,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'AI copywriting failed')
      }
      setCopyDraft(json.copy)
      setFeedback({
        type: 'success',
        message: json.testMode
          ? `Draft copy generated in offline Test Mode using ${json.usedSampleCount} sample photo(s). Review & apply below.`
          : `Copy generated via ${json.provider} (${json.model}) in ${json.durationMs}ms!`,
      })
      await loadWorkspace()
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Copy generation failed' })
    } finally {
      setIsGeneratingCopy(false)
    }
  }

  const handleApplyCopyToProduct = async () => {
    if (!selectedProductId || !copyDraft) return
    setIsApplyingCopy(true)
    setFeedback(null)
    try {
      const res = await fetch(
        `/api/admin/storefront-inventory/${selectedProductId}/merchandise`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: copyDraft.title,
            description: copyDraft.description,
            material: copyDraft.material,
            edition: copyDraft.edition || undefined,
            hsn_code: copyDraft.suggested_hsn_code || undefined,
          }),
        }
      )
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to apply copy to product')
      }
      setFeedback({
        type: 'success',
        message: `Applied AI title, description, material & HSN code to "${copyDraft.title}".`,
      })
      await loadWorkspace()
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Failed to save AI copy' })
    } finally {
      setIsApplyingCopy(false)
    }
  }

  const handleGenerateStudioPhoto = async () => {
    if (!selectedProductId) {
      setFeedback({ type: 'error', message: 'Select an inventory item first.' })
      return
    }
    setIsGeneratingImage(true)
    setFeedback(null)
    try {
      const inputIds =
        selectedAssetIds.size > 0
          ? Array.from(selectedAssetIds)
          : productAssignedSamples.map((a) => a.id)

      const res = await fetch('/api/admin/media-studio/ai/generate-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId: selectedProductId,
          assetIds: inputIds,
          presetId: selectedPresetId,
          aspectRatio,
          customInstructions: customPhotoPrompt || undefined,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Studio photo generation failed')
      }
      if (json.asset) setLatestGeneratedAsset(json.asset)
      setFeedback({
        type: 'success',
        message: json.testMode
          ? 'Generated studio preview in offline Test Mode. Connect GEMINI_API_KEY & set AI_TEST_MODE=false for live photorealistic renders.'
          : `Studio photo generated via ${json.provider} (${json.model})! Review & approve to publish.`,
      })
      await loadWorkspace()
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Photo generation failed' })
    } finally {
      setIsGeneratingImage(false)
    }
  }

  return (
    <div className="space-y-4 pb-16">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-chrome-800 pb-3">
        <div>
          <h1 className="text-base font-bold text-zinc-100 flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-emerald-400" />
            <span>AI Media Studio &amp; Folder Vault</span>
            {runtime && (
              <span
                className={`text-3xs uppercase px-2 py-0.5 border font-semibold ${
                  runtime.testMode
                    ? 'bg-amber-950/50 text-amber-300 border-amber-700/70'
                    : 'bg-emerald-950/50 text-emerald-300 border-emerald-700/70'
                }`}
              >
                {runtime.testMode
                  ? 'Test Mode (Zero Cost)'
                  : `${runtime.textProvider.toUpperCase()} Live`}
              </span>
            )}
          </h1>
          <p className="text-2xs text-zinc-400 mt-0.5">
            Drop entire folders of raw garment photos, assign them to inventory items, and generate studio photos &amp; product copy with AI.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={folderInputRef}
            type="file"
            multiple
            // @ts-expect-error webkitdirectory is supported in modern browsers
            webkitdirectory=""
            onChange={handleFolderPicker}
            className="hidden"
          />
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/*"
            onChange={handleFolderPicker}
            className="hidden"
          />
          <Button
            variant="terminal"
            size="sm"
            onClick={() => folderInputRef.current?.click()}
            className="px-3 py-1.5 text-2xs flex items-center gap-1.5"
          >
            <FolderOpen className="w-3.5 h-3.5" /> Drop / Pick Folder
          </Button>
          <Button
            variant="terminal"
            size="sm"
            onClick={() => fileInputRef.current?.click()}
            className="px-3 py-1.5 text-2xs flex items-center gap-1.5"
          >
            <UploadCloud className="w-3.5 h-3.5" /> Add Photos
          </Button>
          <Button
            variant="terminal"
            size="sm"
            onClick={loadWorkspace}
            isLoading={isLoading}
            className="px-2.5 py-1.5 text-2xs flex items-center gap-1"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </Button>
        </div>
      </div>

      {/* Migration Banner */}
      {migrationPending && (
        <div className="p-3 bg-amber-950/40 border border-amber-700/70 text-amber-200 text-xs flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <strong className="font-bold">Database migration pending:</strong> Apply{' '}
            <code className="px-1 py-0.5 bg-chrome-950 border border-chrome-800 text-2xs">
              packages/supabase/migrations/20261224_ai_media_studio.sql
            </code>{' '}
            in Supabase to persist folders, sample assets, and AI job history. (AI copy/image previews still run cleanly in Test Mode once a product is selected.)
          </div>
        </div>
      )}

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`p-3 border text-xs flex items-center justify-between gap-2 ${
            feedback.type === 'success'
              ? 'bg-emerald-950/40 border-emerald-700/70 text-emerald-200'
              : 'bg-rose-950/40 border-rose-700/70 text-rose-200'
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
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 3-Pane Studio Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* LEFT PANE: Folder Vault Tree */}
        <aside className="xl:col-span-2 bg-chrome-900 border border-chrome-800 p-3 space-y-3">
          <div className="flex items-center justify-between border-b border-chrome-800 pb-2">
            <span className="text-3xs font-bold uppercase tracking-wider text-zinc-400">
              Folder Vault
            </span>
            <button
              type="button"
              onClick={() => setShowNewFolderInput((v) => !v)}
              className="p-1 text-zinc-400 hover:text-zinc-100"
              title="New Folder"
            >
              <FolderPlus className="w-3.5 h-3.5" />
            </button>
          </div>

          {showNewFolderInput && (
            <form onSubmit={handleCreateFolder} className="flex gap-1">
              <input
                type="text"
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                placeholder="Folder name..."
                className="flex-1 min-w-0 bg-chrome-950 border border-chrome-800 px-2 py-1 text-2xs text-zinc-100"
              />
              <button
                type="submit"
                className="px-2 py-1 bg-emerald-500 text-zinc-950 text-3xs font-bold"
              >
                Add
              </button>
            </form>
          )}

          {/* Smart Views */}
          <div className="space-y-0.5">
            {(
              [
                { id: 'all', label: 'All Assets' },
                { id: 'unassigned', label: 'Unassigned' },
                { id: 'assigned', label: 'Assigned' },
                { id: 'raw_sample', label: 'Raw Samples' },
                { id: 'ai_generated', label: 'AI Studio Outputs' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => {
                  setAssetFilter(f.id)
                  setSelectedFolderId('ALL')
                }}
                className={`w-full text-left px-2 py-1.5 text-2xs transition-colors flex items-center justify-between ${
                  assetFilter === f.id && selectedFolderId === 'ALL'
                    ? 'bg-chrome-850 text-emerald-400 font-semibold border-l-2 border-emerald-500'
                    : 'text-zinc-400 hover:bg-chrome-850 hover:text-zinc-100 border-l-2 border-transparent'
                }`}
              >
                <span>{f.label}</span>
              </button>
            ))}
          </div>

          {/* Folder List */}
          <div className="pt-2 border-t border-chrome-800 space-y-1 max-h-80 overflow-y-auto sidebar-scroller">
            <div className="text-3xs uppercase font-bold text-zinc-500 px-2">Dropped Folders</div>
            {folders.length === 0 ? (
              <p className="text-3xs text-zinc-500 px-2 py-2">
                No folders yet. Drag a folder of photos into the grid!
              </p>
            ) : (
              folders.map((folder) => (
                <div
                  key={folder.id}
                  className={`group flex items-center justify-between px-2 py-1.5 text-2xs transition-colors ${
                    selectedFolderId === folder.id
                      ? 'bg-chrome-850 text-zinc-100 font-semibold border-l-2 border-cyan-500'
                      : 'text-zinc-400 hover:bg-chrome-850 hover:text-zinc-100 border-l-2 border-transparent'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedFolderId(folder.id)}
                    className="flex items-center gap-1.5 min-w-0 flex-1 text-left"
                    title={folder.full_path}
                  >
                    <Folder className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <span className="truncate">{folder.full_path}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteFolder(folder)}
                    className="opacity-0 group-hover:opacity-100 text-rose-400 p-0.5"
                    title="Delete folder"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))
            )}
          </div>
        </aside>

        {/* CENTER PANE: Drag-and-Drop Asset Grid */}
        <section
          onDragOver={(e) => {
            e.preventDefault()
            setIsDragging(true)
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className={`xl:col-span-6 bg-chrome-900 border transition-colors p-4 space-y-3 min-h-[540px] relative ${
            isDragging ? 'border-emerald-500 bg-emerald-950/15 ring-2 ring-emerald-500/40' : 'border-chrome-800'
          }`}
        >
          {/* Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-chrome-800 pb-3">
            <div className="relative flex-1 min-w-[180px]">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={assetSearch}
                onChange={(e) => setAssetSearch(e.target.value)}
                placeholder="Search filenames, folders, SKU..."
                className="w-full bg-chrome-950 border border-chrome-800 pl-8 pr-3 py-1.5 text-2xs text-zinc-100"
              />
            </div>

            {selectedAssetIds.size > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-2xs text-emerald-400 font-semibold">
                  {selectedAssetIds.size} selected
                </span>
                <button
                  type="button"
                  onClick={handleAssignSelectedToProduct}
                  disabled={!selectedProductId}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-2xs font-semibold bg-emerald-500 hover:bg-emerald-400 text-zinc-950 disabled:opacity-50"
                >
                  <Link2 className="w-3 h-3" />
                  Assign to Selected Item
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedAssetIds(new Set())}
                  className="px-2 py-1.5 text-2xs bg-chrome-950 border border-chrome-800 text-zinc-400"
                >
                  Clear
                </button>
              </div>
            )}
          </div>

          {/* Upload Queue Progress */}
          {uploadQueue.length > 0 && (
            <div className="p-2.5 bg-chrome-950 border border-chrome-800 space-y-1.5">
              <div className="flex items-center justify-between text-3xs font-bold uppercase text-zinc-300">
                <span>
                  Upload Queue ({uploadQueue.filter((q) => q.status === 'done' || q.status === 'skipped').length}/{uploadQueue.length})
                </span>
                <button
                  type="button"
                  onClick={() => setUploadQueue([])}
                  className="text-zinc-500 hover:text-zinc-200"
                >
                  Dismiss
                </button>
              </div>
              <div className="max-h-24 overflow-y-auto space-y-0.5 text-3xs">
                {uploadQueue.slice(0, 12).map((q) => (
                  <div key={q.id} className="flex justify-between gap-2 text-zinc-400">
                    <span className="truncate">{q.relativePath}</span>
                    <span
                      className={
                        q.status === 'done'
                          ? 'text-emerald-400'
                          : q.status === 'error'
                            ? 'text-rose-400'
                            : q.status === 'skipped'
                              ? 'text-amber-400'
                              : 'text-cyan-400'
                      }
                    >
                      {q.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Drag Drop Empty State */}
          {assets.length === 0 ? (
            <div className="py-16 px-6 border-2 border-dashed border-chrome-750 bg-chrome-950/60 text-center space-y-3">
              <UploadCloud className="w-10 h-10 text-emerald-400 mx-auto" />
              <div className="space-y-1">
                <p className="text-sm font-bold text-zinc-100">
                  Drag &amp; Drop an Entire Photo Folder Here
                </p>
                <p className="text-xs text-zinc-400 max-w-md mx-auto">
                  Nested folders are recreated automatically. Duplicate images are skipped with SHA-256 checks. JPEG, PNG, WebP &amp; AVIF supported (up to 10 MB each).
                </p>
              </div>
              <div className="flex justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => folderInputRef.current?.click()}
                  className="px-3.5 py-2 text-xs font-semibold bg-zinc-100 hover:bg-white text-zinc-950"
                >
                  Choose Folder from PC
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {assets.map((asset) => {
                const isSelected = selectedAssetIds.has(asset.id)
                return (
                  <div
                    key={asset.id}
                    className={`group bg-chrome-950 border overflow-hidden flex flex-col transition-all ${
                      isSelected ? 'border-emerald-500 ring-2 ring-emerald-500/40' : 'border-chrome-800 hover:border-chrome-700'
                    }`}
                  >
                    <div
                      className="relative aspect-[3/4] cursor-pointer bg-chrome-900 overflow-hidden"
                      onClick={() => toggleAssetSelect(asset.id)}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={asset.url}
                        alt={asset.original_filename || 'Sample'}
                        className="w-full h-full object-cover"
                      />
                      <span
                        className={`absolute top-1.5 left-1.5 text-3xs px-1.5 py-0.5 border font-bold uppercase ${
                          asset.asset_kind === 'ai_generated'
                            ? 'bg-emerald-950/80 text-emerald-300 border-emerald-600'
                            : 'bg-chrome-950/85 text-zinc-200 border-chrome-700'
                        }`}
                      >
                        {asset.asset_kind === 'ai_generated' ? 'AI Studio' : 'Sample'}
                      </span>

                      <span
                        className={`absolute top-1.5 right-1.5 w-5 h-5 border flex items-center justify-center ${
                          isSelected
                            ? 'bg-emerald-500 border-emerald-400 text-zinc-950'
                            : 'bg-chrome-950/75 border-chrome-700 text-transparent group-hover:text-zinc-400'
                        }`}
                      >
                        <Check className="w-3.5 h-3.5" />
                      </span>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          setPreviewAsset(asset)
                        }}
                        className="absolute bottom-1.5 right-1.5 p-1 bg-chrome-950/80 border border-chrome-700 text-zinc-200 opacity-0 group-hover:opacity-100"
                        title="Fullscreen preview"
                      >
                        <Maximize2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="p-2 space-y-1.5 flex-1 flex flex-col justify-between">
                      <div>
                        <div className="text-3xs font-semibold text-zinc-200 truncate">
                          {asset.original_filename || 'image'}
                        </div>
                        <div className="text-3xs text-zinc-400 truncate">
                          {asset.product?.title ? `→ ${asset.product.title}` : 'Unassigned'}
                        </div>
                      </div>

                      <div className="flex items-center gap-1 pt-1">
                        <button
                          type="button"
                          disabled={busyAssetId === asset.id}
                          onClick={() => handlePromoteAsset(asset, false)}
                          className="flex-1 py-1 px-1.5 text-3xs bg-chrome-900 hover:bg-emerald-950/50 border border-chrome-750 text-zinc-200"
                          title="Add to product gallery"
                        >
                          {asset.is_approved_for_storefront ? 'Added ✓' : 'Add to PDP'}
                        </button>
                        <button
                          type="button"
                          disabled={busyAssetId === asset.id}
                          onClick={() => handleDeleteAsset(asset.id)}
                          className="p-1 text-rose-400 hover:bg-rose-950/40 border border-chrome-800"
                          title="Delete asset"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          {isDragging && (
            <div className="absolute inset-0 bg-emerald-950/50 backdrop-blur-[1px] flex items-center justify-center pointer-events-none border-2 border-emerald-400">
              <div className="px-5 py-3 bg-chrome-900 border border-emerald-500 text-sm font-bold text-emerald-300 flex items-center gap-2">
                <UploadCloud className="w-5 h-5" /> Drop folder or photos to upload!
              </div>
            </div>
          )}
        </section>

        {/* RIGHT PANE: Item & AI Workbench */}
        <aside className="xl:col-span-4 bg-chrome-900 border border-chrome-800 divide-y divide-chrome-800 xl:sticky xl:top-4">
          {/* Inventory Item Selector */}
          <div className="p-4 space-y-2.5 bg-chrome-950">
            <div className="flex items-center justify-between">
              <span className="text-3xs font-bold uppercase tracking-wider text-zinc-400">
                Target Inventory Item
              </span>
              {selectedProduct && (
                <Link
                  href={`/storefront-inventory/${selectedProduct.id}`}
                  className="text-3xs text-cyan-400 hover:underline inline-flex items-center gap-1"
                >
                  Open Item <ExternalLink className="w-3 h-3" />
                </Link>
              )}
            </div>

            <input
              type="text"
              value={productSearch}
              onChange={(e) => setProductSearch(e.target.value)}
              placeholder="Filter items by name or SKU..."
              className="w-full bg-chrome-900 border border-chrome-800 px-2.5 py-1.5 text-2xs text-zinc-100"
            />
            <select
              value={selectedProductId}
              onChange={(e) => setSelectedProductId(e.target.value)}
              className="w-full bg-chrome-900 border border-chrome-800 px-2.5 py-2 text-2xs text-zinc-100"
            >
              {filteredProducts.length === 0 ? (
                <option value="">No inventory items yet</option>
              ) : (
                filteredProducts.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.is_published === false ? '[DRAFT] ' : '[LIVE] '}
                    {p.title}
                  </option>
                ))
              )}
            </select>

            <div className="text-3xs text-zinc-400">
              AI inputs:{' '}
              <strong className="text-zinc-200">
                {selectedAssetIds.size > 0
                  ? `${selectedAssetIds.size} selected photo(s)`
                  : `${productAssignedSamples.length} assigned sample photo(s)`}
              </strong>
            </div>
          </div>

          {/* Workbench Tabs */}
          <div className="grid grid-cols-3 bg-chrome-950 text-3xs font-bold uppercase">
            <button
              type="button"
              onClick={() => setAiTab('copy')}
              className={`py-2.5 flex items-center justify-center gap-1 border-b-2 transition-colors ${
                aiTab === 'copy'
                  ? 'border-emerald-500 text-emerald-400 bg-chrome-900'
                  : 'border-transparent text-zinc-400 hover:text-zinc-100'
              }`}
            >
              <FileText className="w-3.5 h-3.5" /> Copywriter
            </button>
            <button
              type="button"
              onClick={() => setAiTab('photo')}
              className={`py-2.5 flex items-center justify-center gap-1 border-b-2 transition-colors ${
                aiTab === 'photo'
                  ? 'border-emerald-500 text-emerald-400 bg-chrome-900'
                  : 'border-transparent text-zinc-400 hover:text-zinc-100'
              }`}
            >
              <Wand2 className="w-3.5 h-3.5" /> Photo Studio
            </button>
            <button
              type="button"
              onClick={() => setAiTab('jobs')}
              className={`py-2.5 flex items-center justify-center gap-1 border-b-2 transition-colors ${
                aiTab === 'jobs'
                  ? 'border-emerald-500 text-emerald-400 bg-chrome-900'
                  : 'border-transparent text-zinc-400 hover:text-zinc-100'
              }`}
            >
              <Clock className="w-3.5 h-3.5" /> Jobs ({jobs.length})
            </button>
          </div>

          {/* TAB 1: AI COPYWRITER */}
          {aiTab === 'copy' && (
            <div className="p-4 space-y-3">
              <div className="space-y-1">
                <label className="text-3xs uppercase font-bold text-zinc-400 block">
                  Optional Guidance (tone, occasion, weave notes)
                </label>
                <textarea
                  rows={2}
                  value={customCopyPrompt}
                  onChange={(e) => setCustomCopyPrompt(e.target.value)}
                  placeholder="e.g. Emphasize bridal zari work and soft breathable silk..."
                  className="w-full bg-chrome-950 border border-chrome-800 p-2 text-2xs text-zinc-100"
                />
              </div>

              <Button
                onClick={handleGenerateCopy}
                isLoading={isGeneratingCopy}
                disabled={!selectedProductId}
                className="w-full bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-bold text-xs py-2 flex items-center justify-center gap-1.5"
              >
                <Sparkles className="w-3.5 h-3.5" /> Generate Description from Samples
              </Button>

              {copyDraft && (
                <div className="space-y-2.5 pt-2 border-t border-chrome-800">
                  <div className="text-3xs uppercase font-bold text-emerald-400">
                    Review &amp; Edit Before Applying
                  </div>
                  <div>
                    <label className="text-3xs text-zinc-400 block mb-0.5">Title</label>
                    <input
                      type="text"
                      value={copyDraft.title}
                      onChange={(e) => setCopyDraft({ ...copyDraft, title: e.target.value })}
                      className="w-full bg-chrome-950 border border-chrome-800 px-2.5 py-1.5 text-2xs text-zinc-100"
                    />
                  </div>
                  <div>
                    <label className="text-3xs text-zinc-400 block mb-0.5">Description</label>
                    <textarea
                      rows={4}
                      value={copyDraft.description}
                      onChange={(e) => setCopyDraft({ ...copyDraft, description: e.target.value })}
                      className="w-full bg-chrome-950 border border-chrome-800 p-2 text-2xs text-zinc-100"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-3xs text-zinc-400 block mb-0.5">Material</label>
                      <input
                        type="text"
                        value={copyDraft.material}
                        onChange={(e) => setCopyDraft({ ...copyDraft, material: e.target.value })}
                        className="w-full bg-chrome-950 border border-chrome-800 px-2 py-1.5 text-2xs text-zinc-100"
                      />
                    </div>
                    <div>
                      <label className="text-3xs text-zinc-400 block mb-0.5">Suggested HSN</label>
                      <input
                        type="text"
                        value={copyDraft.suggested_hsn_code || ''}
                        onChange={(e) =>
                          setCopyDraft({ ...copyDraft, suggested_hsn_code: e.target.value })
                        }
                        className="w-full bg-chrome-950 border border-chrome-800 px-2 py-1.5 text-2xs text-zinc-100"
                      />
                    </div>
                  </div>
                  {copyDraft.confidence_notes && (
                    <div className="p-2 bg-amber-950/35 border border-amber-800/60 text-3xs text-amber-200">
                      {copyDraft.confidence_notes}
                    </div>
                  )}
                  <Button
                    onClick={handleApplyCopyToProduct}
                    isLoading={isApplyingCopy}
                    className="w-full bg-zinc-100 hover:bg-white text-zinc-950 font-semibold text-xs py-2 flex items-center justify-center gap-1.5"
                  >
                    <Send className="w-3.5 h-3.5" /> Apply Selected Copy to Product
                  </Button>
                </div>
              )}
            </div>
          )}

          {/* TAB 2: AI PHOTO STUDIO */}
          {aiTab === 'photo' && (
            <div className="p-4 space-y-3">
              <div className="space-y-1.5">
                <div className="text-3xs uppercase font-bold text-zinc-400">Choose Studio Preset</div>
                <div className="grid grid-cols-1 gap-1.5 max-h-60 overflow-y-auto sidebar-scroller pr-1">
                  {STUDIO_PHOTO_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        setSelectedPresetId(preset.id)
                        setAspectRatio(preset.defaultAspect)
                      }}
                      className={`text-left p-2.5 border transition-colors ${
                        selectedPresetId === preset.id
                          ? 'bg-emerald-950/35 border-emerald-500'
                          : 'bg-chrome-950 border-chrome-800 hover:border-chrome-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-2xs font-bold text-zinc-100">{preset.label}</span>
                        <span className="text-3xs text-zinc-400">{preset.defaultAspect}</span>
                      </div>
                      <p className="text-3xs text-zinc-400 mt-0.5">{preset.shortDesc}</p>
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-3xs uppercase font-bold text-zinc-400">Ratio:</span>
                {(['3:4', '4:5', '1:1'] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setAspectRatio(r)}
                    className={`px-2.5 py-1 text-3xs border font-semibold ${
                      aspectRatio === r
                        ? 'bg-zinc-100 text-zinc-950 border-zinc-100'
                        : 'bg-chrome-950 text-zinc-400 border-chrome-800'
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </div>

              <textarea
                rows={2}
                value={customPhotoPrompt}
                onChange={(e) => setCustomPhotoPrompt(e.target.value)}
                placeholder="Optional styling note (e.g. gold earrings, soft shadow, front view)..."
                className="w-full bg-chrome-950 border border-chrome-800 p-2 text-2xs text-zinc-100"
              />

              <Button
                onClick={handleGenerateStudioPhoto}
                isLoading={isGeneratingImage}
                disabled={!selectedProductId}
                className="w-full bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-bold text-xs py-2 flex items-center justify-center gap-1.5"
              >
                <Wand2 className="w-3.5 h-3.5" /> Generate Studio Photo
              </Button>

              {latestGeneratedAsset && (
                <div className="space-y-2 pt-2 border-t border-chrome-800">
                  <div className="text-3xs uppercase font-bold text-emerald-400 flex items-center gap-1">
                    <ImageIcon className="w-3.5 h-3.5" /> Latest Generated Output
                  </div>
                  <div className="aspect-[3/4] bg-chrome-950 border border-chrome-800 overflow-hidden">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={latestGeneratedAsset.url}
                      alt="Generated studio preview"
                      className="w-full h-full object-cover"
                    />
                  </div>
                  {latestGeneratedAsset.id && (
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => handlePromoteAsset(latestGeneratedAsset, false)}
                        className="py-1.5 text-2xs bg-chrome-950 border border-chrome-750 text-zinc-200 hover:bg-chrome-850"
                      >
                        Add to Gallery
                      </button>
                      <button
                        type="button"
                        onClick={() => handlePromoteAsset(latestGeneratedAsset, true)}
                        className="py-1.5 text-2xs bg-zinc-100 hover:bg-white text-zinc-950 font-semibold"
                      >
                        Set as Primary
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 3: AI JOBS & PROVIDER CONFIG */}
          {aiTab === 'jobs' && (
            <div className="p-4 space-y-3">
              {runtime && (
                <div className="p-3 bg-chrome-950 border border-chrome-800 space-y-1.5 text-3xs">
                  <div className="font-bold uppercase text-zinc-200 flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                    AI Adapter Status
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-400">Mode</span>
                    <span className={runtime.testMode ? 'text-amber-300 font-bold' : 'text-emerald-300 font-bold'}>
                      {runtime.testMode ? 'AI_TEST_MODE=true' : 'LIVE'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-400">Text / Image Provider</span>
                    <span className="text-zinc-200 font-semibold">
                      {runtime.textProvider} / {runtime.imageProvider}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-400">GEMINI_API_KEY</span>
                    <span className={runtime.geminiConfigured ? 'text-emerald-300' : 'text-amber-300'}>
                      {runtime.geminiConfigured ? 'Configured' : 'Not set yet'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-400">Jobs Today</span>
                    <span className="text-zinc-200 tabular-nums">
                      {todayJobCount} / {runtime.dailyJobLimit}
                    </span>
                  </div>
                </div>
              )}

              <div className="space-y-1.5 max-h-80 overflow-y-auto sidebar-scroller">
                {jobs.length === 0 ? (
                  <p className="text-3xs text-zinc-500 py-4 text-center">
                    No AI jobs recorded yet.
                  </p>
                ) : (
                  jobs.map((job) => (
                    <div
                      key={job.id}
                      className="p-2.5 bg-chrome-950 border border-chrome-800 space-y-1 text-3xs"
                    >
                      <div className="flex justify-between gap-2">
                        <span className="font-bold text-zinc-200 uppercase">
                          {job.job_type === 'copywriting' ? 'Copy' : 'Photo'} • {job.provider}
                        </span>
                        <span className="text-emerald-400">{job.status}</span>
                      </div>
                      <div className="text-zinc-400 truncate">
                        {job.product?.title || 'Product'} {job.preset_id ? `(${job.preset_id})` : ''}
                      </div>
                      <div className="text-zinc-500 flex justify-between">
                        <span>{job.duration_ms}ms</span>
                        <span>${Number(job.estimated_cost_usd || 0).toFixed(4)}</span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </aside>
      </div>

      {/* Fullscreen Preview Lightbox */}
      {previewAsset && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
          onClick={() => setPreviewAsset(null)}
        >
          <div
            className="bg-chrome-900 border border-chrome-750 max-w-2xl w-full p-4 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-zinc-100">
                <Layers className="w-4 h-4 text-emerald-400" />
                <span className="truncate">{previewAsset.original_filename || 'Asset Preview'}</span>
              </div>
              <button
                type="button"
                onClick={() => setPreviewAsset(null)}
                className="p-1 text-zinc-400 hover:text-zinc-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="max-h-[70vh] overflow-hidden bg-chrome-950 border border-chrome-800 flex items-center justify-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={previewAsset.url}
                alt={previewAsset.original_filename || 'Preview'}
                className="max-h-[70vh] object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
