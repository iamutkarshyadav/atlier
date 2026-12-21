import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createServiceRoleClient } from '@repo/supabase/server'
import { requireAdminStaff } from '@/lib/adminAuth'
import { optionalUuidSchema, parseJsonBody, UUID_REGEX } from '@/lib/validation'
import { isMissingMediaStudioTableError } from '@/lib/ai/mediaStorage'

export const dynamic = 'force-dynamic'

const createFolderSchema = z.object({
  full_path: z.string().trim().min(1).max(300),
  supplier_id: optionalUuidSchema,
  default_product_id: optionalUuidSchema,
})

const renameFolderSchema = z.object({
  id: z.string().regex(UUID_REGEX, 'Valid folder ID required'),
  name: z.string().trim().min(1).max(120),
})

function sanitizePathSegments(raw: string): string[] {
  return raw
    .split(/[\\/]+/)
    .map((s) => s.trim().replace(/[^a-zA-Z0-9._ -]/g, '-'))
    .filter((s) => s.length > 0 && s !== '.' && s !== '..')
}

export async function GET() {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const supabase = createServiceRoleClient()
    const { data, error } = await (supabase as any)
      .from('media_folders')
      .select('*')
      .order('full_path', { ascending: true })

    if (error) {
      if (isMissingMediaStudioTableError(error)) {
        return NextResponse.json({
          success: true,
          folders: [],
          migrationPending: true,
          migrationFile: 'packages/supabase/migrations/20261224_ai_media_studio.sql',
        })
      }
      return NextResponse.json({ success: false, error: error.message }, { status: 500 })
    }

    return NextResponse.json({ success: true, folders: data || [], migrationPending: false })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to load folders' },
      { status: 500 }
    )
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, createFolderSchema)
    if (!parsed.ok) return parsed.response

    const segments = sanitizePathSegments(parsed.data.full_path)
    if (segments.length === 0) {
      return NextResponse.json({ success: false, error: 'Valid folder path required' }, { status: 400 })
    }

    const supabase = createServiceRoleClient()
    let parentId: string | null = null
    let runningPath = ''
    let leafFolder: any = null

    for (const seg of segments) {
      runningPath = runningPath ? `${runningPath}/${seg}` : seg

      const { data: existing, error: lookupErr } = await (supabase as any)
        .from('media_folders')
        .select('*')
        .eq('full_path', runningPath)
        .maybeSingle()

      if (lookupErr && isMissingMediaStudioTableError(lookupErr)) {
        return NextResponse.json(
          {
            success: false,
            error:
              'AI Media Studio tables are not applied on Supabase yet. Apply packages/supabase/migrations/20261224_ai_media_studio.sql first.',
          },
          { status: 400 }
        )
      }

      if (existing) {
        parentId = existing.id
        leafFolder = existing
        continue
      }

      const { data: created, error: createErr } = await (supabase as any)
        .from('media_folders')
        .insert({
          parent_id: parentId,
          name: seg,
          full_path: runningPath,
          supplier_id: parsed.data.supplier_id || null,
          default_product_id: parsed.data.default_product_id || null,
          created_by: auth.staff.userId,
        })
        .select('*')
        .single()

      if (createErr || !created) {
        return NextResponse.json(
          { success: false, error: createErr?.message || 'Failed to create folder' },
          { status: 400 }
        )
      }

      parentId = created.id
      leafFolder = created
    }

    return NextResponse.json({ success: true, folder: leafFolder }, { status: 201 })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to create folder' },
      { status: 500 }
    )
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, renameFolderSchema)
    if (!parsed.ok) return parsed.response

    const supabase = createServiceRoleClient()
    const { data: existing, error: fetchErr } = await (supabase as any)
      .from('media_folders')
      .select('*')
      .eq('id', parsed.data.id)
      .maybeSingle()

    if (fetchErr || !existing) {
      return NextResponse.json({ success: false, error: 'Folder not found' }, { status: 404 })
    }

    const cleanName = sanitizePathSegments(parsed.data.name)[0] || parsed.data.name
    const parentPath = existing.full_path.includes('/')
      ? existing.full_path.split('/').slice(0, -1).join('/')
      : ''
    const nextPath = parentPath ? `${parentPath}/${cleanName}` : cleanName

    const { data, error } = await (supabase as any)
      .from('media_folders')
      .update({
        name: cleanName,
        full_path: nextPath,
        updated_at: new Date().toISOString(),
      })
      .eq('id', parsed.data.id)
      .select('*')
      .single()

    if (error || !data) {
      return NextResponse.json({ success: false, error: error?.message || 'Rename failed' }, { status: 400 })
    }

    return NextResponse.json({ success: true, folder: data })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to rename folder' },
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
      return NextResponse.json({ success: false, error: 'Valid folder ID required' }, { status: 400 })
    }

    const supabase = createServiceRoleClient()
    const { error } = await (supabase as any).from('media_folders').delete().eq('id', id)
    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 400 })
    }

    return NextResponse.json({ success: true })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to delete folder' },
      { status: 500 }
    )
  }
}
