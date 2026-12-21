import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { QUARANTINE_ZONE_TYPES } from '@repo/supabase/utils'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { isGstTestMode } from '@/lib/gstinapi'
import { parseJsonBody, UUID_REGEX } from '@/lib/validation'
import {
  evaluateAsnException,
  evaluateBoltException,
  evaluateWaveException,
  filterExceptions,
  formatAgeLabel,
  minutesSince,
  SLA_THRESHOLDS,
  sortExceptions,
  summarizeExceptions,
  type ExceptionItem,
} from '@/lib/exceptions'

export const dynamic = 'force-dynamic'

// Lightweight in-memory triage state (persists for the server process lifetime; never alters business ledgers)
const triageState = new Map<
  string,
  { action: 'acknowledge' | 'snooze'; by: string; at: string; snoozeUntil?: string | null; note?: string | null }
>()

const postExceptionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('acknowledge'),
    exceptionId: z.string().trim().min(1).max(200),
    note: z.string().trim().max(500).optional().nullable(),
  }),
  z.object({
    action: z.literal('snooze'),
    exceptionId: z.string().trim().min(1).max(200),
    snoozeMinutes: z.coerce.number().int().min(5).max(1440).default(60),
    note: z.string().trim().max(500).optional().nullable(),
  }),
  z.object({
    action: z.literal('retry_gst_cancel'),
    irn: z.string().trim().min(6).max(128),
  }),
])

export async function GET(req: NextRequest) {
  const auth = await requireAdminStaff()
  if (!auth.ok) return auth.response

  try {
    const { searchParams } = new URL(req.url)
    const rawLocationId = (searchParams.get('locationId') || '').trim()
    const locationId = rawLocationId && UUID_REGEX.test(rawLocationId) ? rawLocationId : null
    const severity = (searchParams.get('severity') || 'all').trim().toLowerCase()
    const category = (searchParams.get('category') || 'all').trim().toLowerCase()
    const search = (searchParams.get('search') || '').trim()
    const includeAck = searchParams.get('includeAck') === 'true'

    const supabase = createServiceRoleClient() as any
    const nowMs = Date.now()

    const [
      locsRes,
      boltRes,
      usersRes,
      wavesRes,
      replenishRes,
      cycleRes,
      zonesRes,
      shelvesRes,
      shelfInvRes,
      asnRes,
      gstRetryRes,
    ] = await Promise.all([
      supabase.from('locations').select('id, code, name'),
      supabase
        .from('orders')
        .select(
          'id, order_number, status, try_on_status, fulfillment_location_id, source_location_id, delivery_partner_id, created_at, dispatched_at'
        )
        .eq('delivery_mode', 'try_on')
        .in('status', ['pending', 'processing', 'out_for_delivery'])
        .limit(100),
      supabase.from('users').select('id, name, email, role'),
      supabase
        .from('pick_waves')
        .select('id, wave_number, wave_type, status, location_id, started_at, created_at')
        .in('status', ['open', 'in_progress'])
        .limit(100),
      supabase
        .from('replenishment_tasks')
        .select('id, location_id, variant_id, requested_qty, status, triggered_by, created_at')
        .in('status', ['pending', 'in_progress'])
        .limit(100),
      supabase
        .from('cycle_count_sessions')
        .select('id, count_number, count_type, status, location_id, submitted_at, created_at')
        .in('status', ['open', 'in_progress', 'pending_approval'])
        .limit(100),
      supabase.from('location_zones').select('id, type, zone_type'),
      supabase.from('shelves').select('id, zone_id, location_id, coordinate').eq('is_active', true),
      supabase
        .from('shelf_inventory')
        .select('id, shelf_id, variant_id, quantity, updated_at, created_at')
        .gt('quantity', 0)
        .limit(300),
      supabase
        .from('inbound_shipments')
        .select('id, inbound_number, asn_number, asn_status, location_id, expected_arrival_at, created_at')
        .in('asn_status', ['expected', 'dock_arrived', 'inspecting'])
        .limit(100),
      supabase
        .from('gst_einvoices')
        .select('id, order_id, seller_gstin, doc_no, irn, cancel_retry_pending, cancel_error, updated_at, created_at')
        .eq('cancel_retry_pending', true)
        .limit(100),
    ])

    const locCodeById = new Map<string, string>()
    for (const l of locsRes.data || []) {
      locCodeById.set(l.id, l.code || l.name || l.id.slice(0, 6))
    }

    const userNameById = new Map<string, string>()
    for (const u of usersRes.data || []) {
      userNameById.set(u.id, u.name || u.email || 'Courier')
    }

    const items: ExceptionItem[] = []

    // 1. Bolt 45-min Try-On SLA
    if (!boltRes.error) {
      for (const ord of boltRes.data || []) {
        if (ord.try_on_status === 'reconciled') continue
        const locId = ord.fulfillment_location_id || ord.source_location_id || null
        const exc = evaluateBoltException({
          id: ord.id,
          orderNumber: ord.order_number || `ORD-${ord.id.slice(0, 8).toUpperCase()}`,
          status: ord.status,
          tryOnStatus: ord.try_on_status,
          locationId: locId,
          locationCode: locId ? locCodeById.get(locId) || null : null,
          anchorIso: ord.dispatched_at || ord.created_at,
          courierName: ord.delivery_partner_id ? userNameById.get(ord.delivery_partner_id) || null : null,
          nowMs,
        })
        if (exc) items.push(exc)
      }
    }

    // 2. Stalled Pick Waves
    if (!wavesRes.error) {
      for (const w of wavesRes.data || []) {
        const exc = evaluateWaveException({
          id: w.id,
          waveNumber: w.wave_number || `WAVE-${w.id.slice(0, 6)}`,
          waveType: w.wave_type || 'batch',
          status: w.status,
          locationId: w.location_id || null,
          locationCode: w.location_id ? locCodeById.get(w.location_id) || null : null,
          anchorIso: w.started_at || w.created_at,
          nowMs,
        })
        if (exc) items.push(exc)
      }
    }

    // 3. Open Pick-Face Replenishment Tasks
    if (!replenishRes.error) {
      for (const t of replenishRes.data || []) {
        const ageMinutes = minutesSince(t.created_at, nowMs)
        const isCritical = ageMinutes >= SLA_THRESHOLDS.REPLENISHMENT_CRITICAL_MINUTES
        items.push({
          id: `replenishment:${t.id}`,
          category: 'replenishment',
          severity: isCritical ? 'critical' : 'warning',
          title: `Replenishment Task (${t.requested_qty} units)`,
          reference: `RPL-${t.id.slice(0, 6).toUpperCase()}`,
          locationId: t.location_id || null,
          locationCode: t.location_id ? locCodeById.get(t.location_id) || null : null,
          ageMinutes,
          slaLabel: `${formatAgeLabel(ageMinutes)} open`,
          status: t.status,
          reason: `Trigger: ${String(t.triggered_by || 'low_pick_face').replace(/_/g, ' ')}`,
          href: t.location_id ? `/locations/${t.location_id}/shelves` : '/locations',
          createdAt: t.created_at,
        })
      }
    }

    // 4. Pending Cycle Counts
    if (!cycleRes.error) {
      for (const c of cycleRes.data || []) {
        const anchor = c.submitted_at || c.created_at
        const ageMinutes = minutesSince(anchor, nowMs)
        const isApproval = c.status === 'pending_approval'
        const isCritical = isApproval || ageMinutes >= SLA_THRESHOLDS.CYCLE_COUNT_CRITICAL_MINUTES
        items.push({
          id: `cycle_counts:${c.id}`,
          category: 'cycle_counts',
          severity: isCritical ? 'critical' : 'warning',
          title: isApproval ? 'Cycle Count Variance Awaiting Approval' : `Open Cycle Count (${c.count_type})`,
          reference: c.count_number || `CC-${c.id.slice(0, 6).toUpperCase()}`,
          locationId: c.location_id || null,
          locationCode: c.location_id ? locCodeById.get(c.location_id) || null : null,
          ageMinutes,
          slaLabel: `${formatAgeLabel(ageMinutes)} waiting`,
          status: c.status,
          reason: isApproval ? 'Blind count submitted — supervisor approval required' : 'Count session not yet submitted',
          href: c.location_id ? `/locations/${c.location_id}/shelves` : '/locations',
          createdAt: anchor,
        })
      }
    }

    // 5. Aging Quarantine Stock
    if (!zonesRes.error && !shelvesRes.error && !shelfInvRes.error) {
      const zoneTypeById = new Map<string, string>()
      for (const z of zonesRes.data || []) {
        zoneTypeById.set(z.id, String(z.type || z.zone_type || ''))
      }
      const qShelfMeta = new Map<string, { locationId: string | null; coordinate: string }>()
      for (const sh of shelvesRes.data || []) {
        const zt = zoneTypeById.get(sh.zone_id) || ''
        if ((QUARANTINE_ZONE_TYPES as readonly string[]).includes(zt)) {
          qShelfMeta.set(sh.id, { locationId: sh.location_id || null, coordinate: sh.coordinate })
        }
      }
      for (const inv of shelfInvRes.data || []) {
        const meta = qShelfMeta.get(inv.shelf_id)
        if (!meta) continue
        const anchor = inv.updated_at || inv.created_at
        const ageMinutes = minutesSince(anchor, nowMs)
        const ageDays = ageMinutes / 1440
        const isCritical = ageDays >= SLA_THRESHOLDS.QUARANTINE_CRITICAL_DAYS
        items.push({
          id: `quarantine:${inv.id}`,
          category: 'quarantine',
          severity: isCritical ? 'critical' : 'warning',
          title: `Quarantine Hold (${inv.quantity} units)`,
          reference: meta.coordinate || `QRN-${inv.id.slice(0, 6).toUpperCase()}`,
          locationId: meta.locationId,
          locationCode: meta.locationId ? locCodeById.get(meta.locationId) || null : null,
          ageMinutes,
          slaLabel: `${formatAgeLabel(ageMinutes)} held`,
          status: isCritical ? 'aging_critical' : 'quarantined',
          reason: isCritical
            ? `Held ≥${SLA_THRESHOLDS.QUARANTINE_CRITICAL_DAYS}d — release or write off`
            : 'Pending QC disposition (release or shrinkage)',
          href: '/dispatch?tab=quarantine',
          createdAt: anchor,
        })
      }
    }

    // 6. Late ASNs
    if (!asnRes.error) {
      for (const sh of asnRes.data || []) {
        const exc = evaluateAsnException({
          id: sh.id,
          reference: sh.asn_number || sh.inbound_number || `ASN-${sh.id.slice(0, 6)}`,
          asnStatus: sh.asn_status,
          locationId: sh.location_id || null,
          locationCode: sh.location_id ? locCodeById.get(sh.location_id) || null : null,
          expectedArrivalAt: sh.expected_arrival_at,
          createdAt: sh.created_at,
          nowMs,
        })
        if (exc) items.push(exc)
      }
    }

    // 7. GST IRN Cancellation Retries
    if (!gstRetryRes.error) {
      for (const e of gstRetryRes.data || []) {
        const anchor = e.updated_at || e.created_at
        const ageMinutes = minutesSince(anchor, nowMs)
        items.push({
          id: `gst_retry:${e.id}`,
          category: 'gst_retry',
          severity: 'critical',
          title: `IRN Cancellation Retry Pending`,
          reference: e.doc_no || String(e.irn || '').slice(0, 14),
          locationId: null,
          locationCode: e.seller_gstin || null,
          ageMinutes,
          slaLabel: `${formatAgeLabel(ageMinutes)} pending`,
          status: 'cancel_retry_pending',
          reason: e.cancel_error || 'Previous IRP cancel attempt failed',
          href: '/gst',
          createdAt: anchor,
          meta: { irn: e.irn, sellerGstin: e.seller_gstin },
        })
      }
    }

    // Attach triage state & optionally hide acknowledged/snoozed items
    const withTriage = items
      .map((item) => {
        const t = triageState.get(item.id)
        const isSnoozedActive = Boolean(
          t?.action === 'snooze' && t.snoozeUntil && new Date(t.snoozeUntil).getTime() > nowMs
        )
        const isAcked = Boolean(t?.action === 'acknowledge')
        return {
          ...item,
          acknowledged: isAcked,
          snoozedUntil: isSnoozedActive ? t?.snoozeUntil || null : null,
          triageNote: t?.note || null,
        }
      })
      .filter((item) => includeAck || (!item.acknowledged && !item.snoozedUntil))

    const locationScoped = locationId
      ? filterExceptions(withTriage, { locationId })
      : withTriage

    const sortedAll = sortExceptions(locationScoped)
    const summary = summarizeExceptions(sortedAll)
    const filtered = filterExceptions(sortedAll, { severity, category, search })

    return NextResponse.json({
      success: true,
      testMode: isGstTestMode(),
      summary,
      items: filtered,
      updatedAt: new Date().toISOString(),
    })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to aggregate exceptions' },
      { status: 500 }
    )
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAdminStaff()
  if (!auth.ok) return auth.response

  const parsed = await parseJsonBody(req, postExceptionSchema)
  if (!parsed.ok) return parsed.response

  const body = parsed.data
  const now = new Date()

  if (body.action === 'acknowledge') {
    const entry = {
      action: 'acknowledge' as const,
      by: auth.staff.userId || 'staff',
      at: now.toISOString(),
      note: body.note || null,
    }
    triageState.set(body.exceptionId, entry)
    return NextResponse.json({ success: true, triage: entry })
  }

  if (body.action === 'snooze') {
    const snoozeUntil = new Date(now.getTime() + body.snoozeMinutes * 60000).toISOString()
    const entry = {
      action: 'snooze' as const,
      by: auth.staff.userId || 'staff',
      at: now.toISOString(),
      snoozeUntil,
      note: body.note || null,
    }
    triageState.set(body.exceptionId, entry)
    return NextResponse.json({ success: true, triage: entry })
  }

  // retry_gst_cancel — strictly guarded against live gstinapi.in calls
  if (!isGstTestMode()) {
    return NextResponse.json(
      {
        success: false,
        error:
          'OFFLINE_GUARD: Live gstinapi.in calls are disabled from the Exceptions Command queue. Open /gst → E-Invoice Workbench to execute live retries explicitly.',
      },
      { status: 409 }
    )
  }

  const supabase = createServiceRoleClient() as any
  const { error } = await supabase
    .from('gst_einvoices')
    .update({
      irn_status: 'cancelled',
      cancel_retry_pending: false,
      cancel_error: null,
      updated_at: now.toISOString(),
    })
    .eq('irn', body.irn)

  if (error) {
    return NextResponse.json({ success: false, error: error.message }, { status: 400 })
  }

  return NextResponse.json({
    success: true,
    testMode: true,
    message: `Simulated offline cancel retry for IRN ${body.irn.slice(0, 16)}… (GST_TEST_MODE=true).`,
  })
}
