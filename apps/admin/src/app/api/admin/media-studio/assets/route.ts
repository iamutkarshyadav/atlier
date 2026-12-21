import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createServiceRoleClient } from '@repo/supabase/server'
import { requireAdminStaff } from '@/lib/adminAuth'
import { optionalUuidSchema, parseJsonBody, UUID_REGEX } from '@/lib/validation'
import { isMissingMediaStudioTableError } from '@/lib/ai/mediaStorage'

export const dynamic = 'force-dynamic'

const createAssetSchema = z.object({
  folder_id: optionalUuidSchema,
  asset_kind: z.enum(['raw_sample', 'ai_generated']).optional().default('raw_sample'),
  url: z.string().trim().min(1),
  storage_path: z.string().trim().min(1),
  bucket: z.string().trim().optional().default('product-media'),
  original_filename: z.string().trim().max(260).optional().nullable(),
  mime_type: z.string().trim().max(120).optional().nullable(),
  file_size_bytes: z.coerce.number().int().min(0).optional().nullable(),
  sha256_hash: z.string().trim().max(128).optional().nullable(),
  product_id: optionalUuidSchema,
  variant_id: optionalUuidSchema,
  tags: z.array(z.string().trim().max(60)).max(20).optional().default([]),
  notes: z.string().trim().max(500).optional().nullable(),
})

const patchAssetsSchema = z.object({
  assetIds: z.array(z.string().regex(UUID_REGEX)).min(1).max(100),
  folder_id: z.union([z.string().regex(UUID_REGEX), z.null()]).optional(),
  product_id: z.union([z.string().regex(UUID_REGEX), z.null()]).optional(),
  variant_id: z.union([z.string().regex(UUID_REGEX), z.null()]).optional(),
  tags: z.array(z.string().trim().max(60)).max(20).optional(),
  notes: z.string().trim().max(500).nullable().optional(),
})

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const sp = new URL(req.url).searchParams
    const folderId = sp.get('folderId')
    const productId = sp.get('productId')
    const filter = sp.get('filter') || 'all' // all | unassigned | assigned | raw_sample | ai_generated
    const search = (sp.get('search') || '').trim().toLowerCase()

    const supabase = createServiceRoleClient()
    let query = (supabase as any)
      .from('media_assets')
      .select('*, product:products(id, title, is_published, price), folder:media_folders(id, name, full_path)')
      .order('created_at', { ascending: false })
      .limit(300)

    if (folderId && UUID_REGEX.test(folderId)) {
      query = query.eq('folder_id', folderId)
    }
    if (productId && UUID_REGEX.test(productId)) {
      query = query.eq('product_id', productId)
    }
    if (filter === 'unassigned') {
      query = query.is('product_id', null)
    } else if (filter === 'assigned') {
      query = query.not('product_id', 'is', null)
    } else if (filter === 'raw_sample' || filter === 'ai_generated') {
      query = query.eq('asset_kind', filter)
    }

    const { data, error } = await query
    if (error) {
      if (isMissingMediaStudioTableError(error)) {
        return NextResponse.json({
          success: true,
          assets: [],
          migrationPending: true,
          migrationFile: 'packages/supabase/migrations/20261224_ai_media_studio.sql',
        })
      }
      return NextResponse.json({ success: false, error: error.message }, { status: 500 })
    }

    const rows: any[] = data || []
    const filtered = search
      ? rows.filter((a) =>
          [a.original_filename, a.product?.title, a.folder?.full_path, a.notes, ...(a.tags || [])]
            .filter(Boolean)
            .join(' ')
            .toLowerCase()
            .includes(search)
        )
      : rows

    return NextResponse.json({ success: true, assets: filtered, migrationPending: false })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to load media assets' },
      { status: 500 }
    )
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, createAssetSchema)
    if (!parsed.ok) return parsed.response

    const supabase = createServiceRoleClient()

    // SHA-256 dedupe within same folder
    if (parsed.data.sha256_hash) {
      let dupQuery = (supabase as any)
        .from('media_assets')
        .select('*')
        .eq('sha256_hash', parsed.data.sha256_hash)
        .limit(1)

      dupQuery = parsed.data.folder_id
        ? dupQuery.eq('folder_id', parsed.data.folder_id)
        : dupQuery.is('folder_id', null)

      const { data: dupRows } = await dupQuery
      if (Array.isArray(dupRows) && dupRows.length > 0) {
        return NextResponse.json({ success: true, asset: dupRows[0], deduplicated: true })
      }
    }

    const { data, error } = await (supabase as any)
      .from('media_assets')
      .insert({
        folder_id: parsed.data.folder_id || null,
        asset_kind: parsed.data.asset_kind,
        url: parsed.data.url,
        storage_path: parsed.data.storage_path,
        bucket: parsed.data.bucket,
        original_filename: parsed.data.original_filename || null,
        mime_type: parsed.data.mime_type || null,
        file_size_bytes: parsed.data.file_size_bytes ?? null,
        sha256_hash: parsed.data.sha256_hash || null,
        product_id: parsed.data.product_id || null,
        variant_id: parsed.data.variant_id || null,
        tags: parsed.data.tags,
        notes: parsed.data.notes || null,
        created_by: auth.staff.userId,
      })
      .select('*, product:products(id, title, is_published, price), folder:media_folders(id, name, full_path)')
      .single()

    if (error || !data) {
      if (isMissingMediaStudioTableError(error)) {
        return NextResponse.json(
          {
            success: false,
            error:
              'AI Media Studio tables are not applied on Supabase yet. Apply packages/supabase/migrations/20261224_ai_media_studio.sql first.',
          },
          { status: 400 }
        )
      }
      return NextResponse.json({ success: false, error: error?.message || 'Failed to save asset' }, { status: 400 })
    }

    return NextResponse.json({ success: true, asset: data }, { status: 201 })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to register asset' },
      { status: 500 }
    )
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, patchAssetsSchema)
    if (!parsed.ok) return parsed.response

    const { assetIds, ...fields } = parsed.data
    const patch: Record<string, any> = { updated_at: new Date().toISOString() }
    if ('folder_id' in fields) patch.folder_id = fields.folder_id
    if ('product_id' in fields) patch.product_id = fields.product_id
    if ('variant_id' in fields) patch.variant_id = fields.variant_id
    if ('tags' in fields) patch.tags = fields.tags
    if ('notes' in fields) patch.notes = fields.notes

    const supabase = createServiceRoleClient()
    const { data, error } = await (supabase as any)
      .from('media_assets')
      .update(patch)
      .in('id', assetIds)
      .select('id')

    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 400 })
    }

    return NextResponse.json({ success: true, updatedCount: (data || []).length })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to update assets' },
      { status: 500 }
    )
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const id = new URL(req.url).searchParams.get('id') || ''
    if (!UUID_REGEX.test(id)) {
      return NextResponse.json({ success: false, error: 'Valid asset ID required' }, { status: 400 })
    }

    const supabase = createServiceRoleClient()
    const { error } = await (supabase as any).from('media_assets').delete().eq('id', id)
    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 400 })
    }

    return NextResponse.json({ success: true })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to delete asset' },
      { status: 500 }
    )
  }
}
