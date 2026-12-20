import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { parseJsonBody } from '@/lib/validation'
import { gstinApiRequest, mapGstinStatusMessage, validateGstinLocally } from '@/lib/gstinapi'

export const dynamic = 'force-dynamic'

const requestOtpSchema = z.object({
  gstin: z.string().trim().length(15),
  gst_username: z.string().trim().min(1, 'GST portal username is required').max(120),
})

const verifyOtpSchema = z.object({
  gstin: z.string().trim().length(15),
  otp: z.string().trim().min(4).max(10),
})

export async function POST(req: NextRequest) {
  const auth = await requireAdminStaff({ allowedRoles: ['admin', 'store_manager', 'warehouse_manager'] })
  if (!auth.ok) return auth.response

  const parsed = await parseJsonBody(req, requestOtpSchema)
  if (!parsed.ok) return parsed.response

  const check = validateGstinLocally(parsed.data.gstin)
  if (!check.valid) {
    return NextResponse.json({ success: false, error: check.error }, { status: 400 })
  }

  const apiRes = await gstinApiRequest({
    method: 'POST',
    path: '/v1/gst/filing/connections',
    body: { gstin: check.gstin, gst_username: parsed.data.gst_username },
    userId: auth.staff.userId,
    gstin: check.gstin,
  })

  if (!apiRes.ok) {
    return NextResponse.json(
      { success: false, error: mapGstinStatusMessage(apiRes.status, apiRes.error) },
      { status: apiRes.status }
    )
  }

  const supabase = createServiceRoleClient() as any
  await supabase
    .from('gst_entities')
    .update({
      gst_username: parsed.data.gst_username,
      connection_status: 'pending',
      updated_at: new Date().toISOString(),
    })
    .eq('gstin', check.gstin)

  return NextResponse.json({
    success: true,
    expires_in: apiRes.data?.expires_in || 600,
    message: 'OTP sent to registered GST portal mobile & email (valid for 10 minutes).',
  })
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAdminStaff({ allowedRoles: ['admin', 'store_manager', 'warehouse_manager'] })
  if (!auth.ok) return auth.response

  const parsed = await parseJsonBody(req, verifyOtpSchema)
  if (!parsed.ok) return parsed.response

  const check = validateGstinLocally(parsed.data.gstin)
  if (!check.valid) {
    return NextResponse.json({ success: false, error: check.error }, { status: 400 })
  }

  const apiRes = await gstinApiRequest({
    method: 'POST',
    path: `/v1/gst/filing/connections/${check.gstin}/verify`,
    body: { otp: parsed.data.otp },
    userId: auth.staff.userId,
    gstin: check.gstin,
  })

  if (!apiRes.ok) {
    return NextResponse.json(
      { success: false, error: mapGstinStatusMessage(apiRes.status, apiRes.error) },
      { status: apiRes.status }
    )
  }

  const conn = apiRes.data?.connection || {}
  const supabase = createServiceRoleClient() as any
  await supabase
    .from('gst_entities')
    .update({
      connection_status: conn.status || 'active',
      connected_at: conn.connected_at ? new Date(conn.connected_at).toISOString() : new Date().toISOString(),
      expires_at: conn.expires_at || null,
      updated_at: new Date().toISOString(),
    })
    .eq('gstin', check.gstin)

  return NextResponse.json({ success: true, connection: conn })
}

export async function DELETE(req: NextRequest) {
  const auth = await requireAdminStaff({ allowedRoles: ['admin'] })
  if (!auth.ok) return auth.response

  const { searchParams } = new URL(req.url)
  const rawGstin = searchParams.get('gstin') || ''
  const check = validateGstinLocally(rawGstin)
  if (!check.valid) {
    return NextResponse.json({ success: false, error: check.error }, { status: 400 })
  }

  const apiRes = await gstinApiRequest({
    method: 'DELETE',
    path: `/v1/gst/filing/connections/${check.gstin}`,
    userId: auth.staff.userId,
    gstin: check.gstin,
  })

  const supabase = createServiceRoleClient() as any
  await supabase
    .from('gst_entities')
    .update({
      connection_status: 'disconnected',
      expires_at: null,
      updated_at: new Date().toISOString(),
    })
    .eq('gstin', check.gstin)

  if (!apiRes.ok) {
    return NextResponse.json(
      { success: false, error: mapGstinStatusMessage(apiRes.status, apiRes.error) },
      { status: apiRes.status }
    )
  }

  return NextResponse.json({ success: true })
}
