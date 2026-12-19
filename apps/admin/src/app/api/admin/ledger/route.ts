import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { getLocations } from '@repo/supabase/utils'
import { requireAdminStaff } from '@/lib/adminAuth'
import { UUID_REGEX } from '@/lib/validation'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const auth = await requireAdminStaff()
  if (!auth.ok) return auth.response

  try {
    const { searchParams } = new URL(req.url)
    const rawLocationId = searchParams.get('locationId')?.trim() || ''
    const locationId = rawLocationId && UUID_REGEX.test(rawLocationId) ? rawLocationId : null
    const rawLimit = parseInt(searchParams.get('limit') || '200', 10)
    const rawOffset = parseInt(searchParams.get('offset') || '0', 10)
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 500) : 200
    const offset = Number.isFinite(rawOffset) ? Math.max(rawOffset, 0) : 0

    const supabase = createServiceRoleClient()

    let query = supabase
      .from('inventory_ledger')
      .select('*', { count: 'exact' })
      .order('transaction_timestamp', { ascending: false })
      .range(offset, offset + limit - 1)

    if (locationId) {
      query = query.eq('location_id', locationId)
    }

    const [{ data: entries, count, error }, locations] = await Promise.all([
      query,
      getLocations(supabase),
    ])

    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 400 })
    }

    const rows = entries || []
    const variantIds = Array.from(new Set(rows.map((e) => e.variant_id).filter(Boolean) as string[]))
    const shelfIds = Array.from(
      new Set(rows.flatMap((e) => [e.from_shelf_id, e.to_shelf_id]).filter(Boolean) as string[])
    )

    const [{ data: varRows }, { data: shelfRows }] = await Promise.all([
      variantIds.length > 0
        ? supabase.from('product_variants').select('id, sku, size').in('id', variantIds)
        : Promise.resolve({ data: [] as any[] }),
      shelfIds.length > 0
        ? supabase.from('shelves').select('id, coordinate').in('id', shelfIds)
        : Promise.resolve({ data: [] as any[] }),
    ])

    const skuByVariantId: Record<string, string> = {}
    for (const v of varRows || []) {
      skuByVariantId[v.id] = v.sku || v.id.slice(0, 8)
    }

    const shelfCoordById: Record<string, string> = {}
    for (const s of shelfRows || []) {
      shelfCoordById[s.id] = s.coordinate
    }

    return NextResponse.json({
      success: true,
      entries: rows,
      totalCount: count ?? rows.length,
      locations,
      skuByVariantId,
      shelfCoordById,
    })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to load inventory audit ledger' },
      { status: 500 }
    )
  }
}
