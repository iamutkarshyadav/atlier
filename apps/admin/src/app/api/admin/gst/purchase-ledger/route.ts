import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { parseJsonBody, uuidSchema } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const patchLedgerSchema = z.object({
  id: uuidSchema,
  itcEligibility: z.enum(['eligible', 'ineligible_17_5', 'blocked_no_irn']).optional(),
  gstPaymentHold: z.boolean().optional(),
  notes: z.string().trim().max(500).optional().nullable(),
})

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const { searchParams } = new URL(req.url)
    const entityGstin = (searchParams.get('entityGstin') || '').trim().toUpperCase()
    const retPeriod = (searchParams.get('retPeriod') || '').trim()
    const matchStatus = (searchParams.get('matchStatus') || '').trim().toUpperCase()
    const holdOnly = searchParams.get('gstPaymentHold') === 'true'
    const msmeDueSoon = searchParams.get('msmeDueSoon') === 'true'

    const supabase = createServiceRoleClient() as any
    let query = supabase
      .from('purchase_tax_invoices')
      .select(
        `
        *,
        supplier:suppliers(id, name, vendor_code, gstin, filing_frequency, gst_status, msme_category, einvoice_enabled),
        lines:purchase_tax_lines(*)
      `
      )
      .order('supplier_inv_date', { ascending: false })
      .limit(200)

    if (entityGstin) query = query.eq('entity_gstin', entityGstin)
    if (retPeriod && /^\d{6}$/.test(retPeriod)) query = query.eq('ret_period', retPeriod)
    if (matchStatus && matchStatus !== 'ALL') query = query.eq('match_status', matchStatus)
    if (holdOnly) query = query.eq('gst_payment_hold', true)
    if (msmeDueSoon) {
      const soon = new Date()
      soon.setUTCDate(soon.getUTCDate() + 10)
      query = query.not('msme_due_date', 'is', null).lte('msme_due_date', soon.toISOString().slice(0, 10))
    }

    const [{ data: invoices, error }, { data: debitNotes }] = await Promise.all([
      query,
      supabase
        .from('gst_credit_debit_notes')
        .select('*')
        .eq('direction', 'inward_dbn')
        .order('created_at', { ascending: false })
        .limit(100),
    ])

    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 400 })
    }

    return NextResponse.json({
      success: true,
      invoices: invoices || [],
      debitNotes: debitNotes || [],
    })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to load purchase tax ledger' },
      { status: 500 }
    )
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const auth = await requireAdminStaff({ allowedRoles: ['admin'] })
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, patchLedgerSchema)
    if (!parsed.ok) return parsed.response

    const { id, itcEligibility, gstPaymentHold, notes } = parsed.data
    const updates: Record<string, any> = { updated_at: new Date().toISOString() }
    if (itcEligibility !== undefined) updates.itc_eligibility = itcEligibility
    if (gstPaymentHold !== undefined) updates.gst_payment_hold = gstPaymentHold
    if (notes !== undefined) updates.notes = notes

    const supabase = createServiceRoleClient() as any
    const { data, error } = await supabase
      .from('purchase_tax_invoices')
      .update(updates)
      .eq('id', id)
      .select()
      .maybeSingle()

    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 400 })
    }
    if (!data) {
      return NextResponse.json({ success: false, error: 'Purchase tax invoice not found' }, { status: 404 })
    }

    return NextResponse.json({ success: true, invoice: data })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to update purchase tax invoice' },
      { status: 500 }
    )
  }
}
