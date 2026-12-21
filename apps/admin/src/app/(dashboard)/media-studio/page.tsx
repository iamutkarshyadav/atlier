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
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Star,
  ArrowRight,
  SlidersHorizontal,
  FolderInput,
  Eye,
  Tag,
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

type StudioStage = 'vault' | 'copy' | 'photo' | 'jobs'

const IMAGE_EXT_RE = /\.(jpe?g|png|webp|avif|gif)$/i

function formatFileSize(bytes: number | null): string {
  if (!bytes || bytes <= 0) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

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
        <div className="p-10 text-sm text-zinc-400 flex items-center gap-2">
          <RefreshCw className="w-4 h-4 animate-spin text-emerald-500" />
          Loading AI Media Studio...
        </div>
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
  const [allAssets, setAllAssets] = useState<MediaAsset[]>([])
  const [products, setProducts] = useState<ProductOption[]>([])
  const [jobs, setJobs] = useState<AiJob[]>([])
  const [runtime, setRuntime] = useState<AiRuntimeStatus | null>(null)
  const [todayJobCount, setTodayJobCount] = useState(0)
  const [migrationPending, setMigrationPending] = useState(false)

  // Stage & navigation
  const [stage, setStage] = useState<StudioStage>('vault')
  const [selectedFolderId, setSelectedFolderId] = useState<string>('ALL')
  const [assetFilter, setAssetFilter] = useState<
    'all' | 'unassigned' | 'assigned' | 'raw_sample' | 'ai_generated'
  >('all')
  const [assetSearch, setAssetSearch] = useState('')
  const [selectedAssetIds, setSelectedAssetIds] = useState<Set<string>>(new Set())
  const [selectedProductId, setSelectedProductId] = useState<string>(initialProductId)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [productSearch, setProductSearch] = useState('')
  const [moveMenuOpen, setMoveMenuOpen] = useState(false)
  const [previewAssetId, setPreviewAssetId] = useState<string | null>(null)

  // Folder creation
  const [newFolderName, setNewFolderName] = useState('')
  const [showNewFolderInput, setShowNewFolderInput] = useState(false)

  // Drag & Drop upload queue
  const [isDragging, setIsDragging] = useState(false)
  const [uploadQueue, setUploadQueue] = useState<UploadQueueItem[]>([])
  const [queueExpanded, setQueueExpanded] = useState(false)
  const folderInputRef = useRef<HTMLInputElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const pickerRef = useRef<HTMLDivElement>(null)

  // Copywriter state
  const [customCopyPrompt, setCustomCopyPrompt] = useState('')
  const [copyDraft, setCopyDraft] = useState<AiCopyOutput | null>(null)
  const [applyFields, setApplyFields] = useState({
    title: true,
    description: true,
    material: true,
    edition: true,
    hsn: true,
  })

  // Photo Studio state
  const [selectedPresetId, setSelectedPresetId] = useState<string>(STUDIO_PHOTO_PRESETS[0]!.id)
  const [aspectRatio, setAspectRatio] = useState<'3:4' | '4:5' | '1:1'>('3:4')
  const [customPhotoPrompt, setCustomPhotoPrompt] = useState('')
  const [activeGeneratedId, setActiveGeneratedId] = useState<string | null>(null)
  const [latestFallbackAsset, setLatestFallbackAsset] = useState<MediaAsset | null>(null)

  // Flags & feedback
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
      const [fRaw, aRaw, pRaw, jRaw] = await Promise.all([
        fetch('/api/admin/media-studio/folders', { cache: 'no-store' }),
        fetch('/api/admin/media-studio/assets', { cache: 'no-store' }),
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
      setAllAssets(Array.isArray(aRes?.assets) ? aRes.assets : [])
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
      setFeedback({ type: 'error', message: err?.message || 'Failed to load AI Media Studio' })
    } finally {
      setIsLoading(false)
    }
  }, [initialProductId])

  useEffect(() => {
    loadWorkspace()
  }, [loadWorkspace])

  // Close product picker on outside click
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setPickerOpen(false)
      }
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [])

  // Derived counts & slices (instant client-side filtering — silky fast!)
  const counts = useMemo(() => {
    const unassigned = allAssets.filter((a) => !a.product_id).length
    const assigned = allAssets.filter((a) => Boolean(a.product_id)).length
    const raw = allAssets.filter((a) => a.asset_kind === 'raw_sample').length
    const ai = allAssets.filter((a) => a.asset_kind === 'ai_generated').length
    const byFolder = new Map<string, number>()
    for (const a of allAssets) {
      if (a.folder_id) byFolder.set(a.folder_id, (byFolder.get(a.folder_id) || 0) + 1)
    }
    return { total: allAssets.length, unassigned, assigned, raw, ai, byFolder }
  }, [allAssets])

  const visibleAssets = useMemo(() => {
    const q = assetSearch.trim().toLowerCase()
    return allAssets.filter((a) => {
      if (selectedFolderId !== 'ALL' && a.folder_id !== selectedFolderId) return false
      if (selectedFolderId === 'ALL') {
        if (assetFilter === 'unassigned' && a.product_id) return false
        if (assetFilter === 'assigned' && !a.product_id) return false
        if ((assetFilter === 'raw_sample' || assetFilter === 'ai_generated') && a.asset_kind !== assetFilter) {
          return false
        }
      }
      if (!q) return true
      return [a.original_filename, a.product?.title, a.folder?.full_path, a.notes, ...(a.tags || [])]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q)
    })
  }, [allAssets, selectedFolderId, assetFilter, assetSearch])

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

  const productRawSamples = useMemo(
    () => allAssets.filter((a) => a.product_id === selectedProductId && a.asset_kind === 'raw_sample'),
    [allAssets, selectedProductId]
  )

  const productAiOutputs = useMemo(
    () => allAssets.filter((a) => a.product_id === selectedProductId && a.asset_kind === 'ai_generated'),
    [allAssets, selectedProductId]
  )

  const selectedSampleForCompare = useMemo(() => {
    if (selectedAssetIds.size > 0) {
      const firstSel = allAssets.find((a) => selectedAssetIds.has(a.id))
      if (firstSel) return firstSel
    }
    return productRawSamples[0] || null
  }, [selectedAssetIds, allAssets, productRawSamples])

  const activeGeneratedAsset = useMemo(() => {
    if (activeGeneratedId) {
      const found = productAiOutputs.find((a) => a.id === activeGeneratedId)
      if (found) return found
    }
    return productAiOutputs[0] || latestFallbackAsset || null
  }, [activeGeneratedId, productAiOutputs, latestFallbackAsset])

  const previewIndex = useMemo(
    () => (previewAssetId ? visibleAssets.findIndex((a) => a.id === previewAssetId) : -1),
    [previewAssetId, visibleAssets]
  )
  const previewAsset = previewIndex >= 0 ? visibleAssets[previewIndex]! : null

  const toggleAssetSelect = (id: string) => {
    setSelectedAssetIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const selectAllVisible = () => {
    if (selectedAssetIds.size === visibleAssets.length && visibleAssets.length > 0) {
      setSelectedAssetIds(new Set())
    } else {
      setSelectedAssetIds(new Set(visibleAssets.map((a) => a.id)))
    }
  }

  // Upload batch engine (4 parallel workers + SHA-256 dedupe)
  const processUploadBatch = async (items: Array<{ file: File; folderPath: string }>) => {
    if (items.length === 0) return
    if (migrationPending) {
      setFeedback({
        type: 'error',
        message:
          'Apply packages/supabase/migrations/20261224_ai_media_studio.sql in Supabase SQL Editor first to save folders & photos.',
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
    setQueueExpanded(true)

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
      message: `Upload finished: ${uploaded} photo(s) added, ${skipped} duplicate(s) skipped${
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
    setStage('vault')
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
    if (items.length > 0) {
      setStage('vault')
      await processUploadBatch(items)
    }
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
      message: `Assigned ${selectedAssetIds.size} photo(s) to "${selectedProduct?.title || 'item'}". Ready for AI Copywriter or Photo Studio!`,
    })
    setSelectedAssetIds(new Set())
    await loadWorkspace()
  }

  const handleMoveSelectedToFolder = async (folderId: string | null) => {
    if (selectedAssetIds.size === 0) return
    setMoveMenuOpen(false)
    const res = await fetch('/api/admin/media-studio/assets', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        assetIds: Array.from(selectedAssetIds),
        folder_id: folderId,
      }),
    })
    if (res.ok) {
      setFeedback({
        type: 'success',
        message: `Moved ${selectedAssetIds.size} photo(s).`,
      })
      setSelectedAssetIds(new Set())
      await loadWorkspace()
    }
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
        if (previewAssetId === assetId) setPreviewAssetId(null)
        await loadWorkspace()
      }
    } finally {
      setBusyAssetId(null)
    }
  }

  const handlePromoteAsset = async (asset: MediaAsset, setAsPrimary: boolean) => {
    const targetProductId = asset.product_id || selectedProductId
    if (!targetProductId) {
      setFeedback({ type: 'error', message: 'Pick an active inventory item first.' })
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
        throw new Error(json.error || 'Failed to add photo to product')
      }
      setFeedback({
        type: 'success',
        message: setAsPrimary
          ? 'Approved and set as the primary storefront cover photo!'
          : 'Approved and added to the product storefront gallery!',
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
          : productRawSamples.map((a) => a.id)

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
          ? `Draft copy created in Test Mode from ${json.usedSampleCount} sample photo(s). Review & apply below.`
          : `Copy generated by ${json.provider} (${json.model}) in ${json.durationMs}ms!`,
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
      const payload: Record<string, any> = {}
      if (applyFields.title) payload.title = copyDraft.title
      if (applyFields.description) payload.description = copyDraft.description
      if (applyFields.material) payload.material = copyDraft.material
      if (applyFields.edition && copyDraft.edition) payload.edition = copyDraft.edition
      if (applyFields.hsn && copyDraft.suggested_hsn_code) payload.hsn_code = copyDraft.suggested_hsn_code

      const res = await fetch(
        `/api/admin/storefront-inventory/${selectedProductId}/merchandise`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }
      )
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to save AI copy to product')
      }
      setFeedback({
        type: 'success',
        message: `Saved selected AI copy fields directly onto "${copyDraft.title}"!`,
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
          : productRawSamples.map((a) => a.id)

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
      if (json.asset?.id) {
        setActiveGeneratedId(json.asset.id)
      } else if (json.asset) {
        setLatestFallbackAsset(json.asset)
      }
      setFeedback({
        type: 'success',
        message: json.testMode
          ? 'Generated studio preview in zero-cost Test Mode. Add GEMINI_API_KEY & set AI_TEST_MODE=false for photorealistic renders.'
          : `Studio photo generated via ${json.provider} (${json.model})! Compare side-by-side and approve.`,
      })
      await loadWorkspace()
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Photo generation failed' })
    } finally {
      setIsGeneratingImage(false)
    }
  }

  const uploadDoneCount = uploadQueue.filter(
    (q) => q.status === 'done' || q.status === 'skipped' || q.status === 'error'
  ).length
  const uploadPct =
    uploadQueue.length > 0 ? Math.round((uploadDoneCount / uploadQueue.length) * 100) : 0

  const dailyPct = runtime
    ? Math.min(100, Math.round((todayJobCount / Math.max(1, runtime.dailyJobLimit)) * 100))
    : 0

  return (
    <div
      className="space-y-4 pb-24"
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes('Files')) {
          e.preventDefault()
          setIsDragging(true)
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDragging(false)
      }}
      onDrop={handleDrop}
    >
      {/* Hidden pickers */}
      <input
        ref={folderInputRef}
        type="file"
        multiple
        // @ts-expect-error webkitdirectory supported in modern browsers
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

      {/* Full-window drag overlay */}
      {isDragging && (
        <div className="fixed inset-0 z-50 bg-emerald-950/60 backdrop-blur-sm flex items-center justify-center p-6 pointer-events-none">
          <div className="max-w-lg w-full bg-chrome-900 border-2 border-dashed border-emerald-400 p-10 text-center space-y-3 shadow-2xl">
            <div className="w-16 h-16 mx-auto rounded-full bg-emerald-950/70 border border-emerald-500 flex items-center justify-center">
              <UploadCloud className="w-8 h-8 text-emerald-400" />
            </div>
            <h2 className="text-lg font-bold text-zinc-100">Release to Import Folder</h2>
            <p className="text-xs text-zinc-300">
              Subfolders are recreated automatically and duplicate images are skipped.
            </p>
          </div>
        </div>
      )}

      {/* =================================================================
          HEADER + PRIMARY ACTIONS
      ================================================================= */}
      <div className="bg-chrome-900 border border-chrome-800 p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="inline-flex items-center justify-center w-9 h-9 bg-emerald-950/60 border border-emerald-700/70 text-emerald-400">
                <Sparkles className="w-5 h-5" />
              </span>
              <h1 className="text-lg font-bold text-zinc-100 tracking-tight">
                AI Media Studio
              </h1>
              {runtime && (
                <span
                  className={`text-3xs uppercase px-2.5 py-0.5 border font-bold tracking-wider ${
                    runtime.testMode
                      ? 'bg-amber-950/50 text-amber-300 border-amber-700/70'
                      : 'bg-emerald-950/50 text-emerald-300 border-emerald-700/70'
                  }`}
                >
                  {runtime.testMode
                    ? 'Test Mode • Zero Cost'
                    : `${runtime.textProvider.toUpperCase()} Connected`}
                </span>
              )}
            </div>
            <p className="text-xs text-zinc-400 max-w-2xl">
              Drop folders of raw garment photos, link them to any inventory item, then generate polished product copy and editorial studio shots in one workspace.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => folderInputRef.current?.click()}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-zinc-100 hover:bg-white text-zinc-950 transition-colors"
            >
              <FolderOpen className="w-4 h-4" />
              Drop / Import Folder
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold bg-chrome-950 hover:bg-chrome-850 text-zinc-200 border border-chrome-750 transition-colors"
            >
              <UploadCloud className="w-4 h-4 text-emerald-400" />
              Add Photos
            </button>
            <button
              type="button"
              onClick={loadWorkspace}
              className="p-2 bg-chrome-950 hover:bg-chrome-850 text-zinc-300 border border-chrome-800 transition-colors"
              title="Refresh Studio"
              aria-label="Refresh Studio"
            >
              <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* 4-Stage Interactive Workflow Navigation */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 pt-3 border-t border-chrome-800">
          {(
            [
              {
                id: 'vault' as const,
                step: '1',
                title: 'Vault & Folders',
                meta: `${counts.total} photos · ${folders.length} folders`,
                icon: Folder,
              },
              {
                id: 'copy' as const,
                step: '2',
                title: 'AI Copywriter',
                meta: copyDraft ? 'Draft ready to review' : 'Write from samples',
                icon: FileText,
              },
              {
                id: 'photo' as const,
                step: '3',
                title: 'AI Photo Studio',
                meta: `${productAiOutputs.length} generated for item`,
                icon: Wand2,
              },
              {
                id: 'jobs' as const,
                step: '4',
                title: 'Activity & Keys',
                meta: `${todayJobCount}/${runtime?.dailyJobLimit ?? 100} jobs today`,
                icon: SlidersHorizontal,
              },
            ]
          ).map((item) => {
            const Icon = item.icon
            const active = stage === item.id
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setStage(item.id)}
                className={`p-3 border text-left transition-all flex items-center gap-3 ${
                  active
                    ? 'bg-emerald-950/35 border-emerald-500 ring-1 ring-emerald-500/30'
                    : 'bg-chrome-950 border-chrome-800 hover:border-chrome-700 hover:bg-chrome-850'
                }`}
              >
                <span
                  className={`w-8 h-8 shrink-0 flex items-center justify-center font-bold text-xs border ${
                    active
                      ? 'bg-emerald-500 text-zinc-950 border-emerald-400'
                      : 'bg-chrome-900 text-zinc-300 border-chrome-750'
                  }`}
                >
                  {item.step}
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-zinc-100 flex items-center gap-1.5 truncate">
                    <Icon className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-emerald-400' : 'text-zinc-400'}`} />
                    <span className="truncate">{item.title}</span>
                  </div>
                  <div className="text-3xs text-zinc-400 truncate mt-0.5">{item.meta}</div>
                </div>
              </button>
            )
          })}
        </div>
      </div>

      {/* Migration Notice */}
      {migrationPending && (
        <div className="p-4 bg-amber-950/40 border border-amber-700/70 text-amber-200 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <strong className="font-bold">One-time database setup needed:</strong> Run{' '}
              <code className="px-1.5 py-0.5 bg-chrome-950 border border-chrome-800">
                packages/supabase/migrations/20261224_ai_media_studio.sql
              </code>{' '}
              in Supabase SQL Editor to persist folders, sample assets, and AI job history.
            </div>
          </div>
          <button
            type="button"
            onClick={loadWorkspace}
            className="shrink-0 px-3 py-1.5 text-2xs font-semibold bg-amber-500 text-zinc-950"
          >
            Re-check Setup
          </button>
        </div>
      )}

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`p-3.5 border text-xs flex items-center justify-between gap-3 ${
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
          <button type="button" onClick={() => setFeedback(null)} className="opacity-75 hover:opacity-100">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* =================================================================
          ACTIVE GARMENT CONTEXT BAR (Always visible, searchable popover)
      ================================================================= */}
      <div className="bg-chrome-900 border border-chrome-800 p-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <div className="w-12 h-14 bg-chrome-950 border border-chrome-800 overflow-hidden shrink-0 flex items-center justify-center">
            {selectedProduct?.image_url || productRawSamples[0]?.url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={selectedProduct?.image_url || productRawSamples[0]?.url}
                alt={selectedProduct?.title || 'Item'}
                className="w-full h-full object-cover"
              />
            ) : (
              <ImageIcon className="w-5 h-5 text-zinc-500" />
            )}
          </div>

          <div className="relative min-w-0 flex-1 max-w-xl" ref={pickerRef}>
            <div className="text-3xs uppercase font-bold tracking-wider text-zinc-400">
              Active Inventory Item
            </div>
            <button
              type="button"
              onClick={() => setPickerOpen((o) => !o)}
              className="mt-0.5 w-full flex items-center justify-between gap-2 text-left py-1 px-2.5 -ml-2.5 hover:bg-chrome-850 border border-transparent hover:border-chrome-800 transition-colors"
            >
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-sm font-bold text-zinc-100 truncate">
                  {selectedProduct ? selectedProduct.title : 'Choose an inventory item...'}
                </span>
                {selectedProduct && (
                  <span
                    className={`shrink-0 text-3xs px-1.5 py-0.5 border font-bold uppercase ${
                      selectedProduct.is_published === false
                        ? 'bg-amber-950/50 text-amber-300 border-amber-700/70'
                        : 'bg-emerald-950/50 text-emerald-300 border-emerald-700/70'
                    }`}
                  >
                    {selectedProduct.is_published === false ? 'Draft' : 'Live'}
                  </span>
                )}
              </div>
              <ChevronDown className="w-4 h-4 text-zinc-400 shrink-0" />
            </button>

            {pickerOpen && (
              <div className="absolute left-0 top-full mt-1.5 w-full min-w-[290px] bg-chrome-900 border border-chrome-750 shadow-2xl z-40">
                <div className="p-2 border-b border-chrome-800">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={productSearch}
                      onChange={(e) => setProductSearch(e.target.value)}
                      placeholder="Search product title or SKU..."
                      autoFocus
                      className="w-full bg-chrome-950 border border-chrome-800 pl-8 pr-3 py-1.5 text-xs text-zinc-100"
                    />
                  </div>
                </div>
                <div className="max-h-64 overflow-y-auto sidebar-scroller divide-y divide-chrome-800/70">
                  {filteredProducts.length === 0 ? (
                    <div className="p-4 text-xs text-zinc-400 text-center space-y-2">
                      <p>No inventory items found yet.</p>
                      <Link
                        href="/inbound"
                        className="inline-flex items-center gap-1 text-emerald-400 font-semibold hover:underline"
                      >
                        Receive your first item on Inbound Desk <ArrowRight className="w-3 h-3" />
                      </Link>
                    </div>
                  ) : (
                    filteredProducts.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          setSelectedProductId(p.id)
                          setPickerOpen(false)
                          setCopyDraft(null)
                          setActiveGeneratedId(null)
                        }}
                        className={`w-full text-left px-3 py-2.5 flex items-center justify-between gap-2 transition-colors ${
                          p.id === selectedProductId
                            ? 'bg-emerald-950/35 text-zinc-100'
                            : 'hover:bg-chrome-850 text-zinc-200'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold truncate">{p.title}</div>
                          <div className="text-3xs text-zinc-400 truncate">
                            {p.variants?.[0]?.sku || 'No SKU'}
                            {p.price ? ` · ₹${Number(p.price).toLocaleString('en-IN')}` : ''}
                          </div>
                        </div>
                        <span
                          className={`shrink-0 text-3xs px-1.5 py-0.5 border font-bold uppercase ${
                            p.is_published === false
                              ? 'bg-amber-950/50 text-amber-300 border-amber-700/60'
                              : 'bg-emerald-950/50 text-emerald-300 border-emerald-700/60'
                          }`}
                        >
                          {p.is_published === false ? 'Draft' : 'Live'}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-3xs">
          <div className="px-2.5 py-1.5 bg-chrome-950 border border-chrome-800 text-zinc-300">
            <strong className="text-zinc-100 tabular-nums">{productRawSamples.length}</strong> raw samples
          </div>
          <div className="px-2.5 py-1.5 bg-chrome-950 border border-chrome-800 text-zinc-300">
            <strong className="text-emerald-400 tabular-nums">{productAiOutputs.length}</strong> AI shots
          </div>
          {selectedProduct && (
            <Link
              href={`/storefront-inventory/${selectedProduct.id}`}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-2xs font-semibold bg-chrome-950 hover:bg-chrome-850 text-zinc-200 border border-chrome-750"
            >
              Open Item <ExternalLink className="w-3.5 h-3.5" />
            </Link>
          )}
        </div>
      </div>

      {/* =================================================================
          STAGE 1: VAULT & FOLDERS (Spacious 2-Pane Library)
      ================================================================= */}
      {stage === 'vault' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Wide Folder Sidebar */}
          <aside className="lg:col-span-3 bg-chrome-900 border border-chrome-800 p-3.5 space-y-4">
            <div className="flex items-center justify-between border-b border-chrome-800 pb-2.5">
              <span className="text-2xs font-bold uppercase tracking-wider text-zinc-300">
                Library Folders
              </span>
              <button
                type="button"
                onClick={() => setShowNewFolderInput((v) => !v)}
                className="inline-flex items-center gap-1 px-2 py-1 text-3xs bg-chrome-950 hover:bg-chrome-850 border border-chrome-800 text-zinc-200"
              >
                <FolderPlus className="w-3.5 h-3.5 text-emerald-400" /> New
              </button>
            </div>

            {showNewFolderInput && (
              <form onSubmit={handleCreateFolder} className="flex gap-1.5">
                <input
                  type="text"
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  placeholder="e.g. Banarasi-Red"
                  autoFocus
                  className="flex-1 min-w-0 bg-chrome-950 border border-chrome-800 px-2.5 py-1.5 text-2xs text-zinc-100"
                />
                <button
                  type="submit"
                  className="px-2.5 py-1.5 bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-2xs font-bold"
                >
                  Add
                </button>
              </form>
            )}

            {/* Smart Views */}
            <div className="space-y-1">
              {(
                [
                  { id: 'all', label: 'All Assets', count: counts.total },
                  { id: 'unassigned', label: 'Needs Assignment', count: counts.unassigned },
                  { id: 'assigned', label: 'Assigned to Items', count: counts.assigned },
                  { id: 'raw_sample', label: 'Raw Samples', count: counts.raw },
                  { id: 'ai_generated', label: 'AI Studio Outputs', count: counts.ai },
                ] as const
              ).map((f) => {
                const active = assetFilter === f.id && selectedFolderId === 'ALL'
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => {
                      setAssetFilter(f.id)
                      setSelectedFolderId('ALL')
                    }}
                    className={`w-full px-3 py-2 text-2xs transition-colors flex items-center justify-between border-l-2 ${
                      active
                        ? 'bg-chrome-850 text-emerald-400 font-bold border-emerald-500'
                        : 'text-zinc-300 hover:bg-chrome-850 border-transparent'
                    }`}
                  >
                    <span>{f.label}</span>
                    <span className="text-3xs tabular-nums px-1.5 py-0.5 bg-chrome-950 border border-chrome-800 text-zinc-400">
                      {f.count}
                    </span>
                  </button>
                )
              })}
            </div>

            {/* Dropped Folders */}
            <div className="pt-3 border-t border-chrome-800 space-y-1 max-h-96 overflow-y-auto sidebar-scroller">
              <div className="px-2 pb-1 text-3xs uppercase font-bold tracking-wider text-zinc-400">
                Your Folders ({folders.length})
              </div>
              {folders.length === 0 ? (
                <p className="px-2 py-3 text-2xs text-zinc-400 leading-relaxed">
                  Drag any folder from your computer onto the photo area to recreate its structure here automatically.
                </p>
              ) : (
                folders.map((folder) => {
                  const depth = folder.full_path.split('/').length - 1
                  const count = counts.byFolder.get(folder.id) || 0
                  const active = selectedFolderId === folder.id
                  return (
                    <div
                      key={folder.id}
                      style={{ paddingLeft: `${Math.min(depth, 3) * 14 + 8}px` }}
                      className={`group pr-2 py-2 flex items-center justify-between gap-2 text-2xs border-l-2 transition-colors ${
                        active
                          ? 'bg-chrome-850 border-cyan-500 text-zinc-100 font-bold'
                          : 'border-transparent hover:bg-chrome-850 text-zinc-300'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedFolderId(folder.id)}
                        className="flex items-center gap-2 min-w-0 flex-1 text-left"
                        title={folder.full_path}
                      >
                        <Folder className="w-4 h-4 text-amber-400 shrink-0" />
                        <span className="truncate">{folder.name}</span>
                      </button>
                      <div className="flex items-center gap-1 shrink-0">
                        <span className="text-3xs text-zinc-400 tabular-nums">{count}</span>
                        <button
                          type="button"
                          onClick={() => handleDeleteFolder(folder)}
                          className="opacity-0 group-hover:opacity-100 p-0.5 text-rose-400 hover:text-rose-300"
                          title="Delete folder"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  )
                })
              )}
            </div>
          </aside>

          {/* Spacious Asset Grid */}
          <section className="lg:col-span-9 bg-chrome-900 border border-chrome-800 p-4 sm:p-5 space-y-4 min-h-[520px]">
            {/* Grid Toolbar */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-chrome-800 pb-3">
              <div className="flex items-center gap-2.5 flex-1">
                <div className="relative flex-1 max-w-md">
                  <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={assetSearch}
                    onChange={(e) => setAssetSearch(e.target.value)}
                    placeholder="Search filename, folder, or assigned item..."
                    className="w-full bg-chrome-950 border border-chrome-800 pl-9 pr-3 py-2 text-xs text-zinc-100"
                  />
                </div>
                {visibleAssets.length > 0 && (
                  <button
                    type="button"
                    onClick={selectAllVisible}
                    className="shrink-0 px-3 py-2 text-2xs bg-chrome-950 hover:bg-chrome-850 border border-chrome-800 text-zinc-200 font-semibold"
                  >
                    {selectedAssetIds.size === visibleAssets.length && visibleAssets.length > 0
                      ? 'Unselect All'
                      : `Select All (${visibleAssets.length})`}
                  </button>
                )}
              </div>

              <div className="text-2xs text-zinc-400">
                {selectedFolderId !== 'ALL'
                  ? folders.find((f) => f.id === selectedFolderId)?.full_path
                  : `Showing ${visibleAssets.length} of ${counts.total} photo(s)`}
              </div>
            </div>

            {/* Empty Dropzone or Photo Cards */}
            {visibleAssets.length === 0 ? (
              <div className="py-20 px-6 border-2 border-dashed border-chrome-750 bg-chrome-950/60 text-center space-y-4">
                <div className="w-16 h-16 mx-auto rounded-full bg-emerald-950/50 border border-emerald-700/70 flex items-center justify-center">
                  <UploadCloud className="w-8 h-8 text-emerald-400" />
                </div>
                <div className="space-y-1.5">
                  <h2 className="text-base font-bold text-zinc-100">
                    Drag &amp; Drop Any Folder Filled With Garment Photos
                  </h2>
                  <p className="text-xs text-zinc-400 max-w-lg mx-auto leading-relaxed">
                    Works with nested folders directly from Windows Explorer or Finder. Duplicate photos are skipped automatically. Supports JPEG, PNG, WebP &amp; AVIF (up to 10 MB each).
                  </p>
                </div>
                <div className="flex flex-wrap justify-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => folderInputRef.current?.click()}
                    className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold bg-zinc-100 hover:bg-white text-zinc-950"
                  >
                    <FolderOpen className="w-4 h-4" /> Choose Folder From Computer
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold bg-chrome-900 hover:bg-chrome-850 text-zinc-200 border border-chrome-750"
                  >
                    <UploadCloud className="w-4 h-4 text-emerald-400" /> Pick Individual Photos
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-4">
                {visibleAssets.map((asset) => {
                  const isSel = selectedAssetIds.has(asset.id)
                  return (
                    <div
                      key={asset.id}
                      className={`group bg-chrome-950 border overflow-hidden flex flex-col transition-all ${
                        isSel
                          ? 'border-emerald-500 ring-2 ring-emerald-500/40'
                          : 'border-chrome-800 hover:border-chrome-700'
                      }`}
                    >
                      <div
                        className="relative aspect-[3/4] cursor-pointer bg-chrome-900 overflow-hidden"
                        onClick={() => toggleAssetSelect(asset.id)}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={asset.url}
                          alt={asset.original_filename || 'Sample photo'}
                          className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                        />

                        {/* Top badges */}
                        <div className="absolute top-2 left-2 right-2 flex items-center justify-between gap-2">
                          <span
                            className={`text-3xs px-2 py-0.5 border font-bold uppercase ${
                              asset.asset_kind === 'ai_generated'
                                ? 'bg-emerald-950/90 text-emerald-300 border-emerald-500/70'
                                : 'bg-chrome-950/90 text-zinc-100 border-chrome-700'
                            }`}
                          >
                            {asset.asset_kind === 'ai_generated' ? 'AI Studio' : 'Sample'}
                          </span>
                          <span
                            className={`w-6 h-6 border flex items-center justify-center transition-colors ${
                              isSel
                                ? 'bg-emerald-500 border-emerald-400 text-zinc-950'
                                : 'bg-chrome-950/80 border-chrome-700 text-transparent group-hover:text-zinc-300'
                            }`}
                          >
                            <Check className="w-4 h-4" />
                          </span>
                        </div>

                        {/* Hover action bar */}
                        <div className="absolute inset-x-0 bottom-0 p-2 bg-gradient-to-t from-black/85 via-black/50 to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-1.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              setPreviewAssetId(asset.id)
                            }}
                            className="p-1.5 bg-chrome-900/95 border border-chrome-700 text-zinc-100 hover:bg-chrome-850"
                            title="Inspect fullscreen"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={busyAssetId === asset.id}
                            onClick={(e) => {
                              e.stopPropagation()
                              handlePromoteAsset(asset, true)
                            }}
                            className="p-1.5 bg-emerald-500 text-zinc-950 hover:bg-emerald-400"
                            title="Set as Primary Storefront Photo"
                          >
                            <Star className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={busyAssetId === asset.id}
                            onClick={(e) => {
                              e.stopPropagation()
                              handleDeleteAsset(asset.id)
                            }}
                            className="p-1.5 bg-chrome-900/95 border border-rose-700/70 text-rose-300 hover:bg-rose-950/80"
                            title="Delete photo"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="p-2.5 space-y-1">
                        <div className="text-2xs font-bold text-zinc-100 truncate">
                          {asset.original_filename || 'photo'}
                        </div>
                        <div className="flex items-center justify-between gap-1 text-3xs">
                          <span className="truncate text-zinc-400">
                            {asset.product?.title || 'Unassigned'}
                          </span>
                          {asset.is_approved_for_storefront && (
                            <span className="shrink-0 text-emerald-400 font-bold">LIVE ✓</span>
                          )}
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* =================================================================
          STAGE 2: AI COPYWRITER (Full-Width Side-by-Side Editorial Desk)
      ================================================================= */}
      {stage === 'copy' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left: Reference Photos + Trigger */}
          <div className="lg:col-span-5 bg-chrome-900 border border-chrome-800 p-5 space-y-4">
            <div className="space-y-1 border-b border-chrome-800 pb-3">
              <h2 className="text-sm font-bold text-zinc-100 flex items-center gap-2">
                <FileText className="w-4 h-4 text-emerald-400" />
                Reference Sample Photos
              </h2>
              <p className="text-2xs text-zinc-400">
                AI reads these photos plus your item&apos;s category, vendor, and color info to draft accurate product copy.
              </p>
            </div>

            {productRawSamples.length === 0 && selectedAssetIds.size === 0 ? (
              <div className="p-6 border border-dashed border-chrome-750 bg-chrome-950 text-center space-y-2">
                <p className="text-xs text-zinc-300 font-semibold">
                  No sample photos assigned yet
                </p>
                <p className="text-2xs text-zinc-400">
                  Assign photos in Vault &amp; Folders first — or generate draft copy from item metadata alone.
                </p>
                <button
                  type="button"
                  onClick={() => setStage('vault')}
                  className="inline-flex items-center gap-1 text-2xs font-bold text-emerald-400 hover:underline pt-1"
                >
                  Go to Vault &amp; Folders <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-2.5">
                {(selectedAssetIds.size > 0
                  ? allAssets.filter((a) => selectedAssetIds.has(a.id))
                  : productRawSamples
                )
                  .slice(0, 6)
                  .map((a) => (
                    <div
                      key={a.id}
                      className="aspect-[3/4] bg-chrome-950 border border-chrome-800 overflow-hidden"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={a.url} alt="" className="w-full h-full object-cover" />
                    </div>
                  ))}
              </div>
            )}

            <div className="space-y-1.5">
              <label className="text-2xs font-bold text-zinc-300 block">
                Tone / Styling Notes (Optional)
              </label>
              <textarea
                rows={3}
                value={customCopyPrompt}
                onChange={(e) => setCustomCopyPrompt(e.target.value)}
                placeholder="e.g. Mention handwoven zari border, breathable pure silk, festive evening wear..."
                className="w-full bg-chrome-950 border border-chrome-800 p-3 text-xs text-zinc-100"
              />
            </div>

            <Button
              onClick={handleGenerateCopy}
              isLoading={isGeneratingCopy}
              disabled={!selectedProductId}
              className="w-full py-2.5 bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-xs font-bold flex items-center justify-center gap-2"
            >
              <Sparkles className="w-4 h-4" />
              Generate Product Copy
            </Button>
          </div>

          {/* Right: Structured Review & Apply */}
          <div className="lg:col-span-7 bg-chrome-900 border border-chrome-800 p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-chrome-800 pb-3">
              <div>
                <h2 className="text-sm font-bold text-zinc-100">Review &amp; Apply Draft Copy</h2>
                <p className="text-2xs text-zinc-400">
                  Nothing is overwritten until you tick the fields you want and press Apply.
                </p>
              </div>
              {copyDraft && (
                <button
                  type="button"
                  onClick={() => setCopyDraft(null)}
                  className="text-2xs text-zinc-400 hover:text-zinc-100"
                >
                  Clear Draft
                </button>
              )}
            </div>

            {!copyDraft ? (
              <div className="py-16 text-center space-y-2 border border-dashed border-chrome-800 bg-chrome-950/60">
                <Sparkles className="w-8 h-8 text-emerald-400 mx-auto" />
                <p className="text-sm font-bold text-zinc-200">
                  Ready to write for &ldquo;{selectedProduct?.title || 'your item'}&rdquo;
                </p>
                <p className="text-xs text-zinc-400">
                  Click <strong>Generate Product Copy</strong> on the left to preview title, description, material, care notes, tags, and HSN code.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {copyDraft.confidence_notes && (
                  <div className="p-3 bg-amber-950/40 border border-amber-700/70 text-xs text-amber-200 flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{copyDraft.confidence_notes}</span>
                  </div>
                )}

                <label className="block space-y-1.5">
                  <span className="flex items-center gap-2 text-2xs font-bold text-zinc-200">
                    <input
                      type="checkbox"
                      checked={applyFields.title}
                      onChange={(e) => setApplyFields({ ...applyFields, title: e.target.checked })}
                      className="w-4 h-4 accent-emerald-500"
                    />
                    Storefront Title
                  </span>
                  <input
                    type="text"
                    value={copyDraft.title}
                    onChange={(e) => setCopyDraft({ ...copyDraft, title: e.target.value })}
                    className="w-full bg-chrome-950 border border-chrome-800 px-3 py-2 text-sm text-zinc-100 font-semibold"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="flex items-center gap-2 text-2xs font-bold text-zinc-200">
                    <input
                      type="checkbox"
                      checked={applyFields.description}
                      onChange={(e) =>
                        setApplyFields({ ...applyFields, description: e.target.checked })
                      }
                      className="w-4 h-4 accent-emerald-500"
                    />
                    Editorial Description
                  </span>
                  <textarea
                    rows={5}
                    value={copyDraft.description}
                    onChange={(e) => setCopyDraft({ ...copyDraft, description: e.target.value })}
                    className="w-full bg-chrome-950 border border-chrome-800 p-3 text-xs text-zinc-100 leading-relaxed"
                  />
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="block space-y-1">
                    <span className="flex items-center gap-2 text-2xs font-bold text-zinc-200">
                      <input
                        type="checkbox"
                        checked={applyFields.material}
                        onChange={(e) =>
                          setApplyFields({ ...applyFields, material: e.target.checked })
                        }
                        className="w-4 h-4 accent-emerald-500"
                      />
                      Material / Fabric
                    </span>
                    <input
                      type="text"
                      value={copyDraft.material}
                      onChange={(e) => setCopyDraft({ ...copyDraft, material: e.target.value })}
                      className="w-full bg-chrome-950 border border-chrome-800 px-3 py-2 text-xs text-zinc-100"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="flex items-center gap-2 text-2xs font-bold text-zinc-200">
                      <input
                        type="checkbox"
                        checked={applyFields.edition}
                        onChange={(e) =>
                          setApplyFields({ ...applyFields, edition: e.target.checked })
                        }
                        className="w-4 h-4 accent-emerald-500"
                      />
                      Edition / Drop Tag
                    </span>
                    <input
                      type="text"
                      value={copyDraft.edition || ''}
                      onChange={(e) => setCopyDraft({ ...copyDraft, edition: e.target.value })}
                      className="w-full bg-chrome-950 border border-chrome-800 px-3 py-2 text-xs text-zinc-100"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="flex items-center gap-2 text-2xs font-bold text-zinc-200">
                      <input
                        type="checkbox"
                        checked={applyFields.hsn}
                        onChange={(e) => setApplyFields({ ...applyFields, hsn: e.target.checked })}
                        className="w-4 h-4 accent-emerald-500"
                      />
                      Suggested HSN Code
                    </span>
                    <input
                      type="text"
                      value={copyDraft.suggested_hsn_code || ''}
                      onChange={(e) =>
                        setCopyDraft({ ...copyDraft, suggested_hsn_code: e.target.value })
                      }
                      className="w-full bg-chrome-950 border border-chrome-800 px-3 py-2 text-xs text-zinc-100"
                    />
                  </label>
                </div>

                {copyDraft.occasion_tags && copyDraft.occasion_tags.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <Tag className="w-3.5 h-3.5 text-zinc-400 mr-1" />
                    {copyDraft.occasion_tags.map((t) => (
                      <span
                        key={t}
                        className="px-2.5 py-0.5 text-3xs bg-chrome-950 border border-chrome-800 text-zinc-200 font-semibold"
                      >
                        {t}
                      </span>
                    ))}
                  </div>
                )}

                <div className="pt-3 border-t border-chrome-800 flex flex-wrap items-center justify-end gap-2.5">
                  <Button
                    onClick={() => setStage('photo')}
                    variant="terminal"
                    className="px-4 py-2 text-xs"
                  >
                    Next: Photo Studio <ArrowRight className="w-3.5 h-3.5 ml-1" />
                  </Button>
                  <Button
                    onClick={handleApplyCopyToProduct}
                    isLoading={isApplyingCopy}
                    className="px-5 py-2 bg-zinc-100 hover:bg-white text-zinc-950 text-xs font-bold flex items-center gap-2"
                  >
                    <Send className="w-4 h-4" /> Apply Selected Fields to Product
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* =================================================================
          STAGE 3: AI PHOTO STUDIO (Lush Before/After Stage + Preset Cards)
      ================================================================= */}
      {stage === 'photo' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left: Style Presets & Controls */}
          <div className="lg:col-span-5 bg-chrome-900 border border-chrome-800 p-5 space-y-4">
            <div className="space-y-1 border-b border-chrome-800 pb-3">
              <h2 className="text-sm font-bold text-zinc-100 flex items-center gap-2">
                <Wand2 className="w-4 h-4 text-emerald-400" />
                Choose Studio Look
              </h2>
              <p className="text-2xs text-zinc-400">
                Every preset locks color, weave, embroidery, and border fidelity to your reference garment.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {STUDIO_PHOTO_PRESETS.map((preset) => {
                const active = selectedPresetId === preset.id
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      setSelectedPresetId(preset.id)
                      setAspectRatio(preset.defaultAspect)
                    }}
                    className={`p-3 border text-left transition-all flex flex-col justify-between gap-2 ${
                      active
                        ? 'bg-emerald-950/35 border-emerald-500 ring-1 ring-emerald-500/40'
                        : 'bg-chrome-950 border-chrome-800 hover:border-chrome-700'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-zinc-100">{preset.label}</span>
                        {active && <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />}
                      </div>
                      <p className="text-3xs text-zinc-400 mt-1 leading-snug">{preset.shortDesc}</p>
                    </div>
                    <div className="flex items-center justify-between text-3xs pt-1 border-t border-chrome-800/70">
                      <span className="text-zinc-400 truncate">{preset.bestFor}</span>
                      <span className="font-bold text-zinc-300 shrink-0 ml-1">
                        {preset.defaultAspect}
                      </span>
                    </div>
                  </button>
                )
              })}
            </div>

            <div className="space-y-2 pt-1">
              <div className="flex items-center gap-2">
                <span className="text-2xs font-bold text-zinc-300">Aspect Ratio:</span>
                {(['3:4', '4:5', '1:1'] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setAspectRatio(r)}
                    className={`px-3 py-1.5 text-2xs border font-semibold ${
                      aspectRatio === r
                        ? 'bg-zinc-100 text-zinc-950 border-zinc-100'
                        : 'bg-chrome-950 text-zinc-300 border-chrome-800 hover:bg-chrome-850'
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
                placeholder="Optional styling note (e.g. subtle gold jhumkas, front facing, soft shadow)..."
                className="w-full bg-chrome-950 border border-chrome-800 p-3 text-xs text-zinc-100"
              />
            </div>

            <Button
              onClick={handleGenerateStudioPhoto}
              isLoading={isGeneratingImage}
              disabled={!selectedProductId}
              className="w-full py-2.5 bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-xs font-bold flex items-center justify-center gap-2"
            >
              <Wand2 className="w-4 h-4" />
              Generate Studio Photo
            </Button>
          </div>

          {/* Right: Huge Side-by-Side Before & After Showcase */}
          <div className="lg:col-span-7 bg-chrome-900 border border-chrome-800 p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-chrome-800 pb-3">
              <div>
                <h2 className="text-sm font-bold text-zinc-100">Before &amp; After Studio Stage</h2>
                <p className="text-2xs text-zinc-400">
                  Compare the original sample side-by-side against the AI render before publishing.
                </p>
              </div>
              {activeGeneratedAsset?.is_approved_for_storefront && (
                <span className="px-2.5 py-1 text-3xs bg-emerald-950/50 border border-emerald-700 text-emerald-300 font-bold uppercase">
                  Approved on Storefront ✓
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* BEFORE: Raw Sample */}
              <div className="space-y-2">
                <div className="text-3xs uppercase font-bold tracking-wider text-zinc-400">
                  Before • Raw Sample Reference
                </div>
                <div className="aspect-[3/4] bg-chrome-950 border border-chrome-800 overflow-hidden flex items-center justify-center">
                  {selectedSampleForCompare ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={selectedSampleForCompare.url}
                      alt="Raw sample"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="p-6 text-center text-xs text-zinc-400 space-y-2">
                      <ImageIcon className="w-8 h-8 mx-auto text-zinc-500" />
                      <p>Assign a raw sample photo in Vault &amp; Folders for best accuracy.</p>
                    </div>
                  )}
                </div>
              </div>

              {/* AFTER: AI Generated */}
              <div className="space-y-2">
                <div className="text-3xs uppercase font-bold tracking-wider text-emerald-400">
                  After • AI Studio Output
                </div>
                <div className="aspect-[3/4] bg-chrome-950 border border-emerald-700/60 overflow-hidden flex items-center justify-center">
                  {isGeneratingImage ? (
                    <div className="p-6 text-center space-y-2">
                      <RefreshCw className="w-8 h-8 animate-spin text-emerald-400 mx-auto" />
                      <p className="text-xs font-semibold text-zinc-200">Rendering studio look...</p>
                    </div>
                  ) : activeGeneratedAsset ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={activeGeneratedAsset.url}
                      alt="AI generated studio view"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="p-6 text-center text-xs text-zinc-400 space-y-2">
                      <Sparkles className="w-8 h-8 mx-auto text-emerald-500" />
                      <p>Pick a preset and click Generate Studio Photo to preview your render here.</p>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {activeGeneratedAsset && activeGeneratedAsset.id && (
              <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-chrome-800">
                <button
                  type="button"
                  onClick={() => handlePromoteAsset(activeGeneratedAsset, false)}
                  disabled={busyAssetId === activeGeneratedAsset.id}
                  className="px-4 py-2 text-xs font-semibold bg-chrome-950 hover:bg-chrome-850 border border-chrome-750 text-zinc-100"
                >
                  Add to Product Gallery
                </button>
                <button
                  type="button"
                  onClick={() => handlePromoteAsset(activeGeneratedAsset, true)}
                  disabled={busyAssetId === activeGeneratedAsset.id}
                  className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-bold bg-zinc-100 hover:bg-white text-zinc-950"
                >
                  <Star className="w-4 h-4" /> Approve &amp; Set as Primary Photo
                </button>
              </div>
            )}

            {/* Filmstrip of Generated Shots */}
            {productAiOutputs.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-chrome-800">
                <div className="text-3xs uppercase font-bold text-zinc-400">
                  Generated Variations ({productAiOutputs.length})
                </div>
                <div className="flex gap-2.5 overflow-x-auto pb-1 sidebar-scroller">
                  {productAiOutputs.map((shot) => {
                    const active = activeGeneratedAsset?.id === shot.id
                    return (
                      <button
                        key={shot.id}
                        type="button"
                        onClick={() => setActiveGeneratedId(shot.id)}
                        className={`relative shrink-0 w-20 aspect-[3/4] overflow-hidden border transition-all ${
                          active
                            ? 'border-emerald-500 ring-2 ring-emerald-500/40'
                            : 'border-chrome-800 hover:border-chrome-700'
                        }`}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={shot.url} alt="" className="w-full h-full object-cover" />
                        {shot.is_approved_for_storefront && (
                          <span className="absolute bottom-1 right-1 w-4 h-4 rounded-full bg-emerald-500 text-zinc-950 flex items-center justify-center">
                            <Check className="w-3 h-3" />
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* =================================================================
          STAGE 4: ACTIVITY, PROVIDER STATUS & ENV KEYS
      ================================================================= */}
      {stage === 'jobs' && (
        <div className="space-y-4">
          {runtime && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="bg-chrome-900 border border-chrome-800 p-4 space-y-2">
                <div className="text-3xs uppercase font-bold text-zinc-400 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-emerald-400" /> Active AI Engine
                </div>
                <div className="text-base font-bold text-zinc-100">
                  {runtime.testMode ? 'Offline Test Mode' : `${runtime.textProvider.toUpperCase()} Live`}
                </div>
                <p className="text-2xs text-zinc-400">
                  Text: <strong>{runtime.textProvider}</strong> · Images:{' '}
                  <strong>{runtime.imageProvider}</strong>
                </p>
              </div>

              <div className="bg-chrome-900 border border-chrome-800 p-4 space-y-2">
                <div className="text-3xs uppercase font-bold text-zinc-400">Provider Keys</div>
                <div className="space-y-1 text-2xs">
                  <div className="flex justify-between">
                    <span>GEMINI_API_KEY</span>
                    <span className={runtime.geminiConfigured ? 'text-emerald-400 font-bold' : 'text-amber-400 font-bold'}>
                      {runtime.geminiConfigured ? 'Ready ✓' : 'Not set'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>OPENAI_API_KEY</span>
                    <span className={runtime.openaiConfigured ? 'text-emerald-400 font-bold' : 'text-zinc-400'}>
                      {runtime.openaiConfigured ? 'Ready ✓' : 'Optional'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>FAL_API_KEY</span>
                    <span className={runtime.falConfigured ? 'text-emerald-400 font-bold' : 'text-zinc-400'}>
                      {runtime.falConfigured ? 'Ready ✓' : 'Optional'}
                    </span>
                  </div>
                </div>
              </div>

              <div className="bg-chrome-900 border border-chrome-800 p-4 space-y-2">
                <div className="text-3xs uppercase font-bold text-zinc-400">Daily Safety Quota</div>
                <div className="text-base font-bold text-zinc-100 tabular-nums">
                  {todayJobCount} / {runtime.dailyJobLimit} jobs
                </div>
                <div className="h-2 bg-chrome-950 border border-chrome-800 overflow-hidden">
                  <div className="h-full bg-emerald-500" style={{ width: `${dailyPct}%` }} />
                </div>
              </div>
            </div>
          )}

          <div className="bg-chrome-900 border border-chrome-800 overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-chrome-950 border-b border-chrome-800 text-3xs uppercase tracking-wider text-zinc-400">
                  <th className="py-3 px-4 font-bold">Type</th>
                  <th className="py-3 px-4 font-bold">Product</th>
                  <th className="py-3 px-4 font-bold">Provider / Model</th>
                  <th className="py-3 px-4 font-bold">Preset</th>
                  <th className="py-3 px-4 font-bold">Speed</th>
                  <th className="py-3 px-4 font-bold">Est. Cost</th>
                  <th className="py-3 px-4 font-bold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-chrome-800">
                {jobs.map((job) => (
                  <tr key={job.id} className="hover:bg-chrome-850">
                    <td className="py-3 px-4 font-bold uppercase text-2xs">
                      {job.job_type === 'copywriting' ? 'Copywriter' : 'Photo Studio'}
                    </td>
                    <td className="py-3 px-4 text-zinc-200">{job.product?.title || '—'}</td>
                    <td className="py-3 px-4 text-zinc-400">
                      {job.provider} {job.model_name ? `(${job.model_name})` : ''}
                    </td>
                    <td className="py-3 px-4 text-zinc-400">{job.preset_id || '—'}</td>
                    <td className="py-3 px-4 tabular-nums text-zinc-300">{job.duration_ms}ms</td>
                    <td className="py-3 px-4 tabular-nums text-zinc-200">
                      ${Number(job.estimated_cost_usd || 0).toFixed(4)}
                    </td>
                    <td className="py-3 px-4">
                      <span className="px-2 py-0.5 text-3xs uppercase font-bold border bg-emerald-950/50 text-emerald-300 border-emerald-700/70">
                        {job.status}
                      </span>
                    </td>
                  </tr>
                ))}
                {jobs.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-xs text-zinc-400">
                      No AI jobs recorded yet. Run the Copywriter or Photo Studio to see logs here.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* =================================================================
          FLOATING SELECTION ACTION DOCK (Figma / macOS style)
      ================================================================= */}
      {selectedAssetIds.size > 0 && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-40 max-w-[95vw] bg-chrome-900 border-2 border-emerald-500/80 shadow-2xl px-4 py-2.5 flex flex-wrap items-center gap-2.5">
          <span className="text-xs font-bold text-emerald-400 whitespace-nowrap">
            {selectedAssetIds.size} selected
          </span>

          <button
            type="button"
            onClick={handleAssignSelectedToProduct}
            disabled={!selectedProductId}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-2xs font-bold bg-emerald-500 hover:bg-emerald-400 text-zinc-950 disabled:opacity-50"
          >
            <Link2 className="w-3.5 h-3.5" />
            Assign to Item
          </button>

          <div className="relative">
            <button
              type="button"
              onClick={() => setMoveMenuOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-2xs font-semibold bg-chrome-950 hover:bg-chrome-850 border border-chrome-750 text-zinc-200"
            >
              <FolderInput className="w-3.5 h-3.5" /> Move
            </button>
            {moveMenuOpen && (
              <div className="absolute bottom-full mb-2 left-0 w-52 bg-chrome-900 border border-chrome-750 shadow-2xl py-1 max-h-56 overflow-y-auto sidebar-scroller">
                <button
                  type="button"
                  onClick={() => handleMoveSelectedToFolder(null)}
                  className="w-full text-left px-3 py-1.5 text-2xs text-zinc-300 hover:bg-chrome-850"
                >
                  Root (No Folder)
                </button>
                {folders.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => handleMoveSelectedToFolder(f.id)}
                    className="w-full text-left px-3 py-1.5 text-2xs text-zinc-200 hover:bg-chrome-850 truncate"
                  >
                    {f.full_path}
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setStage('copy')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-2xs font-semibold bg-chrome-950 hover:bg-chrome-850 border border-chrome-750 text-zinc-200"
          >
            <FileText className="w-3.5 h-3.5 text-emerald-400" /> Write Copy
          </button>

          <button
            type="button"
            onClick={() => setStage('photo')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-2xs font-semibold bg-chrome-950 hover:bg-chrome-850 border border-chrome-750 text-zinc-200"
          >
            <Wand2 className="w-3.5 h-3.5 text-cyan-400" /> Studio Shots
          </button>

          <button
            type="button"
            onClick={() => setSelectedAssetIds(new Set())}
            className="p-1.5 text-zinc-400 hover:text-zinc-100"
            title="Clear selection"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* =================================================================
          BOTTOM-RIGHT UPLOAD PROGRESS TOAST
      ================================================================= */}
      {uploadQueue.length > 0 && (
        <div className="fixed bottom-5 right-5 z-40 w-80 max-w-[90vw] bg-chrome-900 border border-chrome-750 shadow-2xl overflow-hidden">
          <div className="p-3 bg-chrome-950 flex items-center justify-between gap-2 border-b border-chrome-800">
            <button
              type="button"
              onClick={() => setQueueExpanded((v) => !v)}
              className="text-2xs font-bold text-zinc-100 flex items-center gap-2"
            >
              <UploadCloud className="w-4 h-4 text-emerald-400" />
              <span>
                Uploading {uploadDoneCount}/{uploadQueue.length} ({uploadPct}%)
              </span>
            </button>
            <button
              type="button"
              onClick={() => setUploadQueue([])}
              className="text-zinc-400 hover:text-zinc-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="h-1.5 bg-chrome-950">
            <div
              className="h-full bg-emerald-500 transition-all duration-300"
              style={{ width: `${uploadPct}%` }}
            />
          </div>
          {queueExpanded && (
            <div className="max-h-40 overflow-y-auto sidebar-scroller divide-y divide-chrome-800/70">
              {uploadQueue.slice(0, 30).map((q) => (
                <div key={q.id} className="px-3 py-1.5 flex items-center justify-between gap-2 text-3xs">
                  <span className="truncate text-zinc-300">{q.relativePath}</span>
                  <span
                    className={`shrink-0 font-bold uppercase ${
                      q.status === 'done'
                        ? 'text-emerald-400'
                        : q.status === 'error'
                          ? 'text-rose-400'
                          : q.status === 'skipped'
                            ? 'text-amber-400'
                            : 'text-cyan-400'
                    }`}
                  >
                    {q.status}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* =================================================================
          GALLERY LIGHTBOX (Prev / Next + Quick Actions)
      ================================================================= */}
      {previewAsset && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
          onClick={() => setPreviewAssetId(null)}
        >
          <div
            className="bg-chrome-900 border border-chrome-750 max-w-4xl w-full p-4 space-y-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-bold text-zinc-100 flex items-center gap-2 truncate">
                  <Layers className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span className="truncate">{previewAsset.original_filename || 'Asset Preview'}</span>
                </div>
                <div className="text-3xs text-zinc-400">
                  {previewAsset.folder?.full_path || 'Root'} · {formatFileSize(previewAsset.file_size_bytes)} ·{' '}
                  {previewAsset.asset_kind === 'ai_generated' ? 'AI Studio' : 'Raw Sample'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPreviewAssetId(null)}
                className="p-1.5 text-zinc-400 hover:text-zinc-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="relative bg-chrome-950 border border-chrome-800 flex items-center justify-center max-h-[65vh] overflow-hidden">
              {previewIndex > 0 && (
                <button
                  type="button"
                  onClick={() => setPreviewAssetId(visibleAssets[previewIndex - 1]!.id)}
                  className="absolute left-3 p-2 bg-chrome-900/90 border border-chrome-700 text-zinc-100 hover:bg-chrome-850"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
              )}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={previewAsset.url}
                alt={previewAsset.original_filename || 'Preview'}
                className="max-h-[65vh] object-contain"
              />
              {previewIndex < visibleAssets.length - 1 && (
                <button
                  type="button"
                  onClick={() => setPreviewAssetId(visibleAssets[previewIndex + 1]!.id)}
                  className="absolute right-3 p-2 bg-chrome-900/90 border border-chrome-700 text-zinc-100 hover:bg-chrome-850"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={() => handleDeleteAsset(previewAsset.id)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-2xs border border-rose-700/70 text-rose-300 hover:bg-rose-950/50"
              >
                <Trash2 className="w-3.5 h-3.5" /> Delete
              </button>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => handlePromoteAsset(previewAsset, false)}
                  className="px-3.5 py-1.5 text-2xs font-semibold bg-chrome-950 border border-chrome-750 text-zinc-100 hover:bg-chrome-850"
                >
                  Add to Product Gallery
                </button>
                <button
                  type="button"
                  onClick={() => handlePromoteAsset(previewAsset, true)}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 text-2xs font-bold bg-zinc-100 hover:bg-white text-zinc-950"
                >
                  <Star className="w-3.5 h-3.5" /> Set as Primary
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
