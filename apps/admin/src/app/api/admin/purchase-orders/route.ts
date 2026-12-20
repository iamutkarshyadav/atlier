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
