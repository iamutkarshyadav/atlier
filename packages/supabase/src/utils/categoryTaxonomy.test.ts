import { describe, expect, it } from 'vitest'
import {
  partitionCategoryTree,
  resolveEffectiveCategoryAssignment,
  resolveProductTaxonomyIds,
  type Category,
} from './index'

const MOCK_CATEGORIES: Category[] = [
  {
    id: 'cat-menswear',
    name: 'Menswear',
    slug: 'menswear',
    parent_id: null,
    description: null,
    image_url: null,
    display_order: 1,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  },
  {
    id: 'cat-womenswear',
    name: 'Womenswear',
    slug: 'womenswear',
    parent_id: null,
    description: null,
    image_url: null,
    display_order: 2,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  },
  {
    id: 'sub-outerwear',
    name: 'Outerwear',
    slug: 'outerwear',
    parent_id: 'cat-menswear',
    description: null,
    image_url: null,
    display_order: 2,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  },
  {
    id: 'sub-shirting',
    name: 'Shirting',
    slug: 'shirting',
    // Simulate legacy fallback encoding inside description
    parent_id: null,
    description: 'Tailored shirts <!--parent_id:cat-menswear-->',
    image_url: null,
    display_order: 1,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  },
  {
    id: 'sub-dresses',
    name: 'Dresses',
    slug: 'dresses',
    parent_id: 'cat-womenswear',
    description: null,
    image_url: null,
    display_order: 1,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  },
]

describe('category taxonomy helpers', () => {
  it('partitions parents and normalizes fallback-encoded subcategories sorted by display_order', () => {
    const tree = partitionCategoryTree(MOCK_CATEGORIES)

    expect(tree.parents.map((p) => p.id)).toEqual(['cat-menswear', 'cat-womenswear'])
    expect(tree.subcategoriesByParentId['cat-menswear']?.map((s) => s.id)).toEqual([
      'sub-shirting',
      'sub-outerwear',
    ])
    expect(tree.categoryById['sub-shirting']?.description).toBe('Tailored shirts')
    expect(tree.subcategoriesByParentId['cat-womenswear']?.map((s) => s.id)).toEqual([
      'sub-dresses',
    ])
  })

  it('resolves leaf subcategory ID back to both parent and subcategory IDs', () => {
    const resolved = resolveProductTaxonomyIds(MOCK_CATEGORIES, 'sub-shirting', null)
    expect(resolved.parentCategoryId).toBe('cat-menswear')
    expect(resolved.subcategoryId).toBe('sub-shirting')
    expect(resolved.parentCategory?.name).toBe('Menswear')
    expect(resolved.subcategory?.name).toBe('Shirting')
  })

  it('resolves parent category ID with empty subcategoryId and supports legacy name fallback', () => {
    const byParent = resolveProductTaxonomyIds(MOCK_CATEGORIES, 'cat-womenswear', null)
    expect(byParent.parentCategoryId).toBe('cat-womenswear')
    expect(byParent.subcategoryId).toBe('')

    const byLegacyName = resolveProductTaxonomyIds(MOCK_CATEGORIES, null, 'dresses')
    expect(byLegacyName.parentCategoryId).toBe('cat-womenswear')
    expect(byLegacyName.subcategoryId).toBe('sub-dresses')

    const unknown = resolveProductTaxonomyIds(MOCK_CATEGORIES, 'nonexistent', 'Unknown')
    expect(unknown.parentCategoryId).toBe('')
    expect(unknown.subcategoryId).toBe('')
  })

  it('computes effective leaf assignment and rejects mismatched subcategory across parents', () => {
    const withSub = resolveEffectiveCategoryAssignment(
      MOCK_CATEGORIES,
      'cat-menswear',
      'sub-outerwear'
    )
    expect(withSub?.effectiveCategoryId).toBe('sub-outerwear')
    expect(withSub?.effectiveCategoryName).toBe('Outerwear')
    expect(withSub?.subcategory?.id).toBe('sub-outerwear')

    // Mismatched subcategory ('sub-dresses' belongs to 'cat-womenswear', not 'cat-menswear')
    const mismatched = resolveEffectiveCategoryAssignment(
      MOCK_CATEGORIES,
      'cat-menswear',
      'sub-dresses'
    )
    expect(mismatched?.effectiveCategoryId).toBe('cat-menswear')
    expect(mismatched?.effectiveCategoryName).toBe('Menswear')
    expect(mismatched?.subcategory).toBeNull()

    expect(resolveEffectiveCategoryAssignment(MOCK_CATEGORIES, 'missing-parent')).toBeNull()
  })
})
