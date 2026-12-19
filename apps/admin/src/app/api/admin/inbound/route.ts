import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import {
  recordVendorInboundReceipt,
  type InboundLineItemPayload,
} from '@repo/supabase/utils'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { withIdempotency } from '@/lib/idempotency'
import { triggerStorefrontRevalidation } from '@/lib/revalidate'
import { optionalUuidSchema, parseJsonBody, uuidSchema } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const NON_PUTAWAY_ZONES = new Set([
  'quarantine',
  'damaged_quarantine',
  'courier_transit',
  'fitting_room_quarantine',
])

const inboundItemSchema = z.object({
  sku: z.string().trim().min(1, 'SKU is required').max(100),
  vendor_sku: z.string().trim().max(100).optional().nullable(),
  title: z.string().trim().max(255).optional().nullable(),
  size: z.string().trim().max(50).optional().nullable(),
  color: z.string().trim().max(100).optional().nullable(),
  quantity: z.coerce.number().int().positive('Quantity must be > 0'),
  unit_cost: z.coerce.number().min(0, 'Unit cost cannot be negative'),
  hsn_code: z.string().trim().max(10).optional().nullable(),
  tax_rate_percent: z.coerce.number().min(0).max(100).optional().nullable(),
  target_shelf_id: optionalUuidSchema,
  material: z.string().trim().max(255).optional().nullable(),
  category_id: optionalUuidSchema,
  barcode: z.string().trim().max(100).optional().nullable(),
})

const createInboundSchema = z.object({
  supplierId: uuidSchema,
  locationId: uuidSchema,
  defaultShelfId: optionalUuidSchema,
  supplierInvoiceNo: z.string().trim().max(100).optional().nullable(),
  notes: z.string().trim().max(1000).optional().nullable(),
  items: z.array(inboundItemSchema).min(1, 'Add at least one garment line item to commit inbound receipt.'),
})

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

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
      .neq('status', 'draft')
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

    if (shipmentsRes.error) {
      return NextResponse.json(
        { success: false, error: shipmentsRes.error.message },
        { status: 400 }
      )
    }

    return NextResponse.json({
      success: true,
      shipments: shipmentsRes.data || [],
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
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, createInboundSchema)
    if (!parsed.ok) return parsed.response

    const {
      supplierId,
      locationId,
      defaultShelfId,
      supplierInvoiceNo,
      notes,
      items,
    } = parsed.data

    const supabase = createServiceRoleClient()

    return withIdempotency(
      supabase,
      req,
      '/api/admin/inbound',
      auth.staff.userId,
      async () => {
        const cleanItems: InboundLineItemPayload[] = items.map((it) => ({
          sku: it.sku.trim().toUpperCase(),
          vendor_sku: it.vendor_sku ? it.vendor_sku.trim() : undefined,
          title: (it.title || it.sku).trim(),
          size: (it.size || 'OS').trim(),
          color: it.color ? it.color.trim() : undefined,
          quantity: it.quantity,
          unit_cost: it.unit_cost,
          hsn_code: it.hsn_code ? it.hsn_code.trim() : '610910',
          tax_rate_percent:
            it.tax_rate_percent !== null && it.tax_rate_percent !== undefined
              ? it.tax_rate_percent
              : 12,
          target_shelf_id: it.target_shelf_id || defaultShelfId || null,
          material: it.material ? it.material.trim() : undefined,
          category_id: it.category_id || null,
          barcode: it.barcode ? it.barcode.trim() : undefined,
        }))

        const result = await recordVendorInboundReceipt(supabase, {
          supplierId,
          locationId,
          defaultShelfId: defaultShelfId || null,
          supplierInvoiceNo: supplierInvoiceNo || null,
          notes: notes || null,
          operatorId: auth.staff.userId || null,
          items: cleanItems,
        })

        if (!result.success) {
          return NextResponse.json(
            { success: false, error: result.error || 'Failed to record inbound receipt' },
            { status: 400 }
          )
        }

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
      }
    )
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Inbound receipt processing error' },
      { status: 500 }
    )
  }
}
