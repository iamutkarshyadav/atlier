import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import {
  executeStockTransferLifecycle,
  validateTransferReceiveQuantities,
  type TransferDispatchLineInput,
  type TransferReceiveLineInput,
} from '@repo/supabase/utils'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { withIdempotency } from '@/lib/idempotency'
import { writePurchaseTaxInvoiceFromReceipt } from '@/lib/gstBridge'
import { computeExclusiveGstBreakdown } from '@/lib/gstOutwardUtils'
import { optionalUuidSchema, parseJsonBody, UUID_REGEX, uuidSchema } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const transferLineSchema = z.object({
  transfer_item_id: uuidSchema,
  source_shelf_id: optionalUuidSchema,
  destination_shelf_id: optionalUuidSchema,
  quantity_shipped: z.coerce.number().int().min(0).optional(),
  quantity_received: z.coerce.number().int().min(0).optional(),
  quantity_damaged: z.coerce.number().int().min(0).optional(),
  discrepancy_notes: z.string().trim().max(500).optional().nullable(),
})

const patchTransferSchema = z.object({
  action: z.enum(['dispatch', 'receive', 'cancel']),
  targetShelfId: optionalUuidSchema,
  notes: z.string().trim().max(500).optional().nullable(),
  ewayBillNumber: z.string().trim().max(50).optional().nullable(),
  items: z.array(transferLineSchema).optional().nullable(),
})

export async function PATCH(
  req: NextRequest,
  context: { params: { id: string } }
) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const transferId = context.params?.id
    if (!transferId || !UUID_REGEX.test(transferId)) {
      return NextResponse.json({ error: 'Valid Transfer ID is required' }, { status: 400 })
    }

    const parsed = await parseJsonBody(req, patchTransferSchema)
    if (!parsed.ok) return parsed.response

    const { action, targetShelfId, notes, ewayBillNumber, items } = parsed.data
    const adminClient = createServiceRoleClient()

    return withIdempotency(
      adminClient,
      req,
      `/api/admin/transfers/${transferId}`,
      auth.staff.userId,
      async () => {
        if (action === 'dispatch' && ewayBillNumber !== undefined) {
          await adminClient
            .from('stock_transfers')
            .update({
              eway_bill_number: ewayBillNumber ? String(ewayBillNumber).trim() : null,
              updated_at: new Date().toISOString(),
            })
            .eq('id', transferId)
        }

        if (action === 'receive' && Array.isArray(items) && items.length > 0) {
          const { data: transferItems } = await adminClient
            .from('stock_transfer_items')
            .select('id, quantity_shipped')
            .eq('transfer_id', transferId)

          const shippedById = new Map<string, number>(
            (transferItems || []).map((row) => [row.id, Number(row.quantity_shipped || 0)])
          )

          const normalizedForValidation: TransferReceiveLineInput[] = items.map((line) => ({
            transfer_item_id: line.transfer_item_id,
            destination_shelf_id: line.destination_shelf_id || targetShelfId || null,
            quantity_shipped:
              shippedById.get(line.transfer_item_id) ?? Number(line.quantity_shipped || 0),
            quantity_received: Number(line.quantity_received ?? 0),
            quantity_damaged: Number(line.quantity_damaged ?? 0),
            discrepancy_notes: line.discrepancy_notes || null,
          }))

          const validation = validateTransferReceiveQuantities(normalizedForValidation)
          if (!validation.valid) {
            return NextResponse.json({ error: validation.error }, { status: 400 })
          }
        }

        const itemsPayload =
          action === 'dispatch' && Array.isArray(items)
            ? (items.map((line) => ({
                transfer_item_id: line.transfer_item_id,
                source_shelf_id: line.source_shelf_id || null,
                quantity_shipped: line.quantity_shipped,
              })) as TransferDispatchLineInput[])
            : action === 'receive' && Array.isArray(items)
            ? items.map((line) => ({
                transfer_item_id: line.transfer_item_id,
                destination_shelf_id: line.destination_shelf_id || targetShelfId || null,
                quantity_received: Number(line.quantity_received ?? 0),
                quantity_damaged: Number(line.quantity_damaged ?? 0),
                discrepancy_notes: line.discrepancy_notes || null,
              }))
            : null

        const res = await executeStockTransferLifecycle(adminClient, {
          transferId,
          action,
          targetShelfId: targetShelfId || null,
          operatorId: auth.staff.userId || null,
          notes: notes || null,
          itemsPayload,
        })

        if (!res.success) {
          const isBoundsErr = res.error?.includes('RECEIVE_EXCEEDS_SHIPPED')
          return NextResponse.json(
            { error: res.error || `Transfer ${action} failed` },
            { status: isBoundsErr ? 400 : 422 }
          )
        }

        // Phase 4: Inter-state Stock Transfer GST compliance (Distinct Persons)
        let interStateTaxInvoiceId: string | null = null
        let interStateTransferDetected = false
        try {
          const { data: trf } = await adminClient
            .from('stock_transfers')
            .select(
              'id, transfer_number, source_location_id, destination_location_id, eway_bill_number, stock_transfer_items(variant_id, quantity_requested, quantity_shipped, quantity_received, variant:product_variants(sku, hsn_code, cost_price))'
            )
            .eq('id', transferId)
            .maybeSingle()

          if (trf?.source_location_id && trf?.destination_location_id) {
            const [{ data: srcLoc }, { data: dstLoc }] = await Promise.all([
              adminClient.from('locations').select('id, code, gstin, state_code').eq('id', trf.source_location_id).maybeSingle(),
              adminClient.from('locations').select('id, code, gstin, state_code').eq('id', trf.destination_location_id).maybeSingle(),
            ])

            const srcGstin = String(srcLoc?.gstin || '').trim().toUpperCase()
            const dstGstin = String(dstLoc?.gstin || '').trim().toUpperCase()
            interStateTransferDetected = Boolean(srcGstin && dstGstin && srcGstin !== dstGstin)

            if (interStateTransferDetected && action === 'receive') {
              const { data: selfSup } = await (adminClient as any)
                .from('suppliers')
                .select('id')
                .eq('gstin', srcGstin)
                .maybeSingle()

              if (selfSup?.id) {
                const lines = ((trf.stock_transfer_items || []) as any[])
                  .filter((it) => Number(it.quantity_received ?? it.quantity_shipped ?? 0) > 0)
                  .map((it) => {
                    const qty = Number(it.quantity_received ?? it.quantity_shipped ?? 0)
                    const unitCost = Number(it.variant?.cost_price || 0)
                    const { rate: gstRate, taxable, tax: igst } = computeExclusiveGstBreakdown(unitCost * qty, {
                      unitTaxable: unitCost,
                      quantity: qty,
                    })
                    return {
                      variant_id: it.variant_id,
                      sku: it.variant?.sku || null,
                      hsn_code: it.variant?.hsn_code || '62064000',
                      qty_accepted: qty,
                      qty_quarantined: 0,
                      taxable_value: taxable,
                      gst_rate: gstRate,
                      igst,
                      cgst: 0,
                      sgst: 0,
                    }
                  })

                if (lines.length > 0) {
                  const bridgeRes = await writePurchaseTaxInvoiceFromReceipt(adminClient as any, {
                    supplierId: selfSup.id,
                    grnRef: trf.transfer_number || `STO-${transferId.slice(0, 6)}`,
                    entityGstin: dstGstin,
                    supplierGstin: srcGstin,
                    supplierInvNo: `STO-${trf.transfer_number || transferId.slice(0, 8)}`,
                    supplierInvDate: new Date().toISOString().slice(0, 10),
                    irnVerificationStatus: 'not_required',
                    itcEligibility: 'eligible',
                    incomingEwbNo: trf.eway_bill_number || null,
                    createdBy: auth.staff.userId || null,
                    lines,
                  })
                  if (bridgeRes.success && bridgeRes.purchaseTaxInvoiceId) {
                    interStateTaxInvoiceId = bridgeRes.purchaseTaxInvoiceId
                  }
                }
              }
            }
          }
        } catch {
          // Non-fatal tax bridge note
        }

        return NextResponse.json({
          success: true,
          status: res.status,
          result: res.data,
          interStateTransferDetected,
          interStateTaxInvoiceId,
        })
      }
    )
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Transfer update failed' },
      { status: 500 }
    )
  }
}
