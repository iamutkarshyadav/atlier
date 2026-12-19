import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { getLocationShelves, getShelfInventory } from '@repo/supabase/utils'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { optionalUuidSchema, parseJsonBody, UUID_REGEX, uuidSchema } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const binRoleSchema = z.enum(['pick_face', 'bulk_reserve', 'staging', 'quarantine'])

const optionalTrimmedTextSchema = (maxLen: number) =>
  z
    .preprocess(
      (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
      z.string().trim().max(maxLen).nullable()
    )
    .optional()

const optionalPositiveIntSchema = z
  .preprocess(
    (v) => (v === '' || v === undefined || v === null ? null : v),
    z.coerce.number().int().positive().max(10000000).nullable()
  )
  .optional()

const optionalPickFaceMaxSchema = z
  .preprocess(
    (v) => (v === '' || v === undefined || v === null ? null : v),
    z.coerce.number().int().min(0).max(100000).nullable()
  )
  .optional()

const createShelfSchema = z
  .object({
    location_id: uuidSchema,
    zone_id: uuidSchema,
    coordinate: z.string().trim().min(1, 'coordinate is required').max(50),
    barcode: z.string().trim().min(1, 'barcode is required').max(50),
    aisle: optionalTrimmedTextSchema(30),
    rack: optionalTrimmedTextSchema(30),
    level: optionalTrimmedTextSchema(30),
    bin_code: optionalTrimmedTextSchema(30),
    pick_sequence: z.coerce.number().int().min(0).max(999999).optional().default(1000),
    bin_role: binRoleSchema.optional().default('pick_face'),
    max_weight_grams: optionalPositiveIntSchema,
    max_volume_cm3: optionalPositiveIntSchema,
    min_pick_face_qty: z.coerce.number().int().min(0).max(100000).optional().default(0),
    max_pick_face_qty: optionalPickFaceMaxSchema,
    assigned_category_id: optionalUuidSchema,
    max_unit_capacity: z.coerce.number().int().positive().max(100000).optional().default(50),
    is_active: z.boolean().optional().default(true),
  })
  .refine(
    (data) =>
      data.max_pick_face_qty === undefined ||
      data.max_pick_face_qty === null ||
      data.max_pick_face_qty >= (data.min_pick_face_qty ?? 0),
    {
      message: 'max_pick_face_qty must be greater than or equal to min_pick_face_qty',
      path: ['max_pick_face_qty'],
    }
  )

const updateShelfSchema = z
  .object({
    id: uuidSchema,
    zone_id: uuidSchema.optional(),
    coordinate: z.string().trim().min(1).max(50).optional(),
    barcode: z.string().trim().min(1).max(50).optional(),
    aisle: optionalTrimmedTextSchema(30),
    rack: optionalTrimmedTextSchema(30),
    level: optionalTrimmedTextSchema(30),
    bin_code: optionalTrimmedTextSchema(30),
    pick_sequence: z.coerce.number().int().min(0).max(999999).optional(),
    bin_role: binRoleSchema.optional(),
    max_weight_grams: optionalPositiveIntSchema,
    max_volume_cm3: optionalPositiveIntSchema,
    min_pick_face_qty: z.coerce.number().int().min(0).max(100000).optional(),
    max_pick_face_qty: optionalPickFaceMaxSchema,
    assigned_category_id: optionalUuidSchema,
    max_unit_capacity: z.coerce.number().int().positive().max(100000).optional(),
    is_active: z.boolean().optional(),
  })
  .refine(
    (data) =>
      data.max_pick_face_qty === undefined ||
      data.max_pick_face_qty === null ||
      data.min_pick_face_qty === undefined ||
      data.max_pick_face_qty >= data.min_pick_face_qty,
    {
      message: 'max_pick_face_qty must be greater than or equal to min_pick_face_qty',
      path: ['max_pick_face_qty'],
    }
  )

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const { searchParams } = new URL(req.url)
    const locationId = searchParams.get('locationId')
    if (!locationId || !UUID_REGEX.test(locationId)) {
      return NextResponse.json({ error: 'Valid locationId query param is required' }, { status: 400 })
    }

    const supabase = createServiceRoleClient()
    const shelves = await getLocationShelves(supabase, locationId)
    const shelfIds = shelves.map((s) => s.id)

    const itemsByShelfId = new Map<string, any[]>()
    if (shelfIds.length > 0) {
      const { data: invRows, error: invErr } = await supabase
        .from('shelf_inventory')
        .select('*, variant:product_variants(*, product:products(id, title, price, image_url))')
        .in('shelf_id', shelfIds)
        .gt('quantity', 0)

      if (invErr) {
        return NextResponse.json({ error: invErr.message }, { status: 400 })
      }

      for (const row of invRows || []) {
        const list = itemsByShelfId.get(row.shelf_id) || []
        list.push(row)
        itemsByShelfId.set(row.shelf_id, list)
      }
    }

    const detailed = shelves.map((sh) => {
      const items = itemsByShelfId.get(sh.id) || []
      const total = items.reduce((sum: number, it: any) => sum + (Number(it.quantity) || 0), 0)
      return { ...sh, items, totalItems: total }
    })

    return NextResponse.json({ shelves: detailed }, { status: 200 })
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to list shelves' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, createShelfSchema)
    if (!parsed.ok) return parsed.response

    const supabase = createServiceRoleClient()

    const { data, error } = await supabase
      .from('shelves')
      .insert({
        ...parsed.data,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .select()
      .maybeSingle()

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }
    return NextResponse.json({ success: true, shelf: data }, { status: 201 })
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to create shelf' }, { status: 500 })
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, updateShelfSchema)
    if (!parsed.ok) return parsed.response

    const { id, ...updates } = parsed.data
    const supabase = createServiceRoleClient()

    const { data, error } = await supabase
      .from('shelves')
      .update({
        ...updates,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select()
      .maybeSingle()

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }
    if (!data) {
      return NextResponse.json({ error: 'Shelf bin not found' }, { status: 404 })
    }

    return NextResponse.json({ success: true, shelf: data }, { status: 200 })
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to update shelf' }, { status: 500 })
  }
}
