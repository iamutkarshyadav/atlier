import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { releaseQuarantineStock, writeOffQuarantineStock } from '@repo/supabase/utils'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { withIdempotency } from '@/lib/idempotency'
import { triggerStorefrontRevalidation } from '@/lib/revalidate'
import { parseJsonBody, uuidSchema } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const quarantineReleaseSchema = z.object({
  action: z.literal('release'),
  locationId: uuidSchema,
  quarantineShelfId: uuidSchema,
  targetShelfId: uuidSchema,
  variantId: uuidSchema,
  quantity: z.coerce.number().int().positive('Release quantity must be at least 1'),
  notes: z.string().trim().max(500).optional().nullable(),
})

const quarantineWriteOffSchema = z.object({
  action: z.literal('write_off'),
  locationId: uuidSchema,
  quarantineShelfId: uuidSchema,
  variantId: uuidSchema,
  quantity: z.coerce.number().int().positive('Write-off quantity must be at least 1'),
  notes: z.string().trim().max(500).optional().nullable(),
})

const quarantinePostSchema = z.discriminatedUnion('action', [
  quarantineReleaseSchema,
  quarantineWriteOffSchema,
])

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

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
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, quarantinePostSchema)
    if (!parsed.ok) return parsed.response

    const payload = parsed.data
    const adminClient = createServiceRoleClient()

    return withIdempotency(
      adminClient,
      req,
      '/api/admin/quarantine',
      auth.staff.userId,
      async () => {
        if (payload.action === 'release') {
          const res = await releaseQuarantineStock(adminClient, {
            locationId: payload.locationId,
            quarantineShelfId: payload.quarantineShelfId,
            targetShelfId: payload.targetShelfId,
            variantId: payload.variantId,
            quantity: payload.quantity,
            operatorId: auth.staff.userId || null,
            notes: payload.notes || null,
          })

          if (!res.success) {
            return NextResponse.json(
              { error: res.error || 'Quarantine release failed' },
              { status: 422 }
            )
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

        // action === 'write_off'
        const res = await writeOffQuarantineStock(adminClient, {
          locationId: payload.locationId,
          quarantineShelfId: payload.quarantineShelfId,
          variantId: payload.variantId,
          quantity: payload.quantity,
          operatorId: auth.staff.userId || null,
          notes: payload.notes || null,
        })

        if (!res.success) {
          return NextResponse.json(
            { error: res.error || 'Quarantine write-off failed' },
            { status: 422 }
          )
        }

        return NextResponse.json({
          success: true,
          action: 'write_off',
          quantityWrittenOff: res.quantityWrittenOff,
        })
      }
    )
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Quarantine action failed' },
      { status: 500 }
    )
  }
}
