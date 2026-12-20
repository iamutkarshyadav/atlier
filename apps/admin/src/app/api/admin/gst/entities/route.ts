import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { parseJsonBody, uuidSchema } from '@/lib/validation'
import {
  decryptPortalCreds,
  encryptPortalCreds,
  gstinApiRequest,
  validateGstinLocally,
} from '@/lib/gstinapi'

export const dynamic = 'force-dynamic'

const saveEntitySchema = z.object({
  gstin: z.string().trim().min(15).max(15),
  legal_name: z.string().trim().min(1).max(200),
  trade_name: z.string().trim().max(200).optional().nullable(),
  gst_username: z.string().trim().max(120).optional().nullable(),
  is_primary: z.boolean().optional().default(false),
  ewb_username: z.string().trim().max(120).optional(),
  ewb_password: z.string().trim().max(120).optional(),
  einv_username: z.string().trim().max(120).optional(),
  einv_password: z.string().trim().max(120).optional(),
})

const testCredsSchema = z.object({
  gstin: z.string().trim().length(15),
  kind: z.enum(['ewaybill', 'einvoice']),
})

export async function POST(req: NextRequest) {
  const auth = await requireAdminStaff({ allowedRoles: ['admin', 'store_manager', 'warehouse_manager'] })
  if (!auth.ok) return auth.response

  const rawBody = await req.json().catch(() => null)
  if (!rawBody) {
    return NextResponse.json({ success: false, error: 'Invalid JSON body' }, { status: 400 })
  }

  // Test stored E-Way Bill or E-Invoice portal credentials
  if (rawBody.action === 'test_credentials') {
    const parsedTest = testCredsSchema.safeParse(rawBody)
    if (!parsedTest.success) {
      return NextResponse.json({ success: false, error: 'Invalid test payload' }, { status: 400 })
    }

    const supabase = createServiceRoleClient() as any
    const { data: entity } = await supabase
      .from('gst_entities')
      .select('gstin, encrypted_ewb_creds, encrypted_einv_creds')
      .eq('gstin', parsedTest.data.gstin.toUpperCase())
      .maybeSingle()

    if (!entity) {
      return NextResponse.json({ success: false, error: 'GSTIN entity not found' }, { status: 404 })
    }

    const encrypted =
      parsedTest.data.kind === 'ewaybill' ? entity.encrypted_ewb_creds : entity.encrypted_einv_creds
    const creds = encrypted ? decryptPortalCreds(encrypted) : null
    if (!creds) {
      return NextResponse.json(
        { success: false, error: `No ${parsedTest.data.kind} API credentials saved for ${entity.gstin}` },
        { status: 400 }
      )
    }

    const apiRes = await gstinApiRequest({
      method: 'POST',
      path:
        parsedTest.data.kind === 'ewaybill'
          ? '/v1/ewaybill/credentials/test'
          : '/v1/einvoice/credentials/test',
      body:
        parsedTest.data.kind === 'ewaybill'
          ? { gstin: entity.gstin, gstin_username: creds.username, password: creds.password }
          : { gstin: entity.gstin, einv_username: creds.username, password: creds.password },
      userId: auth.staff.userId,
      gstin: entity.gstin,
    })

    return NextResponse.json(
      {
        success: apiRes.ok,
        valid: Boolean(apiRes.data?.valid),
        message: apiRes.data?.message || apiRes.error,
      },
      { status: apiRes.ok ? 200 : apiRes.status }
    )
  }

  const parsed = saveEntitySchema.safeParse(rawBody)
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: parsed.error.issues[0]?.message || 'Invalid entity fields' },
      { status: 400 }
    )
  }

  const check = validateGstinLocally(parsed.data.gstin)
  if (!check.valid) {
    return NextResponse.json({ success: false, error: check.error }, { status: 400 })
  }

  const supabase = createServiceRoleClient() as any
  if (parsed.data.is_primary) {
    await supabase.from('gst_entities').update({ is_primary: false }).neq('gstin', check.gstin)
  }

  const updatePayload: Record<string, any> = {
    gstin: check.gstin,
    legal_name: parsed.data.legal_name,
    trade_name: parsed.data.trade_name || null,
    state_code: check.gstin.slice(0, 2),
    gst_username: parsed.data.gst_username || null,
    is_primary: parsed.data.is_primary,
    updated_at: new Date().toISOString(),
  }

  if (parsed.data.ewb_username && parsed.data.ewb_password) {
    updatePayload.encrypted_ewb_creds = encryptPortalCreds({
      username: parsed.data.ewb_username,
      password: parsed.data.ewb_password,
    })
  }
  if (parsed.data.einv_username && parsed.data.einv_password) {
    updatePayload.encrypted_einv_creds = encryptPortalCreds({
      username: parsed.data.einv_username,
      password: parsed.data.einv_password,
    })
  }

  const { data, error } = await supabase
    .from('gst_entities')
    .upsert(updatePayload, { onConflict: 'gstin' })
    .select('id, gstin, legal_name, trade_name, state_code, gst_username, connection_status, is_primary')
    .single()

  if (error) {
    return NextResponse.json({ success: false, error: error.message }, { status: 400 })
  }

  return NextResponse.json({ success: true, entity: data }, { status: 201 })
}

export async function DELETE(req: NextRequest) {
  const auth = await requireAdminStaff({ allowedRoles: ['admin'] })
  if (!auth.ok) return auth.response

  const { searchParams } = new URL(req.url)
  const id = searchParams.get('id')
  const parsedId = uuidSchema.safeParse(id)
  if (!parsedId.success) {
    return NextResponse.json({ success: false, error: 'Valid entity ID is required' }, { status: 400 })
  }

  const supabase = createServiceRoleClient() as any
  const { error } = await supabase.from('gst_entities').delete().eq('id', parsedId.data)
  if (error) {
    return NextResponse.json({ success: false, error: error.message }, { status: 400 })
  }
  return NextResponse.json({ success: true })
}
