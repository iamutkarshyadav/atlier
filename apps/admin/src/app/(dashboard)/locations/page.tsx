'use client'

import React, { Suspense, useEffect, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import {
  Warehouse,
  Store,
  Plus,
  RefreshCw,
  ArrowRight,
  CheckCircle2,
  AlertCircle,
  Edit2,
  Power,
} from 'lucide-react'
import { Button } from '@repo/ui'
import { type StoreLocation } from '@repo/supabase/utils'
import { useLocation } from '@/context/LocationContext'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { SlideOverDrawer } from '@/components/ui/SlideOverDrawer'

const GST_STATE_CODES: Record<string, string> = {
  'jammu and kashmir': '01',
  'himachal pradesh': '02',
  punjab: '03',
  chandigarh: '04',
  uttarakhand: '05',
  haryana: '06',
  delhi: '07',
  rajasthan: '08',
  'uttar pradesh': '09',
  bihar: '10',
  sikkim: '11',
  'arunachal pradesh': '12',
  nagaland: '13',
  manipur: '14',
  mizoram: '15',
  tripura: '16',
  meghalaya: '17',
  assam: '18',
  'west bengal': '19',
  jharkhand: '20',
  odisha: '21',
  chhattisgarh: '22',
  'madhya pradesh': '23',
  gujarat: '24',
  'dadra and nagar haveli and daman and diu': '26',
  maharashtra: '27',
  karnataka: '29',
  goa: '30',
  lakshadweep: '31',
  kerala: '32',
  'tamil nadu': '33',
  puducherry: '34',
  'andaman and nicobar islands': '35',
  telangana: '36',
  'andhra pradesh': '37',
  ladakh: '38',
}

function resolveGstStateCode(gstin: string, state: string, fallback = '29'): string {
  const cleanGstin = gstin.trim()
  if (/^\d{2}/.test(cleanGstin)) return cleanGstin.slice(0, 2)
  const mapped = GST_STATE_CODES[state.trim().toLowerCase()]
  if (mapped) return mapped
  return /^\d{2}$/.test(fallback) ? fallback : '29'
}

interface LocationWithStats extends StoreLocation {
  zoneCount: number
  shelfCount: number
  matchingShelfId?: string
  matchingShelfCoordinate?: string
}

export default function LocationsWmsPage() {
  return (
    <Suspense
      fallback={
        <div className="p-8 text-xs font-mono text-zinc-500">
          Loading WMS location topology...
        </div>
      }
    >
      <LocationsWmsContent />
    </Suspense>
  )
}

function LocationsWmsContent() {
  const searchParams = useSearchParams()
  const shelfQuery = searchParams?.get('shelf')?.trim().toUpperCase() || ''
  const { refreshLocations } = useLocation()

  const [locations, setLocations] = useState<LocationWithStats[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [editingLocation, setEditingLocation] = useState<LocationWithStats | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [busyLocId, setBusyLocId] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [formSuccess, setFormSuccess] = useState<string | null>(null)

  // Drawer Form State
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [type, setType] = useState<'warehouse' | 'boutique' | 'quarantine'>('boutique')
  const [address, setAddress] = useState('')
  const [city, setCity] = useState('')
  const [state, setState] = useState('')
  const [pincode, setPincode] = useState('')
  const [gstin, setGstin] = useState('')

  const loadLocations = async () => {
    setIsLoading(true)
    setLoadError(null)
    try {
      const qs = shelfQuery ? `?shelf=${encodeURIComponent(shelfQuery)}` : ''
      const res = await fetch(`/api/admin/locations${qs}`, { cache: 'no-store' })
      const locRes = await res.json().catch(() => ({}))

      if (!res.ok || !Array.isArray(locRes?.locations)) {
        throw new Error(locRes?.error || 'Failed to load locations and shelf topology')
      }

      const detailedLocs: LocationWithStats[] = locRes.locations.map((loc: any) => ({
        ...loc,
        zoneCount: Number(loc.zoneCount ?? 0),
        shelfCount: Number(loc.shelfCount ?? 0),
      }))

      setLocations(detailedLocs)
    } catch (err: any) {
      setLoadError(err?.message || 'Failed to load locations and shelf topology')
      setLocations([])
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    loadLocations()
  }, [shelfQuery])

  const openAddDrawer = () => {
    setEditingLocation(null)
    setCode('')
    setName('')
    setType('boutique')
    setAddress('')
    setCity('')
    setState('')
    setPincode('')
    setGstin('')
    setFormError(null)
    setFormSuccess(null)
    setDrawerOpen(true)
  }

  const openEditDrawer = (loc: LocationWithStats) => {
    setEditingLocation(loc)
    setCode(loc.code)
    setName(loc.name)
    setType(loc.type as any)
    setAddress(loc.address_line1 || '')
    setCity(loc.city || '')
    setState(loc.state || '')
    setPincode(loc.pincode || '')
    setGstin(loc.gstin || '')
    setFormError(null)
    setFormSuccess(null)
    setDrawerOpen(true)
  }

  const handleToggleLocationActive = async (loc: LocationWithStats) => {
    setBusyLocId(loc.id)
    setLoadError(null)
    try {
      const res = await fetch('/api/admin/locations', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: loc.id, is_active: !loc.is_active }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to update location status')
      }
      setLocations((prev) =>
        prev.map((l) => (l.id === loc.id ? { ...l, is_active: !loc.is_active } : l))
      )
      await refreshLocations()
    } catch (err: any) {
      setLoadError(err?.message || 'Failed to toggle location status')
    } finally {
      setBusyLocId(null)
    }
  }

  const handleCreateLocation = async (e: React.FormEvent) => {
    e.preventDefault()
    setIsSubmitting(true)
    setFormError(null)
    setFormSuccess(null)

    try {
      const cleanCode = code.trim().toUpperCase()
      const isEdit = Boolean(editingLocation)

      const res = await fetch('/api/admin/locations', {
        method: isEdit ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(isEdit ? { id: editingLocation!.id } : {}),
          code: cleanCode,
          name: name.trim(),
          type,
          address_line1: address.trim() || 'Address On File',
          city: city.trim() || 'Bengaluru',
          state: state.trim() || 'Karnataka',
          state_code: resolveGstStateCode(gstin, state || 'Karnataka', editingLocation?.state_code || '29'),
          pincode: pincode.trim() || '560001',
          phone: editingLocation?.phone || '+91 80 4000 0000',
          gstin: gstin.trim().toUpperCase() || '29AAAAA0000A1Z5',
          ...(isEdit ? {} : { is_active: true, online_fulfillment_priority: 20, online_safety_buffer: 1 }),
        }),
      })

      const result = await res.json().catch(() => ({}))
      if (!res.ok || !result.success) {
        throw new Error(result.error || `Failed to ${isEdit ? 'update' : 'create'} location`)
      }

      setFormSuccess(
        result.warning
          ? result.warning
          : isEdit
            ? `Location ${cleanCode} updated successfully.`
            : `Location ${cleanCode} and default WMS zones created successfully.`
      )
      await Promise.all([loadLocations(), refreshLocations()])
      setTimeout(() => {
        setDrawerOpen(false)
        setEditingLocation(null)
        setCode('')
        setName('')
        setAddress('')
        setCity('')
        setState('')
        setPincode('')
        setGstin('')
        setFormSuccess(null)
      }, 600)
    } catch (err: any) {
      setFormError(err?.message || 'Failed to save location')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div className="space-y-4 font-mono">
      {/* Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 border-b border-chrome-800 pb-3">
        <div>
          <h1 className="text-base font-semibold text-zinc-100 flex items-center gap-2">
            <Warehouse className="w-4 h-4 text-emerald-400" />
            <span>Locations & Shelf-Level WMS Topology</span>
          </h1>
          <p className="text-2xs text-zinc-400">
            Mother warehouses, physical boutiques, shelf bins, and zone hierarchies
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="terminal"
            size="sm"
            onClick={loadLocations}
            isLoading={isLoading}
            className="h-7 px-2.5 text-2xs flex items-center gap-1.5"
          >
            <RefreshCw className="w-3 h-3" /> Refresh
          </Button>
          <Button
            variant="default"
            size="sm"
            onClick={openAddDrawer}
            className="h-7 px-3 text-2xs bg-zinc-100 hover:bg-white text-zinc-950 font-semibold flex items-center gap-1.5 rounded-none"
          >
            <Plus className="w-3.5 h-3.5" /> Add Location
          </Button>
        </div>
      </div>

      {/* Error & Shelf Deep-Link Banners */}
      {loadError && (
        <div className="p-3 bg-rose-950/50 border border-rose-800/70 text-rose-300 text-xs flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{loadError}</span>
          </div>
          <Button variant="terminal" size="sm" onClick={loadLocations} className="h-6 px-2 text-3xs">
            Retry
          </Button>
        </div>
      )}

      {shelfQuery && (
        <div className="p-2.5 bg-cyan-950/40 border border-cyan-800/70 text-cyan-200 text-2xs flex items-center justify-between gap-2">
          <span>
            Filtering shelf coordinate match for <strong className="font-mono">{shelfQuery}</strong>
          </span>
          <Link href="/locations" className="text-3xs underline text-cyan-300 hover:text-white">
            Clear filter
          </Link>
        </div>
      )}

      {/* Locations Table */}
      <div className="bg-chrome-900 border border-chrome-800 overflow-x-auto">
        <table className="w-full text-left text-xs border-collapse">
          <thead>
            <tr className="border-b border-chrome-800 bg-chrome-950 text-3xs uppercase tracking-wider text-zinc-400">
              <th className="py-2.5 px-3 font-semibold">Location Code</th>
              <th className="py-2.5 px-3 font-semibold">Node Name & Type</th>
              <th className="py-2.5 px-3 font-semibold">City & State</th>
              <th className="py-2.5 px-3 font-semibold">GSTIN</th>
              <th className="py-2.5 px-3 font-semibold text-center">WMS Zones</th>
              <th className="py-2.5 px-3 font-semibold text-center">Shelf Bins</th>
              <th className="py-2.5 px-3 font-semibold">Status</th>
              <th className="py-2.5 px-3 font-semibold text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-chrome-800">
            {locations.map((loc) => (
              <tr
                key={loc.id}
                className={`transition-colors ${
                  loc.matchingShelfId
                    ? 'bg-cyan-950/30 hover:bg-cyan-950/50 ring-1 ring-inset ring-cyan-500/50'
                    : 'hover:bg-chrome-850'
                }`}
              >
                {/* Code */}
                <td className="py-2.5 px-3 font-bold text-zinc-100 tabular-nums">
                  <div className="flex items-center gap-1.5">
                    {loc.type === 'warehouse' ? (
                      <Warehouse className="w-3.5 h-3.5 text-cyan-400" />
                    ) : (
                      <Store className="w-3.5 h-3.5 text-emerald-400" />
                    )}
                    <span>{loc.code}</span>
                  </div>
                </td>

                {/* Name & Type */}
                <td className="py-2.5 px-3">
                  <div className="text-zinc-200 font-semibold">{loc.name}</div>
                  <div className="text-3xs text-zinc-500 uppercase">
                    {loc.type.replace('_', ' ')}
                    {loc.matchingShelfCoordinate && (
                      <span className="ml-2 text-cyan-300 font-mono">
                        • Matched Shelf: {loc.matchingShelfCoordinate}
                      </span>
                    )}
                  </div>
                </td>

                {/* City & State */}
                <td className="py-2.5 px-3 text-zinc-400 text-2xs">
                  <div>{loc.city ? `${loc.city}, ${loc.state}` : 'Unspecified'}</div>
                  <div className="text-3xs text-zinc-500 tabular-nums">{loc.pincode}</div>
                </td>

                {/* GSTIN */}
                <td className="py-2.5 px-3 text-zinc-400 text-2xs tabular-nums">
                  {loc.gstin || '—'}
                </td>

                {/* Zone Count */}
                <td className="py-2.5 px-3 text-center">
                  <span className="px-2 py-0.5 text-2xs bg-chrome-800 text-zinc-300 border border-chrome-750 tabular-nums font-semibold">
                    {loc.zoneCount ?? 0} Zones
                  </span>
                </td>

                {/* Shelf Count */}
                <td className="py-2.5 px-3 text-center">
                  <span className="px-2 py-0.5 text-2xs bg-chrome-800 text-emerald-400 border border-chrome-750 tabular-nums font-semibold">
                    {loc.shelfCount} Bins
                  </span>
                </td>

                {/* Status */}
                <td className="py-2.5 px-3">
                  <StatusBadge variant={loc.is_active ? 'active' : 'inactive'} dot>
                    {loc.is_active ? 'Active' : 'Offline'}
                  </StatusBadge>
                </td>

                {/* Actions */}
                <td className="py-2.5 px-3 text-right">
                  <div className="inline-flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => openEditDrawer(loc)}
                      className="p-1.5 text-zinc-400 hover:text-zinc-100 hover:bg-chrome-800 border border-chrome-800 transition-colors"
                      title="Edit Location"
                    >
                      <Edit2 className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      disabled={busyLocId === loc.id}
                      onClick={() => handleToggleLocationActive(loc)}
                      className={`p-1.5 border border-chrome-800 transition-colors ${
                        loc.is_active
                          ? 'text-amber-400 hover:bg-amber-950/40'
                          : 'text-emerald-400 hover:bg-emerald-950/40'
                      }`}
                      title={loc.is_active ? 'Deactivate Location' : 'Activate Location'}
                    >
                      <Power className="w-3 h-3" />
                    </button>
                    <Link
                      href={
                        loc.matchingShelfCoordinate
                          ? `/locations/${loc.id}/shelves?shelf=${encodeURIComponent(loc.matchingShelfCoordinate)}`
                          : `/locations/${loc.id}/shelves`
                      }
                      className={`inline-flex items-center gap-1 px-2.5 py-1 text-2xs border transition-colors font-semibold ${
                        loc.matchingShelfId
                          ? 'bg-cyan-500 text-zinc-950 border-cyan-400 hover:bg-cyan-400'
                          : 'bg-chrome-800 hover:bg-chrome-750 text-zinc-200 border-chrome-700'
                      }`}
                    >
                      <span>{loc.matchingShelfId ? 'Open Matched Shelf' : 'Manage Shelves'}</span>
                      <ArrowRight className="w-3 h-3" />
                    </Link>
                  </div>
                </td>
              </tr>
            ))}

            {locations.length === 0 && !isLoading && (
              <tr>
                <td colSpan={8} className="py-12 text-center text-xs text-zinc-500">
                  No locations configured. Click &quot;Add Location&quot; to establish an operational node.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Add / Edit Location Slide-Over Drawer */}
      <SlideOverDrawer
        isOpen={drawerOpen}
        onClose={() => {
          setDrawerOpen(false)
          setEditingLocation(null)
        }}
        title={editingLocation ? `Edit Location: ${editingLocation.code}` : 'Establish Operational Location Node'}
        description={
          editingLocation
            ? 'Update hub details, GSTIN, address, and operational classification.'
            : 'Creates an authoritative mother warehouse, physical boutique, or returns hub with automatic WMS zone generation.'
        }
        width="max-w-xl"
      >
        <form onSubmit={handleCreateLocation} className="space-y-4">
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
                Location Code *
              </label>
              <input
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="e.g. BLR-WH01 or BOM-ST02"
                required
                className="w-full bg-chrome-950 border border-chrome-800 px-3 py-1.5 text-xs text-zinc-100 placeholder-zinc-600 focus:border-zinc-400 focus:outline-none uppercase"
              />
            </div>

            <div className="space-y-1">
              <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
                Node Type *
              </label>
              <select
                value={type}
                onChange={(e) => setType(e.target.value as any)}
                className="w-full bg-chrome-950 border border-chrome-800 px-3 py-1.5 text-xs text-zinc-100 focus:border-zinc-400 focus:outline-none"
              >
                <option value="warehouse">Mother Warehouse</option>
                <option value="boutique">Physical Boutique</option>
                <option value="quarantine">Quarantine & Returns Center</option>
              </select>
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
              Node Name *
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Central Fulfilment Hub or Indiranagar Flagship"
              required
              className="w-full bg-chrome-950 border border-chrome-800 px-3 py-1.5 text-xs text-zinc-100 placeholder-zinc-600 focus:border-zinc-400 focus:outline-none"
            />
          </div>

          <div className="space-y-1">
            <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
              Physical Street Address
            </label>
            <input
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="e.g. 100 Feet Rd, HAL 2nd Stage"
              className="w-full bg-chrome-950 border border-chrome-800 px-3 py-1.5 text-xs text-zinc-100 placeholder-zinc-600 focus:border-zinc-400 focus:outline-none"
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
                className="w-full bg-chrome-950 border border-chrome-800 px-3 py-1.5 text-xs text-zinc-100 placeholder-zinc-600 focus:border-zinc-400 focus:outline-none"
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
                className="w-full bg-chrome-950 border border-chrome-800 px-3 py-1.5 text-xs text-zinc-100 placeholder-zinc-600 focus:border-zinc-400 focus:outline-none"
              />
            </div>
            <div className="space-y-1">
              <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
                PIN Code
              </label>
              <input
                type="text"
                value={pincode}
                onChange={(e) => setPincode(e.target.value)}
                placeholder="560038"
                className="w-full bg-chrome-950 border border-chrome-800 px-3 py-1.5 text-xs text-zinc-100 placeholder-zinc-600 focus:border-zinc-400 focus:outline-none tabular-nums"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
              GSTIN (Tax Registration)
            </label>
            <input
              type="text"
              value={gstin}
              onChange={(e) => setGstin(e.target.value.toUpperCase())}
              placeholder="e.g. 29AAAAA0000A1Z5"
              className="w-full bg-chrome-950 border border-chrome-800 px-3 py-1.5 text-xs text-zinc-100 placeholder-zinc-600 focus:border-zinc-400 focus:outline-none uppercase tabular-nums"
            />
          </div>

          {/* Default zones notification */}
          {!editingLocation && (
            <div className="p-2.5 bg-chrome-950 border border-chrome-800 text-3xs text-zinc-400 space-y-1">
              <span className="font-semibold text-zinc-300 block">Automated Zone Provisioning:</span>
              <p>
                Saving this location will automatically generate standard WMS zones:
                <span className="text-zinc-200"> RCV (Receiving)</span>,
                <span className="text-zinc-200"> BLK (Bulk Storage)</span>,
                <span className="text-zinc-200"> FLR (Sales Floor)</span>,
                <span className="text-zinc-200"> QRN (Quarantine)</span>, and
                <span className="text-zinc-200"> BCK (Backroom Reserve)</span>.
              </p>
            </div>
          )}

          <div className="pt-2 flex justify-end gap-2">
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
              {editingLocation ? 'Save Changes' : 'Provision Node'}
            </Button>
          </div>
        </form>
      </SlideOverDrawer>
    </div>
  )
}
