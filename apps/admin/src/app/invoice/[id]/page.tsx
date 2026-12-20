'use client'

import React, { useEffect, useState } from 'react'
import Link from 'next/link'
import Image from 'next/image'
import {
  Printer,
  Download,
  ArrowLeft,
  CheckCircle2,
  XCircle,
  Clock,
  Sparkles,
  ShieldCheck,
  FileText,
} from 'lucide-react'
import { Button, Barcode } from '@repo/ui'
import QRCode from 'qrcode'
import { createBrowserClient } from '@repo/supabase/browser'
import { getOrderById, formatINR, type OrderWithItems } from '@repo/supabase/utils'

interface InvoicePageProps {
  params: { id: string }
}

export default function LuxuryInvoicePage({ params }: InvoicePageProps) {
  const orderId = params.id
  const [order, setOrder] = useState<OrderWithItems | null>(null)
  const [einvoice, setEinvoice] = useState<any>(null)
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    async function load() {
      try {
        const supabase = createBrowserClient()
        const found = await getOrderById(supabase, orderId)
        setOrder(found)
        if (found?.id) {
          const { data: eInv } = await (supabase as any)
            .from('gst_einvoices')
            .select('irn, ack_no, ack_date, signed_qr_text, ewaybill_no, ewaybill_valid_upto, irn_status')
            .eq('order_id', found.id)
            .eq('irn_status', 'active')
            .maybeSingle()
          if (eInv) {
            setEinvoice(eInv)
            if (eInv.signed_qr_text) {
              const url = await QRCode.toDataURL(String(eInv.signed_qr_text), {
                errorCorrectionLevel: 'M',
                margin: 1,
                width: 140,
              }).catch(() => null)
              setQrDataUrl(url)
            }
          }
        }
      } finally {
        setLoading(false)
      }
    }
    load()
  }, [orderId])

  const [hasTriggeredAutoPrint, setHasTriggeredAutoPrint] = useState(false)

  // Trigger print if ?print=true is in URL once order finishes loading
  useEffect(() => {
    if (
      !loading &&
      order &&
      !hasTriggeredAutoPrint &&
      typeof window !== 'undefined' &&
      window.location.search.includes('print=true')
    ) {
      setHasTriggeredAutoPrint(true)
      const timer = setTimeout(() => {
        window.print()
      }, 250)
      return () => clearTimeout(timer)
    }
  }, [loading, order, hasTriggeredAutoPrint])

  if (loading) {
    return (
      <div className="min-h-screen bg-chrome-950 flex flex-col items-center justify-center font-mono text-xs text-muted-foreground space-y-3">
        <div className="w-8 h-8 border-2 border-foreground border-t-transparent animate-spin rounded-full" />
        <p className="tracking-widest uppercase">Rendering Atelier Commercial Invoice...</p>
      </div>
    )
  }

  if (!order) {
    return (
      <div className="min-h-screen bg-chrome-950 flex flex-col items-center justify-center p-6 text-center font-mono">
        <p className="text-rose-500 text-xs mb-4">Invoice for Order &ldquo;{orderId}&rdquo; Not Found.</p>
        <Link href="/orders">
          <Button variant="terminal" size="sm">
            ← Return to Order Manifest
          </Button>
        </Link>
      </div>
    )
  }

  const items = order.order_items || []
  const trackingCode = order.tracking_barcode || `ATL-TRK-${order.id.slice(0, 8).toUpperCase()}`
  const invoiceNum = order.invoice_number || `INV-2026-${order.id.slice(0, 4).toUpperCase()}`
  const isTryOn = order.delivery_mode === 'try_on'

  const billingJson =
    order.billing_address_json && typeof order.billing_address_json === 'object' && !Array.isArray(order.billing_address_json)
      ? (order.billing_address_json as Record<string, any>)
      : null
  const loc = order.fulfillment_location || order.source_location
  const entityAddress = loc
    ? `${loc.address_line1}${loc.address_line2 ? `, ${loc.address_line2}` : ''}, ${loc.city}, ${loc.state} ${loc.pincode}`
    : 'No. 42, 12th Main Road, Indiranagar, Bengaluru, Karnataka 560038'
  const entityGstin = loc?.gstin || '29AAAAA0000A1Z5'

  const recipientName =
    order.user?.name ||
    billingJson?.name ||
    (order.shipping_address ? order.shipping_address.split(',')[0] : 'Valued Patron')
  const recipientPhone = order.user?.phone || billingJson?.phone || 'N/A'

  const realizedSubtotal = items.reduce((sum, item) => {
    const isBillable = !isTryOn || item.is_kept !== false
    if (!isBillable) return sum
    const unitAmt = Number(item.final_unit_price ?? item.unit_price ?? 0)
    return sum + unitAmt * (item.quantity || 1)
  }, 0)
  const displayGross = Number(order.original_total || realizedSubtotal || order.total || 0)
  const displayTotal = Number(order.total || realizedSubtotal || 0)

  return (
    <div className="min-h-screen bg-[#08080A] text-white py-8 px-4 sm:px-6 font-sans">
      {/* Top Floating Control Bar (Hidden on Print) */}
      <div className="max-w-4xl mx-auto mb-6 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-[#121216] border border-[#23232A] p-4 print:hidden">
        <Link
          href="/orders"
          className="inline-flex items-center gap-1.5 text-xs font-mono text-neutral-400 hover:text-white transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Back to Manifest
        </Link>

        <div className="flex items-center gap-3 w-full sm:w-auto">
          <a
            href={`/api/invoice/generate?orderId=${order.id}&download=true`}
            className="flex-1 sm:flex-initial"
          >
            <Button
              variant="outline"
              size="sm"
              className="w-full bg-[#1A1A22] border-[#2E2E3A] text-neutral-200 text-xs flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" /> Download PDF
            </Button>
          </a>

          <Button
            variant="terminal"
            size="sm"
            onClick={() => window.print()}
            className="flex-1 sm:flex-initial flex items-center gap-1.5"
          >
            <Printer className="w-3.5 h-3.5" /> Print Packing Slip
          </Button>
        </div>
      </div>

      {/* Printable Invoice Container (Monochrome Ultra-Luxury Sheet) */}
      <div className="max-w-4xl mx-auto bg-white text-black p-8 sm:p-12 shadow-2xl border border-neutral-300 print:border-none print:shadow-none print:p-0 print:max-w-none">

        {/* Header */}
        <div className="border-b-2 border-black pb-8 flex flex-col sm:flex-row justify-between items-start gap-6">
          <div>
            <span className="text-[10px] uppercase tracking-widest font-mono text-neutral-500 block">
              HAUTE COUTURE &amp; CURATED WEARABLE WORKS
            </span>
            <h1 className="font-sans text-3xl sm:text-4xl font-black uppercase tracking-tight text-black mt-1">
              ATELIER LUXURY RETAIL
            </h1>
            <p className="text-xs text-neutral-600 font-sans mt-0.5">
              {loc ? `${loc.name} • ` : 'Bengaluru Atelier • '}
              {entityAddress}
            </p>
            <p className="text-[11px] text-neutral-600 font-mono mt-0.5">
              GSTIN: {entityGstin}
              {loc?.phone ? ` • Tel: ${loc.phone}` : ''}
            </p>
          </div>

          <div className="text-left sm:text-right font-mono text-xs space-y-1">
            <span className="inline-block px-2 py-0.5 bg-black text-white text-[10px] font-bold tracking-widest uppercase mb-1">
              OFFICIAL COMMERCIAL INVOICE
            </span>
            <p className="font-black text-sm text-black">INVOICE: {invoiceNum}</p>
            <p className="text-neutral-600 text-[11px]">
              ORDER REF: {order.order_number || `ATL-${order.id.slice(0, 6).toUpperCase()}`}
            </p>
            <p className="text-neutral-600 text-[11px]">
              DATE: {order.created_at ? new Date(order.created_at).toLocaleDateString('en-IN', { year: 'numeric', month: 'long', day: 'numeric' }) : '25 October 2026'}
            </p>
          </div>
        </div>

        {/* Patron Coordinates & Dispatch Manifest Info */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-8 py-8 border-b border-black/20 text-xs font-sans">
          <div className="space-y-1.5">
            <span className="text-[10px] font-mono uppercase tracking-widest text-neutral-500 font-bold block">
              BILLED & DISPATCHED TO
            </span>
            <p className="text-sm font-bold text-black font-sans">{recipientName}</p>
            <p className="text-neutral-700 leading-relaxed">
              {order.shipping_address || (order.user?.street_address ? `${order.user.street_address}, ${order.user.city || ''} ${order.user.postal_code || ''}` : 'Address not specified at checkout')}
            </p>
            <p className="text-neutral-600 font-mono text-[11px]">Contact: {recipientPhone}</p>
          </div>

          <div className="space-y-1.5 font-mono text-xs">
            <span className="text-[10px] uppercase tracking-widest text-neutral-500 font-bold block font-sans">
              FULFILLMENT LOGISTICS
            </span>
            <div className="flex justify-between border-b border-black/10 py-1">
              <span className="text-neutral-600">Experience Mode:</span>
              <span className="font-bold">
                {isTryOn ? 'Mode B: 45m Doorstep Try-On Fitting' : 'Mode A: Direct Atelier Hand-Off'}
              </span>
            </div>
            <div className="flex justify-between border-b border-black/10 py-1">
              <span className="text-neutral-600">Settlement Verification:</span>
              <span className="font-bold">
                {order.try_on_status === 'reconciled' ? 'Finalized by Courier' : 'Direct Dispatch'}
              </span>
            </div>
            <div className="flex justify-between py-1">
              <span className="text-neutral-600">Tracking Reference:</span>
              <span className="font-bold">{trackingCode}</span>
            </div>
          </div>
        </div>

        {/* Granular Try-On Line Item Reconciliation */}
        <div className="py-8">
          <div className="flex justify-between items-center mb-4">
            <span className="text-[10px] font-mono uppercase tracking-widest text-neutral-500 font-bold">
              LINE-ITEM TRY-ON RECONCILIATION DOSSIER
            </span>
            <span className="text-[11px] font-mono text-neutral-600">
              {items.length} Curated Pieces
            </span>
          </div>

          <table className="w-full text-left text-xs border border-black/20">
            <thead className="bg-black text-white uppercase text-[9px] font-mono tracking-wider">
              <tr>
                <th className="p-3">Garment Piece & Silhouette</th>
                <th className="p-3 text-center">Size Matrix</th>
                <th className="p-3 text-right">Unit Price</th>
                <th className="p-3 text-center">Disposition</th>
                <th className="p-3 text-right">Realized Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/10 font-sans">
              {items.map((item) => {
                const isReturned = item.is_kept === false
                const isBillable = !isTryOn || item.is_kept !== false
                const isPendingTryOn = isTryOn && item.is_kept === null
                const unitPrice = Number(item.final_unit_price ?? item.unit_price ?? 0)
                const lineTotal = isBillable ? unitPrice * (item.quantity || 1) : 0

                return (
                  <tr key={item.id} className="hover:bg-neutral-50">
                    <td className="p-3">
                      <div className="flex items-center gap-3">
                        {item.product?.image_url && (
                          <div className="relative w-8 h-10 bg-neutral-100 border border-neutral-300 overflow-hidden flex-shrink-0">
                            <Image
                              src={item.product.image_url}
                              alt={item.product.title || 'Work'}
                              fill
                              unoptimized
                              className="object-cover"
                              sizes="32px"
                            />
                          </div>
                        )}
                        <div>
                          <p className="font-bold text-black font-sans text-sm">
                            {item.product?.title || 'Atelier Bespoke Piece'}
                          </p>
                          <p className="text-[10px] text-neutral-600">
                            {item.product?.material || '100% Organic French Terry'}
                          </p>
                        </div>
                      </div>
                    </td>

                    <td className="p-3 text-center font-mono text-xs">
                      <span className="font-bold">{item.size || 'M'}</span> × {item.quantity || 1}
                    </td>

                    <td className="p-3 text-right font-mono text-neutral-800">
                      {formatINR(unitPrice)}
                    </td>

                    <td className="p-3 text-center font-mono">
                      {isReturned ? (
                        <div className="space-y-0.5">
                          <span className="inline-block px-2 py-0.5 bg-rose-100 text-rose-900 border border-rose-300 text-[10px] font-bold uppercase tracking-wider">
                            ✕ Returned
                          </span>
                          {item.rejection_reason && (
                            <p className="text-[10px] text-neutral-600 italic font-sans max-w-xs mx-auto">
                              &ldquo;{item.rejection_reason}&rdquo;
                            </p>
                          )}
                        </div>
                      ) : isPendingTryOn ? (
                        <span className="inline-block px-2 py-0.5 bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-bold uppercase tracking-wider">
                          Fitting Pending
                        </span>
                      ) : (
                        <span className="inline-block px-2 py-0.5 bg-emerald-100 text-emerald-900 border border-emerald-300 text-[10px] font-bold uppercase tracking-wider">
                          {isTryOn ? '✓ Kept by Customer' : '✓ Confirmed'}
                        </span>
                      )}
                    </td>

                    <td className="p-3 text-right font-mono font-bold text-black text-sm">
                      {isReturned ? (
                        <span className="text-neutral-400 line-through">₹0</span>
                      ) : (
                        formatINR(lineTotal)
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        {/* Totals & Financial Breakdown */}
        <div className="flex justify-end pt-4 pb-8">
          <div className="w-full sm:w-80 space-y-2 text-xs font-mono border-t-2 border-black pt-4">
            <div className="flex justify-between text-neutral-600">
              <span>Gross Order Value:</span>
              <span className="font-bold">{formatINR(displayGross)}</span>
            </div>

            {order.original_total && order.original_total > displayTotal && (
              <div className="flex justify-between text-rose-600">
                <span>Returned / Discount Credit:</span>
                <span className="font-bold">
                  -{formatINR(Number(order.original_total) - displayTotal)}
                </span>
              </div>
            )}

            <div className="flex justify-between text-neutral-600">
              <span>GST (CGST + SGST / IGST):</span>
              <span className="font-bold">{formatINR(order.tax_amount || 0)}</span>
            </div>

            <div className="flex justify-between text-neutral-600">
              <span>White-Glove Courier Logistics:</span>
              <span className="font-bold text-emerald-700">
                {Number(order.shipping_fee) > 0 ? formatINR(order.shipping_fee) : 'Complimentary'}
              </span>
            </div>

            <div className="flex justify-between border-t-2 border-black pt-3 text-sm font-black text-black">
              <span className="uppercase">Net Realized Total:</span>
              <span className="text-base">{formatINR(displayTotal)}</span>
            </div>
          </div>
        </div>

        {/* Government E-Invoice (IRN) & E-Way Bill Block */}
        {einvoice && (
          <div className="p-4 border border-black/20 bg-neutral-50 text-[10px] font-mono flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
            <div className="space-y-1 flex-1 min-w-0">
              <div className="flex flex-wrap justify-between gap-2 font-bold text-black uppercase border-b border-black/10 pb-1">
                <span>GST E-Invoice (IRN Registered)</span>
                <span>Ack: {einvoice.ack_no || '—'} · {einvoice.ack_date || ''}</span>
              </div>
              <div className="break-all text-neutral-700">
                <strong>IRN:</strong> {einvoice.irn}
              </div>
              {einvoice.ewaybill_no && (
                <div className="text-neutral-700">
                  <strong>E-Way Bill:</strong> {einvoice.ewaybill_no}{' '}
                  {einvoice.ewaybill_valid_upto ? `(Valid upto: ${einvoice.ewaybill_valid_upto})` : ''}
                </div>
              )}
            </div>
            {qrDataUrl && (
              <div className="shrink-0 flex flex-col items-center bg-white p-1.5 border border-black/20">
                <img src={qrDataUrl} alt="GST E-Invoice Signed QR Code" className="w-24 h-24" />
                <span className="text-[7px] uppercase tracking-wider text-neutral-500 mt-0.5">
                  Signed E-Invoice QR
                </span>
              </div>
            )}
          </div>
        )}

        {/* Embedded Code 128 Tracking & Dispatch Barcode */}
        <div className="pt-8 border-t border-black/20 flex flex-col items-center justify-center space-y-2">
          <Barcode
            value={trackingCode}
            height={46}
            width={1.6}
            theme="print"
            displayValue={true}
          />
          <span className="text-[9px] font-mono text-neutral-500 uppercase tracking-widest">
            LOGISTICS DISPATCH SYMBOLOGY • CODE 128 SUBSET B
          </span>
        </div>

        {/* Legal Atelier Footer */}
        <div className="mt-8 pt-6 border-t border-black/10 flex flex-col sm:flex-row justify-between items-center text-[9px] font-mono text-neutral-500 gap-2">
          <span>Atelier Luxury Retail Pvt Ltd • {entityAddress} • GSTIN: {entityGstin}</span>
          <span>Certified Commercial Invoice • Preserved on Atelier Cloud</span>
        </div>
      </div>
    </div>
  )
}
