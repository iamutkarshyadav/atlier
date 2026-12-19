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

        return NextResponse.json({
          success: true,
          status: res.status,
          result: res.data,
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
