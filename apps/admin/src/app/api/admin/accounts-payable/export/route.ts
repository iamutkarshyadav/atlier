import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { requireAdminStaff } from '@/lib/adminAuth'
import { uuidSchema } from '@/lib/validation'
import { computeInvoicePayable, formatApPayoutCsv, type ApCsvRow } from '@/lib/accountsPayable'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const auth = await requireAdminStaff()
  if (!auth.ok) return auth.response

  try {
    const { searchParams } = new URL(req.url)
    const batchId = (searchParams.get('batchId') || '').trim()
    const mode = (searchParams.get('mode') || 'open_payables').trim().toLowerCase()

    const supabase = createServiceRoleClient() as any

    if (batchId) {
      const parsedId = uuidSchema.safeParse(batchId)
      if (!parsedId.success) {
        return NextResponse.json({ success: false, error: 'Invalid batchId' }, { status: 400 })
      }

      const [{ data: batch }, { data: items }] = await Promise.all([
        supabase
          .from('vendor_payout_batches')
          .select('*')
          .eq('id', parsedId.data)
          .maybeSingle(),
        supabase
          .from('vendor_payout_items')
          .select(
            '*, invoice:purchase_tax_invoices(supplier_inv_no, supplier_inv_date, supplier_gstin, msme_due_date, gst_payment_hold, payment_reference), supplier:suppliers(vendor_code, name, gstin, msme_category)'
          )
          .eq('batch_id', parsedId.data),
      ])

      if (!batch) {
        return NextResponse.json({ success: false, error: 'Payout batch not found' }, { status: 404 })
      }

      const rows: ApCsvRow[] = (items || []).map((it: any) => ({
        vendorCode: it.supplier?.vendor_code || '',
        supplierName: it.supplier?.name || '',
        gstin: it.invoice?.supplier_gstin || it.supplier?.gstin || '',
        msmeCategory: it.supplier?.msme_category || '',
        invoiceNo: it.invoice?.supplier_inv_no || '',
        invoiceDate: String(it.invoice?.supplier_inv_date || '').slice(0, 10),
        msmeDueDate: String(it.invoice?.msme_due_date || '').slice(0, 10),
        taxableBase: Number(it.base_amount || 0),
        debitNoteDeduction: Number(it.debit_note_deduction || 0),
        gstAmount: Number(it.gst_amount || 0),
        gstHoldStatus: it.invoice?.gst_payment_hold ? 'HELD' : 'CLEARED',
        netPayableNow: Number(it.net_amount || 0),
        utr: batch.utr_reference || it.invoice?.payment_reference || '',
      }))

      return new NextResponse(formatApPayoutCsv(rows), {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="neft-batch-${batch.batch_code}.csv"`,
        },
      })
    }

    // Default: open_payables (or all)
    const [{ data: invoices }, { data: dbns }] = await Promise.all([
      supabase
        .from('purchase_tax_invoices')
        .select(
          '*, supplier:suppliers(vendor_code, name, gstin, msme_category)'
        )
        .order('msme_due_date', { ascending: true, nullsFirst: false })
        .limit(1000),
      supabase
        .from('gst_credit_debit_notes')
        .select('reference_purchase_invoice_id, taxable_value, status')
        .eq('direction', 'inward_dbn')
        .neq('status', 'cancelled'),
    ])

    const dbnMap = new Map<string, number>()
    for (const d of dbns || []) {
      if (!d.reference_purchase_invoice_id) continue
      dbnMap.set(
        d.reference_purchase_invoice_id,
        (dbnMap.get(d.reference_purchase_invoice_id) || 0) + Number(d.taxable_value || 0)
      )
    }

    const rows: ApCsvRow[] = (invoices || [])
      .map((inv: any) => ({ inv, computed: computeInvoicePayable(inv, dbnMap.get(inv.id) || 0) }))
      .filter(({ computed }: any) => mode !== 'open_payables' || computed.paymentStatus !== 'paid')
      .map(({ inv, computed }: any) => ({
        vendorCode: inv.supplier?.vendor_code || '',
        supplierName: inv.supplier?.name || '',
        gstin: inv.supplier_gstin || inv.supplier?.gstin || '',
        msmeCategory: inv.supplier?.msme_category || '',
        invoiceNo: inv.supplier_inv_no || '',
        invoiceDate: String(inv.supplier_inv_date || '').slice(0, 10),
        msmeDueDate: String(inv.msme_due_date || '').slice(0, 10),
        taxableBase: computed.basePayable,
        debitNoteDeduction: computed.debitNoteDeduction,
        gstAmount: computed.gstPayable,
        gstHoldStatus: inv.gst_payment_hold ? 'HELD' : 'CLEARED',
        netPayableNow: computed.eligibleNow,
        utr: inv.payment_reference || '',
      }))

    return new NextResponse(formatApPayoutCsv(rows), {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="accounts-payable-${mode}.csv"`,
      },
    })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to export payables CSV' },
      { status: 500 }
    )
  }
}
