export type CourierProviderId = 'ekart' | 'mock'

export type PipelineStage =
  | 'new'
  | 'pick'
  | 'pack_awb'
  | 'in_transit'
  | 'delivered'
  | 'offline_complete'
  | 'cancelled'

export type RecommendedRoute =
  | 'ekart_auto'
  | 'bolt_courier'
  | 'counter_handoff'
  | 'manual_review'

export interface EkartShipmentRequest {
  orderId: string
  orderNumber: string
  customerName: string
  customerPhone?: string | null
  shippingAddress?: string | null
  pincode?: string | null
  city?: string | null
  state?: string | null
  weightGrams?: number
  codAmount?: number
  declaredValue?: number
  originPincode?: string | null
  originLocationCode?: string | null
}

export interface EkartShipmentResult {
  provider: CourierProviderId
  carrierName: string
  awbCode: string
  trackingUrl: string
  pickupScheduledFor: string
  labelHint: string
  testMode: boolean
}

export interface CourierRuntimeStatus {
  testMode: boolean
  provider: CourierProviderId
  ekartConfigured: boolean
  autoAssignHub: boolean
  autoBookEkartOnRoute: boolean
}
