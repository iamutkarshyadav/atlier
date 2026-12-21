import type { EkartShipmentRequest, EkartShipmentResult } from '../types'

/**
 * Ekart Logistics live API adapter (server-only).
 * Required env vars in apps/admin/.env.local when COURIER_TEST_MODE=false:
 *   - EKART_API_BASE_URL   (e.g. your Ekart merchant endpoint)
 *   - EKART_API_KEY        (Bearer token / API key)
 *   - EKART_CLIENT_ID      (optional merchant/client identifier)
 */
export async function bookEkartShipmentLive(
  req: EkartShipmentRequest
): Promise<EkartShipmentResult> {
  const baseUrl = process.env.EKART_API_BASE_URL?.trim().replace(/\/+$/, '')
  const apiKey = process.env.EKART_API_KEY?.trim()
  const clientId = process.env.EKART_CLIENT_ID?.trim()

  if (!baseUrl || !apiKey) {
    throw new Error(
      'Ekart API credentials are missing. Add EKART_API_BASE_URL and EKART_API_KEY to apps/admin/.env.local, or keep COURIER_TEST_MODE=true.'
    )
  }

  const endpoint = `${baseUrl}/v2/shipments/create`
  const payload = {
    client_name: clientId || 'MAISON_TG',
    goods_category: 'ESSENTIAL',
    services: [
      {
        service_code: req.codAmount && req.codAmount > 0 ? 'COD' : 'PPD',
        service_details: [
          {
            service_leg: 'FORWARD',
            service_data: {
              service_types: [{ name: 'regional_handover', value: 'true' }],
              vendor_name: 'Maison TG',
              amount_to_collect: Number(req.codAmount || 0),
              dispatch_date: new Date().toISOString(),
              source: {
                address: {
                  pincode: req.originPincode || '560001',
                },
              },
              destination: {
                name: req.customerName || 'Customer',
                phone: req.customerPhone || '',
                address: {
                  address_line1: req.shippingAddress || 'Address on file',
                  pincode: req.pincode || '560001',
                  city: req.city || '',
                  state: req.state || '',
                },
              },
            },
            shipment: {
              client_reference_id: req.orderNumber || req.orderId,
              tracking_id: `EKT${req.orderNumber.replace(/[^A-Z0-9]/gi, '').slice(-10)}`,
              shipment_value: Number(req.declaredValue || 0),
              shipment_dimensions: {
                weight: { value: Math.max(100, Number(req.weightGrams || 500)) },
              },
            },
          },
        ],
      },
    ],
  }

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
      ...(clientId ? { HTTP_X_MERCHANT_CODE: clientId } : {}),
    },
    body: JSON.stringify(payload),
  })

  const json = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw new Error(
      `Ekart API error (${res.status}): ${json?.message || json?.error || 'Shipment creation failed'}`
    )
  }

  const awbCode =
    json?.response?.[0]?.tracking_id ||
    json?.tracking_id ||
    json?.awb_code ||
    `EKART-${req.orderNumber}`

  return {
    provider: 'ekart',
    carrierName: 'Ekart Logistics',
    awbCode: String(awbCode),
    trackingUrl: `https://ekartlogistics.com/shipmenttrack/${encodeURIComponent(String(awbCode))}`,
    pickupScheduledFor: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
    labelHint: 'Ekart shipment created and queued for pickup.',
    testMode: false,
  }
}
