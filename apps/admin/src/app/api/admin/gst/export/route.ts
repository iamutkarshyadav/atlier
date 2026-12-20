import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { requireAdminStaff } from '@/lib/adminAuth'
import {
  computeInclusiveGstBreakdown,
  orderBelongsToLocationSet,
  resolveLocationIdsForGstin,
} from '@/lib/gstOutwardUtils'

export const dynamic = 'force-dynamic'

function csvEscape(val: unknown): string {
  const s = String(val ?? '')
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`
  }
  return s
}

function toCsv(headers: string[], rows: unknown[][]): string {
  return [
    headers.map(csvEscape).join(','),
    ...rows.map((r) => r.map(csvEscape).join(',')),
  ].join('\n')
}

export async function GET(req: NextRequest) {
  const auth = await requireAdminStaff()
  if (!auth.ok) return auth.response

  const { searchParams } = new URL(req.url)
  const type = (searchParams.get('type') || 'purchases').toLowerCase()
  const retPeriod = (searchParams.get('retPeriod') || '').trim()
  const gstin = (searchParams.get('gstin') || '').trim().toUpperCase()

  const supabase = createServiceRoleClient() as any

  if (type === 'sales') {
    let query = supabase
      .from('orders')
      .select('order_number, invoice_number, total, tax_amount, status, created_at, fulfillment_location_id, source_location_id, shipping_address_json')
      .neq('status', 'cancelled')
      .order('created_at', { ascending: false })
      .limit(1000)

    if (/^\d{6}$/.test(retPeriod)) {
      const mm = parseInt(retPeriod.slice(0, 2), 10)
      const yyyy = parseInt(retPeriod.slice(2, 6), 10)
      query = query
        .gte('created_at', new Date(Date.UTC(yyyy, mm - 1, 1)).toISOString())
        .lt('created_at', new Date(Date.UTC(yyyy, mm, 1)).toISOString())
    }

    const [locIds, { data }] = await Promise.all([
      gstin ? resolveLocationIdsForGstin(supabase, gstin) : Promise.resolve(null),
      query,
    ])
    const rows = locIds ? (data || []).filter((o: any) => orderBelongsToLocationSet(o, new Set(locIds))) : data || []
    const csv = toCsv(
      ['Order No', 'Invoice No', 'Date', 'Buyer GSTIN', 'POS', 'GST Rate %', 'Gross', 'Tax', 'Taxable', 'Status'],
      rows.map((o: any) => {
        const gross = Number(o.total || 0)
        const { rate, taxable, tax } = computeInclusiveGstBreakdown(gross, {
          storedTaxAmount: o.tax_amount,
        })
        return [
          o.order_number,
          o.invoice_number,
          String(o.created_at || '').slice(0, 10),
          o.shipping_address_json?.gstin || '',
          o.shipping_address_json?.state_code || '',
          rate,
          gross.toFixed(2),
          tax.toFixed(2),
          taxable.toFixed(2),
          o.status,
        ]
      })
    )
    return new NextResponse(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="gst-sales-${retPeriod || 'all'}.csv"`,
      },
    })
  }

  if (type === 'itc_recon') {
    let query = supabase.from('gst_itc_reconciliation').select('*').order('created_at', { ascending: false }).limit(1000)
    if (/^\d{6}$/.test(retPeriod)) query = query.eq('ret_period', retPeriod)
    if (gstin) query = query.eq('gstin', gstin)
    const { data } = await query
    const csv = toCsv(
      ['GSTIN', 'Period', 'Source', 'Supplier GSTIN', 'Invoice No', 'Match Status', 'Suggested Action', 'IMS Action'],
      (data || []).map((r: any) => [
        r.gstin,
        r.ret_period,
        r.source,
        r.supplier_gstin || '',
        r.invoice_no || '',
        r.match_status,
        r.suggested_action || '',
        r.ims_action || '',
      ])
    )
    return new NextResponse(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="gst-itc-recon-${retPeriod || 'all'}.csv"`,
      },
    })
  }

  // Default: purchases
  let query = supabase
    .from('purchase_tax_invoices')
    .select('*')
    .order('supplier_inv_date', { ascending: false })
    .limit(1000)
  if (/^\d{6}$/.test(retPeriod)) query = query.eq('ret_period', retPeriod)
  if (gstin) query = query.eq('entity_gstin', gstin)

  const { data } = await query
  const csv = toCsv(
    ['Entity GSTIN', 'Supplier GSTIN', 'Invoice No', 'Invoice Date', 'FY', 'Period', 'Taxable', 'IGST', 'CGST', 'SGST', 'IRN Status', 'ITC Eligibility', 'Match Status', 'Payment Hold', 'MSME Due'],
    (data || []).map((p: any) => [
      p.entity_gstin,
      p.supplier_gstin,
      p.supplier_inv_no,
      p.supplier_inv_date,
      p.fy,
      p.ret_period,
      p.taxable_value,
      p.igst,
      p.cgst,
      p.sgst,
      p.irn_verification_status,
      p.itc_eligibility,
      p.match_status,
      p.gst_payment_hold ? 'YES' : 'NO',
      p.msme_due_date || '',
    ])
  )
  return new NextResponse(csv, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="gst-purchases-${retPeriod || 'all'}.csv"`,
    },
  })
}
