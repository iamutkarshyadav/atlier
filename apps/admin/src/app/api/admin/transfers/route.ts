import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import {
  executeStockTransferLifecycle,
  getStockTransfers,
  type TransferDispatchLineInput,
} from '@repo/supabase/utils'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { withIdempotency } from '@/lib/idempotency'
import { optionalUuidSchema, parseJsonBody, uuidSchema } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const createTransferItemSchema = z.object({
  variant_id: uuidSchema,
  source_shelf_id: optionalUuidSchema,
  quantity_requested: z.coerce.number().int().positive().optional(),
  quantity: z.coerce.number().int().positive().optional(),
})

const createTransferSchema = z
  .object({
    transfer_number: z.string().trim().min(1).max(50).optional(),
    source_location_id: uuidSchema,
    destination_location_id: uuidSchema,
    eway_bill_number: z.string().trim().max(50).optional().nullable(),
    dispatchImmediately: z.boolean().optional().default(false),
    notes: z.string().trim().max(500).optional().nullable(),
    items: z
      .array(createTransferItemSchema)
      .min(1, 'Transfer must include at least one variant item'),
  })
  .refine((data) => data.source_location_id !== data.destination_location_id, {
    message: 'Source and destination locations cannot be identical',
    path: ['destination_location_id'],
  })

export async function GET() {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const adminClient = createServiceRoleClient()

    const [transfersRes, shelfInvRes, shelvesRes, zonesRes] = await Promise.all([
      adminClient
        .from('stock_transfers')
        .select(
          '*, stock_transfer_items(*, variant:product_variants(id, sku, size, barcode, product:products(id, title)))'
        )
        .order('created_at', { ascending: false }),
      adminClient.from('shelf_inventory').select('shelf_id, variant_id, quantity'),
      adminClient
        .from('shelves')
        .select('id, location_id, zone_id, coordinate, barcode, max_unit_capacity, is_active')
        .eq('is_active', true)
        .order('coordinate', { ascending: true }),
      adminClient.from('location_zones').select('*'),
    ])

    let transfers = transfersRes.data || []
    if (transfersRes.error) {
      transfers = (await getStockTransfers(adminClient)) as any[]
    }

    const zoneTypeById: Record<string, string> = {}
    for (const z of (zonesRes.data || []) as Array<Record<string, any>>) {
      zoneTypeById[z.id] = String(z.type || z.zone_type || 'bulk_storage')
    }

    const shelfStockMap: Record<string, Record<string, number>> = {}
    const shelfOccupiedMap: Record<string, number> = {}
    for (const row of shelfInvRes.data || []) {
      if (!shelfStockMap[row.shelf_id]) shelfStockMap[row.shelf_id] = {}
      shelfStockMap[row.shelf_id][row.variant_id] = row.quantity
      shelfOccupiedMap[row.shelf_id] = (shelfOccupiedMap[row.shelf_id] || 0) + (row.quantity || 0)
    }

    const sellableShelvesByLoc: Record<string, any[]> = {}
    const quarantineShelfByLoc: Record<string, any | null> = {}

    for (const sh of shelvesRes.data || []) {
      const zType = zoneTypeById[sh.zone_id] || 'bulk_storage'
      const enrichedShelf = {
        ...sh,
        zone_type: zType,
        occupied_units: shelfOccupiedMap[sh.id] || 0,
      }

      if (zType === 'quarantine' || zType === 'damaged_quarantine') {
        if (!quarantineShelfByLoc[sh.location_id] || zType === 'quarantine') {
          quarantineShelfByLoc[sh.location_id] = enrichedShelf
        }
      } else if (zType !== 'courier_transit' && zType !== 'fitting_room_quarantine') {
        if (!sellableShelvesByLoc[sh.location_id]) sellableShelvesByLoc[sh.location_id] = []
        sellableShelvesByLoc[sh.location_id].push(enrichedShelf)
      }
    }

    return NextResponse.json(
      {
        transfers,
        shelfStockMap,
        sellableShelvesByLoc,
        quarantineShelfByLoc,
      },
      { status: 200 }
    )
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to list stock transfers' },
      { status: 500 }
    )
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, createTransferSchema)
    if (!parsed.ok) return parsed.response

    const {
      transfer_number,
      source_location_id,
      destination_location_id,
      eway_bill_number,
      dispatchImmediately,
      notes,
      items,
    } = parsed.data

    const adminClient = createServiceRoleClient()

    return withIdempotency(
      adminClient,
      req,
      '/api/admin/transfers',
      auth.staff.userId,
      async () => {
        const generatedTransferNumber =
          transfer_number || `TRF-${Date.now().toString().slice(-8)}`

        const { data, error } = await adminClient
          .from('stock_transfers')
          .insert({
            transfer_number: generatedTransferNumber,
            source_location_id,
            destination_location_id,
            status: 'draft',
            eway_bill_number: eway_bill_number || null,
            created_by: auth.staff.userId || null,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .select()
          .maybeSingle()

        if (error || !data) {
          return NextResponse.json(
            { error: error?.message || 'Failed to create stock transfer header' },
            { status: 400 }
          )
        }

        const itemsPayload = items.map((it) => ({
          transfer_id: data.id,
          variant_id: it.variant_id,
          source_shelf_id: it.source_shelf_id || null,
          quantity_requested: Math.max(1, it.quantity_requested ?? it.quantity ?? 1),
          quantity_shipped: 0,
          quantity_received: 0,
          quantity_damaged: 0,
        }))

        const { data: insertedItems, error: itemsErr } = await adminClient
          .from('stock_transfer_items')
          .insert(itemsPayload)
          .select()

        if (itemsErr || !insertedItems) {
          await adminClient.from('stock_transfers').delete().eq('id', data.id)
          return NextResponse.json(
            { error: itemsErr?.message || 'Failed to create stock transfer items' },
            { status: 400 }
          )
        }

        if (dispatchImmediately) {
          const dispatchLines: TransferDispatchLineInput[] = insertedItems.map(
            (row: any, idx: number) => ({
              transfer_item_id: row.id,
              source_shelf_id: items[idx]?.source_shelf_id || row.source_shelf_id || null,
              quantity_shipped: row.quantity_requested,
            })
          )

          const dispatchRes = await executeStockTransferLifecycle(adminClient, {
            transferId: data.id,
            action: 'dispatch',
            operatorId: auth.staff.userId || null,
            notes: notes || 'Dispatched on creation',
            itemsPayload: dispatchLines,
          })

          if (!dispatchRes.success) {
            return NextResponse.json(
              {
                success: false,
                transfer: data,
                draftSaved: true,
                error:
                  dispatchRes.error || 'Transfer created as draft, but immediate dispatch failed.',
              },
              { status: 422 }
            )
          }

          return NextResponse.json(
            { success: true, transfer: { ...data, status: 'in_transit' }, dispatched: true },
            { status: 201 }
          )
        }

        return NextResponse.json(
          { success: true, transfer: data, items: insertedItems },
          { status: 201 }
        )
      }
    )
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to create stock transfer' },
      { status: 500 }
    )
  }
}
