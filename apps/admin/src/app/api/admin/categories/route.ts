import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { normalizeCategoryRow, partitionCategoryTree } from '@repo/supabase/utils'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { optionalUuidSchema, parseJsonBody, parseSearchParams, uuidSchema } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const categoryMutationSchema = z.object({
  id: optionalUuidSchema,
  name: z.string().trim().min(1, 'Category name is required').max(150),
  slug: z.string().trim().max(150).nullable().optional(),
  parent_id: optionalUuidSchema,
  description: z.string().trim().max(2000).nullable().optional(),
  image_url: z.string().trim().max(2000).nullable().optional(),
  display_order: z.coerce.number().int().min(0).max(10000).optional(),
})

const deleteCategoryQuerySchema = z.object({
  id: uuidSchema,
})

export async function GET() {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const supabase = createServiceRoleClient()
    const [categoriesRes, productsRes] = await Promise.all([
      supabase
        .from('categories')
        .select('*')
        .order('display_order', { ascending: true }),
      supabase
        .from('products')
        .select('id, category_id, category')
        .eq('is_archived', false),
    ])

    if (categoriesRes.error) {
      return NextResponse.json({ success: false, error: categoriesRes.error.message }, { status: 500 })
    }

    const normalized = (categoriesRes.data || []).map(normalizeCategoryRow)
    const { parents, subcategoriesByParentId, categoryById } = partitionCategoryTree(normalized)

    const categoryIdByLabel = new Map<string, string>()
    for (const cat of normalized) {
      categoryIdByLabel.set(cat.name.trim().toLowerCase(), cat.id)
      categoryIdByLabel.set(cat.slug.trim().toLowerCase(), cat.id)
    }

    const directCounts: Record<string, number> = {}
    for (const cat of normalized) {
      directCounts[cat.id] = 0
    }

    for (const prod of productsRes.data || []) {
      const targetId =
        prod.category_id && categoryById[prod.category_id]
          ? prod.category_id
          : prod.category
            ? categoryIdByLabel.get(String(prod.category).trim().toLowerCase())
            : undefined

      if (targetId && directCounts[targetId] !== undefined) {
        directCounts[targetId] += 1
      }
    }

    const productCountsByCategoryId: Record<string, { direct: number; total: number }> = {}
    for (const cat of normalized) {
      const direct = directCounts[cat.id] ?? 0
      productCountsByCategoryId[cat.id] = { direct, total: direct }
    }

    for (const parent of parents) {
      const childSum = (subcategoriesByParentId[parent.id] || []).reduce(
        (sum, child) => sum + (directCounts[child.id] ?? 0),
        0
      )
      productCountsByCategoryId[parent.id] = {
        direct: directCounts[parent.id] ?? 0,
        total: (directCounts[parent.id] ?? 0) + childSum,
      }
    }

    return NextResponse.json({
      success: true,
      categories: normalized,
      productCountsByCategoryId,
    })
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || 'Failed to list categories' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, categoryMutationSchema)
    if (!parsed.ok) return parsed.response

    const supabase = createServiceRoleClient()
    const { id, name, slug, parent_id, description, image_url, display_order } = parsed.data

    const cleanSlug =
      slug ||
      name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')

    const targetParentId = parent_id ?? null
    const cleanDesc = (description || '').replace(/<!--parent_id:[a-zA-Z0-9_-]+-->/g, '').trim()

    // If a parent_id is specified, embed it into description so remote Supabase
    // seamlessly persists the hierarchy without requiring 'parent_id' column in schema cache
    const effectiveDescription = targetParentId
      ? `${cleanDesc ? cleanDesc + ' ' : ''}<!--parent_id:${targetParentId}-->`
      : cleanDesc || null

    const payload: any = {
      name,
      slug: cleanSlug,
      parent_id: targetParentId,
      description: effectiveDescription,
      image_url: image_url || null,
      display_order: display_order ?? 1,
      updated_at: new Date().toISOString(),
    }

    if (id) {
      // Guard: Cannot be own parent
      if (targetParentId === id) {
        return NextResponse.json({ success: false, error: 'Category cannot be its own parent' }, { status: 400 })
      }

      let { data, error } = await supabase
        .from('categories')
        .update(payload)
        .eq('id', id)
        .select()
        .single()

      if (error && (error.code === '42703' || error.code === 'PGRST204' || error.message?.includes('parent_id') || error.message?.includes('schema cache'))) {
        const fallback = { ...payload }
        delete fallback.parent_id
        const retry = await supabase.from('categories').update(fallback).eq('id', id).select().single()
        data = retry.data
        error = retry.error
      }

      if (error) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 })
      }
      return NextResponse.json({ success: true, category: normalizeCategoryRow(data) })
    } else {
      let { data, error } = await supabase
        .from('categories')
        .insert(payload)
        .select()
        .single()

      if (error && (error.code === '42703' || error.code === 'PGRST204' || error.message?.includes('parent_id') || error.message?.includes('schema cache'))) {
        const fallback = { ...payload }
        delete fallback.parent_id
        const retry = await supabase.from('categories').insert(fallback).select().single()
        data = retry.data
        error = retry.error
      }

      if (error) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 })
      }
      return NextResponse.json({ success: true, category: normalizeCategoryRow(data) })
    }
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || 'Failed to save category' }, { status: 500 })
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const query = parseSearchParams(req.url, deleteCategoryQuerySchema)
    if (!query.ok) return query.response

    const supabase = createServiceRoleClient()
    const { id } = query.data

    const [{ count: childCount }, { count: prodCount }] = await Promise.all([
      supabase.from('categories').select('id', { count: 'exact', head: true }).eq('parent_id', id),
      supabase
        .from('products')
        .select('id', { count: 'exact', head: true })
        .or(`category_id.eq.${id},subcategory_id.eq.${id}`),
    ])

    if ((childCount ?? 0) > 0) {
      return NextResponse.json(
        {
          success: false,
          error: `Cannot delete category with ${childCount} child subcategory(ies). Delete or reassign them first.`,
        },
        { status: 409 }
      )
    }

    if ((prodCount ?? 0) > 0) {
      return NextResponse.json(
        {
          success: false,
          error: `Cannot delete category referenced by ${prodCount} product(s). Reassign products first.`,
        },
        { status: 409 }
      )
    }

    const { error } = await supabase.from('categories').delete().eq('id', id)
    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 500 })
    }

    return NextResponse.json({ success: true })
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || 'Failed to delete category' }, { status: 500 })
  }
}
