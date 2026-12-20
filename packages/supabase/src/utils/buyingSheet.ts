/**
 * Retail Apparel Buying Sheet Utilities
 * Exact costing waterfall, invoice/date token derivation, PD code generation, and TSV/CSV parser.
 */

export interface BuyingCostingInput {
  basePrice: number
  discountPercent: number
  transportCost: number
  cgstPercent: number
  igstPercent: number
  marginPercent: number
}

export interface BuyingCostingResult {
  pp: number
  finalPp: number
  suggestedMrp: number
}

export function computeBuyingCosting(input: BuyingCostingInput): BuyingCostingResult {
  const base = Math.max(0, Number(input.basePrice) || 0)
  const disc = Math.min(100, Math.max(0, Number(input.discountPercent) || 0))
  const transport = Math.max(0, Number(input.transportCost) || 0)
  const cgst = Math.max(0, Number(input.cgstPercent) || 0)
  const igst = Math.max(0, Number(input.igstPercent) || 0)
  const margin = Math.max(0, Number(input.marginPercent) || 0)

  const pp = Math.round(base * (1 - disc / 100))
  const finalPp = Math.round((pp + transport) * (1 + (cgst + igst) / 100))
  const suggestedMrp = Math.ceil(finalPp * (1 + margin / 100))

  return { pp, finalPp, suggestedMrp }
}

/**
 * Extracts trailing 4 digits/chars from an invoice number (e.g., "MN/PI-003377" -> "3377", "5324" -> "5324").
 */
export function deriveInvoiceFormat(invoiceNo: string): string {
  const clean = (invoiceNo || '').trim()
  if (!clean) return '0000'
  const digitMatch = clean.match(/(\d+)$/)
  if (digitMatch?.[1]) {
    return digitMatch[1].slice(-4).padStart(4, '0')
  }
  const alnum = clean.replace(/[^a-zA-Z0-9]/g, '').toUpperCase()
  return alnum.slice(-4).padStart(4, '0')
}

/**
 * Converts YYYY-MM-DD or DD-MM-YYYY / DD/MM/YYYY into DDMM (e.g., "17-03-2026" -> "1703").
 */
export function deriveDateFormat(dateStr: string): string {
  const clean = (dateStr || '').trim()
  if (!clean) {
    const now = new Date()
    return `${String(now.getDate()).padStart(2, '0')}${String(now.getMonth() + 1).padStart(2, '0')}`
  }

  // YYYY-MM-DD
  const isoMatch = clean.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (isoMatch) {
    return `${isoMatch[3]}${isoMatch[2]}`
  }

  // DD-MM-YYYY or DD/MM/YYYY
  const dmyMatch = clean.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})/)
  if (dmyMatch) {
    return `${dmyMatch[1]!.padStart(2, '0')}${dmyMatch[2]!.padStart(2, '0')}`
  }

  return '0000'
}

/**
 * Normalizes DD-MM-YYYY or DD/MM/YYYY to YYYY-MM-DD for Postgres DATE columns.
 */
export function normalizeToIsoDate(dateStr: string): string | null {
  const clean = (dateStr || '').trim()
  if (!clean) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean
  const dmy = clean.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/)
  if (dmy) {
    return `${dmy[3]}-${dmy[2]!.padStart(2, '0')}-${dmy[1]!.padStart(2, '0')}`
  }
  return null
}

/**
 * Builds the human-readable Hangtag Product Code PD:
 * {PartyCode}*{InvoiceFormat}*{DateFormat}*{SerialNumber}*{Size}
 */
export function deriveProductCodePd(params: {
  partyCode: string
  invoiceFormat: string
  dateFormat: string
  serialNumber: string
  size: string
}): string {
  const party = (params.partyCode || 'SUP').trim().toUpperCase()
  const inv = (params.invoiceFormat || '0000').trim()
  const dt = (params.dateFormat || '0000').trim()
  const ser = (params.serialNumber || '1').trim()
  const sz = (params.size || 'OS').trim().toUpperCase()
  return `${party}*${inv}*${dt}*${ser}*${sz}`
}

export function formatMrpHangtagLabel(
  mrpFinal: number,
  design = 'MRP-',
  suffix = '/-'
): string {
  const val = Math.round(Number(mrpFinal) || 0)
  return `${design.trim()} ${val}${suffix.trim()}`
}

export interface ParsedBuyingSheetRow {
  orderDate?: string
  partyName?: string
  partyCode?: string
  receiving?: boolean
  receivingDate?: string
  invoiceNumber?: string
  hsnCode?: string
  invoiceDate?: string
  purchaseItemCode: string
  serialNumber: string
  article: string
  color: string
  size: string
  basePrice: number
  discountPercent: number
  transportCost: number
  cgstPercent: number
  igstPercent: number
  marginPercent: number
  finalMrp: number
  barcode: string
  quantity: number
}

function parsePercentOrNumber(val: string | undefined, fallback = 0): number {
  if (!val) return fallback
  const cleaned = val.replace(/[₹,\s%]/g, '').trim()
  if (!cleaned) return fallback
  const n = Number(cleaned)
  return Number.isFinite(n) ? n : fallback
}

/**
 * Parses pasted Excel TSV or CSV rows matching the 31-column buying sheet format.
 */
export function parseBuyingSheetRows(rawText: string): ParsedBuyingSheetRow[] {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0)

  if (lines.length === 0) return []

  const delimiter = lines[0]!.includes('\t') ? '\t' : ','
  const splitLine = (line: string) =>
    delimiter === '\t'
      ? line.split('\t').map((c) => c.trim())
      : line.split(',').map((c) => c.trim().replace(/^"|"$/g, ''))

  const firstCells = splitLine(lines[0]!)
  const hasHeader =
    firstCells.some((c) => /party\s*name|invoice\s*number|purchse\s*item|hsn\s*code/i.test(c))

  const startIdx = hasHeader ? 1 : 0
  const parsed: ParsedBuyingSheetRow[] = []

  for (let i = startIdx; i < lines.length; i++) {
    const cols = splitLine(lines[i]!)
    if (cols.length < 5) continue

    // Exact positional mapping of the 31-column buying sheet
    const orderDate = normalizeToIsoDate(cols[0] || '') || undefined
    const partyName = cols[1] || undefined
    const partyCode = cols[2] || undefined
    const receiving = cols[3] ? !/^(no|n|false|0)$/i.test(cols[3]) : true
    const receivingDate = normalizeToIsoDate(cols[4] || '') || undefined
    const invoiceNumber = cols[5] || undefined
    const hsnCode = (cols[6] || '62064000').replace(/\D/g, '') || '62064000'
    const invoiceDate = normalizeToIsoDate(cols[7] || '') || undefined
    const purchaseItemCode = cols[8] || `ITEM-${i}`
    const serialNumber = cols[9] || String(i)
    // cols[10] is optional blank spacer column in sheet
    const article = cols[11] || 'GARMENT'
    const color = cols[12] || ''
    const size = (cols[13] || 'M').toUpperCase()
    const basePrice = parsePercentOrNumber(cols[14], 0)
    const discountPercent = parsePercentOrNumber(cols[15], 0)
    const transportCost = parsePercentOrNumber(cols[17], 0)
    const cgstPercent = parsePercentOrNumber(cols[18], 0)
    const igstPercent = parsePercentOrNumber(cols[19], cgstPercent > 0 ? 0 : 5)
    const marginPercent = parsePercentOrNumber(cols[21], 70)
    const calc = computeBuyingCosting({
      basePrice,
      discountPercent,
      transportCost,
      cgstPercent,
      igstPercent,
      marginPercent,
    })
    const finalMrp = parsePercentOrNumber(cols[23], calc.suggestedMrp) || calc.suggestedMrp
    const barcode = cols[26] || ''

    parsed.push({
      orderDate,
      partyName,
      partyCode,
      receiving,
      receivingDate,
      invoiceNumber,
      hsnCode,
      invoiceDate,
      purchaseItemCode,
      serialNumber,
      article,
      color,
      size,
      basePrice,
      discountPercent,
      transportCost,
      cgstPercent,
      igstPercent,
      marginPercent,
      finalMrp,
      barcode,
      quantity: 1,
    })
  }

  return parsed
}
