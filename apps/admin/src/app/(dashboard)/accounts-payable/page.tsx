'use client'

import React, { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  Landmark,
  RefreshCw,
  Search,
  Lock,
  Unlock,
  AlertTriangle,
  Download,
  CheckCircle2,
  CreditCard,
  Layers,
  ExternalLink,
  Clock,
} from 'lucide-react'
import { Button } from '@repo/ui'
import { formatINR } from '@repo/supabase/utils'

interface ApSupplier {
  id: string
  name: string
  vendor_code: string
  gstin: string
  gst_status?: string | null
  msme_category?: string | null
  udyam_no?: string | null
  payment_terms?: string | null
  compliance_score?: number | null
  filing_frequency?: string | null
}

interface ApInvoiceRow {
  id: string
  supplier_id: string
  entity_gstin: string
  supplier_gstin: string
  supplier_inv_no: string
  supplier_inv_date: string
  grn_ref?: string | null
  taxable_value: number
  gst_total: number
  debit_note_deductions: number
  base_paid_amount: number
  gst_paid_amount: number
  base_payable: number
  gst_payable: number
  eligible_now: number
  gst_payment_hold: boolean
  match_status: string
  msme_due_date?: string | null
  msme_days_remaining: number | null
  msme_urgent: boolean
  msme_overdue: boolean
  effective_payment_status: 'unpaid' | 'base_paid_gst_held' | 'partial' | 'paid'
  payment_reference?: string | null
  last_paid_at?: string | null
  supplier?: ApSupplier | null
}

interface PayoutBatch {
  id: string
  batch_code: string
  total_base_amount: number
  total_gst_amount: number
  total_debit_note_deductions: number
  net_payout_amount: number
  invoice_count: number
  status: 'draft' | 'exported' | 'settled'
  utr_reference?: string | null
  settled_at?: string | null
  created_at: string
}

interface ApSummary {
  totalUnpaidBase: number
  totalGstHeld: number
  totalEligibleNow: number
  totalDebitNoteDeductions: number
  msmeOverdueCount: number
  msmeDueSoonCount: number
  msmeUrgentCount: number
  landedCostAccruals: number
  openInvoiceCount: number
}

const EMPTY_SUMMARY: ApSummary = {
  totalUnpaidBase: 0,
  totalGstHeld: 0,
  totalEligibleNow: 0,
  totalDebitNoteDeductions: 0,
  msmeOverdueCount: 0,
  msmeDueSoonCount: 0,
  msmeUrgentCount: 0,
  landedCostAccruals: 0,
  openInvoiceCount: 0,
}

export default function AccountsPayablePage() {
  const [activeTab, setActiveTab] = useState<'ledger' | 'batches'>('ledger')
  const [summary, setSummary] = useState<ApSummary>(EMPTY_SUMMARY)
  const [invoices, setInvoices] = useState<ApInvoiceRow[]>([])
  const [batches, setBatches] = useState<PayoutBatch[]>([])
  const [migrationMissing, setMigrationMissing] = useState(false)
  const [isLoading, setIsLoading] = useState(true)
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null)

  // Filters
  const [search, setSearch] = useState('')
  const [msmeOnly, setMsmeOnly] = useState(false)
  const [holdFilter, setHoldFilter] = useState<'all' | 'held' | 'released'>('all')
  const [paymentStatus, setPaymentStatus] = useState<string>('all')

  // Multi-select for batch payouts
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [isCreatingBatch, setIsCreatingBatch] = useState(false)

  // Record Payment Modal
  const [payTarget, setPayTarget] = useState<ApInvoiceRow | null>(null)
  const [payBase, setPayBase] = useState(true)
  const [payGst, setPayGst] = useState(false)
  const [overrideHold, setOverrideHold] = useState(false)
  const [utrRef, setUtrRef] = useState('')
  const [payNotes, setPayNotes] = useState('')
  const [isSubmittingPay, setIsSubmittingPay] = useState(false)

  // Settle Batch Modal
  const [settleTarget, setSettleTarget] = useState<PayoutBatch | null>(null)
  const [settleUtr, setSettleUtr] = useState('')
  const [settleNotes, setSettleNotes] = useState('')
  const [isSettlingBatch, setIsSettlingBatch] = useState(false)

  const loadData = useCallback(async () => {
    setIsLoading(true)
    try {
      const params = new URLSearchParams()
      if (search.trim()) params.set('search', search.trim())
      if (msmeOnly) params.set('msmeOnly', 'true')
      if (holdFilter !== 'all') params.set('holdFilter', holdFilter)
      if (paymentStatus !== 'all') params.set('paymentStatus', paymentStatus)

      const res = await fetch(`/api/admin/accounts-payable?${params.toString()}`, {
        cache: 'no-store',
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to load Accounts Payable desk')
      }
      setSummary(json.summary || EMPTY_SUMMARY)
      setInvoices(Array.isArray(json.invoices) ? json.invoices : [])
      setBatches(Array.isArray(json.batches) ? json.batches : [])
      setMigrationMissing(Boolean(json.migrationMissing))
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Unable to load payables data' })
    } finally {
      setIsLoading(false)
    }
  }, [search, msmeOnly, holdFilter, paymentStatus])

  useEffect(() => {
    loadData()
  }, [loadData])

  const selectableInvoices = useMemo(
    () => invoices.filter((i) => i.effective_payment_status !== 'paid' && i.eligible_now > 0),
    [invoices]
  )

  const selectedNetTotal = useMemo(() => {
    let total = 0
    for (const inv of invoices) {
      if (selectedIds.has(inv.id)) total += inv.eligible_now
    }
    return Math.round(total * 100) / 100
  }, [invoices, selectedIds])

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const toggleSelectAll = () => {
    if (selectedIds.size === selectableInvoices.length && selectableInvoices.length > 0) {
      setSelectedIds(new Set())
    } else {
      setSelectedIds(new Set(selectableInvoices.map((i) => i.id)))
    }
  }

  const openRecordPayment = (inv: ApInvoiceRow) => {
    setPayTarget(inv)
    setPayBase(inv.base_payable > 0)
    setPayGst(!inv.gst_payment_hold && inv.gst_payable > 0)
    setOverrideHold(false)
    setUtrRef(inv.payment_reference || '')
    setPayNotes('')
  }

  const handleSubmitPayment = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!payTarget) return
    setIsSubmittingPay(true)
    setFeedback(null)
    try {
      const res = await fetch('/api/admin/accounts-payable', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'record_payment',
          purchaseTaxInvoiceId: payTarget.id,
          payBase,
          payGst,
          overrideHold,
          utrReference: utrRef.trim() || null,
          notes: payNotes.trim() || null,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        setFeedback({ type: 'error', message: json.error || 'Failed to record payment' })
        return
      }
      setFeedback({
        type: 'success',
        message: `Recorded payout on ${payTarget.supplier_inv_no} (Base: ${formatINR(json.paidNowBase)}, GST: ${formatINR(json.paidNowGst)}) → ${json.paymentStatus}.`,
      })
      setPayTarget(null)
      await loadData()
    } finally {
      setIsSubmittingPay(false)
    }
  }

  const handleCreateBatchAndExport = async () => {
    if (selectedIds.size === 0) return
    setIsCreatingBatch(true)
    setFeedback(null)
    try {
      const res = await fetch('/api/admin/accounts-payable', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_batch',
          purchaseTaxInvoiceIds: Array.from(selectedIds),
          includeHeldGst: false,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        setFeedback({ type: 'error', message: json.error || 'Failed to create payout batch' })
        return
      }
      if (json.csv) {
        const blob = new Blob([json.csv], { type: 'text/csv;charset=utf-8;' })
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = `neft-batch-${json.batch.batch_code}.csv`
        a.click()
        URL.revokeObjectURL(url)
      }
      setFeedback({
        type: 'success',
        message: `Batch ${json.batch.batch_code} created (${json.batch.invoice_count} invoices · Net ${formatINR(json.batch.net_payout_amount)}) and NEFT CSV downloaded.`,
      })
      setSelectedIds(new Set())
      setActiveTab('batches')
      await loadData()
    } finally {
      setIsCreatingBatch(false)
    }
  }

  const handleSettleBatch = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!settleTarget || !settleUtr.trim()) return
    setIsSettlingBatch(true)
    setFeedback(null)
    try {
      const res = await fetch('/api/admin/accounts-payable', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'settle_batch',
          batchId: settleTarget.id,
          utrReference: settleUtr.trim(),
          notes: settleNotes.trim() || null,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        setFeedback({ type: 'error', message: json.error || 'Failed to settle batch' })
        return
      }
      setFeedback({
        type: 'success',
        message: `Settled batch ${settleTarget.batch_code} with UTR ${settleUtr.trim()} (${json.settledInvoiceCount} invoices updated).`,
      })
      setSettleTarget(null)
      setSettleUtr('')
      setSettleNotes('')
      await loadData()
    } finally {
      setIsSettlingBatch(false)
    }
  }

  const renderStatusPill = (status: ApInvoiceRow['effective_payment_status']) => {
    if (status === 'paid') {
      return (
        <span className="px-1.5 py-0.5 text-3xs uppercase font-bold bg-emerald-950/60 text-emerald-300 border border-emerald-700/70">
          Paid
        </span>
      )
    }
    if (status === 'base_paid_gst_held') {
      return (
        <span className="px-1.5 py-0.5 text-3xs uppercase font-bold bg-amber-950/60 text-amber-300 border border-amber-700/70">
          Base Paid · GST Held
        </span>
      )
    }
    if (status === 'partial') {
      return (
        <span className="px-1.5 py-0.5 text-3xs uppercase font-bold bg-cyan-950/60 text-cyan-300 border border-cyan-700/70">
          Partial
        </span>
      )
    }
    return (
      <span className="px-1.5 py-0.5 text-3xs uppercase font-bold bg-chrome-800 text-zinc-300 border border-chrome-700">
        Unpaid
      </span>
    )
  }

  return (
    <div className="space-y-4 font-mono pb-16">
      {/* Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 border-b border-chrome-800 pb-3">
        <div>
          <h1 className="text-base font-semibold text-zinc-100 flex items-center gap-2">
            <Landmark className="w-4 h-4 text-emerald-400" />
            <span>Accounts Payable &amp; MSME Sec 43B(h) Desk</span>
          </h1>
          <p className="text-2xs text-zinc-400">
            Vendor invoice payouts, IMS/GSTR-2B GST holds, quarantine debit-note deductions, 45-day MSME timers &amp; NEFT batch export
          </p>
        </div>

        <div className="flex items-center gap-2">
          <a
            href="/api/admin/accounts-payable/export?mode=open_payables"
            className="inline-flex items-center gap-1.5 h-7 px-2.5 text-2xs bg-chrome-900 hover:bg-chrome-800 text-zinc-200 border border-chrome-750"
          >
            <Download className="w-3 h-3" /> Export Open CSV
          </a>
          <Button
            variant="terminal"
            size="sm"
            onClick={loadData}
            isLoading={isLoading}
            className="h-7 px-2.5 text-2xs flex items-center gap-1.5"
          >
            <RefreshCw className="w-3 h-3" /> Refresh
          </Button>
        </div>
      </div>

      {migrationMissing && (
        <div className="p-3 bg-amber-950/40 border border-amber-800 text-amber-300 text-xs flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>
            Apply migration <strong>20261223_accounts_payable_desk.sql</strong> on Supabase to enable payout tracking &amp; batch history tables.
          </span>
        </div>
      )}

      {feedback && (
        <div
          className={`p-3 border text-xs flex items-center justify-between gap-2 ${
            feedback.type === 'success'
              ? 'bg-emerald-950/40 border-emerald-800 text-emerald-300'
              : 'bg-rose-950/40 border-rose-800 text-rose-300'
          }`}
        >
          <span>{feedback.message}</span>
          <button onClick={() => setFeedback(null)} className="text-zinc-400 hover:text-white font-bold">
            ×
          </button>
        </div>
      )}

      {/* Top KPI Ribbon */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-3.5 bg-chrome-900 border border-chrome-800">
          <div className="text-3xs uppercase tracking-wider text-zinc-500 font-semibold">
            Net Payable Now
          </div>
          <div className="text-lg font-bold text-emerald-400 tabular-nums mt-1">
            {formatINR(summary.totalEligibleNow)}
          </div>
          <div className="text-3xs text-zinc-500 mt-0.5">
            Base {formatINR(summary.totalUnpaidBase)} + cleared GST ({summary.openInvoiceCount} open)
          </div>
        </div>

        <div className="p-3.5 bg-chrome-900 border border-chrome-800">
          <div className="text-3xs uppercase tracking-wider text-zinc-500 font-semibold flex items-center gap-1">
            <Lock className="w-3 h-3 text-amber-400" /> GST Locked on Hold
          </div>
          <div className="text-lg font-bold text-amber-400 tabular-nums mt-1">
            {formatINR(summary.totalGstHeld)}
          </div>
          <div className="text-3xs text-zinc-500 mt-0.5">
            Unmatched in IMS / GSTR-2B
          </div>
        </div>

        <div className="p-3.5 bg-chrome-900 border border-chrome-800">
          <div className="text-3xs uppercase tracking-wider text-zinc-500 font-semibold flex items-center gap-1">
            <Clock className="w-3 h-3 text-rose-400" /> MSME 43B(h) Urgent
          </div>
          <div className={`text-lg font-bold tabular-nums mt-1 ${summary.msmeOverdueCount > 0 ? 'text-rose-400' : summary.msmeUrgentCount > 0 ? 'text-amber-400' : 'text-zinc-200'}`}>
            {summary.msmeUrgentCount} invoices
          </div>
          <div className="text-3xs text-zinc-500 mt-0.5">
            {summary.msmeOverdueCount} overdue · {summary.msmeDueSoonCount} due ≤ 7d
          </div>
        </div>

        <div className="p-3.5 bg-chrome-900 border border-chrome-800">
          <div className="text-3xs uppercase tracking-wider text-zinc-500 font-semibold">
            Quarantine Debit Notes
          </div>
          <div className="text-lg font-bold text-cyan-400 tabular-nums mt-1">
            −{formatINR(summary.totalDebitNoteDeductions)}
          </div>
          <div className="text-3xs text-zinc-500 mt-0.5">
            Landed cost accruals: {formatINR(summary.landedCostAccruals)}
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex border-b border-chrome-800 bg-chrome-950">
        <button
          type="button"
          onClick={() => setActiveTab('ledger')}
          className={`flex items-center gap-2 px-4 py-2 text-2xs font-bold uppercase tracking-wider border-b-2 transition-colors ${
            activeTab === 'ledger'
              ? 'border-emerald-400 text-emerald-400 bg-chrome-900'
              : 'border-transparent text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <CreditCard className="w-3.5 h-3.5" />
          <span>Payables Ledger ({invoices.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('batches')}
          className={`flex items-center gap-2 px-4 py-2 text-2xs font-bold uppercase tracking-wider border-b-2 transition-colors ${
            activeTab === 'batches'
              ? 'border-emerald-400 text-emerald-400 bg-chrome-900'
              : 'border-transparent text-zinc-400 hover:text-zinc-200'
          }`}
        >
          <Layers className="w-3.5 h-3.5" />
          <span>Payout Batches ({batches.length})</span>
        </button>
      </div>

      {/* TAB 1: PAYABLES LEDGER */}
      {activeTab === 'ledger' && (
        <div className="space-y-3">
          {/* Filter Bar */}
          <div className="p-2.5 bg-chrome-900 border border-chrome-800 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
              <div className="relative flex-1 max-w-xs">
                <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-2.5" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Vendor, Invoice #, GSTIN..."
                  className="w-full h-8 bg-chrome-950 border border-chrome-800 pl-8 pr-3 text-xs text-zinc-100"
                />
              </div>

              <label className="inline-flex items-center gap-1.5 px-2.5 h-8 bg-chrome-950 border border-chrome-800 text-2xs text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={msmeOnly}
                  onChange={(e) => setMsmeOnly(e.target.checked)}
                  className="accent-amber-400"
                />
                <span>MSME 43B(h) Only</span>
              </label>

              <select
                value={holdFilter}
                onChange={(e) => setHoldFilter(e.target.value as any)}
                className="h-8 bg-chrome-950 border border-chrome-800 px-2.5 text-2xs text-zinc-200"
              >
                <option value="all">All GST Hold States</option>
                <option value="held">GST Held (Unmatched)</option>
                <option value="released">GST Cleared (2B Matched)</option>
              </select>

              <select
                value={paymentStatus}
                onChange={(e) => setPaymentStatus(e.target.value)}
                className="h-8 bg-chrome-950 border border-chrome-800 px-2.5 text-2xs text-zinc-200"
              >
                <option value="all">All Payment Statuses</option>
                <option value="unpaid">Unpaid</option>
                <option value="base_paid_gst_held">Base Paid · GST Held</option>
                <option value="partial">Partial</option>
                <option value="paid">Paid</option>
              </select>
            </div>

            {selectedIds.size > 0 && (
              <Button
                size="sm"
                isLoading={isCreatingBatch}
                onClick={handleCreateBatchAndExport}
                className="h-8 px-3 text-2xs bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-bold rounded-none flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>
                  Create Payout Batch ({selectedIds.size}) · {formatINR(selectedNetTotal)}
                </span>
              </Button>
            )}
          </div>

          {/* Ledger Table */}
          <div className="bg-chrome-900 border border-chrome-800 overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-chrome-800 bg-chrome-950 text-3xs uppercase tracking-wider text-zinc-400">
                  <th className="p-2.5 w-8">
                    <input
                      type="checkbox"
                      checked={
                        selectableInvoices.length > 0 &&
                        selectedIds.size === selectableInvoices.length
                      }
                      onChange={toggleSelectAll}
                      className="accent-emerald-500"
                    />
                  </th>
                  <th className="p-2.5">Vendor &amp; Compliance</th>
                  <th className="p-2.5">Invoice &amp; Date</th>
                  <th className="p-2.5 text-right">Base Payable</th>
                  <th className="p-2.5 text-right">GST Hold / Cleared</th>
                  <th className="p-2.5 text-right">Eligible Now</th>
                  <th className="p-2.5">Status</th>
                  <th className="p-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-chrome-800">
                {invoices.map((inv) => {
                  const canSelect = inv.effective_payment_status !== 'paid' && inv.eligible_now > 0
                  return (
                    <tr key={inv.id} className="hover:bg-chrome-850/60 transition-colors">
                      <td className="p-2.5">
                        <input
                          type="checkbox"
                          disabled={!canSelect}
                          checked={selectedIds.has(inv.id)}
                          onChange={() => toggleSelect(inv.id)}
                          className="accent-emerald-500 disabled:opacity-30"
                        />
                      </td>
                      <td className="p-2.5 space-y-1">
                        <div className="font-semibold text-zinc-100">
                          {inv.supplier?.name || 'Supplier'}
                          <span className="text-3xs text-zinc-500 ml-1.5">
                            [{inv.supplier?.vendor_code || inv.supplier_gstin.slice(0, 6)}]
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1 text-3xs">
                          <span className="text-zinc-400">{inv.supplier_gstin}</span>
                          {inv.msme_days_remaining !== null && (
                            <span
                              className={`px-1.5 py-0.5 border font-semibold ${
                                inv.msme_overdue
                                  ? 'bg-rose-950/70 text-rose-300 border-rose-700'
                                  : inv.msme_urgent
                                    ? 'bg-amber-950/60 text-amber-300 border-amber-700'
                                    : 'bg-chrome-800 text-zinc-300 border-chrome-700'
                              }`}
                            >
                              MSME 43B(h):{' '}
                              {inv.msme_days_remaining < 0
                                ? `${Math.abs(inv.msme_days_remaining)}d overdue`
                                : `${inv.msme_days_remaining}d left`}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="p-2.5 space-y-0.5">
                        <div className="font-bold text-zinc-100">{inv.supplier_inv_no}</div>
                        <div className="text-3xs text-zinc-500">{inv.supplier_inv_date}</div>
                        {inv.debit_note_deductions > 0 && (
                          <span className="inline-block px-1.5 py-0.5 text-3xs bg-cyan-950/60 text-cyan-300 border border-cyan-700/70">
                            Debit Note −{formatINR(inv.debit_note_deductions)}
                          </span>
                        )}
                      </td>
                      <td className="p-2.5 text-right tabular-nums">
                        <div className="font-semibold text-zinc-100">
                          {formatINR(inv.base_payable)}
                        </div>
                        {inv.base_paid_amount > 0 && (
                          <div className="text-3xs text-emerald-400">
                            Paid {formatINR(inv.base_paid_amount)}
                          </div>
                        )}
                      </td>
                      <td className="p-2.5 text-right tabular-nums space-y-0.5">
                        <div className="font-semibold text-zinc-200">
                          {formatINR(inv.gst_payable)}
                        </div>
                        {inv.gst_payment_hold ? (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-3xs bg-amber-950/60 text-amber-300 border border-amber-700/60">
                            <Lock className="w-2.5 h-2.5" /> GST Held (2B/IMS)
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-3xs bg-emerald-950/50 text-emerald-300 border border-emerald-700/60">
                            <Unlock className="w-2.5 h-2.5" /> GST Cleared
                          </span>
                        )}
                      </td>
                      <td className="p-2.5 text-right font-bold text-emerald-400 tabular-nums">
                        {formatINR(inv.eligible_now)}
                      </td>
                      <td className="p-2.5 space-y-0.5">
                        {renderStatusPill(inv.effective_payment_status)}
                        {inv.payment_reference && (
                          <div className="text-3xs text-zinc-500">UTR: {inv.payment_reference}</div>
                        )}
                      </td>
                      <td className="p-2.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {inv.effective_payment_status !== 'paid' && (
                            <Button
                              variant="terminal"
                              size="sm"
                              onClick={() => openRecordPayment(inv)}
                              className="h-7 px-2 text-3xs border-emerald-700/70 text-emerald-300"
                            >
                              Record Payment
                            </Button>
                          )}
                          <Link
                            href="/gst"
                            className="p-1.5 border border-chrome-800 text-zinc-400 hover:text-cyan-300"
                            title="Open GST / IMS Reconciliation"
                          >
                            <ExternalLink className="w-3 h-3" />
                          </Link>
                        </div>
                      </td>
                    </tr>
                  )
                })}

                {invoices.length === 0 && !isLoading && (
                  <tr>
                    <td colSpan={8} className="p-10 text-center text-xs text-zinc-500">
                      No vendor purchase tax invoices found matching the current filters. Inbound &amp; GRN receipts automatically populate this ledger.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: PAYOUT BATCHES */}
      {activeTab === 'batches' && (
        <div className="bg-chrome-900 border border-chrome-800 overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-chrome-800 bg-chrome-950 text-3xs uppercase tracking-wider text-zinc-400">
                <th className="p-2.5">Batch Code</th>
                <th className="p-2.5">Created</th>
                <th className="p-2.5 text-center">Invoices</th>
                <th className="p-2.5 text-right">Base</th>
                <th className="p-2.5 text-right">GST</th>
                <th className="p-2.5 text-right">DBN Ded.</th>
                <th className="p-2.5 text-right">Net Payout</th>
                <th className="p-2.5">Status / UTR</th>
                <th className="p-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-chrome-800">
              {batches.map((b) => (
                <tr key={b.id} className="hover:bg-chrome-850/60">
                  <td className="p-2.5 font-bold text-zinc-100">{b.batch_code}</td>
                  <td className="p-2.5 text-2xs text-zinc-400">
                    {new Date(b.created_at).toLocaleString()}
                  </td>
                  <td className="p-2.5 text-center tabular-nums">{b.invoice_count}</td>
                  <td className="p-2.5 text-right tabular-nums">{formatINR(b.total_base_amount)}</td>
                  <td className="p-2.5 text-right tabular-nums">{formatINR(b.total_gst_amount)}</td>
                  <td className="p-2.5 text-right tabular-nums text-cyan-400">
                    −{formatINR(b.total_debit_note_deductions)}
                  </td>
                  <td className="p-2.5 text-right font-bold text-emerald-400 tabular-nums">
                    {formatINR(b.net_payout_amount)}
                  </td>
                  <td className="p-2.5">
                    <span
                      className={`px-1.5 py-0.5 text-3xs uppercase font-bold border ${
                        b.status === 'settled'
                          ? 'bg-emerald-950/60 text-emerald-300 border-emerald-700'
                          : 'bg-amber-950/60 text-amber-300 border-amber-700'
                      }`}
                    >
                      {b.status}
                    </span>
                    {b.utr_reference && (
                      <div className="text-3xs text-zinc-400 mt-0.5">UTR: {b.utr_reference}</div>
                    )}
                  </td>
                  <td className="p-2.5 text-right space-x-1.5">
                    <a
                      href={`/api/admin/accounts-payable/export?batchId=${encodeURIComponent(b.id)}`}
                      className="inline-flex items-center gap-1 px-2 py-1 text-3xs border border-chrome-750 bg-chrome-950 hover:bg-chrome-800 text-zinc-200"
                    >
                      <Download className="w-3 h-3" /> CSV
                    </a>
                    {b.status !== 'settled' && (
                      <Button
                        variant="terminal"
                        size="sm"
                        onClick={() => {
                          setSettleTarget(b)
                          setSettleUtr('')
                          setSettleNotes('')
                        }}
                        className="h-7 px-2 text-3xs border-emerald-700 text-emerald-300"
                      >
                        <CheckCircle2 className="w-3 h-3 mr-1" /> Mark Settled
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
              {batches.length === 0 && !isLoading && (
                <tr>
                  <td colSpan={9} className="p-10 text-center text-xs text-zinc-500">
                    No payout batches created yet. Select unpaid rows in the Payables Ledger tab to generate a NEFT/RTGS batch.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Record Payment Modal */}
      {payTarget && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <form
            onSubmit={handleSubmitPayment}
            className="bg-chrome-900 border border-chrome-800 max-w-md w-full p-5 space-y-4 text-xs"
          >
            <div className="border-b border-chrome-800 pb-2">
              <h3 className="font-bold text-zinc-100">
                Record Payout — {payTarget.supplier_inv_no}
              </h3>
              <p className="text-2xs text-zinc-400">
                {payTarget.supplier?.name} ({payTarget.supplier_gstin})
              </p>
            </div>

            <div className="space-y-2">
              <label className="flex items-center justify-between p-2.5 bg-chrome-950 border border-chrome-800 cursor-pointer">
                <div className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={payBase}
                    disabled={payTarget.base_payable <= 0}
                    onChange={(e) => setPayBase(e.target.checked)}
                    className="accent-emerald-500"
                  />
                  <span>Pay Taxable Base (after DBN)</span>
                </div>
                <span className="font-bold text-zinc-100 tabular-nums">
                  {formatINR(payTarget.base_payable)}
                </span>
              </label>

              <label className="flex items-center justify-between p-2.5 bg-chrome-950 border border-chrome-800 cursor-pointer">
                <div className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={payGst}
                    disabled={payTarget.gst_payable <= 0}
                    onChange={(e) => setPayGst(e.target.checked)}
                    className="accent-emerald-500"
                  />
                  <span>
                    Pay GST Component{' '}
                    {payTarget.gst_payment_hold && (
                      <span className="text-amber-400 text-3xs">(HELD)</span>
                    )}
                  </span>
                </div>
                <span className="font-bold text-zinc-100 tabular-nums">
                  {formatINR(payTarget.gst_payable)}
                </span>
              </label>

              {payTarget.gst_payment_hold && payGst && (
                <label className="flex items-start gap-2 p-2.5 bg-amber-950/30 border border-amber-800 text-2xs text-amber-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={overrideHold}
                    onChange={(e) => setOverrideHold(e.target.checked)}
                    className="mt-0.5 accent-amber-400"
                  />
                  <span>
                    Admin override: release GST hold before IMS/GSTR-2B match (requires mandatory reason notes below).
                  </span>
                </label>
              )}
            </div>

            <div>
              <label className="text-3xs uppercase text-zinc-400 block mb-1">
                UTR / NEFT / RTGS Reference
              </label>
              <input
                type="text"
                value={utrRef}
                onChange={(e) => setUtrRef(e.target.value)}
                placeholder="e.g. HDFC261220123456"
                className="w-full h-8 bg-chrome-950 border border-chrome-800 px-2.5 text-xs text-zinc-100"
              />
            </div>

            <div>
              <label className="text-3xs uppercase text-zinc-400 block mb-1">
                Payment Notes {payTarget.gst_payment_hold && payGst ? '(Required for override)' : '(Optional)'}
              </label>
              <textarea
                rows={2}
                value={payNotes}
                onChange={(e) => setPayNotes(e.target.value)}
                required={Boolean(payTarget.gst_payment_hold && payGst && overrideHold)}
                className="w-full bg-chrome-950 border border-chrome-800 p-2 text-xs text-zinc-100"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-chrome-800">
              <Button type="button" variant="terminal" size="sm" onClick={() => setPayTarget(null)}>
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                isLoading={isSubmittingPay}
                disabled={(!payBase && !payGst) || (payTarget.gst_payment_hold && payGst && !overrideHold)}
                className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-none"
              >
                Confirm Payout
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* Settle Batch Modal */}
      {settleTarget && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <form
            onSubmit={handleSettleBatch}
            className="bg-chrome-900 border border-chrome-800 max-w-md w-full p-5 space-y-4 text-xs"
          >
            <div className="border-b border-chrome-800 pb-2">
              <h3 className="font-bold text-zinc-100">
                Mark Batch Settled — {settleTarget.batch_code}
              </h3>
              <p className="text-2xs text-zinc-400">
                {settleTarget.invoice_count} invoices · Net {formatINR(settleTarget.net_payout_amount)}
              </p>
            </div>

            <div>
              <label className="text-3xs uppercase text-zinc-400 block mb-1">
                Bank UTR Reference *
              </label>
              <input
                type="text"
                required
                value={settleUtr}
                onChange={(e) => setSettleUtr(e.target.value)}
                placeholder="e.g. UTR261220987654"
                className="w-full h-8 bg-chrome-950 border border-chrome-800 px-2.5 text-xs text-zinc-100"
              />
            </div>

            <div>
              <label className="text-3xs uppercase text-zinc-400 block mb-1">
                Settlement Notes (Optional)
              </label>
              <textarea
                rows={2}
                value={settleNotes}
                onChange={(e) => setSettleNotes(e.target.value)}
                className="w-full bg-chrome-950 border border-chrome-800 p-2 text-xs text-zinc-100"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-chrome-800">
              <Button type="button" variant="terminal" size="sm" onClick={() => setSettleTarget(null)}>
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                isLoading={isSettlingBatch}
                className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-none"
              >
                Settle All Included Invoices
              </Button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}
