'use client'

import React, { useCallback, useEffect, useState } from 'react'
import { FileText, RefreshCw, CheckCircle2, Send, Clock } from 'lucide-react'
import { Button } from '@repo/ui'

interface Gstr1WorkbenchProps {
  entities: Array<{ id: string; gstin: string; legal_name: string; is_primary: boolean }>
}

function getDefaultRetPeriod(): string {
  const d = new Date()
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  return `${mm}${d.getFullYear()}`
}

export function Gstr1Workbench({ entities }: Gstr1WorkbenchProps) {
  const [gstin, setGstin] = useState(entities.find((e) => e.is_primary)?.gstin || entities[0]?.gstin || '')
  const [retPeriod, setRetPeriod] = useState(getDefaultRetPeriod())
  const [pan, setPan] = useState('')
  const [evcOtp, setEvcOtp] = useState('')
  const [periodRow, setPeriodRow] = useState<any>(null)
  const [compiledSummary, setCompiledSummary] = useState<any>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null)

  useEffect(() => {
    if (!gstin && entities.length > 0) {
      const next = entities.find((e) => e.is_primary)?.gstin || entities[0]!.gstin
      setGstin(next)
      setPan(next.slice(2, 12))
    } else if (gstin && !pan) {
      setPan(gstin.slice(2, 12))
    }
  }, [entities, gstin, pan])

  const loadPeriod = useCallback(async () => {
    if (!gstin || !/^\d{6}$/.test(retPeriod)) return
    setIsLoading(true)
    try {
      const res = await fetch(
        `/api/admin/gst/gstr1?gstin=${encodeURIComponent(gstin)}&retPeriod=${encodeURIComponent(retPeriod)}`,
        { cache: 'no-store' }
      )
      const json = await res.json().catch(() => ({}))
      if (res.ok && json.success) {
        setPeriodRow(json.period || null)
        setCompiledSummary(json.compiledSummary || null)
      }
    } finally {
      setIsLoading(false)
    }
  }, [gstin, retPeriod])

  useEffect(() => {
    loadPeriod()
  }, [loadPeriod])

  const runAction = async (action: 'save' | 'resume' | 'file') => {
    if (!gstin || pan.length !== 10) {
      setFeedback({ type: 'error', message: 'Valid GSTIN and 10-char Signatory PAN are required.' })
      return
    }
    setBusyAction(action)
    setFeedback(null)
    try {
      const res = await fetch('/api/admin/gst/gstr1', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          gstin,
          retPeriod,
          pan: pan.toUpperCase(),
          ...(action === 'file' ? { evcOtp: evcOtp.trim() } : {}),
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        setFeedback({ type: 'error', message: json.error || `GSTR-1 ${action} failed` })
      } else {
        setPeriodRow(json.period)
        setFeedback({
          type: 'success',
          message:
            action === 'file'
              ? `GSTR-1 filed! Ref ID: ${json.period?.filed_ref_id || 'Recorded'}`
              : json.processing
                ? 'GSTN is processing save (HTTP 202). Click Resume Status in a moment.'
                : 'GSTR-1 saved & summary checksum locked. Ready to file with EVC OTP.',
        })
      }
    } finally {
      setBusyAction(null)
    }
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

      {/* Period & Signatory Controls */}
      <div className="bg-chrome-900 border border-chrome-800 p-4 grid grid-cols-1 sm:grid-cols-4 gap-3 text-2xs items-end">
        <div>
          <label className="text-zinc-400 block mb-1">GSTIN</label>
          <select
            value={gstin}
            onChange={(e) => {
              setGstin(e.target.value)
              setPan(e.target.value.slice(2, 12))
            }}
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
          <label className="text-zinc-400 block mb-1">Return Period (MMYYYY)</label>
          <input
            type="text"
            maxLength={6}
            value={retPeriod}
            onChange={(e) => setRetPeriod(e.target.value.replace(/\D/g, ''))}
            className="w-full h-8 bg-chrome-950 border border-chrome-800 px-2 text-zinc-100 font-mono"
          />
        </div>
        <div>
          <label className="text-zinc-400 block mb-1">Authorised Signatory PAN</label>
          <input
            type="text"
            maxLength={10}
            value={pan}
            onChange={(e) => setPan(e.target.value.toUpperCase())}
            className="w-full h-8 bg-chrome-950 border border-chrome-800 px-2 text-zinc-100 uppercase font-mono"
          />
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="px-2 py-1 border border-chrome-750 bg-chrome-950 text-zinc-200 uppercase">
            Status: {periodRow?.status || 'DRAFT'}
          </span>
          <Button variant="terminal" size="sm" onClick={loadPeriod} isLoading={isLoading} className="h-8 px-2.5">
            <RefreshCw className="w-3 h-3" />
          </Button>
        </div>
      </div>

      {/* Stepper Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Step 1 & 2: Compile + Save & Preview */}
        <div className="bg-chrome-900 border border-chrome-800 p-4 space-y-3 text-2xs">
          <h3 className="text-xs font-semibold text-zinc-100 uppercase flex items-center gap-2">
            <FileText className="w-3.5 h-3.5 text-cyan-400" />
            Step 1–2: Compile Outward Supplies & Save Preview
          </h3>

          <div className="grid grid-cols-3 gap-2 p-2.5 bg-chrome-950 border border-chrome-800">
            <div>
              <span className="text-zinc-500 block">Orders</span>
              <span className="font-bold text-zinc-100">{compiledSummary?.orderCount ?? 0}</span>
            </div>
            <div>
              <span className="text-zinc-500 block">Taxable Value</span>
              <span className="font-bold text-zinc-100">
                ₹{Number(compiledSummary?.taxableValue || 0).toLocaleString('en-IN')}
              </span>
            </div>
            <div>
              <span className="text-zinc-500 block">Total GST</span>
              <span className="font-bold text-emerald-400">
                ₹{Number(compiledSummary?.totalTax || 0).toLocaleString('en-IN')}
              </span>
            </div>
          </div>

          {/* Table-wise Books Summary (B2B / B2CS / CDNR / HSN) */}
          {compiledSummary?.tables && (
            <div className="border border-chrome-800 bg-chrome-950 overflow-hidden">
              <table className="w-full text-left text-[11px]">
                <thead className="bg-chrome-900 border-b border-chrome-800 text-zinc-400">
                  <tr>
                    <th className="p-2">GSTR-1 Table</th>
                    <th className="p-2 text-right">Records</th>
                    <th className="p-2 text-right">Taxable / Value</th>
                    <th className="p-2 text-right">GSTN Saved</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-chrome-800">
                  <tr>
                    <td className="p-2 text-zinc-200 font-semibold">B2B (Registered)</td>
                    <td className="p-2 text-right tabular-nums">{compiledSummary.tables.b2b?.count ?? 0}</td>
                    <td className="p-2 text-right tabular-nums">
                      ₹{Number(compiledSummary.tables.b2b?.taxable || 0).toLocaleString('en-IN')}
                    </td>
                    <td className="p-2 text-right text-cyan-300">
                      {periodRow?.saved_summary_json ? 'Synced' : 'Pending'}
                    </td>
                  </tr>
                  <tr>
                    <td className="p-2 text-zinc-200 font-semibold">B2CS (Retail / B2C)</td>
                    <td className="p-2 text-right tabular-nums">{compiledSummary.tables.b2cs?.count ?? 0}</td>
                    <td className="p-2 text-right tabular-nums">
                      ₹{Number(compiledSummary.tables.b2cs?.taxable || 0).toLocaleString('en-IN')}
                    </td>
                    <td className="p-2 text-right text-cyan-300">
                      {periodRow?.saved_summary_json ? 'Synced' : 'Pending'}
                    </td>
                  </tr>
                  <tr>
                    <td className="p-2 text-zinc-200 font-semibold">CDNR (Credit Notes)</td>
                    <td className="p-2 text-right tabular-nums">{compiledSummary.tables.cdnr?.count ?? 0}</td>
                    <td className="p-2 text-right tabular-nums">
                      ₹{Number(compiledSummary.tables.cdnr?.value || 0).toLocaleString('en-IN')}
                    </td>
                    <td className="p-2 text-right text-cyan-300">
                      {periodRow?.saved_summary_json ? 'Synced' : 'Pending'}
                    </td>
                  </tr>
                  <tr>
                    <td className="p-2 text-zinc-200 font-semibold">HSN Summary</td>
                    <td className="p-2 text-right tabular-nums">{compiledSummary.tables.hsn?.count ?? 0}</td>
                    <td className="p-2 text-right tabular-nums">
                      ₹{Number(compiledSummary?.taxableValue || 0).toLocaleString('en-IN')}
                    </td>
                    <td className="p-2 text-right text-cyan-300">
                      {periodRow?.saved_summary_json ? 'Synced' : 'Pending'}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}

          <div className="flex gap-2">
            <Button
              size="sm"
              disabled={periodRow?.status === 'FILED'}
              isLoading={busyAction === 'save'}
              onClick={() => runAction('save')}
              className="h-8 px-3 rounded-none"
            >
              Save & Preview to GSTN
            </Button>
            {periodRow?.status === 'SAVING' && (
              <Button
                variant="terminal"
                size="sm"
                isLoading={busyAction === 'resume'}
                onClick={() => runAction('resume')}
                className="h-8 px-3"
              >
                <Clock className="w-3 h-3 mr-1" /> Resume 202 Status
              </Button>
            )}
          </div>

          {periodRow?.chksum && (
            <div className="p-2 bg-chrome-950 border border-chrome-800 text-zinc-400">
              Locked GSTN Checksum: <strong className="text-cyan-300">{periodRow.chksum}</strong>
            </div>
          )}
        </div>

        {/* Step 3 & 4: Reconcile & File with EVC OTP */}
        <div className="bg-chrome-900 border border-chrome-800 p-4 space-y-3 text-2xs">
          <h3 className="text-xs font-semibold text-zinc-100 uppercase flex items-center gap-2">
            <Send className="w-3.5 h-3.5 text-emerald-400" />
            Step 3–4: File GSTR-1 with Alphanumeric EVC OTP
          </h3>

          {periodRow?.status === 'FILED' ? (
            <div className="p-4 bg-emerald-950/30 border border-emerald-800 text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>
                GSTR-1 Filed (Ref: <strong>{periodRow.filed_ref_id}</strong>). Period is locked.
              </span>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-zinc-400">
                Enter the 6-character alphanumeric EVC OTP sent to the signatory&apos;s mobile/email (e.g.{' '}
                <code>6C72A9</code>).
              </p>
              <div className="flex gap-2">
                <input
                  type="text"
                  maxLength={10}
                  value={evcOtp}
                  onChange={(e) => setEvcOtp(e.target.value.trim())}
                  placeholder="6-char EVC OTP"
                  className="flex-1 h-8 bg-chrome-950 border border-chrome-800 px-2.5 text-zinc-100 font-mono"
                />
                <Button
                  size="sm"
                  disabled={!periodRow?.saved_summary_json || !evcOtp.trim()}
                  isLoading={busyAction === 'file'}
                  onClick={() => runAction('file')}
                  className="h-8 px-4 rounded-none bg-emerald-600 hover:bg-emerald-500 text-white"
                >
                  File GSTR-1 (Irreversible)
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
