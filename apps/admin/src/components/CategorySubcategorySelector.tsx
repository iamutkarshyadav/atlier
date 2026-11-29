'use client'

import React, { useMemo, useState } from 'react'
import { FolderPlus, Layers, Plus, Check, X } from 'lucide-react'
import {
  partitionCategoryTree,
  resolveEffectiveCategoryAssignment,
  resolveProductTaxonomyIds,
  type Category,
} from '@repo/supabase/utils'

interface CategorySubcategorySelectorProps {
  categories: Category[]
  /** Current leaf category_id stored on the garment (parent or subcategory ID). */
  value: string
  /** Called whenever the canonical leaf category_id changes (and resolved labels for denormalized fields). */
  onChange: (
    effectiveCategoryId: string,
    meta: {
      parentCategoryId: string
      subcategoryId: string
      effectiveCategoryName: string
    }
  ) => void
  /** Called after an inline category or subcategory is created so parent state can refresh. */
  onCategoryCreated?: (created: Category) => void
  disabled?: boolean
  compact?: boolean
  showQuickCreate?: boolean
  parentLabel?: string
  subcategoryLabel?: string
}

/**
 * Reusable cascading Parent Category -> Subcategory selector with inline non-<form>
 * quick-create popovers so it can safely mount inside <form> garment editors.
 */
export function CategorySubcategorySelector({
  categories,
  value,
  onChange,
  onCategoryCreated,
  disabled = false,
  compact = false,
  showQuickCreate = true,
  parentLabel = 'Parent Category',
  subcategoryLabel = 'Subcategory (Optional)',
}: CategorySubcategorySelectorProps) {
  const { parents, subcategoriesByParentId, categoryById } = useMemo(
    () => partitionCategoryTree(categories),
    [categories]
  )

  const resolved = useMemo(
    () => resolveProductTaxonomyIds(categories, value),
    [categories, value]
  )

  // Allow temporarily holding a freshly selected parent before subcategories finish loading
  const activeParentId = resolved.parentCategoryId || ''
  const activeSubcategoryId = resolved.subcategoryId || ''
  const childOptions = activeParentId ? subcategoriesByParentId[activeParentId] || [] : []

  // Inline non-<form> quick-create state ('parent' | 'subcategory' | null)
  const [quickMode, setQuickMode] = useState<'parent' | 'subcategory' | null>(null)
  const [quickName, setQuickName] = useState('')
  const [quickError, setQuickError] = useState<string | null>(null)
  const [isCreating, setIsCreating] = useState(false)

  const emitSelection = (nextParentId: string, nextSubId: string) => {
    const assignment = resolveEffectiveCategoryAssignment(categories, nextParentId, nextSubId || null)
    if (!assignment) {
      onChange('', { parentCategoryId: '', subcategoryId: '', effectiveCategoryName: '' })
      return
    }
    onChange(assignment.effectiveCategoryId, {
      parentCategoryId: assignment.parentCategory.id,
      subcategoryId: assignment.subcategory?.id ?? '',
      effectiveCategoryName: assignment.effectiveCategoryName,
    })
  }

  const handleParentChange = (nextParentId: string) => {
    // Changing parent resets subcategory to none (selects the parent collection directly by default)
    emitSelection(nextParentId, '')
  }

  const handleSubcategoryChange = (nextSubId: string) => {
    emitSelection(activeParentId, nextSubId)
  }

  const openQuickCreate = (mode: 'parent' | 'subcategory') => {
    setQuickMode(mode)
    setQuickName('')
    setQuickError(null)
  }

  const submitQuickCreate = async () => {
    const trimmed = quickName.trim()
    if (!trimmed) {
      setQuickError('Enter a name first.')
      return
    }
    if (quickMode === 'subcategory' && !activeParentId) {
      setQuickError('Select a parent category first.')
      return
    }

    setIsCreating(true)
    setQuickError(null)

    try {
      const siblingCount =
        quickMode === 'parent'
          ? parents.length
          : (subcategoriesByParentId[activeParentId]?.length ?? 0)

      const res = await fetch('/api/admin/categories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: trimmed,
          parent_id: quickMode === 'subcategory' ? activeParentId : null,
          display_order: siblingCount + 1,
        }),
      })

      const json = await res.json()
      if (!res.ok || !json.success || !json.category) {
        throw new Error(json.error || 'Failed to create category')
      }

      const created: Category = json.category
      onCategoryCreated?.(created)

      if (quickMode === 'parent') {
        onChange(created.id, {
          parentCategoryId: created.id,
          subcategoryId: '',
          effectiveCategoryName: created.name,
        })
      } else {
        onChange(created.id, {
          parentCategoryId: activeParentId,
          subcategoryId: created.id,
          effectiveCategoryName: created.name,
        })
      }

      setQuickMode(null)
      setQuickName('')
    } catch (err: any) {
      setQuickError(err?.message || 'Creation failed')
    } finally {
      setIsCreating(false)
    }
  }

  const resolvedLeafName =
    activeSubcategoryId && categoryById[activeSubcategoryId]
      ? `${categoryById[activeParentId]?.name ?? ''} / ${categoryById[activeSubcategoryId]?.name}`
      : categoryById[activeParentId]?.name || 'Unassigned'

  return (
    <div className="space-y-2.5 w-full min-w-0">
      <div className={`grid grid-cols-1 ${compact ? 'sm:grid-cols-2 gap-2.5' : 'sm:grid-cols-2 gap-4'}`}>
        {/* Parent Category Select */}
        <div className="space-y-1.5 min-w-0">
          <div className="flex items-center justify-between gap-x-2 gap-y-1 flex-wrap">
            <label className="text-[10px] uppercase tracking-wider text-neutral-400 font-medium whitespace-nowrap">
              {parentLabel} <span className="text-[#166534]">*</span>
            </label>
            {showQuickCreate && (
              <button
                type="button"
                disabled={disabled}
                onClick={() => openQuickCreate('parent')}
                className="text-[10px] font-mono text-emerald-400 hover:text-emerald-300 inline-flex items-center gap-0.5 whitespace-nowrap shrink-0 disabled:opacity-40"
              >
                <Plus className="w-2.5 h-2.5 shrink-0" />
                <span>New Category</span>
              </button>
            )}
          </div>
          <select
            value={activeParentId}
            disabled={disabled}
            onChange={(e) => handleParentChange(e.target.value)}
            className={`w-full min-w-0 ${compact ? 'h-8 text-2xs' : 'h-10 text-xs'} px-2.5 bg-chrome-950 border border-chrome-750 text-white focus:outline-none focus:border-[#166534] disabled:opacity-50`}
          >
            {!activeParentId && (
              <option value="" className="bg-chrome-950 text-zinc-400">
                Select parent category...
              </option>
            )}
            {parents.map((parent) => (
              <option key={parent.id} value={parent.id} className="bg-chrome-950 text-white">
                {parent.name}
              </option>
            ))}
          </select>
        </div>

        {/* Subcategory Select */}
        <div className="space-y-1.5 min-w-0">
          <div className="flex items-center justify-between gap-x-2 gap-y-1 flex-wrap">
            <label className="text-[10px] uppercase tracking-wider text-neutral-400 font-medium whitespace-nowrap">
              {subcategoryLabel}
            </label>
            {showQuickCreate && activeParentId && (
              <button
                type="button"
                disabled={disabled}
                onClick={() => openQuickCreate('subcategory')}
                className="text-[10px] font-mono text-zinc-300 hover:text-white inline-flex items-center gap-0.5 whitespace-nowrap shrink-0 disabled:opacity-40"
              >
                <FolderPlus className="w-2.5 h-2.5 text-amber-400 shrink-0" />
                <span>New Subcategory</span>
              </button>
            )}
          </div>
          <select
            value={activeSubcategoryId}
            disabled={disabled || !activeParentId}
            onChange={(e) => handleSubcategoryChange(e.target.value)}
            className={`w-full min-w-0 ${compact ? 'h-8 text-2xs' : 'h-10 text-xs'} px-2.5 bg-chrome-950 border border-chrome-750 text-white focus:outline-none focus:border-amber-400 disabled:opacity-50`}
          >
            <option value="" className="bg-chrome-950 text-zinc-400">
              {childOptions.length > 0
                ? '— Assign directly to Parent Category —'
                : '— No subcategories yet —'}
            </option>
            {childOptions.map((sub) => (
              <option key={sub.id} value={sub.id} className="bg-chrome-950 text-white">
                {sub.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Inline Quick-Create Panel (strictly div-based, never nested <form>) */}
      {quickMode && (
        <div className="p-2.5 bg-chrome-950 border border-chrome-750 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-300 flex items-center gap-1.5">
              <Layers className="w-3 h-3 text-emerald-400" />
              {quickMode === 'parent'
                ? 'Create New Parent Category'
                : `New Subcategory under "${categoryById[activeParentId]?.name ?? ''}"`}
            </span>
            <button
              type="button"
              onClick={() => setQuickMode(null)}
              className="text-zinc-500 hover:text-zinc-200 p-0.5"
              title="Close quick-create"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={quickName}
              onChange={(e) => setQuickName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  submitQuickCreate()
                } else if (e.key === 'Escape') {
                  e.preventDefault()
                  setQuickMode(null)
                }
              }}
              placeholder={quickMode === 'parent' ? 'e.g. Tailored Outerwear' : 'e.g. Trench Coats'}
              autoFocus
              className="flex-1 h-8 px-2.5 bg-chrome-900 border border-chrome-800 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-emerald-500"
            />
            <button
              type="button"
              disabled={isCreating}
              onClick={submitQuickCreate}
              className="h-8 px-3 bg-emerald-700 hover:bg-emerald-600 text-white text-[11px] font-mono uppercase tracking-wider flex items-center gap-1 disabled:opacity-50"
            >
              <Check className="w-3 h-3" />
              {isCreating ? 'Saving...' : 'Create'}
            </button>
          </div>
          {quickError && (
            <p className="text-[10px] font-mono text-rose-400">{quickError}</p>
          )}
        </div>
      )}

      {!compact && (
        <div className="text-[10px] font-mono text-zinc-500 flex items-center gap-1.5">
          <span>Active Storefront Placement:</span>
          <span className="text-zinc-200 font-semibold">{resolvedLeafName}</span>
        </div>
      )}
    </div>
  )
}
