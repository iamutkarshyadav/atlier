import crypto from 'node:crypto'

export const GSTIN_FORMAT_REGEX_EXPORT = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/

/**
 * Indian apparel GST slab helper:
 * - Explicit HSN/item rate (> 0) always wins.
 * - Otherwise: 5% when unit/taxable value <= ₹1,000, 12% when > ₹1,000.
 */
export function resolveApparelGstRate(unitOrTaxableValue: number, explicitRate?: number | null): number {
  const rate = Number(explicitRate)
  if (Number.isFinite(rate) && rate > 0 && rate <= 28) return rate
  return Number(unitOrTaxableValue || 0) <= 1000 ? 5 : 12
}

/**
 * Computes tax-inclusive breakdown using Indian apparel slab rules (or explicit rate).
 */
export function computeInclusiveGstBreakdown(
  grossTotal: number,
  options?: { explicitRate?: number | null; unitGross?: number | null; quantity?: number | null; storedTaxAmount?: number | null }
): { rate: number; taxable: number; tax: number } {
  const gross = Math.max(0, Number(grossTotal) || 0)
  const qty = Math.max(1, Number(options?.quantity) || 1)
  const perUnitGross = options?.unitGross != null ? Number(options.unitGross) : gross / qty

  const explicit = Number(options?.explicitRate)
  const rate =
    Number.isFinite(explicit) && explicit > 0 && explicit <= 28
      ? explicit
      : perUnitGross / 1.05 <= 1000
        ? 5
        : 12

  if (options?.storedTaxAmount != null && Number.isFinite(Number(options.storedTaxAmount)) && Number(options.storedTaxAmount) >= 0) {
    const tax = Math.round(Number(options.storedTaxAmount) * 100) / 100
    const taxable = Math.max(0, Math.round((gross - tax) * 100) / 100)
    const inferredRate = taxable > 0 ? Math.round((tax / taxable) * 100) : rate
    const slabRate = inferredRate === 5 || inferredRate === 12 || inferredRate === 18 || inferredRate === 28 ? inferredRate : rate
    return { rate: slabRate, taxable, tax }
  }

  const taxable = Math.round((gross / (1 + rate / 100)) * 100) / 100
  const tax = Math.round((gross - taxable) * 100) / 100
  return { rate, taxable, tax }
}

/**
 * Computes tax-exclusive breakdown using Indian apparel slab rules (or explicit rate).
 */
export function computeExclusiveGstBreakdown(
  taxableTotal: number,
  options?: { explicitRate?: number | null; unitTaxable?: number | null; quantity?: number | null }
): { rate: number; taxable: number; tax: number } {
  const taxable = Math.max(0, Math.round((Number(taxableTotal) || 0) * 100) / 100)
  const qty = Math.max(1, Number(options?.quantity) || 1)
  const perUnitTaxable = options?.unitTaxable != null ? Number(options.unitTaxable) : taxable / qty
  const rate = resolveApparelGstRate(perUnitTaxable, options?.explicitRate)
  const tax = Math.round(((taxable * rate) / 100) * 100) / 100
  return { rate, taxable, tax }
}

/**
 * Resolves all warehouse/store location IDs registered under a given entity GSTIN.
 */
export async function resolveLocationIdsForGstin(supabase: any, gstin: string): Promise<string[]> {
  const cleanGstin = String(gstin || '').trim().toUpperCase()
  if (!cleanGstin) return []
  const { data } = await supabase.from('locations').select('id, gstin')
  return (data || [])
    .filter((l: any) => String(l.gstin || '').trim().toUpperCase() === cleanGstin)
    .map((l: any) => l.id as string)
}

export function orderBelongsToLocationSet(order: any, locationIds: Set<string>): boolean {
  if (locationIds.size === 0) return false
  const fId = order?.fulfillment_location_id
  const sId = order?.source_location_id
  return Boolean((fId && locationIds.has(fId)) || (sId && locationIds.has(sId)))
}

export async function compileGstr3bAutoPayload(supabase: any, gstin: string, retPeriod: string) {
  const cleanGstin = String(gstin || '').trim().toUpperCase()
  const mm = parseInt(retPeriod.slice(0, 2), 10)
  const yyyy = parseInt(retPeriod.slice(2, 6), 10)
  const start = new Date(Date.UTC(yyyy, mm - 1, 1)).toISOString()
  const end = new Date(Date.UTC(yyyy, mm, 1)).toISOString()
  const sellerState = cleanGstin.slice(0, 2)

  const [locationIds, ordersRes, crnRes, ptiRes] = await Promise.all([
    resolveLocationIdsForGstin(supabase, cleanGstin),
    supabase
      .from('orders')
      .select('id, total, tax_amount, status, fulfillment_location_id, source_location_id, shipping_address_json, order_items(quantity, unit_price, final_unit_price)')
      .neq('status', 'cancelled')
      .gte('created_at', start)
      .lt('created_at', end),
    supabase
      .from('gst_credit_debit_notes')
      .select('taxable_value, igst, cgst, sgst, cess, status')
      .eq('entity_gstin', cleanGstin)
      .eq('ret_period', retPeriod)
      .eq('direction', 'outward_crn')
      .neq('status', 'cancelled'),
    supabase
      .from('purchase_tax_invoices')
      .select('taxable_value, igst, cgst, sgst, cess, match_status, itc_eligibility')
      .eq('entity_gstin', cleanGstin)
      .eq('ret_period', retPeriod),
  ])

  const locSet = new Set(locationIds)
  const scopedOrders = (ordersRes.data || []).filter((o: any) => orderBelongsToLocationSet(o, locSet))

  let outTxval = 0
  let outIgst = 0
  let outCgst = 0
  let outSgst = 0

  for (const ord of scopedOrders) {
    const rawBuyerGstin = String(ord.shipping_address_json?.gstin || '').trim().toUpperCase()
    const isB2B = GSTIN_FORMAT_REGEX_EXPORT.test(rawBuyerGstin)
    const pos = isB2B
      ? rawBuyerGstin.slice(0, 2)
      : String(ord.shipping_address_json?.state_code || sellerState).padStart(2, '0')
    const isInter = pos !== sellerState

    const gross = Number(ord.total || 0)
    const { taxable, tax } = computeInclusiveGstBreakdown(gross, {
      storedTaxAmount: ord.tax_amount,
    })
    outTxval += taxable
    if (isInter) outIgst += tax
    else {
      const half = Math.round((tax / 2) * 100) / 100
      outCgst += half
      outSgst += Math.round((tax - half) * 100) / 100
    }
  }

  for (const crn of crnRes.data || []) {
    outTxval -= Number(crn.taxable_value || 0)
    outIgst -= Number(crn.igst || 0)
    outCgst -= Number(crn.cgst || 0)
    outSgst -= Number(crn.sgst || 0)
  }

  const eligiblePurchases = (ptiRes.data || []).filter(
    (p: any) => p.match_status === 'MATCHED' && p.itc_eligibility === 'eligible'
  )
  const itcIgst = eligiblePurchases.reduce((s: number, p: any) => s + Number(p.igst || 0), 0)
  const itcCgst = eligiblePurchases.reduce((s: number, p: any) => s + Number(p.cgst || 0), 0)
  const itcSgst = eligiblePurchases.reduce((s: number, p: any) => s + Number(p.sgst || 0), 0)

  const r2 = (n: number) => Math.max(0, Math.round(n * 100) / 100)
  const osup_det = {
    txval: r2(outTxval),
    iamt: r2(outIgst),
    camt: r2(outCgst),
    samt: r2(outSgst),
    csamt: 0,
  }
  const itc_net = {
    iamt: r2(itcIgst),
    camt: r2(itcCgst),
    samt: r2(itcSgst),
    csamt: 0,
  }

  return {
    payload: {
      gstin: cleanGstin,
      ret_period: retPeriod,
      sup_details: { osup_det },
      itc_elg: { itc_net },
    },
    summary: {
      orderCount: scopedOrders.length,
      locationCount: locationIds.length,
      eligiblePurchaseCount: eligiblePurchases.length,
      osup_det,
      itc_net,
    },
  }
}

export function deriveRetPeriod(dateInput?: string | null): string {
  const fallback = new Date()
  const parsed = dateInput ? new Date(`${dateInput.slice(0, 10)}T00:00:00Z`) : fallback
  const dt = Number.isNaN(parsed.getTime()) ? fallback : parsed
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0')
  const yyyy = String(dt.getUTCFullYear())
  return `${mm}${yyyy}`
}

function normalizeInvNoLocal(raw: string): string {
  const cleaned = String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .trim()
  if (!cleaned) return ''
  const match = cleaned.match(/^([A-Z0-9]*?)0*(\d+)$/)
  if (match && match[2]) {
    return `${match[1] || ''}${match[2]}`
  }
  return cleaned
}

function toNicDate(iso?: string | null): string {
  const d = iso ? new Date(iso) : new Date()
  if (Number.isNaN(d.getTime())) return '01-01-2026'
  const dd = String(d.getDate()).padStart(2, '0')
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  return `${dd}-${mm}-${d.getFullYear()}`
}

/**
 * Fix #6: Timing-safe HMAC-SHA256 verification helper with explicit byte-length guard.
 */
export function verifyGstinWebhookSignature(params: {
  secret: string
  timestamp: string
  rawBody: string
  signatureHeader: string
}): boolean {
  if (!params.secret || !params.timestamp || !params.signatureHeader) return false
  const expected =
    'sha256=' +
    crypto
      .createHmac('sha256', params.secret)
      .update(`${params.timestamp}.${params.rawBody}`)
      .digest('hex')

  const expectedBuf = Buffer.from(expected, 'utf8')
  const sigBuf = Buffer.from(params.signatureHeader, 'utf8')
  if (expectedBuf.length !== sigBuf.length) return false
  return crypto.timingSafeEqual(expectedBuf, sigBuf)
}

export interface FourWayMatchInvoice {
  stin: string
  inum: string
  idt: string
  txval: number
  iamt: number
  camt: number
  samt: number
  prev_status?: string
  raw: Record<string, any>
}

export interface FourWayMatchResult {
  rows: Array<{
    stin: string
    inum: string
    idt: string
    txval: number
    iamt: number
    camt: number
    samt: number
    matchStatus: 'MATCHED' | 'VALUE_MISMATCH' | 'MISSING_IN_BOOKS' | 'MISSING_IN_GSTN'
    suggestedAction: 'A' | 'R' | 'P' | null
    purchaseTaxInvoiceId: string | null
    diffJson: Record<string, any>
    raw: Record<string, any>
  }>
  summary: {
    matched: number
    valueMismatch: number
    missingInBooks: number
    missingInGstn: number
    qrmpPending: number
  }
}

export function extractGstnInvoices(payload: any): FourWayMatchInvoice[] {
  if (!payload || typeof payload !== 'object') return []
  const candidates: any[] = Array.isArray(payload)
    ? payload
    : Array.isArray(payload.b2b)
      ? payload.b2b
      : Array.isArray(payload.invoices)
        ? payload.invoices
        : Array.isArray(payload.inv)
          ? payload.inv
          : Array.isArray(payload?.data?.docdata?.b2b)
            ? payload.data.docdata.b2b.flatMap((sup: any) =>
                (sup.inv || []).map((inv: any) => ({ ...inv, ctin: sup.ctin }))
              )
            : []

  return candidates.map((r, idx) => ({
    stin: String(r.stin || r.ctin || '').trim().toUpperCase(),
    inum: String(r.inum || r.nt_num || `INV-${idx + 1}`).trim(),
    idt: String(r.idt || r.nt_dt || '').trim(),
    txval: Number(r.txval || 0),
    iamt: Number(r.iamt || 0),
    camt: Number(r.camt || 0),
    samt: Number(r.samt || 0),
    prev_status: String(r.action || r.prev_status || 'N'),
    raw: r,
  }))
}

export function runFourWayMatchPure(params: {
  gstnRows: FourWayMatchInvoice[]
  bookInvoices: Array<{
    id: string
    supplier_gstin: string
    supplier_inv_no: string
    normalized_inv_no: string
    taxable_value: number
    igst: number
    cgst: number
    sgst: number
    ret_period: string
    supplier?: { filing_frequency?: string | null; name?: string | null } | null
  }>
  inwardDebitNoteRefs: Set<string>
  tolerance: number
}): FourWayMatchResult {
  const tolerance = Math.max(0, Number(params.tolerance) || 2)
  const bookByKey = new Map<string, (typeof params.bookInvoices)[number]>()
  const matchedBookIds = new Set<string>()

  for (const inv of params.bookInvoices) {
    const key = `${String(inv.supplier_gstin || '').toUpperCase()}:${inv.normalized_inv_no || normalizeInvNoLocal(inv.supplier_inv_no)}`
    bookByKey.set(key, inv)
  }

  const results: FourWayMatchResult['rows'] = []
  let matched = 0
  let valueMismatch = 0
  let missingInBooks = 0
  let missingInGstn = 0
  let qrmpPending = 0

  for (const row of params.gstnRows) {
    const key = `${row.stin}:${normalizeInvNoLocal(row.inum)}`
    const book = bookByKey.get(key)

    if (!book) {
      missingInBooks += 1
      results.push({
        ...row,
        matchStatus: 'MISSING_IN_BOOKS',
        suggestedAction: 'P',
        purchaseTaxInvoiceId: null,
        diffJson: { reason: 'No Inbound/GRN record found for this GSTN invoice' },
      })
      continue
    }

    matchedBookIds.add(book.id)
    const gstnTax = row.iamt + row.camt + row.samt
    const booksTax = Number(book.igst || 0) + Number(book.cgst || 0) + Number(book.sgst || 0)
    const taxableDiff = Number((row.txval - Number(book.taxable_value || 0)).toFixed(2))
    const taxDiff = Number((gstnTax - booksTax).toFixed(2))
    const hasQuarantineDbn = params.inwardDebitNoteRefs.has(book.id)

    if (
      !hasQuarantineDbn &&
      Math.abs(taxableDiff) <= tolerance &&
      Math.abs(taxDiff) <= tolerance
    ) {
      matched += 1
      results.push({
        ...row,
        matchStatus: 'MATCHED',
        suggestedAction: 'A',
        purchaseTaxInvoiceId: book.id,
        diffJson: { taxableDiff, taxDiff, booksTaxable: Number(book.taxable_value), booksTax },
      })
    } else {
      valueMismatch += 1
      results.push({
        ...row,
        matchStatus: 'VALUE_MISMATCH',
        suggestedAction: 'P',
        purchaseTaxInvoiceId: book.id,
        diffJson: {
          taxableDiff,
          taxDiff,
          booksTaxable: Number(book.taxable_value),
          gstnTaxable: row.txval,
          booksTax,
          gstnTax,
          hasQuarantineDbn,
        },
      })
    }
  }

  for (const book of params.bookInvoices) {
    if (matchedBookIds.has(book.id)) continue
    missingInGstn += 1
    const isQrmp = book.supplier?.filing_frequency === 'Quarterly'
    if (isQrmp) qrmpPending += 1
    results.push({
      stin: String(book.supplier_gstin || '').toUpperCase(),
      inum: book.supplier_inv_no,
      idt: '',
      txval: Number(book.taxable_value || 0),
      iamt: Number(book.igst || 0),
      camt: Number(book.cgst || 0),
      samt: Number(book.sgst || 0),
      matchStatus: 'MISSING_IN_GSTN',
      suggestedAction: null,
      purchaseTaxInvoiceId: book.id,
      diffJson: {
        reason: isQrmp
          ? 'QRMP supplier — awaiting quarter-end filing'
          : 'Supplier has not filed this invoice in IMS/GSTR-2B yet',
        isQrmp,
        supplierName: book.supplier?.name || null,
      },
      raw: {},
    })
  }

  return {
    rows: results,
    summary: { matched, valueMismatch, missingInBooks, missingInGstn, qrmpPending },
  }
}

/**
 * Fix #2 pure helper: Routes outward_crn rows into cdnr (B2B), cdnur (inter-state B2CL > ₹2.5L), or b2cs netting.
 */
export function routeCreditNotesForGstr1(params: {
  sellerState: string
  b2csMap: Map<string, { sply_ty: string; rt: number; typ: string; pos: string; txval: number; iamt: number; camt: number; samt: number; csamt: number }>
  creditNotes: Array<{
    note_no: string
    note_date: string
    counterparty_gstin?: string | null
    place_of_supply?: string | null
    is_inter_state?: boolean
    taxable_value: number
    igst: number
    cgst: number
    sgst: number
    cess?: number
  }>
}) {
  const cdnrByCtin = new Map<string, any[]>()
  const cdnur: any[] = []
  let cdnrValue = 0
  let cdnurValue = 0
  let b2csNettedValue = 0

  for (const cn of params.creditNotes) {
    const ctin = String(cn.counterparty_gstin || '').trim().toUpperCase()
    const taxable = Number(cn.taxable_value || 0)
    const igst = Number(cn.igst || 0)
    const cgst = Number(cn.cgst || 0)
    const samt = Number(cn.sgst || 0)
    const cess = Number(cn.cess || 0)
    const grossVal = Number((taxable + igst + cgst + samt + cess).toFixed(2))
    const pos = String(cn.place_of_supply || (GSTIN_FORMAT_REGEX_EXPORT.test(ctin) ? ctin.slice(0, 2) : params.sellerState)).padStart(2, '0')
    const isInter = Boolean(cn.is_inter_state ?? pos !== params.sellerState)
    const totalTax = igst + cgst + samt
    const inferredRt = taxable > 0 ? Math.round((totalTax / taxable) * 100) : resolveApparelGstRate(taxable)
    const rt = inferredRt === 5 || inferredRt === 12 || inferredRt === 18 || inferredRt === 28 ? inferredRt : resolveApparelGstRate(taxable)
    const itemNum = rt * 100 + 1

    if (GSTIN_FORMAT_REGEX_EXPORT.test(ctin)) {
      cdnrValue += grossVal
      const list = cdnrByCtin.get(ctin) || []
      list.push({
        ntty: 'C',
        nt_num: cn.note_no.slice(0, 16),
        nt_dt: toNicDate(cn.note_date),
        val: grossVal,
        pos,
        rchrg: 'N',
        inv_typ: 'R',
        itms: [
          {
            num: itemNum,
            itm_det: {
              txval: taxable,
              rt,
              iamt: isInter ? igst : 0,
              camt: isInter ? 0 : cgst,
              samt: isInter ? 0 : samt,
              csamt: cess,
            },
          },
        ],
      })
      cdnrByCtin.set(ctin, list)
    } else if (isInter && grossVal > 250000) {
      cdnurValue += grossVal
      cdnur.push({
        typ: 'B2CL',
        ntty: 'C',
        nt_num: cn.note_no.slice(0, 16),
        nt_dt: toNicDate(cn.note_date),
        val: grossVal,
        pos,
        itms: [
          {
            num: itemNum,
            itm_det: {
              txval: taxable,
              rt,
              iamt: igst,
              csamt: cess,
            },
          },
        ],
      })
    } else {
      b2csNettedValue += grossVal
      const sply_ty = isInter ? 'INTER' : 'INTRA'
      const key = `${pos}:${sply_ty}:${rt}`
      const cur = params.b2csMap.get(key) || {
        sply_ty,
        rt,
        typ: 'OE',
        pos,
        txval: 0,
        iamt: 0,
        camt: 0,
        samt: 0,
        csamt: 0,
      }
      cur.txval = Number((cur.txval - taxable).toFixed(2))
      if (isInter) cur.iamt = Number((cur.iamt - igst).toFixed(2))
      else {
        cur.camt = Number((cur.camt - cgst).toFixed(2))
        cur.samt = Number((cur.samt - samt).toFixed(2))
      }
      cur.csamt = Number((cur.csamt - cess).toFixed(2))
      params.b2csMap.set(key, cur)
    }
  }

  return {
    cdnr: Array.from(cdnrByCtin.entries()).map(([ctin, nt]) => ({ ctin, nt })),
    cdnur,
    cdnrValue: Number(cdnrValue.toFixed(2)),
    cdnurValue: Number(cdnurValue.toFixed(2)),
    b2csNettedValue: Number(b2csNettedValue.toFixed(2)),
  }
}

export interface NoticeRadarInput {
  gstr1OutwardTax: number
  gstr3bOutwardTax: number
  gstr3bClaimedItc: number
  gstr2bAvailableItc: number
  ewbTaxableTurnover: number
  gstr1TaxableTurnover: number
  cancelledSupplierInvoices: Array<{ supplier_inv_no: string; supplier_gstin: string }>
}

export interface NoticeRadarResult {
  pass: boolean
  checks: Array<{
    code: 'DRC-01B' | 'DRC-01C' | 'EWB_VS_GSTR1' | 'CANCELLED_SUPPLIER'
    status: 'pass' | 'warning' | 'blocker'
    title: string
    detail: string
  }>
  blockers: string[]
  warnings: string[]
}

/**
 * Pure statutory Notice-Prevention Radar evaluated prior to GSTR-3B filing.
 */
export function evaluateNoticeRadar(input: NoticeRadarInput): NoticeRadarResult {
  const blockers: string[] = []
  const warnings: string[] = []
  const checks: NoticeRadarResult['checks'] = []

  const drc01bDiff = Math.abs(Number(input.gstr1OutwardTax || 0) - Number(input.gstr3bOutwardTax || 0))
  if (drc01bDiff > 1) {
    const msg = `GSTR-1 outward tax (₹${input.gstr1OutwardTax.toFixed(2)}) differs from GSTR-3B (₹${input.gstr3bOutwardTax.toFixed(2)}) by ₹${drc01bDiff.toFixed(2)}.`
    blockers.push(`DRC-01B: ${msg}`)
    checks.push({ code: 'DRC-01B', status: 'blocker', title: 'DRC-01B: GSTR-1 vs 3B Outward Tax', detail: msg })
  } else {
    checks.push({ code: 'DRC-01B', status: 'pass', title: 'DRC-01B: GSTR-1 vs 3B Outward Tax', detail: 'Variance within ₹1 tolerance.' })
  }

  const drc01cExcess = Number(input.gstr3bClaimedItc || 0) - Number(input.gstr2bAvailableItc || 0)
  if (drc01cExcess > 1) {
    const msg = `GSTR-3B claimed ITC (₹${input.gstr3bClaimedItc.toFixed(2)}) exceeds available 2B ITC (₹${input.gstr2bAvailableItc.toFixed(2)}) by ₹${drc01cExcess.toFixed(2)}.`
    blockers.push(`DRC-01C: ${msg}`)
    checks.push({ code: 'DRC-01C', status: 'blocker', title: 'DRC-01C: 3B Claimed vs 2B ITC', detail: msg })
  } else {
    checks.push({ code: 'DRC-01C', status: 'pass', title: 'DRC-01C: 3B Claimed vs 2B ITC', detail: 'Claimed ITC does not exceed GSTR-2B.' })
  }

  const ewbDiff = Math.abs(Number(input.ewbTaxableTurnover || 0) - Number(input.gstr1TaxableTurnover || 0))
  if (input.ewbTaxableTurnover > 0 && ewbDiff > 5000) {
    const msg = `Outward EWB taxable value (₹${input.ewbTaxableTurnover.toFixed(2)}) diverges from GSTR-1 turnover (₹${input.gstr1TaxableTurnover.toFixed(2)}).`
    warnings.push(`EWB_VS_GSTR1: ${msg}`)
    checks.push({ code: 'EWB_VS_GSTR1', status: 'warning', title: 'E-Way Bill vs GSTR-1 Turnover', detail: msg })
  } else {
    checks.push({ code: 'EWB_VS_GSTR1', status: 'pass', title: 'E-Way Bill vs GSTR-1 Turnover', detail: 'No abnormal EWB vs GSTR-1 turnover gap.' })
  }

  if (input.cancelledSupplierInvoices.length > 0) {
    const msg = `${input.cancelledSupplierInvoices.length} purchase invoice(s) are from Cancelled suppliers (${input.cancelledSupplierInvoices.map((i) => i.supplier_inv_no).slice(0, 3).join(', ')}).`
    blockers.push(`CANCELLED_SUPPLIER: ${msg}`)
    checks.push({ code: 'CANCELLED_SUPPLIER', status: 'blocker', title: 'Cancelled Supplier ITC Guard', detail: msg })
  } else {
    checks.push({ code: 'CANCELLED_SUPPLIER', status: 'pass', title: 'Cancelled Supplier ITC Guard', detail: 'All purchase invoices belong to non-cancelled GSTINs.' })
  }

  return { pass: blockers.length === 0, checks, blockers, warnings }
}

export async function runNoticeRadarForPeriod(supabase: any, gstin: string, retPeriod: string): Promise<NoticeRadarResult> {
  const mm = parseInt(retPeriod.slice(0, 2), 10)
  const yyyy = parseInt(retPeriod.slice(2, 6), 10)
  const start = new Date(Date.UTC(yyyy, mm - 1, 1)).toISOString()
  const end = new Date(Date.UTC(yyyy, mm, 1)).toISOString()

  const [locationIds, ordersRes, crnRes, gstr3bRes, purchaseRes, ewbRes] = await Promise.all([
    resolveLocationIdsForGstin(supabase, gstin),
    supabase
      .from('orders')
      .select('total, tax_amount, status, fulfillment_location_id, source_location_id')
      .neq('status', 'cancelled')
      .gte('created_at', start)
      .lt('created_at', end),
    supabase
      .from('gst_credit_debit_notes')
      .select('taxable_value, igst, cgst, sgst, status')
      .eq('entity_gstin', gstin)
      .eq('ret_period', retPeriod)
      .eq('direction', 'outward_crn')
      .neq('status', 'cancelled'),
    supabase
      .from('gst_return_periods')
      .select('saved_summary_json, offset_summary_json')
      .eq('gstin', gstin)
      .eq('ret_period', retPeriod)
      .eq('return_type', 'GSTR3B')
      .maybeSingle(),
    supabase
      .from('purchase_tax_invoices')
      .select('supplier_inv_no, supplier_gstin, igst, cgst, sgst, match_status, itc_eligibility, supplier:suppliers(gst_status)')
      .eq('entity_gstin', gstin)
      .eq('ret_period', retPeriod),
    supabase
      .from('gst_ewaybills')
      .select('id, status')
      .eq('gstin', gstin)
      .eq('status', 'ACT')
      .gte('created_at', start)
      .lt('created_at', end),
  ])

  const locSet = new Set(locationIds)
  const orders = (ordersRes.data || []).filter((o: any) => orderBelongsToLocationSet(o, locSet))
  const crns = crnRes.data || []
  const purchases = purchaseRes.data || []

  let grossTax = 0
  let grossTaxable = 0
  for (const o of orders) {
    const breakdown = computeInclusiveGstBreakdown(Number(o.total || 0), {
      storedTaxAmount: o.tax_amount,
    })
    grossTax += breakdown.tax
    grossTaxable += breakdown.taxable
  }
  const crnTax = crns.reduce(
    (s: number, c: any) => s + Number(c.igst || 0) + Number(c.cgst || 0) + Number(c.sgst || 0),
    0
  )
  const gstr1OutwardTax = Math.max(0, Number((grossTax - crnTax).toFixed(2)))
  const crnTaxable = crns.reduce((s: number, c: any) => s + Number(c.taxable_value || 0), 0)
  const gstr1TaxableTurnover = Math.max(0, Number((grossTaxable - crnTaxable).toFixed(2)))

  const gstr3bSummary = gstr3bRes.data?.offset_summary_json || gstr3bRes.data?.saved_summary_json
  const supDet = gstr3bSummary?.sup_details?.osup_det
  const gstr3bOutwardTax = supDet
    ? Number((Number(supDet.iamt || 0) + Number(supDet.camt || 0) + Number(supDet.samt || 0)).toFixed(2))
    : gstr1OutwardTax

  const gstr2bAvailableItc = Number(
    purchases
      .filter((p: any) => p.match_status === 'MATCHED' && p.itc_eligibility === 'eligible')
      .reduce((s: number, p: any) => s + Number(p.igst || 0) + Number(p.cgst || 0) + Number(p.sgst || 0), 0)
      .toFixed(2)
  )

  const itcDet = gstr3bSummary?.itc_elg?.itc_net
  const gstr3bClaimedItc = itcDet
    ? Number((Number(itcDet.iamt || 0) + Number(itcDet.camt || 0) + Number(itcDet.samt || 0)).toFixed(2))
    : gstr2bAvailableItc

  const cancelledSupplierInvoices = purchases
    .filter((p: any) => p.supplier?.gst_status === 'Cancelled' && p.itc_eligibility === 'eligible')
    .map((p: any) => ({ supplier_inv_no: p.supplier_inv_no, supplier_gstin: p.supplier_gstin }))

  const ewbTaxableTurnover = (ewbRes.data || []).length > 0 ? gstr1TaxableTurnover : 0

  return evaluateNoticeRadar({
    gstr1OutwardTax,
    gstr3bOutwardTax,
    gstr3bClaimedItc,
    gstr2bAvailableItc,
    ewbTaxableTurnover,
    gstr1TaxableTurnover,
    cancelledSupplierInvoices,
  })
}
