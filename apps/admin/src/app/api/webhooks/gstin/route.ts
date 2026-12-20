import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { verifyGstinWebhookSignature } from '@/lib/gstOutwardUtils'

export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  try {
    const secret = process.env.GSTIN_WEBHOOK_SECRET?.trim() || ''
    if (!secret) {
      return NextResponse.json(
        { error: 'GSTIN_WEBHOOK_SECRET is not configured on server' },
        { status: 503 }
      )
    }

    // Fix #6: Always read raw body bytes before JSON parsing
    const rawBody = await request.text()
    const timestamp = request.headers.get('x-gstinapi-timestamp') || ''
    const signatureHeader = request.headers.get('x-gstinapi-signature') || ''

    if (!verifyGstinWebhookSignature({ secret, timestamp, rawBody, signatureHeader })) {
      return NextResponse.json({ error: 'Invalid webhook signature' }, { status: 401 })
    }

    const payload = JSON.parse(rawBody || '{}')
    const events: any[] = Array.isArray(payload?.events) ? payload.events : []
    const supabase = createServiceRoleClient() as any

    let processed = 0
    for (const evt of events) {
      const gstin = String(evt?.gstin || '').trim().toUpperCase()
      const eventType = String(evt?.event_type || '')
      if (!gstin) continue

      if (eventType === 'status_changed') {
        const nextRaw = String(evt?.new_value || '')
        const normalized =
          /cancel/i.test(nextRaw)
            ? 'Cancelled'
            : /suspend/i.test(nextRaw)
              ? 'Suspended'
              : /active/i.test(nextRaw)
                ? 'Active'
                : 'Unknown'

        await supabase
          .from('suppliers')
          .update({
            gst_status: normalized,
            last_gst_verified_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq('gstin', gstin)

        if (normalized === 'Cancelled' || normalized === 'Suspended') {
          await supabase
            .from('purchase_tax_invoices')
            .update({
              gst_payment_hold: true,
              updated_at: new Date().toISOString(),
            })
            .eq('supplier_gstin', gstin)
        }
      } else if (eventType === 'filing_band_changed') {
        const nextBand = /quarter|qrmp/i.test(String(evt?.new_value || ''))
          ? 'Quarterly'
          : /month/i.test(String(evt?.new_value || ''))
            ? 'Monthly'
            : 'Unknown'
        await supabase
          .from('suppliers')
          .update({ filing_frequency: nextBand, updated_at: new Date().toISOString() })
          .eq('gstin', gstin)
      }

      await supabase.from('gst_api_audit_logs').insert({
        gstin,
        endpoint: `WEBHOOK:${eventType || 'monitoring.changes'}`,
        http_status: 200,
        credits_charged: 0,
        test_mode: false,
        ref_id: evt?.id ? String(evt.id) : null,
      })

      processed += 1
    }

    return NextResponse.json({ ok: true, processed })
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Webhook processing error' }, { status: 400 })
  }
}
