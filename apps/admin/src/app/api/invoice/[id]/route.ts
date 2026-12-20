import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { getOrderById } from '@repo/supabase/utils'
import { z } from 'zod'
import { generateInvoicePdfBuffer } from '../../../../lib/invoicePdf'
import { requireAdminStaff } from '@/lib/adminAuth'
import { parseSearchParams } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const invoiceIdSchema = z.string().trim().min(1, 'Order ID is required').max(128)
const invoiceQuerySchema = z.object({
  download: z.enum(['true', 'false']).optional(),
})

export async function GET(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsedId = invoiceIdSchema.safeParse(params.id)
    if (!parsedId.success) {
      return NextResponse.json({ error: 'Invalid Order ID' }, { status: 400 })
    }

    const query = parseSearchParams(req.url, invoiceQuerySchema)
    if (!query.ok) return query.response

    const orderId = parsedId.data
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

    const pdfBuffer = await generateInvoicePdfBuffer(order, eInv || null)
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
    return NextResponse.json(
      { error: error.message || 'Error generating invoice PDF' },
      { status: 500 }
    )
  }
}
