import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { resolveAdminStaffContext } from '@/lib/adminAuth'

export const dynamic = 'force-dynamic'

/**
 * Update an inbound line item's vendor cost, SKU, or vendor SKU and keep variant + product cost synced,
 * or update shipment invoice reference & notes.
 */
export async function PATCH(
  req: NextRequest,
  context: { params: { id: string } }
) {
  try {
    const auth = await resolveAdminStaffContext()
    if (!auth.authorized && process.env.NODE_ENV === 'production') {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
    }

    const id = context.params?.id
    if (!id) {
      return NextResponse.json({ success: false, error: 'Missing target ID' }, { status: 400 })
    }

    const body = await req.json()
    const {
      targetType = 'item',
      unitCost,
      sku,
      vendorSku,
      supplierInvoiceNo,
      notes,
    } = body as {
      targetType?: 'item' | 'shipment'
      unitCost?: number
      sku?: string
      vendorSku?: string | null
      supplierInvoiceNo?: string | null
      notes?: string | null
    }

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

    // Update inbound_shipment_items row and propagate to variant + product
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

    const nextCost =
      unitCost !== undefined && Number.isFinite(Number(unitCost)) && Number(unitCost) >= 0
        ? Number(unitCost)
        : Number(itemRow.unit_cost)
    const nextSku = sku && sku.trim() ? sku.trim().toUpperCase() : itemRow.sku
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
