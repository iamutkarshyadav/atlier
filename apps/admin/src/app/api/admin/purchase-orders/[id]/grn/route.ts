import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { receiveSplitGrnAndPutaway, type SplitItemReceivePayload } from '@repo/supabase/utils'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { withIdempotency } from '@/lib/idempotency'
import { triggerStorefrontRevalidation } from '@/lib/revalidate'
import {
  createDraftInwardDebitNote,
  deriveTaxRegime,
  resolveGstEntityForLocation,
  verifySupplierIrnForInbound,
  writePurchaseTaxInvoiceFromReceipt,
  type PurchaseTaxLineInput,
} from '@/lib/gstBridge'
import { optionalUuidSchema, parseJsonBody, UUID_REGEX, uuidSchema } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const destinationSchema = z.object({
  locationId: uuidSchema,
  shelfId: uuidSchema,
  qtyReceived: z.coerce.number().int().min(0).default(0),
  qtyRejected: z.coerce.number().int().min(0).default(0),
  rejectionNotes: z.string().trim().max(500).optional().nullable(),
})

const grnItemSchema = z.object({
  poItemId: optionalUuidSchema,
  variantId: uuidSchema,
  unitCost: z.coerce.number().min(0).optional(),
  rejectedQty: z.coerce.number().int().min(0).optional(),
  rejectionNotes: z.string().trim().max(500).optional().nullable(),
  destinations: z.array(destinationSchema).default([]),
})

const splitGrnBodySchema = z.object({
  challanNumber: z.string().trim().max(50).optional().nullable(),
  supplierInvoiceNo: z.string().trim().max(100).optional().nullable(),
  supplierInvoiceDate: z.string().trim().max(20).optional().nullable(),
  supplierIrn: z.string().trim().max(128).optional().nullable(),
  incomingEwbNo: z.string().trim().max(32).optional().nullable(),
  freightCost: z.coerce.number().min(0).optional().default(0),
  dutyCost: z.coerce.number().min(0).optional().default(0),
  otherLandedCost: z.coerce.number().min(0).optional().default(0),
  asnId: optionalUuidSchema,
  items: z.array(grnItemSchema).min(1, 'At least one GRN item is required'),
})

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> | { id: string } }
) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const resolvedParams = await Promise.resolve(context.params)
    const poId = resolvedParams?.id
    if (!poId || !UUID_REGEX.test(poId)) {
      return NextResponse.json({ success: false, error: 'Invalid Purchase Order ID' }, { status: 400 })
    }

    const parsed = await parseJsonBody(req, splitGrnBodySchema)
    if (!parsed.ok) return parsed.response

    const {
      challanNumber,
      supplierInvoiceNo,
      supplierInvoiceDate,
      supplierIrn,
      incomingEwbNo,
      freightCost,
      dutyCost,
      otherLandedCost,
      asnId,
      items,
    } = parsed.data
    const adminClient = createServiceRoleClient()

    return withIdempotency(
      adminClient,
      req,
      `/api/admin/purchase-orders/${poId}/grn`,
      auth.staff.userId,
      async () => {
        const { data: poRow, error: poErr } = await adminClient
          .from('purchase_orders')
          .select('id, supplier_id, destination_location_id')
          .eq('id', poId)
          .maybeSingle()

        if (poErr || !poRow) {
          return NextResponse.json(
            { success: false, error: 'Purchase Order not found' },
            { status: 404 }
          )
        }

        const { data: supRow } = await (adminClient as any)
          .from('suppliers')
          .select('id, gstin, state_code, einvoice_enabled, msme_category')
          .eq('id', poRow.supplier_id)
          .maybeSingle()

        const { locationGstin, locationStateCode, entity } = await resolveGstEntityForLocation(
          adminClient,
          poRow.destination_location_id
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

        // Resolve quarantine shelf at PO destination if any item carries top-level rejectedQty without destination entry
        let defaultDestShelfId: string | null = null
        if (items.some((it) => (it.rejectedQty || 0) > 0 && it.destinations.every((d) => d.qtyRejected === 0))) {
          const { data: qrnShelf } = await adminClient
            .from('shelves')
            .select('id, location_zones!inner(type, zone_type)')
            .eq('location_id', poRow.destination_location_id)
            .eq('is_active', true)
            .limit(20)

          const match = (qrnShelf || []).find((s: any) => {
            const zt = String(s.location_zones?.type || s.location_zones?.zone_type || '')
            return zt === 'quarantine' || zt === 'damaged_quarantine'
          })
          defaultDestShelfId = match?.id || null
        }

        const splitsPayload: SplitItemReceivePayload[] = []
        for (const item of items) {
          const destinations = item.destinations
            .filter((d) => d.qtyReceived > 0 || d.qtyRejected > 0)
            .map((d) => ({
              location_id: d.locationId,
              shelf_id: d.shelfId,
              qty_accepted: d.qtyReceived,
              qty_rejected: d.qtyRejected,
              rejection_notes: d.rejectionNotes ?? undefined,
            }))

          const topRejected = item.rejectedQty || 0
          const alreadyRejected = destinations.reduce((s, d) => s + (d.qty_rejected || 0), 0)
          const remainingRejected = Math.max(0, topRejected - alreadyRejected)

          if (remainingRejected > 0) {
            if (destinations.length > 0 && destinations[0]) {
              destinations[0].qty_rejected += remainingRejected
              if (!destinations[0].rejection_notes && item.rejectionNotes) {
                destinations[0].rejection_notes = item.rejectionNotes
              }
            } else {
              if (!defaultDestShelfId) {
                return NextResponse.json(
                  {
                    success: false,
                    error: 'QUARANTINE_SHELF_MISSING: Location has no active quarantine shelf for rejected units',
                  },
                  { status: 422 }
                )
              }
              destinations.push({
                location_id: poRow.destination_location_id,
                shelf_id: defaultDestShelfId,
                qty_accepted: 0,
                qty_rejected: remainingRejected,
                rejection_notes: item.rejectionNotes ?? undefined,
              })
            }
          }

          if (destinations.length > 0) {
            splitsPayload.push({
              order_item_id: item.poItemId || undefined,
              variant_id: item.variantId,
              unit_cost: item.unitCost,
              destinations,
            })
          }
        }

        if (splitsPayload.length === 0) {
          return NextResponse.json(
            { success: false, error: 'At least one accepted or rejected quantity > 0 is required' },
            { status: 400 }
          )
        }

        const res = await receiveSplitGrnAndPutaway(adminClient, {
          poId,
          challanNumber: challanNumber || undefined,
          operatorId: auth.staff.userId || undefined,
          splits: splitsPayload,
          freightCost,
          dutyCost,
          otherLandedCost,
          asnId: asnId || null,
        })

        if (!res.success) {
          return NextResponse.json(
            { success: false, error: res.error || 'Failed to commit split GRN' },
            { status: 422 }
          )
        }

        // Bridge accepted quantities -> purchase_tax_invoices, rejected quantities -> draft inward_dbn
        let purchaseTaxInvoiceId: string | null = null
        const draftDebitNoteIds: string[] = []
        let taxBridgeWarning: string | null = irnCheck.note || null

        const effectiveInvNo = (supplierInvoiceNo || challanNumber || '').trim()
        const effectiveInvDate = supplierInvoiceDate || new Date().toISOString().slice(0, 10)
        const effectiveTaxRegime = deriveTaxRegime(
          supRow?.state_code || (supRow?.gstin ? String(supRow.gstin).slice(0, 2) : null),
          locationStateCode
        )

        if (effectiveInvNo && locationGstin && supRow?.gstin) {
          const variantIds = Array.from(new Set(splitsPayload.map((s) => s.variant_id)))
          const { data: variantRows } = await adminClient
            .from('product_variants')
            .select('id, sku, hsn_code')
            .in('id', variantIds)
          const variantMap = new Map<string, { sku: string; hsn_code: string }>()
          for (const v of variantRows || []) {
            variantMap.set(v.id, {
              sku: v.sku || '',
              hsn_code: v.hsn_code || '62064000',
            })
          }

          const { data: poItems } = await adminClient
            .from('purchase_order_items')
            .select('id, variant_id, tax_rate_percent, hsn_code, unit_cost')
            .eq('po_id', poId)
          const poItemMap = new Map<string, any>()
          for (const pi of poItems || []) {
            poItemMap.set(pi.id, pi)
            if (pi.variant_id && !poItemMap.has(`var:${pi.variant_id}`)) {
              poItemMap.set(`var:${pi.variant_id}`, pi)
            }
          }

          const isIntra = effectiveTaxRegime === 'cgst_sgst'
          const acceptedTaxLines: PurchaseTaxLineInput[] = []
          let rejectedTaxableSum = 0
          let rejectedIgstSum = 0
          let rejectedCgstSum = 0
          let rejectedSgstSum = 0
          const rejectedReasons: string[] = []

          for (const sp of splitsPayload) {
            const qtyAccepted = sp.destinations.reduce((s, d) => s + (d.qty_accepted || 0), 0)
            const qtyRejected = sp.destinations.reduce((s, d) => s + (d.qty_rejected || 0), 0)
            const poItem = (sp.order_item_id && poItemMap.get(sp.order_item_id)) || poItemMap.get(`var:${sp.variant_id}`)
            const vMeta = variantMap.get(sp.variant_id)
            const unitCost = Number(sp.unit_cost ?? poItem?.unit_cost ?? 0)
            const gstRate = Number(poItem?.tax_rate_percent ?? 12)
            const hsnCode = poItem?.hsn_code || vMeta?.hsn_code || '62064000'

            if (qtyAccepted > 0) {
              const taxable = Math.round(unitCost * qtyAccepted * 100) / 100
              const tax = Math.round(taxable * (gstRate / 100) * 100) / 100
              const half = Math.round((tax / 2) * 100) / 100
              acceptedTaxLines.push({
                variant_id: sp.variant_id,
                sku: vMeta?.sku || null,
                hsn_code: hsnCode,
                qty_accepted: qtyAccepted,
                qty_quarantined: qtyRejected,
                taxable_value: taxable,
                gst_rate: gstRate,
                igst: isIntra ? 0 : tax,
                cgst: isIntra ? half : 0,
                sgst: isIntra ? Math.round((tax - half) * 100) / 100 : 0,
              })
            }

            if (qtyRejected > 0) {
              const rejTaxable = Math.round(unitCost * qtyRejected * 100) / 100
              const rejTax = Math.round(rejTaxable * (gstRate / 100) * 100) / 100
              const rejHalf = Math.round((rejTax / 2) * 100) / 100
              rejectedTaxableSum += rejTaxable
              rejectedIgstSum += isIntra ? 0 : rejTax
              rejectedCgstSum += isIntra ? rejHalf : 0
              rejectedSgstSum += isIntra ? Math.round((rejTax - rejHalf) * 100) / 100 : 0
              const notesFromDest = sp.destinations.map((d) => d.rejection_notes).filter(Boolean)
              rejectedReasons.push(
                `${vMeta?.sku || sp.variant_id} x${qtyRejected}${notesFromDest.length ? ` (${notesFromDest.join(', ')})` : ''}`
              )
            }
          }

          if (acceptedTaxLines.length > 0) {
            const bridgeRes = await writePurchaseTaxInvoiceFromReceipt(adminClient as any, {
              supplierId: poRow.supplier_id,
              poId,
              grnRef: res.grnNumber || null,
              entityGstin: locationGstin,
              supplierGstin: String(supRow.gstin),
              supplierInvNo: effectiveInvNo,
              supplierInvDate: effectiveInvDate,
              supplierIrn: irnCheck.irn,
              irnVerificationStatus: irnCheck.status,
              itcEligibility: irnCheck.itcEligibility,
              incomingEwbNo: incomingEwbNo || null,
              msmeCategory: supRow?.msme_category || null,
              createdBy: auth.staff.userId || null,
              lines: acceptedTaxLines,
            })
            if (bridgeRes.success && bridgeRes.purchaseTaxInvoiceId) {
              purchaseTaxInvoiceId = bridgeRes.purchaseTaxInvoiceId
            } else if (bridgeRes.error) {
              taxBridgeWarning = taxBridgeWarning
                ? `${taxBridgeWarning} · ${bridgeRes.error}`
                : bridgeRes.error
            }
          }

          if (rejectedTaxableSum > 0) {
            const dbnRes = await createDraftInwardDebitNote(adminClient as any, {
              referencePurchaseInvoiceId: purchaseTaxInvoiceId,
              entityGstin: locationGstin,
              supplierGstin: String(supRow.gstin),
              noteDate: effectiveInvDate,
              reason: `GRN Quarantine Rejection: ${rejectedReasons.join('; ')}`,
              taxableValue: rejectedTaxableSum,
              igst: rejectedIgstSum,
              cgst: rejectedCgstSum,
              sgst: rejectedSgstSum,
              grnRef: res.grnNumber || null,
              createdBy: auth.staff.userId || null,
            })
            if (dbnRes.success && dbnRes.debitNoteId) {
              draftDebitNoteIds.push(dbnRes.debitNoteId)
            }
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
            grnId: res.grnId,
            grnNumber: res.grnNumber,
            totalAccepted: res.totalAccepted,
            totalRejected: res.totalRejected,
            totalLandedCost: res.totalLandedCost ?? 0,
            poStatus: res.poStatus,
            purchaseTaxInvoiceId,
            draftDebitNoteIds,
            irnVerificationStatus: irnCheck.status,
            itcEligibility: irnCheck.itcEligibility,
            taxBridgeWarning,
          },
          { status: 201 }
        )
      }
    )
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'GRN processing failed' },
      { status: 500 }
    )
  }
}
