import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import {
  deriveDateFormat,
  deriveInvoiceFormat,
  deriveProductCodePd,
  formatMrpHangtagLabel,
  recordVendorInboundReceipt,
  type InboundLineItemPayload,
} from '@repo/supabase/utils'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { withIdempotency } from '@/lib/idempotency'
import { triggerStorefrontRevalidation } from '@/lib/revalidate'
import {
  deriveTaxRegime,
  resolveGstEntityForLocation,
  verifySupplierIrnForInbound,
  writePurchaseTaxInvoiceFromReceipt,
  type PurchaseTaxLineInput,
} from '@/lib/gstBridge'
import { optionalUuidSchema, parseJsonBody, uuidSchema } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const NON_PUTAWAY_ZONES = new Set([
  'quarantine',
  'damaged_quarantine',
  'courier_transit',
  'fitting_room_quarantine',
])

const inboundItemSchema = z.object({
  sku: z.string().trim().min(1, 'SKU is required').max(100),
  vendor_sku: z.string().trim().max(100).optional().nullable(),
  title: z.string().trim().max(255).optional().nullable(),
  size: z.string().trim().max(50).optional().nullable(),
  color: z.string().trim().max(100).optional().nullable(),
  quantity: z.coerce.number().int().positive('Quantity must be > 0'),
  unit_cost: z.coerce.number().min(0, 'Unit cost cannot be negative'),
  hsn_code: z.string().trim().max(10).optional().nullable(),
  tax_rate_percent: z.coerce.number().min(0).max(100).optional().nullable(),
  target_shelf_id: optionalUuidSchema,
  material: z.string().trim().max(255).optional().nullable(),
  category_id: optionalUuidSchema,
  barcode: z.string().trim().max(100).optional().nullable(),
  serial_number: z.string().trim().max(40).optional().nullable(),
  article_code: z.string().trim().max(40).optional().nullable(),
  base_price: z.coerce.number().min(0).optional().nullable(),
  discount_percent: z.coerce.number().min(0).max(100).optional().nullable(),
  purchase_price: z.coerce.number().min(0).optional().nullable(),
  transportation_cost: z.coerce.number().min(0).optional().nullable(),
  cgst_percent: z.coerce.number().min(0).max(100).optional().nullable(),
  igst_percent: z.coerce.number().min(0).max(100).optional().nullable(),
  final_pp: z.coerce.number().min(0).optional().nullable(),
  margin_percent: z.coerce.number().min(0).max(500).optional().nullable(),
  suggested_mrp: z.coerce.number().min(0).optional().nullable(),
  final_mrp: z.coerce.number().min(0).optional().nullable(),
  barcode_pd: z.string().trim().max(64).optional().nullable(),
  product_code_pd: z.string().trim().max(120).optional().nullable(),
  mrp_design: z.string().trim().max(20).optional().nullable(),
  mrp_final_label: z.string().trim().max(40).optional().nullable(),
})

const createInboundSchema = z.object({
  supplierId: uuidSchema,
  locationId: uuidSchema,
  defaultShelfId: optionalUuidSchema,
  supplierInvoiceNo: z.string().trim().max(100).optional().nullable(),
  supplierIrn: z.string().trim().max(128).optional().nullable(),
  incomingEwbNo: z.string().trim().max(32).optional().nullable(),
  notes: z.string().trim().max(1000).optional().nullable(),
  orderDate: z.string().trim().max(20).optional().nullable(),
  invoiceDate: z.string().trim().max(20).optional().nullable(),
  receivingDate: z.string().trim().max(20).optional().nullable(),
  isReceived: z.boolean().optional().default(true),
  transportationCost: z.coerce.number().min(0).optional().default(0),
  items: z.array(inboundItemSchema).min(1, 'Add at least one garment line item to commit inbound receipt.'),
})

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const { searchParams } = new URL(req.url)
    const supplierId = searchParams.get('supplierId')?.trim() || ''
    const locationId = searchParams.get('locationId')?.trim() || ''

    const supabase = createServiceRoleClient()

    let shipmentsQuery = supabase
      .from('inbound_shipments')
      .select(`
        *,
        supplier:suppliers(id, name, vendor_code, gstin),
        location:locations(id, code, name),
        items:inbound_shipment_items(
          *,
          product:products(id, title, price, compare_at_price, is_published, is_archived, image_url, category),
          variant:product_variants(id, sku, vendor_sku, size, cost_price, barcode, stock),
          target_shelf:shelves(id, coordinate, barcode)
        )
      `)
      .neq('status', 'draft')
      .order('received_at', { ascending: false })
      .limit(100)

    if (supplierId) shipmentsQuery = shipmentsQuery.eq('supplier_id', supplierId)
    if (locationId) shipmentsQuery = shipmentsQuery.eq('location_id', locationId)

    const [shipmentsRes, suppliersRes, locsRes, shelvesRes, zonesRes, variantsRes] =
      await Promise.all([
        shipmentsQuery,
        supabase.from('suppliers').select('*').eq('is_active', true).order('name', { ascending: true }),
        supabase.from('locations').select('*').eq('is_active', true).order('online_fulfillment_priority', { ascending: true }),
        supabase
          .from('shelves')
          .select('id, location_id, zone_id, coordinate, barcode, max_unit_capacity, is_active')
          .eq('is_active', true)
          .order('coordinate', { ascending: true }),
        supabase.from('location_zones').select('*'),
        supabase
          .from('product_variants')
          .select('id, product_id, sku, vendor_sku, size, cost_price, hsn_code, stock, product:products(id, title, supplier_id, is_published, material)')
          .order('sku', { ascending: true })
          .limit(500),
      ])

    const zoneMetaById = new Map<string, { name: string; type: string }>()
    for (const z of (zonesRes.data || []) as Array<Record<string, any>>) {
      zoneMetaById.set(z.id, {
        name: String(z.name || 'Bulk Storage'),
        type: String(z.type || z.zone_type || 'bulk_storage'),
      })
    }

    const sellableShelves = (shelvesRes.data || [])
      .map((sh) => {
        const meta = zoneMetaById.get(sh.zone_id) || { name: 'Bulk Storage', type: 'bulk_storage' }
        return { ...sh, zone_name: meta.name, zone_type: meta.type }
      })
      .filter((sh) => !NON_PUTAWAY_ZONES.has(sh.zone_type))

    if (shipmentsRes.error) {
      return NextResponse.json(
        { success: false, error: shipmentsRes.error.message },
        { status: 400 }
      )
    }

    return NextResponse.json({
      success: true,
      shipments: shipmentsRes.data || [],
      suppliers: suppliersRes.data || [],
      locations: locsRes.data || [],
      shelves: sellableShelves,
      catalogVariants: variantsRes.data || [],
    })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to load inbound workspace data' },
      { status: 500 }
    )
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, createInboundSchema)
    if (!parsed.ok) return parsed.response

    const {
      supplierId,
      locationId,
      defaultShelfId,
      supplierInvoiceNo,
      supplierIrn,
      incomingEwbNo,
      notes,
      orderDate,
      invoiceDate,
      receivingDate,
      isReceived,
      transportationCost,
      items,
    } = parsed.data

    const supabase = createServiceRoleClient()

    return withIdempotency(
      supabase,
      req,
      '/api/admin/inbound',
      auth.staff.userId,
      async () => {
        const { data: supRow } = await (supabase as any)
          .from('suppliers')
          .select('vendor_code, gstin, state_code, einvoice_enabled, msme_category, gst_status')
          .eq('id', supplierId)
          .maybeSingle()

        const partyCode = supRow?.vendor_code || 'SUP'
        const invFormat = deriveInvoiceFormat(supplierInvoiceNo || '')
        const dtFormat = deriveDateFormat(invoiceDate || '')

        // Resolve hub GST entity and verify supplier IRN (Fix #3: format check always, live check only if creds exist)
        const { locationGstin, locationStateCode, entity } = await resolveGstEntityForLocation(
          supabase,
          locationId
        )
        const irnCheck = await verifySupplierIrnForInbound({
          supplierEinvoiceEnabled: Boolean(supRow?.einvoice_enabled),
          supplierIrn: supplierIrn || null,
          entity,
          userId: auth.staff.userId,
        })
        if (!irnCheck.ok) {
          return NextResponse.json(
            { success: false, error: irnCheck.error || 'Invalid supplier IRN format' },
            { status: 400 }
          )
        }

        const effectiveTaxRegime = deriveTaxRegime(
          supRow?.state_code || (supRow?.gstin ? String(supRow.gstin).slice(0, 2) : null),
          locationStateCode
        )

        const enrichedItems = await Promise.all(
          items.map(async (it, idx) => {
            let pdBarcode = it.barcode_pd?.trim() || it.barcode?.trim() || ''
            if (!pdBarcode) {
              let seqCode: string | null = null
              try {
                const rpcRes = await (supabase as any).rpc('next_pd_barcode')
                if (!rpcRes?.error && rpcRes?.data) {
                  seqCode = String(rpcRes.data)
                }
              } catch {
                seqCode = null
              }
              pdBarcode = seqCode || `PD${String(Date.now()).slice(-4)}${idx}`
            }
            const serial = (it.serial_number || String(idx + 1)).trim()
            const size = (it.size || 'OS').trim().toUpperCase()
            const productCodePd =
              it.product_code_pd?.trim() ||
              deriveProductCodePd({
                partyCode,
                invoiceFormat: invFormat,
                dateFormat: dtFormat,
                serialNumber: serial,
                size,
              })
            const finalMrp = Number(it.final_mrp ?? 0)
            const mrpDesign = it.mrp_design?.trim() || 'MRP-'
            const mrpFinalLabel =
              it.mrp_final_label?.trim() || (finalMrp > 0 ? formatMrpHangtagLabel(finalMrp, mrpDesign, '/-') : null)

            return {
              raw: it,
              pdBarcode,
              serial,
              productCodePd,
              finalMrp,
              mrpDesign,
              mrpFinalLabel,
            }
          })
        )

        const cleanItems: InboundLineItemPayload[] = enrichedItems.map(({ raw: it, pdBarcode }) => ({
          sku: it.sku.trim().toUpperCase(),
          vendor_sku: it.vendor_sku ? it.vendor_sku.trim() : undefined,
          title: (it.title || it.article_code || it.sku).trim(),
          size: (it.size || 'OS').trim(),
          color: it.color ? it.color.trim() : undefined,
          quantity: it.quantity,
          unit_cost: Number(it.final_pp ?? it.unit_cost ?? 0),
          hsn_code: it.hsn_code ? it.hsn_code.trim() : '62064000',
          tax_rate_percent:
            it.tax_rate_percent !== null && it.tax_rate_percent !== undefined
              ? it.tax_rate_percent
              : (Number(it.cgst_percent ?? 0) + Number(it.igst_percent ?? 0)) || 5,
          target_shelf_id: it.target_shelf_id || defaultShelfId || null,
          material: it.material ? it.material.trim() : undefined,
          category_id: it.category_id || null,
          barcode: pdBarcode,
        }))

        const result = await recordVendorInboundReceipt(supabase, {
          supplierId,
          locationId,
          defaultShelfId: defaultShelfId || null,
          supplierInvoiceNo: supplierInvoiceNo || null,
          notes: notes || null,
          operatorId: auth.staff.userId || null,
          items: cleanItems,
        })

        if (!result.success) {
          return NextResponse.json(
            { success: false, error: result.error || 'Failed to record inbound receipt' },
            { status: 400 }
          )
        }

        // Persist extended buying-sheet metadata onto shipment, items, and variants
        if (result.shipmentId) {
          await (supabase as any)
            .from('inbound_shipments')
            .update({
              order_date: orderDate || null,
              invoice_date: invoiceDate || null,
              receiving_date: receivingDate || null,
              is_received: isReceived,
              transportation_cost: transportationCost,
              invoice_format: invFormat,
              date_format: dtFormat,
            })
            .eq('id', result.shipmentId)

          for (const entry of enrichedItems) {
            const it = entry.raw
            await (supabase as any)
              .from('inbound_shipment_items')
              .update({
                serial_number: entry.serial,
                article_code: it.article_code || null,
                color: it.color || null,
                base_price: it.base_price ?? it.unit_cost,
                discount_percent: it.discount_percent ?? 0,
                purchase_price: it.purchase_price ?? it.unit_cost,
                transportation_cost: it.transportation_cost ?? 0,
                cgst_percent: it.cgst_percent ?? 0,
                igst_percent: it.igst_percent ?? 5,
                final_pp: it.final_pp ?? it.unit_cost,
                margin_percent: it.margin_percent ?? 70,
                suggested_mrp: it.suggested_mrp ?? entry.finalMrp,
                final_mrp: entry.finalMrp || null,
                barcode_pd: entry.pdBarcode,
                product_code_pd: entry.productCodePd,
                mrp_design: entry.mrpDesign,
                mrp_final_label: entry.mrpFinalLabel,
              })
              .eq('shipment_id', result.shipmentId)
              .eq('sku', it.sku.trim().toUpperCase())

            await (supabase as any)
              .from('product_variants')
              .update({
                article_code: it.article_code || null,
                serial_number: entry.serial,
                product_code_pd: entry.productCodePd,
                final_mrp: entry.finalMrp || null,
                margin_percent: it.margin_percent ?? 70,
                barcode: entry.pdBarcode,
              })
              .eq('sku', it.sku.trim().toUpperCase())
          }
        }

        // Persist purchase_tax_invoices + purchase_tax_lines when invoice number & GSTINs are available
        let purchaseTaxInvoiceId: string | null = null
        let taxBridgeWarning: string | null = irnCheck.note || null
        if (result.shipmentId && supplierInvoiceNo?.trim() && locationGstin && supRow?.gstin) {
          const taxLines: PurchaseTaxLineInput[] = enrichedItems.map(({ raw: it }) => {
            const qty = Math.max(1, Number(it.quantity) || 1)
            const taxablePerUnit = Number(it.purchase_price ?? it.base_price ?? it.unit_cost ?? 0)
            const taxable = Math.round(taxablePerUnit * qty * 100) / 100
            const rate =
              it.tax_rate_percent !== null && it.tax_rate_percent !== undefined
                ? Number(it.tax_rate_percent)
                : Number(it.cgst_percent ?? 0) + Number(it.igst_percent ?? 0) || 5
            const totalTax = Math.round(taxable * (rate / 100) * 100) / 100
            const isIntra = effectiveTaxRegime === 'cgst_sgst'
            const halfTax = Math.round((totalTax / 2) * 100) / 100
            return {
              sku: it.sku.trim().toUpperCase(),
              hsn_code: it.hsn_code || '62064000',
              qty_accepted: qty,
              qty_quarantined: 0,
              taxable_value: taxable,
              gst_rate: rate,
              igst: isIntra ? 0 : totalTax,
              cgst: isIntra ? halfTax : 0,
              sgst: isIntra ? Math.round((totalTax - halfTax) * 100) / 100 : 0,
            }
          })

          const bridgeRes = await writePurchaseTaxInvoiceFromReceipt(supabase as any, {
            supplierId,
            inboundShipmentId: result.shipmentId,
            grnRef: result.inboundNumber || null,
            entityGstin: locationGstin,
            supplierGstin: String(supRow.gstin),
            supplierInvNo: supplierInvoiceNo.trim(),
            supplierInvDate: invoiceDate || new Date().toISOString().slice(0, 10),
            supplierIrn: irnCheck.irn,
            irnVerificationStatus: irnCheck.status,
            itcEligibility: irnCheck.itcEligibility,
            incomingEwbNo: incomingEwbNo || null,
            msmeCategory: supRow?.msme_category || null,
            notes: notes || null,
            createdBy: auth.staff.userId || null,
            lines: taxLines,
          })

          if (bridgeRes.success && bridgeRes.purchaseTaxInvoiceId) {
            purchaseTaxInvoiceId = bridgeRes.purchaseTaxInvoiceId
          } else if (bridgeRes.error) {
            taxBridgeWarning = taxBridgeWarning
              ? `${taxBridgeWarning} · ${bridgeRes.error}`
              : bridgeRes.error
          }
        }

        await Promise.allSettled([
          triggerStorefrontRevalidation({ path: '/' }),
          triggerStorefrontRevalidation({ path: '/shop' }),
          triggerStorefrontRevalidation({ tag: 'products' }),
        ])

        return NextResponse.json(
          {
            success: true,
            shipmentId: result.shipmentId,
            inboundNumber: result.inboundNumber,
            totalUnits: result.totalUnits,
            totalCost: result.totalCost,
            newProductsCreated: result.newProductsCreated,
            createdProductIds: result.createdProductIds,
            purchaseTaxInvoiceId,
            irnVerificationStatus: irnCheck.status,
            itcEligibility: irnCheck.itcEligibility,
            effectiveTaxRegime,
            taxBridgeWarning,
          },
          { status: 201 }
        )
      }
    )
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Inbound receipt processing error' },
      { status: 500 }
    )
  }
}
