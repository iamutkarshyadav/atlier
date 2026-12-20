import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { parseJsonBody } from '@/lib/validation'
import { gstinApiRequest, isGstTestMode, mapGstinStatusMessage } from '@/lib/gstinapi'
import { compileGstr3bAutoPayload, runNoticeRadarForPeriod } from '@/lib/gstOutwardUtils'

export const dynamic = 'force-dynamic'

const PREPARER_ROLES = ['admin', 'store_manager', 'warehouse_manager'] as const
const FILER_ROLES = ['admin'] as const

const gstr3bActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('save'),
    gstin: z.string().trim().length(15),
    retPeriod: z.string().regex(/^\d{6}$/),
    payload: z.record(z.string(), z.unknown()).optional(),
  }),
  z.object({
    action: z.literal('ledgers'),
    gstin: z.string().trim().length(15),
    retPeriod: z.string().regex(/^\d{6}$/),
  }),
  z.object({
    action: z.literal('offset'),
    gstin: z.string().trim().length(15),
    retPeriod: z.string().regex(/^\d{6}$/),
    payload: z.object({
      pdcash: z.array(z.record(z.string(), z.unknown())).default([]),
      pditc: z.record(z.string(), z.unknown()).default({}),
    }),
    availableBalances: z
      .object({
        cash_igst: z.number().min(0),
        cash_cgst: z.number().min(0),
        cash_sgst: z.number().min(0),
        itc_igst: z.number().min(0),
        itc_cgst: z.number().min(0),
        itc_sgst: z.number().min(0),
      })
      .optional(),
  }),
  z.object({
    action: z.literal('evc_otp'),
    gstin: z.string().trim().length(15),
    retPeriod: z.string().regex(/^\d{6}$/),
    pan: z.string().trim().length(10),
  }),
  z.object({
    action: z.literal('file'),
    gstin: z.string().trim().length(15),
    retPeriod: z.string().regex(/^\d{6}$/),
    pan: z.string().trim().length(10),
    evcOtp: z.string().trim().min(4).max(10),
    adminOverride: z.boolean().optional().default(false),
  }),
])

export async function GET(req: NextRequest) {
  const auth = await requireAdminStaff()
  if (!auth.ok) return auth.response

  const { searchParams } = new URL(req.url)
  const gstin = (searchParams.get('gstin') || '').trim().toUpperCase()
  const retPeriod = (searchParams.get('retPeriod') || '').trim()

  if (!gstin || !/^\d{6}$/.test(retPeriod)) {
    return NextResponse.json({ success: false, error: 'Valid gstin and retPeriod required' }, { status: 400 })
  }

  const supabase = createServiceRoleClient() as any
  const [{ data: periodRow }, compiled] = await Promise.all([
    supabase
      .from('gst_return_periods')
      .select('*')
      .eq('gstin', gstin)
      .eq('ret_period', retPeriod)
      .eq('return_type', 'GSTR3B')
      .maybeSingle(),
    compileGstr3bAutoPayload(supabase, gstin, retPeriod),
  ])

  return NextResponse.json({
    success: true,
    period: periodRow || null,
    autoCompiledSummary: compiled.summary,
    autoCompiledPayload: compiled.payload,
  })
}

export async function POST(req: NextRequest) {
  const parsed = await parseJsonBody(req, gstr3bActionSchema)
  if (!parsed.ok) return parsed.response

  const body = parsed.data
  const isFilerAction = body.action === 'offset' || body.action === 'file'
  const auth = await requireAdminStaff({
    allowedRoles: isFilerAction ? FILER_ROLES : PREPARER_ROLES,
  })
  if (!auth.ok) return auth.response

  const supabase = createServiceRoleClient() as any
  const gstin = body.gstin.toUpperCase()
  const testMode = isGstTestMode()

  if (body.action === 'save') {
    const autoCompiled = body.payload
      ? null
      : await compileGstr3bAutoPayload(supabase, gstin, body.retPeriod)
    const payload = body.payload || autoCompiled!.payload

    const apiRes = await gstinApiRequest({
      method: 'POST',
      path: '/v1/gstr3b/save',
      body: { gstin, ret_period: body.retPeriod, payload },
      userId: auth.staff.userId,
      gstin,
      retPeriod: body.retPeriod,
      allowTestMode: true,
    })

    if (!apiRes.ok) {
      return NextResponse.json(
        { success: false, error: mapGstinStatusMessage(apiRes.status, apiRes.error) },
        { status: apiRes.status }
      )
    }

    const { data: savedPeriod, error: dbErr } = await supabase
      .from('gst_return_periods')
      .upsert(
        {
          gstin,
          ret_period: body.retPeriod,
          return_type: 'GSTR3B',
          status: 'SAVED_PREVIEW',
          saved_summary_json: apiRes.data?.summary || null,
          chksum: null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'gstin,ret_period,return_type' }
      )
      .select()
      .single()

    if (dbErr) return NextResponse.json({ success: false, error: dbErr.message }, { status: 400 })
    return NextResponse.json({
      success: true,
      period: savedPeriod,
      autoCompiledSummary: autoCompiled?.summary || null,
      autoLiability: apiRes.data?.auto_liability || null,
      systemInterest: apiRes.data?.system_interest || null,
    })
  }

  if (body.action === 'ledgers') {
    const apiRes = await gstinApiRequest({
      method: 'POST',
      path: '/v1/gstr3b/ledgers',
      body: { gstin, ret_period: body.retPeriod },
      userId: auth.staff.userId,
      gstin,
      retPeriod: body.retPeriod,
      allowTestMode: true,
    })
    if (!apiRes.ok) {
      return NextResponse.json(
        { success: false, error: mapGstinStatusMessage(apiRes.status, apiRes.error) },
        { status: apiRes.status }
      )
    }
    return NextResponse.json({ success: true, balances: apiRes.data?.balances || {} })
  }

  const { data: existing } = await supabase
    .from('gst_return_periods')
    .select('*')
    .eq('gstin', gstin)
    .eq('ret_period', body.retPeriod)
    .eq('return_type', 'GSTR3B')
    .maybeSingle()

  if (!existing) {
    return NextResponse.json({ success: false, error: 'Save GSTR-3B first' }, { status: 404 })
  }

  if (body.action === 'offset') {
    const pditc = (body.payload.pditc || {}) as Record<string, any>
    const pdcash = (body.payload.pdcash || []) as Array<Record<string, any>>

    const usedItcIgst = (Number(pditc.i_pdi) || 0) + (Number(pditc.c_pdi) || 0) + (Number(pditc.s_pdi) || 0)
    const usedItcCgst = (Number(pditc.c_pdc) || 0) + (Number(pditc.i_pdc) || 0)
    const usedItcSgst = (Number(pditc.s_pds) || 0) + (Number(pditc.i_pds) || 0)

    const usedCashIgst = pdcash.reduce((s, r) => s + (Number(r.ipd) || 0), 0)
    const usedCashCgst = pdcash.reduce((s, r) => s + (Number(r.cpd) || 0), 0)
    const usedCashSgst = pdcash.reduce((s, r) => s + (Number(r.spd) || 0), 0)

    if (
      usedItcIgst < 0 || usedItcCgst < 0 || usedItcSgst < 0 ||
      usedCashIgst < 0 || usedCashCgst < 0 || usedCashSgst < 0
    ) {
      return NextResponse.json({ success: false, error: 'Offset amounts cannot be negative' }, { status: 400 })
    }

    if (body.availableBalances) {
      const b = body.availableBalances
      if (
        usedItcIgst > b.itc_igst + 0.01 ||
        usedItcCgst > b.itc_cgst + 0.01 ||
        usedItcSgst > b.itc_sgst + 0.01 ||
        usedCashIgst > b.cash_igst + 0.01 ||
        usedCashCgst > b.cash_cgst + 0.01 ||
        usedCashSgst > b.cash_sgst + 0.01
      ) {
        return NextResponse.json(
          { success: false, error: 'Offset utilization exceeds available Cash or ITC ledger balance' },
          { status: 400 }
        )
      }
    }

    const apiRes = await gstinApiRequest({
      method: 'POST',
      path: '/v1/gstr3b/offset',
      body: { gstin, ret_period: body.retPeriod, payload: body.payload },
      userId: auth.staff.userId,
      gstin,
      retPeriod: body.retPeriod,
      allowTestMode: true,
    })
    if (!apiRes.ok) {
      return NextResponse.json(
        { success: false, error: mapGstinStatusMessage(apiRes.status, apiRes.error) },
        { status: apiRes.status }
      )
    }

    const { data: updated } = await supabase
      .from('gst_return_periods')
      .update({
        status: 'OFFSET_PAID',
        offset_summary_json: apiRes.data?.summary || existing.saved_summary_json,
        updated_at: new Date().toISOString(),
      })
      .eq('id', existing.id)
      .select()
      .single()

    return NextResponse.json({ success: true, period: updated })
  }

  if (body.action === 'evc_otp') {
    const apiRes = await gstinApiRequest({
      method: 'POST',
      path: '/v1/gstr3b/evc-otp',
      body: { gstin, pan: body.pan.toUpperCase() },
      userId: auth.staff.userId,
      gstin,
      retPeriod: body.retPeriod,
      allowTestMode: true,
    })
    if (!apiRes.ok) {
      return NextResponse.json(
        { success: false, error: mapGstinStatusMessage(apiRes.status, apiRes.error) },
        { status: apiRes.status }
      )
    }

    const { data: updated } = await supabase
      .from('gst_return_periods')
      .update({ status: 'OTP_SENT', updated_at: new Date().toISOString() })
      .eq('id', existing.id)
      .select()
      .single()

    return NextResponse.json({ success: true, period: updated })
  }

  // file
  if (existing.status === 'FILED') {
    return NextResponse.json({ success: false, error: 'GSTR-3B already FILED' }, { status: 409 })
  }

  // Notice-Prevention Radar pre-filing audit gate
  const radar = await runNoticeRadarForPeriod(supabase, gstin, body.retPeriod)
  if (!radar.pass && !body.adminOverride) {
    return NextResponse.json(
      {
        success: false,
        error: `NOTICE_RADAR_BLOCKED: Resolve pre-filing audit blockers before filing GSTR-3B (${radar.blockers.join(' | ')})`,
        code: 'NOTICE_RADAR_BLOCKED',
        radar,
      },
      { status: 422 }
    )
  }

  const summaryForFiling = existing.offset_summary_json || existing.saved_summary_json
  const apiRes = await gstinApiRequest({
    method: 'POST',
    path: '/v1/gstr3b/file',
    body: {
      gstin,
      ret_period: body.retPeriod,
      pan: body.pan.toUpperCase(),
      evc_otp: body.evcOtp,
      ...(summaryForFiling ? { summary: summaryForFiling } : {}),
    },
    userId: auth.staff.userId,
    gstin,
    retPeriod: body.retPeriod,
    allowTestMode: true,
  })

  if (!apiRes.ok) {
    return NextResponse.json(
      {
        success: false,
        error: mapGstinStatusMessage(apiRes.status, apiRes.error),
        errorCode: apiRes.errorCode,
        newSummary: apiRes.data?.summary || null,
      },
      { status: apiRes.status }
    )
  }

  const { data: filedRow } = await supabase
    .from('gst_return_periods')
    .update({
      status: 'FILED',
      filed_ref_id: apiRes.data?.ref_id || (testMode ? 'TEST-3B-FILED' : null),
      filed_by: auth.staff.userId,
      filed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', existing.id)
    .select()
    .single()

  return NextResponse.json({ success: true, period: filedRow })
}
