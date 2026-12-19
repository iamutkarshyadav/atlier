import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { parseSearchParams, uuidSchema } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const querySchema = z.object({
  locationId: uuidSchema,
  status: z
    .enum(['open', 'pending', 'in_progress', 'completed', 'cancelled', 'all'])
    .optional()
    .default('open'),
})

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsed = parseSearchParams(req.url, querySchema)
    if (!parsed.ok) return parsed.response

    const { locationId, status } = parsed.data
    const supabase = createServiceRoleClient()

    let query = supabase
      .from('replenishment_tasks')
      .select(`
        id,
        location_id,
        variant_id,
        from_shelf_id,
        to_shelf_id,
        requested_qty,
        status,
        triggered_by,
        completed_by,
        completed_at,
        created_at,
        variant:product_variants (
          id,
          sku,
          size,
          color,
          product:products (
            id,
            title
          )
        ),
        from_shelf:shelves!replenishment_tasks_from_shelf_id_fkey (
          id,
          coordinate,
          barcode,
          bin_role
        ),
        to_shelf:shelves!replenishment_tasks_to_shelf_id_fkey (
          id,
          coordinate,
          barcode,
          bin_role
        )
      `)
      .eq('location_id', locationId)
      .order('created_at', { ascending: false })
      .limit(100)

    if (status === 'open') {
      query = query.in('status', ['pending', 'in_progress'])
    } else if (status !== 'all') {
      query = query.eq('status', status)
    }

    const { data, error } = await query
    if (error) {
      return NextResponse.json(
        { success: false, error: error.message || 'Failed to fetch replenishment tasks' },
        { status: 400 }
      )
    }

    return NextResponse.json({ success: true, tasks: data ?? [] }, { status: 200 })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to fetch replenishment tasks' },
      { status: 500 }
    )
  }
}
