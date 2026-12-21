export type ApPaymentStatus = 'unpaid' | 'base_paid_gst_held' | 'partial' | 'paid'

export interface ApInvoiceInput {
  id: string
  taxable_value: number
  igst: number
  cgst: number
  sgst: number
  cess?: number | null
  base_paid_amount?: number | null
  gst_paid_amount?: number | null
  gst_payment_hold: boolean
  msme_due_date?: string | null
  payment_status?: ApPaymentStatus | string | null
}

export interface ComputedInvoicePayable {
  taxableValue: number
  gstTotal: number
  debitNoteDeduction: number
  netBaseAfterDbn: number
  basePaidAmount: number
  gstPaidAmount: number
  basePayable: number
  gstPayable: number
  eligibleNow: number
  msmeDaysRemaining: number | null
  msmeUrgent: boolean
  msmeOverdue: boolean
  paymentStatus: ApPaymentStatus
}

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100
}

/**
 * Computes integer days remaining until MSME Sec 43B(h) 45-day due date.
 * Negative values indicate overdue invoices.
 */
export function computeMsmeDaysRemaining(
  msmeDueDate?: string | null,
  referenceDate: Date = new Date()
): number | null {
  if (!msmeDueDate) return null
  const iso = String(msmeDueDate).slice(0, 10)
  const due = new Date(`${iso}T00:00:00Z`)
  if (Number.isNaN(due.getTime())) return null
  const refUtc = Date.UTC(
    referenceDate.getUTCFullYear(),
    referenceDate.getUTCMonth(),
    referenceDate.getUTCDate()
  )
  return Math.round((due.getTime() - refUtc) / 86400000)
}

/**
 * Derives canonical payment_status from base/GST balances and hold state.
 */
export function derivePaymentStatus(params: {
  netBaseAfterDbn: number
  gstTotal: number
  basePaidAmount: number
  gstPaidAmount: number
  gstPaymentHold: boolean
}): ApPaymentStatus {
  const baseRem = Math.max(0, round2(params.netBaseAfterDbn - params.basePaidAmount))
  const gstRem = Math.max(0, round2(params.gstTotal - params.gstPaidAmount))

  if (baseRem <= 0.01 && gstRem <= 0.01) return 'paid'
  if (baseRem <= 0.01 && gstRem > 0.01) {
    return params.gstPaymentHold ? 'base_paid_gst_held' : 'partial'
  }
  if (params.basePaidAmount > 0.01 || params.gstPaidAmount > 0.01) return 'partial'
  return 'unpaid'
}

/**
 * Computes exact AP payable amounts, debit-note deductions, and MSME urgency for one invoice.
 */
export function computeInvoicePayable(
  inv: ApInvoiceInput,
  debitNoteDeduction = 0,
  referenceDate: Date = new Date()
): ComputedInvoicePayable {
  const taxableValue = round2(Math.max(0, Number(inv.taxable_value) || 0))
  const gstTotal = round2(
    Math.max(0, Number(inv.igst) || 0) +
      Math.max(0, Number(inv.cgst) || 0) +
      Math.max(0, Number(inv.sgst) || 0) +
      Math.max(0, Number(inv.cess) || 0)
  )
  const dbn = round2(Math.max(0, Number(debitNoteDeduction) || 0))
  const netBaseAfterDbn = round2(Math.max(0, taxableValue - dbn))
  const basePaidAmount = round2(Math.max(0, Number(inv.base_paid_amount) || 0))
  const gstPaidAmount = round2(Math.max(0, Number(inv.gst_paid_amount) || 0))

  const basePayable = round2(Math.max(0, netBaseAfterDbn - basePaidAmount))
  const gstPayable = round2(Math.max(0, gstTotal - gstPaidAmount))
  const eligibleNow = round2(basePayable + (inv.gst_payment_hold ? 0 : gstPayable))

  const paymentStatus = derivePaymentStatus({
    netBaseAfterDbn,
    gstTotal,
    basePaidAmount,
    gstPaidAmount,
    gstPaymentHold: Boolean(inv.gst_payment_hold),
  })

  const msmeDaysRemaining = computeMsmeDaysRemaining(inv.msme_due_date, referenceDate)
  const isSettled = paymentStatus === 'paid'
  const msmeOverdue = !isSettled && msmeDaysRemaining !== null && msmeDaysRemaining < 0
  const msmeUrgent = !isSettled && msmeDaysRemaining !== null && msmeDaysRemaining <= 7

  return {
    taxableValue,
    gstTotal,
    debitNoteDeduction: dbn,
    netBaseAfterDbn,
    basePaidAmount,
    gstPaidAmount,
    basePayable,
    gstPayable,
    eligibleNow,
    msmeDaysRemaining,
    msmeUrgent,
    msmeOverdue,
    paymentStatus,
  }
}

export interface BatchPayoutLine {
  purchase_tax_invoice_id: string
  supplier_id: string | null
  base_amount: number
  gst_amount: number
  debit_note_deduction: number
  net_amount: number
}

export function computeBatchPayoutLines(
  rows: Array<{
    id: string
    supplier_id?: string | null
    gst_payment_hold: boolean
    computed: ComputedInvoicePayable
  }>,
  includeHeldGst = false
): {
  lines: BatchPayoutLine[]
  totalBase: number
  totalGst: number
  totalDbn: number
  netTotal: number
} {
  const lines: BatchPayoutLine[] = []
  let totalBase = 0
  let totalGst = 0
  let totalDbn = 0
  let netTotal = 0

  for (const row of rows) {
    const baseAmt = row.computed.basePayable
    const gstAmt = row.gst_payment_hold && !includeHeldGst ? 0 : row.computed.gstPayable
    const netAmt = round2(baseAmt + gstAmt)
    if (netAmt <= 0 && row.computed.debitNoteDeduction <= 0) continue

    const dbnApplied = row.computed.basePaidAmount === 0 ? row.computed.debitNoteDeduction : 0
    lines.push({
      purchase_tax_invoice_id: row.id,
      supplier_id: row.supplier_id || null,
      base_amount: baseAmt,
      gst_amount: gstAmt,
      debit_note_deduction: dbnApplied,
      net_amount: netAmt,
    })

    totalBase += baseAmt
    totalGst += gstAmt
    totalDbn += dbnApplied
    netTotal += netAmt
  }

  return {
    lines,
    totalBase: round2(totalBase),
    totalGst: round2(totalGst),
    totalDbn: round2(totalDbn),
    netTotal: round2(netTotal),
  }
}

export function applySinglePaymentTransition(params: {
  inv: ApInvoiceInput
  debitNoteDeduction: number
  payBase: boolean
  payGst: boolean
  overrideHold?: boolean
  actorRole?: string | null
  notes?: string | null
}):
  | { ok: false; status: number; error: string }
  | {
      ok: true
      nextBasePaid: number
      nextGstPaid: number
      paidNowBase: number
      paidNowGst: number
      nextStatus: ApPaymentStatus
    } {
  const computed = computeInvoicePayable(params.inv, params.debitNoteDeduction)

  if (params.payGst && computed.gstPayable > 0 && params.inv.gst_payment_hold) {
    if (!params.overrideHold) {
      return {
        ok: false,
        status: 422,
        error: 'GST_HOLD_ACTIVE: Cannot pay GST while invoice is on hold (missing in IMS/GSTR-2B). Pay base amount only or reconcile in GST Desk first.',
      }
    }
    if (params.actorRole && params.actorRole !== 'admin') {
      return {
        ok: false,
        status: 403,
        error: 'ADMIN_REQUIRED: Only an admin can override a GST payment hold.',
      }
    }
    if (!params.notes || !params.notes.trim()) {
      return {
        ok: false,
        status: 400,
        error: 'NOTES_REQUIRED: Mandatory reason/notes required when overriding a GST payment hold.',
      }
    }
  }

  const paidNowBase = params.payBase ? computed.basePayable : 0
  const paidNowGst = params.payGst ? computed.gstPayable : 0

  if (paidNowBase <= 0 && paidNowGst <= 0) {
    return {
      ok: false,
      status: 400,
      error: 'Nothing payable selected for this invoice.',
    }
  }

  const nextBasePaid = round2(computed.basePaidAmount + paidNowBase)
  const nextGstPaid = round2(computed.gstPaidAmount + paidNowGst)
  const nextStatus = derivePaymentStatus({
    netBaseAfterDbn: computed.netBaseAfterDbn,
    gstTotal: computed.gstTotal,
    basePaidAmount: nextBasePaid,
    gstPaidAmount: nextGstPaid,
    gstPaymentHold: Boolean(params.inv.gst_payment_hold),
  })

  return {
    ok: true,
    nextBasePaid,
    nextGstPaid,
    paidNowBase,
    paidNowGst,
    nextStatus,
  }
}

export function generateBatchCode(date: Date = new Date()): string {
  const ym = `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, '0')}`
  const suffix = String(Math.floor(100 + Math.random() * 900))
  return `PAY-${ym}-${suffix}`
}

function csvEscape(v: unknown): string {
  const s = String(v ?? '')
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`
  }
  return s
}

export interface ApCsvRow {
  vendorCode: string
  supplierName: string
  gstin: string
  msmeCategory: string
  invoiceNo: string
  invoiceDate: string
  msmeDueDate: string
  taxableBase: number
  debitNoteDeduction: number
  gstAmount: number
  gstHoldStatus: string
  netPayableNow: number
  utr: string
}

export function formatApPayoutCsv(rows: ApCsvRow[]): string {
  const headers = [
    'Vendor Code',
    'Supplier Name',
    'GSTIN',
    'MSME Category',
    'Invoice No',
    'Invoice Date',
    'MSME 45d Due Date',
    'Taxable Base',
    'Debit Note Deduction',
    'GST Amount',
    'GST Hold Status',
    'Net Payable Now',
    'UTR',
  ]
  return [
    headers.map(csvEscape).join(','),
    ...rows.map((r) =>
      [
        r.vendorCode,
        r.supplierName,
        r.gstin,
        r.msmeCategory,
        r.invoiceNo,
        r.invoiceDate,
        r.msmeDueDate,
        r.taxableBase.toFixed(2),
        r.debitNoteDeduction.toFixed(2),
        r.gstAmount.toFixed(2),
        r.gstHoldStatus,
        r.netPayableNow.toFixed(2),
        r.utr,
      ]
        .map(csvEscape)
        .join(',')
    ),
  ].join('\n')
}
