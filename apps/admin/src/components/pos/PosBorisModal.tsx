'use client'

import React, { useState } from 'react'
import {
  RotateCcw,
  CheckCircle2,
  AlertCircle,
  X,
  Scan,
  Search,
} from 'lucide-react'
import { formatINR, type QcStatus } from '@repo/supabase/utils'

interface BorisOrderItemRow {
  id: string
  product_id: string
  variant_id: string | null
  quantity: number
  unit_price: number
  size: string | null
  return_inwarded_at: string | null
  product?: { id: string; title: string; image_url: string | null } | null
  variant?: { id: string; sku: string; size: string | null } | null
}

interface BorisOrderLookup {
  id: string
  order_number: string | null
  invoice_number: string | null
  total: number
  order_items: BorisOrderItemRow[]
}

interface PosBorisModalProps {
  isOpen: boolean
  onClose: () => void
  locationId: string
  activeLocationCode: string
  floorShelfCoordinate: string
  onSubmitReturn: (payload: {
    orderId: string
    orderItemId: string
    condition: QcStatus
    refundMode: 'store_credit' | 'original_payment'
    notes: string
  }) => Promise<{ success: boolean; message: string }>
}

export function PosBorisModal({
  isOpen,
  onClose,
  locationId,
  activeLocationCode,
  floorShelfCoordinate,
  onSubmitReturn,
}: PosBorisModalProps) {
  const [orderNumber, setOrderNumber] = useState('')
  const [isLookingUp, setIsLookingUp] = useState(false)
  const [matchedOrder, setMatchedOrder] = useState<BorisOrderLookup | null>(null)
  const [selectedOrderItemId, setSelectedOrderItemId] = useState<string>('')
  const [quarantineCoord, setQuarantineCoord] = useState<string>('QRN-BIN-01')
  const [qcCondition, setQcCondition] = useState<QcStatus>('accepted')
  const [refundMode, setRefundMode] = useState<'store_credit' | 'original_payment'>('store_credit')
  const [notes, setNotes] = useState('In-store client return verified at boutique counter')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null)

  if (!isOpen) return null

  const lookupOrder = async (ref: string) => {
    const trimmed = ref.trim()
    if (!trimmed) return null
    setIsLookingUp(true)
    setFeedback(null)
    try {
      const qs = new URLSearchParams({ orderNumber: trimmed })
      if (locationId) qs.set('locationId', locationId)
      const res = await fetch(`/api/admin/pos/boris?${qs.toString()}`, { cache: 'no-store' })
      const data = await res.json()
      if (!res.ok || !data.success || !data.order) {
        setMatchedOrder(null)
        setSelectedOrderItemId('')
        setFeedback({ type: 'error', message: data.error || `Order "${trimmed}" not found.` })
        return null
      }
      const orderData = data.order as BorisOrderLookup
      setMatchedOrder(orderData)
      if (data.shelfRecommendations?.quarantineShelf?.coordinate) {
        setQuarantineCoord(data.shelfRecommendations.quarantineShelf.coordinate)
      }
      const eligibleItem =
        (orderData.order_items || []).find((it) => !it.return_inwarded_at) ||
        orderData.order_items?.[0]
      setSelectedOrderItemId(eligibleItem?.id || '')
      return orderData
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Order lookup failed' })
      return null
    } finally {
      setIsLookingUp(false)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!orderNumber.trim()) return

    let order = matchedOrder
    if (!order) {
      order = await lookupOrder(orderNumber)
      if (!order) return
    }

    const itemId =
      selectedOrderItemId ||
      order.order_items?.find((it) => !it.return_inwarded_at)?.id ||
      order.order_items?.[0]?.id
    if (!itemId) {
      setFeedback({ type: 'error', message: 'Select a valid order line item to process return.' })
      return
    }

    setIsSubmitting(true)
    setFeedback(null)

    try {
      const res = await onSubmitReturn({
        orderId: order.id,
        orderItemId: itemId,
        condition: qcCondition,
        refundMode,
        notes,
      })
      if (res.success) {
        setFeedback({ type: 'success', message: res.message })
        setTimeout(() => {
          setFeedback(null)
          setOrderNumber('')
          setMatchedOrder(null)
          setSelectedOrderItemId('')
          onClose()
        }, 1800)
      } else {
        setFeedback({ type: 'error', message: res.message })
      }
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Return processing error' })
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-chrome-900 border border-chrome-800 rounded-lg max-w-lg w-full p-5 space-y-4 shadow-2xl font-sans text-xs select-none">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-chrome-800 pb-3">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded bg-rose-950/60 border border-rose-800/80 flex items-center justify-center text-rose-400">
              <RotateCcw className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-zinc-100">
                BORIS (Buy Online, Return In-Store) Engine
              </h3>
              <p className="text-3xs text-zinc-400">
                Process customer returns, inspect garment condition & restock shelf live
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="text-zinc-500 hover:text-zinc-200 transition-colors p-1"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Feedback Alert */}
        {feedback && (
          <div
            className={`p-3 rounded text-2xs flex items-center gap-2 ${
              feedback.type === 'success'
                ? 'bg-emerald-950/70 border border-emerald-800 text-emerald-300'
                : 'bg-rose-950/70 border border-rose-800 text-rose-300'
            }`}
          >
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{feedback.message}</span>
          </div>
        )}

        {/* Return Form */}
        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div className="space-y-1">
            <label className="text-3xs uppercase font-semibold text-zinc-400 block font-mono">
              Scan or Enter POS Invoice # or Online Order # *
            </label>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Scan className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
                <input
                  type="text"
                  value={orderNumber}
                  onChange={(e) => {
                    setOrderNumber(e.target.value.toUpperCase())
                    setMatchedOrder(null)
                    setSelectedOrderItemId('')
                  }}
                  placeholder="e.g. POS-20261108-0042 or ORD-9812..."
                  required
                  className="w-full bg-chrome-950 border border-chrome-800 rounded pl-9 pr-3 py-2 text-xs text-zinc-100 placeholder-zinc-600 focus:outline-none focus:border-rose-500 font-mono uppercase"
                />
              </div>
              <button
                type="button"
                onClick={() => lookupOrder(orderNumber)}
                disabled={isLookingUp || !orderNumber.trim()}
                className="px-3 py-2 rounded bg-chrome-850 hover:bg-chrome-800 border border-chrome-750 text-zinc-200 text-2xs font-mono flex items-center gap-1 disabled:opacity-50"
              >
                <Search className="w-3.5 h-3.5" />
                <span>{isLookingUp ? 'Searching...' : 'Lookup'}</span>
              </button>
            </div>
          </div>

          {matchedOrder && (
            <div className="p-2.5 bg-chrome-950 border border-chrome-800 rounded space-y-2">
              <div className="flex items-center justify-between text-3xs font-mono text-zinc-400">
                <span>
                  Order: <strong className="text-zinc-200">{matchedOrder.order_number || matchedOrder.id.slice(0, 8)}</strong>
                </span>
                <span>Total: {formatINR(matchedOrder.total || 0)}</span>
              </div>
              <div className="space-y-1 max-h-32 overflow-y-auto">
                {(matchedOrder.order_items || []).map((it) => {
                  const alreadyReturned = Boolean(it.return_inwarded_at)
                  return (
                    <label
                      key={it.id}
                      className={`flex items-center justify-between p-1.5 rounded border text-2xs cursor-pointer ${
                        selectedOrderItemId === it.id
                          ? 'bg-rose-950/30 border-rose-700/70 text-zinc-100'
                          : 'bg-chrome-900 border-chrome-800 text-zinc-300'
                      } ${alreadyReturned ? 'opacity-50 cursor-not-allowed' : ''}`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <input
                          type="radio"
                          name="borisOrderItem"
                          value={it.id}
                          disabled={alreadyReturned}
                          checked={selectedOrderItemId === it.id}
                          onChange={() => setSelectedOrderItemId(it.id)}
                        />
                        <span className="truncate">
                          {it.product?.title || 'Atelier Garment'} ({it.variant?.size || it.size || 'M'} × {it.quantity})
                        </span>
                      </div>
                      <span className="font-mono text-3xs shrink-0 ml-2">
                        {alreadyReturned ? 'Already Returned' : formatINR(it.unit_price)}
                      </span>
                    </label>
                  )
                })}
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            {/* QC Inspection Condition */}
            <div className="space-y-1">
              <label className="text-3xs uppercase font-semibold text-zinc-400 block font-mono">
                QC Inspection Condition
              </label>
              <select
                value={qcCondition}
                onChange={(e) => setQcCondition(e.target.value as QcStatus)}
                className="w-full bg-chrome-950 border border-chrome-800 rounded px-2.5 py-2 text-xs text-zinc-100 focus:outline-none focus:border-rose-500 font-mono"
              >
                <option value="accepted">Pristine &bull; Restock to Sales Floor ({floorShelfCoordinate})</option>
                <option value="rejected_damaged">Damaged &bull; Quarantine Bin ({quarantineCoord})</option>
              </select>
            </div>

            {/* Refund Tender Method */}
            <div className="space-y-1">
              <label className="text-3xs uppercase font-semibold text-zinc-400 block font-mono">
                Refund Tender Method
              </label>
              <select
                value={refundMode}
                onChange={(e) => setRefundMode(e.target.value as any)}
                className="w-full bg-chrome-950 border border-chrome-800 rounded px-2.5 py-2 text-xs text-zinc-100 focus:outline-none focus:border-rose-500 font-mono"
              >
                <option value="store_credit">Atelier Store Credit / Gift Card</option>
                <option value="original_payment">Original Payment (Card / UPI / Cash)</option>
              </select>
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-3xs uppercase font-semibold text-zinc-400 block font-mono">
              Return Inspection Notes
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full bg-chrome-950 border border-chrome-800 rounded px-2.5 py-1.5 text-xs text-zinc-100 placeholder-zinc-600 focus:outline-none focus:border-rose-500 font-mono"
            />
          </div>

          {/* Action Buttons */}
          <div className="pt-2 flex items-center justify-end gap-2 border-t border-chrome-800">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-2 rounded text-2xs font-semibold bg-chrome-950 hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200 border border-chrome-800 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting || !orderNumber.trim()}
              className="px-4 py-2 rounded text-2xs font-bold uppercase tracking-wider bg-rose-600 hover:bg-rose-500 text-white transition-colors disabled:opacity-50 flex items-center gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{isSubmitting ? 'Processing Return...' : 'Execute BORIS Return'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

