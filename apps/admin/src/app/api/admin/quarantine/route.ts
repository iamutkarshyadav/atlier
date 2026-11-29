import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { releaseQuarantineStock, writeOffQuarantineStock } from '@repo/supabase/utils'
import { resolveAdminStaffContext } from '@/lib/adminAuth'
import { triggerStorefrontRevalidation } from '@/lib/revalidate'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  try {
    const auth = await resolveAdminStaffContext()
    if (!auth.authorized && process.env.NODE_ENV === 'production') {
      return NextResponse.json({ error: 'Unauthorized: Staff session required' }, { status: 401 })
    }

    const { searchParams } = new URL(req.url)
    const locationId = searchParams.get('locationId')
    const adminClient = createServiceRoleClient()

    const [shelvesRes, zonesRes, shelfInvRes, locsRes] = await Promise.all([
      adminClient
        .from('shelves')
        .select('id, location_id, zone_id, coordinate, barcode, max_unit_capacity, is_active')
        .eq('is_active', true)
        .order('coordinate', { ascending: true }),
      adminClient.from('location_zones').select('*'),
      adminClient
        .from('shelf_inventory')
        .select(
          'id, shelf_id, variant_id, quantity, updated_at, variant:product_variants(id, product_id, sku, size, barcode, product:products(id, title))'
        )
        .gt('quantity', 0),
      adminClient.from('locations').select('id, code, name').eq('is_active', true),
    ])

    const locById = new Map<string, { code: string; name: string }>(
      (locsRes.data || []).map((l) => [l.id, { code: l.code, name: l.name }])
    )
    const zoneById = new Map<string, string>(
      ((zonesRes.data || []) as Array<Record<string, any>>).map((z) => [
        z.id,
        String(z.type || z.zone_type || 'bulk_storage'),
      ])
    )

    const quarantineShelfIds = new Set<string>()
    const shelfById = new Map<string, any>()
    const sellableShelvesByLoc: Record<string, any[]> = {}

    for (const sh of shelvesRes.data || []) {
      const zType = zoneById.get(sh.zone_id) || 'bulk_storage'
      const enriched = {
        ...sh,
        zone_type: zType,
        location_code: locById.get(sh.location_id)?.code || 'HUB',
      }
      shelfById.set(sh.id, enriched)

      if (zType === 'quarantine' || zType === 'damaged_quarantine') {
        quarantineShelfIds.add(sh.id)
      } else if (zType !== 'courier_transit' && zType !== 'fitting_room_quarantine') {
        if (!sellableShelvesByLoc[sh.location_id]) sellableShelvesByLoc[sh.location_id] = []
        sellableShelvesByLoc[sh.location_id].push(enriched)
      }
    }

    const quarantineItems: any[] = []
    for (const row of shelfInvRes.data || []) {
      if (!quarantineShelfIds.has(row.shelf_id)) continue
      const sh = shelfById.get(row.shelf_id)
      if (!sh) continue
      if (locationId && sh.location_id !== locationId) continue

      const variant = (row as any).variant
      quarantineItems.push({
        id: row.id,
        locationId: sh.location_id,
        locationCode: sh.location_code,
        quarantineShelfId: sh.id,
        quarantineCoordinate: sh.coordinate,
        variantId: row.variant_id,
        productId: variant?.product_id || variant?.product?.id || null,
        productTitle: variant?.product?.title || 'Garment',
        sku: variant?.sku || 'SKU',
        size: variant?.size || 'OS',
        quantity: row.quantity,
        updatedAt: row.updated_at,
      })
    }

    return NextResponse.json({
      items: quarantineItems,
      sellableShelvesByLoc,
    })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to load quarantine workbench' },
      { status: 500 }
    )
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await resolveAdminStaffContext()
    if (!auth.authorized && process.env.NODE_ENV === 'production') {
      return NextResponse.json({ error: 'Unauthorized: Staff session required' }, { status: 401 })
    }

    const body = await req.json()
    const {
      action,
      locationId,
      quarantineShelfId,
      targetShelfId,
      variantId,
      quantity,
      notes,
    } = body as {
      action: 'release' | 'write_off'
      locationId: string
      quarantineShelfId: string
      targetShelfId?: string
      variantId: string
      quantity: number
      notes?: string
    }

    if (!action || !locationId || !quarantineShelfId || !variantId || !quantity) {
      return NextResponse.json(
        { error: 'Missing required fields for quarantine action' },
        { status: 400 }
      )
    }

    const adminClient = createServiceRoleClient()

    if (action === 'release') {
      if (!targetShelfId) {
        return NextResponse.json(
          { error: 'targetShelfId is required when releasing stock to sellable shelves' },
          { status: 400 }
        )
      }

      const res = await releaseQuarantineStock(adminClient, {
        locationId,
        quarantineShelfId,
        targetShelfId,
        variantId,
        quantity: Number(quantity),
        operatorId: auth.userId || null,
        notes: notes || null,
      })

      if (!res.success) {
        return NextResponse.json({ error: res.error || 'Quarantine release failed' }, { status: 422 })
      }

      await Promise.all([
        triggerStorefrontRevalidation({ path: '/' }),
        triggerStorefrontRevalidation({ path: '/shop' }),
        res.productId
          ? triggerStorefrontRevalidation({ path: `/product/${res.productId}` })
          : Promise.resolve(),
      ])

      return NextResponse.json({
        success: true,
        action: 'release',
        quantityReleased: res.quantityReleased,
        newVariantStock: res.newVariantStock,
      })
    }

    if (action === 'write_off') {
      const res = await writeOffQuarantineStock(adminClient, {
        locationId,
        quarantineShelfId,
        variantId,
        quantity: Number(quantity),
        operatorId: auth.userId || null,
        notes: notes || null,
      })

      if (!res.success) {
        return NextResponse.json({ error: res.error || 'Quarantine write-off failed' }, { status: 422 })
      }

      return NextResponse.json({
        success: true,
        action: 'write_off',
        quantityWrittenOff: res.quantityWrittenOff,
      })
    }

    return NextResponse.json({ error: 'Invalid quarantine action' }, { status: 400 })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Quarantine action failed' },
      { status: 500 }
    )
  }
}
