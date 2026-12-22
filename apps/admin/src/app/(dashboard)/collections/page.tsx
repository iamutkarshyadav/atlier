'use client'

import React, { useState, useEffect, useRef, useMemo } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import {
  Plus,
  Trash2,
  Edit3,
  X,
  RefreshCw,
  Upload,
  Image as ImageIcon,
  ChevronDown,
  ChevronRight,
  FolderTree,
  Search,
  Check,
  AlertCircle,
  Eye,
  EyeOff,
  Sparkles,
} from 'lucide-react'
import { Button } from '@repo/ui'
import { triggerStorefrontRevalidation } from '@/lib/revalidate'
import { createBrowserClient } from '@repo/supabase/browser'
import type {
  Category,
  Product,
  CollectionWithRelations,
  CollectionGroupType,
} from '@repo/supabase/utils'
import { PageShell, PageHeader, StatCard } from '@/components/ui/PageShell'
import { SlideOverDrawer } from '@/components/ui/SlideOverDrawer'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { ConfirmModal } from '@/components/ui/ConfirmModal'

const CURATED_PRESETS = [
  {
    label: 'Festivals & Celebrations',
    url: 'https://images.unsplash.com/photo-1610030469983-98e550d6193c?auto=format&fit=crop&w=1200&q=85',
  },
  {
    label: 'Royal Weddings',
    url: 'https://images.unsplash.com/photo-1583391733956-3750e0ff4e8b?auto=format&fit=crop&w=1200&q=85',
  },
  {
    label: 'Resort & Travel',
    url: 'https://images.unsplash.com/photo-1556905055-8f358a7a47b2?auto=format&fit=crop&w=1200&q=85',
  },
  {
    label: 'Minimalist Workwear',
    url: 'https://images.unsplash.com/photo-1541099649105-f69ad21f3246?auto=format&fit=crop&w=1200&q=85',
  },
  {
    label: 'Autumn Capsule',
    url: 'https://images.unsplash.com/photo-1551028719-00167b16eac5?auto=format&fit=crop&w=1200&q=85',
  },
]

const FORM_ID = 'collection-editor-form'

export default function AdminCollectionsPage() {
  const [collections, setCollections] = useState<CollectionWithRelations[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [isLoading, setIsLoading] = useState(true)

  // Drawer & Form State
  const [isDrawerOpen, setIsDrawerOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [groupType, setGroupType] = useState<CollectionGroupType>('occasion')
  const [description, setDescription] = useState('')
  const [imageUrl, setImageUrl] = useState('')
  const [displayOrder, setDisplayOrder] = useState('1')
  const [isActive, setIsActive] = useState(true)
  const [showInNavbar, setShowInNavbar] = useState(true)
  const [showOnHome, setShowOnHome] = useState(true)
  const [selectedCategoryIds, setSelectedCategoryIds] = useState<string[]>([])
  const [selectedProductIds, setSelectedProductIds] = useState<string[]>([])

  const [isUploading, setIsUploading] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null)
  const [expandedCategories, setExpandedCategories] = useState<Set<string>>(new Set())

  // Delete confirmation modal
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string } | null>(null)
  const [isDeleting, setIsDeleting] = useState(false)

  // Toolbar state
  const [searchQuery, setSearchQuery] = useState('')
  const [typeFilter, setTypeFilter] = useState<'all' | CollectionGroupType>('all')
  const searchInputRef = useRef<HTMLInputElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Keyboard shortcut '/'
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === '/' &&
        document.activeElement?.tagName !== 'INPUT' &&
        document.activeElement?.tagName !== 'TEXTAREA' &&
        document.activeElement?.tagName !== 'SELECT'
      ) {
        e.preventDefault()
        searchInputRef.current?.focus()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [])

  // Auto-dismiss feedback toast
  useEffect(() => {
    if (!feedback) return
    const timer = setTimeout(() => setFeedback(null), 4000)
    return () => clearTimeout(timer)
  }, [feedback])

  const loadData = async () => {
    setIsLoading(true)
    try {
      const [colRes, catRes] = await Promise.all([
        fetch('/api/admin/collections', { cache: 'no-store' }),
        fetch('/api/admin/categories', { cache: 'no-store' }),
      ])
      const colJson = await colRes.json()
      const catJson = await catRes.json()

      if (colJson.success && colJson.collections) {
        setCollections(colJson.collections)
      }
      if (catJson.success && catJson.categories) {
        setCategories(catJson.categories)
      }

      try {
        const invRes = await fetch('/api/admin/storefront-inventory', { cache: 'no-store' })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null)
        if (Array.isArray(invRes?.products)) {
          setProducts(invRes.products)
        }
      } catch {}
    } catch {
      setFeedback({ type: 'error', message: 'Failed to load collections.' })
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    loadData()

    const supabase = createBrowserClient()
    const channel = supabase
      .channel('admin_collections_realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'collections' }, () => {
        loadData()
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'storefront_config' }, () => {
        loadData()
      })
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [])

  // Category Tree
  const { parentCategories, subcategoriesMap } = useMemo(() => {
    const parents = categories
      .filter((c) => !c.parent_id)
      .sort((a, b) => (a.display_order || 0) - (b.display_order || 0))
    const subMap: Record<string, Category[]> = {}
    categories.forEach((c) => {
      if (c.parent_id) {
        if (!subMap[c.parent_id]) subMap[c.parent_id] = []
        subMap[c.parent_id].push(c)
      }
    })
    Object.keys(subMap).forEach((pId) => {
      subMap[pId].sort((a, b) => (a.display_order || 0) - (b.display_order || 0))
    })
    return { parentCategories: parents, subcategoriesMap: subMap }
  }, [categories])

  // Category product count map
  const categoryProductCounts = useMemo(() => {
    const map: Record<string, number> = {}
    categories.forEach((c) => {
      map[c.id] = 0
    })
    products.forEach((p) => {
      if (p.category_id && map[p.category_id] !== undefined) {
        map[p.category_id]++
      }
    })
    return map
  }, [categories, products])

  // Counts for KPI ribbon & filter pills
  const counts = useMemo(() => {
    let active = 0
    let occasion = 0
    let collection = 0
    let season = 0
    let capsule = 0
    let resolvedGarments = 0
    collections.forEach((c) => {
      if (c.is_active) active++
      if (c.group_type === 'occasion') occasion++
      else if (c.group_type === 'collection') collection++
      else if (c.group_type === 'season') season++
      else if (c.group_type === 'capsule') capsule++
      resolvedGarments += c.product_count ?? 0
    })
    return { active, occasion, collection, season, capsule, resolvedGarments }
  }, [collections])

  // Filtered collections
  const filteredCollections = useMemo(() => {
    return collections.filter((c) => {
      if (typeFilter !== 'all' && c.group_type !== typeFilter) return false
      if (!searchQuery.trim()) return true
      const q = searchQuery.toLowerCase().trim()
      return (
        c.name.toLowerCase().includes(q) ||
        c.slug.toLowerCase().includes(q) ||
        (c.description || '').toLowerCase().includes(q)
      )
    })
  }, [collections, typeFilter, searchQuery])

  // Open Drawer to Add
  const openAdd = () => {
    setEditingId(null)
    setName('')
    setSlug('')
    setGroupType('occasion')
    setDescription('')
    setImageUrl('')
    setDisplayOrder(String(collections.length + 1))
    setIsActive(true)
    setShowInNavbar(true)
    setShowOnHome(true)
    setSelectedCategoryIds([])
    setSelectedProductIds([])
    setIsDrawerOpen(true)
  }

  // Open Drawer to Edit
  const startEdit = (col: CollectionWithRelations) => {
    setEditingId(col.id)
    setName(col.name)
    setSlug(col.slug)
    setGroupType(col.group_type || 'occasion')
    setDescription(col.description || '')
    setImageUrl(col.image_url || '')
    setDisplayOrder(String(col.display_order || 1))
    setIsActive(col.is_active ?? true)
    setShowInNavbar(col.show_in_navbar ?? true)
    setShowOnHome(col.show_on_home ?? true)
    setSelectedCategoryIds(col.category_ids || [])
    setSelectedProductIds(col.product_ids || [])
    setIsDrawerOpen(true)
  }

  const cancelForm = () => {
    setIsDrawerOpen(false)
  }

  // File Upload
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    setIsUploading(true)
    try {
      const formData = new FormData()
      formData.append('file', file)
      formData.append('folder', 'collections')

      const res = await fetch('/api/admin/upload', {
        method: 'POST',
        body: formData,
      })

      const json = await res.json()
      if (json.success && json.publicUrl) {
        setImageUrl(json.publicUrl)
        setFeedback({ type: 'success', message: 'Image uploaded to product media storage.' })
      } else {
        setFeedback({ type: 'error', message: json.error || 'Failed to upload image' })
      }
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Upload failed' })
    } finally {
      setIsUploading(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  // Category Picker toggle
  const toggleCategorySelection = (catId: string) => {
    setSelectedCategoryIds((prev) => {
      const isParent = parentCategories.some((p) => p.id === catId)
      const children = subcategoriesMap[catId] || []

      if (prev.includes(catId)) {
        if (isParent && children.length > 0) {
          const childIds = new Set(children.map((c) => c.id))
          return prev.filter((id) => id !== catId && !childIds.has(id))
        }
        return prev.filter((id) => id !== catId)
      } else {
        if (isParent && children.length > 0) {
          const childIds = children.map((c) => c.id)
          return Array.from(new Set([...prev, catId, ...childIds]))
        }
        return [...prev, catId]
      }
    })
  }

  // Save Collection
  const handleSaveCollection = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return

    setIsSaving(true)
    try {
      const generatedSlug =
        slug.trim() ||
        name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')

      const res = await fetch('/api/admin/collections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: editingId || undefined,
          name: name.trim(),
          slug: generatedSlug,
          group_type: groupType,
          description: description.trim() || null,
          image_url: imageUrl.trim() || null,
          display_order: parseInt(displayOrder, 10) || 1,
          is_active: isActive,
          show_in_navbar: showInNavbar,
          show_on_home: showOnHome,
          category_ids: selectedCategoryIds,
          product_ids: selectedProductIds,
        }),
      })

      const json = await res.json()
      if (json.success) {
        await Promise.all([
          triggerStorefrontRevalidation({ path: '/' }),
          triggerStorefrontRevalidation({ path: '/shop' }),
        ])
        setFeedback({
          type: 'success',
          message: editingId ? `"${name}" updated.` : `"${name}" published.`,
        })
        cancelForm()
        loadData()
      } else {
        setFeedback({ type: 'error', message: json.error || 'Failed to save collection' })
      }
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Save failed' })
    } finally {
      setIsSaving(false)
    }
  }

  // Confirm Delete Collection
  const handleConfirmDelete = async () => {
    if (!deleteTarget) return
    setIsDeleting(true)
    try {
      const res = await fetch(`/api/admin/collections?id=${encodeURIComponent(deleteTarget.id)}`, {
        method: 'DELETE',
      })
      const json = await res.json()
      if (json.success) {
        await Promise.all([
          triggerStorefrontRevalidation({ path: '/' }),
          triggerStorefrontRevalidation({ path: '/shop' }),
        ])
        setFeedback({ type: 'success', message: `"${deleteTarget.name}" removed.` })
        setDeleteTarget(null)
        loadData()
      } else {
        setFeedback({ type: 'error', message: json.error || 'Failed to delete collection' })
      }
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Delete failed' })
    } finally {
      setIsDeleting(false)
    }
  }

  // Toggle Active State via partial PATCH with optimistic rollback
  const toggleActiveState = async (col: CollectionWithRelations) => {
    const nextActive = !col.is_active
    setCollections((prev) =>
      prev.map((c) => (c.id === col.id ? { ...c, is_active: nextActive } : c))
    )

    try {
      const res = await fetch('/api/admin/collections', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: col.id,
          is_active: nextActive,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to update collection status')
      }
      setFeedback({
        type: 'success',
        message: `"${col.name}" is now ${nextActive ? 'active' : 'hidden'}.`,
      })
      triggerStorefrontRevalidation({ path: '/' }).catch(() => {})
    } catch (err: any) {
      setCollections((prev) =>
        prev.map((c) => (c.id === col.id ? { ...c, is_active: col.is_active } : c))
      )
      setFeedback({
        type: 'error',
        message: err?.message || `Failed to update "${col.name}" status`,
      })
    }
  }

  return (
    <PageShell>
      {/* Unified Header */}
      <PageHeader
        title="Collections & Occasions"
        description="Curate multi-category merchandising edits, festive drops, and lifestyle occasions across the storefront."
        badge={
          <span className="px-2 py-0.5 rounded-full text-3xs font-medium bg-chrome-900 border border-chrome-800 text-zinc-400 tabular-nums">
            {collections.length} {collections.length === 1 ? 'curation' : 'curations'}
          </span>
        }
        actions={
          <>
            <Link
              href="/categories"
              className="min-h-[34px] px-3 py-1.5 rounded-md text-xs font-medium bg-chrome-900 text-zinc-200 border border-chrome-800 hover:bg-chrome-850 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <FolderTree className="w-3.5 h-3.5 text-zinc-400" />
              <span>Categories</span>
            </Link>

            <Button
              variant="terminal"
              size="sm"
              onClick={loadData}
              isLoading={isLoading}
              className="min-h-[34px] px-3 rounded-md bg-chrome-900 border-chrome-800 text-zinc-200 hover:bg-chrome-850 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5 text-zinc-400" />
              <span>Refresh</span>
            </Button>

            <Button
              variant="default"
              size="sm"
              onClick={openAdd}
              className="min-h-[34px] px-3.5 rounded-md bg-zinc-100 hover:bg-white text-zinc-950 font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shadow-xs"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Collection</span>
            </Button>
          </>
        }
      />

      {/* Compact KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard
          label="Total Curations"
          value={collections.length}
          hint="Occasions, edits, seasons & capsules"
        />
        <StatCard
          label="Active Live"
          value={counts.active}
          hint={`${collections.length - counts.active} hidden`}
          tone="emerald"
        />
        <StatCard
          label="Occasions"
          value={counts.occasion}
          hint="Lifestyle & event groupings"
        />
        <StatCard
          label="Garments Mapped"
          value={counts.resolvedGarments}
          hint="Resolved across curations"
        />
      </div>

      {/* Unified Search & Filter Toolbar */}
      <div className="flex flex-col lg:flex-row justify-between items-stretch lg:items-center gap-3 p-3 bg-chrome-900 border border-chrome-800 rounded-lg">
        {/* Search Input */}
        <div className="flex-1 max-w-md relative">
          <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search collections or occasions by name or slug..."
            className="w-full h-9 bg-chrome-950 border border-chrome-800 rounded-md pl-9 pr-10 text-xs text-zinc-100 placeholder-zinc-500 focus:outline-none focus:border-emerald-500 transition-colors"
          />
          <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center">
            {searchQuery ? (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="p-1 text-zinc-400 hover:text-zinc-100 rounded transition-colors"
                title="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            ) : (
              <kbd className="hidden sm:inline-block px-1.5 py-0.5 text-3xs font-mono bg-chrome-900 text-zinc-400 border border-chrome-800 rounded pointer-events-none">
                /
              </kbd>
            )}
          </div>
        </div>

        {/* Group Type Segmented Filter */}
        <div className="inline-flex items-center p-0.5 bg-chrome-950 border border-chrome-800 rounded-md gap-0.5 overflow-x-auto">
          {(
            [
              { id: 'all', label: 'All', count: collections.length },
              { id: 'occasion', label: 'Occasions', count: counts.occasion },
              { id: 'collection', label: 'Collections', count: counts.collection },
              { id: 'season', label: 'Seasons', count: counts.season },
              { id: 'capsule', label: 'Capsules', count: counts.capsule },
            ] as const
          ).map((opt) => {
            const active = typeFilter === opt.id
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setTypeFilter(opt.id)}
                className={`whitespace-nowrap px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                  active
                    ? 'bg-chrome-850 text-zinc-100 shadow-xs'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                <span>{opt.label}</span>
                <span className="ml-1.5 text-3xs tabular-nums text-zinc-500">{opt.count}</span>
              </button>
            )
          })}
        </div>
      </div>

      {/* Collections Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {filteredCollections.map((col) => {
          const mappedCats = categories.filter((c) => (col.category_ids || []).includes(c.id))

          return (
            <article
              key={col.id}
              className={`bg-chrome-900 border border-chrome-800 hover:border-chrome-700 rounded-lg overflow-hidden flex flex-col justify-between transition-colors ${
                !col.is_active ? 'opacity-70' : ''
              }`}
            >
              <div>
                {/* Media + Metadata */}
                <div className="flex flex-col sm:flex-row gap-4 p-4">
                  <div className="relative h-32 sm:h-28 sm:w-40 w-full rounded-md bg-chrome-950 border border-chrome-800 shrink-0 overflow-hidden flex items-center justify-center">
                    {col.image_url ? (
                      <Image
                        src={col.image_url}
                        alt={col.name}
                        fill
                        unoptimized
                        className="object-cover"
                      />
                    ) : (
                      <ImageIcon className="w-5 h-5 text-zinc-600" />
                    )}
                  </div>

                  <div className="flex-1 min-w-0 space-y-1.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <StatusBadge
                        status={col.is_active ? 'emerald' : 'neutral'}
                        dot
                        className="rounded-full"
                      >
                        {col.is_active ? 'Active' : 'Hidden'}
                      </StatusBadge>
                      <span className="text-3xs font-medium capitalize px-2 py-0.5 rounded-full bg-chrome-950 border border-chrome-800 text-zinc-300">
                        {col.group_type}
                      </span>
                      <span className="text-3xs text-zinc-500 tabular-nums">
                        Order #{col.display_order}
                      </span>
                    </div>

                    <h2 className="text-sm font-semibold text-zinc-100 leading-snug truncate">
                      {col.name}
                    </h2>
                    <span className="text-3xs font-mono text-zinc-500 block truncate">
                      ?collection={col.slug}
                    </span>

                    {col.description && (
                      <p className="text-xs text-zinc-400 line-clamp-2 leading-relaxed">
                        {col.description}
                      </p>
                    )}
                  </div>
                </div>

                {/* Scope & Surfaces */}
                <div className="px-4 py-2.5 border-t border-chrome-800 bg-chrome-950/50 flex flex-wrap items-center justify-between gap-2 text-3xs">
                  <div className="flex items-center gap-3 text-zinc-400 tabular-nums">
                    <span className="inline-flex items-center gap-1.5">
                      <FolderTree className="w-3.5 h-3.5 text-zinc-500" />
                      <span>
                        <strong className="text-zinc-200 font-semibold">{mappedCats.length}</strong>{' '}
                        {mappedCats.length === 1 ? 'category' : 'categories'}
                      </span>
                    </span>
                    <span className="text-chrome-700">&middot;</span>
                    <span>
                      <strong className="text-zinc-200 font-semibold">
                        {col.product_count ?? 0}
                      </strong>{' '}
                      {(col.product_count ?? 0) === 1 ? 'garment' : 'garments'}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 flex-wrap">
                    {col.show_in_navbar && (
                      <span className="px-2 py-0.5 rounded-full bg-chrome-900 border border-chrome-800 text-zinc-300 font-medium">
                        Navbar
                      </span>
                    )}
                    {col.show_on_home && (
                      <span className="px-2 py-0.5 rounded-full bg-chrome-900 border border-chrome-800 text-zinc-300 font-medium">
                        Homepage
                      </span>
                    )}
                    {!col.show_in_navbar && !col.show_on_home && (
                      <span className="text-zinc-500">Direct link only</span>
                    )}
                  </div>
                </div>
              </div>

              {/* Card Footer Actions */}
              <div className="px-4 py-2.5 border-t border-chrome-800 bg-chrome-900 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => toggleActiveState(col)}
                  className="whitespace-nowrap min-h-[32px] px-2.5 rounded-md text-xs font-medium text-zinc-300 hover:text-zinc-100 bg-chrome-950 border border-chrome-800 hover:bg-chrome-850 inline-flex items-center gap-1.5 transition-colors"
                >
                  {col.is_active ? (
                    <EyeOff className="w-3.5 h-3.5 text-zinc-400" />
                  ) : (
                    <Eye className="w-3.5 h-3.5 text-emerald-400" />
                  )}
                  <span>{col.is_active ? 'Hide' : 'Activate'}</span>
                </button>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => startEdit(col)}
                    className="whitespace-nowrap min-h-[32px] px-3 rounded-md text-xs font-medium bg-chrome-950 hover:bg-chrome-850 text-zinc-200 border border-chrome-800 inline-flex items-center gap-1.5 transition-colors"
                  >
                    <Edit3 className="w-3.5 h-3.5 text-zinc-400" />
                    <span>Edit</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteTarget({ id: col.id, name: col.name })}
                    className="min-h-[32px] w-[32px] rounded-md bg-chrome-950 border border-chrome-800 text-zinc-400 hover:text-rose-400 hover:border-rose-800/70 hover:bg-rose-950/30 inline-flex items-center justify-center transition-colors"
                    title="Delete Collection"
                    aria-label={`Delete ${col.name}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </article>
          )
        })}

        {filteredCollections.length === 0 && !isLoading && (
          <div className="col-span-full p-12 text-center rounded-lg border border-chrome-800 bg-chrome-900 space-y-2">
            {searchQuery || typeFilter !== 'all' ? (
              <>
                <p className="text-sm font-medium text-zinc-200">
                  No collections match your current filters
                </p>
                <p className="text-xs text-zinc-400">
                  Try clearing your search query or switching to the All filter.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('')
                    setTypeFilter('all')
                  }}
                  className="mt-2 min-h-[34px] px-3.5 rounded-md text-xs font-medium bg-chrome-950 border border-chrome-800 text-zinc-200 hover:bg-chrome-850 inline-flex items-center gap-1.5 transition-colors"
                >
                  Clear Filters
                </button>
              </>
            ) : (
              <>
                <Sparkles className="w-6 h-6 text-zinc-500 mx-auto" />
                <p className="text-sm font-medium text-zinc-200">No collections created yet</p>
                <p className="text-xs text-zinc-400 max-w-md mx-auto">
                  Group existing categories into seasonal edits, festive drops, or lifestyle occasions for the storefront.
                </p>
                <Button
                  variant="default"
                  size="sm"
                  onClick={openAdd}
                  className="mt-2 min-h-[34px] px-3.5 rounded-md bg-zinc-100 hover:bg-white text-zinc-950 font-semibold inline-flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Create First Collection</span>
                </Button>
              </>
            )}
          </div>
        )}

        {isLoading && filteredCollections.length === 0 && (
          <div className="col-span-full p-12 text-center text-xs text-zinc-400 rounded-lg border border-chrome-800 bg-chrome-900">
            Loading collections...
          </div>
        )}
      </div>

      {/* Floating Feedback Toast */}
      {feedback && (
        <div className="fixed bottom-6 right-6 z-50 flex items-center gap-2.5 px-4 py-2.5 rounded-lg bg-chrome-900 border border-chrome-750 text-zinc-100 shadow-2xl text-xs">
          {feedback.type === 'success' ? (
            <Check className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
          )}
          <span>{feedback.message}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="ml-1 p-0.5 text-zinc-400 hover:text-zinc-100 rounded transition-colors"
            aria-label="Dismiss notification"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Add / Edit Collection Slide-Over Drawer */}
      <SlideOverDrawer
        isOpen={isDrawerOpen}
        onClose={cancelForm}
        title={editingId ? 'Edit Collection / Occasion' : 'New Collection / Occasion'}
        description="Map categories and configure where this curation appears on the storefront."
        width="xl"
        footer={
          <>
            <Button
              type="button"
              variant="terminal"
              size="sm"
              onClick={cancelForm}
              className="min-h-[34px] px-3.5 rounded-md text-xs bg-chrome-900 border-chrome-800 text-zinc-200 hover:bg-chrome-850"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form={FORM_ID}
              variant="default"
              size="sm"
              isLoading={isSaving}
              className="min-h-[34px] px-4 rounded-md bg-zinc-100 hover:bg-white text-zinc-950 font-semibold text-xs"
            >
              {editingId ? 'Save Changes' : 'Publish Collection'}
            </Button>
          </>
        }
      >
        <form id={FORM_ID} onSubmit={handleSaveCollection} className="space-y-4 text-xs">
          {/* Name & Slug */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300 block">
                Collection Name *
              </label>
              <input
                type="text"
                placeholder="e.g. Festivals & Celebrations"
                value={name}
                onChange={(e) => {
                  setName(e.target.value)
                  if (!editingId || !slug) {
                    setSlug(
                      e.target.value
                        .toLowerCase()
                        .replace(/[^a-z0-9]+/g, '-')
                        .replace(/(^-|-$)/g, '')
                    )
                  }
                }}
                className="w-full h-9 bg-chrome-950 border border-chrome-800 rounded-md px-3 text-xs text-zinc-100 placeholder-zinc-500 focus:border-emerald-500 focus:outline-none transition-colors"
                required
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300 block">
                URL Slug *
              </label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500 font-mono text-xs">
                  /
                </span>
                <input
                  type="text"
                  placeholder="festivals"
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                  className="w-full h-9 bg-chrome-950 border border-chrome-800 rounded-md pl-6 pr-3 text-xs font-mono text-zinc-100 placeholder-zinc-500 focus:border-emerald-500 focus:outline-none transition-colors"
                  required
                />
              </div>
            </div>
          </div>

          {/* Group Type & Display Order */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300 block">
                Group Classification
              </label>
              <select
                value={groupType}
                onChange={(e) => setGroupType(e.target.value as CollectionGroupType)}
                className="w-full h-9 bg-chrome-950 border border-chrome-800 rounded-md px-3 text-xs text-zinc-100 focus:border-emerald-500 focus:outline-none transition-colors"
              >
                <option value="occasion">Occasion (Festivals, Weddings, Travel)</option>
                <option value="collection">Collection (Signature Edits)</option>
                <option value="season">Season (Spring/Summer, Festive 2026)</option>
                <option value="capsule">Capsule (Limited Drops)</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300 block">
                Display Order
              </label>
              <input
                type="number"
                min="1"
                value={displayOrder}
                onChange={(e) => setDisplayOrder(e.target.value)}
                className="w-full h-9 bg-chrome-950 border border-chrome-800 rounded-md px-3 text-xs font-mono tabular-nums text-zinc-100 focus:border-emerald-500 focus:outline-none transition-colors"
              />
            </div>
          </div>

          {/* Visibility Toggles */}
          <div className="p-3.5 rounded-lg bg-chrome-950/60 border border-chrome-800 space-y-2.5">
            <span className="text-xs font-medium text-zinc-200 block">
              Storefront Visibility &amp; Surfaces
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <label className="flex items-center gap-2 px-3 py-2 rounded-md bg-chrome-900 border border-chrome-800 hover:border-chrome-700 cursor-pointer select-none transition-colors">
                <input
                  type="checkbox"
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                  className="w-4 h-4 rounded accent-emerald-600"
                />
                <span className="text-xs text-zinc-200">Active</span>
              </label>

              <label className="flex items-center gap-2 px-3 py-2 rounded-md bg-chrome-900 border border-chrome-800 hover:border-chrome-700 cursor-pointer select-none transition-colors">
                <input
                  type="checkbox"
                  checked={showInNavbar}
                  onChange={(e) => setShowInNavbar(e.target.checked)}
                  className="w-4 h-4 rounded accent-emerald-600"
                />
                <span className="text-xs text-zinc-200">Navbar Menu</span>
              </label>

              <label className="flex items-center gap-2 px-3 py-2 rounded-md bg-chrome-900 border border-chrome-800 hover:border-chrome-700 cursor-pointer select-none transition-colors">
                <input
                  type="checkbox"
                  checked={showOnHome}
                  onChange={(e) => setShowOnHome(e.target.checked)}
                  className="w-4 h-4 rounded accent-emerald-600"
                />
                <span className="text-xs text-zinc-200">Home Strip</span>
              </label>
            </div>
          </div>

          {/* Description */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-zinc-300 block">
              Curatorial Description
            </label>
            <textarea
              rows={2}
              placeholder="Appears on homepage cards and at the top of the collection shop view"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full bg-chrome-950 border border-chrome-800 rounded-md p-3 text-xs text-zinc-100 placeholder-zinc-500 focus:border-emerald-500 focus:outline-none transition-colors"
            />
          </div>

          {/* Hero Photography */}
          <div className="space-y-3 p-4 rounded-lg bg-chrome-950/60 border border-chrome-800">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-zinc-200 flex items-center gap-1.5">
                <ImageIcon className="w-3.5 h-3.5 text-zinc-400" />
                <span>Hero Photography</span>
              </span>
              <span className="text-3xs text-zinc-500">Recommended 4:5 portrait</span>
            </div>

            <div className="flex flex-col sm:flex-row gap-3 items-start">
              <div className="w-24 h-28 rounded-md bg-chrome-900 border border-chrome-800 shrink-0 relative overflow-hidden flex items-center justify-center">
                {imageUrl ? (
                  <Image
                    src={imageUrl}
                    alt={name || 'Collection preview'}
                    fill
                    unoptimized
                    className="object-cover"
                  />
                ) : (
                  <span className="text-3xs text-zinc-500 text-center px-2">No image</span>
                )}
              </div>

              <div className="flex-1 space-y-2.5 w-full">
                <input
                  type="file"
                  ref={fileInputRef}
                  accept="image/*"
                  onChange={handleFileUpload}
                  className="hidden"
                />
                <Button
                  type="button"
                  variant="terminal"
                  size="sm"
                  isLoading={isUploading}
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-[34px] px-3 rounded-md text-xs bg-chrome-900 border-chrome-800 text-zinc-200 hover:bg-chrome-850 inline-flex items-center gap-1.5"
                >
                  <Upload className="w-3.5 h-3.5 text-zinc-400" />
                  <span>{isUploading ? 'Uploading...' : 'Upload Image'}</span>
                </Button>

                <div className="flex items-center gap-1.5">
                  <input
                    type="url"
                    placeholder="https://images.unsplash.com/..."
                    value={imageUrl}
                    onChange={(e) => setImageUrl(e.target.value)}
                    className="flex-1 h-9 bg-chrome-900 border border-chrome-800 rounded-md px-3 text-xs text-zinc-100 placeholder-zinc-500 focus:border-emerald-500 focus:outline-none transition-colors"
                  />
                  {imageUrl && (
                    <button
                      type="button"
                      onClick={() => setImageUrl('')}
                      className="h-9 w-9 rounded-md border border-chrome-800 bg-chrome-900 text-zinc-400 hover:text-zinc-100 inline-flex items-center justify-center transition-colors"
                      title="Clear image"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <div className="space-y-1">
                  <span className="text-3xs text-zinc-500 block">Quick presets</span>
                  <div className="flex flex-wrap gap-1.5">
                    {CURATED_PRESETS.map((preset) => {
                      const selected = imageUrl === preset.url
                      return (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() => setImageUrl(preset.url)}
                          className={`text-3xs font-medium px-2 py-1 rounded-md border transition-colors ${
                            selected
                              ? 'bg-chrome-850 text-zinc-100 border-emerald-500/70'
                              : 'bg-chrome-900 text-zinc-400 border-chrome-800 hover:text-zinc-100 hover:bg-chrome-850'
                          }`}
                        >
                          {preset.label}
                        </button>
                      )
                    })}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Mapped Categories Tree Picker */}
          <div className="space-y-2.5 p-4 rounded-lg bg-chrome-950/60 border border-chrome-800">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-zinc-200 flex items-center gap-1.5">
                <FolderTree className="w-3.5 h-3.5 text-zinc-400" />
                <span>Mapped Categories &amp; Subcategories</span>
              </span>
              <span className="px-2 py-0.5 rounded-full text-3xs font-medium bg-emerald-950/40 text-emerald-400 border border-emerald-800/60 tabular-nums">
                {selectedCategoryIds.length} attached
              </span>
            </div>
            <p className="text-3xs text-zinc-400 leading-relaxed">
              Selecting a parent category automatically includes all of its child subcategories in this collection.
            </p>

            <div className="max-h-60 overflow-y-auto space-y-2 p-2.5 rounded-md bg-chrome-900 border border-chrome-800 admin-scroller">
              {parentCategories.length === 0 ? (
                <p className="py-6 text-center text-xs text-zinc-500">
                  No categories available yet.
                </p>
              ) : (
                parentCategories.map((parent) => {
                  const children = subcategoriesMap[parent.id] || []
                  const isParentSelected = selectedCategoryIds.includes(parent.id)
                  const isExpanded = expandedCategories.has(parent.id)

                  return (
                    <div
                      key={parent.id}
                      className="rounded-md border border-chrome-800 bg-chrome-950 overflow-hidden"
                    >
                      <div className="px-3 py-2 flex items-center justify-between gap-2">
                        <label className="flex items-center gap-2.5 cursor-pointer min-w-0 select-none">
                          <input
                            type="checkbox"
                            checked={isParentSelected}
                            onChange={() => toggleCategorySelection(parent.id)}
                            className="w-4 h-4 rounded accent-emerald-600 shrink-0"
                          />
                          <span className="font-medium text-xs text-zinc-100 truncate">
                            {parent.name}
                          </span>
                          <span className="text-3xs font-mono text-zinc-500 truncate">
                            /{parent.slug}
                          </span>
                        </label>

                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-3xs text-zinc-500 tabular-nums">
                            {categoryProductCounts[parent.id] ?? 0} items
                          </span>
                          {children.length > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setExpandedCategories((prev) => {
                                  const next = new Set(prev)
                                  if (next.has(parent.id)) next.delete(parent.id)
                                  else next.add(parent.id)
                                  return next
                                })
                              }}
                              className="p-1 rounded text-zinc-400 hover:text-zinc-100 hover:bg-chrome-850 transition-colors"
                              aria-label={`Toggle ${parent.name} subcategories`}
                            >
                              {isExpanded ? (
                                <ChevronDown className="w-3.5 h-3.5" />
                              ) : (
                                <ChevronRight className="w-3.5 h-3.5" />
                              )}
                            </button>
                          )}
                        </div>
                      </div>

                      {isExpanded && children.length > 0 && (
                        <div className="pl-9 pr-3 py-2 border-t border-chrome-800 bg-chrome-900/60 space-y-1.5">
                          {children.map((child) => {
                            const isChildSelected = selectedCategoryIds.includes(child.id)
                            return (
                              <div
                                key={child.id}
                                className="flex items-center justify-between gap-2 text-xs py-0.5"
                              >
                                <label className="flex items-center gap-2 cursor-pointer min-w-0 select-none">
                                  <input
                                    type="checkbox"
                                    checked={isChildSelected}
                                    onChange={() => toggleCategorySelection(child.id)}
                                    className="w-3.5 h-3.5 rounded accent-emerald-600 shrink-0"
                                  />
                                  <span className="text-zinc-200 truncate">{child.name}</span>
                                  <span className="text-3xs font-mono text-zinc-500 truncate">
                                    /{child.slug}
                                  </span>
                                </label>
                                <span className="text-3xs text-zinc-500 tabular-nums shrink-0">
                                  {categoryProductCounts[child.id] ?? 0} items
                                </span>
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  )
                })
              )}
            </div>
          </div>
        </form>
      </SlideOverDrawer>

      {/* Delete Confirmation Modal */}
      <ConfirmModal
        isOpen={!!deleteTarget}
        title={deleteTarget ? `Delete "${deleteTarget.name}"?` : 'Delete collection?'}
        description="This will remove the collection grouping from the storefront homepage, navigation, and shop filters. Underlying categories and garments will not be deleted."
        confirmLabel="Delete Collection"
        variant="danger"
        isLoading={isDeleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => {
          if (!isDeleting) setDeleteTarget(null)
        }}
      />
    </PageShell>
  )
}
