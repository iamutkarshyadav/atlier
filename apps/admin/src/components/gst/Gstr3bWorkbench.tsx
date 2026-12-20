'use client'

import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Receipt, RefreshCw, AlertTriangle, CheckCircle2, Calculator } from 'lucide-react'
import { Button } from '@repo/ui'

interface Gstr3bWorkbenchProps {
  entities: Array<{ id: string; gstin: string; legal_name: string; is_primary: boolean }>
}

function getDefaultRetPeriod(): string {
  const d = new Date()
  return `${String(d.getMonth() + 1).padStart(2, '0')}${d.getFullYear()}`
}

export function Gstr3bWorkbench({ entities }: Gstr3bWorkbenchProps) {
  const [gstin, setGstin] = useState(entities.find((e) => e.is_primary)?.gstin || entities[0]?.gstin || '')
  const [retPeriod, setRetPeriod] = useState(getDefaultRetPeriod())
  const [pan, setPan] = useState('')
  const [evcOtp, setEvcOtp] = useState('')
  const [offsetConfirmText, setOffsetConfirmText] = useState('')
  const [periodRow, setPeriodRow] = useState<any>(null)
  const [balances, setBalances] = useState<any>(null)
  const [radar, setRadar] = useState<any>(null)
  const [autoCompiledSummary, setAutoCompiledSummary] = useState<any>(null)
  const [adminOverride, setAdminOverride] = useState(false)
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null)

  // Tax Liability & Offset Calculator State
  const [liabIgst, setLiabIgst] = useState('0')
  const [liabCgst, setLiabCgst] = useState('0')
  const [liabSgst, setLiabSgst] = useState('0')

  const [itcIonI, setItcIonI] = useState('0')
  const [itcIonC, setItcIonC] = useState('0')
  const [itcIonS, setItcIonS] = useState('0')
  const [itcConC, setItcConC] = useState('0')
  const [itcConI, setItcConI] = useState('0')
  const [itcSonS, setItcSonS] = useState('0')
  const [itcSonI, setItcSonI] = useState('0')

  const [cashI, setCashI] = useState('0')
  const [cashC, setCashC] = useState('0')
  const [cashS, setCashS] = useState('0')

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
    const [pRes, rRes] = await Promise.all([
      fetch(`/api/admin/gst/gstr3b?gstin=${encodeURIComponent(gstin)}&retPeriod=${encodeURIComponent(retPeriod)}`, { cache: 'no-store' }),
      fetch(`/api/admin/gst/audit-radar?gstin=${encodeURIComponent(gstin)}&retPeriod=${encodeURIComponent(retPeriod)}`, { cache: 'no-store' }),
    ])
    const json = await pRes.json().catch(() => ({}))
    if (pRes.ok && json.success) {
      setPeriodRow(json.period || null)
      setAutoCompiledSummary(json.autoCompiledSummary || null)
      const osup =
        json.period?.saved_summary_json?.sup_details?.osup_det ||
        json.autoCompiledSummary?.osup_det
      if (osup) {
        setLiabIgst(String(osup.iamt ?? 0))
        setLiabCgst(String(osup.camt ?? 0))
        setLiabSgst(String(osup.samt ?? 0))
      }
    }
    const rJson = await rRes.json().catch(() => ({}))
    if (rRes.ok && rJson.success) {
      setRadar(rJson)
    }
  }, [gstin, retPeriod])

  useEffect(() => {
    loadPeriod()
  }, [loadPeriod])

  const available = useMemo(
    () => ({
      cash_igst: Number(balances?.cash_bal?.igst_tot_bal ?? 0),
      cash_cgst: Number(balances?.cash_bal?.cgst_tot_bal ?? 0),
      cash_sgst: Number(balances?.cash_bal?.sgst_tot_bal ?? 0),
      itc_igst: Number(balances?.itc_bal?.igst_bal ?? 0),
      itc_cgst: Number(balances?.itc_bal?.cgst_bal ?? 0),
      itc_sgst: Number(balances?.itc_bal?.sgst_bal ?? 0),
    }),
    [balances]
  )

  const handleAutoCalculateSetOff = () => {
    let remI = Math.max(0, Number(liabIgst) || 0)
    let remC = Math.max(0, Number(liabCgst) || 0)
    let remS = Math.max(0, Number(liabSgst) || 0)

    let poolItcI = available.itc_igst
    let poolItcC = available.itc_cgst
    let poolItcS = available.itc_sgst

    // 1. Exhaust IGST ITC completely first: IGST -> CGST -> SGST
    const iOnI = Math.min(remI, poolItcI)
    remI -= iOnI
    poolItcI -= iOnI

    const iOnC = Math.min(remC, poolItcI)
    remC -= iOnC
    poolItcI -= iOnC

    const iOnS = Math.min(remS, poolItcI)
    remS -= iOnS
    poolItcI -= iOnS

    // 2. Utilize CGST ITC: CGST -> IGST (never SGST)
    const cOnC = Math.min(remC, poolItcC)
    remC -= cOnC
    poolItcC -= cOnC

    const cOnI = Math.min(remI, poolItcC)
    remI -= cOnI
    poolItcC -= cOnI

    // 3. Utilize SGST ITC: SGST -> IGST (never CGST)
    const sOnS = Math.min(remS, poolItcS)
    remS -= sOnS
    poolItcS -= sOnS

    const sOnI = Math.min(remI, poolItcS)
    remI -= sOnI
    poolItcS -= sOnI

    setItcIonI(iOnI.toFixed(2))
    setItcIonC(iOnC.toFixed(2))
    setItcIonS(iOnS.toFixed(2))
    setItcConC(cOnC.toFixed(2))
    setItcConI(cOnI.toFixed(2))
    setItcSonS(sOnS.toFixed(2))
    setItcSonI(sOnI.toFixed(2))

    // 4. Route remaining liability to Cash Ledger
    setCashI(remI.toFixed(2))
    setCashC(remC.toFixed(2))
    setCashS(remS.toFixed(2))
    setFeedback({ type: 'success', message: 'Optimal statutory GST set-off calculated.' })
  }

  const exceedsBalance = useMemo(() => {
    const usedItcI = (Number(itcIonI) || 0) + (Number(itcIonC) || 0) + (Number(itcIonS) || 0)
    const usedItcC = (Number(itcConC) || 0) + (Number(itcConI) || 0)
    const usedItcS = (Number(itcSonS) || 0) + (Number(itcSonI) || 0)
    const usedCashI = Number(cashI) || 0
    const usedCashC = Number(cashC) || 0
    const usedCashS = Number(cashS) || 0

    if (!balances) return false
    return (
      usedItcI > available.itc_igst + 0.01 ||
      usedItcC > available.itc_cgst + 0.01 ||
      usedItcS > available.itc_sgst + 0.01 ||
      usedCashI > available.cash_igst + 0.01 ||
      usedCashC > available.cash_cgst + 0.01 ||
      usedCashS > available.cash_sgst + 0.01
    )
  }, [balances, available, itcIonI, itcIonC, itcIonS, itcConC, itcConI, itcSonS, itcSonI, cashI, cashC, cashS])

  const runAction = async (action: 'save' | 'ledgers' | 'offset' | 'evc_otp' | 'file') => {
    if (!gstin) return
    if (action === 'offset') {
      if (exceedsBalance) {
        setFeedback({ type: 'error', message: 'Entered ITC/Cash utilization exceeds available ledger balances.' })
        return
      }
      if (offsetConfirmText.trim().toUpperCase() !== 'OFFSET TAX') {
        setFeedback({ type: 'error', message: 'Type "OFFSET TAX" to confirm permanent ledger debit.' })
        return
      }
    }
    setBusyAction(action)
    setFeedback(null)
    try {
      const body: Record<string, any> = { action, gstin, retPeriod }
      if (action === 'evc_otp' || action === 'file') body.pan = pan.toUpperCase()
      if (action === 'file') {
        body.evcOtp = evcOtp.trim()
        body.adminOverride = adminOverride
      }
      if (action === 'offset') {
        body.payload = {
          pdcash: [
            {
              liab_ldg_id: 1,
              trans_typ: 30002,
              ipd: Number(cashI) || 0,
              cpd: Number(cashC) || 0,
              spd: Number(cashS) || 0,
            },
          ],
          pditc: {
            i_pdi: Number(itcIonI) || 0,
            c_pdi: Number(itcIonC) || 0,
            s_pdi: Number(itcIonS) || 0,
            c_pdc: Number(itcConC) || 0,
            i_pdc: Number(itcConI) || 0,
            s_pds: Number(itcSonS) || 0,
            i_pds: Number(itcSonI) || 0,
          },
        }
        if (balances) body.availableBalances = available
      }

      const res = await fetch('/api/admin/gst/gstr3b', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        setFeedback({ type: 'error', message: json.error || `GSTR-3B ${action} failed` })
      } else {
        if (json.balances) setBalances(json.balances)
        if (json.period) setPeriodRow(json.period)
        if (json.autoCompiledSummary) setAutoCompiledSummary(json.autoCompiledSummary)
        setFeedback({ type: 'success', message: `GSTR-3B ${action} completed.` })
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

      {/* Period & Status */}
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
          <label className="text-zinc-400 block mb-1">Signatory PAN</label>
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
          <Button variant="terminal" size="sm" onClick={loadPeriod} className="h-8 px-2.5">
            <RefreshCw className="w-3 h-3" />
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 text-2xs">
        {/* Steps 1–3: Save, Ledgers, Interactive Offset Calculator */}
        <div className="lg:col-span-7 bg-chrome-900 border border-chrome-800 p-4 space-y-3">
          <h3 className="text-xs font-semibold text-zinc-100 uppercase flex items-center gap-2">
            <Receipt className="w-3.5 h-3.5 text-cyan-400" />
            Step 1–3: Save Summary, Fetch Ledgers & Optimal Tax Offset Calculator
          </h3>

          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              disabled={periodRow?.status === 'FILED'}
              isLoading={busyAction === 'save'}
              onClick={() => runAction('save')}
              className="h-8 px-3 rounded-none"
            >
              1. Save Auto-Compiled GSTR-3B
            </Button>
            <Button
              variant="terminal"
              size="sm"
              isLoading={busyAction === 'ledgers'}
              onClick={() => runAction('ledgers')}
              className="h-8 px-3"
            >
              2. Fetch Cash & ITC Ledgers
            </Button>
            <Button
              variant="terminal"
              size="sm"
              onClick={handleAutoCalculateSetOff}
              className="h-8 px-3 border-cyan-700 text-cyan-300"
            >
              <Calculator className="w-3 h-3 mr-1" /> Auto-Calculate Optimal Set-Off
            </Button>
          </div>

          {autoCompiledSummary && (
            <div className="p-2.5 bg-chrome-950 border border-cyan-900/60 text-3xs grid grid-cols-2 sm:grid-cols-3 gap-2">
              <div>
                <span className="text-zinc-500 block">Auto-Compiled Outward ({autoCompiledSummary.orderCount} orders / {autoCompiledSummary.locationCount} loc)</span>
                <span className="font-mono text-zinc-100 font-semibold">
                  Tx: ₹{autoCompiledSummary.osup_det?.txval ?? 0} · I: ₹{autoCompiledSummary.osup_det?.iamt ?? 0} · C: ₹{autoCompiledSummary.osup_det?.camt ?? 0} · S: ₹{autoCompiledSummary.osup_det?.samt ?? 0}
                </span>
              </div>
              <div>
                <span className="text-zinc-500 block">Matched Eligible ITC ({autoCompiledSummary.eligiblePurchaseCount} inv)</span>
                <span className="font-mono text-emerald-400 font-semibold">
                  I: ₹{autoCompiledSummary.itc_net?.iamt ?? 0} · C: ₹{autoCompiledSummary.itc_net?.camt ?? 0} · S: ₹{autoCompiledSummary.itc_net?.samt ?? 0}
                </span>
              </div>
            </div>
          )}

          {balances && (
            <div className="p-2.5 bg-chrome-950 border border-chrome-800 grid grid-cols-2 gap-2">
              <div>
                <span className="text-zinc-500 block">Cash Available (IGST / CGST / SGST)</span>
                <span className="font-bold text-zinc-100">
                  ₹{available.cash_igst} / ₹{available.cash_cgst} / ₹{available.cash_sgst}
                </span>
              </div>
              <div>
                <span className="text-zinc-500 block">ITC Available (IGST / CGST / SGST)</span>
                <span className="font-bold text-emerald-400">
                  ₹{available.itc_igst} / ₹{available.itc_cgst} / ₹{available.itc_sgst}
                </span>
              </div>
            </div>
          )}

          {/* Liability + Set-Off Inputs */}
          <div className="grid grid-cols-3 gap-2 p-2.5 bg-chrome-950 border border-chrome-800">
            <div>
              <label className="text-zinc-400 block mb-1">Liability IGST (₹)</label>
              <input
                type="number"
                value={liabIgst}
                onChange={(e) => setLiabIgst(e.target.value)}
                className="w-full h-7 bg-chrome-900 border border-chrome-800 px-2 text-zinc-100"
              />
            </div>
            <div>
              <label className="text-zinc-400 block mb-1">Liability CGST (₹)</label>
              <input
                type="number"
                value={liabCgst}
                onChange={(e) => setLiabCgst(e.target.value)}
                className="w-full h-7 bg-chrome-900 border border-chrome-800 px-2 text-zinc-100"
              />
            </div>
            <div>
              <label className="text-zinc-400 block mb-1">Liability SGST (₹)</label>
              <input
                type="number"
                value={liabSgst}
                onChange={(e) => setLiabSgst(e.target.value)}
                className="w-full h-7 bg-chrome-900 border border-chrome-800 px-2 text-zinc-100"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 p-2.5 bg-chrome-950 border border-chrome-800">
            <div>
              <label className="text-zinc-500 block mb-1">Cash Pay IGST</label>
              <input
                type="number"
                value={cashI}
                onChange={(e) => setCashI(e.target.value)}
                className="w-full h-7 bg-chrome-900 border border-chrome-800 px-2 text-zinc-100"
              />
            </div>
            <div>
              <label className="text-zinc-500 block mb-1">Cash Pay CGST</label>
              <input
                type="number"
                value={cashC}
                onChange={(e) => setCashC(e.target.value)}
                className="w-full h-7 bg-chrome-900 border border-chrome-800 px-2 text-zinc-100"
              />
            </div>
            <div>
              <label className="text-zinc-500 block mb-1">Cash Pay SGST</label>
              <input
                type="number"
                value={cashS}
                onChange={(e) => setCashS(e.target.value)}
                className="w-full h-7 bg-chrome-900 border border-chrome-800 px-2 text-zinc-100"
              />
            </div>
          </div>

          {exceedsBalance && (
            <div className="p-2 bg-rose-950/50 border border-rose-800 text-rose-300">
              Entered ITC or Cash utilization exceeds available ledger balance.
            </div>
          )}

          <div className="p-3 bg-amber-950/20 border border-amber-800/50 space-y-2">
            <div className="text-amber-300 flex items-center gap-1.5 font-semibold">
              <AlertTriangle className="w-3.5 h-3.5" />
              Step 3: Permanent Liability Offset (Cannot Be Undone)
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={offsetConfirmText}
                onChange={(e) => setOffsetConfirmText(e.target.value)}
                placeholder='Type "OFFSET TAX"'
                className="flex-1 h-8 bg-chrome-950 border border-chrome-800 px-2.5 text-zinc-100"
              />
              <Button
                variant="terminal"
                size="sm"
                disabled={periodRow?.status === 'FILED' || exceedsBalance}
                isLoading={busyAction === 'offset'}
                onClick={() => runAction('offset')}
                className="h-8 px-3 border-amber-600 text-amber-300"
              >
                3. Offset Liability
              </Button>
            </div>
          </div>
        </div>

        {/* Steps 4–5: Notice-Prevention Radar, Request OTP & File */}
        <div className="lg:col-span-5 bg-chrome-900 border border-chrome-800 p-4 space-y-3">
          <h3 className="text-xs font-semibold text-zinc-100 uppercase">
            Step 4–5: Notice Radar, Signatory OTP & File GSTR-3B
          </h3>

          {radar && Array.isArray(radar.checks) && (
            <div className="space-y-1.5 p-2.5 bg-chrome-950 border border-chrome-800">
              <div className="flex items-center justify-between text-3xs uppercase font-semibold">
                <span className="text-zinc-300">Notice-Prevention Audit Radar</span>
                <span className={radar.pass ? 'text-emerald-400' : 'text-rose-400'}>
                  {radar.pass ? 'ALL CLEAR' : `${radar.blockers?.length || 0} BLOCKER(S)`}
                </span>
              </div>
              <div className="grid grid-cols-1 gap-1.5">
                {radar.checks.map((c: any) => (
                  <div
                    key={c.code}
                    className={`p-2 border text-3xs ${
                      c.status === 'pass'
                        ? 'bg-emerald-950/25 border-emerald-800/60 text-emerald-300'
                        : c.status === 'warning'
                          ? 'bg-amber-950/25 border-amber-800/60 text-amber-300'
                          : 'bg-rose-950/35 border-rose-800/70 text-rose-300'
                    }`}
                  >
                    <div className="font-semibold">{c.title}</div>
                    <div className="opacity-85">{c.detail}</div>
                  </div>
                ))}
              </div>
              {!radar.pass && (
                <label className="flex items-center gap-2 pt-1 text-3xs text-amber-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={adminOverride}
                    onChange={(e) => setAdminOverride(e.target.checked)}
                  />
                  Admin override: file despite audit blockers (logged)
                </label>
              )}
            </div>
          )}

          {periodRow?.status === 'FILED' ? (
            <div className="p-4 bg-emerald-950/30 border border-emerald-800 text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>
                GSTR-3B Filed (Ref: <strong>{periodRow.filed_ref_id}</strong>). Period is locked.
              </span>
            </div>
          ) : (
            <div className="space-y-3">
              <Button
                variant="terminal"
                size="sm"
                isLoading={busyAction === 'evc_otp'}
                onClick={() => runAction('evc_otp')}
                className="h-8 px-3"
              >
                4. Request GSTR-3B EVC OTP
              </Button>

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
                  disabled={!evcOtp.trim() || Boolean(radar && !radar.pass && !adminOverride)}
                  isLoading={busyAction === 'file'}
                  onClick={() => runAction('file')}
                  className="h-8 px-4 rounded-none bg-emerald-600 hover:bg-emerald-500 text-white"
                >
                  5. File GSTR-3B
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
