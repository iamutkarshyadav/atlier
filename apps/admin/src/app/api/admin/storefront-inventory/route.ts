import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { getCompleteInventory } from '@repo/supabase/utils'
import { requireAdminStaff } from '@/lib/adminAuth'
import { UUID_REGEX } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const QUARANTINE_ZONE_TYPES = new Set([
  'quarantine',
  'damaged_quarantine',
  'fitting_room_quarantine',
  'courier_transit',
])

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const { searchParams } = new URL(req.url)
    const publishedOnly = searchParams.get('publishedOnly') === 'true'
    const includeInboundMeta = searchParams.get('includeInbound') === 'true'
    const locationIdParam = searchParams.get('locationId')?.trim() || ''
    const limitParam = parseInt(searchParams.get('limit') || '0', 10)

    const locationId = locationIdParam && UUID_REGEX.test(locationIdParam) ? locationIdParam : null

    const supabase = createServiceRoleClient()
    let products = await getCompleteInventory(supabase, { publishedOnly })
    if (limitParam > 0) {
      products = products.slice(0, limitParam)
    }

    // Attach real location-specific sellable shelf stock & shelf coordinates when requested
    if (locationId) {
      const { data: locShelves } = await supabase
        .from('shelves')
        .select('id, coordinate, zone_id, location_zones(type, zone_type)')
        .eq('location_id', locationId)
        .eq('is_active', true)

      const sellableShelves = (locShelves || []).filter((s: any) => {
        const zt = String(s.location_zones?.type || s.location_zones?.zone_type || 'bulk_storage')
        return !QUARANTINE_ZONE_TYPES.has(zt)
      })
      const sellableShelfIds = sellableShelves.map((s: any) => s.id as string)
      const shelfCoordById = new Map<string, string>(
        sellableShelves.map((s: any) => [s.id as string, s.coordinate as string])
      )
      const defaultFloorShelf =
        sellableShelves.find((s: any) => String(s.coordinate || '').includes('FLR')) ||
        sellableShelves[0] ||
        null

      const variantIds = products.flatMap((p) => (p.variants || []).map((v) => v.id))
      const shelfQtyByVariant = new Map<string, { qty: number; shelfId: string; coord: string }>()
      const reservedByVariant = new Map<string, number>()

      if (variantIds.length > 0 && sellableShelfIds.length > 0) {
        const [{ data: siRows }, { data: levelRows }] = await Promise.all([
          supabase
            .from('shelf_inventory')
            .select('variant_id, shelf_id, quantity')
            .in('shelf_id', sellableShelfIds)
            .in('variant_id', variantIds)
            .gt('quantity', 0),
          supabase
            .from('inventory_levels')
            .select('variant_id, reserved')
            .eq('location_id', locationId)
            .in('variant_id', variantIds),
        ])

        for (const lr of levelRows || []) {
          reservedByVariant.set(lr.variant_id, Number(lr.reserved) || 0)
        }

        // Prefer FLR shelf if variant sits on multiple bins, summing total sellable qty at location
        for (const row of siRows || []) {
          const coord = shelfCoordById.get(row.shelf_id) || 'FLR-A-01-A1'
          const qty = Number(row.quantity) || 0
          const existing = shelfQtyByVariant.get(row.variant_id)
          if (!existing) {
            shelfQtyByVariant.set(row.variant_id, {
              qty,
              shelfId: row.shelf_id,
              coord,
            })
          } else {
            const preferNew = coord.includes('FLR') && !existing.coord.includes('FLR')
            shelfQtyByVariant.set(row.variant_id, {
              qty: existing.qty + qty,
              shelfId: preferNew ? row.shelf_id : existing.shelfId,
              coord: preferNew ? coord : existing.coord,
            })
          }
        }
      }

      products = products.map((p) => {
        const enrichedVariants = (p.variants || []).map((v) => {
          const entry = shelfQtyByVariant.get(v.id)
          const reserved = reservedByVariant.get(v.id) || 0
          const availableAtLoc = Math.max(0, (entry?.qty || 0) - reserved)
          return {
            ...v,
            local_stock: availableAtLoc,
            primary_shelf_id: entry?.shelfId || defaultFloorShelf?.id || null,
            primary_shelf_coordinate: entry?.coord || null,
          }
        })
        const localTotal = enrichedVariants.reduce((sum, v) => sum + (v.local_stock || 0), 0)
        return {
          ...p,
          variants: enrichedVariants as any,
          local_stock: localTotal,
        }
      })
    } else {
      // Global 'ALL' mode: attach real primary shelf coordinates from active sellable shelves
      const variantIds = products.flatMap((p) => (p.variants || []).map((v) => v.id))
      if (variantIds.length > 0) {
        const [{ data: allShelves }, { data: siRows }] = await Promise.all([
          supabase
            .from('shelves')
            .select('id, coordinate, zone_id, location_zones(type, zone_type)')
            .eq('is_active', true),
          supabase
            .from('shelf_inventory')
            .select('variant_id, shelf_id, quantity')
            .in('variant_id', variantIds)
            .gt('quantity', 0),
        ])

        const sellableCoordById = new Map<string, string>()
        for (const s of (allShelves || []) as any[]) {
          const zt = String(s.location_zones?.type || s.location_zones?.zone_type || 'bulk_storage')
          if (!QUARANTINE_ZONE_TYPES.has(zt)) {
            sellableCoordById.set(s.id, s.coordinate)
          }
        }

        const primaryByVariant = new Map<string, { shelfId: string; coord: string }>()
        for (const row of siRows || []) {
          const coord = sellableCoordById.get(row.shelf_id)
          if (!coord) continue
          const existing = primaryByVariant.get(row.variant_id)
          if (!existing || (coord.includes('FLR') && !existing.coord.includes('FLR'))) {
            primaryByVariant.set(row.variant_id, { shelfId: row.shelf_id, coord })
          }
        }

        products = products.map((p) => ({
          ...p,
          variants: (p.variants || []).map((v) => {
            const match = primaryByVariant.get(v.id)
            return {
              ...v,
              primary_shelf_id: match?.shelfId || null,
              primary_shelf_coordinate: match?.coord || null,
            }
          }) as any,
        }))
      }
    }

    const sliced = products

    if (!includeInboundMeta) {
      return NextResponse.json({ success: true, products: sliced })
    }

    // Attach latest Inbound Desk shipment reference and receiving shelf coordinates per product
    const productIds = sliced.map((p) => p.id)
    const inboundMap = new Map<
      string,
      {
        inboundNumber: string
        receivedAt: string
        supplierInvoiceNo: string | null
        shelfCoordinates: string[]
      }
    >()

    if (productIds.length > 0) {
      const { data: inboundItems } = await supabase
        .from('inbound_shipment_items')
        .select(
          'product_id, created_at, target_shelf:shelves(coordinate), shipment:inbound_shipments(inbound_number, received_at, supplier_invoice_no)'
        )
        .in('product_id', productIds)
        .order('created_at', { ascending: false })

      for (const row of (inboundItems || []) as Array<Record<string, any>>) {
        const pid = row.product_id as string
        const coord = row.target_shelf?.coordinate as string | undefined
        const existing = inboundMap.get(pid)
        if (!existing) {
          inboundMap.set(pid, {
            inboundNumber: row.shipment?.inbound_number || 'INB-BATCH',
            receivedAt: row.shipment?.received_at || row.created_at,
            supplierInvoiceNo: row.shipment?.supplier_invoice_no || null,
            shelfCoordinates: coord ? [coord] : [],
          })
        } else if (coord && !existing.shelfCoordinates.includes(coord)) {
          existing.shelfCoordinates.push(coord)
        }
      }
    }

    const enriched = sliced.map((p) => ({
      ...p,
      latest_inbound: inboundMap.get(p.id) || null,
    }))

    return NextResponse.json({ success: true, products: enriched })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to fetch storefront inventory' },
      { status: 500 }
    )
  }
}
