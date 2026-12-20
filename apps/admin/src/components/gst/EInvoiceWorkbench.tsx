'use client'

import React, { useCallback, useEffect, useState } from 'react'
import { Truck, FileCheck2, Download, XCircle, RefreshCw, ShieldAlert, Plus } from 'lucide-react'
import { Button } from '@repo/ui'

interface EInvoiceWorkbenchProps {
  entities: Array<{ id: string; gstin: string; legal_name: string; is_primary: boolean }>
  testMode: boolean
}

export function EInvoiceWorkbench({ entities, testMode }: EInvoiceWorkbenchProps) {
  const [einvoices, setEinvoices] = useState<any[]>([])
  const [ewaybills, setEwaybills] = useState<any[]>([])
  const [orders, setOrders] = useState<any[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null)

  const [sellerGstin, setSellerGstin] = useState(
    entities.find((e) => e.is_primary)?.gstin || entities[0]?.gstin || ''
  )
  const [buyerGstin, setBuyerGstin] = useState('')
  const [vehicleNo, setVehicleNo] = useState('')
  const [distanceKm, setDistanceKm] = useState('0')
  const [simulateEwbFail, setSimulateEwbFail] = useState(false)

  // EWB Operation Modal State
  const [ewbModalMode, setEwbModalMode] = useState<'update_vehicle' | 'close' | 'standalone' | null>(null)
  const [activeEwbRow, setActiveEwbRow] = useState<any>(null)
  const [modalVehicleNo, setModalVehicleNo] = useState('')
  const [modalFromPlace, setModalFromPlace] = useState('BENGALURU')
  const [modalClosureDate, setModalClosureDate] = useState(() => {
    const d = new Date()
    return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`
  })
  const [standaloneDocNo, setStandaloneDocNo] = useState('')
  const [standaloneToGstin, setStandaloneToGstin] = useState('')
  const [standaloneValue, setStandaloneValue] = useState('1000')

  useEffect(() => {
    if (!sellerGstin && entities.length > 0) {
      setSellerGstin(entities.find((e) => e.is_primary)?.gstin || entities[0]!.gstin)
    }
  }, [entities, sellerGstin])

  const loadData = useCallback(async () => {
    setIsLoading(true)
    try {
      const [einvRes, ewbRes] = await Promise.all([
        fetch('/api/admin/gst/einvoice', { cache: 'no-store' }),
        fetch('/api/admin/gst/ewaybill', { cache: 'no-store' }),
      ])
      const [einvJson, ewbJson] = await Promise.all([
        einvRes.json().catch(() => ({})),
        ewbRes.json().catch(() => ({})),
      ])
      if (einvRes.ok && einvJson.success) {
        setEinvoices(einvJson.einvoices || [])
        setOrders(einvJson.orders || [])
      }
      if (ewbRes.ok && ewbJson.success) {
        setEwaybills(ewbJson.ewaybills || [])
      }
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    loadData()
  }, [loadData])

  const handleValidateOrder = async (orderId: string) => {
    if (!sellerGstin) {
      setFeedback({ type: 'error', message: 'Register a company GSTIN in Settings first.' })
      return
    }
    setBusyKey(`val-${orderId}`)
    setFeedback(null)
    try {
      const res = await fetch('/api/admin/gst/einvoice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'validate', sellerGstin, orderId }),
      })
      const json = await res.json().catch(() => ({}))
      const v = json.validation || {}
      if (!res.ok) {
        setFeedback({ type: 'error', message: json.error || 'Validation failed' })
      } else if (v.valid) {
        setFeedback({ type: 'success', message: 'Pre-flight INV-01 check passed (0 credits charged).' })
      } else {
        setFeedback({ type: 'error', message: `Validation failed: ${v.errors?.[0]?.message || 'Check payload'}` })
      }
    } finally {
      setBusyKey(null)
    }
  }

  const handleGenerateIrn = async (orderId: string) => {
    if (!sellerGstin) {
      setFeedback({ type: 'error', message: 'Register a company GSTIN in Settings first.' })
      return
    }
    setBusyKey(`gen-${orderId}`)
    setFeedback(null)
    try {
      const res = await fetch('/api/admin/gst/einvoice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'generate',
          sellerGstin,
          orderId,
          buyerGstin: buyerGstin.trim().toUpperCase() || null,
          includeEwaybill: true,
          distanceKm: parseInt(distanceKm, 10) || 0,
          vehicleNo: vehicleNo.trim() || undefined,
          ...(testMode && simulateEwbFail ? { testScenario: 'ewaybill_failed' } : {}),
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        setFeedback({ type: 'error', message: json.error || 'IRN generation failed' })
      } else {
        const e = json.einvoice
        if (e.ewaybill_status === 'failed') {
          setFeedback({
            type: 'error',
            message: `IRN ${e.irn} issued, but E-Way Bill was refused. Use "Recover EWB (/from-irn)" below.`,
          })
        } else {
          setFeedback({
            type: 'success',
            message: `IRN ${e.irn} issued${e.ewaybill_no ? ` · E-Way Bill: ${e.ewaybill_no}` : ''}.`,
          })
        }
        await loadData()
      }
    } finally {
      setBusyKey(null)
    }
  }

  const handleRecoverEwbFromIrn = async (row: any) => {
    setBusyKey(`ewb-${row.irn}`)
    setFeedback(null)
    try {
      const res = await fetch('/api/admin/gst/ewaybill', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'from_irn',
          sellerGstin: row.seller_gstin,
          irn: row.irn,
          distance: parseInt(distanceKm, 10) || 10,
          transMode: '1',
          vehicleNo: vehicleNo.trim() || undefined,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        setFeedback({ type: 'error', message: json.error || 'EWB recovery failed' })
      } else {
        setFeedback({ type: 'success', message: `E-Way Bill ${json.result?.ewaybill_no} generated from IRN!` })
        await loadData()
      }
    } finally {
      setBusyKey(null)
    }
  }

  const handleCancelIrn = async (row: any) => {
    setBusyKey(`cnl-${row.irn}`)
    setFeedback(null)
    try {
      const res = await fetch('/api/admin/gst/einvoice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'cancel', sellerGstin: row.seller_gstin, irn: row.irn }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        setFeedback({ type: 'error', message: json.error || 'Failed to cancel IRN' })
      } else {
        setFeedback({ type: 'success', message: `IRN ${row.irn} cancelled.` })
        await loadData()
      }
    } finally {
      setBusyKey(null)
    }
  }

  const handleDownloadEwbPdf = async (seller: string, ewbNo: string) => {
    setBusyKey(`pdf-${ewbNo}`)
    try {
      const res = await fetch('/api/admin/gst/ewaybill', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'pdf', sellerGstin: seller, ewaybillNo: ewbNo }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.pdfBase64) {
        setFeedback({ type: 'error', message: json.error || 'PDF unavailable in this mode' })
        return
      }
      const link = document.createElement('a')
      link.href = `data:application/pdf;base64,${json.pdfBase64}`
      link.download = `EWB-${ewbNo}.pdf`
      link.click()
    } finally {
      setBusyKey(null)
    }
  }

  const handleCancelEwb = async (row: any) => {
    setBusyKey(`ewb-cnl-${row.ewaybill_no}`)
    try {
      const res = await fetch('/api/admin/gst/ewaybill', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'cancel',
          sellerGstin: row.gstin,
          ewaybillNo: row.ewaybill_no,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        setFeedback({ type: 'error', message: json.error || 'Failed to cancel E-Way Bill' })
      } else {
        setFeedback({ type: 'success', message: `E-Way Bill ${row.ewaybill_no} cancelled.` })
        await loadData()
      }
    } finally {
      setBusyKey(null)
    }
  }

  const handleSubmitEwbModal = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!ewbModalMode) return
    setBusyKey('ewb-modal')
    setFeedback(null)
    try {
      let body: Record<string, any>
      if (ewbModalMode === 'update_vehicle' && activeEwbRow) {
        body = {
          action: 'update_vehicle',
          sellerGstin: activeEwbRow.gstin,
          ewaybillNo: activeEwbRow.ewaybill_no,
          vehicleNo: modalVehicleNo.trim(),
          fromPlace: modalFromPlace.trim() || 'BENGALURU',
        }
      } else if (ewbModalMode === 'close' && activeEwbRow) {
        body = {
          action: 'close',
          sellerGstin: activeEwbRow.gstin,
          ewaybillNo: activeEwbRow.ewaybill_no,
          closureDate: modalClosureDate.trim(),
        }
      } else {
        if (!sellerGstin) {
          setFeedback({ type: 'error', message: 'Select a Seller GSTIN first.' })
          return
        }
        const val = Number(standaloneValue) || 1000
        body = {
          action: 'generate_standalone',
          sellerGstin,
          payload: {
            supplyType: 'O',
            subSupplyType: 1,
            docType: 'INV',
            docNo: standaloneDocNo.trim() || `INV-${Date.now().toString().slice(-6)}`,
            docDate: modalClosureDate.trim(),
            fromGstin: sellerGstin,
            fromStateCode: parseInt(sellerGstin.slice(0, 2), 10) || 29,
            fromPincode: 560001,
            toGstin: standaloneToGstin.trim().toUpperCase() || 'URP',
            toStateCode: 29,
            toPincode: 560001,
            transDistance: parseInt(distanceKm, 10) || 10,
            transactionType: 1,
            totalValue: val,
            totInvValue: val,
            ...(modalVehicleNo.trim() ? { vehicleNo: modalVehicleNo.replace(/[\s-]/g, '').toUpperCase() } : {}),
            itemList: [{ productName: 'Luxury Apparel', hsnCode: 6201, taxableAmount: val }],
          },
        }
      }

      const res = await fetch('/api/admin/gst/ewaybill', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        setFeedback({ type: 'error', message: json.error || 'E-Way Bill operation failed' })
      } else {
        setFeedback({ type: 'success', message: `E-Way Bill operation (${ewbModalMode}) succeeded.` })
        setEwbModalMode(null)
        await loadData()
      }
    } finally {
      setBusyKey(null)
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

      {/* Dispatch / IRN Generation Controls */}
      <div className="bg-chrome-900 border border-chrome-800 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-2xs items-end">
        <div>
          <label className="text-zinc-400 block mb-1">Seller GSTIN</label>
          <select
            value={sellerGstin}
            onChange={(e) => setSellerGstin(e.target.value)}
            className="w-full h-8 bg-chrome-950 border border-chrome-800 px-2 text-zinc-100"
          >
            {entities.length === 0 && <option value="">No GSTIN registered</option>}
            {entities.map((e) => (
              <option key={e.id} value={e.gstin}>
                {e.gstin} ({e.legal_name})
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="text-zinc-400 block mb-1">Buyer GSTIN (optional for B2B)</label>
          <input
            type="text"
            maxLength={15}
            value={buyerGstin}
            onChange={(e) => setBuyerGstin(e.target.value.toUpperCase())}
            placeholder="27BBBBB1111B1Z6"
            className="w-full h-8 bg-chrome-950 border border-chrome-800 px-2 text-zinc-100 uppercase"
          />
        </div>
        <div>
          <label className="text-zinc-400 block mb-1">Vehicle No (Part-B)</label>
          <input
            type="text"
            value={vehicleNo}
            onChange={(e) => setVehicleNo(e.target.value.toUpperCase())}
            placeholder="KA01AB1234"
            className="w-full h-8 bg-chrome-950 border border-chrome-800 px-2 text-zinc-100 uppercase"
          />
        </div>
        <div>
          <label className="text-zinc-400 block mb-1">Distance (km, 0 = auto)</label>
          <input
            type="number"
            min="0"
            max="4000"
            value={distanceKm}
            onChange={(e) => setDistanceKm(e.target.value)}
            className="w-full h-8 bg-chrome-950 border border-chrome-800 px-2 text-zinc-100"
          />
        </div>
        <div className="flex items-center justify-between gap-2">
          {testMode && (
            <label className="flex items-center gap-1.5 text-amber-300 cursor-pointer">
              <input
                type="checkbox"
                checked={simulateEwbFail}
                onChange={(e) => setSimulateEwbFail(e.target.checked)}
                className="accent-amber-400"
              />
              <span>Sim EWB Fail</span>
            </label>
          )}
          <Button
            variant="terminal"
            size="sm"
            onClick={() => {
              setActiveEwbRow(null)
              setEwbModalMode('standalone')
            }}
            className="h-8 px-2.5 text-3xs"
          >
            <Plus className="w-3 h-3 mr-1" /> Standalone EWB
          </Button>
          <Button variant="terminal" size="sm" onClick={loadData} isLoading={isLoading} className="h-8 px-2.5">
            <RefreshCw className="w-3 h-3" />
          </Button>
        </div>
      </div>

      {/* Standalone & Tracked E-Way Bills */}
      <div className="bg-chrome-900 border border-chrome-800 p-4 space-y-2">
        <h3 className="text-xs font-semibold text-zinc-100 uppercase tracking-wider flex items-center gap-2">
          <Truck className="w-3.5 h-3.5 text-cyan-400" />
          Standalone & Tracked E-Way Bills ({ewaybills.length})
        </h3>
        <div className="overflow-x-auto border border-chrome-800 bg-chrome-950">
          <table className="w-full text-left text-2xs">
            <thead className="bg-chrome-900 border-b border-chrome-800 text-zinc-400">
              <tr>
                <th className="p-2">EWB No</th>
                <th className="p-2">Doc No</th>
                <th className="p-2">Vehicle</th>
                <th className="p-2">Status</th>
                <th className="p-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-chrome-800">
              {ewaybills.map((ewb) => (
                <tr key={ewb.id} className="hover:bg-chrome-900/50">
                  <td className="p-2 font-mono font-bold text-cyan-300">{ewb.ewaybill_no}</td>
                  <td className="p-2 text-zinc-200">{ewb.doc_no}</td>
                  <td className="p-2 font-mono text-zinc-400">{ewb.vehicle_no || '—'}</td>
                  <td className="p-2 uppercase">{ewb.status}</td>
                  <td className="p-2 text-right space-x-1.5">
                    {ewb.status === 'ACT' && (
                      <>
                        <Button
                          variant="terminal"
                          size="sm"
                          onClick={() => {
                            setActiveEwbRow(ewb)
                            setModalVehicleNo(ewb.vehicle_no || '')
                            setEwbModalMode('update_vehicle')
                          }}
                          className="h-6 px-2 text-3xs"
                        >
                          Update Vehicle
                        </Button>
                        <Button
                          variant="terminal"
                          size="sm"
                          onClick={() => {
                            setActiveEwbRow(ewb)
                            setEwbModalMode('close')
                          }}
                          className="h-6 px-2 text-3xs"
                        >
                          Close EWB
                        </Button>
                        <Button
                          variant="terminal"
                          size="sm"
                          isLoading={busyKey === `ewb-cnl-${ewb.ewaybill_no}`}
                          onClick={() => handleCancelEwb(ewb)}
                          className="h-6 px-2 text-3xs border-rose-700 text-rose-300"
                        >
                          Cancel EWB
                        </Button>
                      </>
                    )}
                    <Button
                      variant="terminal"
                      size="sm"
                      isLoading={busyKey === `pdf-${ewb.ewaybill_no}`}
                      onClick={() => handleDownloadEwbPdf(ewb.gstin, ewb.ewaybill_no)}
                      className="h-6 px-2 text-3xs"
                    >
                      <Download className="w-3 h-3 mr-1" /> PDF
                    </Button>
                  </td>
                </tr>
              ))}
              {ewaybills.length === 0 && (
                <tr>
                  <td colSpan={5} className="p-4 text-center text-zinc-500">
                    No standalone E-Way Bills yet. Click &quot;Standalone EWB&quot; above to generate one.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Issued E-Invoices Registry */}
      <div className="bg-chrome-900 border border-chrome-800 p-4 space-y-2">
        <h3 className="text-xs font-semibold text-zinc-100 uppercase tracking-wider flex items-center gap-2">
          <FileCheck2 className="w-3.5 h-3.5 text-emerald-400" />
          Issued E-Invoices (IRN) & Attached E-Way Bills ({einvoices.length})
        </h3>
        <div className="overflow-x-auto border border-chrome-800 bg-chrome-950">
          <table className="w-full text-left text-2xs">
            <thead className="bg-chrome-900 border-b border-chrome-800 text-zinc-400">
              <tr>
                <th className="p-2">Doc No</th>
                <th className="p-2">IRN</th>
                <th className="p-2">IRN Status</th>
                <th className="p-2">E-Way Bill</th>
                <th className="p-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-chrome-800">
              {einvoices.map((row) => (
                <tr key={row.id} className="hover:bg-chrome-900/50">
                  <td className="p-2 font-bold text-zinc-100">{row.doc_no}</td>
                  <td className="p-2 text-zinc-300 font-mono truncate max-w-[220px]" title={row.irn}>
                    {row.irn}
                  </td>
                  <td className="p-2 uppercase">
                    <div className="flex flex-col gap-0.5">
                      <span className={row.irn_status === 'active' ? 'text-emerald-400' : 'text-rose-400'}>
                        {row.irn_status}
                      </span>
                      {row.cancel_retry_pending && (
                        <span
                          className="text-[10px] text-amber-400 font-normal normal-case"
                          title={row.cancel_error || 'Cancel failed earlier — retry pending'}
                        >
                          Cancel Retry Pending
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="p-2">
                    {row.ewaybill_status === 'generated' ? (
                      <span className="text-cyan-300 font-mono">{row.ewaybill_no}</span>
                    ) : row.ewaybill_status === 'failed' ? (
                      <span className="text-amber-400 flex items-center gap-1">
                        <ShieldAlert className="w-3 h-3" /> EWB Refused
                      </span>
                    ) : (
                      <span className="text-zinc-500">Not Requested</span>
                    )}
                  </td>
                  <td className="p-2 text-right space-x-1.5">
                    {row.cancel_retry_pending && row.irn_status === 'active' && (
                      <Button
                        variant="terminal"
                        size="sm"
                        isLoading={busyKey === `cnl-${row.irn}`}
                        onClick={() => handleCancelIrn(row)}
                        className="h-6 px-2 text-3xs border-amber-600 text-amber-300"
                      >
                        <RefreshCw className="w-3 h-3 mr-1" /> Retry Cancel
                      </Button>
                    )}
                    {row.ewaybill_status === 'failed' && (
                      <Button
                        variant="terminal"
                        size="sm"
                        isLoading={busyKey === `ewb-${row.irn}`}
                        onClick={() => handleRecoverEwbFromIrn(row)}
                        className="h-6 px-2 text-3xs border-amber-600 text-amber-300"
                      >
                        Recover EWB (/from-irn)
                      </Button>
                    )}
                    {row.ewaybill_no && (
                      <Button
                        variant="terminal"
                        size="sm"
                        isLoading={busyKey === `pdf-${row.ewaybill_no}`}
                        onClick={() => handleDownloadEwbPdf(row.seller_gstin, row.ewaybill_no)}
                        className="h-6 px-2 text-3xs"
                      >
                        <Download className="w-3 h-3 mr-1" /> EWB PDF
                      </Button>
                    )}
                    {row.irn_status === 'active' && !row.cancel_retry_pending && (
                      <Button
                        variant="terminal"
                        size="sm"
                        isLoading={busyKey === `cnl-${row.irn}`}
                        onClick={() => handleCancelIrn(row)}
                        className="h-6 px-2 text-3xs border-rose-700 text-rose-300"
                      >
                        <XCircle className="w-3 h-3 mr-1" /> Cancel IRN
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
              {einvoices.length === 0 && (
                <tr>
                  <td colSpan={5} className="p-6 text-center text-zinc-500">
                    No E-Invoices generated yet. Select an order below to validate and generate an IRN.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Eligible Orders Queue */}
      <div className="bg-chrome-900 border border-chrome-800 p-4 space-y-2">
        <h3 className="text-xs font-semibold text-zinc-100 uppercase tracking-wider flex items-center gap-2">
          <Truck className="w-3.5 h-3.5 text-cyan-400" />
          Orders Eligible for IRN & E-Way Bill ({orders.length})
        </h3>
        <div className="overflow-x-auto border border-chrome-800 bg-chrome-950 max-h-[340px]">
          <table className="w-full text-left text-2xs">
            <thead className="bg-chrome-900 border-b border-chrome-800 text-zinc-400">
              <tr>
                <th className="p-2">Order / Invoice</th>
                <th className="p-2">Status</th>
                <th className="p-2 text-right">Total</th>
                <th className="p-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-chrome-800">
              {orders.map((ord) => (
                <tr key={ord.id} className="hover:bg-chrome-900/50">
                  <td className="p-2 font-bold text-zinc-100">
                    {ord.invoice_number || ord.order_number || ord.id.slice(0, 8)}
                  </td>
                  <td className="p-2 uppercase text-zinc-400">{ord.status}</td>
                  <td className="p-2 text-right tabular-nums text-zinc-200">
                    ₹{Number(ord.total || 0).toLocaleString('en-IN')}
                  </td>
                  <td className="p-2 text-right space-x-1.5">
                    <Button
                      variant="terminal"
                      size="sm"
                      isLoading={busyKey === `val-${ord.id}`}
                      onClick={() => handleValidateOrder(ord.id)}
                      className="h-6 px-2 text-3xs"
                    >
                      Validate (Free)
                    </Button>
                    <Button
                      size="sm"
                      isLoading={busyKey === `gen-${ord.id}`}
                      onClick={() => handleGenerateIrn(ord.id)}
                      className="h-6 px-2.5 text-3xs rounded-none"
                    >
                      Generate IRN + EWB
                    </Button>
                  </td>
                </tr>
              ))}
              {orders.length === 0 && (
                <tr>
                  <td colSpan={4} className="p-6 text-center text-zinc-500">
                    No active orders available.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* E-Way Bill Operations Modal */}
      {ewbModalMode && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
          <form
            onSubmit={handleSubmitEwbModal}
            className="bg-chrome-900 border border-chrome-800 max-w-md w-full p-5 space-y-3 text-2xs"
          >
            <h3 className="text-xs font-bold uppercase text-zinc-100">
              {ewbModalMode === 'update_vehicle'
                ? `Update Vehicle (Part-B) — ${activeEwbRow?.ewaybill_no}`
                : ewbModalMode === 'close'
                  ? `Close E-Way Bill — ${activeEwbRow?.ewaybill_no}`
                  : 'Generate Standalone E-Way Bill'}
            </h3>

            {ewbModalMode === 'update_vehicle' && (
              <>
                <div>
                  <label className="text-zinc-400 block mb-1">New Vehicle No *</label>
                  <input
                    type="text"
                    required
                    value={modalVehicleNo}
                    onChange={(e) => setModalVehicleNo(e.target.value.toUpperCase())}
                    placeholder="KA01AB1234"
                    className="w-full h-8 bg-chrome-950 border border-chrome-800 px-2.5 text-zinc-100 uppercase"
                  />
                </div>
                <div>
                  <label className="text-zinc-400 block mb-1">From Place</label>
                  <input
                    type="text"
                    value={modalFromPlace}
                    onChange={(e) => setModalFromPlace(e.target.value.toUpperCase())}
                    className="w-full h-8 bg-chrome-950 border border-chrome-800 px-2.5 text-zinc-100 uppercase"
                  />
                </div>
              </>
            )}

            {ewbModalMode === 'close' && (
              <div>
                <label className="text-zinc-400 block mb-1">Closure Date (dd/MM/yyyy) *</label>
                <input
                  type="text"
                  required
                  value={modalClosureDate}
                  onChange={(e) => setModalClosureDate(e.target.value)}
                  className="w-full h-8 bg-chrome-950 border border-chrome-800 px-2.5 text-zinc-100"
                />
              </div>
            )}

            {ewbModalMode === 'standalone' && (
              <>
                <div>
                  <label className="text-zinc-400 block mb-1">Document No *</label>
                  <input
                    type="text"
                    required
                    value={standaloneDocNo}
                    onChange={(e) => setStandaloneDocNo(e.target.value)}
                    placeholder="INV-1001"
                    className="w-full h-8 bg-chrome-950 border border-chrome-800 px-2.5 text-zinc-100"
                  />
                </div>
                <div>
                  <label className="text-zinc-400 block mb-1">Recipient GSTIN (or URP)</label>
                  <input
                    type="text"
                    value={standaloneToGstin}
                    onChange={(e) => setStandaloneToGstin(e.target.value.toUpperCase())}
                    placeholder="URP"
                    className="w-full h-8 bg-chrome-950 border border-chrome-800 px-2.5 text-zinc-100 uppercase"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-zinc-400 block mb-1">Invoice Value (₹)</label>
                    <input
                      type="number"
                      value={standaloneValue}
                      onChange={(e) => setStandaloneValue(e.target.value)}
                      className="w-full h-8 bg-chrome-950 border border-chrome-800 px-2.5 text-zinc-100"
                    />
                  </div>
                  <div>
                    <label className="text-zinc-400 block mb-1">Vehicle No</label>
                    <input
                      type="text"
                      value={modalVehicleNo}
                      onChange={(e) => setModalVehicleNo(e.target.value.toUpperCase())}
                      placeholder="KA01AB1234"
                      className="w-full h-8 bg-chrome-950 border border-chrome-800 px-2.5 text-zinc-100 uppercase"
                    />
                  </div>
                </div>
              </>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="terminal" size="sm" onClick={() => setEwbModalMode(null)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" isLoading={busyKey === 'ewb-modal'} className="rounded-none">
                Submit
              </Button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}
