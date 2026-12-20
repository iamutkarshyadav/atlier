'use client'

import React, { useEffect, useState } from 'react'
import {
  Building2,
  Plus,
  Archive,
  RotateCcw,
  RefreshCw,
  Edit2,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Clock,
  Phone,
  Mail,
  MapPin,
  Search,
} from 'lucide-react'
import { Button } from '@repo/ui'
import { createBrowserClient } from '@repo/supabase/browser'
import { getSuppliers, getPurchaseOrders, type Supplier } from '@repo/supabase/utils'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { SlideOverDrawer } from '@/components/ui/SlideOverDrawer'
import { ConfirmModal } from '@/components/ui/ConfirmModal'

interface SupplierWithStats extends Supplier {
  activePoCount: number
}

export default function SuppliersPage() {
  const [suppliers, setSuppliers] = useState<SupplierWithStats[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [pageError, setPageError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<{ id: string; name: string } | null>(null)
  const [isDeleting, setIsDeleting] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<'active' | 'archived' | 'all'>('active')
  const [togglingId, setTogglingId] = useState<string | null>(null)

  // Form State
  const [vendorCode, setVendorCode] = useState('')
  const [name, setName] = useState('')
  const [contactPerson, setContactPerson] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [gstin, setGstin] = useState('')
  const [addressLine1, setAddressLine1] = useState('')
  const [city, setCity] = useState('')
  const [state, setState] = useState('')
  const [stateCode, setStateCode] = useState('29')
  const [pincode, setPincode] = useState('')
  const [paymentTerms, setPaymentTerms] = useState('NET_30')
  const [leadTimeDays, setLeadTimeDays] = useState('14')
  const [defaultDiscountPercent, setDefaultDiscountPercent] = useState('0')
  const [defaultMarginPercent, setDefaultMarginPercent] = useState('70')
  const [taxRegime, setTaxRegime] = useState<'igst' | 'cgst_sgst'>('igst')
  const [einvoiceEnabled, setEinvoiceEnabled] = useState(false)
  const [filingFrequency, setFilingFrequency] = useState<'Monthly' | 'Quarterly' | 'Unknown'>('Unknown')
  const [gstStatus, setGstStatus] = useState<'Active' | 'Cancelled' | 'Suspended' | 'Unknown'>('Unknown')
  const [complianceScore, setComplianceScore] = useState<number | null>(null)
  const [udyamNo, setUdyamNo] = useState('')
  const [msmeCategory, setMsmeCategory] = useState<'Micro' | 'Small' | 'Medium' | null>(null)
  const [lastGstVerifiedAt, setLastGstVerifiedAt] = useState<string | null>(null)
  const [taxRegimeLockedNote, setTaxRegimeLockedNote] = useState<string | null>(null)
  const [isVerifyingUdyam, setIsVerifyingUdyam] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isVerifyingGstin, setIsVerifyingGstin] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [formSuccess, setFormSuccess] = useState<string | null>(null)

  const handleVerifySupplierGstin = async () => {
    if (gstin.length !== 15) {
      setFormError('Enter a 15-character GSTIN first before verifying.')
      return
    }
    setIsVerifyingGstin(true)
    setFormError(null)
    setFormSuccess(null)
    try {
      const res = await fetch(
        `/api/admin/gst/lookup?mode=full_compliance&gstin=${encodeURIComponent(gstin)}`
      )
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        setFormError(json.error || 'GSTIN verification failed')
        return
      }
      const p = json.profile || {}
      const d = json.derived || {}
      const addr = p.address_details || {}
      if (!name.trim() && (p.trade_name || p.legal_name)) {
        setName(p.trade_name || p.legal_name)
      }
      if (p.state_code) setStateCode(String(p.state_code))
      const streetParts = [addr.building_number, addr.building_name, addr.floor, addr.street, addr.locality]
        .filter(Boolean)
        .join(', ')
      if (streetParts || p.address) setAddressLine1(streetParts || p.address)
      if (addr.city || addr.district || p.city) setCity(addr.city || addr.district || p.city)
      if (addr.state) setState(addr.state)
      if (addr.pincode || p.pincode) setPincode(String(addr.pincode || p.pincode))

      if (d.taxRegime === 'cgst_sgst' || d.taxRegime === 'igst') {
        setTaxRegime(d.taxRegime)
        setTaxRegimeLockedNote(
          d.hubStateCode
            ? `Auto-locked: Supplier (${d.supplierStateCode}) vs Hub (${d.hubStateCode}) → ${d.taxRegime === 'cgst_sgst' ? 'CGST+SGST' : 'IGST'}`
            : null
        )
      }
      setEinvoiceEnabled(Boolean(d.einvoiceEnabled))
      if (d.gstStatus) setGstStatus(d.gstStatus)
      if (d.filingFrequency) setFilingFrequency(d.filingFrequency)
      setComplianceScore(typeof d.complianceScore === 'number' ? d.complianceScore : null)
      setLastGstVerifiedAt(d.lastGstVerifiedAt || new Date().toISOString())

      const warningSuffix =
        Array.isArray(json.warnings) && json.warnings.length > 0
          ? ` · Note: ${json.warnings.join('; ')}`
          : ''
      setFormSuccess(
        `Verified: ${p.legal_name || gstin} (${d.gstStatus || p.status || 'Unknown'}) · E-Inv: ${
          d.einvoiceEnabled ? 'Yes' : 'No'
        } · Filing: ${d.filingFrequency || 'Unknown'}${
          typeof d.complianceScore === 'number' ? ` · Score: ${d.complianceScore}/100` : ''
        }${warningSuffix}`
      )
    } finally {
      setIsVerifyingGstin(false)
    }
  }

  const handleVerifyUdyam = async () => {
    const trimmed = udyamNo.trim().toUpperCase()
    if (!trimmed) {
      setFormError('Enter an Udyam registration number first (e.g. UDYAM-GJ-01-0123456).')
      return
    }
    setIsVerifyingUdyam(true)
    setFormError(null)
    try {
      const res = await fetch(`/api/admin/gst/lookup?udyam=${encodeURIComponent(trimmed)}`)
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        setFormError(json.error || 'Udyam verification failed')
        return
      }
      setUdyamNo(json.udyamNo || trimmed)
      setMsmeCategory(json.msmeCategory || null)
      setFormSuccess(
        json.found
          ? `Udyam Verified: ${json.enterpriseName || trimmed} (${json.msmeCategory || 'MSME'})${
              json.msmeCategory === 'Micro' || json.msmeCategory === 'Small'
                ? ' · 45-day Sec 43B(h) timer active'
                : ''
            }`
          : `No active MSME registration found for ${trimmed}.`
      )
    } finally {
      setIsVerifyingUdyam(false)
    }
  }

  const loadSuppliers = async () => {
    setIsLoading(true)
    setPageError(null)
    try {
      const [supRes, poRes] = await Promise.all([
        fetch('/api/admin/suppliers').then(async (r) => {
          const j = await r.json().catch(() => ({}))
          if (!r.ok) throw new Error(j?.error || 'Failed to load suppliers')
          return j
        }),
        fetch('/api/admin/purchase-orders').then(async (r) => {
          const j = await r.json().catch(() => ({}))
          if (!r.ok) throw new Error(j?.error || 'Failed to load purchase orders')
          return j
        }),
      ])

      const sups: Supplier[] = Array.isArray(supRes?.suppliers) ? supRes.suppliers : []
      const pos: any[] = Array.isArray(poRes?.purchaseOrders) ? poRes.purchaseOrders : []

      const detailed: SupplierWithStats[] = sups.map((s) => {
        const active = pos.filter((p) => p.supplier_id === s.id && p.status !== 'cancelled').length
        return { ...s, activePoCount: active }
      })

      setSuppliers(detailed)
    } catch (err: any) {
      setPageError(err?.message || 'Unable to load supplier registry')
    } finally {
      setIsLoading(false)
    }
  }

  const handleDeleteSupplier = (id: string, supName: string) => {
    setConfirmDelete({ id, name: supName })
  }

  const executeDeleteSupplier = async () => {
    if (!confirmDelete) return
    setIsDeleting(true)
    setPageError(null)
    try {
      const res = await fetch(`/api/admin/suppliers?id=${encodeURIComponent(confirmDelete.id)}`, {
        method: 'DELETE',
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setPageError(data.error || 'Failed to delete supplier')
        return
      }
      setSuppliers((prev) => prev.filter((s) => s.id !== confirmDelete.id))
      setConfirmDelete(null)
    } catch (err: any) {
      setPageError(err?.message || 'Failed to delete supplier')
    } finally {
      setIsDeleting(false)
    }
  }

  useEffect(() => {
    loadSuppliers()
  }, [])

  const openCreateDrawer = () => {
    setEditingSupplier(null)
    setVendorCode(`SUP-${Date.now().toString().slice(-4)}`)
    setName('')
    setContactPerson('')
    setEmail('')
    setPhone('')
    setGstin('')
    setAddressLine1('')
    setCity('Bengaluru')
    setState('Karnataka')
    setStateCode('29')
    setPincode('560001')
    setPaymentTerms('NET_30')
    setLeadTimeDays('14')
    setDefaultDiscountPercent('0')
    setDefaultMarginPercent('70')
    setTaxRegime('igst')
    setEinvoiceEnabled(false)
    setFilingFrequency('Unknown')
    setGstStatus('Unknown')
    setComplianceScore(null)
    setUdyamNo('')
    setMsmeCategory(null)
    setLastGstVerifiedAt(null)
    setTaxRegimeLockedNote(null)
    setFormError(null)
    setFormSuccess(null)
    setDrawerOpen(true)
  }

  const openEditDrawer = (s: Supplier) => {
    const ext = s as any
    setEditingSupplier(s)
    setVendorCode(s.vendor_code)
    setName(s.name)
    setContactPerson(s.contact_person || '')
    setEmail(s.email)
    setPhone(s.phone)
    setGstin(s.gstin)
    setAddressLine1(s.address_line1)
    setCity(s.city)
    setState(s.state)
    setStateCode(s.state_code)
    setPincode(s.pincode)
    setPaymentTerms(s.payment_terms)
    setLeadTimeDays(s.lead_time_days.toString())
    setDefaultDiscountPercent(String(ext.default_discount_percent ?? 0))
    setDefaultMarginPercent(String(ext.default_margin_percent ?? 70))
    setTaxRegime((ext.tax_regime as 'igst' | 'cgst_sgst') || 'igst')
    setEinvoiceEnabled(Boolean(ext.einvoice_enabled))
    setFilingFrequency(ext.filing_frequency || 'Unknown')
    setGstStatus(ext.gst_status || 'Unknown')
    setComplianceScore(typeof ext.compliance_score === 'number' ? ext.compliance_score : null)
    setUdyamNo(ext.udyam_no || '')
    setMsmeCategory(ext.msme_category || null)
    setLastGstVerifiedAt(ext.last_gst_verified_at || null)
    setTaxRegimeLockedNote(null)
    setFormError(null)
    setFormSuccess(null)
    setDrawerOpen(true)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setIsSubmitting(true)
    setFormError(null)
    setFormSuccess(null)

    try {
      const trimmedGstin = (gstin.trim() || '29AAAAA0000A1Z5').toUpperCase()
      if (trimmedGstin.length > 15) {
        setFormError(`GSTIN Tax ID cannot exceed 15 characters (currently ${trimmedGstin.length} chars). Example: 29AAAAA0000A1Z5`)
        setIsSubmitting(false)
        return
      }

      const payload = {
        vendor_code: vendorCode.trim().toUpperCase(),
        name: name.trim(),
        gstin: trimmedGstin,
        contact_person: contactPerson.trim() || null,
        email: email.trim(),
        phone: phone.trim(),
        address_line1: addressLine1.trim() || 'Industrial Estate',
        city: city.trim() || 'Bengaluru',
        state: state.trim() || 'Karnataka',
        state_code: stateCode.trim() || '29',
        pincode: pincode.trim() || '560001',
        payment_terms: paymentTerms,
        lead_time_days: parseInt(leadTimeDays, 10) || 14,
        default_discount_percent: parseFloat(defaultDiscountPercent) || 0,
        default_margin_percent: parseFloat(defaultMarginPercent) || 70,
        tax_regime: taxRegime,
        einvoice_enabled: einvoiceEnabled,
        filing_frequency: filingFrequency,
        gst_status: gstStatus,
        compliance_score: complianceScore,
        udyam_no: udyamNo.trim().toUpperCase() || null,
        msme_category: msmeCategory,
        last_gst_verified_at: lastGstVerifiedAt,
        is_active: true,
      }

      const res = await fetch('/api/admin/suppliers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...payload,
          id: editingSupplier?.id,
          isUpdate: !!editingSupplier,
        }),
      })

      const result = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(result.error || 'Failed to save supplier')
      }

      if (editingSupplier) {
        setFormSuccess('Supplier record updated successfully.')
        if (result.supplier) {
          setSuppliers((prev) =>
            prev.map((s) => (s.id === result.supplier.id ? { ...s, ...result.supplier } : s))
          )
        }
      } else {
        setFormSuccess('New supplier registered successfully.')
        if (result.supplier) {
          setSuppliers((prev) => [{ ...result.supplier, activePoCount: 0 }, ...prev])
        }
      }

      setTimeout(() => {
        setDrawerOpen(false)
        loadSuppliers()
      }, 500)
    } catch (err: any) {
      setFormError(err?.message || 'Failed to save supplier')
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleToggleArchiveSupplier = async (sup: SupplierWithStats) => {
    setTogglingId(sup.id)
    setPageError(null)
    try {
      const nextActive = sup.is_active === false
      const res = await fetch('/api/admin/suppliers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: sup.id,
          isUpdate: true,
          vendor_code: sup.vendor_code,
          name: sup.name,
          gstin: sup.gstin,
          contact_person: sup.contact_person,
          email: sup.email,
          phone: sup.phone,
          address_line1: sup.address_line1,
          city: sup.city,
          state: sup.state,
          state_code: sup.state_code,
          pincode: sup.pincode,
          lead_time_days: sup.lead_time_days,
          payment_terms: sup.payment_terms,
          is_active: nextActive,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setPageError(data.error || 'Failed to update supplier status')
        return
      }
      setSuppliers((prev) =>
        prev.map((s) => (s.id === sup.id ? { ...s, is_active: nextActive } : s))
      )
    } catch (err: any) {
      setPageError(err?.message || 'Failed to update supplier status')
    } finally {
      setTogglingId(null)
    }
  }

  const filtered = suppliers.filter((s) => {
    const isActive = s.is_active !== false
    if (statusFilter === 'active' && !isActive) return false
    if (statusFilter === 'archived' && isActive) return false
    if (!searchQuery.trim()) return true
    const q = searchQuery.toLowerCase().trim()
    return (
      s.name.toLowerCase().includes(q) ||
      s.vendor_code.toLowerCase().includes(q) ||
      s.gstin.toLowerCase().includes(q) ||
      (s.contact_person && s.contact_person.toLowerCase().includes(q))
    )
  })

  return (
    <div className="space-y-4 font-mono pb-16">
      {/* Top Header Bar */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 border-b border-chrome-800 pb-3">
        <div>
          <h1 className="text-base font-semibold text-zinc-100 flex items-center gap-2">
            <Building2 className="w-4 h-4 text-emerald-400" />
            <span>Supplier & Manufacturing Partner Registry</span>
          </h1>
          <p className="text-2xs text-zinc-400">
            Authoritative vendor directory, GST compliance, mill terms, and lead times
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="terminal"
            size="sm"
            onClick={loadSuppliers}
            isLoading={isLoading}
            className="h-7 px-2.5 text-2xs flex items-center gap-1.5"
          >
            <RefreshCw className="w-3 h-3" /> Refresh
          </Button>
          <Button
            variant="default"
            size="sm"
            onClick={openCreateDrawer}
            className="h-7 px-3 text-2xs bg-zinc-100 hover:bg-white text-zinc-950 font-semibold flex items-center gap-1.5 rounded-none"
          >
            <Plus className="w-3.5 h-3.5" /> Add Supplier
          </Button>
        </div>
      </div>

      {pageError && (
        <div className="p-3 bg-rose-950/50 border border-rose-800/70 text-rose-300 text-xs flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{pageError}</span>
          </div>
          <Button variant="terminal" size="sm" onClick={loadSuppliers} className="h-6 px-2 text-3xs">
            Retry
          </Button>
        </div>
      )}

      {/* Filter / Search Bar */}
      <div className="p-2 bg-chrome-900 border border-chrome-800 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2 flex-1 min-w-[260px]">
          <div className="flex-1 max-w-sm relative">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-2.5" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search vendor code, supplier name, GSTIN..."
              className="w-full bg-chrome-950 border border-chrome-800 pl-8 pr-3 py-1.5 text-xs text-zinc-100 placeholder-zinc-500 focus:outline-none focus:border-zinc-400"
            />
          </div>
          <div className="flex items-center border border-chrome-800 bg-chrome-950 p-0.5 text-3xs">
            {(['active', 'archived', 'all'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-2 py-1 uppercase font-semibold transition-colors ${
                  statusFilter === st
                    ? 'bg-chrome-800 text-zinc-100'
                    : 'text-zinc-500 hover:text-zinc-300'
                }`}
              >
                {st}
              </button>
            ))}
          </div>
        </div>
        <div className="text-2xs text-zinc-500 tabular-nums">
          Showing {filtered.length} of {suppliers.length} vendors
        </div>
      </div>

      {/* Suppliers Table */}
      <div className="bg-chrome-900 border border-chrome-800 overflow-x-auto">
        <table className="w-full text-left text-xs border-collapse">
          <thead>
            <tr className="border-b border-chrome-800 bg-chrome-950 text-3xs uppercase tracking-wider text-zinc-400">
              <th className="py-2.5 px-3 font-semibold">Party Code</th>
              <th className="py-2.5 px-3 font-semibold">Party Name</th>
              <th className="py-2.5 px-3 font-semibold">GSTIN</th>
              <th className="py-2.5 px-3 font-semibold">Tax / Disc / Margin</th>
              <th className="py-2.5 px-3 font-semibold">Contact Person</th>
              <th className="py-2.5 px-3 font-semibold">Phone & Email</th>
              <th className="py-2.5 px-3 font-semibold text-center">Lead Time</th>
              <th className="py-2.5 px-3 font-semibold">Terms</th>
              <th className="py-2.5 px-3 font-semibold text-center">Active POs</th>
              <th className="py-2.5 px-3 font-semibold text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-chrome-800">
            {filtered.map((sup) => (
              <tr key={sup.id} className="hover:bg-chrome-850 transition-colors">
                <td className="py-2.5 px-3 font-bold text-zinc-100 tabular-nums">
                  {sup.vendor_code}
                </td>
                <td className="py-2.5 px-3 font-semibold text-zinc-200">
                  {sup.name}
                </td>
                <td className="py-2.5 px-3 text-2xs text-zinc-400 font-mono tabular-nums">
                  <div>{sup.gstin}</div>
                  <div className="flex flex-wrap gap-1 mt-1">
                    {(sup as any).gst_status === 'Cancelled' && (
                      <span className="px-1.5 py-0.5 text-3xs bg-rose-950/70 text-rose-300 border border-rose-700/70 font-semibold">
                        CANCELLED
                      </span>
                    )}
                    {(sup as any).gst_status === 'Suspended' && (
                      <span className="px-1.5 py-0.5 text-3xs bg-amber-950/70 text-amber-300 border border-amber-700/70 font-semibold">
                        SUSPENDED
                      </span>
                    )}
                    {(sup as any).gst_status === 'Active' && (
                      <span className="px-1.5 py-0.5 text-3xs bg-emerald-950/60 text-emerald-300 border border-emerald-700/60">
                        ACTIVE
                      </span>
                    )}
                    {(sup as any).einvoice_enabled && (
                      <span className="px-1.5 py-0.5 text-3xs bg-cyan-950/60 text-cyan-300 border border-cyan-700/60">
                        E-INV REQ
                      </span>
                    )}
                    {(sup as any).filing_frequency === 'Quarterly' && (
                      <span className="px-1.5 py-0.5 text-3xs bg-violet-950/60 text-violet-300 border border-violet-700/60">
                        QRMP
                      </span>
                    )}
                    {(sup as any).msme_category && (
                      <span className="px-1.5 py-0.5 text-3xs bg-amber-950/50 text-amber-300 border border-amber-700/50">
                        {(sup as any).msme_category} 43B(h)
                      </span>
                    )}
                    {typeof (sup as any).compliance_score === 'number' && (
                      <span className="px-1.5 py-0.5 text-3xs bg-chrome-800 text-zinc-200 border border-chrome-700">
                        Score {(sup as any).compliance_score}
                      </span>
                    )}
                  </div>
                </td>
                <td className="py-2.5 px-3 text-2xs text-zinc-300 font-mono">
                  <span className="uppercase text-cyan-300">{(sup as any).tax_regime === 'cgst_sgst' ? 'CGST+SGST' : 'IGST'}</span>
                  {' · '}Disc {(sup as any).default_discount_percent ?? 0}%
                  {' · '}Mgn {(sup as any).default_margin_percent ?? 70}%
                </td>
                <td className="py-2.5 px-3 text-2xs text-zinc-300">
                  {sup.contact_person || 'Representative'}
                </td>
                <td className="py-2.5 px-3 text-2xs text-zinc-400">
                  <div>{sup.email}</div>
                  <div className="text-3xs text-zinc-500 tabular-nums">{sup.phone}</div>
                </td>
                <td className="py-2.5 px-3 text-center font-bold text-zinc-300 tabular-nums">
                  {sup.lead_time_days}d
                </td>
                <td className="py-2.5 px-3 text-2xs text-zinc-400 font-mono">
                  {sup.payment_terms}
                </td>
                <td className="py-2.5 px-3 text-center">
                  <span className="px-2 py-0.5 text-2xs bg-chrome-800 text-emerald-400 border border-chrome-750 tabular-nums font-semibold">
                    {sup.activePoCount} POs
                  </span>
                </td>
                <td className="py-2.5 px-3 text-right">
                  <div className="flex items-center justify-end gap-1">
                    <button
                      onClick={() => openEditDrawer(sup)}
                      className="p-1 text-zinc-400 hover:text-zinc-100 hover:bg-chrome-800 transition-colors"
                      title="Edit Supplier Record"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      disabled={togglingId === sup.id}
                      onClick={() => handleToggleArchiveSupplier(sup)}
                      className={`p-1 transition-colors ${
                        sup.is_active === false
                          ? 'text-emerald-400 hover:bg-emerald-950/40'
                          : 'text-amber-400 hover:bg-amber-950/40'
                      }`}
                      title={sup.is_active === false ? 'Restore Supplier' : 'Archive / Deactivate Supplier'}
                    >
                      {sup.is_active === false ? (
                        <RotateCcw className="w-3.5 h-3.5" />
                      ) : (
                        <Archive className="w-3.5 h-3.5" />
                      )}
                    </button>
                    <button
                      onClick={() => handleDeleteSupplier(sup.id, sup.name)}
                      className="p-1 text-zinc-500 hover:text-rose-400 hover:bg-rose-950/40 transition-colors"
                      title="Delete Supplier"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </td>
              </tr>
            ))}

            {filtered.length === 0 && !isLoading && (
              <tr>
                <td colSpan={10} className="py-12 text-center text-xs text-zinc-500">
                  No suppliers matching filter criteria. Click &quot;Add Supplier&quot; to register a vendor.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Slide-Over Drawer: Create / Edit Supplier */}
      <SlideOverDrawer
        isOpen={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={editingSupplier ? `Edit Supplier: ${editingSupplier.vendor_code}` : 'Register Manufacturing Supplier'}
        description="Authoritative master record of manufacturing vendor, GST registration, and corporate terms."
        width="max-w-xl"
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          {formError && (
            <div className="p-3 bg-rose-950/40 border border-rose-800/60 text-rose-300 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          {formSuccess && (
            <div className="p-3 bg-emerald-950/40 border border-emerald-800/60 text-emerald-300 text-xs flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{formSuccess}</span>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
                Party Code (Vendor Code) *
              </label>
              <input
                type="text"
                value={vendorCode}
                onChange={(e) => setVendorCode(e.target.value.toUpperCase())}
                placeholder="J-03"
                maxLength={20}
                required
                className="w-full bg-chrome-950 border border-chrome-800 px-3 py-1.5 text-xs text-zinc-100 focus:outline-none uppercase font-mono"
              />
            </div>
            <div className="space-y-1">
              <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
                Company Name *
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Lanificio F.lli Cerruti"
                required
                className="w-full bg-chrome-950 border border-chrome-800 px-3 py-1.5 text-xs text-zinc-100 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
                  GSTIN Tax ID *
                </label>
                <span className={`text-3xs font-mono tabular-nums ${gstin.length === 15 ? 'text-emerald-400 font-bold' : gstin.length > 0 ? 'text-amber-400' : 'text-zinc-500'}`}>
                  {gstin.length}/15
                </span>
              </div>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={gstin}
                  onChange={(e) => setGstin(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                  placeholder="29AAAAA0000A1Z5"
                  maxLength={15}
                  required
                  className="flex-1 bg-chrome-950 border border-chrome-800 px-3 py-1.5 text-xs text-zinc-100 focus:outline-none uppercase font-mono"
                />
                <Button
                  type="button"
                  variant="terminal"
                  size="sm"
                  isLoading={isVerifyingGstin}
                  disabled={gstin.length !== 15}
                  onClick={handleVerifySupplierGstin}
                  className="h-auto px-2.5 text-3xs shrink-0"
                >
                  Verify
                </Button>
              </div>
              <span className="text-3xs text-zinc-500 block">
                Standard 15-char Indian GSTIN (e.g. 29AAAAA0000A1Z5)
              </span>
            </div>
            <div className="space-y-1">
              <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
                State Code (GST) *
              </label>
              <input
                type="text"
                value={stateCode}
                onChange={(e) => setStateCode(e.target.value.replace(/[^0-9]/g, ''))}
                placeholder="29"
                maxLength={2}
                required
                className="w-full bg-chrome-950 border border-chrome-800 px-3 py-1.5 text-xs text-zinc-100 focus:outline-none font-mono"
              />
              <span className="text-3xs text-zinc-500 block">
                2-digit state code (e.g. 29 for KA)
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
                Contact Person
              </label>
              <input
                type="text"
                value={contactPerson}
                onChange={(e) => setContactPerson(e.target.value)}
                placeholder="Marco Rossi"
                maxLength={100}
                className="w-full bg-chrome-950 border border-chrome-800 px-3 py-1.5 text-xs text-zinc-100 focus:outline-none"
              />
            </div>
            <div className="space-y-1">
              <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
                Phone Number *
              </label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+91 80 4000 0000"
                maxLength={20}
                required
                className="w-full bg-chrome-950 border border-chrome-800 px-3 py-1.5 text-xs text-zinc-100 focus:outline-none"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
              Official Orders Email *
            </label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="orders@cerruti.it"
              required
              className="w-full bg-chrome-950 border border-chrome-800 px-3 py-1.5 text-xs text-zinc-100 focus:outline-none"
            />
          </div>

          <div className="space-y-1">
            <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
              Factory / Corporate Street Address
            </label>
            <input
              type="text"
              value={addressLine1}
              onChange={(e) => setAddressLine1(e.target.value)}
              placeholder="Via Vergnasco 2, Industrial Sector"
              className="w-full bg-chrome-950 border border-chrome-800 px-3 py-1.5 text-xs text-zinc-100 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div className="space-y-1">
              <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
                City
              </label>
              <input
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="Bengaluru"
                className="w-full bg-chrome-950 border border-chrome-800 px-2.5 py-1.5 text-xs text-zinc-100 focus:outline-none"
              />
            </div>
            <div className="space-y-1">
              <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
                State
              </label>
              <input
                type="text"
                value={state}
                onChange={(e) => setState(e.target.value)}
                placeholder="Karnataka"
                className="w-full bg-chrome-950 border border-chrome-800 px-2.5 py-1.5 text-xs text-zinc-100 focus:outline-none"
              />
            </div>
            <div className="space-y-1">
              <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
                PIN / Postal Code
              </label>
              <input
                type="text"
                value={pincode}
                onChange={(e) => setPincode(e.target.value)}
                placeholder="560001"
                maxLength={10}
                className="w-full bg-chrome-950 border border-chrome-800 px-2.5 py-1.5 text-xs text-zinc-100 focus:outline-none font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
                Payment Terms
              </label>
              <select
                value={paymentTerms}
                onChange={(e) => setPaymentTerms(e.target.value)}
                className="w-full bg-chrome-950 border border-chrome-800 px-3 py-1.5 text-xs text-zinc-100 focus:outline-none"
              >
                <option value="IMMEDIATE">Immediate / Advance</option>
                <option value="NET_15">Net 15 Days</option>
                <option value="NET_30">Net 30 Days</option>
                <option value="NET_45">Net 45 Days</option>
                <option value="NET_60">Net 60 Days</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
                Lead Time (Days)
              </label>
              <input
                type="number"
                min="1"
                max="180"
                value={leadTimeDays}
                onChange={(e) => setLeadTimeDays(e.target.value)}
                className="w-full bg-chrome-950 border border-chrome-800 px-3 py-1.5 text-xs text-zinc-100 focus:outline-none tabular-nums"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3 p-3 bg-chrome-950 border border-chrome-800">
            <div className="space-y-1">
              <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
                Default Disc (%)
              </label>
              <input
                type="number"
                min="0"
                max="100"
                step="0.5"
                value={defaultDiscountPercent}
                onChange={(e) => setDefaultDiscountPercent(e.target.value)}
                className="w-full bg-chrome-900 border border-chrome-800 px-2.5 py-1.5 text-xs text-zinc-100 focus:outline-none tabular-nums"
              />
            </div>
            <div className="space-y-1">
              <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
                Default Margin (%)
              </label>
              <input
                type="number"
                min="0"
                max="500"
                step="1"
                value={defaultMarginPercent}
                onChange={(e) => setDefaultMarginPercent(e.target.value)}
                className="w-full bg-chrome-900 border border-chrome-800 px-2.5 py-1.5 text-xs text-zinc-100 focus:outline-none tabular-nums"
              />
            </div>
            <div className="space-y-1">
              <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
                GST Tax Regime
              </label>
              <select
                value={taxRegime}
                onChange={(e) => setTaxRegime(e.target.value as 'igst' | 'cgst_sgst')}
                className="w-full bg-chrome-900 border border-chrome-800 px-2.5 py-1.5 text-xs text-zinc-100 focus:outline-none"
              >
                <option value="igst">IGST (Inter-State)</option>
                <option value="cgst_sgst">CGST + SGST</option>
              </select>
              {taxRegimeLockedNote && (
                <span className="text-3xs text-cyan-400 block">{taxRegimeLockedNote}</span>
              )}
            </div>
          </div>

          <div className="p-3 bg-chrome-950 border border-chrome-800 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-2xs">
              <span className="uppercase tracking-wider text-zinc-300 font-semibold">
                GST Compliance & MSME 43B(h) Profile
              </span>
              <div className="flex items-center gap-1.5 text-3xs">
                <span className="px-1.5 py-0.5 bg-chrome-900 border border-chrome-800 text-zinc-300">
                  Status: {gstStatus}
                </span>
                <span className="px-1.5 py-0.5 bg-chrome-900 border border-chrome-800 text-zinc-300">
                  Filing: {filingFrequency}
                </span>
                <span className="px-1.5 py-0.5 bg-chrome-900 border border-chrome-800 text-zinc-300">
                  E-Inv: {einvoiceEnabled ? 'Required' : 'No'}
                </span>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div className="sm:col-span-2 space-y-1">
                <label className="text-3xs uppercase text-zinc-400 block">
                  Udyam Registration No. (Optional)
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={udyamNo}
                    onChange={(e) => setUdyamNo(e.target.value.toUpperCase())}
                    placeholder="UDYAM-GJ-01-0123456"
                    className="flex-1 bg-chrome-900 border border-chrome-800 px-2.5 py-1.5 text-xs text-zinc-100 uppercase font-mono focus:outline-none"
                  />
                  <Button
                    type="button"
                    variant="terminal"
                    size="sm"
                    isLoading={isVerifyingUdyam}
                    onClick={handleVerifyUdyam}
                    className="h-auto px-2.5 text-3xs shrink-0"
                  >
                    Verify Udyam
                  </Button>
                </div>
              </div>
              <div className="space-y-1">
                <label className="text-3xs uppercase text-zinc-400 block">MSME Category</label>
                <select
                  value={msmeCategory || ''}
                  onChange={(e) =>
                    setMsmeCategory((e.target.value || null) as 'Micro' | 'Small' | 'Medium' | null)
                  }
                  className="w-full bg-chrome-900 border border-chrome-800 px-2.5 py-1.5 text-xs text-zinc-100 focus:outline-none"
                >
                  <option value="">None / Non-MSME</option>
                  <option value="Micro">Micro (45d)</option>
                  <option value="Small">Small (45d)</option>
                  <option value="Medium">Medium</option>
                </select>
              </div>
            </div>
          </div>

          <div className="pt-2 flex justify-end gap-2 border-t border-chrome-800">
            <Button
              type="button"
              variant="terminal"
              size="sm"
              onClick={() => setDrawerOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="default"
              size="sm"
              isLoading={isSubmitting}
              className="bg-zinc-100 hover:bg-white text-zinc-950 font-semibold rounded-none"
            >
              {editingSupplier ? 'Save Updates' : 'Register Supplier'}
            </Button>
          </div>
        </form>
      </SlideOverDrawer>
      <ConfirmModal
        isOpen={Boolean(confirmDelete)}
        title="Delete Supplier Record"
        description={`Delete supplier "${confirmDelete?.name || ''}"? Existing purchase orders referencing this vendor will preserve snapshots, but the vendor will be removed from active procurement.`}
        confirmLabel="Delete Supplier"
        variant="danger"
        isLoading={isDeleting}
        onConfirm={executeDeleteSupplier}
        onCancel={() => setConfirmDelete(null)}
      />
    </div>
  )
}
