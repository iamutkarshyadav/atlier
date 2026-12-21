import assert from 'node:assert/strict'
import { evaluateOrderPipeline, selectBestFulfillmentLocation } from './pipeline'
import { bookEkartShipment, getCourierRuntimeStatus } from './router'

async function main() {
  // 1. Online pending order -> New / Unrouted -> Auto-Route & Ekart
  const pendingOnline = evaluateOrderPipeline({
    id: 'ord-1',
    order_number: 'ATL-1001',
    status: 'pending',
    delivery_mode: 'standard',
    order_items: [{ id: 'i1', quantity: 1, picked_quantity: 0, pick_status: 'pending' }],
  })
  assert.equal(pendingOnline.stage, 'new')
  assert.equal(pendingOnline.recommendedRoute, 'ekart_auto')
  assert.equal(pendingOnline.primaryAction, 'auto_route')

  // 2. Online processing & picked -> Pack & Ekart AWB -> book_ekart
  const pickedOnline = evaluateOrderPipeline({
    id: 'ord-2',
    order_number: 'ATL-1002',
    status: 'processing',
    delivery_mode: 'standard',
    order_items: [{ id: 'i2', quantity: 1, picked_quantity: 1, pick_status: 'picked' }],
  })
  assert.equal(pickedOnline.stage, 'pack_awb')
  assert.equal(pickedOnline.primaryAction, 'book_ekart')

  // 3. Offline POS order -> visible in pipeline as offline_complete
  const posOrd = evaluateOrderPipeline({
    id: 'ord-3',
    order_number: 'POS-2026-001',
    status: 'delivered',
  })
  assert.equal(posOrd.stage, 'offline_complete')
  assert.equal(posOrd.isOfflinePos, true)
  assert.equal(posOrd.needsAttention, false)

  // 4. Bolt try-on order -> routed to bolt_courier, never Ekart
  const boltOrd = evaluateOrderPipeline({
    id: 'ord-4',
    order_number: 'ATL-1004',
    status: 'pending',
    delivery_mode: 'try_on',
  })
  assert.equal(boltOrd.recommendedRoute, 'bolt_courier')
  assert.equal(boltOrd.isBolt, true)

  // 5. Auto hub selection prefers active warehouse with lowest priority
  const bestLoc = selectBestFulfillmentLocation(
    { id: 'ord-5' },
    [
      { id: 'b1', code: 'ST-01', type: 'boutique', is_active: true, online_fulfillment_priority: 5 },
      { id: 'w1', code: 'WH-01', type: 'warehouse', is_active: true, online_fulfillment_priority: 20 },
      { id: 'w2', code: 'WH-02', type: 'warehouse', is_active: false, online_fulfillment_priority: 1 },
    ]
  )
  assert.equal(bestLoc?.code, 'WH-01')

  // 6. Default courier runtime is safe COURIER_TEST_MODE=true + generates mock Ekart AWB
  const prev = process.env.COURIER_TEST_MODE
  delete process.env.COURIER_TEST_MODE
  const status = getCourierRuntimeStatus()
  assert.equal(status.testMode, true)
  const shipment = await bookEkartShipment({
    orderId: 'ord-6',
    orderNumber: 'ATL-1006',
    customerName: 'Test Guest',
  })
  assert.equal(shipment.testMode, true)
  assert.ok(shipment.awbCode.startsWith('EKART-TEST-'))
  if (prev !== undefined) process.env.COURIER_TEST_MODE = prev

  console.log('COURIER_PIPELINE_TESTS_PASS: 6/6')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
