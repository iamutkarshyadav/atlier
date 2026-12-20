import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { parseJsonBody, uuidSchema } from '@/lib/validation'
import { decryptPortalCreds, gstinApiRequest, isGstTestMode, mapGstinStatusMessage } from '@/lib/gstinapi'

export const dynamic = 'force-dynamic'

const incomingEwbSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('sync'),
    gstin: z.string().trim().length(15),
    date: z.string().trim().regex(/^\d{2}\/\d{2}\/\d{4}$/, 'Date must be dd/MM/yyyy'),
  }),
  z.object({
    action: z.literal('details'),
    gstin: z.string().trim().length(15),
    ewaybillNo: z.string().trim().min(6).max(20),
  }),
  z.object({
    action: z.literal('reject'),
    gstin: z.string().trim().length(15),
    ewaybillNo: z.string().trim().min(6).max(20),
  }),
  z.object({
    action: z.literal('create_asn'),
    locationId: uuidSchema,
    supplierGstin: z.string().trim().length(15),
    ewaybillNo: z.string().trim().min(6).max(20),
    docNo: z.string().trim().max(50).optional(),
    docDate: z.string().trim().max(20).optional(),
  }),
])

async function getEwbCreds(supabase: any, gstin: string) {
  const { data: entity } = await supabase
    .from('gst_entities')
    .select('gstin, encrypted_ewb_creds')
    .eq('gstin', gstin)
    .maybeSingle()
  const creds = entity?.encrypted_ewb_creds ? decryptPortalCreds(entity.encrypted_ewb_creds) : null
  return creds
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, incomingEwbSchema)
    if (!parsed.ok) return parsed.response

    const body = parsed.data
    const supabase = createServiceRoleClient() as any

    if (body.action === 'create_asn') {
      const supGstin = body.supplierGstin.toUpperCase()
      const { data: supplier } = await supabase
        .from('suppliers')
        .select('id, name')
        .eq('gstin', supGstin)
        .maybeSingle()

      if (!supplier) {
        return NextResponse.json(
          {
            success: false,
            error: `No supplier found with GSTIN ${supGstin}. Register the supplier first before pre-filling an ASN.`,
          },
          { status: 404 }
        )
      }

      const inboundNo = `ASN-EWB-${body.ewaybillNo.slice(-6)}-${Date.now().toString().slice(-4)}`
      const { data: asn, error: asnErr } = await supabase
        .from('inbound_shipments')
        .insert({
          inbound_number: inboundNo,
          asn_number: inboundNo,
          supplier_id: supplier.id,
          location_id: body.locationId,
          supplier_invoice_no: body.docNo || null,
          receiving_mode: 'blind',
          asn_status: 'scheduled',
          status: 'draft',
          notes: `Pre-filled from Incoming E-Way Bill #${body.ewaybillNo}${body.docDate ? ` (Doc Date: ${body.docDate})` : ''}`,
          is_received: false,
        })
        .select()
        .single()

      if (asnErr) {
        return NextResponse.json({ success: false, error: asnErr.message }, { status: 400 })
      }

      return NextResponse.json({ success: true, asn }, { status: 201 })
    }

    const gstin = body.gstin.toUpperCase()
    const creds = await getEwbCreds(supabase, gstin)
    const testMode = isGstTestMode()

    if (!creds && !testMode) {
      return NextResponse.json(
        { success: false, error: 'E-Way Bill API credentials are not configured for this GSTIN entity.' },
        { status: 409 }
      )
    }

    const authFields = {
      gstin,
      gstin_username: creds?.username || 'test_ewb_user',
      password: creds?.password || 'test_ewb_pass',
    }

    if (body.action === 'sync') {
      const apiRes = await gstinApiRequest({
        method: 'POST',
        path: '/v1/ewaybill/other-party/list',
        body: { ...authFields, date: body.date },
        userId: auth.staff.userId,
        gstin,
        allowTestMode: true,
      })

      if (!apiRes.ok) {
        if (testMode) {
          return NextResponse.json({
            success: true,
            testMode: true,
            ewaybills: [
              {
                ewbNo: 351000000123,
                ewbDate: `${body.date} 10:50:00 AM`,
                status: 'ACT',
                genGstin: '27AAPFU0939F1ZV',
                docNo: 'INV-TEST-1001',
                docDate: body.date,
                delPlace: 'BENGALURU',
                delPinCode: 560001,
                delStateCode: 29,
                validUpto: `${body.date} 11:59:00 PM`,
                rejectStatus: 'N',
              },
            ],
            note: 'Simulated incoming EWB (GST_TEST_MODE=true)',
          })
        }
        return NextResponse.json(
          { success: false, error: mapGstinStatusMessage(apiRes.status, apiRes.error) },
          { status: apiRes.status }
        )
      }

      return NextResponse.json({
        success: true,
        count: apiRes.data?.count ?? (apiRes.data?.ewaybills?.length || 0),
        ewaybills: apiRes.data?.ewaybills || [],
        creditsRemaining: apiRes.creditsRemaining,
      })
    }

    if (body.action === 'details') {
      const apiRes = await gstinApiRequest({
        method: 'POST',
        path: '/v1/ewaybill/details',
        body: { ...authFields, ewaybill_no: body.ewaybillNo },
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
      return NextResponse.json({ success: true, details: apiRes.data?.data || apiRes.data })
    }

    // reject (within 72-hour NIC window)
    const apiRes = await gstinApiRequest({
      method: 'POST',
      path: '/v1/ewaybill/reject',
      body: { ...authFields, ewaybill_no: body.ewaybillNo },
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
    return NextResponse.json({ success: true, message: `E-Way Bill ${body.ewaybillNo} rejected.` })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Incoming E-Way Bill operation failed' },
      { status: 500 }
    )
  }
}
