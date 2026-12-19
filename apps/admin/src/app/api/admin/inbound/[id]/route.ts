import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { parseJsonBody, UUID_REGEX } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const patchInboundSchema = z.object({
  targetType: z.enum(['item', 'shipment']).default('item'),
  unitCost: z.coerce.number().min(0).optional(),
  sku: z.string().trim().min(1).max(100).optional(),
  vendorSku: z.string().trim().max(100).optional().nullable(),
  supplierInvoiceNo: z.string().trim().max(100).optional().nullable(),
  notes: z.string().trim().max(1000).optional().nullable(),
})

export async function PATCH(
  req: NextRequest,
  context: { params: { id: string } }
) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const id = context.params?.id
    if (!id || !UUID_REGEX.test(id)) {
      return NextResponse.json({ success: false, error: 'Valid target ID required' }, { status: 400 })
    }

    const parsed = await parseJsonBody(req, patchInboundSchema)
    if (!parsed.ok) return parsed.response

    const { targetType, unitCost, sku, vendorSku, supplierInvoiceNo, notes } = parsed.data
    const supabase = createServiceRoleClient()

    if (targetType === 'shipment') {
      const { error } = await supabase
        .from('inbound_shipments')
        .update({
          supplier_invoice_no: supplierInvoiceNo ?? null,
          notes: notes ?? null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', id)

      if (error) {
        return NextResponse.json({ success: false, error: error.message }, { status: 400 })
      }
      return NextResponse.json({ success: true })
    }

    const { data: itemRow, error: fetchErr } = await supabase
      .from('inbound_shipment_items')
      .select('id, variant_id, product_id, sku, vendor_sku, unit_cost')
      .eq('id', id)
      .maybeSingle()

    if (fetchErr || !itemRow) {
      return NextResponse.json(
        { success: false, error: 'Inbound line item not found' },
        { status: 404 }
      )
    }

    const nextCost = unitCost !== undefined ? unitCost : Number(itemRow.unit_cost)
    const nextSku = sku ? sku.trim().toUpperCase() : itemRow.sku
    const nextVendorSku =
      vendorSku !== undefined ? (vendorSku ? vendorSku.trim() : null) : itemRow.vendor_sku

    const { error: itemUpdateErr } = await supabase
      .from('inbound_shipment_items')
      .update({
        unit_cost: nextCost,
        sku: nextSku,
        vendor_sku: nextVendorSku,
      })
      .eq('id', id)

    if (itemUpdateErr) {
      return NextResponse.json({ success: false, error: itemUpdateErr.message }, { status: 400 })
    }

    const { error: variantUpdateErr } = await supabase
      .from('product_variants')
      .update({
        sku: nextSku,
        vendor_sku: nextVendorSku,
        cost_price: nextCost,
        updated_at: new Date().toISOString(),
      })
      .eq('id', itemRow.variant_id)

    if (variantUpdateErr) {
      return NextResponse.json({ success: false, error: variantUpdateErr.message }, { status: 400 })
    }

    await supabase
      .from('products')
      .update({
        cost_price: nextCost,
        updated_at: new Date().toISOString(),
      })
      .eq('id', itemRow.product_id)

    return NextResponse.json({
      success: true,
      updated: { id, sku: nextSku, vendorSku: nextVendorSku, unitCost: nextCost },
    })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to update inbound record' },
      { status: 500 }
    )
  }
}
