import { decryptPortalCreds, gstinApiRequest } from './gstinapi'

export const IRN_HEX_REGEX = /^[a-fA-F0-9]{64}$/

export type TaxRegime = 'igst' | 'cgst_sgst'
export type IrnVerificationStatus =
  | 'not_required'
  | 'verified'
  | 'format_only_pending_2b'
  | 'missing'
  | 'invalid'
export type ItcEligibility = 'eligible' | 'ineligible_17_5' | 'blocked_no_irn'
export type MsmeCategory = 'Micro' | 'Small' | 'Medium' | null

/**
 * Normalizes supplier invoice numbers for reliable 4-way GST matching and FY dedupe.
 * Strips whitespace, slashes, hyphens, underscores, and leading zeros from purely numeric trailing segments.
 */
export function normalizeInvoiceNo(raw: string): string {
  const cleaned = String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .trim()
  if (!cleaned) return ''
  // Normalize trailing numeric zero-padding like "MNPI003377" -> "MNPI3377"
  const match = cleaned.match(/^([A-Z0-9]*?)0*(\d+)$/)
  if (match && match[2]) {
    return `${match[1] || ''}${match[2]}`
  }
  return cleaned
}

/**
 * Validates Indian 64-character hex IRN format locally (0 credits spent).
 */
export function validateIrnFormat(rawIrn: string | null | undefined): {
  valid: boolean
  irn: string
  error?: string
} {
  const irn = String(rawIrn || '').trim().toLowerCase()
  if (!irn) {
    return { valid: false, irn: '', error: 'IRN is empty.' }
  }
  if (!IRN_HEX_REGEX.test(irn)) {
    return {
      valid: false,
      irn,
      error: 'Invalid IRN format. Expected exactly 64 hexadecimal characters.',
    }
  }
  return { valid: true, irn }
}

/**
 * Compares 2-digit GST state codes to auto-lock intra-state (CGST+SGST) vs inter-state (IGST).
 */
export function deriveTaxRegime(
  supplierStateCode: string | null | undefined,
  hubStateCode: string | null | undefined
): TaxRegime {
  const s = String(supplierStateCode || '').replace(/\D/g, '').padStart(2, '0').slice(-2)
  const h = String(hubStateCode || '').replace(/\D/g, '').padStart(2, '0').slice(-2)
  if (!s || !h || s === '00' || h === '00') return 'igst'
  return s === h ? 'cgst_sgst' : 'igst'
}

/**
 * Converts YYYY-MM-DD (or Date-like string) into GSTN MMYYYY return period.
 */
export function deriveRetPeriod(dateInput?: string | null): string {
  const fallback = new Date()
  const parsed = dateInput ? new Date(`${dateInput.slice(0, 10)}T00:00:00Z`) : fallback
  const dt = Number.isNaN(parsed.getTime()) ? fallback : parsed
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0')
  const yyyy = String(dt.getUTCFullYear())
  return `${mm}${yyyy}`
}

/**
 * Derives Indian Financial Year (April 1 - March 31) in YYYY-YY format, e.g. '2026-27'.
 */
export function deriveFinancialYear(dateInput?: string | null): string {
  const fallback = new Date()
  const parsed = dateInput ? new Date(`${dateInput.slice(0, 10)}T00:00:00Z`) : fallback
  const dt = Number.isNaN(parsed.getTime()) ? fallback : parsed
  const year = dt.getUTCFullYear()
  const month = dt.getUTCMonth() + 1 // 1..12
  const startYear = month >= 4 ? year : year - 1
  const endYearShort = String((startYear + 1) % 100).padStart(2, '0')
  return `${startYear}-${endYearShort}`
}

/**
 * Section 43B(h) MSME payment due date (+45 days from invoice date for Micro/Small enterprises).
 */
export function computeMsmeDueDate(
  invoiceDate: string | null | undefined,
  msmeCategory: string | null | undefined
): string | null {
  if (msmeCategory !== 'Micro' && msmeCategory !== 'Small') return null
  if (!invoiceDate) return null
  const dt = new Date(`${invoiceDate.slice(0, 10)}T00:00:00Z`)
  if (Number.isNaN(dt.getTime())) return null
  dt.setUTCDate(dt.getUTCDate() + 45)
  return dt.toISOString().slice(0, 10)
}

/**
 * Deterministic 0-100 compliance score from /v1/gstin/{gstin}/compliance payload.
 */
export function computeComplianceScore(compliancePayload: any): number | null {
  const comp = compliancePayload?.compliance || compliancePayload
  if (!comp || typeof comp !== 'object') return null

  const totalFiled = Number(comp.total_filed ?? 0)
  const byType = comp.by_type || {}
  const types = Object.values(byType) as Array<{
    filed_count?: number
    avg_filing_lag_days?: number
    months_since_last_period?: number
  }>

  if (totalFiled === 0 && types.length === 0) return 30

  let score = Math.min(60, totalFiled * 2.5)
  if (types.length > 0) {
    const avgLag =
      types.reduce((sum, t) => sum + Number(t.avg_filing_lag_days ?? 15), 0) / types.length
    // Reward <=11 days lag with full 25 pts, decay cleanly afterward
    const lagPts = Math.max(0, 25 - Math.max(0, avgLag - 11) * 1.2)
    const maxStaleMonths = Math.max(
      ...types.map((t) => Number(t.months_since_last_period ?? 0))
    )
    const recencyPts = maxStaleMonths <= 2 ? 15 : maxStaleMonths <= 4 ? 8 : 0
    score += lagPts + recencyPts
  } else {
    score += 20
  }

  return Math.max(0, Math.min(100, Math.round(score)))
}

export function normalizeFilingFrequency(prefData: any): 'Monthly' | 'Quarterly' | 'Unknown' {
  const arr = prefData?.filing_preference
  if (!Array.isArray(arr) || arr.length === 0) return 'Unknown'
  // Use most recent quarter preference
  const last = String(arr[arr.length - 1]?.preference || '').toLowerCase()
  if (last.includes('quarter') || last.includes('qrmp')) return 'Quarterly'
  if (last.includes('month')) return 'Monthly'
  return 'Unknown'
}

export function normalizeGstStatus(rawStatus: string | null | undefined): 'Active' | 'Cancelled' | 'Suspended' | 'Unknown' {
  const s = String(rawStatus || '').toLowerCase()
  if (s.includes('cancel')) return 'Cancelled'
  if (s.includes('suspend')) return 'Suspended'
  if (s.includes('active')) return 'Active'
  return 'Unknown'
}

export async function resolveGstEntityForLocation(
  supabase: any,
  locationId: string
): Promise<{
  locationGstin: string
  locationStateCode: string
  entity: {
    gstin: string
    state_code: string
    encrypted_einv_creds: string | null
    encrypted_ewb_creds: string | null
    itc_match_tolerance?: number | null
  } | null
}> {
  const { data: loc } = await supabase
    .from('locations')
    .select('id, gstin, state_code')
    .eq('id', locationId)
    .maybeSingle()

  const locationGstin = String(loc?.gstin || '').trim().toUpperCase()
  const locationStateCode = String(
    loc?.state_code || (locationGstin.length >= 2 ? locationGstin.slice(0, 2) : '')
  ).trim()

  if (!locationGstin) {
    return { locationGstin: '', locationStateCode, entity: null }
  }

  const { data: entity } = await supabase
    .from('gst_entities')
    .select('gstin, state_code, encrypted_einv_creds, encrypted_ewb_creds, itc_match_tolerance')
    .eq('gstin', locationGstin)
    .maybeSingle()

  return {
    locationGstin: entity?.gstin || locationGstin,
    locationStateCode: entity?.state_code || locationStateCode,
    entity: entity || null,
  }
}

/**
 * Fix #3: Always validate 64-char hex IRN format locally.
 * Only call POST /v1/einvoice/details if entity.encrypted_einv_creds is configured.
 * Otherwise accept with format validation and defer live confirmation to IMS/GSTR-2B.
 */
export async function verifySupplierIrnForInbound(params: {
  supplierEinvoiceEnabled: boolean
  supplierIrn?: string | null
  entity: {
    gstin: string
    encrypted_einv_creds: string | null
  } | null
  userId?: string | null
}): Promise<{
  ok: boolean
  status: IrnVerificationStatus
  itcEligibility: ItcEligibility
  irn: string | null
  error?: string
  note?: string
}> {
  const rawIrn = String(params.supplierIrn || '').trim()

  if (!rawIrn) {
    if (params.supplierEinvoiceEnabled) {
      return {
        ok: true,
        status: 'missing',
        itcEligibility: 'blocked_no_irn',
        irn: null,
        note: 'Supplier is mandated for e-invoicing, but no IRN was provided. Tagged blocked_no_irn.',
      }
    }
    return {
      ok: true,
      status: 'not_required',
      itcEligibility: 'eligible',
      irn: null,
    }
  }

  const formatCheck = validateIrnFormat(rawIrn)
  if (!formatCheck.valid) {
    return {
      ok: false,
      status: 'invalid',
      itcEligibility: 'blocked_no_irn',
      irn: null,
      error: formatCheck.error || 'Invalid 64-char hex IRN format.',
    }
  }

  const creds = params.entity?.encrypted_einv_creds
    ? decryptPortalCreds(params.entity.encrypted_einv_creds)
    : null

  if (!params.entity || !creds) {
    return {
      ok: true,
      status: 'format_only_pending_2b',
      itcEligibility: 'eligible',
      irn: formatCheck.irn,
      note: 'IRN format valid (64-char hex). E-invoice credentials not configured on hub — live verification deferred to IMS/GSTR-2B.',
    }
  }

  const verifyRes = await gstinApiRequest({
    method: 'POST',
    path: '/v1/einvoice/details',
    userId: params.userId || null,
    gstin: params.entity.gstin,
    allowTestMode: true,
    body: {
      gstin: params.entity.gstin,
      einv_username: creds.username,
      password: creds.password,
      irn: formatCheck.irn,
    },
  })

  if (!verifyRes.ok) {
    return {
      ok: true,
      status: 'format_only_pending_2b',
      itcEligibility: 'eligible',
      irn: formatCheck.irn,
      note: `IRN format valid, but live check unavailable (${verifyRes.error || verifyRes.status}). Deferred to IMS/GSTR-2B.`,
    }
  }

  return {
    ok: true,
    status: 'verified',
    itcEligibility: 'eligible',
    irn: formatCheck.irn,
  }
}

export interface PurchaseTaxLineInput {
  variant_id?: string | null
  sku?: string | null
  hsn_code?: string | null
  qty_accepted: number
  qty_quarantined?: number
  taxable_value: number
  gst_rate: number
  igst: number
  cgst: number
  sgst: number
}

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100
}

export async function writePurchaseTaxInvoiceFromReceipt(
  supabase: any,
  input: {
    supplierId: string
    poId?: string | null
    inboundShipmentId?: string | null
    grnRef?: string | null
    entityGstin: string
    supplierGstin: string
    supplierInvNo: string
    supplierInvDate: string
    supplierIrn?: string | null
    irnVerificationStatus: IrnVerificationStatus
    itcEligibility: ItcEligibility
    incomingEwbNo?: string | null
    msmeCategory?: string | null
    notes?: string | null
    createdBy?: string | null
    lines: PurchaseTaxLineInput[]
  }
): Promise<{
  success: boolean
  duplicate?: boolean
  purchaseTaxInvoiceId?: string
  error?: string
}> {
  const normalizedInvNo = normalizeInvoiceNo(input.supplierInvNo)
  if (!normalizedInvNo) {
    return { success: false, error: 'Cannot record purchase tax invoice without an invoice number.' }
  }

  const fy = deriveFinancialYear(input.supplierInvDate)
  const retPeriod = deriveRetPeriod(input.supplierInvDate)
  const msmeDueDate = computeMsmeDueDate(input.supplierInvDate, input.msmeCategory)

  const taxableTotal = round2(input.lines.reduce((s, l) => s + (Number(l.taxable_value) || 0), 0))
  const igstTotal = round2(input.lines.reduce((s, l) => s + (Number(l.igst) || 0), 0))
  const cgstTotal = round2(input.lines.reduce((s, l) => s + (Number(l.cgst) || 0), 0))
  const sgstTotal = round2(input.lines.reduce((s, l) => s + (Number(l.sgst) || 0), 0))

  const { data: invoice, error: invErr } = await supabase
    .from('purchase_tax_invoices')
    .insert({
      supplier_id: input.supplierId,
      po_id: input.poId || null,
      inbound_shipment_id: input.inboundShipmentId || null,
      grn_ref: input.grnRef || null,
      entity_gstin: input.entityGstin.toUpperCase(),
      supplier_gstin: input.supplierGstin.toUpperCase(),
      supplier_inv_no: input.supplierInvNo.trim(),
      normalized_inv_no: normalizedInvNo,
      supplier_inv_date: input.supplierInvDate.slice(0, 10),
      fy,
      ret_period: retPeriod,
      supplier_irn: input.supplierIrn || null,
      irn_verification_status: input.irnVerificationStatus,
      incoming_ewb_no: input.incomingEwbNo || null,
      taxable_value: taxableTotal,
      igst: igstTotal,
      cgst: cgstTotal,
      sgst: sgstTotal,
      cess: 0,
      is_rcm: false,
      itc_eligibility: input.itcEligibility,
      gst_payment_hold: true,
      match_status: 'PENDING',
      match_diff_amount: 0,
      msme_due_date: msmeDueDate,
      notes: input.notes || null,
      created_by: input.createdBy || null,
    })
    .select('id')
    .single()

  if (invErr) {
    if (invErr.code === '23505') {
      return {
        success: false,
        duplicate: true,
        error: `Duplicate supplier invoice "${input.supplierInvNo}" already recorded for FY ${fy} on GSTIN ${input.entityGstin}.`,
      }
    }
    return { success: false, error: invErr.message }
  }

  if (input.lines.length > 0) {
    const lineRows = input.lines.map((l) => ({
      purchase_tax_invoice_id: invoice.id,
      variant_id: l.variant_id || null,
      sku: l.sku || null,
      hsn_code: (l.hsn_code || '62064000').trim().slice(0, 10),
      qty_accepted: Math.max(0, Math.floor(Number(l.qty_accepted) || 0)),
      qty_quarantined: Math.max(0, Math.floor(Number(l.qty_quarantined) || 0)),
      taxable_value: round2(l.taxable_value),
      gst_rate: round2(l.gst_rate),
      igst: round2(l.igst),
      cgst: round2(l.cgst),
      sgst: round2(l.sgst),
    }))
    await supabase.from('purchase_tax_lines').insert(lineRows)
  }

  return { success: true, purchaseTaxInvoiceId: invoice.id }
}

export async function createDraftInwardDebitNote(
  supabase: any,
  input: {
    referencePurchaseInvoiceId?: string | null
    entityGstin: string
    supplierGstin: string
    noteDate: string
    reason: string
    taxableValue: number
    igst: number
    cgst: number
    sgst: number
    grnRef?: string | null
    createdBy?: string | null
  }
): Promise<{ success: boolean; debitNoteId?: string; noteNo?: string; error?: string }> {
  const noteNo = `DBN-${Date.now().toString().slice(-6)}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`
  const retPeriod = deriveRetPeriod(input.noteDate)
  const isInterState = Number(input.igst) > 0
  const pos = input.supplierGstin ? input.supplierGstin.slice(0, 2) : null

  const { data, error } = await supabase
    .from('gst_credit_debit_notes')
    .insert({
      direction: 'inward_dbn',
      reference_purchase_invoice_id: input.referencePurchaseInvoiceId || null,
      entity_gstin: input.entityGstin.toUpperCase(),
      counterparty_gstin: input.supplierGstin.toUpperCase(),
      place_of_supply: pos,
      is_inter_state: isInterState,
      note_no: noteNo,
      note_date: input.noteDate.slice(0, 10),
      ret_period: retPeriod,
      reason: input.grnRef ? `[${input.grnRef}] ${input.reason}` : input.reason,
      taxable_value: round2(input.taxableValue),
      igst: round2(input.igst),
      cgst: round2(input.cgst),
      sgst: round2(input.sgst),
      cess: 0,
      status: 'draft',
      created_by: input.createdBy || null,
    })
    .select('id, note_no')
    .single()

  if (error) {
    return { success: false, error: error.message }
  }
  return { success: true, debitNoteId: data.id, noteNo: data.note_no }
}
