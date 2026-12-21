import test from 'node:test'
import assert from 'node:assert/strict'
import {
  applySinglePaymentTransition,
  computeBatchPayoutLines,
  computeInvoicePayable,
  computeMsmeDaysRemaining,
  derivePaymentStatus,
  formatApPayoutCsv,
} from './accountsPayable'

test('computeMsmeDaysRemaining handles overdue, due today, and future dates', () => {
  const ref = new Date('2026-12-20T12:00:00Z')
  assert.equal(computeMsmeDaysRemaining('2026-12-15', ref), -5)
  assert.equal(computeMsmeDaysRemaining('2026-12-20', ref), 0)
  assert.equal(computeMsmeDaysRemaining('2026-12-27', ref), 7)
  assert.equal(computeMsmeDaysRemaining('2027-01-04', ref), 15)
  assert.equal(computeMsmeDaysRemaining(null, ref), null)
})

test('computeInvoicePayable deducts inward debit notes and holds GST when unmatched', () => {
  const ref = new Date('2026-12-20T00:00:00Z')
  const res = computeInvoicePayable(
    {
      id: 'inv-1',
      taxable_value: 10000,
      igst: 1200,
      cgst: 0,
      sgst: 0,
      base_paid_amount: 0,
      gst_paid_amount: 0,
      gst_payment_hold: true,
      msme_due_date: '2026-12-24',
    },
    1500,
    ref
  )

  assert.equal(res.netBaseAfterDbn, 8500)
  assert.equal(res.basePayable, 8500)
  assert.equal(res.gstPayable, 1200)
  assert.equal(res.eligibleNow, 8500) // GST is locked on hold
  assert.equal(res.msmeDaysRemaining, 4)
  assert.equal(res.msmeUrgent, true)
  assert.equal(res.msmeOverdue, false)
  assert.equal(res.paymentStatus, 'unpaid')
})

test('payment transitions: unpaid -> base_paid_gst_held -> paid once hold clears', () => {
  const baseInv = {
    id: 'inv-2',
    taxable_value: 5000,
    igst: 0,
    cgst: 300,
    sgst: 300,
    base_paid_amount: 0,
    gst_paid_amount: 0,
    gst_payment_hold: true,
  }

  // Blocked when trying to pay held GST without override
  const blocked = applySinglePaymentTransition({
    inv: baseInv,
    debitNoteDeduction: 0,
    payBase: true,
    payGst: true,
    overrideHold: false,
  })
  assert.equal(blocked.ok, false)
  if (!blocked.ok) assert.equal(blocked.status, 422)

  // Paying base only transitions to base_paid_gst_held
  const payBaseOnly = applySinglePaymentTransition({
    inv: baseInv,
    debitNoteDeduction: 500,
    payBase: true,
    payGst: false,
  })
  assert.equal(payBaseOnly.ok, true)
  if (payBaseOnly.ok) {
    assert.equal(payBaseOnly.paidNowBase, 4500)
    assert.equal(payBaseOnly.paidNowGst, 0)
    assert.equal(payBaseOnly.nextStatus, 'base_paid_gst_held')
  }

  // After IMS/2B matches and hold is released, paying remaining GST finishes to paid
  const payReleasedGst = applySinglePaymentTransition({
    inv: { ...baseInv, base_paid_amount: 4500, gst_payment_hold: false },
    debitNoteDeduction: 500,
    payBase: false,
    payGst: true,
  })
  assert.equal(payReleasedGst.ok, true)
  if (payReleasedGst.ok) {
    assert.equal(payReleasedGst.paidNowGst, 600)
    assert.equal(payReleasedGst.nextStatus, 'paid')
  }
})

test('admin override requires mandatory notes and role check', () => {
  const inv = {
    id: 'inv-3',
    taxable_value: 2000,
    igst: 240,
    cgst: 0,
    sgst: 0,
    gst_payment_hold: true,
  }

  const nonAdmin = applySinglePaymentTransition({
    inv,
    debitNoteDeduction: 0,
    payBase: false,
    payGst: true,
    overrideHold: true,
    actorRole: 'store_manager',
    notes: 'Approved',
  })
  assert.equal(nonAdmin.ok, false)
  if (!nonAdmin.ok) assert.equal(nonAdmin.status, 403)

  const noNotes = applySinglePaymentTransition({
    inv,
    debitNoteDeduction: 0,
    payBase: false,
    payGst: true,
    overrideHold: true,
    actorRole: 'admin',
    notes: '   ',
  })
  assert.equal(noNotes.ok, false)
  if (!noNotes.ok) assert.equal(noNotes.status, 400)

  const ok = applySinglePaymentTransition({
    inv,
    debitNoteDeduction: 0,
    payBase: true,
    payGst: true,
    overrideHold: true,
    actorRole: 'admin',
    notes: 'Supplier verified over portal',
  })
  assert.equal(ok.ok, true)
  if (ok.ok) assert.equal(ok.nextStatus, 'paid')
})

test('computeBatchPayoutLines holds GST by default and formats NEFT CSV', () => {
  const invA = {
    id: 'a',
    supplier_id: 'sup-1',
    gst_payment_hold: true,
    computed: computeInvoicePayable(
      { id: 'a', taxable_value: 10000, igst: 1200, cgst: 0, sgst: 0, gst_payment_hold: true },
      1000
    ),
  }
  const invB = {
    id: 'b',
    supplier_id: 'sup-2',
    gst_payment_hold: false,
    computed: computeInvoicePayable(
      { id: 'b', taxable_value: 5000, igst: 0, cgst: 125, sgst: 125, gst_payment_hold: false },
      0
    ),
  }

  const batch = computeBatchPayoutLines([invA, invB], false)
  assert.equal(batch.totalBase, 14000)
  assert.equal(batch.totalGst, 250) // Only invB's cleared GST included
  assert.equal(batch.totalDbn, 1000)
  assert.equal(batch.netTotal, 14250)

  const csv = formatApPayoutCsv([
    {
      vendorCode: 'SUP-001',
      supplierName: 'Jaipur Looms, Pvt Ltd',
      gstin: '08AAAAA0000A1Z5',
      msmeCategory: 'Micro',
      invoiceNo: 'INV-101',
      invoiceDate: '2026-12-01',
      msmeDueDate: '2027-01-15',
      taxableBase: 9000,
      debitNoteDeduction: 1000,
      gstAmount: 0,
      gstHoldStatus: 'HELD',
      netPayableNow: 9000,
      utr: '',
    },
  ])
  assert.ok(csv.includes('Vendor Code,Supplier Name,GSTIN'))
  assert.ok(csv.includes('"Jaipur Looms, Pvt Ltd"'))
  assert.equal(
    derivePaymentStatus({
      netBaseAfterDbn: 9000,
      gstTotal: 1200,
      basePaidAmount: 9000,
      gstPaidAmount: 0,
      gstPaymentHold: true,
    }),
    'base_paid_gst_held'
  )
})
