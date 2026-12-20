import { NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { requireAdminStaff } from '@/lib/adminAuth'
import { gstinApiRequest, hasGstinApiKey, isGstTestMode } from '@/lib/gstinapi'

export const dynamic = 'force-dynamic'

export async function GET() {
  const auth = await requireAdminStaff()
  if (!auth.ok) return auth.response

  try {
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

    return NextResponse.json({
      success: true,
      testMode,
      apiKeyConfigured,
      entities,
      liveConnections,
      usageStats,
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
