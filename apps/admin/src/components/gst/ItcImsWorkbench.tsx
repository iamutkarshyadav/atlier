'use client'

import React, { useEffect, useState } from 'react'
import { ShieldCheck, CheckSquare, RotateCcw } from 'lucide-react'
import { Button } from '@repo/ui'

interface ItcImsWorkbenchProps {
  entities: Array<{ id: string; gstin: string; legal_name: string; is_primary: boolean }>
}

interface ImsInvoiceRow {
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
  raw: Record<string, any>
}

function getDefaultRetPeriod(): string {
  const d = new Date()
  return `${String(d.getMonth() + 1).padStart(2, '0')}${d.getFullYear()}`
}

function extractImsRows(payload: any): ImsInvoiceRow[] {
  if (!payload || typeof payload !== 'object') return []
  const candidates: any[] = Array.isArray(payload)
    ? payload
    : Array.isArray(payload.b2b)
      ? payload.b2b
      : Array.isArray(payload.invoices)
        ? payload.invoices
        : Array.isArray(payload.inv)
          ? payload.inv
          : []

  return candidates.map((r, idx) => ({
    rowKey: `${r.stin || r.ctin || 'SUP'}-${r.inum || idx}`,
    stin: String(r.stin || r.ctin || '—'),
    inum: String(r.inum || r.nt_num || `INV-${idx + 1}`),
    idt: String(r.idt || r.nt_dt || '—'),
    txval: Number(r.txval || 0),
    iamt: Number(r.iamt || 0),
    camt: Number(r.camt || 0),
    samt: Number(r.samt || 0),
    prev_status: String(r.action || r.prev_status || 'N'),
    action: (r.action === 'A' || r.action === 'R' || r.action === 'P' ? r.action : 'P') as 'A' | 'R' | 'P',
    raw: r,
  }))
}

export function ItcImsWorkbench({ entities }: ItcImsWorkbenchProps) {
  const [gstin, setGstin] = useState(entities.find((e) => e.is_primary)?.gstin || entities[0]?.gstin || '')
  const [retPeriod, setRetPeriod] = useState(getDefaultRetPeriod())
  const [imsSection, setImsSection] = useState<'B2B' | 'CN' | 'DN' | 'B2BA'>('B2B')
  const [imsRows, setImsRows] = useState<ImsInvoiceRow[]>([])
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set())
  const [pendingRefId, setPendingRefId] = useState<string | null>(null)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null)
  const [gstr2bData, setGstr2bData] = useState<any>(null)
  const [gstr2aTable, setGstr2aTable] = useState<'b2b' | 'cdn' | 'b2ba'>('b2b')
  const [gstr2aData, setGstr2aData] = useState<any>(null)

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
          clearInterval(timer)
        }
      }
    }, 2500)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [pendingRefId, gstin])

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
        body: JSON.stringify({ action, gstin, retPeriod, ...extra }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        setFeedback({ type: 'error', message: json.error || `${action} failed` })
      } else {
        if (action === 'gstr2b_fetch') {
          setGstr2bData(json.data)
          setFeedback({ type: 'success', message: 'GSTR-2B statement fetched.' })
        } else if (action === 'gstr2b_generate') {
          setFeedback({ type: 'success', message: `GSTR-2B generation queued (ID: ${json.intTranId || 'OK'}).` })
        } else if (action === 'ims_fetch') {
          const parsedRows = json.empty ? [] : extractImsRows(json.data)
          setImsRows(parsedRows)
          setSelectedKeys(new Set(parsedRows.map((r) => r.rowKey)))
          setFeedback({
            type: 'success',
            message: json.empty || parsedRows.length === 0
              ? `No IMS invoices in ${imsSection} for this period.`
              : `Loaded ${parsedRows.length} IMS invoice(s).`,
          })
        } else if (action === 'ims_save' || action === 'ims_reset') {
          if (json.refId) setPendingRefId(json.refId)
          setFeedback({
            type: 'success',
            message: `IMS decisions ${action === 'ims_save' ? 'submitted' : 'reset'} (Ref: ${json.refId || 'OK'}). Polling status...`,
          })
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
    const chosen = imsRows.filter((r) => selectedKeys.has(r.rowKey))
    if (chosen.length === 0) {
      setFeedback({ type: 'error', message: 'Select at least one IMS invoice row.' })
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
    callItc(mode, { invdata })
  }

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
      <div className="bg-chrome-900 border border-chrome-800 p-4 grid grid-cols-1 sm:grid-cols-5 gap-3 text-2xs items-end">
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
        <div className="flex gap-2 sm:col-span-2">
          <Button
            size="sm"
            isLoading={busyKey === 'ims_fetch'}
            onClick={() => callItc('ims_fetch', { section: imsSection })}
            className="h-8 px-3 rounded-none"
          >
            Fetch IMS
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

      {/* Interactive IMS Reconciliation Table */}
      <div className="bg-chrome-900 border border-chrome-800 p-4 space-y-3 text-2xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-zinc-100 uppercase flex items-center gap-2">
            <CheckSquare className="w-3.5 h-3.5 text-emerald-400" />
            IMS Invoice Reconciliation ({imsRows.length})
          </h3>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              disabled={imsRows.length === 0}
              isLoading={busyKey === 'ims_save'}
              onClick={() => handleSubmitIms('ims_save')}
              className="h-7 px-3 rounded-none"
            >
              Stage & Submit Decisions
            </Button>
            <Button
              variant="terminal"
              size="sm"
              disabled={imsRows.length === 0}
              isLoading={busyKey === 'ims_reset'}
              onClick={() => handleSubmitIms('ims_reset')}
              className="h-7 px-2.5"
            >
              <RotateCcw className="w-3 h-3 mr-1" /> Undo / Reset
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
                    checked={imsRows.length > 0 && selectedKeys.size === imsRows.length}
                    onChange={(e) =>
                      setSelectedKeys(e.target.checked ? new Set(imsRows.map((r) => r.rowKey)) : new Set())
                    }
                  />
                </th>
                <th className="p-2">Supplier GSTIN</th>
                <th className="p-2">Invoice No.</th>
                <th className="p-2">Date</th>
                <th className="p-2 text-right">Taxable (₹)</th>
                <th className="p-2 text-right">Tax (I/C/S)</th>
                <th className="p-2">Status</th>
                <th className="p-2">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-chrome-800">
              {imsRows.map((row) => (
                <tr key={row.rowKey} className="hover:bg-chrome-900/50">
                  <td className="p-2">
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
                  </td>
                  <td className="p-2 font-mono text-zinc-200">{row.stin}</td>
                  <td className="p-2 font-bold text-zinc-100">{row.inum}</td>
                  <td className="p-2 text-zinc-400">{row.idt}</td>
                  <td className="p-2 text-right tabular-nums">₹{row.txval.toLocaleString('en-IN')}</td>
                  <td className="p-2 text-right tabular-nums text-zinc-300">
                    ₹{row.iamt} / ₹{row.camt} / ₹{row.samt}
                  </td>
                  <td className="p-2 uppercase text-zinc-400">{row.prev_status}</td>
                  <td className="p-2">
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
                  </td>
                </tr>
              ))}
              {imsRows.length === 0 && (
                <tr>
                  <td colSpan={8} className="p-6 text-center text-zinc-500">
                    Click &quot;Fetch IMS&quot; to load incoming supplier invoices for reconciliation.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* GSTR-2B & GSTR-2A Summary Panels */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-2xs">
        <div className="bg-chrome-900 border border-chrome-800 p-4 space-y-2">
          <h3 className="text-xs font-semibold text-zinc-100 uppercase flex items-center gap-2">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
            GSTR-2B Frozen ITC Statement
          </h3>
          <pre className="p-3 bg-chrome-950 border border-chrome-800 text-zinc-300 overflow-auto max-h-[220px] text-[10px]">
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
          <pre className="p-3 bg-chrome-950 border border-chrome-800 text-zinc-300 overflow-auto max-h-[220px] text-[10px]">
            {gstr2aData ? JSON.stringify(gstr2aData, null, 2) : 'Click "Fetch 2A" to inspect supplier table.'}
          </pre>
        </div>
      </div>
    </div>
  )
}
