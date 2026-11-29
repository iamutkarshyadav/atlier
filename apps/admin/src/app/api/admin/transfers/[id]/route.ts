import { NextRequest, NextResponse } from 'next/server'
import { createServerSupabaseClient, createServiceRoleClient } from '@repo/supabase/server'
import {
  executeStockTransferLifecycle,
  validateTransferReceiveQuantities,
  type TransferDispatchLineInput,
  type TransferReceiveLineInput,
} from '@repo/supabase/utils'

export const dynamic = 'force-dynamic'

const AUTHORIZED_ROLES = ['admin', 'warehouse_manager', 'store_manager', 'pos_cashier']

async function resolveStaffContext() {
  const supabase = await createServerSupabaseClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return { authorized: false as const, userId: null }
  }

  const { data: profile } = await supabase
    .from('users')
    .select('role')
    .eq('id', user.id)
    .maybeSingle()

  const role = profile?.role || (user.app_metadata?.role as string | undefined)
  if (!role || !AUTHORIZED_ROLES.includes(role)) {
    return { authorized: false as const, userId: null }
  }

  return { authorized: true as const, userId: user.id }
}

export async function PATCH(
  req: NextRequest,
  context: { params: { id: string } }
) {
  try {
    const auth = await resolveStaffContext()
    if (!auth.authorized && process.env.NODE_ENV === 'production') {
      return NextResponse.json({ error: 'Unauthorized: Staff session required' }, { status: 401 })
    }

    const transferId = context.params?.id
    if (!transferId) {
      return NextResponse.json({ error: 'Transfer id is required' }, { status: 400 })
    }

    const body = await req.json()
    const { action, targetShelfId, notes, ewayBillNumber, items } = body as {
      action: 'dispatch' | 'receive' | 'cancel'
      targetShelfId?: string | null
      notes?: string | null
      ewayBillNumber?: string | null
      items?: Array<any>
    }

    if (!action || !['dispatch', 'receive', 'cancel'].includes(action)) {
      return NextResponse.json(
        { error: 'Invalid action. Expected dispatch, receive, or cancel.' },
        { status: 400 }
      )
    }

    const adminClient = createServiceRoleClient()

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
      operatorId: auth.userId || null,
      notes: notes || null,
      itemsPayload,
    })

    if (!res.success) {
      const isQuarantineMissing = res.error?.includes('QUARANTINE_SHELF_MISSING')
      const isBoundsErr = res.error?.includes('RECEIVE_EXCEEDS_SHIPPED')
      return NextResponse.json(
        { error: res.error || `Transfer ${action} failed` },
        { status: isBoundsErr ? 400 : isQuarantineMissing ? 422 : 422 }
      )
    }

    return NextResponse.json({
      success: true,
      status: res.status,
      result: res.data,
    })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Transfer update failed' },
      { status: 500 }
    )
  }
}
