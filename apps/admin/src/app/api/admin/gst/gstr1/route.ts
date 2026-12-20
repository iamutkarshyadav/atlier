import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { parseJsonBody } from '@/lib/validation'
import { gstinApiRequest, isGstTestMode, mapGstinStatusMessage } from '@/lib/gstinapi'

export const dynamic = 'force-dynamic'

const PREPARER_ROLES = ['admin', 'store_manager', 'warehouse_manager'] as const
const FILER_ROLES = ['admin'] as const

const gstr1ActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('save'),
    gstin: z.string().trim().length(15),
    retPeriod: z.string().regex(/^\d{6}$/, 'retPeriod must be MMYYYY'),
    pan: z.string().trim().length(10),
    payload: z.record(z.string(), z.unknown()).optional(),
  }),
  z.object({
    action: z.literal('resume'),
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
  }),
])

function toNicDate(iso?: string | null): string {
  const d = iso ? new Date(iso) : new Date()
  if (Number.isNaN(d.getTime())) return '01-01-2026'
  const dd = String(d.getDate()).padStart(2, '0')
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  return `${dd}-${mm}-${d.getFullYear()}`
}

async function compileGstr1FromOrders(supabase: any, gstin: string, retPeriod: string) {
  const mm = parseInt(retPeriod.slice(0, 2), 10)
  const yyyy = parseInt(retPeriod.slice(2, 6), 10)
  const start = new Date(Date.UTC(yyyy, mm - 1, 1)).toISOString()
  const end = new Date(Date.UTC(yyyy, mm, 1)).toISOString()
  const sellerState = gstin.slice(0, 2)

  const { data: orders } = await supabase
    .from('orders')
    .select(
      'id, order_number, invoice_number, total, original_total, tax_amount, status, shipping_address_json, created_at, order_items(*, product:products(id, title))'
    )
    .neq('status', 'cancelled')
    .gte('created_at', start)
    .lt('created_at', end)

  const list = orders || []
  const b2bByCtin = new Map<string, any[]>()
  const cdnrByCtin = new Map<string, any[]>()
  const b2csMap = new Map<string, { sply_ty: string; rt: number; typ: string; pos: string; txval: number; iamt: number; camt: number; samt: number; csamt: number }>()
  const hsnMap = new Map<string, { hsn_sc: string; uqc: string; qty: number; txval: number; iamt: number; camt: number; samt: number; csamt: number }>()

  let totalValue = 0
  let totalTax = 0
  let b2bTaxable = 0
  let b2csTaxable = 0
  let cdnrValue = 0

  for (const ord of list) {
    const gross = Number(ord.total || 0)
    const tax = Number(ord.tax_amount ?? Math.round((gross * 12) / 112))
    const taxable = Number((gross - tax).toFixed(2))
    totalValue += gross
    totalTax += tax

    const rawBuyerGstin = String(ord.shipping_address_json?.gstin || '').trim().toUpperCase()
    const isB2B = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(rawBuyerGstin)
    const pos = isB2B
      ? rawBuyerGstin.slice(0, 2)
      : String(ord.shipping_address_json?.state_code || sellerState).padStart(2, '0')
    const isInter = pos !== sellerState
    const sply_ty = isInter ? 'INTER' : 'INTRA'
    const rt = 12

    if (isB2B) {
      b2bTaxable += taxable
      const invEntry = {
        inum: (ord.invoice_number || ord.order_number || `INV-${ord.id.slice(0, 8)}`).slice(0, 16),
        idt: toNicDate(ord.created_at),
        val: Number(gross.toFixed(2)),
        pos,
        rchrg: 'N',
        inv_typ: 'R',
        itms: [
          {
            num: 1201,
            itm_det: {
              txval: taxable,
              rt,
              iamt: isInter ? Number(tax.toFixed(2)) : 0,
              camt: isInter ? 0 : Number((tax / 2).toFixed(2)),
              samt: isInter ? 0 : Number((tax / 2).toFixed(2)),
              csamt: 0,
            },
          },
        ],
      }
      const existing = b2bByCtin.get(rawBuyerGstin) || []
      existing.push(invEntry)
      b2bByCtin.set(rawBuyerGstin, existing)

      // Credit note if order was partially returned/adjusted
      if (ord.original_total && Number(ord.original_total) > gross) {
        const diff = Number((Number(ord.original_total) - gross).toFixed(2))
        const diffTax = Number(((diff * 12) / 112).toFixed(2))
        const diffTaxable = Number((diff - diffTax).toFixed(2))
        cdnrValue += diff
        const notes = cdnrByCtin.get(rawBuyerGstin) || []
        notes.push({
          ntty: 'C',
          nt_num: `CN-${invEntry.inum}`.slice(0, 16),
          nt_dt: toNicDate(ord.created_at),
          val: diff,
          pos,
          rchrg: 'N',
          inv_typ: 'R',
          itms: [
            {
              num: 1201,
              itm_det: {
                txval: diffTaxable,
                rt,
                iamt: isInter ? diffTax : 0,
                camt: isInter ? 0 : Number((diffTax / 2).toFixed(2)),
                samt: isInter ? 0 : Number((diffTax / 2).toFixed(2)),
                csamt: 0,
              },
            },
          ],
        })
        cdnrByCtin.set(rawBuyerGstin, notes)
      }
    } else {
      b2csTaxable += taxable
      const key = `${pos}:${sply_ty}:${rt}`
      const cur = b2csMap.get(key) || {
        sply_ty,
        rt,
        typ: 'OE',
        pos,
        txval: 0,
        iamt: 0,
        camt: 0,
        samt: 0,
        csamt: 0,
      }
      cur.txval = Number((cur.txval + taxable).toFixed(2))
      if (isInter) cur.iamt = Number((cur.iamt + tax).toFixed(2))
      else {
        cur.camt = Number((cur.camt + tax / 2).toFixed(2))
        cur.samt = Number((cur.samt + tax / 2).toFixed(2))
      }
      b2csMap.set(key, cur)
    }

    // HSN summary across line items
    const items = Array.isArray(ord.order_items) && ord.order_items.length > 0
      ? ord.order_items
      : [{ quantity: 1, unit_price: gross, hsn_code: '6201' }]

    for (const it of items) {
      const qty = Number(it.quantity || 1)
      const lineGross = Number(it.final_unit_price ?? it.unit_price ?? 0) * qty
      const lineTaxable = Number((lineGross / 1.12).toFixed(2))
      const lineTax = Number((lineGross - lineTaxable).toFixed(2))
      const hsnSc = String(it.hsn_code || '6201').replace(/\D/g, '').slice(0, 8) || '6201'
      const curHsn = hsnMap.get(hsnSc) || {
        hsn_sc: hsnSc,
        uqc: 'NOS',
        qty: 0,
        txval: 0,
        iamt: 0,
        camt: 0,
        samt: 0,
        csamt: 0,
      }
      curHsn.qty += qty
      curHsn.txval = Number((curHsn.txval + lineTaxable).toFixed(2))
      if (isInter) curHsn.iamt = Number((curHsn.iamt + lineTax).toFixed(2))
      else {
        curHsn.camt = Number((curHsn.camt + lineTax / 2).toFixed(2))
        curHsn.samt = Number((curHsn.samt + lineTax / 2).toFixed(2))
      }
      hsnMap.set(hsnSc, curHsn)
    }
  }

  const b2b = Array.from(b2bByCtin.entries()).map(([ctin, inv]) => ({ ctin, inv }))
  const cdnr = Array.from(cdnrByCtin.entries()).map(([ctin, nt]) => ({ ctin, nt }))
  const b2cs = Array.from(b2csMap.values())
  const hsnData = Array.from(hsnMap.values()).map((row, idx) => ({ num: idx + 1, ...row }))

  return {
    compiledSummary: {
      orderCount: list.length,
      totalValue: Number(totalValue.toFixed(2)),
      totalTax: Number(totalTax.toFixed(2)),
      taxableValue: Number((totalValue - totalTax).toFixed(2)),
      tables: {
        b2b: { count: b2b.reduce((s, x) => s + x.inv.length, 0), taxable: Number(b2bTaxable.toFixed(2)) },
        b2cs: { count: b2cs.length, taxable: Number(b2csTaxable.toFixed(2)) },
        cdnr: { count: cdnr.reduce((s, x) => s + x.nt.length, 0), value: Number(cdnrValue.toFixed(2)) },
        hsn: { count: hsnData.length },
      },
    },
    payload: {
      gstin,
      fp: retPeriod,
      b2b,
      b2cs,
      cdnr,
      hsn: { data: hsnData },
    },
  }
}

export async function GET(req: NextRequest) {
  const auth = await requireAdminStaff()
  if (!auth.ok) return auth.response

  const { searchParams } = new URL(req.url)
  const gstin = (searchParams.get('gstin') || '').trim().toUpperCase()
  const retPeriod = (searchParams.get('retPeriod') || '').trim()

  if (!gstin || !/^\d{6}$/.test(retPeriod)) {
    return NextResponse.json({ success: false, error: 'Valid gstin and retPeriod (MMYYYY) required' }, { status: 400 })
  }

  const supabase = createServiceRoleClient() as any
  const [{ data: periodRow }, compiled] = await Promise.all([
    supabase
      .from('gst_return_periods')
      .select('*')
      .eq('gstin', gstin)
      .eq('ret_period', retPeriod)
      .eq('return_type', 'GSTR1')
      .maybeSingle(),
    compileGstr1FromOrders(supabase, gstin, retPeriod),
  ])

  return NextResponse.json({
    success: true,
    period: periodRow || null,
    compiledSummary: compiled.compiledSummary,
    compiledPayload: compiled.payload,
  })
}

export async function POST(req: NextRequest) {
  const parsed = await parseJsonBody(req, gstr1ActionSchema)
  if (!parsed.ok) return parsed.response

  const body = parsed.data
  const auth = await requireAdminStaff({
    allowedRoles: body.action === 'file' ? FILER_ROLES : PREPARER_ROLES,
  })
  if (!auth.ok) return auth.response

  const supabase = createServiceRoleClient() as any
  const gstin = body.gstin.toUpperCase()
  const testMode = isGstTestMode()

  if (body.action === 'save') {
    const compiled = body.payload
      ? { payload: body.payload }
      : await compileGstr1FromOrders(supabase, gstin, body.retPeriod)

    const apiRes = await gstinApiRequest({
      method: 'POST',
      path: '/v1/gstr1/save',
      body: {
        gstin,
        ret_period: body.retPeriod,
        pan: body.pan.toUpperCase(),
        payload: compiled.payload,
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
          reconnectUrl: apiRes.data?.reconnect_url || null,
        },
        { status: apiRes.status }
      )
    }

    const isProcessing = apiRes.status === 202 || apiRes.data?.status === 'processing'
    const summaryObj = apiRes.data?.summary || null

    const { data: savedPeriod, error: dbErr } = await supabase
      .from('gst_return_periods')
      .upsert(
        {
          gstin,
          ret_period: body.retPeriod,
          return_type: 'GSTR1',
          status: isProcessing ? 'SAVING' : 'SAVED_PREVIEW',
          pending_ref_id: apiRes.data?.ref_id || null,
          pending_stage: apiRes.data?.stage || null,
          saved_summary_json: summaryObj,
          chksum: summaryObj?.chksum || null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'gstin,ret_period,return_type' }
      )
      .select()
      .single()

    if (dbErr) {
      return NextResponse.json({ success: false, error: dbErr.message }, { status: 400 })
    }

    return NextResponse.json({
      success: true,
      processing: isProcessing,
      period: savedPeriod,
      awaitingEvcOtp: Boolean(apiRes.data?.awaiting_evc_otp),
    })
  }

  const { data: existing } = await supabase
    .from('gst_return_periods')
    .select('*')
    .eq('gstin', gstin)
    .eq('ret_period', body.retPeriod)
    .eq('return_type', 'GSTR1')
    .maybeSingle()

  if (!existing) {
    return NextResponse.json({ success: false, error: 'GSTR-1 period record not found' }, { status: 404 })
  }

  if (body.action === 'resume') {
    if (!existing.pending_ref_id) {
      return NextResponse.json({ success: false, error: 'No pending ref_id to resume' }, { status: 400 })
    }

    // Per API docs: omit payload when resuming after 202
    const apiRes = await gstinApiRequest({
      method: 'POST',
      path: '/v1/gstr1/save',
      body: {
        gstin,
        ret_period: body.retPeriod,
        pan: body.pan.toUpperCase(),
        ref_id: existing.pending_ref_id,
        stage: existing.pending_stage,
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

    const isProcessing = apiRes.status === 202 || apiRes.data?.status === 'processing'
    const summaryObj = apiRes.data?.summary || existing.saved_summary_json

    const { data: updated } = await supabase
      .from('gst_return_periods')
      .update({
        status: isProcessing ? 'SAVING' : 'SAVED_PREVIEW',
        saved_summary_json: summaryObj,
        chksum: summaryObj?.chksum || existing.chksum,
        updated_at: new Date().toISOString(),
      })
      .eq('id', existing.id)
      .select()
      .single()

    return NextResponse.json({ success: true, processing: isProcessing, period: updated })
  }

  // file
  if (existing.status === 'FILED') {
    return NextResponse.json({ success: false, error: 'GSTR-1 for this period is already FILED' }, { status: 409 })
  }
  if (!existing.saved_summary_json) {
    return NextResponse.json({ success: false, error: 'Save & preview GSTR-1 before filing' }, { status: 400 })
  }

  const apiRes = await gstinApiRequest({
    method: 'POST',
    path: '/v1/gstr1/file',
    body: {
      gstin,
      ret_period: body.retPeriod,
      pan: body.pan.toUpperCase(),
      evc_otp: body.evcOtp,
      summary: existing.saved_summary_json,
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

  const { data: filedRow } = await supabase
    .from('gst_return_periods')
    .update({
      status: 'FILED',
      filed_ref_id: apiRes.data?.ref_id || (testMode ? 'TEST-GSTR1-FILED' : null),
      filed_by: auth.staff.userId,
      filed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', existing.id)
    .select()
    .single()

  return NextResponse.json({
    success: true,
    period: filedRow,
    creditsRemaining: apiRes.creditsRemaining,
  })
}
