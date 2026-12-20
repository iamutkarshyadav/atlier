import { decryptPortalCreds, gstinApiRequest } from './gstinapi'
import { deriveRetPeriod, GSTIN_FORMAT_REGEX_EXPORT } from './gstOutwardUtils'

export { GSTIN_FORMAT_REGEX_EXPORT }

/**
 * Fix #5: Non-blocking tax hook executed AFTER order cancellation/restock is committed.
 * - If active IRN is < 24h old: calls /v1/einvoice/cancel (+ /v1/ewaybill/cancel).
 *   On upstream failure, sets cancel_retry_pending=true on gst_einvoices instead of failing cancellation.
 * - If active IRN is >= 24h old (or no IRN exists on a delivered/invoiced order): creates outward_crn draft.
 */
export async function handleOrderCancellationTaxHook(
  supabase: any,
  params: { orderId: string; userId?: string | null; reason?: string }
): Promise<{ action: 'none' | 'irn_cancelled' | 'cancel_retry_pending' | 'crn_created'; noteNo?: string }> {
  try {
    const { data: einv } = await supabase
      .from('gst_einvoices')
      .select('*')
      .eq('order_id', params.orderId)
      .eq('irn_status', 'active')
      .maybeSingle()

    const { data: order } = await supabase
      .from('orders')
      .select('id, order_number, total, tax_amount, fulfillment_location_id, shipping_address_json, created_at')
      .eq('id', params.orderId)
      .maybeSingle()

    if (!einv && !order) return { action: 'none' }

    if (einv) {
      const ackMs = einv.ack_date ? new Date(einv.ack_date).getTime() : NaN
      const ageHours = Number.isNaN(ackMs) ? 0 : (Date.now() - ackMs) / 3600000

      if (ageHours < 24 && einv.irn) {
        const { data: entity } = await supabase
          .from('gst_entities')
          .select('gstin, encrypted_einv_creds, encrypted_ewb_creds')
          .eq('gstin', einv.seller_gstin)
          .maybeSingle()

        const einvCreds = entity?.encrypted_einv_creds
          ? decryptPortalCreds(entity.encrypted_einv_creds)
          : null

        if (!einvCreds) {
          await supabase
            .from('gst_einvoices')
            .update({
              cancel_retry_pending: true,
              cancel_error: 'E-invoice credentials not configured for automated cancel.',
              updated_at: new Date().toISOString(),
            })
            .eq('id', einv.id)
          return { action: 'cancel_retry_pending' }
        }

        const cancelRes = await gstinApiRequest({
          method: 'POST',
          path: '/v1/einvoice/cancel',
          userId: params.userId || null,
          gstin: einv.seller_gstin,
          allowTestMode: true,
          body: {
            gstin: einv.seller_gstin,
            einv_username: einvCreds.username,
            password: einvCreds.password,
            irn: einv.irn,
            cancel_rsn: '1',
            cancel_rem: params.reason || 'Order cancelled within 24h window',
          },
        })

        if (!cancelRes.ok) {
          await supabase
            .from('gst_einvoices')
            .update({
              cancel_retry_pending: true,
              cancel_error: cancelRes.error || `HTTP ${cancelRes.status}`,
              updated_at: new Date().toISOString(),
            })
            .eq('id', einv.id)
          return { action: 'cancel_retry_pending' }
        }

        await supabase
          .from('gst_einvoices')
          .update({
            irn_status: 'cancelled',
            cancel_retry_pending: false,
            cancel_error: null,
            updated_at: new Date().toISOString(),
          })
          .eq('id', einv.id)

        // Best-effort cancel linked E-Way Bill if present
        if (einv.ewaybill_no && entity?.encrypted_ewb_creds) {
          const ewbCreds = decryptPortalCreds(entity.encrypted_ewb_creds)
          if (ewbCreds) {
            await gstinApiRequest({
              method: 'POST',
              path: '/v1/ewaybill/cancel',
              userId: params.userId || null,
              gstin: einv.seller_gstin,
              allowTestMode: true,
              body: {
                gstin: einv.seller_gstin,
                gstin_username: ewbCreds.username,
                password: ewbCreds.password,
                ewaybill_no: einv.ewaybill_no,
                cancel_rsn_code: 2,
                cancel_rmrk: 'Order cancelled',
              },
            }).catch(() => null)
          }
        }
        return { action: 'irn_cancelled' }
      }
    }

    // >= 24h after IRN ack -> create outward Credit Note (outward_crn)
    if (order && Number(order.total || 0) > 0) {
      const crn = await createOutwardCreditNoteForReturn(supabase, {
        orderId: order.id,
        grossRefundAmount: Number(order.total),
        reason: params.reason || `Order ${order.order_number || order.id.slice(0, 8)} cancelled after 24h`,
        userId: params.userId || null,
      })
      if (crn.success) return { action: 'crn_created', noteNo: crn.noteNo }
    }

    return { action: 'none' }
  } catch {
    return { action: 'none' }
  }
}

export async function createOutwardCreditNoteForReturn(
  supabase: any,
  params: {
    orderId: string
    grossRefundAmount: number
    reason: string
    userId?: string | null
  }
): Promise<{ success: boolean; noteNo?: string; debitNoteId?: string }> {
  try {
    const gross = Math.round(Math.max(0, Number(params.grossRefundAmount) || 0) * 100) / 100
    if (gross <= 0) return { success: false }

    const { data: order } = await supabase
      .from('orders')
      .select('id, order_number, fulfillment_location_id, shipping_address_json')
      .eq('id', params.orderId)
      .maybeSingle()

    if (!order) return { success: false }

    let entityGstin = ''
    if (order.fulfillment_location_id) {
      const { data: loc } = await supabase
        .from('locations')
        .select('gstin')
        .eq('id', order.fulfillment_location_id)
        .maybeSingle()
      entityGstin = String(loc?.gstin || '').toUpperCase()
    }
    if (!entityGstin) {
      const { data: primary } = await supabase
        .from('gst_entities')
        .select('gstin')
        .order('is_primary', { ascending: false })
        .limit(1)
        .maybeSingle()
      entityGstin = String(primary?.gstin || '').toUpperCase()
    }
    if (!entityGstin) return { success: false }

    const rawBuyerGstin = String(order.shipping_address_json?.gstin || '').trim().toUpperCase()
    const isB2B = GSTIN_FORMAT_REGEX_EXPORT.test(rawBuyerGstin)
    const sellerState = entityGstin.slice(0, 2)
    const pos = isB2B
      ? rawBuyerGstin.slice(0, 2)
      : String(order.shipping_address_json?.state_code || sellerState).padStart(2, '0')
    const isInterState = pos !== sellerState

    const taxable = Math.round((gross / 1.12) * 100) / 100
    const totalTax = Math.round((gross - taxable) * 100) / 100
    const halfTax = Math.round((totalTax / 2) * 100) / 100
    const today = new Date().toISOString().slice(0, 10)
    const noteNo = `CRN-${Date.now().toString().slice(-6)}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`

    const { data, error } = await supabase
      .from('gst_credit_debit_notes')
      .insert({
        direction: 'outward_crn',
        reference_order_id: order.id,
        entity_gstin: entityGstin,
        counterparty_gstin: isB2B ? rawBuyerGstin : null,
        place_of_supply: pos,
        is_inter_state: isInterState,
        note_no: noteNo,
        note_date: today,
        ret_period: deriveRetPeriod(today),
        reason: params.reason,
        taxable_value: taxable,
        igst: isInterState ? totalTax : 0,
        cgst: isInterState ? 0 : halfTax,
        sgst: isInterState ? 0 : Math.round((totalTax - halfTax) * 100) / 100,
        cess: 0,
        status: 'issued',
        created_by: params.userId || null,
      })
      .select('id, note_no')
      .single()

    if (error) return { success: false }
    return { success: true, noteNo: data.note_no, debitNoteId: data.id }
  } catch {
    return { success: false }
  }
}
