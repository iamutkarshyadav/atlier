'use client'

import React, { useState, useEffect, useRef, useMemo } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import {
  FolderTree,
  Plus,
  Trash2,
  Edit3,
  X,
  RefreshCw,
  Upload,
  Image as ImageIcon,
  ChevronDown,
  ChevronRight,
  FolderPlus,
  Search,
  Check,
  AlertCircle,
  ChevronsDown,
  ChevronsUp,
  Tags,
  Sparkles,
} from 'lucide-react'
import { Button } from '@repo/ui'
import { triggerStorefrontRevalidation } from '@/lib/revalidate'
import { createBrowserClient } from '@repo/supabase/browser'
import { formatINR, resolveProductTaxonomyIds, type Category } from '@repo/supabase/utils'
import { PageShell, PageHeader, StatCard } from '@/components/ui/PageShell'
import { SlideOverDrawer } from '@/components/ui/SlideOverDrawer'
import { ConfirmModal } from '@/components/ui/ConfirmModal'

const CURATED_PRESETS = [
  {
    label: 'Kurta Sets',
    url: 'https://images.unsplash.com/photo-1583391733956-3750e0ff4e8b?auto=format&fit=crop&w=1200&q=85',
  },
  {
    label: 'Anarkali Sets',
    url: 'https://images.unsplash.com/photo-1610030469983-98e550d6193c?auto=format&fit=crop&w=800&q=85',
  },
  {
    label: 'Banarasi Brocade',
    url: 'https://images.unsplash.com/photo-1617627143750-d86bc21e42bb?auto=format&fit=crop&w=800&q=85',
  },
  {
    label: 'Velvet Festive',
    url: 'https://images.unsplash.com/photo-1596783074918-c84cb06531ca?auto=format&fit=crop&w=800&q=85',
  },
  {
    label: 'Hoodies & Fleece',
    url: 'https://images.unsplash.com/photo-1556905055-8f358a7a47b2?auto=format&fit=crop&w=1200&q=85',
  },
  {
    label: 'Raw Denim & Pants',
    url: 'https://images.unsplash.com/photo-1541099649105-f69ad21f3246?auto=format&fit=crop&w=1200&q=85',
  },
]

const FORM_ID = 'category-editor-form'

export default function AdminCategoriesPage() {
  const [categories, setCategories] = useState<Category[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [isDrawerOpen, setIsDrawerOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [formMode, setFormMode] = useState<'parent' | 'subcategory'>('parent')

  // Search & Filter State
  const [searchQuery, setSearchQuery] = useState('')
  const [filterStatus, setFilterStatus] = useState<'all' | 'with-subcategories' | 'empty'>('all')
  const searchInputRef = useRef<HTMLInputElement>(null)

  // Keyboard shortcut: '/' focuses the search bar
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

  // Form states
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [parentId, setParentId] = useState('')
  const [description, setDescription] = useState('')
  const [imageUrl, setImageUrl] = useState('')
  const [displayOrder, setDisplayOrder] = useState('1')
  const [isUploading, setIsUploading] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null)

  // Delete confirmation modal state
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string; childCount: number } | null>(null)
  const [isDeleting, setIsDeleting] = useState(false)

  // Expand / collapse parent nodes
  const [collapsedParents, setCollapsedParents] = useState<Set<string>>(new Set())
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Live product counts & Assign Garments drawer state
  const [productCountsByCategoryId, setProductCountsByCategoryId] = useState<
    Record<string, { direct: number; total: number }>
  >({})
  const [assignTarget, setAssignTarget] = useState<{
    targetCategory: Category
    parentCategory: Category
  } | null>(null)
  const [assignProducts, setAssignProducts] = useState<
    Array<{
      id: string
      title: string
      category_id: string | null
      category: string | null
      image_url: string | null
      price: number
      stock: number
    }>
  >([])
  const [loadingAssignProducts, setLoadingAssignProducts] = useState(false)
  const [assignSearch, setAssignSearch] = useState('')
  const [assignOnlyOther, setAssignOnlyOther] = useState(false)
  const [selectedAssignIds, setSelectedAssignIds] = useState<Set<string>>(new Set())
  const [isSavingAssign, setIsSavingAssign] = useState(false)

  const loadData = async () => {
    setIsLoading(true)
    try {
      const res = await fetch('/api/admin/categories', { cache: 'no-store' })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        throw new Error(json?.error || 'Failed to load categories')
      }
      if (json.categories) {
        setCategories(json.categories)
      }
      if (json.productCountsByCategoryId) {
        setProductCountsByCategoryId(json.productCountsByCategoryId)
      }
    } catch (err: any) {
      setFeedback({
        type: 'error',
        message: err?.message || 'Failed to load catalog categories.',
      })
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    loadData()

    const supabase = createBrowserClient()
    const channel = supabase
      .channel('admin_categories_realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'categories' }, () => {
        loadData()
      })
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [])

  // Auto-dismiss feedback toast after 4s
  useEffect(() => {
    if (!feedback) return
    const timer = setTimeout(() => setFeedback(null), 4000)
    return () => clearTimeout(timer)
  }, [feedback])

  // Partition parents and subcategories
  const parentCategories = useMemo(() => {
    return categories
      .filter((c) => !c.parent_id)
      .sort((a, b) => (a.display_order || 0) - (b.display_order || 0))
  }, [categories])

  const subcategoriesMap = useMemo(() => {
    const map: Record<string, Category[]> = {}
    categories.forEach((c) => {
      if (c.parent_id) {
        if (!map[c.parent_id]) map[c.parent_id] = []
        map[c.parent_id].push(c)
      }
    })
    Object.keys(map).forEach((pId) => {
      map[pId].sort((a, b) => (a.display_order || 0) - (b.display_order || 0))
    })
    return map
  }, [categories])

  const totalSubcategories = useMemo(() => {
    return Object.values(subcategoriesMap).reduce((acc, list) => acc + list.length, 0)
  }, [subcategoriesMap])

  const emptyParentsCount = useMemo(() => {
    return parentCategories.filter((p) => (subcategoriesMap[p.id] || []).length === 0).length
  }, [parentCategories, subcategoriesMap])

  const withSubcategoriesCount = parentCategories.length - emptyParentsCount

  const totalAssignedGarments = useMemo(() => {
    return parentCategories.reduce((acc, p) => acc + (productCountsByCategoryId[p.id]?.total ?? 0), 0)
  }, [parentCategories, productCountsByCategoryId])

  // Filtered tree by search query and category status
  const filteredParents = useMemo(() => {
    let result = parentCategories

    if (filterStatus === 'with-subcategories') {
      result = result.filter((p) => (subcategoriesMap[p.id] || []).length > 0)
    } else if (filterStatus === 'empty') {
      result = result.filter((p) => (subcategoriesMap[p.id] || []).length === 0)
    }

    if (!searchQuery.trim()) return result
    const q = searchQuery.toLowerCase().trim()

    return result.filter((parent) => {
      const parentMatches =
        parent.name.toLowerCase().includes(q) ||
        parent.slug.toLowerCase().includes(q) ||
        (parent.description && parent.description.toLowerCase().includes(q))

      const children = subcategoriesMap[parent.id] || []
      const childMatches = children.some(
        (child) =>
          child.name.toLowerCase().includes(q) ||
          child.slug.toLowerCase().includes(q) ||
          (child.description && child.description.toLowerCase().includes(q))
      )

      return parentMatches || childMatches
    })
  }, [parentCategories, subcategoriesMap, searchQuery, filterStatus])

  const openAddParent = () => {
    cancelForm()
    setFormMode('parent')
    setParentId('')
    setDisplayOrder(String(parentCategories.length + 1))
    setIsDrawerOpen(true)
  }

  const openAddSubcategory = (preselectedParentId?: string) => {
    cancelForm()
    setFormMode('subcategory')
    const targetParentId = preselectedParentId || (parentCategories[0]?.id ?? '')
    setParentId(targetParentId)
    const existingChildren = subcategoriesMap[targetParentId] || []
    setDisplayOrder(String(existingChildren.length + 1))
    setIsDrawerOpen(true)

    if (targetParentId) {
      setCollapsedParents((prev) => {
        const next = new Set(prev)
        next.delete(targetParentId)
        return next
      })
    }
  }

  const startEditCategory = (cat: Category) => {
    setEditingId(cat.id)
    setName(cat.name)
    setSlug(cat.slug)
    setParentId(cat.parent_id || '')
    setFormMode(cat.parent_id ? 'subcategory' : 'parent')
    setDescription(cat.description || '')
    setImageUrl(cat.image_url || '')
    setDisplayOrder(String(cat.display_order || 1))
    setIsDrawerOpen(true)
  }

  const cancelForm = () => {
    setIsDrawerOpen(false)
    setEditingId(null)
    setName('')
    setSlug('')
    setParentId('')
    setDescription('')
    setImageUrl('')
    setDisplayOrder('1')
  }

  const openAssignDrawer = async (targetCategory: Category, parentCategory?: Category) => {
    const resolvedParent = parentCategory || targetCategory
    setAssignTarget({ targetCategory, parentCategory: resolvedParent })
    setAssignSearch('')
    setAssignOnlyOther(false)
    setSelectedAssignIds(new Set())
    setLoadingAssignProducts(true)
    try {
      const res = await fetch('/api/admin/storefront-inventory/assign-category', { cache: 'no-store' })
      const json = await res.json()
      if (json.success && Array.isArray(json.products)) {
        setAssignProducts(json.products)
      }
    } catch {
      setFeedback({ type: 'error', message: 'Failed to load garments for assignment.' })
    } finally {
      setLoadingAssignProducts(false)
    }
  }

  const toggleAssignProductId = (productId: string) => {
    setSelectedAssignIds((prev) => {
      const next = new Set(prev)
      if (next.has(productId)) next.delete(productId)
      else next.add(productId)
      return next
    })
  }

  const filteredAssignProducts = useMemo(() => {
    if (!assignTarget) return []
    const q = assignSearch.trim().toLowerCase()
    return assignProducts.filter((p) => {
      const isAlreadyAssignedHere = p.category_id === assignTarget.targetCategory.id
      if (assignOnlyOther && isAlreadyAssignedHere) return false
      if (!q) return true
      return (
        p.title.toLowerCase().includes(q) ||
        (p.category && p.category.toLowerCase().includes(q))
      )
    })
  }, [assignProducts, assignSearch, assignOnlyOther, assignTarget])

  const handleConfirmAssignGarments = async () => {
    if (!assignTarget || selectedAssignIds.size === 0) return
    setIsSavingAssign(true)
    try {
      const res = await fetch('/api/admin/storefront-inventory/assign-category', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productIds: Array.from(selectedAssignIds),
          parentCategoryId: assignTarget.parentCategory.id,
          subcategoryId: assignTarget.targetCategory.parent_id
            ? assignTarget.targetCategory.id
            : null,
        }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Assignment failed')
      }

      const targetLabel = assignTarget.targetCategory.parent_id
        ? `${assignTarget.parentCategory.name} / ${assignTarget.targetCategory.name}`
        : assignTarget.parentCategory.name

      setFeedback({
        type: 'success',
        message: `Assigned ${json.updatedCount} garment${json.updatedCount === 1 ? '' : 's'} to ${targetLabel}.`,
      })
      setAssignTarget(null)
      await loadData()
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Error assigning garments' })
    } finally {
      setIsSavingAssign(false)
    }
  }

  // Handle direct file upload to product-media storage
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    setIsUploading(true)
    try {
      const formData = new FormData()
      formData.append('file', file)
      formData.append('folder', 'categories')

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

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return

    const effectiveParentId = formMode === 'subcategory' ? parentId.trim() : null
    if (formMode === 'subcategory' && !effectiveParentId) {
      setFeedback({ type: 'error', message: 'Please select a parent category for this subcategory.' })
      return
    }

    if (editingId && effectiveParentId && effectiveParentId === editingId) {
      setFeedback({ type: 'error', message: 'A category cannot be its own parent.' })
      return
    }

    setIsSaving(true)
    try {
      const generatedSlug =
        slug.trim() ||
        name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')

      const res = await fetch('/api/admin/categories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: editingId || undefined,
          name: name.trim(),
          slug: generatedSlug,
          parent_id: effectiveParentId,
          description: description.trim() || null,
          image_url: imageUrl.trim() || null,
          display_order: parseInt(displayOrder, 10) || 1,
        }),
      })

      const json = await res.json()
      if (json.success) {
        await triggerStorefrontRevalidation({ path: '/' })
        setFeedback({
          type: 'success',
          message: editingId
            ? `Category "${name}" updated.`
            : `${formMode === 'parent' ? 'Category' : 'Subcategory'} "${name}" published.`,
        })

        if (effectiveParentId) {
          setCollapsedParents((prev) => {
            const next = new Set(prev)
            next.delete(effectiveParentId)
            return next
          })
        }

        cancelForm()
        loadData()
      } else {
        setFeedback({ type: 'error', message: json.error || 'Failed to save category' })
      }
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Save failed' })
    } finally {
      setIsSaving(false)
    }
  }

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return
    setIsDeleting(true)
    try {
      const res = await fetch(`/api/admin/categories?id=${encodeURIComponent(deleteTarget.id)}`, {
        method: 'DELETE',
      })
      const json = await res.json()
      if (json.success) {
        await triggerStorefrontRevalidation({ path: '/' })
        setFeedback({ type: 'success', message: `Category "${deleteTarget.name}" removed.` })
        setDeleteTarget(null)
        loadData()
      } else {
        setFeedback({ type: 'error', message: json.error || 'Failed to delete category' })
      }
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Delete failed' })
    } finally {
      setIsDeleting(false)
    }
  }

  const toggleParentCollapse = (pId: string) => {
    setCollapsedParents((prev) => {
      const next = new Set(prev)
      if (next.has(pId)) next.delete(pId)
      else next.add(pId)
      return next
    })
  }

  const expandAll = () => setCollapsedParents(new Set())
  const collapseAll = () => setCollapsedParents(new Set(parentCategories.map((p) => p.id)))

  return (
    <PageShell>
      {/* Unified Header */}
      <PageHeader
        title="Categories & Subcategories"
        description="Manage the storefront navigation tree, flyout imagery, and garment taxonomy assignments."
        badge={
          <span className="px-2 py-0.5 rounded-full text-3xs font-medium bg-chrome-900 border border-chrome-800 text-zinc-400 tabular-nums">
            {parentCategories.length} parents &middot; {totalSubcategories} subcategories
          </span>
        }
        actions={
          <>
            <Link
              href="/collections"
              className="min-h-[34px] px-3 py-1.5 rounded-md text-xs font-medium bg-chrome-900 text-zinc-200 border border-chrome-800 hover:bg-chrome-850 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <Sparkles className="w-3.5 h-3.5 text-zinc-400" />
              <span>Collections</span>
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
              variant="terminal"
              size="sm"
              onClick={() => openAddSubcategory()}
              className="min-h-[34px] px-3 rounded-md bg-chrome-900 border-chrome-800 text-zinc-200 hover:bg-chrome-850 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5 text-zinc-400" />
              <span>Add Subcategory</span>
            </Button>

            <Button
              variant="default"
              size="sm"
              onClick={openAddParent}
              className="min-h-[34px] px-3.5 rounded-md bg-zinc-100 hover:bg-white text-zinc-950 font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shadow-xs"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              <span>Add Category</span>
            </Button>
          </>
        }
      />

      {/* Compact KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard
          label="Parent Categories"
          value={parentCategories.length}
          hint="Top-level navbar entries"
        />
        <StatCard
          label="Subcategories"
          value={totalSubcategories}
          hint="Nested mega-menu items"
        />
        <StatCard
          label="Empty Parents"
          value={emptyParentsCount}
          hint={emptyParentsCount === 0 ? 'All parents have children' : 'Without subcategories yet'}
          tone={emptyParentsCount > 0 ? 'amber' : 'emerald'}
        />
        <StatCard
          label="Mapped Garments"
          value={totalAssignedGarments}
          hint="Linked across active tree"
          tone="emerald"
        />
      </div>

      {/* Unified Search, Filter & Tree Toolbar */}
      <div className="flex flex-col lg:flex-row justify-between items-stretch lg:items-center gap-3 p-3 bg-chrome-900 border border-chrome-800 rounded-lg">
        {/* Search Input */}
        <div className="flex-1 max-w-md relative">
          <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search categories or subcategories by name or slug..."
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

        {/* Filter Segments & Collapse Controls */}
        <div className="flex items-center gap-2 flex-wrap justify-between lg:justify-end">
          <div className="inline-flex items-center p-0.5 bg-chrome-950 border border-chrome-800 rounded-md gap-0.5">
            {(
              [
                { id: 'all', label: 'All', count: parentCategories.length },
                { id: 'with-subcategories', label: 'With Children', count: withSubcategoriesCount },
                { id: 'empty', label: 'Empty', count: emptyParentsCount },
              ] as const
            ).map((opt) => {
              const active = filterStatus === opt.id
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setFilterStatus(opt.id)}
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

          <div className="h-5 w-px bg-chrome-800 hidden sm:block" />

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={expandAll}
              className="whitespace-nowrap min-h-[34px] px-2.5 rounded-md text-xs font-medium text-zinc-300 hover:text-zinc-100 bg-chrome-950 border border-chrome-800 hover:bg-chrome-850 inline-flex items-center gap-1.5 transition-colors"
              title="Expand all parent categories"
            >
              <ChevronsDown className="w-3.5 h-3.5 text-zinc-400" />
              <span>Expand</span>
            </button>
            <button
              type="button"
              onClick={collapseAll}
              className="whitespace-nowrap min-h-[34px] px-2.5 rounded-md text-xs font-medium text-zinc-300 hover:text-zinc-100 bg-chrome-950 border border-chrome-800 hover:bg-chrome-850 inline-flex items-center gap-1.5 transition-colors"
              title="Collapse all parent categories"
            >
              <ChevronsUp className="w-3.5 h-3.5 text-zinc-400" />
              <span>Collapse</span>
            </button>
          </div>
        </div>
      </div>

      {/* Category Hierarchy Cards */}
      <div className="space-y-4">
        {filteredParents.map((parent) => {
          const children = subcategoriesMap[parent.id] || []
          const isCollapsed = collapsedParents.has(parent.id)
          const totalItems = productCountsByCategoryId[parent.id]?.total ?? 0

          return (
            <section
              key={parent.id}
              className="bg-chrome-900 border border-chrome-800 rounded-lg overflow-hidden transition-colors"
            >
              {/* Parent Header */}
              <div className="px-4 py-3.5 bg-chrome-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={() => toggleParentCollapse(parent.id)}
                    className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-chrome-850 transition-colors shrink-0"
                    title={isCollapsed ? 'Expand subcategories' : 'Collapse subcategories'}
                    aria-expanded={!isCollapsed}
                  >
                    {isCollapsed ? (
                      <ChevronRight className="w-4 h-4" />
                    ) : (
                      <ChevronDown className="w-4 h-4" />
                    )}
                  </button>

                  {/* Parent Thumbnail */}
                  <div className="w-11 h-11 rounded-md bg-chrome-950 border border-chrome-800 shrink-0 overflow-hidden relative flex items-center justify-center">
                    {parent.image_url ? (
                      <Image
                        src={parent.image_url}
                        alt={parent.name}
                        fill
                        unoptimized
                        className="object-cover"
                      />
                    ) : (
                      <FolderTree className="w-4 h-4 text-zinc-500" />
                    )}
                  </div>

                  {/* Metadata */}
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 className="text-sm font-semibold text-zinc-100 leading-tight">
                        {parent.name}
                      </h2>
                      <span className="text-3xs font-mono px-2 py-0.5 rounded-full bg-chrome-950 text-zinc-400 border border-chrome-800">
                        /{parent.slug}
                      </span>
                      <span className="text-3xs font-medium px-2 py-0.5 rounded-full bg-chrome-950 text-zinc-300 border border-chrome-800 tabular-nums">
                        {children.length} {children.length === 1 ? 'subcategory' : 'subcategories'}
                      </span>
                      <span
                        className={`text-3xs font-medium px-2 py-0.5 rounded-full border tabular-nums ${
                          totalItems > 0
                            ? 'bg-emerald-950/40 text-emerald-400 border-emerald-800/60'
                            : 'bg-chrome-950 text-zinc-500 border-chrome-800'
                        }`}
                      >
                        {totalItems} {totalItems === 1 ? 'garment' : 'garments'}
                      </span>
                      {parent.display_order !== undefined && (
                        <span className="text-3xs text-zinc-500 tabular-nums">
                          Order #{parent.display_order}
                        </span>
                      )}
                    </div>
                    {parent.description && (
                      <p className="text-xs text-zinc-400 truncate max-w-2xl mt-1">
                        {parent.description}
                      </p>
                    )}
                  </div>
                </div>

                {/* Parent Actions */}
                <div className="flex items-center gap-1.5 shrink-0 pl-10 sm:pl-0">
                  <button
                    type="button"
                    onClick={() => openAssignDrawer(parent)}
                    className="whitespace-nowrap min-h-[34px] px-2.5 rounded-md text-xs font-medium bg-chrome-950 border border-chrome-800 text-zinc-200 hover:bg-chrome-850 hover:text-zinc-100 inline-flex items-center gap-1.5 transition-colors"
                    title={`Assign garments directly to ${parent.name}`}
                  >
                    <Tags className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Assign Garments</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => openAddSubcategory(parent.id)}
                    className="whitespace-nowrap min-h-[34px] px-2.5 rounded-md text-xs font-medium bg-chrome-950 border border-chrome-800 text-zinc-200 hover:bg-chrome-850 hover:text-zinc-100 inline-flex items-center gap-1.5 transition-colors"
                    title={`Add subcategory to ${parent.name}`}
                  >
                    <Plus className="w-3.5 h-3.5 text-zinc-400" />
                    <span>Subcategory</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => startEditCategory(parent)}
                    className="min-h-[34px] w-[34px] rounded-md bg-chrome-950 border border-chrome-800 text-zinc-400 hover:text-zinc-100 hover:bg-chrome-850 inline-flex items-center justify-center transition-colors"
                    title="Edit Category"
                    aria-label={`Edit ${parent.name}`}
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setDeleteTarget({
                        id: parent.id,
                        name: parent.name,
                        childCount: children.length,
                      })
                    }
                    className="min-h-[34px] w-[34px] rounded-md bg-chrome-950 border border-chrome-800 text-zinc-400 hover:text-rose-400 hover:border-rose-800/70 hover:bg-rose-950/30 inline-flex items-center justify-center transition-colors"
                    title="Delete Category"
                    aria-label={`Delete ${parent.name}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Subcategories Responsive Grid */}
              {!isCollapsed && (
                <div className="p-4 border-t border-chrome-800 bg-chrome-950/50">
                  {children.length > 0 ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
                      {children.map((child) => {
                        const childImg = child.image_url || parent.image_url || ''
                        const directCount = productCountsByCategoryId[child.id]?.direct ?? 0

                        return (
                          <div
                            key={child.id}
                            className="group bg-chrome-900 border border-chrome-800 hover:border-chrome-700 rounded-lg overflow-hidden flex flex-col justify-between transition-colors"
                          >
                            {/* Media Preview */}
                            <div className="relative aspect-[4/3] w-full bg-chrome-950 overflow-hidden flex items-center justify-center">
                              {childImg ? (
                                <Image
                                  src={childImg}
                                  alt={child.name}
                                  fill
                                  unoptimized
                                  className="object-cover group-hover:scale-[1.03] transition-transform duration-300"
                                />
                              ) : (
                                <ImageIcon className="w-5 h-5 text-zinc-600" />
                              )}
                              <span className="absolute top-2 right-2 px-2 py-0.5 rounded-full text-3xs font-medium bg-chrome-950/85 backdrop-blur-sm border border-chrome-800 text-zinc-200 tabular-nums">
                                {directCount} {directCount === 1 ? 'item' : 'items'}
                              </span>
                            </div>

                            {/* Body */}
                            <div className="p-3 flex-1 flex flex-col justify-between gap-3">
                              <div className="min-w-0">
                                <h3
                                  className="text-xs font-semibold text-zinc-100 truncate"
                                  title={child.name}
                                >
                                  {child.name}
                                </h3>
                                <span className="text-3xs font-mono text-zinc-500 block mt-0.5 truncate">
                                  /{child.slug}
                                </span>
                                {child.description && (
                                  <p className="text-3xs text-zinc-400 line-clamp-2 mt-1.5 leading-relaxed">
                                    {child.description}
                                  </p>
                                )}
                              </div>

                              {/* Aligned Footer Actions */}
                              <div className="pt-2.5 border-t border-chrome-800 flex items-center justify-between gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => openAssignDrawer(child, parent)}
                                  className="whitespace-nowrap min-h-[30px] px-2.5 rounded-md text-3xs font-medium bg-chrome-950 border border-chrome-800 text-zinc-200 hover:bg-chrome-850 inline-flex items-center gap-1 transition-colors"
                                  title={`Assign garments to ${child.name}`}
                                >
                                  <Tags className="w-3 h-3 text-emerald-400" />
                                  <span>Assign</span>
                                </button>

                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => startEditCategory(child)}
                                    className="min-h-[30px] px-2 rounded-md text-3xs font-medium bg-chrome-950 border border-chrome-800 text-zinc-300 hover:text-zinc-100 hover:bg-chrome-850 inline-flex items-center gap-1 transition-colors"
                                    title="Edit Subcategory"
                                  >
                                    <Edit3 className="w-3 h-3" />
                                    <span>Edit</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setDeleteTarget({
                                        id: child.id,
                                        name: child.name,
                                        childCount: 0,
                                      })
                                    }
                                    className="min-h-[30px] w-[30px] rounded-md text-zinc-400 hover:text-rose-400 hover:bg-rose-950/30 inline-flex items-center justify-center transition-colors"
                                    title="Delete Subcategory"
                                    aria-label={`Delete ${child.name}`}
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  ) : (
                    <div className="border border-dashed border-chrome-800 rounded-lg p-6 text-center bg-chrome-900/40 flex flex-col items-center justify-center gap-2">
                      <p className="text-xs text-zinc-400">
                        No subcategories inside <span className="font-medium text-zinc-200">{parent.name}</span> yet.
                      </p>
                      <Button
                        variant="terminal"
                        size="sm"
                        onClick={() => openAddSubcategory(parent.id)}
                        className="mt-1 min-h-[32px] px-3 rounded-md text-xs bg-chrome-950 border-chrome-800 text-zinc-200 hover:bg-chrome-850 inline-flex items-center gap-1.5"
                      >
                        <Plus className="w-3.5 h-3.5 text-zinc-400" />
                        <span>Add First Subcategory</span>
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </section>
          )
        })}

        {filteredParents.length === 0 && !isLoading && (
          <div className="p-12 text-center rounded-lg border border-chrome-800 bg-chrome-900 space-y-2">
            {searchQuery || filterStatus !== 'all' ? (
              <>
                <p className="text-sm font-medium text-zinc-200">
                  No categories match your current filters
                </p>
                <p className="text-xs text-zinc-400">
                  Try clearing your search query or switching to the All filter.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('')
                    setFilterStatus('all')
                  }}
                  className="mt-2 min-h-[34px] px-3.5 rounded-md text-xs font-medium bg-chrome-950 border border-chrome-800 text-zinc-200 hover:bg-chrome-850 inline-flex items-center gap-1.5 transition-colors"
                >
                  Clear Filters
                </button>
              </>
            ) : (
              <>
                <FolderTree className="w-6 h-6 text-zinc-500 mx-auto" />
                <p className="text-sm font-medium text-zinc-200">No categories defined yet</p>
                <p className="text-xs text-zinc-400 max-w-md mx-auto">
                  Create your first parent category to organize the storefront navigation and catalog filters.
                </p>
                <Button
                  variant="default"
                  size="sm"
                  onClick={openAddParent}
                  className="mt-2 min-h-[34px] px-3.5 rounded-md bg-zinc-100 hover:bg-white text-zinc-950 font-semibold inline-flex items-center gap-1.5"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                  <span>Add First Category</span>
                </Button>
              </>
            )}
          </div>
        )}

        {isLoading && filteredParents.length === 0 && (
          <div className="p-12 text-center text-xs text-zinc-400 rounded-lg border border-chrome-800 bg-chrome-900">
            Loading category hierarchy...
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

      {/* Add / Edit Category Slide-Over Drawer */}
      <SlideOverDrawer
        isOpen={isDrawerOpen}
        onClose={cancelForm}
        title={
          editingId
            ? `Edit ${formMode === 'parent' ? 'Parent Category' : 'Subcategory'}`
            : `New ${formMode === 'parent' ? 'Parent Category' : 'Subcategory'}`
        }
        description="Configure hierarchy, URL slug, sort sequence, and mega-menu photography."
        width="lg"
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
              {editingId
                ? 'Save Changes'
                : formMode === 'parent'
                  ? 'Publish Category'
                  : 'Publish Subcategory'}
            </Button>
          </>
        }
      >
        <form id={FORM_ID} onSubmit={handleSaveCategory} className="space-y-4 text-xs">
          {/* Taxonomy Tier */}
          {!editingId && (
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300 block">
                Taxonomy Tier
              </label>
              <div className="grid grid-cols-2 gap-1 bg-chrome-950 p-1 rounded-md border border-chrome-800">
                <button
                  type="button"
                  onClick={() => {
                    setFormMode('parent')
                    setParentId('')
                  }}
                  className={`py-2 px-3 rounded text-xs font-medium transition-colors ${
                    formMode === 'parent'
                      ? 'bg-chrome-850 text-zinc-100 shadow-xs'
                      : 'text-zinc-400 hover:text-zinc-100'
                  }`}
                >
                  Parent Category
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFormMode('subcategory')
                    if (!parentId && parentCategories[0]) setParentId(parentCategories[0].id)
                  }}
                  className={`py-2 px-3 rounded text-xs font-medium transition-colors ${
                    formMode === 'subcategory'
                      ? 'bg-chrome-850 text-zinc-100 shadow-xs'
                      : 'text-zinc-400 hover:text-zinc-100'
                  }`}
                >
                  Child Subcategory
                </button>
              </div>
            </div>
          )}

          {/* Parent Selector */}
          {formMode === 'subcategory' && (
            <div className="space-y-1.5 p-3.5 rounded-lg bg-chrome-950/60 border border-chrome-800">
              <label className="text-xs font-medium text-zinc-300 block">
                Parent Category *
              </label>
              <select
                value={parentId}
                onChange={(e) => setParentId(e.target.value)}
                required
                className="w-full h-9 bg-chrome-900 border border-chrome-800 rounded-md px-3 text-xs text-zinc-100 focus:border-emerald-500 focus:outline-none transition-colors"
              >
                <option value="">Select parent category...</option>
                {parentCategories
                  .filter((c) => !editingId || c.id !== editingId)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} (/{c.slug})
                    </option>
                  ))}
              </select>
            </div>
          )}

          {/* Name & Slug */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-300 block">
                {formMode === 'parent' ? 'Category Name *' : 'Subcategory Name *'}
              </label>
              <input
                type="text"
                placeholder={formMode === 'parent' ? 'e.g. Kurta Sets' : 'e.g. Anarkali Sets'}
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
                  placeholder={formMode === 'parent' ? 'kurta-sets' : 'anarkali-sets'}
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                  className="w-full h-9 bg-chrome-950 border border-chrome-800 rounded-md pl-6 pr-3 text-xs font-mono text-zinc-100 placeholder-zinc-500 focus:border-emerald-500 focus:outline-none transition-colors"
                  required
                />
              </div>
            </div>
          </div>

          {/* Display Order */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-zinc-300">
                Display Order
              </label>
              <span className="text-3xs text-zinc-500">1 = First, 2 = Second</span>
            </div>
            <input
              type="number"
              min="1"
              value={displayOrder}
              onChange={(e) => setDisplayOrder(e.target.value)}
              className="w-28 h-9 bg-chrome-950 border border-chrome-800 rounded-md px-3 text-xs font-mono tabular-nums text-zinc-100 focus:border-emerald-500 focus:outline-none transition-colors"
            />
            <p className="text-3xs text-zinc-500">
              Controls left-to-right sorting in the storefront navbar and mega-menu grid.
            </p>
          </div>

          {/* Description */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-zinc-300 block">
              Description
            </label>
            <textarea
              rows={2}
              placeholder="Short summary shown on storefront flyouts and catalog headers"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full bg-chrome-950 border border-chrome-800 rounded-md p-3 text-xs text-zinc-100 placeholder-zinc-500 focus:border-emerald-500 focus:outline-none transition-colors"
            />
          </div>

          {/* Photography */}
          <div className="space-y-3 p-4 rounded-lg bg-chrome-950/60 border border-chrome-800">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-zinc-200 flex items-center gap-1.5">
                <ImageIcon className="w-3.5 h-3.5 text-zinc-400" />
                <span>Mega-Menu Photography</span>
              </span>
              <span className="text-3xs text-zinc-500">Recommended 4:5 portrait</span>
            </div>

            <div className="flex flex-col sm:flex-row gap-3 items-start">
              <div className="w-24 h-28 rounded-md bg-chrome-900 border border-chrome-800 shrink-0 relative overflow-hidden flex items-center justify-center">
                {imageUrl ? (
                  <Image
                    src={imageUrl}
                    alt={name || 'Category preview'}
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
        </form>
      </SlideOverDrawer>

      {/* Assign Garments Slide-Over Drawer */}
      <SlideOverDrawer
        isOpen={!!assignTarget}
        onClose={() => setAssignTarget(null)}
        title={
          assignTarget
            ? `Assign Garments — ${
                assignTarget.targetCategory.parent_id
                  ? `${assignTarget.parentCategory.name} / ${assignTarget.targetCategory.name}`
                  : assignTarget.parentCategory.name
              }`
            : 'Assign Garments'
        }
        description="Select catalog garments to place inside this category node and sync to the storefront."
        width="lg"
        footer={
          assignTarget ? (
            <div className="w-full flex items-center justify-between gap-3">
              <span className="text-xs text-zinc-400 tabular-nums">
                {selectedAssignIds.size} selected
              </span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="terminal"
                  size="sm"
                  onClick={() => setAssignTarget(null)}
                  className="min-h-[34px] px-3.5 rounded-md text-xs bg-chrome-900 border-chrome-800 text-zinc-200 hover:bg-chrome-850"
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="default"
                  size="sm"
                  disabled={selectedAssignIds.size === 0 || isSavingAssign}
                  isLoading={isSavingAssign}
                  onClick={handleConfirmAssignGarments}
                  className="min-h-[34px] px-4 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs"
                >
                  Assign {selectedAssignIds.size || ''} Garment{selectedAssignIds.size === 1 ? '' : 's'}
                </Button>
              </div>
            </div>
          ) : undefined
        }
      >
        {assignTarget && (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={assignSearch}
                  onChange={(e) => setAssignSearch(e.target.value)}
                  placeholder="Search garments by title or current category..."
                  className="w-full h-9 bg-chrome-950 border border-chrome-800 rounded-md pl-9 pr-3 text-xs text-zinc-100 placeholder-zinc-500 focus:outline-none focus:border-emerald-500 transition-colors"
                />
              </div>
              <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer shrink-0 select-none">
                <input
                  type="checkbox"
                  checked={assignOnlyOther}
                  onChange={(e) => setAssignOnlyOther(e.target.checked)}
                  className="w-4 h-4 rounded accent-emerald-600"
                />
                <span>Hide already here</span>
              </label>
            </div>

            {loadingAssignProducts ? (
              <div className="py-12 text-center text-xs text-zinc-400">
                Loading active garments...
              </div>
            ) : filteredAssignProducts.length === 0 ? (
              <div className="py-12 text-center text-xs text-zinc-400 rounded-lg border border-dashed border-chrome-800">
                No matching garments found.
              </div>
            ) : (
              <div className="max-h-[460px] overflow-y-auto rounded-lg border border-chrome-800 divide-y divide-chrome-800 bg-chrome-950 admin-scroller">
                {filteredAssignProducts.map((prod) => {
                  const isChecked = selectedAssignIds.has(prod.id)
                  const isAlreadyHere = prod.category_id === assignTarget.targetCategory.id
                  const resolved = resolveProductTaxonomyIds(
                    categories,
                    prod.category_id,
                    prod.category
                  )
                  const currentPath = resolved.subcategory
                    ? `${resolved.parentCategory?.name} / ${resolved.subcategory.name}`
                    : resolved.parentCategory?.name || prod.category || 'Unassigned'

                  return (
                    <label
                      key={prod.id}
                      className={`flex items-center justify-between gap-3 px-3 py-2.5 cursor-pointer transition-colors ${
                        isChecked ? 'bg-emerald-950/30' : 'hover:bg-chrome-900'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleAssignProductId(prod.id)}
                          className="w-4 h-4 rounded accent-emerald-600 shrink-0"
                        />
                        <div className="w-10 h-10 rounded-md bg-chrome-900 border border-chrome-800 relative shrink-0 overflow-hidden">
                          {prod.image_url && (
                            <Image
                              src={prod.image_url}
                              alt={prod.title}
                              fill
                              unoptimized
                              className="object-cover"
                            />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-zinc-100 truncate">
                            {prod.title}
                          </div>
                          <div className="text-3xs text-zinc-400 tabular-nums flex items-center gap-1.5 mt-0.5">
                            <span>{formatINR(Number(prod.price) || 0)}</span>
                            <span>&middot;</span>
                            <span>{prod.stock} units</span>
                          </div>
                        </div>
                      </div>

                      <div className="shrink-0">
                        {isAlreadyHere ? (
                          <span className="px-2 py-0.5 rounded-full text-3xs font-medium bg-emerald-950/50 text-emerald-300 border border-emerald-800/70">
                            Already here
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full text-3xs font-medium bg-chrome-900 text-zinc-400 border border-chrome-800 max-w-[160px] truncate inline-block">
                            {currentPath}
                          </span>
                        )}
                      </div>
                    </label>
                  )
                })}
              </div>
            )}
          </div>
        )}
      </SlideOverDrawer>

      {/* Delete Confirmation Modal */}
      <ConfirmModal
        isOpen={!!deleteTarget}
        title={deleteTarget ? `Delete "${deleteTarget.name}"?` : 'Delete category?'}
        description={
          deleteTarget && deleteTarget.childCount > 0
            ? `This parent category contains ${deleteTarget.childCount} subcategor${
                deleteTarget.childCount === 1 ? 'y' : 'ies'
              }. Deleting it may unlink those child entries and affect storefront navigation.`
            : 'This will remove the category from your storefront navigation and catalog filters.'
        }
        confirmLabel="Delete Category"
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
