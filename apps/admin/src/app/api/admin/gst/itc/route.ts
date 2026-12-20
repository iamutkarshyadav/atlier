import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { parseJsonBody } from '@/lib/validation'
import { gstinApiRequest, mapGstinStatusMessage } from '@/lib/gstinapi'
import { normalizeInvoiceNo } from '@/lib/gstBridge'
import { extractGstnInvoices, runFourWayMatchPure } from '@/lib/gstOutwardUtils'

export const dynamic = 'force-dynamic'

const PREPARER_ROLES = ['admin', 'store_manager', 'warehouse_manager'] as const

const itcActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('ims_fetch'),
    gstin: z.string().trim().length(15),
    retPeriod: z.string().regex(/^\d{6}$/),
    section: z.enum(['B2B', 'B2BA', 'CN', 'CNA', 'DN', 'DNA', 'ECOM', 'ECOMA']).default('B2B'),
    tolerance: z.coerce.number().min(0).max(50).optional().default(2),
  }),
  z.object({
    action: z.literal('ims_save'),
    gstin: z.string().trim().length(15),
    retPeriod: z.string().regex(/^\d{6}$/),
    invdata: z.record(z.string(), z.array(z.record(z.string(), z.unknown()))),
  }),
  z.object({
    action: z.literal('accept_all_matched'),
    gstin: z.string().trim().length(15),
    retPeriod: z.string().regex(/^\d{6}$/),
    section: z.enum(['B2B', 'B2BA', 'CN', 'CNA', 'DN', 'DNA', 'ECOM', 'ECOMA']).default('B2B'),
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
    tolerance: z.coerce.number().min(0).max(50).optional().default(2),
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



async function runAndPersistFourWayMatch(
  supabase: any,
  gstin: string,
  retPeriod: string,
  source: 'IMS' | '2B',
  section: string | null,
  rawPayload: any,
  tolerance: number
) {
  const gstnRows = extractGstnInvoices(rawPayload)
  const [{ data: bookInvoices }, { data: dbns }] = await Promise.all([
    supabase
      .from('purchase_tax_invoices')
      .select('id, supplier_gstin, supplier_inv_no, normalized_inv_no, taxable_value, igst, cgst, sgst, ret_period, supplier:suppliers(filing_frequency, name)')
      .eq('entity_gstin', gstin)
      .eq('ret_period', retPeriod),
    supabase
      .from('gst_credit_debit_notes')
      .select('reference_purchase_invoice_id')
      .eq('entity_gstin', gstin)
      .eq('direction', 'inward_dbn')
      .not('reference_purchase_invoice_id', 'is', null),
  ])

  const inwardDebitNoteRefs = new Set<string>(
    (dbns || []).map((d: any) => String(d.reference_purchase_invoice_id))
  )

  const matched = runFourWayMatchPure({
    gstnRows,
    bookInvoices: bookInvoices || [],
    inwardDebitNoteRefs,
    tolerance,
  })

  // Replace stale rows for this (gstin, retPeriod, source, section) and persist matched output
  let delQuery = supabase
    .from('gst_itc_reconciliation')
    .delete()
    .eq('gstin', gstin)
    .eq('ret_period', retPeriod)
    .eq('source', source)
  if (section) delQuery = delQuery.eq('section', section)
  await delQuery

  if (matched.rows.length > 0) {
    await supabase.from('gst_itc_reconciliation').insert(
      matched.rows.map((r) => ({
        gstin,
        ret_period: retPeriod,
        source,
        section,
        supplier_gstin: r.stin || null,
        invoice_no: r.inum || null,
        gstn_payload_json: r.raw || {},
        match_status: r.matchStatus,
        suggested_action: r.suggestedAction,
        purchase_tax_invoice_id: r.purchaseTaxInvoiceId,
        diff_json: r.diffJson,
      }))
    )
  }

  // Update purchase_tax_invoices match_status (keep payment hold locked unless explicitly accepted)
  for (const r of matched.rows) {
    if (!r.purchaseTaxInvoiceId) continue
    await supabase
      .from('purchase_tax_invoices')
      .update({
        match_status: r.matchStatus,
        match_diff_amount: Number(r.diffJson?.taxDiff ?? 0),
        updated_at: new Date().toISOString(),
      })
      .eq('id', r.purchaseTaxInvoiceId)
  }

  return matched
}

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
        const matchResult = await runAndPersistFourWayMatch(
          supabase,
          gstin,
          body.retPeriod,
          'IMS',
          body.section,
          {},
          body.tolerance
        )
        return NextResponse.json({
          success: true,
          empty: true,
          data: null,
          reconciliation: matchResult,
        })
      }
      return NextResponse.json(
        { success: false, error: mapGstinStatusMessage(apiRes.status, apiRes.error) },
        { status: apiRes.status }
      )
    }

    const matchResult = await runAndPersistFourWayMatch(
      supabase,
      gstin,
      body.retPeriod,
      'IMS',
      body.section,
      apiRes.data?.data || {},
      body.tolerance
    )

    return NextResponse.json({
      success: true,
      data: apiRes.data?.data || {},
      reconciliation: matchResult,
    })
  }

  if (body.action === 'accept_all_matched') {
    const { data: matchedRows } = await supabase
      .from('gst_itc_reconciliation')
      .select('*')
      .eq('gstin', gstin)
      .eq('ret_period', body.retPeriod)
      .eq('source', 'IMS')
      .eq('section', body.section)
      .eq('match_status', 'MATCHED')

    const rows = matchedRows || []
    if (rows.length === 0) {
      return NextResponse.json({ success: true, acceptedCount: 0, message: 'No MATCHED rows ready to accept.' })
    }

    const sectionKey = body.section.toLowerCase()
    const invdata = {
      [sectionKey]: rows.map((r: any) => ({
        ...(r.gstn_payload_json || {}),
        stin: r.supplier_gstin,
        inum: r.invoice_no,
        action: 'A',
      })),
    }

    const apiRes = await gstinApiRequest({
      method: 'POST',
      path: '/v1/ims/save',
      body: { gstin, ret_period: body.retPeriod, invdata },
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

    const ptiIds = rows.map((r: any) => r.purchase_tax_invoice_id).filter(Boolean)
    if (ptiIds.length > 0) {
      await supabase
        .from('purchase_tax_invoices')
        .update({ gst_payment_hold: false, updated_at: new Date().toISOString() })
        .in('id', ptiIds)
    }

    await supabase
      .from('gst_itc_reconciliation')
      .update({
        ims_action: 'A',
        ims_ref_id: apiRes.data?.ref_id || null,
        updated_at: new Date().toISOString(),
      })
      .in(
        'id',
        rows.map((r: any) => r.id)
      )

    return NextResponse.json({
      success: true,
      acceptedCount: rows.length,
      releasedHolds: ptiIds.length,
      refId: apiRes.data?.ref_id || null,
    })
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

    // Release gst_payment_hold on any invoices explicitly accepted ('A')
    if (body.action === 'ims_save') {
      const acceptedPairs: Array<{ stin: string; normInv: string }> = []
      for (const items of Object.values(body.invdata)) {
        for (const it of items) {
          if (String(it.action || '') === 'A' && it.stin && it.inum) {
            acceptedPairs.push({
              stin: String(it.stin).toUpperCase(),
              normInv: normalizeInvoiceNo(String(it.inum)),
            })
          }
        }
      }
      for (const pair of acceptedPairs) {
        await supabase
          .from('purchase_tax_invoices')
          .update({ gst_payment_hold: false, updated_at: new Date().toISOString() })
          .eq('entity_gstin', gstin)
          .eq('supplier_gstin', pair.stin)
          .eq('normalized_inv_no', pair.normInv)
          .eq('ret_period', body.retPeriod)
      }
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

    const matchResult = await runAndPersistFourWayMatch(
      supabase,
      gstin,
      body.retPeriod,
      '2B',
      null,
      apiRes.data?.data || {},
      body.tolerance
    )

    return NextResponse.json({
      success: true,
      data: apiRes.data?.data || {},
      reconciliation: matchResult,
    })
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
