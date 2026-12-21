import type {
  CourierRuntimeStatus,
  EkartShipmentRequest,
  EkartShipmentResult,
} from './types'
import { bookEkartShipmentMock } from './providers/mock'
import { bookEkartShipmentLive } from './providers/ekart'

export function getCourierRuntimeStatus(): CourierRuntimeStatus {
  const testMode =
    process.env.COURIER_TEST_MODE === undefined
      ? true
      : process.env.COURIER_TEST_MODE.toLowerCase() !== 'false'

  const ekartConfigured = Boolean(
    process.env.EKART_API_BASE_URL?.trim() && process.env.EKART_API_KEY?.trim()
  )

  return {
    testMode,
    provider: testMode ? 'mock' : 'ekart',
    ekartConfigured,
    autoAssignHub: true,
    autoBookEkartOnRoute: true,
  }
}

export async function bookEkartShipment(
  req: EkartShipmentRequest
): Promise<EkartShipmentResult> {
  const status = getCourierRuntimeStatus()
  if (status.testMode || !status.ekartConfigured) {
    return bookEkartShipmentMock(req)
  }
  return bookEkartShipmentLive(req)
}
