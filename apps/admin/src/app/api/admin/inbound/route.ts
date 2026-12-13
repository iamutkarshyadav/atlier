import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import {
  recordVendorInboundReceipt,
  type InboundLineItemPayload,
} from '@repo/supabase/utils'
import { resolveAdminStaffContext } from '@/lib/adminAuth'
import { triggerStorefrontRevalidation } from '@/lib/revalidate'

export const dynamic = 'force-dynamic'

const NON_PUTAWAY_ZONES = new Set([
  'quarantine',
  'damaged_quarantine',
  'courier_transit',
  'fitting_room_quarantine',
])

export async function GET(req: NextRequest) {
  try {
    const auth = await resolveAdminStaffContext()
    if (!auth.authorized && process.env.NODE_ENV === 'production') {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
    }

    const { searchParams } = new URL(req.url)
    const supplierId = searchParams.get('supplierId')?.trim() || ''
    const locationId = searchParams.get('locationId')?.trim() || ''

    const supabase = createServiceRoleClient()

    let shipmentsQuery = supabase
      .from('inbound_shipments')
      .select(`
        *,
        supplier:suppliers(id, name, vendor_code, gstin),
        location:locations(id, code, name),
        items:inbound_shipment_items(
          *,
          product:products(id, title, price, compare_at_price, is_published, is_archived, image_url, category),
          variant:product_variants(id, sku, vendor_sku, size, cost_price, barcode, stock),
          target_shelf:shelves(id, coordinate, barcode)
        )
      `)
      .order('received_at', { ascending: false })
      .limit(100)

    if (supplierId) shipmentsQuery = shipmentsQuery.eq('supplier_id', supplierId)
    if (locationId) shipmentsQuery = shipmentsQuery.eq('location_id', locationId)

    const [shipmentsRes, suppliersRes, locsRes, shelvesRes, zonesRes, variantsRes] =
      await Promise.all([
        shipmentsQuery,
        supabase.from('suppliers').select('*').eq('is_active', true).order('name', { ascending: true }),
        supabase.from('locations').select('*').eq('is_active', true).order('online_fulfillment_priority', { ascending: true }),
        supabase
          .from('shelves')
          .select('id, location_id, zone_id, coordinate, barcode, max_unit_capacity, is_active')
          .eq('is_active', true)
          .order('coordinate', { ascending: true }),
        supabase.from('location_zones').select('*'),
        supabase
          .from('product_variants')
          .select('id, product_id, sku, vendor_sku, size, cost_price, hsn_code, stock, product:products(id, title, supplier_id, is_published, material)')
          .order('sku', { ascending: true })
          .limit(500),
      ])

    const zoneMetaById = new Map<string, { name: string; type: string }>()
    for (const z of (zonesRes.data || []) as Array<Record<string, any>>) {
      zoneMetaById.set(z.id, {
        name: String(z.name || 'Bulk Storage'),
        type: String(z.type || z.zone_type || 'bulk_storage'),
      })
    }

    const sellableShelves = (shelvesRes.data || [])
      .map((sh) => {
        const meta = zoneMetaById.get(sh.zone_id) || { name: 'Bulk Storage', type: 'bulk_storage' }
        return { ...sh, zone_name: meta.name, zone_type: meta.type }
      })
      .filter((sh) => !NON_PUTAWAY_ZONES.has(sh.zone_type))

    return NextResponse.json({
      success: true,
      shipments: shipmentsRes.error ? [] : shipmentsRes.data || [],
      suppliers: suppliersRes.data || [],
      locations: locsRes.data || [],
      shelves: sellableShelves,
      catalogVariants: variantsRes.data || [],
    })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to load inbound workspace data' },
      { status: 500 }
    )
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await resolveAdminStaffContext()
    if (!auth.authorized && process.env.NODE_ENV === 'production') {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
    }

    const body = await req.json()
    const {
      supplierId,
      locationId,
      defaultShelfId,
      supplierInvoiceNo,
      notes,
      items,
    } = body as {
      supplierId: string
      locationId: string
      defaultShelfId?: string | null
      supplierInvoiceNo?: string | null
      notes?: string | null
      items: InboundLineItemPayload[]
    }

    if (!supplierId || !locationId) {
      return NextResponse.json(
        { success: false, error: 'Supplier and receiving Hub/Location are required.' },
        { status: 400 }
      )
    }

    if (!Array.isArray(items) || items.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Add at least one garment line item to commit inbound receipt.' },
        { status: 400 }
      )
    }

    const cleanItems: InboundLineItemPayload[] = items.map((it) => ({
      sku: String(it.sku || '').trim().toUpperCase(),
      vendor_sku: it.vendor_sku ? String(it.vendor_sku).trim() : undefined,
      title: String(it.title || it.sku || '').trim(),
      size: String(it.size || 'OS').trim(),
      color: it.color ? String(it.color).trim() : undefined,
      quantity: Math.max(1, Math.floor(Number(it.quantity) || 0)),
      unit_cost: Math.max(0, Number(it.unit_cost) || 0),
      hsn_code: it.hsn_code ? String(it.hsn_code).trim() : '610910',
      tax_rate_percent: Number.isFinite(Number(it.tax_rate_percent))
        ? Number(it.tax_rate_percent)
        : 12,
      target_shelf_id: it.target_shelf_id || defaultShelfId || null,
      material: it.material ? String(it.material).trim() : undefined,
      category_id: it.category_id || null,
      barcode: it.barcode ? String(it.barcode).trim() : undefined,
    }))

    const supabase = createServiceRoleClient()
    const result = await recordVendorInboundReceipt(supabase, {
      supplierId,
      locationId,
      defaultShelfId: defaultShelfId || null,
      supplierInvoiceNo: supplierInvoiceNo || null,
      notes: notes || null,
      operatorId: auth.userId || null,
      items: cleanItems,
    })

    if (!result.success) {
      return NextResponse.json(
        { success: false, error: result.error || 'Failed to record inbound receipt' },
        { status: 400 }
      )
    }

    // Flush storefront stock caches if existing published garments were restocked
    await Promise.allSettled([
      triggerStorefrontRevalidation({ path: '/' }),
      triggerStorefrontRevalidation({ path: '/shop' }),
      triggerStorefrontRevalidation({ tag: 'products' }),
    ])

    return NextResponse.json(
      {
        success: true,
        shipmentId: result.shipmentId,
        inboundNumber: result.inboundNumber,
        totalUnits: result.totalUnits,
        totalCost: result.totalCost,
        newProductsCreated: result.newProductsCreated,
        createdProductIds: result.createdProductIds,
      },
      { status: 201 }
    )
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Inbound receipt processing error' },
      { status: 500 }
    )
  }
}
