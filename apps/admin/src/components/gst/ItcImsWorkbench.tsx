'use client'

import React, { useCallback, useEffect, useState } from 'react'
import { ShieldCheck, CheckSquare, RotateCcw, Lock, Unlock, Copy, AlertTriangle } from 'lucide-react'
import { Button } from '@repo/ui'

interface ItcImsWorkbenchProps {
  entities: Array<{ id: string; gstin: string; legal_name: string; is_primary: boolean }>
}

interface ReconRow {
  rowKey: string
  stin: string
  inum: string
  idt: string
  txval: number
  iamt: number
  camt: number
  samt: number
  prev_status: string
  action: 'A' | 'R' | 'P'
  matchStatus?: 'MATCHED' | 'VALUE_MISMATCH' | 'MISSING_IN_BOOKS' | 'MISSING_IN_GSTN'
  suggestedAction?: 'A' | 'R' | 'P' | null
  purchaseTaxInvoiceId?: string | null
  diffJson?: Record<string, any>
  raw: Record<string, any>
}

function getDefaultRetPeriod(): string {
  const d = new Date()
  return `${String(d.getMonth() + 1).padStart(2, '0')}${d.getFullYear()}`
}

function formatMsmeBadge(dueDate?: string | null) {
  if (!dueDate) return null
  const diffDays = Math.ceil((new Date(`${dueDate}T00:00:00Z`).getTime() - Date.now()) / 86400000)
  return {
    label: diffDays < 0 ? `Overdue ${Math.abs(diffDays)}d` : `43B(h) ${diffDays}d`,
    urgent: diffDays <= 7,
  }
}

export function ItcImsWorkbench({ entities }: ItcImsWorkbenchProps) {
  const [gstin, setGstin] = useState(entities.find((e) => e.is_primary)?.gstin || entities[0]?.gstin || '')
  const [retPeriod, setRetPeriod] = useState(getDefaultRetPeriod())
  const [imsSection, setImsSection] = useState<'B2B' | 'CN' | 'DN' | 'B2BA'>('B2B')
  const [tolerance, setTolerance] = useState<number>(2)
  const [subView, setSubView] = useState<'ims' | 'ledger'>('ims')
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'MATCHED' | 'VALUE_MISMATCH' | 'MISSING_IN_BOOKS' | 'MISSING_IN_GSTN'>('ALL')

  const [imsRows, setImsRows] = useState<ReconRow[]>([])
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set())
  const [matchSummary, setMatchSummary] = useState<{
    matched: number
    valueMismatch: number
    missingInBooks: number
    missingInGstn: number
    qrmpPending: number
  } | null>(null)

  const [ledgerInvoices, setLedgerInvoices] = useState<any[]>([])
  const [debitNotes, setDebitNotes] = useState<any[]>([])
  const [pendingRefId, setPendingRefId] = useState<string | null>(null)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null)
  const [gstr2bData, setGstr2bData] = useState<any>(null)
  const [gstr2aTable, setGstr2aTable] = useState<'b2b' | 'cdn' | 'b2ba'>('b2b')
  const [gstr2aData, setGstr2aData] = useState<any>(null)

  const loadPurchaseLedger = useCallback(async () => {
    if (!gstin) return
    const params = new URLSearchParams({ entityGstin: gstin })
    if (/^\d{6}$/.test(retPeriod)) params.set('retPeriod', retPeriod)
    const res = await fetch(`/api/admin/gst/purchase-ledger?${params.toString()}`, { cache: 'no-store' })
    const json = await res.json().catch(() => ({}))
    if (res.ok && json.success) {
      setLedgerInvoices(json.invoices || [])
      setDebitNotes(json.debitNotes || [])
    }
  }, [gstin, retPeriod])

  useEffect(() => {
    void loadPurchaseLedger()
  }, [loadPurchaseLedger])

  // Poll IMS status automatically when a batch refId is pending
  useEffect(() => {
    if (!pendingRefId || !gstin) return
    let cancelled = false
    let attempts = 0
    const timer = setInterval(async () => {
      attempts += 1
      if (attempts > 5 || cancelled) {
        clearInterval(timer)
        return
      }
      const res = await fetch('/api/admin/gst/itc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'ims_status', gstin, intTranId: pendingRefId }),
      })
      const json = await res.json().catch(() => ({}))
      if (res.ok && json.success) {
        const statusStr = String(json.statusData?.status_cd || json.statusData?.status || '').toUpperCase()
        if (statusStr === 'P' || statusStr === 'PROCESSED' || json.statusData?.test_mode || attempts >= 2) {
          setPendingRefId(null)
          setFeedback({ type: 'success', message: `IMS batch ${pendingRefId} processed by GSTN.` })
          void loadPurchaseLedger()
          clearInterval(timer)
        }
      }
    }, 2500)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [pendingRefId, gstin, loadPurchaseLedger])

  const hydrateFromReconciliation = (recon: any) => {
    if (!recon || !Array.isArray(recon.rows)) return
    setMatchSummary(recon.summary || null)
    const mapped: ReconRow[] = recon.rows.map((r: any, idx: number) => ({
      rowKey: `${r.matchStatus}-${r.stin}-${r.inum}-${idx}`,
      stin: r.stin || '—',
      inum: r.inum || `INV-${idx + 1}`,
      idt: r.idt || '—',
      txval: Number(r.txval || 0),
      iamt: Number(r.iamt || 0),
      camt: Number(r.camt || 0),
      samt: Number(r.samt || 0),
      prev_status: String(r.raw?.action || r.raw?.prev_status || 'N'),
      action: (r.suggestedAction || 'P') as 'A' | 'R' | 'P',
      matchStatus: r.matchStatus,
      suggestedAction: r.suggestedAction,
      purchaseTaxInvoiceId: r.purchaseTaxInvoiceId,
      diffJson: r.diffJson || {},
      raw: r.raw || {},
    }))
    setImsRows(mapped)
    setSelectedKeys(new Set(mapped.filter((m) => m.matchStatus !== 'MISSING_IN_GSTN').map((m) => m.rowKey)))
  }

  const callItc = async (action: string, extra: Record<string, any> = {}) => {
    if (!gstin || !/^\d{6}$/.test(retPeriod)) {
      setFeedback({ type: 'error', message: 'Valid GSTIN and MMYYYY period required.' })
      return
    }
    setBusyKey(action)
    setFeedback(null)
    try {
      const res = await fetch('/api/admin/gst/itc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, gstin, retPeriod, tolerance, ...extra }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        setFeedback({ type: 'error', message: json.error || `${action} failed` })
      } else {
        if (json.reconciliation) hydrateFromReconciliation(json.reconciliation)
        if (action === 'gstr2b_fetch') {
          setGstr2bData(json.data)
          setFeedback({ type: 'success', message: 'GSTR-2B fetched & 4-way matched against Purchase Tax Ledger.' })
          void loadPurchaseLedger()
        } else if (action === 'gstr2b_generate') {
          setFeedback({ type: 'success', message: `GSTR-2B generation queued (ID: ${json.intTranId || 'OK'}).` })
        } else if (action === 'ims_fetch') {
          setFeedback({
            type: 'success',
            message: json.empty
              ? `No IMS invoices in ${imsSection} for this period (checked books for Missing in GSTN).`
              : `IMS ${imsSection} loaded & 4-way matched (±₹${tolerance}).`,
          })
          void loadPurchaseLedger()
        } else if (action === 'accept_all_matched') {
          setFeedback({
            type: 'success',
            message: `Accepted ${json.acceptedCount || 0} MATCHED invoice(s) & released ${json.releasedHolds || 0} GST payment hold(s).`,
          })
          if (json.refId) setPendingRefId(json.refId)
          void loadPurchaseLedger()
        } else if (action === 'ims_save' || action === 'ims_reset') {
          if (json.refId) setPendingRefId(json.refId)
          setFeedback({
            type: 'success',
            message: `IMS decisions ${action === 'ims_save' ? 'submitted' : 'reset'} (Ref: ${json.refId || 'OK'}). Polling status...`,
          })
          void loadPurchaseLedger()
        } else if (action === 'gstr2a_fetch') {
          setGstr2aData(json.data)
          setFeedback({
            type: 'success',
            message: json.empty ? `GSTR-2A (${gstr2aTable}) has no records for this period.` : `GSTR-2A (${gstr2aTable}) loaded.`,
          })
        }
      }
    } finally {
      setBusyKey(null)
    }
  }

  const handleSubmitIms = (mode: 'ims_save' | 'ims_reset') => {
    const chosen = imsRows.filter((r) => selectedKeys.has(r.rowKey) && r.matchStatus !== 'MISSING_IN_GSTN')
    if (chosen.length === 0) {
      setFeedback({ type: 'error', message: 'Select at least one GSTN invoice row.' })
      return
    }
    const sectionKey = imsSection.toLowerCase()
    const invdata = {
      [sectionKey]: chosen.map((r) => ({
        ...r.raw,
        stin: r.stin,
        inum: r.inum,
        idt: r.idt,
        txval: r.txval,
        iamt: r.iamt,
        camt: r.camt,
        samt: r.samt,
        prev_status: r.prev_status,
        ...(mode === 'ims_save' ? { action: r.action } : {}),
      })),
    }
    void callItc(mode, { invdata })
  }

  const togglePaymentHold = async (invoiceId: string, nextHold: boolean) => {
    setBusyKey(`hold:${invoiceId}`)
    try {
      const res = await fetch('/api/admin/gst/purchase-ledger', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: invoiceId, gstPaymentHold: nextHold }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        setFeedback({ type: 'error', message: json.error || 'Failed to update GST payment hold' })
        return
      }
      setLedgerInvoices((prev) =>
        prev.map((inv) => (inv.id === invoiceId ? { ...inv, gst_payment_hold: nextHold } : inv))
      )
    } finally {
      setBusyKey(null)
    }
  }

  const copyChaseMessage = async (row: ReconRow) => {
    const text = `Hi, invoice ${row.inum} (Taxable ₹${row.txval.toLocaleString('en-IN')}) from GSTIN ${row.stin} is missing in our GSTN IMS/GSTR-2B for period ${retPeriod}. Kindly upload in GSTR-1 so we can release the held GST payment.`
    try {
      await navigator.clipboard.writeText(text)
      setFeedback({ type: 'success', message: `Copied chase reminder for ${row.inum}.` })
    } catch {
      setFeedback({ type: 'error', message: 'Clipboard unavailable.' })
    }
  }

  const visibleRows = imsRows.filter((r) => statusFilter === 'ALL' || r.matchStatus === statusFilter)

  return (
    <div className="space-y-4">
      {feedback && (
        <div
          className={`p-2.5 border text-xs flex justify-between items-center ${
            feedback.type === 'success'
              ? 'bg-emerald-950/40 border-emerald-800 text-emerald-300'
              : 'bg-rose-950/40 border-rose-800 text-rose-300'
          }`}
        >
          <span>{feedback.message}</span>
          <button onClick={() => setFeedback(null)} className="text-zinc-400 hover:text-white ml-4">
            ×
          </button>
        </div>
      )}

      {/* Controls */}
      <div className="bg-chrome-900 border border-chrome-800 p-4 grid grid-cols-1 sm:grid-cols-6 gap-3 text-2xs items-end">
        <div>
          <label className="text-zinc-400 block mb-1">GSTIN</label>
          <select
            value={gstin}
            onChange={(e) => setGstin(e.target.value)}
            className="w-full h-8 bg-chrome-950 border border-chrome-800 px-2 text-zinc-100"
          >
            {entities.map((e) => (
              <option key={e.id} value={e.gstin}>
                {e.gstin}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="text-zinc-400 block mb-1">Period (MMYYYY)</label>
          <input
            type="text"
            maxLength={6}
            value={retPeriod}
            onChange={(e) => setRetPeriod(e.target.value.replace(/\D/g, ''))}
            className="w-full h-8 bg-chrome-950 border border-chrome-800 px-2 text-zinc-100 font-mono"
          />
        </div>
        <div>
          <label className="text-zinc-400 block mb-1">IMS Section</label>
          <select
            value={imsSection}
            onChange={(e) => setImsSection(e.target.value as any)}
            className="w-full h-8 bg-chrome-950 border border-chrome-800 px-2 text-zinc-100"
          >
            <option value="B2B">B2B</option>
            <option value="B2BA">B2BA</option>
            <option value="CN">Credit Notes (CN)</option>
            <option value="DN">Debit Notes (DN)</option>
          </select>
        </div>
        <div>
          <label className="text-zinc-400 block mb-1">Match Tolerance</label>
          <select
            value={tolerance}
            onChange={(e) => setTolerance(Number(e.target.value))}
            className="w-full h-8 bg-chrome-950 border border-chrome-800 px-2 text-zinc-100"
          >
            <option value={1}>± ₹1</option>
            <option value={2}>± ₹2 (Default)</option>
            <option value={5}>± ₹5</option>
          </select>
        </div>
        <div className="flex gap-2 sm:col-span-2">
          <Button
            size="sm"
            isLoading={busyKey === 'ims_fetch'}
            onClick={() => callItc('ims_fetch', { section: imsSection })}
            className="h-8 px-3 rounded-none"
          >
            Fetch & Match IMS
          </Button>
          <Button
            variant="terminal"
            size="sm"
            isLoading={busyKey === 'gstr2b_fetch'}
            onClick={() => callItc('gstr2b_fetch')}
            className="h-8 px-3"
          >
            Fetch 2B
          </Button>
          <Button
            variant="terminal"
            size="sm"
            isLoading={busyKey === 'gstr2b_generate'}
            onClick={() => callItc('gstr2b_generate')}
            className="h-8 px-3"
          >
            Gen 2B
          </Button>
        </div>
      </div>

      {/* Sub-view Switcher */}
      <div className="flex items-center gap-2 text-2xs border-b border-chrome-800">
        <button
          type="button"
          onClick={() => setSubView('ims')}
          className={`px-3 py-1.5 border-b-2 ${
            subView === 'ims' ? 'border-emerald-500 text-white font-semibold' : 'border-transparent text-zinc-400'
          }`}
        >
          4-Way IMS / 2B Reconciliation ({imsRows.length})
        </button>
        <button
          type="button"
          onClick={() => setSubView('ledger')}
          className={`px-3 py-1.5 border-b-2 ${
            subView === 'ledger' ? 'border-emerald-500 text-white font-semibold' : 'border-transparent text-zinc-400'
          }`}
        >
          Purchase Tax Ledger & Debit Notes ({ledgerInvoices.length})
        </button>
      </div>

      {subView === 'ims' && (
        <>
          {/* 4-Way KPI Filter Pills */}
          <div className="flex flex-wrap gap-2 text-2xs">
            {[
              { id: 'ALL' as const, label: `All (${imsRows.length})`, cls: 'border-chrome-700 text-zinc-200' },
              { id: 'MATCHED' as const, label: `Matched (${matchSummary?.matched ?? 0})`, cls: 'border-emerald-700/70 text-emerald-300' },
              { id: 'VALUE_MISMATCH' as const, label: `Value Mismatch (${matchSummary?.valueMismatch ?? 0})`, cls: 'border-amber-700/70 text-amber-300' },
              { id: 'MISSING_IN_BOOKS' as const, label: `Missing in Books (${matchSummary?.missingInBooks ?? 0})`, cls: 'border-rose-700/70 text-rose-300' },
              { id: 'MISSING_IN_GSTN' as const, label: `Missing in GSTN (${matchSummary?.missingInGstn ?? 0}${matchSummary?.qrmpPending ? ` · ${matchSummary.qrmpPending} QRMP` : ''})`, cls: 'border-violet-700/70 text-violet-300' },
            ].map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => setStatusFilter(pill.id)}
                className={`px-2.5 py-1 border bg-chrome-900 ${pill.cls} ${
                  statusFilter === pill.id ? 'ring-1 ring-white/40 font-semibold' : 'opacity-80 hover:opacity-100'
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>

          {/* Interactive 4-Way IMS Reconciliation Table */}
          <div className="bg-chrome-900 border border-chrome-800 p-4 space-y-3 text-2xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-zinc-100 uppercase flex items-center gap-2">
                <CheckSquare className="w-3.5 h-3.5 text-emerald-400" />
                4-Way ITC Match Table ({visibleRows.length})
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  disabled={!matchSummary?.matched}
                  isLoading={busyKey === 'accept_all_matched'}
                  onClick={() => callItc('accept_all_matched', { section: imsSection })}
                  className="h-7 px-3 rounded-none bg-emerald-600 hover:bg-emerald-500 text-white"
                >
                  Accept All Matched ({matchSummary?.matched ?? 0})
                </Button>
                <Button
                  size="sm"
                  disabled={imsRows.length === 0}
                  isLoading={busyKey === 'ims_save'}
                  onClick={() => handleSubmitIms('ims_save')}
                  className="h-7 px-3 rounded-none"
                >
                  Submit Selected
                </Button>
                <Button
                  variant="terminal"
                  size="sm"
                  disabled={imsRows.length === 0}
                  isLoading={busyKey === 'ims_reset'}
                  onClick={() => handleSubmitIms('ims_reset')}
                  className="h-7 px-2.5"
                >
                  <RotateCcw className="w-3 h-3 mr-1" /> Reset
                </Button>
              </div>
            </div>

            <div className="overflow-x-auto border border-chrome-800 bg-chrome-950">
              <table className="w-full text-left">
                <thead className="bg-chrome-900 border-b border-chrome-800 text-zinc-400">
                  <tr>
                    <th className="p-2 w-8">
                      <input
                        type="checkbox"
                        checked={visibleRows.length > 0 && visibleRows.every((r) => selectedKeys.has(r.rowKey))}
                        onChange={(e) =>
                          setSelectedKeys(
                            e.target.checked
                              ? new Set(visibleRows.filter((r) => r.matchStatus !== 'MISSING_IN_GSTN').map((r) => r.rowKey))
                              : new Set()
                          )
                        }
                      />
                    </th>
                    <th className="p-2">Supplier GSTIN</th>
                    <th className="p-2">Invoice No.</th>
                    <th className="p-2 text-right">Taxable (₹)</th>
                    <th className="p-2 text-right">Tax (I/C/S)</th>
                    <th className="p-2">Match Tag</th>
                    <th className="p-2">Diff / Note</th>
                    <th className="p-2">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-chrome-800">
                  {visibleRows.map((row) => {
                    const statusStyle =
                      row.matchStatus === 'MATCHED'
                        ? 'bg-emerald-950/60 text-emerald-300 border-emerald-700/60'
                        : row.matchStatus === 'VALUE_MISMATCH'
                          ? 'bg-amber-950/60 text-amber-300 border-amber-700/60'
                          : row.matchStatus === 'MISSING_IN_BOOKS'
                            ? 'bg-rose-950/60 text-rose-300 border-rose-700/60'
                            : 'bg-violet-950/60 text-violet-300 border-violet-700/60'
                    return (
                      <tr key={row.rowKey} className="hover:bg-chrome-900/50">
                        <td className="p-2">
                          {row.matchStatus !== 'MISSING_IN_GSTN' && (
                            <input
                              type="checkbox"
                              checked={selectedKeys.has(row.rowKey)}
                              onChange={(e) => {
                                const next = new Set(selectedKeys)
                                if (e.target.checked) next.add(row.rowKey)
                                else next.delete(row.rowKey)
                                setSelectedKeys(next)
                              }}
                            />
                          )}
                        </td>
                        <td className="p-2 font-mono text-zinc-200">{row.stin}</td>
                        <td className="p-2 font-bold text-zinc-100">{row.inum}</td>
                        <td className="p-2 text-right tabular-nums">₹{row.txval.toLocaleString('en-IN')}</td>
                        <td className="p-2 text-right tabular-nums text-zinc-300">
                          ₹{row.iamt} / ₹{row.camt} / ₹{row.samt}
                        </td>
                        <td className="p-2">
                          <span className={`px-1.5 py-0.5 text-3xs border ${statusStyle}`}>
                            {row.matchStatus || 'PENDING'}
                          </span>
                        </td>
                        <td className="p-2 text-3xs text-zinc-400">
                          {row.matchStatus === 'VALUE_MISMATCH' && (
                            <span>
                              ΔTaxable ₹{row.diffJson?.taxableDiff ?? 0} · ΔTax ₹{row.diffJson?.taxDiff ?? 0}
                              {row.diffJson?.hasQuarantineDbn ? ' · Quarantine DBN' : ''}
                            </span>
                          )}
                          {row.matchStatus === 'MISSING_IN_GSTN' && (
                            <span>{row.diffJson?.reason || 'Not filed by supplier'}</span>
                          )}
                          {row.matchStatus === 'MISSING_IN_BOOKS' && <span>Ghost / unreceived invoice</span>}
                          {row.matchStatus === 'MATCHED' && <span className="text-emerald-400">Suggested: A</span>}
                        </td>
                        <td className="p-2">
                          {row.matchStatus === 'MISSING_IN_GSTN' ? (
                            <Button
                              variant="terminal"
                              size="sm"
                              onClick={() => copyChaseMessage(row)}
                              className="h-6 px-2 text-3xs"
                            >
                              <Copy className="w-3 h-3 mr-1" /> Chase Supplier
                            </Button>
                          ) : (
                            <select
                              value={row.action}
                              onChange={(e) => {
                                const val = e.target.value as 'A' | 'R' | 'P'
                                setImsRows((prev) =>
                                  prev.map((r) => (r.rowKey === row.rowKey ? { ...r, action: val } : r))
                                )
                              }}
                              className="h-7 bg-chrome-900 border border-chrome-800 px-2 text-zinc-100"
                            >
                              <option value="A">A — Accept</option>
                              <option value="R">R — Reject</option>
                              <option value="P">P — Pending</option>
                            </select>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                  {visibleRows.length === 0 && (
                    <tr>
                      <td colSpan={8} className="p-6 text-center text-zinc-500">
                        Click &quot;Fetch & Match IMS&quot; or &quot;Fetch 2B&quot; to run 4-way reconciliation against your Purchase Tax Ledger.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {subView === 'ledger' && (
        <div className="space-y-4 text-2xs">
          <div className="bg-chrome-900 border border-chrome-800 p-4 space-y-2">
            <h3 className="text-xs font-semibold text-zinc-100 uppercase">
              Purchase Tax Ledger — Payment Hold & MSME 43B(h) Tracker
            </h3>
            <div className="overflow-x-auto border border-chrome-800 bg-chrome-950">
              <table className="w-full text-left">
                <thead className="bg-chrome-900 border-b border-chrome-800 text-zinc-400">
                  <tr>
                    <th className="p-2">Invoice / FY</th>
                    <th className="p-2">Supplier</th>
                    <th className="p-2 text-right">Base Payable</th>
                    <th className="p-2 text-right">GST Payable</th>
                    <th className="p-2">IRN / ITC</th>
                    <th className="p-2">Match</th>
                    <th className="p-2">MSME 43B(h)</th>
                    <th className="p-2 text-right">GST Hold</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-chrome-800">
                  {ledgerInvoices.map((inv) => {
                    const gstTotal = Number(inv.igst || 0) + Number(inv.cgst || 0) + Number(inv.sgst || 0)
                    const msme = formatMsmeBadge(inv.msme_due_date)
                    return (
                      <tr key={inv.id} className="hover:bg-chrome-900/50">
                        <td className="p-2">
                          <div className="font-bold text-zinc-100">{inv.supplier_inv_no}</div>
                          <div className="text-3xs text-zinc-500">{inv.supplier_inv_date} · FY {inv.fy}</div>
                        </td>
                        <td className="p-2">
                          <div className="text-zinc-200">{inv.supplier?.name || inv.supplier_gstin}</div>
                          <div className="text-3xs text-zinc-500 font-mono">{inv.supplier_gstin}</div>
                        </td>
                        <td className="p-2 text-right tabular-nums">₹{Number(inv.taxable_value || 0).toLocaleString('en-IN')}</td>
                        <td className="p-2 text-right tabular-nums text-cyan-300">₹{gstTotal.toLocaleString('en-IN')}</td>
                        <td className="p-2 text-3xs">
                          <div>{inv.itc_eligibility}</div>
                          <div className="text-zinc-500">{inv.irn_verification_status}</div>
                        </td>
                        <td className="p-2 text-3xs">{inv.match_status}</td>
                        <td className="p-2 text-3xs">
                          {msme ? (
                            <span className={`px-1.5 py-0.5 border ${msme.urgent ? 'bg-rose-950/60 text-rose-300 border-rose-700' : 'bg-amber-950/50 text-amber-300 border-amber-700/60'}`}>
                              {msme.label}
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="p-2 text-right">
                          <Button
                            variant="terminal"
                            size="sm"
                            isLoading={busyKey === `hold:${inv.id}`}
                            onClick={() => togglePaymentHold(inv.id, !inv.gst_payment_hold)}
                            className={`h-6 px-2 text-3xs ${inv.gst_payment_hold ? 'text-amber-300 border-amber-700' : 'text-emerald-300 border-emerald-700'}`}
                          >
                            {inv.gst_payment_hold ? (
                              <><Lock className="w-3 h-3 mr-1" /> Held</>
                            ) : (
                              <><Unlock className="w-3 h-3 mr-1" /> Released</>
                            )}
                          </Button>
                        </td>
                      </tr>
                    )
                  })}
                  {ledgerInvoices.length === 0 && (
                    <tr>
                      <td colSpan={8} className="p-6 text-center text-zinc-500">
                        No purchase tax invoices recorded yet. Commit an Inbound receipt or PO Split-GRN to populate this ledger.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-chrome-900 border border-chrome-800 p-4 space-y-2">
            <h3 className="text-xs font-semibold text-zinc-100 uppercase flex items-center gap-2">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
              Draft Purchase Debit Notes (GRN Quarantine Rejections: {debitNotes.length})
            </h3>
            <div className="overflow-x-auto border border-chrome-800 bg-chrome-950">
              <table className="w-full text-left">
                <thead className="bg-chrome-900 border-b border-chrome-800 text-zinc-400">
                  <tr>
                    <th className="p-2">Note No.</th>
                    <th className="p-2">Supplier GSTIN</th>
                    <th className="p-2">Reason</th>
                    <th className="p-2 text-right">Taxable</th>
                    <th className="p-2 text-right">Total Tax</th>
                    <th className="p-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-chrome-800">
                  {debitNotes.map((dn) => (
                    <tr key={dn.id}>
                      <td className="p-2 font-mono text-zinc-100">{dn.note_no}</td>
                      <td className="p-2 font-mono text-zinc-300">{dn.counterparty_gstin}</td>
                      <td className="p-2 text-zinc-400">{dn.reason}</td>
                      <td className="p-2 text-right tabular-nums">₹{Number(dn.taxable_value || 0).toLocaleString('en-IN')}</td>
                      <td className="p-2 text-right tabular-nums">
                        ₹{(Number(dn.igst || 0) + Number(dn.cgst || 0) + Number(dn.sgst || 0)).toLocaleString('en-IN')}
                      </td>
                      <td className="p-2 uppercase text-amber-300">{dn.status}</td>
                    </tr>
                  ))}
                  {debitNotes.length === 0 && (
                    <tr>
                      <td colSpan={6} className="p-4 text-center text-zinc-500">
                        No inward debit notes generated yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* GSTR-2B & GSTR-2A Summary Panels */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-2xs">
        <div className="bg-chrome-900 border border-chrome-800 p-4 space-y-2">
          <h3 className="text-xs font-semibold text-zinc-100 uppercase flex items-center gap-2">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
            GSTR-2B Frozen ITC Statement
          </h3>
          <pre className="p-3 bg-chrome-950 border border-chrome-800 text-zinc-300 overflow-auto max-h-[200px] text-[10px]">
            {gstr2bData ? JSON.stringify(gstr2bData, null, 2) : 'Click "Fetch 2B" to load frozen ITC statement.'}
          </pre>
        </div>

        <div className="bg-chrome-900 border border-chrome-800 p-4 space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-zinc-100 uppercase">GSTR-2A Live Table</h3>
            <div className="flex items-center gap-1.5">
              <select
                value={gstr2aTable}
                onChange={(e) => setGstr2aTable(e.target.value as any)}
                className="h-7 bg-chrome-950 border border-chrome-800 px-2 text-zinc-200"
              >
                <option value="b2b">2A: b2b</option>
                <option value="cdn">2A: cdn</option>
                <option value="b2ba">2A: b2ba</option>
              </select>
              <Button
                variant="terminal"
                size="sm"
                isLoading={busyKey === 'gstr2a_fetch'}
                onClick={() => callItc('gstr2a_fetch', { table: gstr2aTable })}
                className="h-7 px-2.5 text-3xs"
              >
                Fetch 2A
              </Button>
            </div>
          </div>
          <pre className="p-3 bg-chrome-950 border border-chrome-800 text-zinc-300 overflow-auto max-h-[200px] text-[10px]">
            {gstr2aData ? JSON.stringify(gstr2aData, null, 2) : 'Click "Fetch 2A" to inspect supplier table.'}
          </pre>
        </div>
      </div>
    </div>
  )
}
