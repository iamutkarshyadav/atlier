import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '../types/database.types'

export interface WeightedAverageCostInput {
  existingOnHand: number
  existingCost: number
  incomingQty: number
  incomingCost: number
}

/**
 * Computes Weighted Average Cost (WAC) on restock:
 * ((existing_on_hand * old_cost) + (qty_received * unit_cost)) / (existing_on_hand + qty_received)
 */
export function calculateWeightedAverageCost({
  existingOnHand,
  existingCost,
  incomingQty,
  incomingCost,
}: WeightedAverageCostInput): number {
  const safeExistingQty = Math.max(0, Number(existingOnHand) || 0)
  const safeIncomingQty = Math.max(0, Number(incomingQty) || 0)
  const safeOldCost = Math.max(0, Number(existingCost) || 0)
  const safeNewCost = Math.max(0, Number(incomingCost) || 0)

  const denominator = safeExistingQty + safeIncomingQty
  if (denominator <= 0) return Number(safeNewCost.toFixed(2))

  const weighted = (safeExistingQty * safeOldCost + safeIncomingQty * safeNewCost) / denominator
  return Number(weighted.toFixed(2))
}

export interface PublishReadinessResult {
  ready: boolean
  reasons: string[]
}

/**
 * Normalizes a garment display title or manual slug into a clean URL-safe PDP slug.
 */
export function normalizeProductSlug(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 96)
}

/**
 * Validates that a garment meets all requirements before going live on the Storefront:
 * - Non-archived
 * - Category / Subcategory assigned (`category_id`)
 * - Retail selling price strictly > 0
 * - At least one valid studio image URL (media gallery or cover image_url)
 */
export function validateStorefrontPublishReadiness(product: {
  price?: number | null
  category_id?: string | null
  image_url?: string | null
  is_archived?: boolean | null
  media?: Array<{ url?: string | null }> | null
}): PublishReadinessResult {
  const reasons: string[] = []
  if (product.is_archived) {
    reasons.push('Garment is currently archived.')
  }
  if (!product.category_id || !String(product.category_id).trim()) {
    reasons.push('Assign a Category / Subcategory.')
  }
  const retailPrice = Number(product.price) || 0
  if (retailPrice <= 0) {
    reasons.push('Set a retail Selling Price > ₹0.')
  }
  const hasGalleryImage =
    Array.isArray(product.media) && product.media.some((m) => Boolean(m?.url && m.url.trim()))
  const hasPrimaryImage = Boolean(product.image_url && product.image_url.trim())
  if (!hasGalleryImage && !hasPrimaryImage) {
    reasons.push('Upload at least one editorial product image.')
  }

  return {
    ready: reasons.length === 0,
    reasons,
  }
}

export interface StorefrontPricingValidationResult {
  validMrp: boolean
  mrpError: string | null
  belowCost: boolean
  affectedSkus: string[]
  lowestMarginPercent: number | null
}

/**
 * Shared validation for Website Selling Price, MRP >= Selling Price constraint,
 * and WAC below-cost guard across base price and per-size `price_override`s.
 */
export function validateStorefrontPricingBounds(input: {
  price: number | null | undefined
  compareAtPrice?: number | null
  costPrice?: number | null
  variants?: Array<{
    sku?: string | null
    size?: string | null
    price_override?: number | null
    cost_price?: number | null
  }>
}): StorefrontPricingValidationResult {
  const basePrice = Number(input.price) || 0
  const fallbackCost = Math.max(0, Number(input.costPrice) || 0)

  const hasMrp =
    input.compareAtPrice !== null &&
    input.compareAtPrice !== undefined &&
    Number.isFinite(Number(input.compareAtPrice))
  const mrpValue = hasMrp ? Number(input.compareAtPrice) : null

  const validMrp = mrpValue === null || mrpValue >= basePrice
  const mrpError = validMrp
    ? null
    : `Listing Price / MRP (₹${mrpValue}) must be greater than or equal to Website Selling Price (₹${basePrice}).`

  const affectedSkus: string[] = []
  let lowestMargin: number | null = computeGrossMarginPercent(basePrice, fallbackCost)

  if (fallbackCost > 0 && basePrice > 0 && basePrice < fallbackCost) {
    affectedSkus.push('Base Price')
  }

  for (const v of input.variants || []) {
    const vCost =
      v.cost_price !== null && v.cost_price !== undefined
        ? Math.max(0, Number(v.cost_price))
        : fallbackCost
    const effectivePrice =
      v.price_override !== null &&
      v.price_override !== undefined &&
      Number.isFinite(Number(v.price_override))
        ? Number(v.price_override)
        : basePrice

    if (vCost > 0 && effectivePrice > 0 && effectivePrice < vCost) {
      affectedSkus.push(v.sku || v.size || 'Variant')
    }

    const m = computeGrossMarginPercent(effectivePrice, vCost)
    if (m !== null && (lowestMargin === null || m < lowestMargin)) {
      lowestMargin = m
    }
  }

  return {
    validMrp,
    mrpError,
    belowCost: affectedSkus.length > 0,
    affectedSkus: Array.from(new Set(affectedSkus)),
    lowestMarginPercent: lowestMargin,
  }
}

export function computeGrossMarginPercent(
  sellingPrice: number | null | undefined,
  costPrice: number | null | undefined
): number | null {
  const sell = Number(sellingPrice) || 0
  const cost = Number(costPrice) || 0
  if (sell <= 0) return null
  return Number((((sell - cost) / sell) * 100).toFixed(1))
}

export interface InboundLineItemPayload {
  sku: string
  vendor_sku?: string
  title: string
  size: string
  color?: string
  quantity: number
  unit_cost: number
  hsn_code?: string
  tax_rate_percent?: number
  target_shelf_id?: string | null
  material?: string
  category_id?: string | null
  barcode?: string
}

export interface ParsedInboundCsvResult {
  items: InboundLineItemPayload[]
  errors: string[]
}

export const INBOUND_CSV_TEMPLATE = [
  'sku,title,size,quantity,unit_cost,vendor_sku,hsn_code,tax_rate_percent,color,material',
  'VND-KURTA-IVR-M,Ivory Silk Structured Kurta,M,12,1850,VEND-881-M,6204,12,Ivory,Pure Mulberry Silk',
  'VND-KURTA-IVR-L,Ivory Silk Structured Kurta,L,18,1850,VEND-881-L,6204,12,Ivory,Pure Mulberry Silk',
].join('\n')

function splitCsvLine(line: string): string[] {
  const cells: string[] = []
  let current = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"'
        i += 1
      } else {
        inQuotes = !inQuotes
      }
    } else if (ch === ',' && !inQuotes) {
      cells.push(current.trim())
      current = ''
    } else {
      current += ch
    }
  }
  cells.push(current.trim())
  return cells
}

/**
 * Parse a bulk CSV vendor intake file (100+ SKUs supported) into validated InboundLineItemPayload entries.
 * Required columns: `sku`, `quantity`, `unit_cost` (`title` defaults to `sku` if omitted for existing restocks).
 */
export function parseInboundCsvRows(csvText: string): ParsedInboundCsvResult {
  const rawLines = csvText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)

  if (rawLines.length < 2) {
    return {
      items: [],
      errors: ['CSV must include a header row and at least one garment data row.'],
    }
  }

  const headers = splitCsvLine(rawLines[0]!).map((h) => h.toLowerCase().replace(/\s+/g, '_'))
  const idx = {
    sku: headers.indexOf('sku'),
    title: headers.indexOf('title'),
    size: headers.indexOf('size'),
    quantity: headers.indexOf('quantity'),
    unit_cost: headers.indexOf('unit_cost'),
    vendor_sku: headers.indexOf('vendor_sku'),
    hsn_code: headers.indexOf('hsn_code'),
    tax_rate_percent: headers.indexOf('tax_rate_percent'),
    color: headers.indexOf('color'),
    material: headers.indexOf('material'),
  }

  if (idx.sku === -1 || idx.quantity === -1 || idx.unit_cost === -1) {
    return {
      items: [],
      errors: ['CSV header must contain `sku`, `quantity`, and `unit_cost` columns.'],
    }
  }

  const items: InboundLineItemPayload[] = []
  const errors: string[] = []

  for (let r = 1; r < rawLines.length; r += 1) {
    const row = splitCsvLine(rawLines[r]!)
    const sku = (row[idx.sku] || '').trim().toUpperCase()
    const rawQty = Number(row[idx.quantity])
    const rawCost = Number(row[idx.unit_cost])

    if (!sku) {
      errors.push(`Row ${r + 1}: Missing SKU.`)
      continue
    }
    if (!Number.isFinite(rawQty) || rawQty <= 0) {
      errors.push(`Row ${r + 1} (${sku}): Quantity must be a positive number.`)
      continue
    }
    if (!Number.isFinite(rawCost) || rawCost < 0) {
      errors.push(`Row ${r + 1} (${sku}): Unit cost cannot be negative.`)
      continue
    }

    const title = (idx.title !== -1 ? row[idx.title] : '')?.trim() || sku
    const size = (idx.size !== -1 ? row[idx.size] : '')?.trim() || 'OS'
    const taxVal = idx.tax_rate_percent !== -1 ? Number(row[idx.tax_rate_percent]) : NaN

    items.push({
      sku,
      title,
      size,
      quantity: Math.floor(rawQty),
      unit_cost: Number(rawCost.toFixed(2)),
      vendor_sku: (idx.vendor_sku !== -1 ? row[idx.vendor_sku] : '')?.trim() || undefined,
      hsn_code: (idx.hsn_code !== -1 ? row[idx.hsn_code] : '')?.trim() || '610910',
      tax_rate_percent: Number.isFinite(taxVal) && taxVal >= 0 ? taxVal : 12,
      color: (idx.color !== -1 ? row[idx.color] : '')?.trim() || undefined,
      material: (idx.material !== -1 ? row[idx.material] : '')?.trim() || undefined,
    })
  }

  return { items, errors }
}

export async function recordVendorInboundReceipt(
  supabase: SupabaseClient<Database>,
  params: {
    supplierId: string
    locationId: string
    defaultShelfId?: string | null
    supplierInvoiceNo?: string | null
    notes?: string | null
    operatorId?: string | null
    items: InboundLineItemPayload[]
  }
): Promise<{
  success: boolean
  shipmentId?: string
  inboundNumber?: string
  totalUnits?: number
  totalCost?: number
  newProductsCreated?: number
  createdProductIds?: string[]
  error?: string
}> {
  try {
    const isUuid = (val: unknown): val is string =>
      typeof val === 'string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val)

    const { data, error } = await (supabase.rpc as any)('record_vendor_inbound_receipt', {
      p_supplier_id: params.supplierId,
      p_location_id: params.locationId,
      p_default_shelf_id: isUuid(params.defaultShelfId) ? params.defaultShelfId : null,
      p_supplier_invoice_no: params.supplierInvoiceNo || null,
      p_notes: params.notes || null,
      p_operator_id: isUuid(params.operatorId) ? params.operatorId : null,
      p_items: params.items,
    })

    if (error) {
      return { success: false, error: error.message }
    }

    return {
      success: true,
      shipmentId: data?.shipment_id,
      inboundNumber: data?.inbound_number,
      totalUnits: data?.total_units,
      totalCost: data?.total_cost,
      newProductsCreated: data?.new_products_created,
      createdProductIds: data?.created_product_ids || [],
    }
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || 'Failed to record vendor inbound receipt',
    }
  }
}
