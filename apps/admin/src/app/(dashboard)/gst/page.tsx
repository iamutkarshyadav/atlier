'use client'

import React, { useCallback, useEffect, useState } from 'react'
import {
  ShieldCheck,
  AlertTriangle,
  RefreshCw,
  Search,
  KeyRound,
  FileText,
  Receipt,
  Truck,
  CheckCircle2,
  XCircle,
  Clock,
  Plus,
  Send,
  Activity,
} from 'lucide-react'
import { Button } from '@repo/ui'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { EInvoiceWorkbench } from '@/components/gst/EInvoiceWorkbench'
import { Gstr1Workbench } from '@/components/gst/Gstr1Workbench'
import { Gstr3bWorkbench } from '@/components/gst/Gstr3bWorkbench'
import { ItcImsWorkbench } from '@/components/gst/ItcImsWorkbench'

type GstTab = 'overview' | 'gstr1' | 'gstr3b' | 'itc' | 'einvoice' | 'settings'

interface GstEntity {
  id: string
  gstin: string
  legal_name: string
  trade_name?: string | null
  state_code: string
  gst_username?: string | null
  connection_status: string
  connected_at?: string | null
  expires_at?: string | null
  is_primary: boolean
  has_ewb_creds: boolean
  has_einv_creds: boolean
}

export default function GstComplianceWorkspacePage() {
  const [activeTab, setActiveTab] = useState<GstTab>('overview')
  const [isLoading, setIsLoading] = useState(true)
  const [testMode, setTestMode] = useState(true)
  const [apiKeyConfigured, setApiKeyConfigured] = useState(false)
  const [migrationMissing, setMigrationMissing] = useState(false)
  const [entities, setEntities] = useState<GstEntity[]>([])
  const [usageStats, setUsageStats] = useState<any>(null)
  const [cashflowPredictor, setCashflowPredictor] = useState<any>(null)
  const [auditLogs, setAuditLogs] = useState<any[]>([])
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null)

  // Quick GSTIN / HSN Lookup state
  const [lookupGstin, setLookupGstin] = useState('')
  const [lookupResult, setLookupResult] = useState<any>(null)
  const [isLookingUp, setIsLookingUp] = useState(false)

  // Entity registration form state
  const [entityGstin, setEntityGstin] = useState('')
  const [entityLegalName, setEntityLegalName] = useState('')
  const [entityPortalUser, setEntityPortalUser] = useState('')
  const [ewbUser, setEwbUser] = useState('')
  const [ewbPass, setEwbPass] = useState('')
  const [einvUser, setEinvUser] = useState('')
  const [einvPass, setEinvPass] = useState('')
  const [isPrimary, setIsPrimary] = useState(true)
  const [isSavingEntity, setIsSavingEntity] = useState(false)

  // Portal OTP Connection Modal/Inline state
  const [otpGstin, setOtpGstin] = useState('')
  const [otpUsername, setOtpUsername] = useState('')
  const [otpCode, setOtpCode] = useState('')
  const [otpStep, setOtpStep] = useState<'idle' | 'awaiting_otp'>('idle')
  const [isOtpBusy, setIsOtpBusy] = useState(false)

  const loadOverview = useCallback(async () => {
    setIsLoading(true)
    try {
      const res = await fetch('/api/admin/gst/overview', { cache: 'no-store' })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to load GST workspace')
      }
      setTestMode(Boolean(json.testMode))
      setApiKeyConfigured(Boolean(json.apiKeyConfigured))
      setMigrationMissing(Boolean(json.migrationMissing))
      setEntities(json.entities || [])
      setUsageStats(json.usageStats || null)
      setCashflowPredictor(json.cashflowPredictor || null)
      setAuditLogs(json.auditLogs || [])
    } catch (err: any) {
      setFeedback({ type: 'error', message: err?.message || 'Failed to load GST compliance state' })
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    loadOverview()
  }, [loadOverview])

  const handleGstinLookup = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!lookupGstin.trim()) return
    setIsLookingUp(true)
    setFeedback(null)
    setLookupResult(null)
    try {
      const res = await fetch(`/api/admin/gst/lookup?gstin=${encodeURIComponent(lookupGstin.trim())}`)
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        setFeedback({ type: 'error', message: json.error || 'GSTIN lookup failed' })
      } else {
        setLookupResult(json.profile)
        setFeedback({
          type: 'success',
          message: `Verified ${json.gstin}${typeof json.creditsRemaining === 'number' ? ` · Credits remaining: ${json.creditsRemaining}` : ''}`,
        })
      }
    } finally {
      setIsLookingUp(false)
    }
  }

  const handleSaveEntity = async (e: React.FormEvent) => {
    e.preventDefault()
    setIsSavingEntity(true)
    setFeedback(null)
    try {
      const res = await fetch('/api/admin/gst/entities', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          gstin: entityGstin.trim().toUpperCase(),
          legal_name: entityLegalName.trim(),
          gst_username: entityPortalUser.trim() || null,
          is_primary: isPrimary,
          ewb_username: ewbUser.trim() || undefined,
          ewb_password: ewbPass.trim() || undefined,
          einv_username: einvUser.trim() || undefined,
          einv_password: einvPass.trim() || undefined,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        setFeedback({ type: 'error', message: json.error || 'Failed to save GSTIN entity' })
      } else {
        setFeedback({ type: 'success', message: `Saved entity ${json.entity.gstin} (credentials encrypted at rest).` })
        setEwbPass('')
        setEinvPass('')
        await loadOverview()
      }
    } finally {
      setIsSavingEntity(false)
    }
  }

  const handleTestCreds = async (gstin: string, kind: 'ewaybill' | 'einvoice') => {
    setFeedback(null)
    const res = await fetch('/api/admin/gst/entities', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'test_credentials', gstin, kind }),
    })
    const json = await res.json().catch(() => ({}))
    setFeedback({
      type: res.ok && json.valid ? 'success' : 'error',
      message: json.message || json.error || `${kind} credential test finished`,
    })
  }

  const handleRequestConnectionOtp = async (gstin: string, username: string) => {
    setIsOtpBusy(true)
    setFeedback(null)
    try {
      const res = await fetch('/api/admin/gst/connections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gstin, gst_username: username }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        setFeedback({ type: 'error', message: json.error || 'Failed to request GST portal OTP' })
      } else {
        setOtpGstin(gstin)
        setOtpUsername(username)
        setOtpStep('awaiting_otp')
        setFeedback({ type: 'success', message: json.message || 'OTP sent to registered mobile/email.' })
      }
    } finally {
      setIsOtpBusy(false)
    }
  }

  const handleVerifyConnectionOtp = async (e: React.FormEvent) => {
    e.preventDefault()
    setIsOtpBusy(true)
    setFeedback(null)
    try {
      const res = await fetch('/api/admin/gst/connections', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gstin: otpGstin, otp: otpCode.trim() }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        setFeedback({ type: 'error', message: json.error || 'OTP verification failed' })
      } else {
        setOtpStep('idle')
        setOtpCode('')
        setFeedback({ type: 'success', message: `GSTIN ${otpGstin} connected to GST Portal!` })
        await loadOverview()
      }
    } finally {
      setIsOtpBusy(false)
    }
  }

  const tabs: Array<{ id: GstTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'overview', label: 'Overview & Lookup', icon: Activity },
    { id: 'gstr1', label: 'GSTR-1 (Outward)', icon: FileText },
    { id: 'gstr3b', label: 'GSTR-3B (Return)', icon: Receipt },
    { id: 'itc', label: 'ITC & IMS (2B/2A)', icon: ShieldCheck },
    { id: 'einvoice', label: 'E-Invoices & E-Way Bills', icon: Truck },
    { id: 'settings', label: 'Settings & Audit Log', icon: KeyRound },
  ]

  return (
    <div className="space-y-4 font-mono pb-16">
      {/* Persistent Sandbox / Live Mode Banner */}
      <div
        className={`px-3 py-2 border text-xs flex items-center justify-between ${
          testMode
            ? 'bg-amber-950/40 border-amber-700/70 text-amber-300'
            : 'bg-emerald-950/40 border-emerald-700/70 text-emerald-300'
        }`}
      >
        <div className="flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span className="font-semibold">
            {testMode
              ? 'SANDBOX MODE (GST_TEST_MODE=true) — All filing, IRN, and E-Way Bill calls are synthetic and incur zero real government filings.'
              : 'LIVE PRODUCTION MODE — Filings, IRNs, and ledger offsets are legally binding on the GST Network.'}
          </span>
        </div>
        <span className="text-3xs uppercase px-2 py-0.5 border border-current">
          {apiKeyConfigured ? 'API KEY CONFIGURED' : 'GSTIN_API_KEY MISSING'}
        </span>
      </div>

      {/* Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 border-b border-chrome-800 pb-3">
        <div>
          <h1 className="text-base font-semibold text-zinc-100 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <span>GST Filing, IRN & Compliance Ledger</span>
          </h1>
          <p className="text-2xs text-zinc-400">
            Powered by gstinapi.in · Server-proxied credentials, maker-checker gates, and credit telemetry
          </p>
        </div>

        <Button
          variant="terminal"
          size="sm"
          onClick={loadOverview}
          isLoading={isLoading}
          className="h-7 px-2.5 text-2xs flex items-center gap-1.5"
        >
          <RefreshCw className="w-3 h-3" /> Refresh
        </Button>
      </div>

      {migrationMissing && (
        <div className="p-3 bg-rose-950/60 border border-rose-800 text-rose-200 text-xs">
          Database tables (`gst_entities`, `gst_api_audit_logs`, etc.) are not yet applied. Run migration{' '}
          <code className="underline">packages/supabase/migrations/20261220_gst_compliance_engine.sql</code> in Supabase.
        </div>
      )}

      {feedback && (
        <div
          className={`p-2.5 border text-xs flex items-center justify-between ${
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

      {/* Tabs */}
      <div className="flex border-b border-chrome-800 bg-chrome-950 overflow-x-auto">
        {tabs.map((tab) => {
          const Icon = tab.icon
          const active = activeTab === tab.id
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`flex items-center gap-2 px-4 py-2.5 text-2xs font-bold uppercase tracking-wider border-b-2 whitespace-nowrap transition-colors ${
                active
                  ? 'border-emerald-400 text-emerald-400 bg-chrome-900'
                  : 'border-transparent text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          )
        })}
      </div>

      {/* TAB 1: OVERVIEW & LOOKUP */}
      {activeTab === 'overview' && (
        <div className="space-y-4">
          {/* Metrics Ribbon */}
          <div className="bg-chrome-900 border border-chrome-800 grid grid-cols-2 lg:grid-cols-4 divide-x divide-chrome-800">
            <div className="p-3">
              <span className="text-3xs text-zinc-500 uppercase block">Registered GSTINs</span>
              <span className="text-base font-bold text-zinc-100 tabular-nums">{entities.length}</span>
            </div>
            <div className="p-3">
              <span className="text-3xs text-zinc-500 uppercase block">Active Portal Sessions</span>
              <span className="text-base font-bold text-emerald-400 tabular-nums">
                {entities.filter((e) => e.connection_status === 'active').length}
              </span>
            </div>
            <div className="p-3">
              <span className="text-3xs text-zinc-500 uppercase block">API Calls Today</span>
              <span className="text-base font-bold text-zinc-100 tabular-nums">
                {usageStats?.total_calls ?? '—'}
              </span>
            </div>
            <div className="p-3">
              <span className="text-3xs text-zinc-500 uppercase block">Credits Used Today</span>
              <span className="text-base font-bold text-cyan-400 tabular-nums">
                {usageStats?.credits_used ?? '—'}
              </span>
            </div>
          </div>

          {/* Live MTD Cashflow & Liability Predictor */}
          {cashflowPredictor && (
            <div className="bg-chrome-900 border border-chrome-800 p-4 space-y-2">
              <div className="flex items-center justify-between text-2xs">
                <span className="uppercase font-semibold text-zinc-200">
                  Real-Time GST Cashflow & Liability Predictor ({cashflowPredictor.retPeriod})
                </span>
                <a
                  href={`/api/admin/gst/export?type=purchases&retPeriod=${encodeURIComponent(cashflowPredictor.retPeriod)}`}
                  className="text-3xs text-cyan-400 underline"
                >
                  Export CA CSV (Purchases)
                </a>
              </div>
              <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 text-2xs">
                <div className="p-2.5 bg-chrome-950 border border-chrome-800">
                  <span className="text-3xs text-zinc-500 block">MTD Outward Tax</span>
                  <span className="text-sm font-bold text-zinc-100 tabular-nums">
                    ₹{Number(cashflowPredictor.mtdOutwardTax || 0).toLocaleString('en-IN')}
                  </span>
                </div>
                <div className="p-2.5 bg-chrome-950 border border-chrome-800">
                  <span className="text-3xs text-zinc-500 block">Matched Eligible ITC</span>
                  <span className="text-sm font-bold text-emerald-400 tabular-nums">
                    ₹{Number(cashflowPredictor.mtdMatchedItc || 0).toLocaleString('en-IN')}
                  </span>
                </div>
                <div className="p-2.5 bg-chrome-950 border border-cyan-800/60">
                  <span className="text-3xs text-cyan-400 block">Est. Cash Payable (20th)</span>
                  <span className="text-sm font-bold text-cyan-300 tabular-nums">
                    ₹{Number(cashflowPredictor.estimatedCashPayable || 0).toLocaleString('en-IN')}
                  </span>
                </div>
                <div className="p-2.5 bg-chrome-950 border border-amber-800/60">
                  <span className="text-3xs text-amber-400 block">Held Vendor GST</span>
                  <span className="text-sm font-bold text-amber-300 tabular-nums">
                    ₹{Number(cashflowPredictor.heldGstPayable || 0).toLocaleString('en-IN')}
                  </span>
                </div>
                <div className="p-2.5 bg-chrome-950 border border-chrome-800">
                  <span className="text-3xs text-zinc-500 block">MSME 43B(h) Due ≤10d</span>
                  <span className="text-sm font-bold text-zinc-100 tabular-nums">
                    {cashflowPredictor.msmeDueSoonCount || 0} inv
                  </span>
                </div>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Live GSTIN Verification Tool */}
            <div className="lg:col-span-6 bg-chrome-900 border border-chrome-800 p-4 space-y-3">
              <h2 className="text-xs font-semibold text-zinc-100 uppercase tracking-wider flex items-center gap-2">
                <Search className="w-3.5 h-3.5 text-cyan-400" />
                Live GSTIN Counterparty Verification
              </h2>
              <p className="text-2xs text-zinc-400">
                Validates format & mod-36 checksum locally (0 credits) before querying{' '}
                <code>GET /v1/gstin/{'{gstin}'}?include=profile</code>. Test free with{' '}
                <code className="text-amber-300">00AAAAA0000A1ZT</code>.
              </p>

              <form onSubmit={handleGstinLookup} className="flex gap-2">
                <input
                  type="text"
                  maxLength={15}
                  value={lookupGstin}
                  onChange={(e) => setLookupGstin(e.target.value.toUpperCase())}
                  placeholder="Enter 15-char GSTIN (e.g. 00AAAAA0000A1ZT)"
                  className="flex-1 h-8 bg-chrome-950 border border-chrome-800 px-2.5 text-xs text-zinc-100 font-mono uppercase focus:border-cyan-400 focus:outline-none"
                />
                <Button type="submit" size="sm" isLoading={isLookingUp} className="h-8 px-3 text-2xs rounded-none">
                  Verify
                </Button>
              </form>

              {lookupResult && (
                <div className="p-3 bg-chrome-950 border border-chrome-800 text-2xs space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-zinc-100">{lookupResult.legal_name}</span>
                    <StatusBadge variant={lookupResult.status === 'Active' ? 'delivered' : 'cancelled'} />
                  </div>
                  <div className="text-zinc-400">
                    Trade: {lookupResult.trade_name || '—'} · Type: {lookupResult.taxpayer_type || '—'} · E-Invoice:{' '}
                    <strong className="text-zinc-200">{lookupResult.einvoice_status || 'N/A'}</strong>
                  </div>
                  <div className="text-zinc-400">{lookupResult.address}</div>
                </div>
              )}
            </div>

            {/* Portal Connection Status List */}
            <div className="lg:col-span-6 bg-chrome-900 border border-chrome-800 p-4 space-y-3">
              <h2 className="text-xs font-semibold text-zinc-100 uppercase tracking-wider flex items-center gap-2">
                <KeyRound className="w-3.5 h-3.5 text-emerald-400" />
                GST Portal Sessions (GSTR-1 / 3B / 2B / IMS)
              </h2>

              {entities.length === 0 ? (
                <div className="p-4 border border-dashed border-chrome-800 text-2xs text-zinc-500">
                  No GSTIN entities registered yet. Add your company GSTIN under{' '}
                  <button onClick={() => setActiveTab('settings')} className="text-emerald-400 underline">
                    Settings & Audit Log
                  </button>
                  .
                </div>
              ) : (
                <div className="divide-y divide-chrome-800 border border-chrome-800 bg-chrome-950">
                  {entities.map((ent) => (
                    <div key={ent.id} className="p-2.5 flex items-center justify-between text-2xs">
                      <div>
                        <div className="font-bold text-zinc-100 flex items-center gap-2">
                          <span>{ent.gstin}</span>
                          {ent.is_primary && (
                            <span className="text-3xs px-1 bg-emerald-950 text-emerald-300 border border-emerald-800">
                              PRIMARY
                            </span>
                          )}
                        </div>
                        <div className="text-zinc-500">
                          {ent.legal_name} · Portal User: {ent.gst_username || 'Not set'}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="uppercase text-3xs px-1.5 py-0.5 border border-chrome-750 text-zinc-300">
                          {ent.connection_status}
                        </span>
                        {ent.gst_username && (
                          <Button
                            variant="terminal"
                            size="sm"
                            disabled={isOtpBusy}
                            onClick={() => handleRequestConnectionOtp(ent.gstin, ent.gst_username!)}
                            className="h-6 px-2 text-3xs"
                          >
                            Connect OTP
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {otpStep === 'awaiting_otp' && (
                <form onSubmit={handleVerifyConnectionOtp} className="p-3 bg-chrome-950 border border-emerald-800/60 space-y-2">
                  <div className="text-2xs text-emerald-300">
                    Enter 6-digit OTP sent for <strong>{otpGstin}</strong> ({otpUsername}):
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      maxLength={10}
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value)}
                      placeholder="6-digit OTP"
                      className="flex-1 h-8 bg-chrome-900 border border-chrome-800 px-2.5 text-xs text-zinc-100"
                      required
                    />
                    <Button type="submit" size="sm" isLoading={isOtpBusy} className="h-8 px-3 text-2xs rounded-none">
                      Verify & Connect
                    </Button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      {/* PHASE 2: E-INVOICES & E-WAY BILLS */}
      {activeTab === 'einvoice' && (
        <EInvoiceWorkbench entities={entities} testMode={testMode} />
      )}

      {/* PHASE 3: GSTR-1 FILING */}
      {activeTab === 'gstr1' && <Gstr1Workbench entities={entities} />}

      {/* PHASE 4: ITC & IMS (2B/2A) */}
      {activeTab === 'itc' && <ItcImsWorkbench entities={entities} />}

      {/* PHASE 5: GSTR-3B FILING */}
      {activeTab === 'gstr3b' && <Gstr3bWorkbench entities={entities} />}

      {/* TAB 6: SETTINGS & AUDIT LOG */}
      {activeTab === 'settings' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Register / Update GSTIN Entity */}
          <form
            onSubmit={handleSaveEntity}
            className="lg:col-span-5 bg-chrome-900 border border-chrome-800 p-4 space-y-3"
          >
            <h2 className="text-xs font-semibold text-zinc-100 uppercase tracking-wider flex items-center gap-2">
              <Plus className="w-3.5 h-3.5 text-emerald-400" />
              Register GSTIN & Portal Credentials
            </h2>

            <div className="space-y-2 text-2xs">
              <div>
                <label className="text-zinc-400 block mb-1">GSTIN (15 chars) *</label>
                <input
                  type="text"
                  maxLength={15}
                  value={entityGstin}
                  onChange={(e) => setEntityGstin(e.target.value.toUpperCase())}
                  placeholder="29ABCDE1234F1Z5"
                  className="w-full h-8 bg-chrome-950 border border-chrome-800 px-2.5 text-zinc-100 uppercase"
                  required
                />
              </div>
              <div>
                <label className="text-zinc-400 block mb-1">Legal Name *</label>
                <input
                  type="text"
                  value={entityLegalName}
                  onChange={(e) => setEntityLegalName(e.target.value)}
                  placeholder="Atelier Haute Couture Pvt Ltd"
                  className="w-full h-8 bg-chrome-950 border border-chrome-800 px-2.5 text-zinc-100"
                  required
                />
              </div>
              <div>
                <label className="text-zinc-400 block mb-1">GST Portal Username (for GSTR-1/3B/2B/IMS)</label>
                <input
                  type="text"
                  value={entityPortalUser}
                  onChange={(e) => setEntityPortalUser(e.target.value)}
                  placeholder="portal_username"
                  className="w-full h-8 bg-chrome-950 border border-chrome-800 px-2.5 text-zinc-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-2 pt-1">
                <div>
                  <label className="text-zinc-400 block mb-1">E-Way Bill API User</label>
                  <input
                    type="text"
                    value={ewbUser}
                    onChange={(e) => setEwbUser(e.target.value)}
                    className="w-full h-8 bg-chrome-950 border border-chrome-800 px-2 text-zinc-100"
                  />
                </div>
                <div>
                  <label className="text-zinc-400 block mb-1">E-Way Bill API Pass</label>
                  <input
                    type="password"
                    value={ewbPass}
                    onChange={(e) => setEwbPass(e.target.value)}
                    className="w-full h-8 bg-chrome-950 border border-chrome-800 px-2 text-zinc-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-zinc-400 block mb-1">E-Invoice API User</label>
                  <input
                    type="text"
                    value={einvUser}
                    onChange={(e) => setEinvUser(e.target.value)}
                    className="w-full h-8 bg-chrome-950 border border-chrome-800 px-2 text-zinc-100"
                  />
                </div>
                <div>
                  <label className="text-zinc-400 block mb-1">E-Invoice API Pass</label>
                  <input
                    type="password"
                    value={einvPass}
                    onChange={(e) => setEinvPass(e.target.value)}
                    className="w-full h-8 bg-chrome-950 border border-chrome-800 px-2 text-zinc-100"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 pt-1 text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isPrimary}
                  onChange={(e) => setIsPrimary(e.target.checked)}
                  className="accent-emerald-400"
                />
                <span>Set as Primary Company GSTIN</span>
              </label>
            </div>

            <Button type="submit" size="sm" isLoading={isSavingEntity} className="w-full h-8 rounded-none text-2xs">
              Save Encrypted Entity
            </Button>

            {entities.length > 0 && (
              <div className="pt-2 border-t border-chrome-800 space-y-1.5">
                <span className="text-3xs text-zinc-500 uppercase block">Test Saved Portal API Credentials (Free)</span>
                {entities.map((ent) => (
                  <div key={ent.id} className="flex items-center justify-between text-2xs">
                    <span className="text-zinc-300">{ent.gstin}</span>
                    <div className="flex gap-1.5">
                      <Button
                        type="button"
                        variant="terminal"
                        size="sm"
                        disabled={!ent.has_ewb_creds}
                        onClick={() => handleTestCreds(ent.gstin, 'ewaybill')}
                        className="h-6 px-2 text-3xs"
                      >
                        Test EWB
                      </Button>
                      <Button
                        type="button"
                        variant="terminal"
                        size="sm"
                        disabled={!ent.has_einv_creds}
                        onClick={() => handleTestCreds(ent.gstin, 'einvoice')}
                        className="h-6 px-2 text-3xs"
                      >
                        Test E-Inv
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </form>

          {/* API & Credit Audit Log */}
          <div className="lg:col-span-7 bg-chrome-900 border border-chrome-800 p-4 space-y-3">
            <h2 className="text-xs font-semibold text-zinc-100 uppercase tracking-wider">
              Immutable GST API & Credit Audit Log
            </h2>
            <div className="overflow-x-auto border border-chrome-800 bg-chrome-950 max-h-[420px]">
              <table className="w-full text-left text-2xs">
                <thead className="bg-chrome-900 border-b border-chrome-800 text-zinc-400">
                  <tr>
                    <th className="p-2">Endpoint</th>
                    <th className="p-2">GSTIN</th>
                    <th className="p-2">Status</th>
                    <th className="p-2 text-right">Credits</th>
                    <th className="p-2 text-right">Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-chrome-800">
                  {auditLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-chrome-900/50">
                      <td className="p-2 text-zinc-200">{log.endpoint}</td>
                      <td className="p-2 text-zinc-400">{log.gstin || '—'}</td>
                      <td className="p-2">
                        <span
                          className={
                            log.http_status >= 200 && log.http_status < 300
                              ? 'text-emerald-400'
                              : 'text-rose-400'
                          }
                        >
                          {log.http_status}
                          {log.test_mode ? ' (TEST)' : ''}
                        </span>
                      </td>
                      <td className="p-2 text-right tabular-nums">{log.credits_charged}</td>
                      <td className="p-2 text-right tabular-nums text-cyan-400">
                        {log.credits_remaining ?? '—'}
                      </td>
                    </tr>
                  ))}
                  {auditLogs.length === 0 && (
                    <tr>
                      <td colSpan={5} className="p-6 text-center text-zinc-500">
                        No GST API calls logged yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
