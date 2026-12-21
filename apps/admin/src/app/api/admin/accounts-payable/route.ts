import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { parseJsonBody, uuidSchema } from '@/lib/validation'
import {
  applySinglePaymentTransition,
  computeBatchPayoutLines,
  computeInvoicePayable,
  derivePaymentStatus,
  formatApPayoutCsv,
  generateBatchCode,
  type ApCsvRow,
} from '@/lib/accountsPayable'

export const dynamic = 'force-dynamic'

const apPostSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('record_payment'),
    purchaseTaxInvoiceId: uuidSchema,
    payBase: z.boolean().default(true),
    payGst: z.boolean().default(false),
    overrideHold: z.boolean().optional().default(false),
    utrReference: z.string().trim().max(120).optional().nullable(),
    notes: z.string().trim().max(1000).optional().nullable(),
  }),
  z.object({
    action: z.literal('create_batch'),
    purchaseTaxInvoiceIds: z.array(uuidSchema).min(1, 'Select at least one invoice'),
    includeHeldGst: z.boolean().optional().default(false),
    notes: z.string().trim().max(500).optional().nullable(),
  }),
  z.object({
    action: z.literal('settle_batch'),
    batchId: uuidSchema,
    utrReference: z.string().trim().min(2, 'UTR / bank reference is required').max(120),
    notes: z.string().trim().max(1000).optional().nullable(),
  }),
])

async function loadDebitNoteTotalsByInvoice(supabase: any): Promise<Map<string, number>> {
  const map = new Map<string, number>()
  const { data } = await supabase
    .from('gst_credit_debit_notes')
    .select('reference_purchase_invoice_id, taxable_value, status')
    .eq('direction', 'inward_dbn')
    .neq('status', 'cancelled')
  for (const row of data || []) {
    const refId = row.reference_purchase_invoice_id
    if (!refId) continue
    map.set(refId, Math.round(((map.get(refId) || 0) + Number(row.taxable_value || 0)) * 100) / 100)
  }
  return map
}

export async function GET(req: NextRequest) {
  const auth = await requireAdminStaff()
  if (!auth.ok) return auth.response

  try {
    const { searchParams } = new URL(req.url)
    const supplierId = (searchParams.get('supplierId') || '').trim()
    const entityGstin = (searchParams.get('entityGstin') || '').trim().toUpperCase()
    const paymentStatusFilter = (searchParams.get('paymentStatus') || 'all').trim().toLowerCase()
    const holdFilter = (searchParams.get('holdFilter') || 'all').trim().toLowerCase()
    const msmeOnly = searchParams.get('msmeOnly') === 'true'
    const search = (searchParams.get('search') || '').trim().toLowerCase()

    const supabase = createServiceRoleClient() as any

    const [ptiRes, dbnMap, inboundRes, batchesRes] = await Promise.all([
      supabase
        .from('purchase_tax_invoices')
        .select(
          '*, supplier:suppliers(id, name, vendor_code, gstin, gst_status, msme_category, udyam_no, payment_terms, compliance_score, filing_frequency)'
        )
        .order('supplier_inv_date', { ascending: false })
        .limit(500),
      loadDebitNoteTotalsByInvoice(supabase),
      supabase
        .from('inbound_shipments')
        .select('freight_cost, duty_cost, other_landed_cost'),
      supabase
        .from('vendor_payout_batches')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(50),
    ])

    const migrationMissing = Boolean(
      ptiRes.error?.message?.includes('schema cache') ||
        batchesRes.error?.message?.includes('vendor_payout_batches')
    )

    const allInvoices = (ptiRes.data || []).map((inv: any) => {
      const dbnDeduction = dbnMap.get(inv.id) || 0
      const computed = computeInvoicePayable(inv, dbnDeduction)
      return {
        ...inv,
        debit_note_deductions: computed.debitNoteDeduction,
        taxable_value: computed.taxableValue,
        gst_total: computed.gstTotal,
        base_paid_amount: computed.basePaidAmount,
        gst_paid_amount: computed.gstPaidAmount,
        base_payable: computed.basePayable,
        gst_payable: computed.gstPayable,
        eligible_now: computed.eligibleNow,
        msme_days_remaining: computed.msmeDaysRemaining,
        msme_urgent: computed.msmeUrgent,
        msme_overdue: computed.msmeOverdue,
        effective_payment_status: computed.paymentStatus,
      }
    })

    // KPI Summary (computed across all invoices matching entity scope)
    const kpiScope = entityGstin
      ? allInvoices.filter((r: any) => String(r.entity_gstin || '').toUpperCase() === entityGstin)
      : allInvoices

    let totalUnpaidBase = 0
    let totalGstHeld = 0
    let totalEligibleNow = 0
    let totalDebitNoteDeductions = 0
    let msmeOverdueCount = 0
    let msmeDueSoonCount = 0

    for (const r of kpiScope) {
      totalUnpaidBase += Number(r.base_payable || 0)
      totalEligibleNow += Number(r.eligible_now || 0)
      totalDebitNoteDeductions += Number(r.debit_note_deductions || 0)
      if (r.gst_payment_hold) totalGstHeld += Number(r.gst_payable || 0)
      if (r.msme_overdue) msmeOverdueCount += 1
      else if (r.msme_urgent) msmeDueSoonCount += 1
    }

    const landedCostAccruals = Math.round(
      (inboundRes.data || []).reduce(
        (s: number, sh: any) =>
          s +
          Number(sh.freight_cost || 0) +
          Number(sh.duty_cost || 0) +
          Number(sh.other_landed_cost || 0),
        0
      ) * 100
    ) / 100

    // Filtered rows for table
    const filtered = allInvoices.filter((r: any) => {
      if (supplierId && r.supplier_id !== supplierId) return false
      if (entityGstin && String(r.entity_gstin || '').toUpperCase() !== entityGstin) return false
      if (paymentStatusFilter !== 'all' && r.effective_payment_status !== paymentStatusFilter) {
        return false
      }
      if (holdFilter === 'held' && !r.gst_payment_hold) return false
      if (holdFilter === 'released' && r.gst_payment_hold) return false
      if (msmeOnly && !r.supplier?.msme_category && !r.msme_due_date) return false
      if (search) {
        const hay = [
          r.supplier_inv_no,
          r.supplier_gstin,
          r.supplier?.name,
          r.supplier?.vendor_code,
          r.payment_reference,
          r.grn_ref,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
        if (!hay.includes(search)) return false
      }
      return true
    })

    const round2 = (n: number) => Math.round(n * 100) / 100

    return NextResponse.json({
      success: true,
      migrationMissing,
      summary: {
        totalUnpaidBase: round2(totalUnpaidBase),
        totalGstHeld: round2(totalGstHeld),
        totalEligibleNow: round2(totalEligibleNow),
        totalDebitNoteDeductions: round2(totalDebitNoteDeductions),
        msmeOverdueCount,
        msmeDueSoonCount,
        msmeUrgentCount: msmeOverdueCount + msmeDueSoonCount,
        landedCostAccruals,
        openInvoiceCount: kpiScope.filter((r: any) => r.effective_payment_status !== 'paid').length,
      },
      invoices: filtered,
      batches: batchesRes.data || [],
    })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to load Accounts Payable desk' },
      { status: 500 }
    )
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAdminStaff()
  if (!auth.ok) return auth.response

  const parsed = await parseJsonBody(req, apPostSchema)
  if (!parsed.ok) return parsed.response

  const body = parsed.data
  const supabase = createServiceRoleClient() as any
  const nowIso = new Date().toISOString()

  try {
    if (body.action === 'record_payment') {
      const [{ data: inv, error: invErr }, dbnMap] = await Promise.all([
        supabase
          .from('purchase_tax_invoices')
          .select('*')
          .eq('id', body.purchaseTaxInvoiceId)
          .maybeSingle(),
        loadDebitNoteTotalsByInvoice(supabase),
      ])

      if (invErr || !inv) {
        return NextResponse.json(
          { success: false, error: invErr?.message || 'Purchase tax invoice not found' },
          { status: 404 }
        )
      }

      const dbnDeduction = dbnMap.get(inv.id) || 0
      const transition = applySinglePaymentTransition({
        inv,
        debitNoteDeduction: dbnDeduction,
        payBase: body.payBase,
        payGst: body.payGst,
        overrideHold: body.overrideHold,
        actorRole: auth.staff.role,
        notes: body.notes,
      })

      if (!transition.ok) {
        return NextResponse.json(
          { success: false, error: transition.error },
          { status: transition.status }
        )
      }

      const updatePatch: Record<string, any> = {
        base_paid_amount: transition.nextBasePaid,
        gst_paid_amount: transition.nextGstPaid,
        payment_status: transition.nextStatus,
        last_paid_at: nowIso,
        updated_at: nowIso,
      }
      if (body.utrReference !== undefined) updatePatch.payment_reference = body.utrReference || null
      if (body.notes !== undefined) updatePatch.payment_notes = body.notes || null
      if (body.overrideHold && transition.paidNowGst > 0) {
        updatePatch.gst_payment_hold = false
      }

      const { data: updated, error: updErr } = await supabase
        .from('purchase_tax_invoices')
        .update(updatePatch)
        .eq('id', inv.id)
        .select('*')
        .single()

      if (updErr) {
        return NextResponse.json({ success: false, error: updErr.message }, { status: 400 })
      }

      return NextResponse.json({
        success: true,
        invoice: updated,
        paidNowBase: transition.paidNowBase,
        paidNowGst: transition.paidNowGst,
        paymentStatus: transition.nextStatus,
      })
    }

    if (body.action === 'create_batch') {
      if (body.includeHeldGst && auth.staff.role !== 'admin') {
        return NextResponse.json(
          { success: false, error: 'Only admins can include held GST in a payout batch.' },
          { status: 403 }
        )
      }

      const [{ data: selectedRows, error: selErr }, dbnMap] = await Promise.all([
        supabase
          .from('purchase_tax_invoices')
          .select(
            '*, supplier:suppliers(id, name, vendor_code, gstin, msme_category)'
          )
          .in('id', body.purchaseTaxInvoiceIds),
        loadDebitNoteTotalsByInvoice(supabase),
      ])

      if (selErr || !selectedRows || selectedRows.length === 0) {
        return NextResponse.json(
          { success: false, error: selErr?.message || 'No matching invoices found' },
          { status: 404 }
        )
      }

      const enriched = selectedRows.map((inv: any) => ({
        ...inv,
        computed: computeInvoicePayable(inv, dbnMap.get(inv.id) || 0),
      }))

      const batchCalc = computeBatchPayoutLines(enriched, Boolean(body.includeHeldGst))
      if (batchCalc.lines.length === 0 || batchCalc.netTotal <= 0) {
        return NextResponse.json(
          { success: false, error: 'Selected invoices have zero eligible payout balance.' },
          { status: 400 }
        )
      }

      const batchCode = generateBatchCode()
      const { data: batch, error: batchErr } = await supabase
        .from('vendor_payout_batches')
        .insert({
          batch_code: batchCode,
          created_by: auth.staff.userId || null,
          total_base_amount: batchCalc.totalBase,
          total_gst_amount: batchCalc.totalGst,
          total_debit_note_deductions: batchCalc.totalDbn,
          net_payout_amount: batchCalc.netTotal,
          invoice_count: batchCalc.lines.length,
          status: 'exported',
          created_at: nowIso,
        })
        .select('*')
        .single()

      if (batchErr || !batch) {
        return NextResponse.json(
          { success: false, error: batchErr?.message || 'Failed to create payout batch' },
          { status: 400 }
        )
      }

      const itemRows = batchCalc.lines.map((l) => ({
        batch_id: batch.id,
        purchase_tax_invoice_id: l.purchase_tax_invoice_id,
        supplier_id: l.supplier_id,
        base_amount: l.base_amount,
        gst_amount: l.gst_amount,
        debit_note_deduction: l.debit_note_deduction,
        net_amount: l.net_amount,
      }))
      const { error: itemsErr } = await supabase.from('vendor_payout_items').insert(itemRows)
      if (itemsErr) {
        return NextResponse.json({ success: false, error: itemsErr.message }, { status: 400 })
      }

      const byId = new Map<string, any>(enriched.map((r: any) => [r.id, r]))
      const csvRows: ApCsvRow[] = batchCalc.lines.map((l) => {
        const inv = byId.get(l.purchase_tax_invoice_id)
        return {
          vendorCode: inv?.supplier?.vendor_code || '',
          supplierName: inv?.supplier?.name || '',
          gstin: inv?.supplier_gstin || inv?.supplier?.gstin || '',
          msmeCategory: inv?.supplier?.msme_category || '',
          invoiceNo: inv?.supplier_inv_no || '',
          invoiceDate: String(inv?.supplier_inv_date || '').slice(0, 10),
          msmeDueDate: String(inv?.msme_due_date || '').slice(0, 10),
          taxableBase: l.base_amount,
          debitNoteDeduction: l.debit_note_deduction,
          gstAmount: l.gst_amount,
          gstHoldStatus: inv?.gst_payment_hold ? 'HELD' : 'CLEARED',
          netPayableNow: l.net_amount,
          utr: '',
        }
      })

      return NextResponse.json(
        {
          success: true,
          batch,
          items: itemRows,
          csv: formatApPayoutCsv(csvRows),
        },
        { status: 201 }
      )
    }

    // settle_batch
    const { data: batch, error: batchFetchErr } = await supabase
      .from('vendor_payout_batches')
      .select('*')
      .eq('id', body.batchId)
      .maybeSingle()

    if (batchFetchErr || !batch) {
      return NextResponse.json(
        { success: false, error: batchFetchErr?.message || 'Payout batch not found' },
        { status: 404 }
      )
    }
    if (batch.status === 'settled') {
      return NextResponse.json(
        { success: false, error: 'This payout batch is already settled.' },
        { status: 409 }
      )
    }

    const [{ data: items }, dbnMap] = await Promise.all([
      supabase
        .from('vendor_payout_items')
        .select('*')
        .eq('batch_id', batch.id),
      loadDebitNoteTotalsByInvoice(supabase),
    ])

    const batchItems = items || []
    for (const item of batchItems) {
      const { data: inv } = await supabase
        .from('purchase_tax_invoices')
        .select('*')
        .eq('id', item.purchase_tax_invoice_id)
        .maybeSingle()
      if (!inv) continue

      const computed = computeInvoicePayable(inv, dbnMap.get(inv.id) || 0)
      const nextBasePaid = Math.round((computed.basePaidAmount + Number(item.base_amount || 0)) * 100) / 100
      const nextGstPaid = Math.round((computed.gstPaidAmount + Number(item.gst_amount || 0)) * 100) / 100
      const nextStatus = derivePaymentStatus({
        netBaseAfterDbn: computed.netBaseAfterDbn,
        gstTotal: computed.gstTotal,
        basePaidAmount: nextBasePaid,
        gstPaidAmount: nextGstPaid,
        gstPaymentHold: Boolean(inv.gst_payment_hold),
      })

      await supabase
        .from('purchase_tax_invoices')
        .update({
          base_paid_amount: nextBasePaid,
          gst_paid_amount: nextGstPaid,
          payment_status: nextStatus,
          payment_reference: body.utrReference,
          ...(body.notes ? { payment_notes: body.notes } : {}),
          last_paid_at: nowIso,
          updated_at: nowIso,
        })
        .eq('id', inv.id)
    }

    const { data: settledBatch, error: settleErr } = await supabase
      .from('vendor_payout_batches')
      .update({
        status: 'settled',
        utr_reference: body.utrReference,
        settled_at: nowIso,
      })
      .eq('id', batch.id)
      .select('*')
      .single()

    if (settleErr) {
      return NextResponse.json({ success: false, error: settleErr.message }, { status: 400 })
    }

    return NextResponse.json({
      success: true,
      batch: settledBatch,
      settledInvoiceCount: batchItems.length,
    })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Accounts payable operation failed' },
      { status: 500 }
    )
  }
}
