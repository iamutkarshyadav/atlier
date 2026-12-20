import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { parseJsonBody, uuidSchema } from '@/lib/validation'
import {
  decryptPortalCreds,
  gstinApiRequest,
  isGstTestMode,
  mapGstinStatusMessage,
} from '@/lib/gstinapi'

export const dynamic = 'force-dynamic'

const FILER_ROLES = ['admin', 'warehouse_manager', 'store_manager'] as const

const ewaybillActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('from_irn'),
    sellerGstin: z.string().trim().length(15),
    irn: z.string().trim().min(10).max(128),
    distance: z.number().int().min(0).max(4000).default(0),
    transMode: z.enum(['1', '2', '3', '4']).default('1'),
    vehicleNo: z.string().trim().max(20).optional(),
  }),
  z.object({
    action: z.literal('update_vehicle'),
    sellerGstin: z.string().trim().length(15),
    ewaybillNo: z.string().trim().min(6).max(32),
    vehicleNo: z.string().trim().min(4).max(20),
    fromPlace: z.string().trim().min(1).max(60).default('BENGALURU'),
    fromState: z.number().int().min(1).max(99).default(29),
    reasonCode: z.enum(['1', '2', '3', '4']).default('4'),
    reasonRemark: z.string().trim().max(100).default('Vehicle updated'),
  }),
  z.object({
    action: z.literal('cancel'),
    sellerGstin: z.string().trim().length(15),
    ewaybillNo: z.string().trim().min(6).max(32),
    cancelRemark: z.string().trim().max(100).default('Order cancelled'),
  }),
  z.object({
    action: z.literal('close'),
    sellerGstin: z.string().trim().length(15),
    ewaybillNo: z.string().trim().min(6).max(32),
    closureDate: z.string().trim().min(8).max(16),
    remarks: z.string().trim().max(100).default('Goods delivered'),
  }),
  z.object({
    action: z.literal('pdf'),
    sellerGstin: z.string().trim().length(15),
    ewaybillNo: z.string().trim().min(6).max(32),
  }),
  z.object({
    action: z.literal('generate_standalone'),
    sellerGstin: z.string().trim().length(15),
    orderId: uuidSchema.optional(),
    payload: z.record(z.string(), z.unknown()),
  }),
  z.object({
    action: z.literal('consolidated'),
    sellerGstin: z.string().trim().length(15),
    ewaybillNos: z.array(z.string().trim().min(6).max(32)).min(2, 'Select at least 2 E-Way Bills for a consolidated trip sheet'),
    vehicleNo: z.string().trim().min(4).max(20),
    fromPlace: z.string().trim().min(1).max(60).default('BENGALURU'),
    fromState: z.number().int().min(1).max(99).default(29),
    transMode: z.enum(['1', '2', '3', '4']).default('1'),
  }),
  z.object({
    action: z.literal('consolidated_regenerate'),
    sellerGstin: z.string().trim().length(15),
    consolidatedEwbNo: z.string().trim().min(6).max(32),
    vehicleNo: z.string().trim().min(4).max(20),
    fromPlace: z.string().trim().min(1).max(60).default('BENGALURU'),
    fromState: z.number().int().min(1).max(99).default(29),
  }),
])

export async function GET() {
  const auth = await requireAdminStaff()
  if (!auth.ok) return auth.response

  try {
    const supabase = createServiceRoleClient() as any
    const { data, error } = await supabase
      .from('gst_ewaybills')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(100)

    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 400 })
    }
    return NextResponse.json({ success: true, ewaybills: data || [] })
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || 'Failed to load e-way bills' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAdminStaff({ allowedRoles: FILER_ROLES })
  if (!auth.ok) return auth.response

  const parsed = await parseJsonBody(req, ewaybillActionSchema)
  if (!parsed.ok) return parsed.response

  const supabase = createServiceRoleClient() as any
  const body = parsed.data
  const testMode = isGstTestMode()

  const { data: sellerEntity } = await supabase
    .from('gst_entities')
    .select('*')
    .eq('gstin', body.sellerGstin.toUpperCase())
    .maybeSingle()

  if (!sellerEntity) {
    return NextResponse.json({ success: false, error: `Seller GSTIN ${body.sellerGstin} not found` }, { status: 404 })
  }

  const ewbCreds = sellerEntity.encrypted_ewb_creds
    ? decryptPortalCreds(sellerEntity.encrypted_ewb_creds)
    : null
  const einvCreds = sellerEntity.encrypted_einv_creds
    ? decryptPortalCreds(sellerEntity.encrypted_einv_creds)
    : null

  if (body.action === 'from_irn') {
    if (!einvCreds && !testMode) {
      return NextResponse.json(
        { success: false, error: `E-Invoice API credentials missing for ${sellerEntity.gstin}` },
        { status: 400 }
      )
    }

    const reqBody: Record<string, any> = {
      gstin: sellerEntity.gstin,
      einv_username: einvCreds?.username || 'sandbox_einv_user',
      password: einvCreds?.password || 'sandbox_einv_pass',
      irn: body.irn,
      distance: body.distance,
      trans_mode: body.transMode,
    }
    if (body.vehicleNo?.trim()) {
      reqBody.vehicle_no = body.vehicleNo.replace(/[\s-]/g, '').toUpperCase()
      reqBody.vehicle_type = 'R'
    }

    const apiRes = await gstinApiRequest({
      method: 'POST',
      path: '/v1/ewaybill/from-irn',
      body: reqBody,
      userId: auth.staff.userId,
      gstin: sellerEntity.gstin,
      allowTestMode: true,
    })

    if (!apiRes.ok) {
      return NextResponse.json(
        { success: false, error: mapGstinStatusMessage(apiRes.status, apiRes.error) },
        { status: apiRes.status }
      )
    }

    const d = apiRes.data
    await supabase
      .from('gst_einvoices')
      .update({
        ewaybill_status: 'generated',
        ewaybill_no: d.ewaybill_no ? String(d.ewaybill_no) : null,
        ewaybill_valid_upto: d.ewaybill_valid_upto || null,
        ewaybill_error: null,
        updated_at: new Date().toISOString(),
      })
      .eq('irn', body.irn)

    return NextResponse.json({ success: true, result: d })
  }

  if (!ewbCreds && !testMode) {
    return NextResponse.json(
      { success: false, error: `E-Way Bill API credentials missing for ${sellerEntity.gstin}` },
      { status: 400 }
    )
  }

  const ewbUser = ewbCreds?.username || 'sandbox_ewb_user'
  const ewbPass = ewbCreds?.password || 'sandbox_ewb_pass'

  if (body.action === 'update_vehicle') {
    const cleanVeh = body.vehicleNo.replace(/[\s-]/g, '').toUpperCase()
    const apiRes = await gstinApiRequest({
      method: 'POST',
      path: '/v1/ewaybill/update-vehicle',
      body: {
        gstin: sellerEntity.gstin,
        gstin_username: ewbUser,
        password: ewbPass,
        ewaybill_no: body.ewaybillNo,
        vehicle_no: cleanVeh,
        from_place: body.fromPlace,
        from_state: body.fromState,
        reason_code: body.reasonCode,
        reason_remark: body.reasonRemark,
      },
      userId: auth.staff.userId,
      gstin: sellerEntity.gstin,
      allowTestMode: true,
    })

    if (!apiRes.ok) {
      return NextResponse.json(
        { success: false, error: mapGstinStatusMessage(apiRes.status, apiRes.error) },
        { status: apiRes.status }
      )
    }

    await supabase
      .from('gst_ewaybills')
      .update({
        vehicle_no: cleanVeh,
        valid_upto: apiRes.data?.valid_upto || undefined,
        updated_at: new Date().toISOString(),
      })
      .eq('ewaybill_no', body.ewaybillNo)

    return NextResponse.json({ success: true, result: apiRes.data })
  }

  if (body.action === 'cancel') {
    const apiRes = await gstinApiRequest({
      method: 'POST',
      path: '/v1/ewaybill/cancel',
      body: {
        gstin: sellerEntity.gstin,
        gstin_username: ewbUser,
        password: ewbPass,
        ewaybill_no: body.ewaybillNo,
        cancel_reason_code: '1',
        cancel_remark: body.cancelRemark,
      },
      userId: auth.staff.userId,
      gstin: sellerEntity.gstin,
      allowTestMode: true,
    })
    if (!apiRes.ok) {
      return NextResponse.json(
        { success: false, error: mapGstinStatusMessage(apiRes.status, apiRes.error) },
        { status: apiRes.status }
      )
    }
    await supabase
      .from('gst_ewaybills')
      .update({ status: 'CNL', updated_at: new Date().toISOString() })
      .eq('ewaybill_no', body.ewaybillNo)
    return NextResponse.json({ success: true, result: apiRes.data })
  }

  if (body.action === 'close') {
    const apiRes = await gstinApiRequest({
      method: 'POST',
      path: '/v1/ewaybill/close',
      body: {
        gstin: sellerEntity.gstin,
        gstin_username: ewbUser,
        password: ewbPass,
        ewaybill_no: body.ewaybillNo,
        closure_date: body.closureDate,
        remarks: body.remarks,
      },
      userId: auth.staff.userId,
      gstin: sellerEntity.gstin,
      allowTestMode: true,
    })
    if (!apiRes.ok) {
      return NextResponse.json(
        { success: false, error: mapGstinStatusMessage(apiRes.status, apiRes.error) },
        { status: apiRes.status }
      )
    }
    await supabase
      .from('gst_ewaybills')
      .update({ status: 'CLS', updated_at: new Date().toISOString() })
      .eq('ewaybill_no', body.ewaybillNo)
    return NextResponse.json({ success: true, result: apiRes.data })
  }

  if (body.action === 'pdf') {
    const apiRes = await gstinApiRequest({
      method: 'POST',
      path: '/v1/ewaybill/pdf',
      body: {
        gstin: sellerEntity.gstin,
        gstin_username: ewbUser,
        password: ewbPass,
        ewaybill_no: body.ewaybillNo,
        print_type: 'detailed',
        format: 'base64',
      },
      userId: auth.staff.userId,
      gstin: sellerEntity.gstin,
      allowTestMode: true,
    })
    if (!apiRes.ok) {
      return NextResponse.json(
        { success: false, error: mapGstinStatusMessage(apiRes.status, apiRes.error) },
        { status: apiRes.status }
      )
    }
    return NextResponse.json({ success: true, pdfBase64: apiRes.data?.pdf_base64 || null })
  }

  if (body.action === 'consolidated' || body.action === 'consolidated_regenerate') {
    const cleanVeh = body.vehicleNo.replace(/[\s-]/g, '').toUpperCase()
    const path =
      body.action === 'consolidated'
        ? '/v1/ewaybill/consolidated'
        : '/v1/ewaybill/consolidated/regenerate'
    const payloadBody =
      body.action === 'consolidated'
        ? {
            gstin: sellerEntity.gstin,
            gstin_username: ewbUser,
            password: ewbPass,
            fromPlace: body.fromPlace,
            fromState: body.fromState,
            transMode: body.transMode,
            vehicleNo: cleanVeh,
            tripSheetEwbBills: body.ewaybillNos.map((n) => ({ ewbNo: n })),
          }
        : {
            gstin: sellerEntity.gstin,
            gstin_username: ewbUser,
            password: ewbPass,
            cEwbNo: body.consolidatedEwbNo,
            fromPlace: body.fromPlace,
            fromState: body.fromState,
            vehicleNo: cleanVeh,
          }

    const apiRes = await gstinApiRequest({
      method: 'POST',
      path,
      body: payloadBody,
      userId: auth.staff.userId,
      gstin: sellerEntity.gstin,
      allowTestMode: true,
    })

    if (!apiRes.ok) {
      return NextResponse.json(
        { success: false, error: mapGstinStatusMessage(apiRes.status, apiRes.error) },
        { status: apiRes.status }
      )
    }

    const cEwbNo = String(apiRes.data?.cEwbNo || apiRes.data?.consolidated_ewb_no || `CEWB-${Date.now().toString().slice(-6)}`)
    if (body.action === 'consolidated') {
      await supabase
        .from('gst_ewaybills')
        .update({ consolidated_ewb_no: cEwbNo, updated_at: new Date().toISOString() })
        .in('ewaybill_no', body.ewaybillNos)
    }

    return NextResponse.json({ success: true, consolidatedEwbNo: cEwbNo, result: apiRes.data })
  }

  // generate_standalone
  const apiRes = await gstinApiRequest({
    method: 'POST',
    path: '/v1/ewaybill',
    body: {
      gstin: sellerEntity.gstin,
      gstin_username: ewbUser,
      password: ewbPass,
      payload: body.payload,
    },
    userId: auth.staff.userId,
    gstin: sellerEntity.gstin,
    allowTestMode: true,
  })
  if (!apiRes.ok) {
    return NextResponse.json(
      { success: false, error: mapGstinStatusMessage(apiRes.status, apiRes.error) },
      { status: apiRes.status }
    )
  }

  const d = apiRes.data
  const { data: savedEwb } = await supabase
    .from('gst_ewaybills')
    .upsert(
      {
        order_id: body.orderId || null,
        gstin: sellerEntity.gstin,
        ewaybill_no: String(d.ewaybill_no),
        doc_type: String(body.payload?.docType || 'INV'),
        doc_no: String(d.doc_no || body.payload?.docNo || 'DOC'),
        valid_upto: d.valid_upto || null,
        vehicle_no: body.payload?.vehicleNo ? String(body.payload.vehicleNo) : null,
        status: 'ACT',
        test_mode: Boolean(d.test_mode ?? testMode),
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'ewaybill_no' }
    )
    .select()
    .single()

  return NextResponse.json({ success: true, ewaybill: savedEwb, alreadyExisted: Boolean(d.already_existed) })
}
