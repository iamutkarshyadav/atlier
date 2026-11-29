import { NextRequest, NextResponse } from 'next/server'
import { createServerSupabaseClient, createServiceRoleClient } from '@repo/supabase/server'
import {
  executeStockTransferLifecycle,
  getStockTransfers,
  type TransferDispatchLineInput,
} from '@repo/supabase/utils'

export const dynamic = 'force-dynamic'

const AUTHORIZED_ROLES = ['admin', 'warehouse_manager', 'store_manager', 'pos_cashier']

async function resolveStaffContext() {
  const supabase = await createServerSupabaseClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { authorized: false as const, userId: null }
  }

  const { data: profile } = await supabase
    .from('users')
    .select('role')
    .eq('id', user.id)
    .maybeSingle()

  const role = profile?.role || (user.app_metadata?.role as string | undefined)
  if (!role || !AUTHORIZED_ROLES.includes(role)) {
    return { authorized: false as const, userId: null }
  }

  return { authorized: true as const, userId: user.id }
}

export async function GET() {
  try {
    const auth = await resolveStaffContext()
    if (!auth.authorized && process.env.NODE_ENV === 'production') {
      return NextResponse.json({ error: 'Unauthorized: Staff session required' }, { status: 401 })
    }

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
        if (
          !quarantineShelfByLoc[sh.location_id] ||
          zType === 'quarantine'
        ) {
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
    const auth = await resolveStaffContext()
    if (!auth.authorized && process.env.NODE_ENV === 'production') {
      return NextResponse.json({ error: 'Unauthorized: Staff session required' }, { status: 401 })
    }

    const body = await req.json()
    const adminClient = createServiceRoleClient()

    const {
      items,
      dispatchImmediately = false,
      notes,
      ...transferHeader
    } = body

    if (!transferHeader.source_location_id || !transferHeader.destination_location_id) {
      return NextResponse.json(
        { error: 'Both source_location_id and destination_location_id are required' },
        { status: 400 }
      )
    }

    if (transferHeader.source_location_id === transferHeader.destination_location_id) {
      return NextResponse.json(
        { error: 'Source and destination locations cannot be identical' },
        { status: 400 }
      )
    }

    if (!Array.isArray(items) || items.length === 0) {
      return NextResponse.json(
        { error: 'Transfer must include at least one variant item' },
        { status: 400 }
      )
    }

    const { data, error } = await adminClient
      .from('stock_transfers')
      .insert({
        transfer_number: transferHeader.transfer_number,
        source_location_id: transferHeader.source_location_id,
        destination_location_id: transferHeader.destination_location_id,
        status: 'draft',
        eway_bill_number: transferHeader.eway_bill_number || null,
        created_by: auth.userId || null,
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

    const itemsPayload = items.map((it: any) => ({
      transfer_id: data.id,
      variant_id: it.variant_id,
      source_shelf_id: it.source_shelf_id || null,
      quantity_requested: Math.max(1, Number(it.quantity_requested || it.quantity || 1)),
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
      const dispatchLines: TransferDispatchLineInput[] = insertedItems.map((row: any, idx: number) => ({
        transfer_item_id: row.id,
        source_shelf_id: items[idx]?.source_shelf_id || row.source_shelf_id || null,
        quantity_shipped: row.quantity_requested,
      }))

      const dispatchRes = await executeStockTransferLifecycle(adminClient, {
        transferId: data.id,
        action: 'dispatch',
        operatorId: auth.userId || null,
        notes: notes || 'Dispatched on creation',
        itemsPayload: dispatchLines,
      })

      if (!dispatchRes.success) {
        return NextResponse.json(
          {
            success: false,
            transfer: data,
            draftSaved: true,
            error: dispatchRes.error || 'Transfer created as draft, but immediate dispatch failed.',
          },
          { status: 422 }
        )
      }

      return NextResponse.json(
        { success: true, transfer: { ...data, status: 'in_transit' }, dispatched: true },
        { status: 201 }
      )
    }

    return NextResponse.json({ success: true, transfer: data, items: insertedItems }, { status: 201 })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to create stock transfer' },
      { status: 500 }
    )
  }
}
