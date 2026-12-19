import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import type { CollectionUpdate } from '@repo/supabase/types'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { parseJsonBody, parseSearchParams, uuidSchema } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const collectionGroupTypeSchema = z.enum(['occasion', 'collection', 'season', 'capsule'])

const collectionMutationSchema = z.object({
  id: z.string().trim().min(1).max(128).nullable().optional(),
  name: z.string().trim().min(1, 'Collection/Occasion name is required').max(150),
  slug: z.string().trim().max(150).nullable().optional(),
  group_type: collectionGroupTypeSchema.optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  image_url: z.string().trim().max(2000).nullable().optional(),
  display_order: z.coerce.number().int().min(0).max(10000).optional(),
  is_active: z.boolean().optional(),
  show_in_navbar: z.boolean().optional(),
  show_on_home: z.boolean().optional(),
  category_ids: z.array(uuidSchema).optional(),
  product_ids: z.array(uuidSchema).optional(),
})

const collectionPatchSchema = z
  .object({
    id: z.string().trim().min(1, 'Collection ID is required').max(128),
    name: z.string().trim().min(1).max(150).optional(),
    slug: z.string().trim().min(1).max(150).optional(),
    group_type: collectionGroupTypeSchema.optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    image_url: z.string().trim().max(2000).nullable().optional(),
    display_order: z.coerce.number().int().min(0).max(10000).optional(),
    is_active: z.boolean().optional(),
    show_in_navbar: z.boolean().optional(),
    show_on_home: z.boolean().optional(),
  })
  .refine(
    (d) =>
      d.name !== undefined ||
      d.slug !== undefined ||
      d.group_type !== undefined ||
      d.description !== undefined ||
      d.image_url !== undefined ||
      d.display_order !== undefined ||
      d.is_active !== undefined ||
      d.show_in_navbar !== undefined ||
      d.show_on_home !== undefined,
    { message: 'At least one field to update must be supplied' }
  )

const deleteCollectionQuerySchema = z.object({
  id: z.string().trim().min(1, 'Collection ID is required').max(128),
})

async function loadCollectionsFromConfig(supabase: any) {
  try {
    const { data } = await supabase
      .from('storefront_config')
      .select('value')
      .eq('key', 'collections')
      .maybeSingle()
    if (data?.value && Array.isArray(data.value)) {
      return data.value
    }
  } catch {}
  return []
}

async function saveCollectionsToConfig(supabase: any, collections: any[]) {
  try {
    await supabase.from('storefront_config').upsert(
      {
        key: 'collections',
        value: collections,
        description: 'Dynamic collections and occasions config',
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'key' }
    )
  } catch {}
}

export async function GET() {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const supabase = createServiceRoleClient()

    // 1. Fetch collections with relations (return [] when database is empty)
    let collections: any[] = []
    const { data: rawCols, error: collError } = await supabase
      .from('collections')
      .select('*, collection_categories(category_id), collection_products(product_id)')
      .order('display_order', { ascending: true })

    if (!collError) {
      collections = rawCols || []
    } else if (collError.code === 'PGRST205' || collError.message?.includes('schema cache')) {
      collections = await loadCollectionsFromConfig(supabase)
    } else {
      return NextResponse.json({ success: false, error: collError.message }, { status: 500 })
    }

    // 2. Fetch categories and products to compute live resolved product counts
    const [{ data: categories }, { data: products }] = await Promise.all([
      supabase.from('categories').select('id, parent_id, name, slug'),
      supabase.from('products').select('id, category_id, category').eq('is_archived', false),
    ])

    const allCats = categories || []
    const allProds = products || []

    const normalizedCollections = collections.map((col: any) => {
      const rawCategoryIds: string[] = Array.isArray(col.collection_categories)
        ? col.collection_categories.map((c: any) => c.category_id).filter(Boolean)
        : Array.isArray(col.category_ids)
          ? col.category_ids
          : []
      const rawProductIds: string[] = Array.isArray(col.collection_products)
        ? col.collection_products.map((p: any) => p.product_id).filter(Boolean)
        : Array.isArray(col.product_ids)
          ? col.product_ids
          : []

      // Expand parent categories to also include all child subcategories
      const resolvedCategoryIds = new Set<string>(rawCategoryIds)
      const mappedCatObjects = allCats.filter((c) => resolvedCategoryIds.has(c.id))
      const mappedNamesOrSlugs = new Set<string>()

      mappedCatObjects.forEach((c) => {
        mappedNamesOrSlugs.add(c.name.toLowerCase())
        mappedNamesOrSlugs.add(c.slug.toLowerCase())
        // If parent, add children
        allCats.forEach((child) => {
          if (child.parent_id === c.id) {
            resolvedCategoryIds.add(child.id)
            mappedNamesOrSlugs.add(child.name.toLowerCase())
            mappedNamesOrSlugs.add(child.slug.toLowerCase())
          }
        })
      })

      const pinnedProductIds = new Set<string>(rawProductIds)

      // Calculate total resolved matching garments
      const matchingCount = allProds.filter((p) => {
        if (pinnedProductIds.has(p.id)) return true
        if (p.category_id && resolvedCategoryIds.has(p.category_id)) return true
        if (p.category && mappedNamesOrSlugs.has(p.category.toLowerCase())) return true
        return false
      }).length

      return {
        id: col.id,
        name: col.name,
        slug: col.slug,
        group_type: col.group_type || 'occasion',
        description: col.description,
        image_url: col.image_url,
        display_order: col.display_order ?? 1,
        is_active: col.is_active ?? true,
        show_in_navbar: col.show_in_navbar ?? true,
        show_on_home: col.show_on_home ?? true,
        created_at: col.created_at,
        updated_at: col.updated_at,
        category_ids: rawCategoryIds,
        product_ids: rawProductIds,
        product_count: matchingCount,
      }
    })

    return NextResponse.json({ success: true, collections: normalizedCollections })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to list collections' },
      { status: 500 }
    )
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, collectionMutationSchema)
    if (!parsed.ok) return parsed.response

    const supabase = createServiceRoleClient()
    const {
      id,
      name,
      slug,
      group_type,
      description,
      image_url,
      display_order,
      is_active,
      show_in_navbar,
      show_on_home,
      category_ids,
      product_ids,
    } = parsed.data

    const cleanSlug =
      slug ||
      name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')

    const payload: any = {
      name,
      slug: cleanSlug,
      group_type: group_type || 'occasion',
      description: description || null,
      image_url: image_url || null,
      display_order: display_order ?? 1,
      is_active: is_active ?? true,
      show_in_navbar: show_in_navbar ?? true,
      show_on_home: show_on_home ?? true,
      updated_at: new Date().toISOString(),
    }

    let savedId = id

    // Try relational collections table first
    let tableSaveFailed = false
    try {
      if (id) {
        const { data, error } = await supabase
          .from('collections')
          .update(payload)
          .eq('id', id)
          .select()
          .single()

        if (error) {
          if (error.code === '42P01' || error.code === 'PGRST205') {
            tableSaveFailed = true
          } else {
            return NextResponse.json({ success: false, error: error.message }, { status: 400 })
          }
        } else {
          savedId = data.id
        }
      } else {
        const { data, error } = await supabase
          .from('collections')
          .insert(payload)
          .select()
          .single()

        if (error) {
          if (error.code === '42P01' || error.code === 'PGRST205') {
            tableSaveFailed = true
          } else {
            return NextResponse.json({ success: false, error: error.message }, { status: 400 })
          }
        } else {
          savedId = data.id
        }
      }

      if (!tableSaveFailed && savedId) {
        const collectionId: string = savedId
        // Synchronize category mappings (Many-to-Many)
        if (Array.isArray(category_ids)) {
          await supabase.from('collection_categories').delete().eq('collection_id', collectionId)
          if (category_ids.length > 0) {
            const catRows = category_ids.map((catId: string) => ({
              collection_id: collectionId,
              category_id: catId,
            }))
            await supabase.from('collection_categories').insert(catRows)
          }
        }

        // Synchronize pinned product mappings
        if (Array.isArray(product_ids)) {
          await supabase.from('collection_products').delete().eq('collection_id', collectionId)
          if (product_ids.length > 0) {
            const prodRows = product_ids.map((prodId: string, idx: number) => ({
              collection_id: collectionId,
              product_id: prodId,
              display_order: idx + 1,
            }))
            await supabase.from('collection_products').insert(prodRows)
          }
        }
      }
    } catch {
      tableSaveFailed = true
    }

    // Fallback: If collections table does not exist or errors, persist to storefront_config
    if (tableSaveFailed || !savedId) {
      savedId = id || `col-${Date.now().toString(16).padStart(12, '0')}`
      const currentCols = await loadCollectionsFromConfig(supabase)
      const colEntry = {
        ...payload,
        id: savedId,
        created_at: new Date().toISOString(),
        category_ids: Array.isArray(category_ids) ? category_ids : [],
        product_ids: Array.isArray(product_ids) ? product_ids : [],
      }

      const existingIdx = currentCols.findIndex((c: any) => c.id === savedId || c.slug === cleanSlug)
      if (existingIdx !== -1) {
        currentCols[existingIdx] = { ...currentCols[existingIdx], ...colEntry }
      } else {
        currentCols.push(colEntry)
      }

      await saveCollectionsToConfig(supabase, currentCols)
    }

    return NextResponse.json({
      success: true,
      collection: { ...payload, id: savedId, category_ids: category_ids || [], product_ids: product_ids || [] },
    })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to save collection' },
      { status: 500 }
    )
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, collectionPatchSchema)
    if (!parsed.ok) return parsed.response

    const supabase = createServiceRoleClient()
    const { id, ...fields } = parsed.data

    const partialUpdate: CollectionUpdate = {
      updated_at: new Date().toISOString(),
    }
    if (fields.name !== undefined) partialUpdate.name = fields.name
    if (fields.slug !== undefined) partialUpdate.slug = fields.slug
    if (fields.group_type !== undefined) partialUpdate.group_type = fields.group_type
    if (fields.description !== undefined) partialUpdate.description = fields.description
    if (fields.image_url !== undefined) partialUpdate.image_url = fields.image_url
    if (fields.display_order !== undefined) partialUpdate.display_order = fields.display_order
    if (fields.is_active !== undefined) partialUpdate.is_active = fields.is_active
    if (fields.show_in_navbar !== undefined) partialUpdate.show_in_navbar = fields.show_in_navbar
    if (fields.show_on_home !== undefined) partialUpdate.show_on_home = fields.show_on_home

    const { data, error } = await supabase
      .from('collections')
      .update(partialUpdate)
      .eq('id', id)
      .select()
      .maybeSingle()

    if (!error && data) {
      return NextResponse.json({ success: true, collection: data })
    }

    if (error && (error.code === 'PGRST205' || error.message?.includes('schema cache'))) {
      const currentCols = await loadCollectionsFromConfig(supabase)
      const idx = currentCols.findIndex((c: any) => c.id === id)
      if (idx === -1) {
        return NextResponse.json({ success: false, error: 'Collection not found' }, { status: 404 })
      }
      currentCols[idx] = { ...currentCols[idx], ...partialUpdate }
      await saveCollectionsToConfig(supabase, currentCols)
      return NextResponse.json({ success: true, collection: currentCols[idx] })
    }

    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 400 })
    }

    return NextResponse.json({ success: false, error: 'Collection not found' }, { status: 404 })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to update collection' },
      { status: 500 }
    )
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const query = parseSearchParams(req.url, deleteCollectionQuerySchema)
    if (!query.ok) return query.response

    const supabase = createServiceRoleClient()
    const { id } = query.data

    const { error } = await supabase.from('collections').delete().eq('id', id)
    if (error) {
      const currentCols = await loadCollectionsFromConfig(supabase)
      const filtered = currentCols.filter((c: any) => c.id !== id && c.slug !== id)
      await saveCollectionsToConfig(supabase, filtered)
      return NextResponse.json({ success: true })
    }

    return NextResponse.json({ success: true })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to delete collection' },
      { status: 500 }
    )
  }
}
