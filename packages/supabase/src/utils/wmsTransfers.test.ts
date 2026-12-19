import { describe, expect, it, vi } from 'vitest'
import {
  approveAndInwardReturnRequest,
  cancelOrderAndRestock,
  executeStockTransferLifecycle,
  releaseQuarantineStock,
  updateOrderStatus,
  validateTransferReceiveQuantities,
  writeOffQuarantineStock,
} from './index'

describe('validateTransferReceiveQuantities (Safeguard #1)', () => {
  it('accepts full receipt with zero damaged or lost units', () => {
    const res = validateTransferReceiveQuantities([
      {
        transfer_item_id: 'ti-1',
        quantity_shipped: 10,
        quantity_received: 10,
        quantity_damaged: 0,
      },
    ])

    expect(res.valid).toBe(true)
    expect(res.summary[0]).toEqual({
      transfer_item_id: 'ti-1',
      quantity_received: 10,
      quantity_damaged: 0,
      transit_loss: 0,
    })
  })

  it('computes explicit transit_loss when received + damaged < shipped', () => {
    const res = validateTransferReceiveQuantities([
      {
        transfer_item_id: 'ti-2',
        quantity_shipped: 12,
        quantity_received: 8,
        quantity_damaged: 2,
      },
    ])

    expect(res.valid).toBe(true)
    expect(res.summary[0]?.transit_loss).toBe(2)
  })

  it('rejects negative values or when received + damaged exceeds shipped', () => {
    const overflow = validateTransferReceiveQuantities([
      {
        transfer_item_id: 'ti-3',
        quantity_shipped: 5,
        quantity_received: 4,
        quantity_damaged: 2,
      },
    ])
    expect(overflow.valid).toBe(false)
    expect(overflow.error).toContain('exceeds shipped quantity')

    const negative = validateTransferReceiveQuantities([
      {
        transfer_item_id: 'ti-4',
        quantity_shipped: 5,
        quantity_received: -1,
        quantity_damaged: 0,
      },
    ])
    expect(negative.valid).toBe(false)
  })
})

describe('executeStockTransferLifecycle', () => {
  it('forwards p_items_payload for multi-item destination receipt & transit loss logging', async () => {
    const rpcMock = vi.fn(async () => ({
      data: { success: true, status: 'received', total_received: 7, total_damaged: 1, total_transit_loss: 2 },
      error: null,
    }))
    const client = { rpc: rpcMock } as any

    const payload = [
      {
        transfer_item_id: 'ti-1',
        destination_shelf_id: 'sh-dest-1',
        quantity_received: 7,
        quantity_damaged: 1,
        discrepancy_notes: '2 cartons short on seal',
      },
    ]

    const res = await executeStockTransferLifecycle(client, {
      transferId: 'trf-1',
      action: 'receive',
      operatorId: 'user-uuid-1',
      notes: 'Verified at Indiranagar boutique',
      itemsPayload: payload,
    })

    expect(res.success).toBe(true)
    expect(res.status).toBe('received')
    expect(res.data?.total_transit_loss).toBe(2)
    expect(rpcMock).toHaveBeenCalledWith('execute_stock_transfer_lifecycle', {
      p_transfer_id: 'trf-1',
      p_action: 'receive',
      p_target_shelf_id: null,
      p_operator_id: 'user-uuid-1',
      p_notes: 'Verified at Indiranagar boutique',
      p_items_payload: payload,
    })
  })
})

describe('approveAndInwardReturnRequest (Safeguard #4)', () => {
  it('surfaces exchange_out_of_stock without failing return inwarding', async () => {
    const rpcMock = vi.fn(async () => ({
      data: {
        success: true,
        status: 'approved',
        exchange_out_of_stock: true,
        fallback_action: 'refund_or_store_credit',
      },
      error: null,
    }))
    const client = { rpc: rpcMock } as any

    const res = await approveAndInwardReturnRequest(client, {
      returnRequestId: 'ret-1',
      action: 'inward_complete',
      qcCondition: 'accepted',
      operatorId: 'staff-1',
    })

    expect(res.success).toBe(true)
    expect(res.exchangeOutOfStock).toBe(true)
    expect(res.fallbackAction).toBe('refund_or_store_credit')
  })
})

describe('Quarantine Release & Write-Off RPC Wrappers', () => {
  it('calls release_quarantine_stock and returns updated variant stock', async () => {
    const rpcMock = vi.fn(async () => ({
      data: {
        success: true,
        action: 'release',
        quantity_released: 3,
        product_id: 'prod-1',
        new_variant_stock: 15,
      },
      error: null,
    }))
    const client = { rpc: rpcMock } as any

    const res = await releaseQuarantineStock(client, {
      locationId: 'loc-1',
      quarantineShelfId: 'sh-qrn',
      targetShelfId: 'sh-sell',
      variantId: 'var-1',
      quantity: 3,
      operatorId: 'staff-1',
      notes: 'Dry-cleaned & passed QC',
    })

    expect(res.success).toBe(true)
    expect(res.quantityReleased).toBe(3)
    expect(res.newVariantStock).toBe(15)
    expect(res.productId).toBe('prod-1')
  })

  it('calls write_off_quarantine_stock and returns written-off quantity', async () => {
    const rpcMock = vi.fn(async () => ({
      data: {
        success: true,
        action: 'write_off',
        quantity_written_off: 2,
      },
      error: null,
    }))
    const client = { rpc: rpcMock } as any

    const res = await writeOffQuarantineStock(client, {
      locationId: 'loc-1',
      quarantineShelfId: 'sh-qrn',
      variantId: 'var-1',
      quantity: 2,
      operatorId: 'staff-1',
      notes: 'Torn seam irreparable',
    })

    expect(res.success).toBe(true)
    expect(res.quantityWrittenOff).toBe(2)
  })
})

describe('Atomic Order Cancellation RPC Wrapper', () => {
  it('routes updateOrderStatus(..., cancelled) through cancel_order_and_restock RPC', async () => {
    const rpcMock = vi.fn(async () => ({
      data: {
        success: true,
        order_id: 'ord-1',
        status: 'cancelled',
        restocked_picked_units: 2,
        released_reserved_units: 1,
      },
      error: null,
    }))
    const client = { rpc: rpcMock } as any

    const res = await updateOrderStatus(client, 'ord-1', 'cancelled', 'Patron requested cancel')

    expect(res.success).toBe(true)
    expect(rpcMock).toHaveBeenCalledWith('cancel_order_and_restock', {
      p_order_id: 'ord-1',
      p_operator_id: null,
      p_reason: 'Patron requested cancel',
    })
  })

  it('forwards valid UUID operatorId in cancelOrderAndRestock and strips non-UUID strings', async () => {
    const rpcMock = vi.fn(async () => ({
      data: {
        success: true,
        restocked_picked_units: 0,
        released_reserved_units: 3,
      },
      error: null,
    }))
    const client = { rpc: rpcMock } as any

    const validUuid = '11111111-1111-4111-8111-111111111111'
    const res1 = await cancelOrderAndRestock(client, {
      orderId: 'ord-2',
      operatorId: validUuid,
      reason: 'Timeout',
    })
    expect(res1.success).toBe(true)
    expect(res1.releasedReservedUnits).toBe(3)
    expect(rpcMock).toHaveBeenLastCalledWith('cancel_order_and_restock', {
      p_order_id: 'ord-2',
      p_operator_id: validUuid,
      p_reason: 'Timeout',
    })

    await cancelOrderAndRestock(client, {
      orderId: 'ord-3',
      operatorId: 'not-a-uuid',
    })
    expect(rpcMock).toHaveBeenLastCalledWith('cancel_order_and_restock', {
      p_order_id: 'ord-3',
      p_operator_id: null,
      p_reason: 'Order cancelled',
    })
  })
})
