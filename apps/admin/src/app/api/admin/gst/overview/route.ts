import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { requireAdminStaff } from '@/lib/adminAuth'
import { gstinApiRequest, hasGstinApiKey, isGstTestMode } from '@/lib/gstinapi'
import {
  computeInclusiveGstBreakdown,
  orderBelongsToLocationSet,
  resolveLocationIdsForGstin,
} from '@/lib/gstOutwardUtils'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const auth = await requireAdminStaff()
  if (!auth.ok) return auth.response

  try {
    const requestedGstin = (new URL(req.url).searchParams.get('gstin') || '').trim().toUpperCase()
    const supabase = createServiceRoleClient() as any
    const apiKeyConfigured = hasGstinApiKey()
    const testMode = isGstTestMode()

    const [entitiesRes, logsRes] = await Promise.all([
      supabase
        .from('gst_entities')
        .select('id, gstin, legal_name, trade_name, state_code, gst_username, connection_status, connected_at, expires_at, is_primary, encrypted_ewb_creds, encrypted_einv_creds, created_at')
        .order('is_primary', { ascending: false })
        .order('created_at', { ascending: true }),
      supabase
        .from('gst_api_audit_logs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(50),
    ])

    const entities = (entitiesRes.data || []).map((e: any) => ({
      id: e.id,
      gstin: e.gstin,
      legal_name: e.legal_name,
      trade_name: e.trade_name,
      state_code: e.state_code,
      gst_username: e.gst_username,
      connection_status: e.connection_status,
      connected_at: e.connected_at,
      expires_at: e.expires_at,
      is_primary: e.is_primary,
      has_ewb_creds: Boolean(e.encrypted_ewb_creds),
      has_einv_creds: Boolean(e.encrypted_einv_creds),
    }))

    let usageStats: any = null
    let liveConnections: any[] = []

    if (apiKeyConfigured) {
      const [statsRes, connRes] = await Promise.all([
        gstinApiRequest({
          method: 'GET',
          path: '/v1/gstin/stats/me',
          skipAuditLog: true,
        }),
        gstinApiRequest({
          method: 'GET',
          path: '/v1/gst/filing/connections',
          skipAuditLog: true,
        }),
      ])
      if (statsRes.ok) usageStats = statsRes.data
      if (connRes.ok && Array.isArray(connRes.data?.connections)) {
        liveConnections = connRes.data.connections
      }
    }

    let cashflowPredictor: {
      retPeriod: string
      mtdOutwardTax: number
      mtdMatchedItc: number
      estimatedCashPayable: number
      heldGstPayable: number
      msmeDueSoonCount: number
    } | null = null

    try {
      const now = new Date()
      const startIso = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString()
      const endIso = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString()
      const retPeriod = `${String(now.getUTCMonth() + 1).padStart(2, '0')}${now.getUTCFullYear()}`
      const soonIso = new Date(now.getTime() + 10 * 86400000).toISOString().slice(0, 10)

      const activeGstin =
        requestedGstin || entities.find((e: any) => e.is_primary)?.gstin || entities[0]?.gstin || ''
      const locationIds = activeGstin ? await resolveLocationIdsForGstin(supabase, activeGstin) : []
      const locSet = new Set(locationIds)

      let crnQuery = supabase
        .from('gst_credit_debit_notes')
        .select('igst, cgst, sgst')
        .eq('ret_period', retPeriod)
        .eq('direction', 'outward_crn')
        .neq('status', 'cancelled')
      let ptiQuery = supabase
        .from('purchase_tax_invoices')
        .select('igst, cgst, sgst, match_status, itc_eligibility, gst_payment_hold, msme_due_date')
        .eq('ret_period', retPeriod)

      if (activeGstin) {
        crnQuery = crnQuery.eq('entity_gstin', activeGstin)
        ptiQuery = ptiQuery.eq('entity_gstin', activeGstin)
      }

      const [ordersRes, crnRes, ptiRes] = await Promise.all([
        supabase
          .from('orders')
          .select('total, tax_amount, status, fulfillment_location_id, source_location_id')
          .neq('status', 'cancelled')
          .gte('created_at', startIso)
          .lt('created_at', endIso),
        crnQuery,
        ptiQuery,
      ])

      const scopedOrders = activeGstin
        ? (ordersRes.data || []).filter((o: any) => orderBelongsToLocationSet(o, locSet))
        : ordersRes.data || []

      const grossTax = scopedOrders.reduce(
        (s: number, o: any) =>
          s + computeInclusiveGstBreakdown(Number(o.total || 0), { storedTaxAmount: o.tax_amount }).tax,
        0
      )
      const crnTax = (crnRes.data || []).reduce(
        (s: number, c: any) => s + Number(c.igst || 0) + Number(c.cgst || 0) + Number(c.sgst || 0),
        0
      )
      const mtdOutwardTax = Math.max(0, Math.round((grossTax - crnTax) * 100) / 100)
      const purchases = ptiRes.data || []
      const mtdMatchedItc = Math.round(
        purchases
          .filter((p: any) => p.match_status === 'MATCHED' && p.itc_eligibility === 'eligible')
          .reduce((s: number, p: any) => s + Number(p.igst || 0) + Number(p.cgst || 0) + Number(p.sgst || 0), 0) * 100
      ) / 100
      const heldGstPayable = Math.round(
        purchases
          .filter((p: any) => p.gst_payment_hold)
          .reduce((s: number, p: any) => s + Number(p.igst || 0) + Number(p.cgst || 0) + Number(p.sgst || 0), 0) * 100
      ) / 100
      const msmeDueSoonCount = purchases.filter(
        (p: any) => p.msme_due_date && String(p.msme_due_date) <= soonIso
      ).length

      cashflowPredictor = {
        retPeriod,
        mtdOutwardTax,
        mtdMatchedItc,
        estimatedCashPayable: Math.max(0, Math.round((mtdOutwardTax - mtdMatchedItc) * 100) / 100),
        heldGstPayable,
        msmeDueSoonCount,
      }
    } catch {
      cashflowPredictor = null
    }

    return NextResponse.json({
      success: true,
      testMode,
      apiKeyConfigured,
      entities,
      liveConnections,
      usageStats,
      cashflowPredictor,
      auditLogs: logsRes.data || [],
      migrationMissing: Boolean(entitiesRes.error?.message?.includes('schema cache')),
    })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to load GST overview' },
      { status: 500 }
    )
  }
}
