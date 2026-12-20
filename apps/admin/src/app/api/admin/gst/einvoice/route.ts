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
import { computeInclusiveGstBreakdown } from '@/lib/gstOutwardUtils'

export const dynamic = 'force-dynamic'

const FILER_ROLES = ['admin', 'warehouse_manager', 'store_manager'] as const

const einvoiceActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('validate'),
    sellerGstin: z.string().trim().length(15),
    orderId: uuidSchema.optional(),
    payload: z.record(z.string(), z.unknown()).optional(),
  }),
  z.object({
    action: z.literal('generate'),
    sellerGstin: z.string().trim().length(15),
    orderId: uuidSchema,
    buyerGstin: z.string().trim().max(15).optional().nullable(),
    includeEwaybill: z.boolean().optional().default(true),
    distanceKm: z.number().int().min(0).max(4000).optional().default(0),
    vehicleNo: z.string().trim().max(20).optional(),
    transMode: z.enum(['1', '2', '3', '4']).optional().default('1'),
    testScenario: z.enum(['ewaybill_failed']).optional(),
  }),
  z.object({
    action: z.literal('cancel'),
    sellerGstin: z.string().trim().length(15),
    irn: z.string().trim().min(10).max(128),
    cancelReason: z.string().trim().max(4).optional().default('1'),
    cancelRemark: z.string().trim().max(100).optional().default('Order cancelled'),
  }),
  z.object({
    action: z.literal('recover_by_document'),
    sellerGstin: z.string().trim().length(15),
    docType: z.enum(['INV', 'CRN', 'DBN']).default('INV'),
    docNo: z.string().trim().min(1).max(16),
    docDate: z.string().trim().min(8).max(16),
  }),
])

function formatNicDate(iso?: string | null): string {
  const d = iso ? new Date(iso) : new Date()
  if (Number.isNaN(d.getTime())) return '01/01/2026'
  const dd = String(d.getDate()).padStart(2, '0')
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const yyyy = d.getFullYear()
  return `${dd}/${mm}/${yyyy}`
}

function buildInv01Payload(params: {
  order: any
  sellerEntity: any
  buyerGstin?: string | null
  includeEwaybill?: boolean
  distanceKm?: number
  vehicleNo?: string
  transMode?: string
}) {
  const { order, sellerEntity, buyerGstin, includeEwaybill, distanceKm, vehicleNo, transMode } =
    params
  const docNo = (order.invoice_number || order.order_number || `INV-${order.id.slice(0, 8)}`)
    .replace(/[^a-zA-Z0-9/-]/g, '')
    .slice(0, 16)
  const docDate = formatNicDate(order.created_at)
  const items = Array.isArray(order.order_items) ? order.order_items : []

  const totalGross = Number(order.total || 0)
  const { taxable: assVal, tax: totalTax } = computeInclusiveGstBreakdown(totalGross, {
    storedTaxAmount: order.tax_amount,
  })
  const sellerState = String(sellerEntity?.state_code || '29')
  const buyerPin = Number(String(order.shipping_address_json?.pincode || '560001').replace(/\D/g, '').slice(0, 6)) || 560001
  const buyerState = buyerGstin && /^\d{2}/.test(buyerGstin) ? buyerGstin.slice(0, 2) : sellerState
  const isInterState = buyerState !== sellerState

  const itemList = (items.length > 0 ? items : [{ quantity: 1, unit_price: totalGross }]).map(
    (it: any, idx: number) => {
      const qty = Number(it.quantity || 1)
      const unitGross = Number(it.final_unit_price ?? it.unit_price ?? totalGross)
      const lineTotal = unitGross * qty
      const { rate: gstRt, taxable: lineAss, tax: lineTax } = computeInclusiveGstBreakdown(lineTotal, {
        explicitRate: it.gst_rate ?? it.tax_rate ?? null,
        unitGross,
        quantity: qty,
      })
      return {
        SlNo: String(idx + 1),
        PrdDesc: String(it.product?.title || 'Luxury Apparel').slice(0, 100),
        IsServc: 'N',
        HsnCd: String(it.hsn_code || it.variant?.hsn_code || '62064000'),
        Qty: qty,
        Unit: 'NOS',
        UnitPrice: Number((lineAss / Math.max(1, qty)).toFixed(2)),
        TotAmt: lineAss,
        AssAmt: lineAss,
        GstRt: gstRt,
        IgstAmt: isInterState ? lineTax : 0,
        CgstAmt: isInterState ? 0 : Number((lineTax / 2).toFixed(2)),
        SgstAmt: isInterState ? 0 : Number((lineTax / 2).toFixed(2)),
        TotItemVal: Number(lineTotal.toFixed(2)),
      }
    }
  )

  const payload: Record<string, any> = {
    Version: '1.1',
    TranDtls: {
      TaxSch: 'GST',
      SupTyp: buyerGstin ? 'B2B' : 'B2C',
    },
    DocDtls: {
      Typ: 'INV',
      No: docNo,
      Dt: docDate,
    },
    SellerDtls: {
      Gstin: sellerEntity.gstin,
      LglNm: sellerEntity.legal_name,
      Addr1: 'Atelier Fulfillment Hub',
      Loc: 'Bengaluru',
      Pin: 560001,
      Stcd: sellerState,
    },
    BuyerDtls: {
      Gstin: buyerGstin || 'URP',
      LglNm: String(order.shipping_address?.split(',')[0] || 'Client').slice(0, 100),
      Pos: buyerState,
      Addr1: String(order.shipping_address || 'India').slice(0, 100),
      Loc: String(order.shipping_address_json?.city || 'Bengaluru').slice(0, 50),
      Pin: buyerPin,
      Stcd: buyerState,
    },
    ItemList: itemList,
    ValDtls: {
      AssVal: assVal,
      CgstVal: isInterState ? 0 : Number((totalTax / 2).toFixed(2)),
      SgstVal: isInterState ? 0 : Number((totalTax / 2).toFixed(2)),
      IgstVal: isInterState ? totalTax : 0,
      TotInvVal: Number(totalGross.toFixed(2)),
    },
  }

  if (includeEwaybill) {
    // NIC schema rejects empty strings in EwbDtls — omit unused keys entirely
    const ewbDtls: Record<string, any> = {
      Distance: distanceKm ?? 0,
      TransMode: transMode || '1',
    }
    if (vehicleNo && vehicleNo.trim()) {
      ewbDtls.VehNo = vehicleNo.replace(/[\s-]/g, '').toUpperCase()
      ewbDtls.VehType = 'R'
    }
    payload.EwbDtls = ewbDtls
  }

  return { payload, docNo, docDate }
}

export async function GET() {
  const auth = await requireAdminStaff()
  if (!auth.ok) return auth.response

  try {
    const supabase = createServiceRoleClient() as any
    const [einvoicesRes, ordersRes, entitiesRes] = await Promise.all([
      supabase.from('gst_einvoices').select('*').order('created_at', { ascending: false }).limit(100),
      supabase
        .from('orders')
        .select('id, order_number, invoice_number, total, tax_amount, status, shipping_address, created_at')
        .neq('status', 'cancelled')
        .order('created_at', { ascending: false })
        .limit(50),
      supabase.from('gst_entities').select('id, gstin, legal_name, state_code, is_primary, encrypted_einv_creds'),
    ])

    return NextResponse.json({
      success: true,
      einvoices: einvoicesRes.data || [],
      orders: ordersRes.data || [],
      entities: (entitiesRes.data || []).map((e: any) => ({
        id: e.id,
        gstin: e.gstin,
        legal_name: e.legal_name,
        state_code: e.state_code,
        is_primary: e.is_primary,
        has_einv_creds: Boolean(e.encrypted_einv_creds),
      })),
    })
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || 'Failed to load e-invoices' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAdminStaff({ allowedRoles: FILER_ROLES })
  if (!auth.ok) return auth.response

  const parsed = await parseJsonBody(req, einvoiceActionSchema)
  if (!parsed.ok) return parsed.response

  const supabase = createServiceRoleClient() as any
  const body = parsed.data

  const { data: sellerEntity } = await supabase
    .from('gst_entities')
    .select('*')
    .eq('gstin', body.sellerGstin.toUpperCase())
    .maybeSingle()

  if (!sellerEntity) {
    return NextResponse.json({ success: false, error: `Seller GSTIN ${body.sellerGstin} not registered` }, { status: 404 })
  }

  if (body.action === 'validate') {
    let payloadToValidate = body.payload
    if (!payloadToValidate && body.orderId) {
      const { data: order } = await supabase
        .from('orders')
        .select('*, order_items(*, product:products(id, title))')
        .eq('id', body.orderId)
        .maybeSingle()
      if (!order) return NextResponse.json({ success: false, error: 'Order not found' }, { status: 404 })
      payloadToValidate = buildInv01Payload({ order, sellerEntity, includeEwaybill: true }).payload
    }

    const res = await gstinApiRequest({
      method: 'POST',
      path: '/v1/einvoice/validate',
      body: { payload: payloadToValidate || {} },
      userId: auth.staff.userId,
      gstin: sellerEntity.gstin,
    })

    return NextResponse.json({ success: res.ok, validation: res.data, error: res.error }, { status: res.status })
  }

  const creds = sellerEntity.encrypted_einv_creds
    ? decryptPortalCreds(sellerEntity.encrypted_einv_creds)
    : null
  const testMode = isGstTestMode()

  if (!creds && !testMode) {
    return NextResponse.json(
      { success: false, error: `E-Invoice API credentials missing for ${sellerEntity.gstin}` },
      { status: 400 }
    )
  }

  const einvUser = creds?.username || 'sandbox_einv_user'
  const einvPass = creds?.password || 'sandbox_einv_pass'

  if (body.action === 'generate') {
    const { data: order } = await supabase
      .from('orders')
      .select('*, order_items(*, product:products(id, title))')
      .eq('id', body.orderId)
      .maybeSingle()

    if (!order) {
      return NextResponse.json({ success: false, error: 'Order not found' }, { status: 404 })
    }

    const { payload, docNo, docDate } = buildInv01Payload({
      order,
      sellerEntity,
      buyerGstin: body.buyerGstin,
      includeEwaybill: body.includeEwaybill,
      distanceKm: body.distanceKm,
      vehicleNo: body.vehicleNo,
      transMode: body.transMode,
    })

    const apiRes = await gstinApiRequest({
      method: 'POST',
      path: '/v1/einvoice',
      body: {
        gstin: sellerEntity.gstin,
        einv_username: einvUser,
        password: einvPass,
        payload,
        txn_type: 'INV',
        ...(testMode && body.testScenario ? { test_scenario: body.testScenario } : {}),
      },
      userId: auth.staff.userId,
      gstin: sellerEntity.gstin,
      allowTestMode: true,
    })

    if (!apiRes.ok) {
      return NextResponse.json(
        {
          success: false,
          error: mapGstinStatusMessage(apiRes.status, apiRes.error),
          errorCode: apiRes.errorCode,
          likelyCauses: apiRes.data?.likely_causes || null,
        },
        { status: apiRes.status }
      )
    }

    const d = apiRes.data
    const { data: savedRow, error: saveErr } = await supabase
      .from('gst_einvoices')
      .upsert(
        {
          order_id: order.id,
          seller_gstin: sellerEntity.gstin,
          doc_no: d.doc_no || docNo,
          doc_type: 'INV',
          doc_date: docDate,
          irn: d.irn,
          ack_no: d.ack_no ? String(d.ack_no) : null,
          ack_date: d.ack_date || null,
          signed_qr_text: d.qr_code_image || null,
          signed_invoice_jws: d.signed_invoice || null,
          irn_status: 'active',
          ewaybill_status: d.ewaybill_status || 'not_requested',
          ewaybill_no: d.ewaybill_no ? String(d.ewaybill_no) : null,
          ewaybill_valid_upto: d.ewaybill_valid_upto || null,
          ewaybill_error: d.ewaybill_error || null,
          test_mode: Boolean(d.test_mode ?? testMode),
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'seller_gstin,doc_type,doc_no' }
      )
      .select()
      .single()

    if (saveErr) {
      return NextResponse.json({ success: false, error: saveErr.message }, { status: 400 })
    }

    return NextResponse.json({
      success: true,
      einvoice: savedRow,
      alreadyExisted: Boolean(d.already_existed),
      creditsRemaining: apiRes.creditsRemaining,
    })
  }

  if (body.action === 'cancel') {
    const apiRes = await gstinApiRequest({
      method: 'POST',
      path: '/v1/einvoice/cancel',
      body: {
        gstin: sellerEntity.gstin,
        einv_username: einvUser,
        password: einvPass,
        irn: body.irn,
        cancel_reason: body.cancelReason,
        cancel_remark: body.cancelRemark,
      },
      userId: auth.staff.userId,
      gstin: sellerEntity.gstin,
      allowTestMode: true,
    })

    if (!apiRes.ok) {
      await supabase
        .from('gst_einvoices')
        .update({
          cancel_retry_pending: true,
          cancel_error: mapGstinStatusMessage(apiRes.status, apiRes.error),
          updated_at: new Date().toISOString(),
        })
        .eq('irn', body.irn)

      return NextResponse.json(
        { success: false, error: mapGstinStatusMessage(apiRes.status, apiRes.error) },
        { status: apiRes.status }
      )
    }

    await supabase
      .from('gst_einvoices')
      .update({
        irn_status: 'cancelled',
        cancel_retry_pending: false,
        cancel_error: null,
        updated_at: new Date().toISOString(),
      })
      .eq('irn', body.irn)

    return NextResponse.json({ success: true, result: apiRes.data })
  }

  // recover_by_document
  const apiRes = await gstinApiRequest({
    method: 'POST',
    path: '/v1/einvoice/by-document',
    body: {
      gstin: sellerEntity.gstin,
      einv_username: einvUser,
      password: einvPass,
      doc_type: body.docType,
      doc_no: body.docNo,
      doc_date: body.docDate,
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

  return NextResponse.json({ success: true, recovered: apiRes.data })
}
