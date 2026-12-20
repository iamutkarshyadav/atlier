import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { parseJsonBody } from '@/lib/validation'
import { gstinApiRequest, mapGstinStatusMessage } from '@/lib/gstinapi'

export const dynamic = 'force-dynamic'

const PREPARER_ROLES = ['admin', 'store_manager', 'warehouse_manager'] as const

const itcActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('ims_fetch'),
    gstin: z.string().trim().length(15),
    retPeriod: z.string().regex(/^\d{6}$/),
    section: z.enum(['B2B', 'B2BA', 'CN', 'CNA', 'DN', 'DNA', 'ECOM', 'ECOMA']).default('B2B'),
  }),
  z.object({
    action: z.literal('ims_save'),
    gstin: z.string().trim().length(15),
    retPeriod: z.string().regex(/^\d{6}$/),
    invdata: z.record(z.string(), z.array(z.record(z.string(), z.unknown()))),
  }),
  z.object({
    action: z.literal('ims_reset'),
    gstin: z.string().trim().length(15),
    retPeriod: z.string().regex(/^\d{6}$/),
    invdata: z.record(z.string(), z.array(z.record(z.string(), z.unknown()))),
  }),
  z.object({
    action: z.literal('ims_status'),
    gstin: z.string().trim().length(15),
    retPeriod: z.string().regex(/^\d{6}$/).optional(),
    intTranId: z.string().trim().min(1).max(120),
  }),
  z.object({
    action: z.literal('gstr2b_fetch'),
    gstin: z.string().trim().length(15),
    retPeriod: z.string().regex(/^\d{6}$/),
  }),
  z.object({
    action: z.literal('gstr2b_generate'),
    gstin: z.string().trim().length(15),
    retPeriod: z.string().regex(/^\d{6}$/),
  }),
  z.object({
    action: z.literal('gstr2a_fetch'),
    gstin: z.string().trim().length(15),
    retPeriod: z.string().regex(/^\d{6}$/),
    table: z.enum(['b2b', 'b2ba', 'cdn', 'cdna', 'impg', 'impgsez', 'tcs', 'tds', 'ecom', 'ecoma', 'isd']).default('b2b'),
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
  const { data } = await supabase
    .from('gst_itc_reconciliation')
    .select('*')
    .eq('gstin', gstin)
    .eq('ret_period', retPeriod)
    .order('created_at', { ascending: false })

  return NextResponse.json({ success: true, records: data || [] })
}

export async function POST(req: NextRequest) {
  const auth = await requireAdminStaff({ allowedRoles: PREPARER_ROLES })
  if (!auth.ok) return auth.response

  const parsed = await parseJsonBody(req, itcActionSchema)
  if (!parsed.ok) return parsed.response

  const body = parsed.data
  const gstin = body.gstin.toUpperCase()
  const supabase = createServiceRoleClient() as any

  if (body.action === 'ims_fetch') {
    const apiRes = await gstinApiRequest({
      method: 'POST',
      path: '/v1/ims/fetch',
      body: {
        endpoint: 'invoices',
        gstin,
        retperiod: body.retPeriod, // IMS fetch uses retperiod (no underscore)
        section: body.section,
      },
      userId: auth.staff.userId,
      gstin,
      retPeriod: body.retPeriod,
      allowTestMode: true,
    })

    if (!apiRes.ok) {
      if (apiRes.data?.empty || apiRes.errorCode === 'RET13509') {
        return NextResponse.json({ success: true, empty: true, data: null })
      }
      return NextResponse.json(
        { success: false, error: mapGstinStatusMessage(apiRes.status, apiRes.error) },
        { status: apiRes.status }
      )
    }

    await supabase.from('gst_itc_reconciliation').insert({
      gstin,
      ret_period: body.retPeriod,
      source: 'IMS',
      section: body.section,
      gstn_payload_json: apiRes.data?.data || {},
      match_status: 'PENDING',
    })

    return NextResponse.json({ success: true, data: apiRes.data?.data || {} })
  }

  if (body.action === 'ims_status') {
    const apiRes = await gstinApiRequest({
      method: 'POST',
      path: '/v1/ims/fetch',
      body: {
        endpoint: 'status',
        gstin,
        int_tran_id: body.intTranId,
      },
      userId: auth.staff.userId,
      gstin,
      allowTestMode: true,
    })
    if (!apiRes.ok) {
      return NextResponse.json(
        { success: false, error: mapGstinStatusMessage(apiRes.status, apiRes.error) },
        { status: apiRes.status }
      )
    }
    return NextResponse.json({ success: true, statusData: apiRes.data?.data || apiRes.data })
  }

  if (body.action === 'ims_save' || body.action === 'ims_reset') {
    const apiRes = await gstinApiRequest({
      method: 'POST',
      path: body.action === 'ims_save' ? '/v1/ims/save' : '/v1/ims/reset',
      body: {
        gstin,
        ret_period: body.retPeriod,
        invdata: body.invdata,
      },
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
    return NextResponse.json({ success: true, refId: apiRes.data?.ref_id || null })
  }

  if (body.action === 'gstr2b_generate') {
    const apiRes = await gstinApiRequest({
      method: 'POST',
      path: '/v1/gstr2b/generate',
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
    return NextResponse.json({ success: true, intTranId: apiRes.data?.int_tran_id || null })
  }

  if (body.action === 'gstr2b_fetch') {
    const apiRes = await gstinApiRequest({
      method: 'POST',
      path: '/v1/gstr2b/fetch',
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

    await supabase.from('gst_itc_reconciliation').insert({
      gstin,
      ret_period: body.retPeriod,
      source: '2B',
      gstn_payload_json: apiRes.data?.data || {},
      match_status: 'MATCHED',
    })

    return NextResponse.json({ success: true, data: apiRes.data?.data || {} })
  }

  // gstr2a_fetch
  const apiRes = await gstinApiRequest({
    method: 'POST',
    path: '/v1/gstr2a/fetch',
    body: { table: body.table, gstin, ret_period: body.retPeriod },
    userId: auth.staff.userId,
    gstin,
    retPeriod: body.retPeriod,
    allowTestMode: true,
  })

  if (!apiRes.ok) {
    if (apiRes.data?.empty || apiRes.errorCode === 'RET13509') {
      return NextResponse.json({ success: true, empty: true, data: { inv: [] } })
    }
    return NextResponse.json(
      { success: false, error: mapGstinStatusMessage(apiRes.status, apiRes.error) },
      { status: apiRes.status }
    )
  }

  return NextResponse.json({ success: true, data: apiRes.data?.data || {} })
}
