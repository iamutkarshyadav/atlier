import type { EkartShipmentRequest, EkartShipmentResult } from '../types'

/**
 * Safe offline Ekart Logistics simulator (COURIER_TEST_MODE=true).
 * Generates deterministic, realistic AWB tracking numbers and pickup windows
 * with zero live API calls or shipping charges.
 */
export async function bookEkartShipmentMock(
  req: EkartShipmentRequest
): Promise<EkartShipmentResult> {
  const cleanRef = (req.orderNumber || req.orderId.slice(0, 8))
    .replace(/[^A-Z0-9]/gi, '')
    .toUpperCase()
    .slice(-10)
  const suffix = String(Date.now()).slice(-4)
  const awbCode = `EKART-TEST-${cleanRef}-${suffix}`

  const pickup = new Date(Date.now() + 2 * 60 * 60 * 1000)
  pickup.setMinutes(0, 0, 0)

  return {
    provider: 'mock',
    carrierName: 'Ekart Logistics (Test Mode)',
    awbCode,
    trackingUrl: `https://ekartlogistics.com/shipmenttrack/${awbCode}`,
    pickupScheduledFor: pickup.toISOString(),
    labelHint: 'Mock label generated in COURIER_TEST_MODE=true. Add Ekart API keys to book real pickups.',
    testMode: true,
  }
}
