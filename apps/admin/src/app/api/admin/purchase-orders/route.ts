import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { getPurchaseOrders, getPurchaseOrderItems, createPurchaseOrderWithItems } from '@repo/supabase/utils'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { optionalUuidSchema, parseJsonBody, UUID_REGEX, uuidSchema } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const poItemSchema = z.object({
  variant_id: uuidSchema,
  hsn_code: z.string().trim().max(10).optional().default('610910'),
  quantity_ordered: z.coerce.number().int().positive('quantity_ordered must be > 0'),
  unit_cost: z.coerce.number().min(0, 'unit_cost cannot be negative'),
  tax_rate_percent: z.coerce.number().min(0).max(100).optional().default(12.0),
  tax_amount: z.coerce.number().min(0).optional().default(0),
  line_total: z.coerce.number().min(0).optional().default(0),
  destination_location_id: optionalUuidSchema,
})

const createPoSchema = z.object({
  poData: z.object({
    po_number: z.string().trim().min(1, 'po_number is required').max(50),
    supplier_id: uuidSchema,
    destination_location_id: uuidSchema,
    status: z.enum(['draft', 'issued', 'partially_received', 'received', 'cancelled']).default('issued'),
    expected_delivery_date: z.string().trim().min(1, 'expected_delivery_date is required'),
    subtotal: z.coerce.number().min(0).default(0),
    tax_amount: z.coerce.number().min(0).default(0),
    total_amount: z.coerce.number().min(0).default(0),
    created_by: optionalUuidSchema,
  }),
  items: z.array(poItemSchema).min(1, 'At least one purchase order line item is required'),
})

const patchPoSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('approve'),
    poId: uuidSchema,
  }),
  z.object({
    action: z.literal('cancel'),
    poId: uuidSchema,
    reason: z.string().trim().max(500).optional(),
  }),
  z.object({
    action: z.literal('edit'),
    poId: uuidSchema,
    expected_delivery_date: z.string().trim().min(1).optional(),
    destination_location_id: optionalUuidSchema,
    notes: z.string().trim().max(1000).optional().nullable(),
    items: z
      .array(
        z.object({
          variant_id: uuidSchema,
          hsn_code: z.string().trim().max(10).optional().default('610910'),
          quantity_ordered: z.coerce.number().int().positive(),
          unit_cost: z.coerce.number().min(0),
          tax_rate_percent: z.coerce.number().min(0).max(100).optional().default(12.0),
          tax_amount: z.coerce.number().min(0).optional().default(0),
          line_total: z.coerce.number().min(0).optional().default(0),
          destination_location_id: optionalUuidSchema,
        })
      )
      .optional(),
  }),
])

export async function PATCH(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, patchPoSchema)
    if (!parsed.ok) return parsed.response

    const body = parsed.data
    const supabase = createServiceRoleClient()

    const { data: existingPo, error: fetchErr } = await supabase
      .from('purchase_orders')
      .select('id, status, po_number, supplier_id')
      .eq('id', body.poId)
      .maybeSingle()

    if (fetchErr || !existingPo) {
      return NextResponse.json({ error: 'Purchase order not found' }, { status: 404 })
    }

    if (body.action === 'approve') {
      if (existingPo.status !== 'draft') {
        return NextResponse.json({ error: `Only draft POs can be approved (current: ${existingPo.status})` }, { status: 400 })
      }
      const { data: supplierRow } = await (supabase as any)
        .from('suppliers')
        .select('name, gstin, gst_status')
        .eq('id', existingPo.supplier_id)
        .maybeSingle()
      if (supplierRow && (supplierRow.gst_status === 'Cancelled' || supplierRow.gst_status === 'Suspended')) {
        return NextResponse.json(
          { error: `SUPPLIER_GST_BLOCKED: Cannot approve PO for ${supplierRow.name} (${supplierRow.gst_status}).` },
          { status: 422 }
        )
      }
      const { data, error } = await supabase
        .from('purchase_orders')
        .update({ status: 'issued', updated_at: new Date().toISOString() })
        .eq('id', body.poId)
        .select('*')
        .single()
      if (error) return NextResponse.json({ error: error.message }, { status: 400 })
      return NextResponse.json({ success: true, po: data })
    }

    if (body.action === 'cancel') {
      if (existingPo.status === 'received' || existingPo.status === 'cancelled') {
        return NextResponse.json(
          { error: `Cannot cancel PO in status "${existingPo.status}"` },
          { status: 400 }
        )
      }
      const { data, error } = await supabase
        .from('purchase_orders')
        .update({ status: 'cancelled', updated_at: new Date().toISOString() })
        .eq('id', body.poId)
        .select('*')
        .single()
      if (error) return NextResponse.json({ error: error.message }, { status: 400 })
      return NextResponse.json({ success: true, po: data })
    }

    // edit (draft only)
    if (existingPo.status !== 'draft') {
      return NextResponse.json(
        { error: `Only draft POs can be edited (current: ${existingPo.status})` },
        { status: 400 }
      )
    }

    const poPatch: Record<string, any> = { updated_at: new Date().toISOString() }
    if (body.expected_delivery_date) poPatch.expected_delivery_date = body.expected_delivery_date
    if (body.destination_location_id) poPatch.destination_location_id = body.destination_location_id

    if (Array.isArray(body.items) && body.items.length > 0) {
      const subtotal = body.items.reduce((s, it) => s + Number(it.unit_cost) * Number(it.quantity_ordered), 0)
      const taxAmount = body.items.reduce((s, it) => s + Number(it.tax_amount || 0), 0)
      const totalAmount = subtotal + taxAmount
      poPatch.subtotal = Math.round(subtotal * 100) / 100
      poPatch.tax_amount = Math.round(taxAmount * 100) / 100
      poPatch.total_amount = Math.round(totalAmount * 100) / 100

      await supabase.from('purchase_order_items').delete().eq('po_id', body.poId)
      const { error: itemsErr } = await supabase.from('purchase_order_items').insert(
        body.items.map((it) => ({
          po_id: body.poId,
          variant_id: it.variant_id,
          hsn_code: it.hsn_code || '610910',
          quantity_ordered: it.quantity_ordered,
          unit_cost: it.unit_cost,
          tax_rate_percent: it.tax_rate_percent ?? 12,
          tax_amount: it.tax_amount ?? 0,
          line_total: it.line_total || it.unit_cost * it.quantity_ordered + (it.tax_amount ?? 0),
        })) as any
      )
      if (itemsErr) return NextResponse.json({ error: itemsErr.message }, { status: 400 })
    }

    const { data, error } = await (supabase as any)
      .from('purchase_orders')
      .update(poPatch)
      .eq('id', body.poId)
      .select('*')
      .single()

    if (error) return NextResponse.json({ error: error.message }, { status: 400 })
    return NextResponse.json({ success: true, po: data })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to update purchase order' },
      { status: 500 }
    )
  }
}

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const { searchParams } = new URL(req.url)
    const locationId = searchParams.get('locationId') || undefined
    const poId = searchParams.get('poId')

    if (locationId && !UUID_REGEX.test(locationId)) {
      return NextResponse.json({ error: 'Invalid locationId UUID' }, { status: 400 })
    }
    if (poId && !UUID_REGEX.test(poId)) {
      return NextResponse.json({ error: 'Invalid poId UUID' }, { status: 400 })
    }

    const supabase = createServiceRoleClient()

    if (poId) {
      const items = await getPurchaseOrderItems(supabase, poId)
      return NextResponse.json({ items }, { status: 200 })
    }

    const orders = await getPurchaseOrders(supabase, locationId)
    return NextResponse.json({ purchaseOrders: orders }, { status: 200 })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to list purchase orders' },
      { status: 500 }
    )
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, createPoSchema)
    if (!parsed.ok) return parsed.response

    const { poData, items } = parsed.data
    const sanitizedPoData = {
      ...poData,
      created_by: poData.created_by || auth.staff.userId || undefined,
    }

    const supabase = createServiceRoleClient()

    // Phase 1 PO Block Gate: prevent issuing POs against Cancelled/Suspended suppliers
    const { data: supplierRow } = await (supabase as any)
      .from('suppliers')
      .select('id, name, gstin, gst_status')
      .eq('id', sanitizedPoData.supplier_id)
      .maybeSingle()

    if (
      supplierRow &&
      (supplierRow.gst_status === 'Cancelled' || supplierRow.gst_status === 'Suspended')
    ) {
      return NextResponse.json(
        {
          error: `SUPPLIER_GST_BLOCKED: Cannot issue PO to ${supplierRow.name} (${supplierRow.gstin}) because GSTIN status is ${supplierRow.gst_status}.`,
          code: 'SUPPLIER_GST_BLOCKED',
        },
        { status: 422 }
      )
    }

    const result = await createPurchaseOrderWithItems(
      supabase,
      sanitizedPoData,
      items.map((it) => ({
        ...it,
        destination_location_id: it.destination_location_id || undefined,
      }))
    )

    if (!result.success) {
      return NextResponse.json({ error: result.error }, { status: 400 })
    }

    return NextResponse.json({ success: true, po: result.po }, { status: 201 })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to create purchase order' },
      { status: 500 }
    )
  }
}
