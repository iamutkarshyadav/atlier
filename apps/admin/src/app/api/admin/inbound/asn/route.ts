import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { withIdempotency } from '@/lib/idempotency'
import { optionalUuidSchema, parseJsonBody, UUID_REGEX, uuidSchema } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const asnStatusEnum = z.enum([
  'expected',
  'dock_arrived',
  'inspecting',
  'putaway_complete',
  'cancelled',
])

const createAsnItemSchema = z.object({
  variantId: uuidSchema,
  poItemId: optionalUuidSchema,
  expectedQty: z.coerce.number().int().positive('expectedQty must be > 0'),
  unitCost: z.coerce.number().min(0).optional(),
})

const createAsnSchema = z
  .object({
    locationId: optionalUuidSchema,
    supplierId: optionalUuidSchema,
    purchaseOrderId: optionalUuidSchema,
    receivingMode: z.enum(['po_asn', 'blind']).default('po_asn'),
    carrierName: z.string().trim().max(120).optional().nullable(),
    trackingNumber: z.string().trim().max(120).optional().nullable(),
    supplierInvoiceNo: z.string().trim().max(100).optional().nullable(),
    expectedArrivalAt: z.string().trim().optional().nullable(),
    notes: z.string().trim().max(500).optional().nullable(),
    freightCost: z.coerce.number().min(0).optional().default(0),
    dutyCost: z.coerce.number().min(0).optional().default(0),
    otherLandedCost: z.coerce.number().min(0).optional().default(0),
    items: z.array(createAsnItemSchema).optional(),
  })
  .refine(
    (d) => Boolean(d.purchaseOrderId) || (Boolean(d.supplierId) && Array.isArray(d.items) && d.items.length > 0),
    {
      message: 'Provide a Purchase Order ID or a supplier with at least one ASN item',
      path: ['purchaseOrderId'],
    }
  )

const patchAsnSchema = z.object({
  id: uuidSchema,
  asnStatus: asnStatusEnum,
  carrierName: z.string().trim().max(120).optional().nullable(),
  trackingNumber: z.string().trim().max(120).optional().nullable(),
  notes: z.string().trim().max(500).optional().nullable(),
  freightCost: z.coerce.number().min(0).optional(),
  dutyCost: z.coerce.number().min(0).optional(),
  otherLandedCost: z.coerce.number().min(0).optional(),
})

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const { searchParams } = new URL(req.url)
    const locationId = searchParams.get('locationId')
    const asnStatus = searchParams.get('asnStatus')

    const supabase = createServiceRoleClient()
    let query = supabase
      .from('inbound_shipments')
      .select(`
        id,
        inbound_number,
        asn_number,
        purchase_order_id,
        supplier_id,
        location_id,
        supplier_invoice_no,
        notes,
        status,
        receiving_mode,
        asn_status,
        expected_arrival_at,
        dock_arrived_at,
        carrier_name,
        tracking_number,
        freight_cost,
        duty_cost,
        other_landed_cost,
        received_at,
        created_at,
        supplier:suppliers (id, name, vendor_code),
        location:locations (id, code, name),
        purchase_order:purchase_orders (id, po_number, status, total_amount),
        items:inbound_shipment_items (
          id,
          variant_id,
          po_item_id,
          sku,
          vendor_sku,
          size,
          expected_qty,
          quantity_received,
          rejected_qty,
          unit_cost
        )
      `)
      .in('receiving_mode', ['po_asn', 'blind'])
      .order('created_at', { ascending: false })
      .limit(100)

    if (locationId && UUID_REGEX.test(locationId)) {
      query = query.eq('location_id', locationId)
    }
    if (asnStatus && asnStatus !== 'all') {
      const statusCheck = asnStatusEnum.safeParse(asnStatus)
      if (!statusCheck.success) {
        return NextResponse.json({ success: false, error: 'Invalid asnStatus filter' }, { status: 400 })
      }
      query = query.eq('asn_status', statusCheck.data)
    }

    const { data, error } = await query
    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 400 })
    }

    return NextResponse.json({ success: true, asns: data ?? [] }, { status: 200 })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to fetch ASNs' },
      { status: 500 }
    )
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, createAsnSchema)
    if (!parsed.ok) return parsed.response

    const body = parsed.data
    const supabase = createServiceRoleClient()

    return withIdempotency(
      supabase,
      req,
      '/api/admin/inbound/asn',
      auth.staff.userId,
      async () => {
        let resolvedSupplierId = body.supplierId || null
        let resolvedLocationId = body.locationId || null
        let itemsToInsert: Array<{
          product_id: string
          variant_id: string
          po_item_id: string | null
          sku: string
          vendor_sku: string | null
          size: string
          expected_qty: number
          quantity_received: number
          rejected_qty: number
          unit_cost: number
          hsn_code: string | null
          tax_rate_percent: number | null
        }> = []

        if (body.purchaseOrderId) {
          const { data: po, error: poErr } = await supabase
            .from('purchase_orders')
            .select(`
              id,
              supplier_id,
              destination_location_id,
              items:purchase_order_items (
                id,
                variant_id,
                quantity_ordered,
                quantity_received,
                unit_cost,
                variant:product_variants (
                  id,
                  product_id,
                  sku,
                  vendor_sku,
                  size,
                  cost_price,
                  hsn_code,
                  tax_rate_percent
                )
              )
            `)
            .eq('id', body.purchaseOrderId)
            .maybeSingle()

          if (poErr || !po) {
            return NextResponse.json(
              { success: false, error: 'Linked Purchase Order not found' },
              { status: 404 }
            )
          }

          resolvedSupplierId = resolvedSupplierId || po.supplier_id
          resolvedLocationId = resolvedLocationId || po.destination_location_id

          if (!body.items || body.items.length === 0) {
            for (const poItem of (po.items || []) as Array<Record<string, any>>) {
              const remaining = Math.max(
                0,
                (poItem.quantity_ordered || 0) - (poItem.quantity_received || 0)
              )
              if (remaining <= 0 || !poItem.variant) continue
              itemsToInsert.push({
                product_id: poItem.variant.product_id,
                variant_id: poItem.variant_id,
                po_item_id: poItem.id,
                sku: poItem.variant.sku,
                vendor_sku: poItem.variant.vendor_sku || null,
                size: poItem.variant.size || 'OS',
                expected_qty: remaining,
                quantity_received: 0,
                rejected_qty: 0,
                unit_cost: Number(poItem.unit_cost ?? poItem.variant.cost_price ?? 0),
                hsn_code: poItem.variant.hsn_code || '610910',
                tax_rate_percent: poItem.variant.tax_rate_percent ?? 12,
              })
            }
          }
        }

        if (body.items && body.items.length > 0) {
          const variantIds = body.items.map((i) => i.variantId)
          const { data: variants, error: varErr } = await supabase
            .from('product_variants')
            .select('id, product_id, sku, vendor_sku, size, cost_price, hsn_code, tax_rate_percent')
            .in('id', variantIds)

          if (varErr) {
            return NextResponse.json({ success: false, error: varErr.message }, { status: 400 })
          }

          const varMap = new Map<string, any>((variants || []).map((v) => [v.id, v]))
          itemsToInsert = body.items
            .map((it) => {
              const v = varMap.get(it.variantId)
              if (!v) return null
              return {
                product_id: v.product_id,
                variant_id: v.id,
                po_item_id: it.poItemId || null,
                sku: v.sku,
                vendor_sku: v.vendor_sku || null,
                size: v.size || 'OS',
                expected_qty: it.expectedQty,
                quantity_received: 0,
                rejected_qty: 0,
                unit_cost: Number(it.unitCost ?? v.cost_price ?? 0),
                hsn_code: v.hsn_code || '610910',
                tax_rate_percent: v.tax_rate_percent ?? 12,
              }
            })
            .filter((x): x is NonNullable<typeof x> => Boolean(x))
        }

        if (!resolvedSupplierId || !resolvedLocationId) {
          return NextResponse.json(
            { success: false, error: 'supplierId and locationId are required to register an ASN' },
            { status: 400 }
          )
        }

        if (itemsToInsert.length === 0) {
          return NextResponse.json(
            { success: false, error: 'ASN requires at least one valid expected variant line' },
            { status: 400 }
          )
        }

        const dateTag = new Date().toISOString().slice(0, 10).replace(/-/g, '')
        const suffix = Math.random().toString(36).slice(2, 8).toUpperCase()
        const asnCode = `ASN-${dateTag}-${suffix}`

        const { data: asnHeader, error: insErr } = await supabase
          .from('inbound_shipments')
          .insert({
            inbound_number: asnCode,
            asn_number: asnCode,
            purchase_order_id: body.purchaseOrderId || null,
            supplier_id: resolvedSupplierId,
            location_id: resolvedLocationId,
            supplier_invoice_no: body.supplierInvoiceNo || null,
            notes: body.notes || null,
            status: 'draft',
            receiving_mode: body.receivingMode,
            asn_status: 'expected',
            expected_arrival_at: body.expectedArrivalAt || null,
            carrier_name: body.carrierName || null,
            tracking_number: body.trackingNumber || null,
            freight_cost: body.freightCost ?? 0,
            duty_cost: body.dutyCost ?? 0,
            other_landed_cost: body.otherLandedCost ?? 0,
          })
          .select()
          .single()

        if (insErr || !asnHeader) {
          return NextResponse.json(
            { success: false, error: insErr?.message || 'Failed to create ASN' },
            { status: 400 }
          )
        }

        const { error: lineErr } = await supabase.from('inbound_shipment_items').insert(
          itemsToInsert.map((item) => ({
            ...item,
            shipment_id: asnHeader.id,
          }))
        )

        if (lineErr) {
          await supabase.from('inbound_shipments').delete().eq('id', asnHeader.id)
          return NextResponse.json(
            { success: false, error: lineErr.message || 'Failed to create ASN lines' },
            { status: 400 }
          )
        }

        return NextResponse.json({ success: true, asn: asnHeader }, { status: 201 })
      }
    )
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to create ASN' },
      { status: 500 }
    )
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, patchAsnSchema)
    if (!parsed.ok) return parsed.response

    const { id, asnStatus, carrierName, trackingNumber, notes, freightCost, dutyCost, otherLandedCost } =
      parsed.data
    const supabase = createServiceRoleClient()

    const { data: existing, error: fetchErr } = await supabase
      .from('inbound_shipments')
      .select('id, dock_arrived_at, status, asn_status')
      .eq('id', id)
      .maybeSingle()

    if (fetchErr || !existing) {
      return NextResponse.json({ success: false, error: 'ASN record not found' }, { status: 404 })
    }

    if (
      (existing.asn_status === 'putaway_complete' || existing.asn_status === 'cancelled') &&
      asnStatus &&
      asnStatus !== existing.asn_status
    ) {
      return NextResponse.json(
        { success: false, error: `Cannot transition ASN out of terminal state "${existing.asn_status}"` },
        { status: 409 }
      )
    }

    const now = new Date().toISOString()
    const nextShipmentStatus =
      asnStatus === 'putaway_complete'
        ? 'received'
        : asnStatus === 'cancelled'
          ? 'cancelled'
          : 'draft'

    const { data, error } = await supabase
      .from('inbound_shipments')
      .update({
        asn_status: asnStatus,
        status: nextShipmentStatus,
        dock_arrived_at:
          asnStatus === 'dock_arrived' && !existing.dock_arrived_at
            ? now
            : existing.dock_arrived_at,
        ...(carrierName !== undefined ? { carrier_name: carrierName } : {}),
        ...(trackingNumber !== undefined ? { tracking_number: trackingNumber } : {}),
        ...(notes !== undefined ? { notes } : {}),
        ...(freightCost !== undefined ? { freight_cost: freightCost } : {}),
        ...(dutyCost !== undefined ? { duty_cost: dutyCost } : {}),
        ...(otherLandedCost !== undefined ? { other_landed_cost: otherLandedCost } : {}),
        updated_at: now,
      })
      .eq('id', id)
      .select()
      .single()

    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 400 })
    }

    return NextResponse.json({ success: true, asn: data }, { status: 200 })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to update ASN' },
      { status: 500 }
    )
  }
}
