export type ExceptionCategory =
  | 'bolt'
  | 'waves'
  | 'replenishment'
  | 'cycle_counts'
  | 'quarantine'
  | 'asn'
  | 'gst_retry'

export type ExceptionSeverity = 'critical' | 'warning'

export interface ExceptionItem {
  id: string
  category: ExceptionCategory
  severity: ExceptionSeverity
  title: string
  reference: string
  locationId: string | null
  locationCode: string | null
  ageMinutes: number
  slaLabel: string
  status: string
  reason: string
  href: string
  createdAt: string
  meta?: Record<string, string | number | boolean | null>
}

export interface ExceptionsSummary {
  total: number
  critical: number
  warning: number
  byCategory: Record<ExceptionCategory, number>
}

export const SLA_THRESHOLDS = {
  BOLT_WARN_MINUTES: 30,
  BOLT_CRITICAL_MINUTES: 45,
  WAVE_WARN_MINUTES: 60,
  WAVE_CRITICAL_MINUTES: 120,
  REPLENISHMENT_WARN_MINUTES: 120,
  REPLENISHMENT_CRITICAL_MINUTES: 360,
  CYCLE_COUNT_WARN_MINUTES: 180,
  CYCLE_COUNT_CRITICAL_MINUTES: 1440,
  QUARANTINE_WARN_DAYS: 2,
  QUARANTINE_CRITICAL_DAYS: 7,
  ASN_WARN_HOURS_PAST_ETA: 0,
  ASN_CRITICAL_HOURS_PAST_ETA: 24,
} as const

export const ALL_CATEGORIES: ExceptionCategory[] = [
  'bolt',
  'waves',
  'replenishment',
  'cycle_counts',
  'quarantine',
  'asn',
  'gst_retry',
]

export function minutesSince(iso?: string | null, nowMs: number = Date.now()): number {
  if (!iso) return 0
  const ts = new Date(iso).getTime()
  if (Number.isNaN(ts)) return 0
  return Math.max(0, Math.round((nowMs - ts) / 60000))
}

export function formatAgeLabel(ageMinutes: number): string {
  if (ageMinutes < 60) return `${ageMinutes}m`
  const hours = Math.floor(ageMinutes / 60)
  const mins = ageMinutes % 60
  if (hours < 24) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`
  const days = Math.floor(hours / 24)
  const remH = hours % 24
  return remH > 0 ? `${days}d ${remH}h` : `${days}d`
}

export function emptyExceptionsSummary(): ExceptionsSummary {
  return {
    total: 0,
    critical: 0,
    warning: 0,
    byCategory: {
      bolt: 0,
      waves: 0,
      replenishment: 0,
      cycle_counts: 0,
      quarantine: 0,
      asn: 0,
      gst_retry: 0,
    },
  }
}

export function summarizeExceptions(items: ExceptionItem[]): ExceptionsSummary {
  const summary = emptyExceptionsSummary()
  summary.total = items.length
  for (const item of items) {
    if (item.severity === 'critical') summary.critical += 1
    else summary.warning += 1
    summary.byCategory[item.category] = (summary.byCategory[item.category] || 0) + 1
  }
  return summary
}

export function sortExceptions(items: ExceptionItem[]): ExceptionItem[] {
  const sevRank: Record<ExceptionSeverity, number> = { critical: 0, warning: 1 }
  return [...items].sort((a, b) => {
    const d = sevRank[a.severity] - sevRank[b.severity]
    if (d !== 0) return d
    return b.ageMinutes - a.ageMinutes
  })
}

export function filterExceptions(
  items: ExceptionItem[],
  filters: {
    severity?: string | null
    category?: string | null
    locationId?: string | null
    search?: string | null
  }
): ExceptionItem[] {
  const sev = (filters.severity || 'all').toLowerCase()
  const cat = (filters.category || 'all').toLowerCase()
  const loc = (filters.locationId || '').trim()
  const q = (filters.search || '').trim().toLowerCase()

  return items.filter((item) => {
    if (sev === 'critical' && item.severity !== 'critical') return false
    if (sev === 'warning' && item.severity !== 'warning') return false
    if (cat !== 'all' && item.category !== cat) return false
    if (loc && item.locationId && item.locationId !== loc) return false
    if (q) {
      const hay = [
        item.reference,
        item.title,
        item.reason,
        item.status,
        item.locationCode,
        item.category,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      if (!hay.includes(q)) return false
    }
    return true
  })
}

export function evaluateBoltException(params: {
  id: string
  orderNumber: string
  status: string
  tryOnStatus?: string | null
  locationId: string | null
  locationCode: string | null
  anchorIso: string
  courierName?: string | null
  nowMs?: number
}): ExceptionItem | null {
  const ageMinutes = minutesSince(params.anchorIso, params.nowMs)
  if (ageMinutes < SLA_THRESHOLDS.BOLT_WARN_MINUTES) return null
  const isCritical = ageMinutes >= SLA_THRESHOLDS.BOLT_CRITICAL_MINUTES
  const over = ageMinutes - SLA_THRESHOLDS.BOLT_CRITICAL_MINUTES
  return {
    id: `bolt:${params.id}`,
    category: 'bolt',
    severity: isCritical ? 'critical' : 'warning',
    title: `Bolt 45m Try-On ${isCritical ? 'SLA Breached' : 'Nearing SLA'}`,
    reference: params.orderNumber,
    locationId: params.locationId,
    locationCode: params.locationCode,
    ageMinutes,
    slaLabel: isCritical ? `${over}m past 45m SLA` : `${SLA_THRESHOLDS.BOLT_CRITICAL_MINUTES - ageMinutes}m left`,
    status: String(params.tryOnStatus || params.status),
    reason: params.courierName
      ? `Assigned courier: ${params.courierName}`
      : 'No courier assigned yet',
    href: `/bolt`,
    createdAt: params.anchorIso,
  }
}

export function evaluateWaveException(params: {
  id: string
  waveNumber: string
  waveType: string
  status: string
  locationId: string | null
  locationCode: string | null
  anchorIso: string
  nowMs?: number
}): ExceptionItem | null {
  const ageMinutes = minutesSince(params.anchorIso, params.nowMs)
  const warnAt = params.waveType === 'bolt_sla' ? 20 : SLA_THRESHOLDS.WAVE_WARN_MINUTES
  const critAt = params.waveType === 'bolt_sla' ? 40 : SLA_THRESHOLDS.WAVE_CRITICAL_MINUTES
  if (ageMinutes < warnAt) return null
  const isCritical = ageMinutes >= critAt
  return {
    id: `waves:${params.id}`,
    category: 'waves',
    severity: isCritical ? 'critical' : 'warning',
    title: `Stalled Pick Wave (${params.waveType})`,
    reference: params.waveNumber,
    locationId: params.locationId,
    locationCode: params.locationCode,
    ageMinutes,
    slaLabel: `${formatAgeLabel(ageMinutes)} open`,
    status: params.status,
    reason: `Wave ${params.status} past ${isCritical ? critAt : warnAt}m threshold`,
    href: '/dispatch?tab=waves',
    createdAt: params.anchorIso,
  }
}

export function evaluateAsnException(params: {
  id: string
  reference: string
  asnStatus: string
  locationId: string | null
  locationCode: string | null
  expectedArrivalAt?: string | null
  createdAt: string
  nowMs?: number
}): ExceptionItem | null {
  const nowMs = params.nowMs ?? Date.now()
  if (params.expectedArrivalAt) {
    const etaMs = new Date(params.expectedArrivalAt).getTime()
    if (!Number.isNaN(etaMs)) {
      const hoursPast = (nowMs - etaMs) / 3600000
      if (hoursPast < SLA_THRESHOLDS.ASN_WARN_HOURS_PAST_ETA) return null
      const ageMinutes = Math.max(0, Math.round(hoursPast * 60))
      const isCritical = hoursPast >= SLA_THRESHOLDS.ASN_CRITICAL_HOURS_PAST_ETA
      return {
        id: `asn:${params.id}`,
        category: 'asn',
        severity: isCritical ? 'critical' : 'warning',
        title: `Late ASN (${params.asnStatus.replace(/_/g, ' ')})`,
        reference: params.reference,
        locationId: params.locationId,
        locationCode: params.locationCode,
        ageMinutes,
        slaLabel: `${formatAgeLabel(ageMinutes)} past ETA`,
        status: params.asnStatus,
        reason: `ETA ${params.expectedArrivalAt.slice(0, 10)} passed`,
        href: '/inbound?tab=asn',
        createdAt: params.createdAt,
      }
    }
  }
  const ageMinutes = minutesSince(params.createdAt, nowMs)
  if (ageMinutes < 24 * 60) return null
  return {
    id: `asn:${params.id}`,
    category: 'asn',
    severity: ageMinutes >= 72 * 60 ? 'critical' : 'warning',
    title: `Open ASN Pending Putaway`,
    reference: params.reference,
    locationId: params.locationId,
    locationCode: params.locationCode,
    ageMinutes,
    slaLabel: `${formatAgeLabel(ageMinutes)} open`,
    status: params.asnStatus,
    reason: `Stuck in ${params.asnStatus.replace(/_/g, ' ')} without ETA`,
    href: '/inbound?tab=asn',
    createdAt: params.createdAt,
  }
}

export const CATEGORY_LABELS: Record<ExceptionCategory, string> = {
  bolt: 'Bolt 45m SLA',
  waves: 'Pick Waves',
  replenishment: 'Replenishment',
  cycle_counts: 'Cycle Counts',
  quarantine: 'Quarantine',
  asn: 'Late ASNs',
  gst_retry: 'GST Cancel Retry',
}
