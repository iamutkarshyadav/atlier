import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { getOrderById } from '@repo/supabase/utils'
import { z } from 'zod'
import { generateInvoicePdfBuffer } from '../../../../lib/invoicePdf'
import { requireAdminStaff } from '@/lib/adminAuth'
import { parseJsonBody, parseSearchParams } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const invoiceQuerySchema = z
  .object({
    orderId: z.string().trim().min(1).max(128).optional(),
    id: z.string().trim().min(1).max(128).optional(),
    download: z.enum(['true', 'false']).optional(),
  })
  .refine((d) => Boolean(d.orderId || d.id), {
    message: 'Missing required parameter: orderId or id',
  })

const invoicePostSchema = z
  .object({
    orderId: z.string().trim().min(1).max(128).optional(),
    id: z.string().trim().min(1).max(128).optional(),
  })
  .refine((d) => Boolean(d.orderId || d.id), {
    message: 'Missing required field: orderId in request body',
  })

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const query = parseSearchParams(req.url, invoiceQuerySchema)
    if (!query.ok) return query.response

    const orderId = (query.data.orderId || query.data.id)!
    const download = query.data.download === 'true'

    const supabase = createServiceRoleClient()
    const order = await getOrderById(supabase, orderId)

    if (!order) {
      return NextResponse.json(
        { error: `Order not found with identifier: ${orderId}` },
        { status: 404 }
      )
    }

    const { data: eInv } = await (supabase as any)
      .from('gst_einvoices')
      .select('irn, ack_no, ack_date, ewaybill_no, ewaybill_valid_upto, signed_qr_text')
      .eq('order_id', order.id)
      .eq('irn_status', 'active')
      .maybeSingle()

    // 1. Generate high-resolution PDF buffer
    const pdfBuffer = await generateInvoicePdfBuffer(order, eInv || null)

    // 2. Upload to Supabase Storage 'invoices' bucket asynchronously
    try {
      const fileName = `${order.invoice_number || `INV-2026-${order.id.slice(0, 6)}`}.pdf`
      const { data: uploadData, error: uploadErr } = await supabase.storage
        .from('invoices')
        .upload(fileName, pdfBuffer, {
          contentType: 'application/pdf',
          upsert: true,
        })

      if (!uploadErr && uploadData) {
        const { data: publicUrlData } = supabase.storage
          .from('invoices')
          .getPublicUrl(fileName)

        if (publicUrlData?.publicUrl && (!order.invoice_url || order.invoice_url !== publicUrlData.publicUrl)) {
          await supabase
            .from('orders')
            .update({ invoice_url: publicUrlData.publicUrl })
            .eq('id', order.id)
        }
      }
    } catch (storageErr) {
      console.warn('Supabase storage upload note (bucket may be in mock/unprovisioned mode):', storageErr)
    }

    // 3. Return the binary PDF stream
    const invoiceNum = order.invoice_number || `INV-2026-${order.id.slice(0, 6)}`
    const disposition = download ? 'attachment' : 'inline'

    return new Response(pdfBuffer as unknown as BodyInit, {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `${disposition}; filename="Atelier-Gustavo-Invoice-${invoiceNum}.pdf"`,
        'Cache-Control': 'private, no-store',
      },
    })
  } catch (error: any) {
    console.error('Invoice generation error:', error)
    return NextResponse.json(
      { error: error.message || 'Internal error generating invoice PDF' },
      { status: 500 }
    )
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, invoicePostSchema)
    if (!parsed.ok) return parsed.response

    const orderId = (parsed.data.orderId || parsed.data.id)!

    const supabase = createServiceRoleClient()
    const order = await getOrderById(supabase, orderId)

    if (!order) {
      return NextResponse.json(
        { error: `Order not found with identifier: ${orderId}` },
        { status: 404 }
      )
    }

    const { data: eInv } = await (supabase as any)
      .from('gst_einvoices')
      .select('irn, ack_no, ack_date, ewaybill_no, ewaybill_valid_upto, signed_qr_text')
      .eq('order_id', order.id)
      .eq('irn_status', 'active')
      .maybeSingle()

    const pdfBuffer = await generateInvoicePdfBuffer(order, eInv || null)
    const fileName = `${order.invoice_number || `INV-2026-${order.id.slice(0, 6)}`}.pdf`

    let publicUrl: string | null = null

    try {
      const { data: uploadData, error: uploadErr } = await supabase.storage
        .from('invoices')
        .upload(fileName, pdfBuffer, {
          contentType: 'application/pdf',
          upsert: true,
        })

      if (!uploadErr && uploadData) {
        const { data: publicUrlData } = supabase.storage
          .from('invoices')
          .getPublicUrl(fileName)
        publicUrl = publicUrlData?.publicUrl || null

        if (publicUrl) {
          await supabase
            .from('orders')
            .update({ invoice_url: publicUrl })
            .eq('id', order.id)
        }
      }
    } catch (storageErr) {
      console.warn('Storage upload catch:', storageErr)
    }

    return NextResponse.json({
      success: true,
      invoiceNumber: order.invoice_number,
      trackingBarcode: order.tracking_barcode,
      invoiceUrl: publicUrl || `/api/invoice/generate?orderId=${order.id}`,
      total: order.total,
    })
  } catch (error: any) {
    return NextResponse.json(
      { error: error.message || 'Error processing invoice generation' },
      { status: 500 }
    )
  }
}
