'use client'

import React, { Suspense, useEffect, useState, useMemo } from 'react'
import Link from 'next/link'
import { useParams, useRouter, useSearchParams } from 'next/navigation'
import {
  Warehouse,
  ArrowLeft,
  Plus,
  RefreshCw,
  LayoutGrid,
  List,
  Printer,
  ArrowRightLeft,
  CheckCircle2,
  AlertCircle,
  Tag,
  Pencil,
  Layers,
  Zap,
  ClipboardCheck,
} from 'lucide-react'
import { Button, Barcode } from '@repo/ui'
import {
  type StoreLocation,
  type LocationZone,
  type Shelf,
  type ShelfInventory,
  type ProductVariant,
  type BinRole,
  type ReplenishmentTask,
  type CycleCountSession,
  type CycleCountType,
} from '@repo/supabase/utils'
import { StatusBadge } from '@/components/ui/StatusBadge'
import { SlideOverDrawer } from '@/components/ui/SlideOverDrawer'

interface ShelfWithInventory extends Shelf {
  items: Array<ShelfInventory & { variant?: ProductVariant }>
  totalItems: number
}

interface ReplenishmentTaskItem extends ReplenishmentTask {
  variant?: {
    id: string
    sku: string
    size: string | null
    color: string | null
    product?: { id: string; title: string } | null
  } | null
  from_shelf?: { id: string; coordinate: string; barcode: string; bin_role: string } | null
  to_shelf?: { id: string; coordinate: string; barcode: string; bin_role: string } | null
}

interface CycleCountLineView {
  id: string
  session_id: string
  shelf_id: string
  variant_id: string
  expected_qty: number | null
  counted_qty: number | null
  variance_qty: number | null
  resolution: string
  shelf?: {
    id: string
    coordinate: string
    barcode: string
    bin_role: string
    pick_sequence: number
  } | null
  variant?: {
    id: string
    sku: string
    barcode: string | null
    size: string
    product?: { id: string; title: string } | null
  } | null
}

interface CycleCountSessionView extends CycleCountSession {
  lines: CycleCountLineView[]
}

const BIN_ROLE_LABELS: Record<BinRole, string> = {
  pick_face: 'PICK FACE',
  bulk_reserve: 'BULK RESERVE',
  staging: 'STAGING',
  quarantine: 'QUARANTINE',
}

const BIN_ROLE_STYLES: Record<BinRole, string> = {
  pick_face: 'bg-emerald-950/60 text-emerald-300 border-emerald-700/70',
  bulk_reserve: 'bg-sky-950/60 text-sky-300 border-sky-700/70',
  staging: 'bg-amber-950/60 text-amber-300 border-amber-700/70',
  quarantine: 'bg-rose-950/60 text-rose-300 border-rose-700/70',
}

export default function LocationShelvesWmsPage() {
  return (
    <Suspense
      fallback={
        <div className="p-8 text-xs font-mono text-zinc-500">
          Loading shelf-level WMS topology...
        </div>
      }
    >
      <LocationShelvesWmsContent />
    </Suspense>
  )
}

function LocationShelvesWmsContent() {
  const params = useParams()
  const router = useRouter()
  const locationId = params?.id as string

  const [location, setLocation] = useState<StoreLocation | null>(null)
  const [zones, setZones] = useState<LocationZone[]>([])
  const [shelves, setShelves] = useState<ShelfWithInventory[]>([])
  const [selectedZone, setSelectedZone] = useState<string>('ALL')
  const [viewMode, setViewMode] = useState<'grid' | 'table'>('table')
  const [isLoading, setIsLoading] = useState(true)

  // Drawer 1: Add / Edit Shelf
  const [addShelfOpen, setAddShelfOpen] = useState(false)
  const [editingShelfId, setEditingShelfId] = useState<string | null>(null)
  const [shelfZoneId, setShelfZoneId] = useState('')
  const [aisle, setAisle] = useState('A')
  const [rack, setRack] = useState('01')
  const [shelfLevel, setShelfLevel] = useState('A1')
  const [binPosition, setBinPosition] = useState('')
  const [pickSequence, setPickSequence] = useState('1000')
  const [binRole, setBinRole] = useState<BinRole>('pick_face')
  const [minPickFaceQty, setMinPickFaceQty] = useState('0')
  const [maxPickFaceQty, setMaxPickFaceQty] = useState('')
  const [maxCapacity, setMaxCapacity] = useState('100')
  const [isSubmittingShelf, setIsSubmittingShelf] = useState(false)
  const [addShelfError, setAddShelfError] = useState<string | null>(null)

  // Pick-Face Replenishment Queue
  const [replenishmentTasks, setReplenishmentTasks] = useState<ReplenishmentTaskItem[]>([])
  const [replenishmentDrawerOpen, setReplenishmentDrawerOpen] = useState(false)
  const [executingTaskId, setExecutingTaskId] = useState<string | null>(null)
  const [replenishError, setReplenishError] = useState<string | null>(null)
  const [replenishSuccess, setReplenishSuccess] = useState<string | null>(null)

  // Drawer 2: Cycle Count & Stock Relocation
  const [activeShelf, setActiveShelf] = useState<ShelfWithInventory | null>(null)
  const [relocateDrawerOpen, setRelocateDrawerOpen] = useState(false)
  const [selectedVariantId, setSelectedVariantId] = useState<string | null>(null)
  const [destShelfId, setDestShelfId] = useState<string>('')
  const [moveQuantity, setMoveQuantity] = useState<string>('1')
  const [moveReason, setMoveReason] = useState<string>('reorganization')
  const [isRelocating, setIsRelocating] = useState(false)
  const [relocateSuccess, setRelocateSuccess] = useState<string | null>(null)
  const [relocateError, setRelocateError] = useState<string | null>(null)

  // Drawer 3: Print Shelf Label Modal
  const [printLabelShelf, setPrintLabelShelf] = useState<ShelfWithInventory | null>(null)

  // Drawer 4: Blind Cycle Count Workbench
  const [cycleCountDrawerOpen, setCycleCountDrawerOpen] = useState(false)
  const [cycleSessions, setCycleSessions] = useState<CycleCountSessionView[]>([])
  const [activeCycleSessionId, setActiveCycleSessionId] = useState<string>('')
  const [newCountType, setNewCountType] = useState<CycleCountType>('blind_bin')
  const [newCountZone, setNewCountZone] = useState<string>('')
  const [newCountBlind, setNewCountBlind] = useState<boolean>(true)
  const [newCountNotes, setNewCountNotes] = useState<string>('')
  const [countInputs, setCountInputs] = useState<Record<string, string>>({})
  const [isCycleBusy, setIsCycleBusy] = useState(false)
  const [cycleError, setCycleError] = useState<string | null>(null)
  const [cycleSuccess, setCycleSuccess] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const searchParams = useSearchParams()
  const deepLinkedShelf = searchParams?.get('shelf') || ''

  useEffect(() => {
    if (!deepLinkedShelf || shelves.length === 0) return
    const target = shelves.find(
      (s) => s.coordinate.toLowerCase() === deepLinkedShelf.toLowerCase() || s.id === deepLinkedShelf
    )
    if (target) {
      setSelectedZone(target.zone_id || 'ALL')
      setActiveShelf(target)
      setSelectedVariantId(target.items?.[0]?.variant_id || '')
      setDestShelfId('')
      setMoveQuantity('1')
      setRelocateDrawerOpen(true)
    }
  }, [deepLinkedShelf, shelves])

  const loadLocationData = async () => {
    if (!locationId) return
    setIsLoading(true)
    setLoadError(null)
    try {
      const [locRaw, shRaw, repRaw, ccRaw] = await Promise.all([
        fetch(`/api/admin/locations?id=${encodeURIComponent(locationId)}`),
        fetch(`/api/admin/shelves?locationId=${encodeURIComponent(locationId)}`),
        fetch(`/api/admin/replenishment?locationId=${encodeURIComponent(locationId)}&status=open`),
        fetch(`/api/admin/cycle-counts?locationId=${encodeURIComponent(locationId)}`),
      ])

      const [locRes, shRes, repRes, ccRes] = await Promise.all([
        locRaw.json().catch(() => ({})),
        shRaw.json().catch(() => ({ shelves: [] })),
        repRaw.json().catch(() => ({ tasks: [] })),
        ccRaw.json().catch(() => ({ sessions: [] })),
      ])

      if (!locRaw.ok || !shRaw.ok) {
        setLoadError(locRes?.error || shRes?.error || 'Failed to load location shelves telemetry')
      }

      if (locRes?.location) {
        setLocation(locRes.location)
      }
      if (Array.isArray(locRes?.zones)) {
        setZones(locRes.zones)
        if (locRes.zones.length > 0 && !shelfZoneId) {
          setShelfZoneId(locRes.zones[0]?.id || '')
        }
      }

      const detailedShelves = Array.isArray(shRes?.shelves) ? shRes.shelves : []
      setShelves(detailedShelves)
      setReplenishmentTasks(Array.isArray(repRes?.tasks) ? repRes.tasks : [])

      const loadedSessions: CycleCountSessionView[] = Array.isArray(ccRes?.sessions) ? ccRes.sessions : []
      setCycleSessions(loadedSessions)
      setActiveCycleSessionId((prev) => {
        if (prev && loadedSessions.some((s) => s.id === prev)) return prev
        return loadedSessions[0]?.id || ''
      })
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    loadLocationData()
  }, [locationId])

  // Computed shelf coordinate for drawer preview
  const previewZone = zones.find((z) => z.id === shelfZoneId)
  const computedShelfCoordinate = useMemo(() => {
    const zoneCode = previewZone?.code || 'BLK'
    const parts = [zoneCode, aisle.trim().toUpperCase() || 'A', rack.trim() || '01', shelfLevel.trim().toUpperCase() || 'A1']
    if (binPosition.trim()) parts.push(binPosition.trim().toUpperCase())
    return parts.join('-')
  }, [previewZone, aisle, rack, shelfLevel, binPosition])

  const openAddShelfDrawer = () => {
    setEditingShelfId(null)
    setAddShelfError(null)
    setShelfZoneId(zones[0]?.id || '')
    setAisle('A')
    setRack('01')
    setShelfLevel('A1')
    setBinPosition('')
    setPickSequence('1000')
    setBinRole('pick_face')
    setMinPickFaceQty('0')
    setMaxPickFaceQty('')
    setMaxCapacity('100')
    setAddShelfOpen(true)
  }

  const openEditShelfDrawer = (sh: ShelfWithInventory) => {
    const parts = (sh.coordinate || '').split('-')
    setEditingShelfId(sh.id)
    setAddShelfError(null)
    setShelfZoneId(sh.zone_id)
    setAisle(sh.aisle || parts[1] || 'A')
    setRack(sh.rack || parts[2] || '01')
    setShelfLevel(sh.level || parts[3] || 'A1')
    setBinPosition(sh.bin_code || parts[4] || '')
    setPickSequence(String(sh.pick_sequence ?? 1000))
    setBinRole((sh.bin_role as BinRole) || 'pick_face')
    setMinPickFaceQty(String(sh.min_pick_face_qty ?? 0))
    setMaxPickFaceQty(sh.max_pick_face_qty != null ? String(sh.max_pick_face_qty) : '')
    setMaxCapacity(String(sh.max_unit_capacity || 100))
    setAddShelfOpen(true)
  }

  const handleSaveShelf = async (e: React.FormEvent) => {
    e.preventDefault()
    setIsSubmittingShelf(true)
    setAddShelfError(null)

    try {
      const cap = parseInt(maxCapacity, 10) || 100
      const parsedSeq = Number.isNaN(parseInt(pickSequence, 10)) ? 1000 : parseInt(pickSequence, 10)
      const parsedMin = Number.isNaN(parseInt(minPickFaceQty, 10)) ? 0 : parseInt(minPickFaceQty, 10)
      const trimmedMax = maxPickFaceQty.trim()
      const parsedMax = trimmedMax === '' ? null : parseInt(trimmedMax, 10)

      if (parsedMax !== null && parsedMax < parsedMin) {
        throw new Error('Max pick-face qty must be greater than or equal to min pick-face qty')
      }

      const payload = {
        ...(editingShelfId ? { id: editingShelfId } : { location_id: locationId, is_active: true }),
        zone_id: shelfZoneId,
        coordinate: computedShelfCoordinate,
        barcode: computedShelfCoordinate,
        aisle: aisle.trim().toUpperCase() || null,
        rack: rack.trim() || null,
        level: shelfLevel.trim().toUpperCase() || null,
        bin_code: binPosition.trim().toUpperCase() || null,
        pick_sequence: parsedSeq,
        bin_role: binRole,
        min_pick_face_qty: parsedMin,
        max_pick_face_qty: parsedMax,
        max_unit_capacity: cap,
      }

      const res = await fetch('/api/admin/shelves', {
        method: editingShelfId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })

      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.success) {
        throw new Error(data?.error || `Failed to ${editingShelfId ? 'update' : 'create'} shelf`)
      }

      setAddShelfOpen(false)
      setEditingShelfId(null)
      loadLocationData()
    } catch (err: any) {
      setAddShelfError(err?.message || 'Failed to save shelf')
    } finally {
      setIsSubmittingShelf(false)
    }
  }

  const handleExecuteReplenishment = async (task: ReplenishmentTaskItem) => {
    setExecutingTaskId(task.id)
    setReplenishError(null)
    setReplenishSuccess(null)
    try {
      const res = await fetch(`/api/admin/replenishment/${task.id}/complete`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key':
            typeof crypto !== 'undefined' && crypto.randomUUID
              ? crypto.randomUUID()
              : `${Date.now()}-${Math.random()}`,
        },
        body: JSON.stringify({}),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.success) {
        throw new Error(data?.error || 'Failed to execute replenishment task')
      }
      setReplenishSuccess(
        `Replenished ${task.requested_qty}x ${task.variant?.sku || 'SKU'} from ${task.from_shelf?.coordinate || 'Bulk'} to ${task.to_shelf?.coordinate || 'Pick Face'}.`
      )
      await loadLocationData()
    } catch (err: any) {
      setReplenishError(err?.message || 'Replenishment failed')
    } finally {
      setExecutingTaskId(null)
    }
  }

  const handleExecuteRelocation = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!activeShelf || !selectedVariantId || !destShelfId) return

    setIsRelocating(true)
    setRelocateError(null)
    setRelocateSuccess(null)

    try {
      const qty = parseInt(moveQuantity, 10) || 1

      const response = await fetch('/api/admin/shelves/move', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key':
            typeof crypto !== 'undefined' && crypto.randomUUID
              ? crypto.randomUUID()
              : `${Date.now()}-${Math.random()}`,
        },
        body: JSON.stringify({
          locationId,
          fromShelfId: activeShelf.id,
          toShelfId: destShelfId,
          variantId: selectedVariantId,
          quantity: qty,
          notes: moveReason || 'reorganization',
        }),
      })

      const result = await response.json()
      if (!response.ok || !result.success) {
        throw new Error(result?.error || 'Failed to move shelf inventory')
      }

      setRelocateSuccess(`Successfully relocated ${qty} units to destination shelf.`)
      setTimeout(() => {
        setRelocateSuccess(null)
        setRelocateDrawerOpen(false)
        loadLocationData()
      }, 1200)
    } catch (err: any) {
      setRelocateError(err?.message || 'Stock relocation failed')
    } finally {
      setIsRelocating(false)
    }
  }

  const activeCycleSession = useMemo(
    () => cycleSessions.find((s) => s.id === activeCycleSessionId) || cycleSessions[0] || null,
    [cycleSessions, activeCycleSessionId]
  )

  useEffect(() => {
    if (!activeCycleSession) return
    setCountInputs((prev) => {
      const next = { ...prev }
      for (const ln of activeCycleSession.lines || []) {
        if (next[ln.id] === undefined) {
          next[ln.id] = ln.counted_qty !== null ? String(ln.counted_qty) : ''
        }
      }
      return next
    })
  }, [activeCycleSession])

  const handleStartCycleCount = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!locationId) return
    setIsCycleBusy(true)
    setCycleError(null)
    setCycleSuccess(null)
    try {
      const res = await fetch('/api/admin/cycle-counts', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key':
            typeof crypto !== 'undefined' && crypto.randomUUID
              ? crypto.randomUUID()
              : `${Date.now()}-${Math.random()}`,
        },
        body: JSON.stringify({
          locationId,
          countType: newCountType,
          zoneFilter: newCountZone || null,
          blindMode: newCountBlind,
          notes: newCountNotes || null,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        throw new Error(json?.error || 'Failed to create cycle count session')
      }
      if (json.session?.session_id) {
        setActiveCycleSessionId(json.session.session_id)
      }
      setNewCountNotes('')
      setCycleSuccess(`Started ${json.session?.count_number || 'cycle count'} (${json.session?.line_count || 0} bins/SKUs).`)
      await loadLocationData()
    } catch (err: any) {
      setCycleError(err?.message || 'Failed to start cycle count')
    } finally {
      setIsCycleBusy(false)
    }
  }

  const handleSubmitCycleCounts = async () => {
    if (!activeCycleSession) return
    setIsCycleBusy(true)
    setCycleError(null)
    setCycleSuccess(null)
    try {
      const countsPayload = (activeCycleSession.lines || [])
        .filter((ln) => countInputs[ln.id] !== undefined && countInputs[ln.id] !== '')
        .map((ln) => ({
          shelfId: ln.shelf_id,
          variantId: ln.variant_id,
          countedQty: Math.max(0, parseInt(countInputs[ln.id] || '0', 10) || 0),
        }))

      if (countsPayload.length === 0) {
        throw new Error('Enter at least one counted quantity before submitting.')
      }

      const res = await fetch(`/api/admin/cycle-counts/${activeCycleSession.id}/submit`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key':
            typeof crypto !== 'undefined' && crypto.randomUUID
              ? crypto.randomUUID()
              : `${Date.now()}-${Math.random()}`,
        },
        body: JSON.stringify({ counts: countsPayload }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        throw new Error(json?.error || 'Failed to submit physical counts')
      }
      setCycleSuccess(
        json.result?.variance_lines > 0
          ? `Submitted counts: ${json.result.variance_lines} variance line(s) flagged for supervisor approval.`
          : 'All counted lines matched system inventory cleanly (auto-approved).'
      )
      await loadLocationData()
    } catch (err: any) {
      setCycleError(err?.message || 'Submit failed')
    } finally {
      setIsCycleBusy(false)
    }
  }

  const handleApproveOrRecountSession = async (
    decisionList?: Array<{ lineId: string; decision: 'approve' | 'recount' | 'reject' }>
  ) => {
    if (!activeCycleSession) return
    setIsCycleBusy(true)
    setCycleError(null)
    setCycleSuccess(null)
    try {
      const res = await fetch(`/api/admin/cycle-counts/${activeCycleSession.id}/approve`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key':
            typeof crypto !== 'undefined' && crypto.randomUUID
              ? crypto.randomUUID()
              : `${Date.now()}-${Math.random()}`,
        },
        body: JSON.stringify(decisionList ? { decisions: decisionList } : {}),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        throw new Error(json?.error || 'Approval action failed')
      }
      setCycleSuccess(
        json.result?.recount_lines > 0
          ? `Sent ${json.result.recount_lines} line(s) back for blind recount.`
          : `Approved & posted ${json.result?.adjusted_lines || 0} cycle_count_adjustment ledger entry(s).`
      )
      await loadLocationData()
    } catch (err: any) {
      setCycleError(err?.message || 'Variance resolution failed')
    } finally {
      setIsCycleBusy(false)
    }
  }

  const filteredShelves = useMemo(() => {
    const base =
      selectedZone === 'ALL'
        ? shelves
        : shelves.filter((sh) => {
            const zoneObj = zones.find((z) => z.id === sh.zone_id)
            return zoneObj?.code === selectedZone
          })
    return [...base].sort(
      (a, b) => (a.pick_sequence ?? 1000) - (b.pick_sequence ?? 1000) || a.coordinate.localeCompare(b.coordinate)
    )
  }, [shelves, selectedZone, zones])

  const totalLocationStock = useMemo(() => {
    return shelves.reduce((sum, sh) => sum + sh.totalItems, 0)
  }, [shelves])

  return (
    <div className="space-y-4 font-mono">
      {/* Top Breadcrumb & Actions Bar */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 border-b border-chrome-800 pb-3">
        <div className="space-y-1">
          <Link
            href="/locations"
            className="inline-flex items-center gap-1.5 text-2xs text-zinc-500 hover:text-zinc-200 transition-colors"
          >
            <ArrowLeft className="w-3 h-3" /> Back to Locations
          </Link>
          <div className="flex items-center gap-2">
            <h1 className="text-base font-semibold text-zinc-100 flex items-center gap-2">
              <Warehouse className="w-4 h-4 text-emerald-400" />
              <span>{location?.code} — {location?.name}</span>
            </h1>
            <span className="text-3xs uppercase px-1.5 py-0.5 bg-chrome-900 text-zinc-400 border border-chrome-800">
              {location?.type?.replace('_', ' ')}
            </span>
          </div>
          <p className="text-2xs text-zinc-400">
            {location?.city}, {location?.state} &bull; Total Sheltered Stock: <span className="text-emerald-400 font-semibold tabular-nums">{totalLocationStock} units</span> across {shelves.length} bins
          </p>
        </div>

        <div className="flex items-center gap-2">
          {/* View switcher */}
          <div className="flex items-center bg-chrome-900 border border-chrome-800 p-0.5">
            <button
              onClick={() => setViewMode('table')}
              className={`p-1.5 transition-colors ${viewMode === 'table' ? 'bg-chrome-800 text-zinc-100' : 'text-zinc-500 hover:text-zinc-300'}`}
              title="Dense Table View"
            >
              <List className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => setViewMode('grid')}
              className={`p-1.5 transition-colors ${viewMode === 'grid' ? 'bg-chrome-800 text-zinc-100' : 'text-zinc-500 hover:text-zinc-300'}`}
              title="2D Rack Grid Map"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
            </button>
          </div>

          <Button
            variant="terminal"
            size="sm"
            onClick={() => {
              setCycleError(null)
              setCycleSuccess(null)
              setCycleCountDrawerOpen(true)
            }}
            className="h-7 px-2.5 text-2xs flex items-center gap-1.5 border-cyan-700/60 text-cyan-300 hover:bg-cyan-950/30"
          >
            <ClipboardCheck className="w-3 h-3" />
            <span>Blind Cycle Count</span>
            <span className="px-1 bg-cyan-950/80 text-cyan-300 border border-cyan-700/60 text-3xs tabular-nums">
              {cycleSessions.filter((s) => s.status !== 'approved' && s.status !== 'cancelled').length}
            </span>
          </Button>

          <Button
            variant="terminal"
            size="sm"
            onClick={() => {
              setReplenishError(null)
              setReplenishSuccess(null)
              setReplenishmentDrawerOpen(true)
            }}
            className="h-7 px-2.5 text-2xs flex items-center gap-1.5 border-amber-700/60 text-amber-300 hover:bg-amber-950/30"
          >
            <Layers className="w-3 h-3" />
            <span>Replenishment Queue</span>
            <span className="px-1 bg-amber-950/80 text-amber-300 border border-amber-700/60 text-3xs tabular-nums">
              {replenishmentTasks.length}
            </span>
          </Button>

          <Button
            variant="terminal"
            size="sm"
            onClick={loadLocationData}
            isLoading={isLoading}
            className="h-7 px-2.5 text-2xs flex items-center gap-1.5"
          >
            <RefreshCw className="w-3 h-3" /> Refresh
          </Button>

          <Button
            variant="default"
            size="sm"
            onClick={openAddShelfDrawer}
            className="h-7 px-3 text-2xs bg-zinc-100 hover:bg-white text-zinc-950 font-semibold flex items-center gap-1.5 rounded-none"
          >
            <Plus className="w-3.5 h-3.5" /> Add Shelf Bin
          </Button>
        </div>
      </div>

      {/* Pick-Face Replenishment Queue Banner */}
      {replenishmentTasks.length > 0 && (
        <div className="bg-amber-950/25 border border-amber-800/70 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-300">
              <Zap className="w-3.5 h-3.5" />
              <span>{replenishmentTasks.length} Pending Pick-Face Replenishment Task{replenishmentTasks.length === 1 ? '' : 's'}</span>
            </div>
            <p className="text-2xs text-zinc-400">
              Top Task: Move <span className="text-zinc-200 font-semibold">{replenishmentTasks[0]?.requested_qty}x {replenishmentTasks[0]?.variant?.sku || 'SKU'}</span> from{' '}
              <span className="text-sky-300">{replenishmentTasks[0]?.from_shelf?.coordinate}</span> →{' '}
              <span className="text-emerald-300">{replenishmentTasks[0]?.to_shelf?.coordinate}</span>
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              variant="terminal"
              size="sm"
              onClick={() => setReplenishmentDrawerOpen(true)}
              className="h-7 px-2.5 text-2xs"
            >
              View All ({replenishmentTasks.length})
            </Button>
            {replenishmentTasks[0] && (
              <Button
                variant="default"
                size="sm"
                isLoading={executingTaskId === replenishmentTasks[0].id}
                onClick={() => handleExecuteReplenishment(replenishmentTasks[0]!)}
                className="h-7 px-3 text-2xs bg-amber-400 hover:bg-amber-300 text-zinc-950 font-semibold rounded-none"
              >
                Execute Replenishment
              </Button>
            )}
          </div>
        </div>
      )}

      {replenishError && (
        <div className="p-2.5 bg-rose-950/40 border border-rose-800/60 text-rose-300 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{replenishError}</span>
        </div>
      )}
      {replenishSuccess && (
        <div className="p-2.5 bg-emerald-950/40 border border-emerald-800/60 text-emerald-300 text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{replenishSuccess}</span>
        </div>
      )}

      {/* Zone Selector Tabs Ribbon */}
      <div className="flex items-center gap-1 border-b border-chrome-800 overflow-x-auto pb-1">
        <button
          onClick={() => setSelectedZone('ALL')}
          className={`px-3 py-1.5 text-2xs font-mono font-semibold transition-colors border-b-2 whitespace-nowrap ${
            selectedZone === 'ALL'
              ? 'border-emerald-500 text-zinc-100 bg-chrome-900'
              : 'border-transparent text-zinc-500 hover:text-zinc-300 hover:bg-chrome-950'
          }`}
        >
          All Zones ({shelves.length})
        </button>
        {zones.map((z) => {
          const zoneShelvesCount = shelves.filter((s) => s.zone_id === z.id).length
          return (
            <button
              key={z.id}
              onClick={() => setSelectedZone(z.code)}
              className={`px-3 py-1.5 text-2xs font-mono font-semibold transition-colors border-b-2 whitespace-nowrap flex items-center gap-1.5 ${
                selectedZone === z.code
                  ? 'border-emerald-500 text-zinc-100 bg-chrome-900'
                  : 'border-transparent text-zinc-500 hover:text-zinc-300 hover:bg-chrome-950'
              }`}
            >
              <span>{z.code}</span>
              <span className="text-3xs font-normal text-zinc-500">[{z.name}]</span>
              <span className="px-1 text-3xs bg-chrome-800 text-zinc-400 rounded-none tabular-nums font-mono">
                {zoneShelvesCount}
              </span>
            </button>
          )
        })}
      </div>

      {/* VIEW MODE 1: Dense Data Grid */}
      {viewMode === 'table' && (
        <div className="bg-chrome-900 border border-chrome-800 overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-chrome-800 bg-chrome-950 text-3xs uppercase tracking-wider text-zinc-400">
                <th className="py-2.5 px-3 font-semibold">Shelf Coordinate</th>
                <th className="py-2.5 px-3 font-semibold">Zone</th>
                <th className="py-2.5 px-3 font-semibold">Role / Walk Seq</th>
                <th className="py-2.5 px-3 font-semibold">Barcode Payload</th>
                <th className="py-2.5 px-3 font-semibold">Capacity Utilization</th>
                <th className="py-2.5 px-3 font-semibold text-center">Current Stock</th>
                <th className="py-2.5 px-3 font-semibold">Status</th>
                <th className="py-2.5 px-3 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-chrome-800">
              {filteredShelves.map((sh) => {
                const zoneObj = zones.find((z) => z.id === sh.zone_id)
                const cap = sh.max_unit_capacity || 100
                const utilPercent = Math.min(100, Math.round((sh.totalItems / cap) * 100))
                const isOverfilled = sh.totalItems > cap
                const role: BinRole = (sh.bin_role as BinRole) || 'pick_face'

                return (
                  <tr key={sh.id} className="hover:bg-chrome-850 transition-colors">
                    {/* Shelf Coordinate */}
                    <td className="py-2.5 px-3 font-bold text-zinc-100 tabular-nums">
                      <div className="flex items-center gap-2">
                        <Tag className="w-3.5 h-3.5 text-zinc-500" />
                        <span>{sh.coordinate}</span>
                      </div>
                    </td>

                    {/* Zone */}
                    <td className="py-2.5 px-3">
                      <span className="px-1.5 py-0.5 text-2xs uppercase bg-chrome-800 text-zinc-300 border border-chrome-750 font-semibold">
                        {zoneObj?.code || 'BLK'}
                      </span>
                    </td>

                    {/* Role / Walk Sequence */}
                    <td className="py-2.5 px-3">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className={`px-1.5 py-0.5 text-3xs uppercase border font-semibold ${BIN_ROLE_STYLES[role] || BIN_ROLE_STYLES.pick_face}`}>
                          {BIN_ROLE_LABELS[role] || role}
                        </span>
                        <span className="px-1.5 py-0.5 text-3xs bg-chrome-950 text-zinc-400 border border-chrome-800 tabular-nums">
                          SEQ #{sh.pick_sequence ?? 1000}
                        </span>
                      </div>
                    </td>

                    {/* Barcode */}
                    <td className="py-2.5 px-3 text-2xs text-zinc-400 tabular-nums font-mono">
                      {sh.barcode}
                    </td>

                    {/* Utilization Progress Bar */}
                    <td className="py-2.5 px-3 w-56">
                      <div className="space-y-1">
                        <div className="flex justify-between text-3xs text-zinc-500 tabular-nums">
                          <span>{sh.totalItems} / {cap} units</span>
                          <span className={isOverfilled ? 'text-rose-400 font-semibold' : 'text-zinc-400'}>
                            {utilPercent}%
                          </span>
                        </div>
                        <div className="h-1.5 w-full bg-chrome-950 overflow-hidden border border-chrome-800">
                          <div
                            className={`h-full ${
                              isOverfilled
                                ? 'bg-rose-500'
                                : utilPercent > 80
                                ? 'bg-amber-500'
                                : utilPercent > 0
                                ? 'bg-emerald-500'
                                : 'bg-transparent'
                            }`}
                            style={{ width: `${Math.min(100, utilPercent)}%` }}
                          />
                        </div>
                      </div>
                    </td>

                    {/* Current Stock */}
                    <td className="py-2.5 px-3 text-center">
                      <span className="font-semibold tabular-nums text-zinc-200 text-xs">
                        {sh.totalItems}
                      </span>
                    </td>

                    {/* Status */}
                    <td className="py-2.5 px-3">
                      <StatusBadge
                        variant={sh.totalItems === 0 ? 'empty' : isOverfilled ? 'quarantine' : 'in_stock'}
                        dot
                      >
                        {sh.totalItems === 0 ? 'Empty' : isOverfilled ? 'At Limit' : 'Stocked'}
                      </StatusBadge>
                    </td>

                    {/* Actions */}
                    <td className="py-2.5 px-3 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          onClick={() => openEditShelfDrawer(sh)}
                          className="p-1 text-zinc-400 hover:text-zinc-200 hover:bg-chrome-800 transition-colors border border-transparent hover:border-chrome-700"
                          title="Edit Spatial Coordinates & Slotting Rules"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => {
                            setActiveShelf(sh)
                            setSelectedVariantId(sh.items?.[0]?.variant_id || '')
                            setDestShelfId('')
                            setMoveQuantity('1')
                            setRelocateDrawerOpen(true)
                          }}
                          className="px-2 py-1 text-2xs bg-chrome-800 hover:bg-chrome-750 text-zinc-200 border border-chrome-700 transition-colors flex items-center gap-1"
                          title="Audit Inventory or Relocate Stock"
                        >
                          <ArrowRightLeft className="w-3 h-3 text-amber-400" />
                          <span>Audit / Move</span>
                        </button>
                        <button
                          onClick={() => setPrintLabelShelf(sh)}
                          className="p-1 text-zinc-400 hover:text-zinc-200 hover:bg-chrome-800 transition-colors border border-transparent hover:border-chrome-700"
                          title="Print Thermal Shelf Label"
                        >
                          <Printer className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })}

              {filteredShelves.length === 0 && !isLoading && (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-xs text-zinc-500">
                    No shelf bins found in this zone. Click &quot;Add Shelf Bin&quot; to expand capacity.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* VIEW MODE 2: 2D Visual Rack Grid Map */}
      {viewMode === 'grid' && (
        <div className="bg-chrome-900 border border-chrome-800 p-4 space-y-4">
          <div className="flex items-center justify-between text-2xs text-zinc-400 border-b border-chrome-800 pb-2">
            <span className="font-semibold uppercase tracking-wider text-zinc-300">
              2D Floor Plan & Rack Topography
            </span>
            <div className="flex items-center gap-3 text-3xs">
              <span className="flex items-center gap-1">
                <span className="w-2.5 h-2.5 bg-chrome-950 border border-dashed border-zinc-700 inline-block" />
                Empty (0%)
              </span>
              <span className="flex items-center gap-1">
                <span className="w-2.5 h-2.5 bg-emerald-950/60 border border-emerald-500/80 inline-block" />
                Optimal (1–80%)
              </span>
              <span className="flex items-center gap-1">
                <span className="w-2.5 h-2.5 bg-amber-950/60 border border-amber-500/80 inline-block" />
                Near Capacity (&gt;80%)
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
            {filteredShelves.map((sh) => {
              const cap = sh.max_unit_capacity || 100
              const utilPercent = Math.min(100, Math.round((sh.totalItems / cap) * 100))
              const isOverfilled = sh.totalItems > cap
              const isEmpty = sh.totalItems === 0
              const role: BinRole = (sh.bin_role as BinRole) || 'pick_face'

              return (
                <button
                  key={sh.id}
                  onClick={() => {
                    setActiveShelf(sh)
                    setRelocateDrawerOpen(true)
                  }}
                  className={`p-2.5 border text-left transition-all hover:scale-[1.02] flex flex-col justify-between min-h-[7.75rem] font-mono ${
                    isEmpty
                      ? 'bg-chrome-950 border-zinc-800 hover:border-zinc-600'
                      : isOverfilled || utilPercent > 80
                      ? 'bg-amber-950/20 border-amber-800/80 hover:border-amber-500'
                      : 'bg-emerald-950/20 border-emerald-800/80 hover:border-emerald-500'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className={`px-1 py-0.5 text-[9px] uppercase border font-semibold ${BIN_ROLE_STYLES[role] || BIN_ROLE_STYLES.pick_face}`}>
                        {BIN_ROLE_LABELS[role] || role}
                      </span>
                      <span className="text-[9px] text-zinc-500 tabular-nums">
                        #{sh.pick_sequence ?? 1000}
                      </span>
                    </div>
                    <span className="text-xs font-bold text-zinc-100 block truncate">
                      {sh.coordinate}
                    </span>
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between items-center text-3xs tabular-nums">
                      <span className="text-zinc-400 font-semibold">{sh.totalItems} units</span>
                      <span className={isEmpty ? 'text-zinc-600' : 'text-emerald-400'}>{utilPercent}%</span>
                    </div>
                    <div className="h-1 w-full bg-chrome-950 overflow-hidden">
                      <div
                        className={`h-full ${
                          isEmpty ? 'bg-transparent' : utilPercent > 80 ? 'bg-amber-500' : 'bg-emerald-500'
                        }`}
                        style={{ width: `${utilPercent}%` }}
                      />
                    </div>
                  </div>
                </button>
              )
            })}
          </div>
        </div>
      )}

      {/* DRAWER 1: Add / Edit Shelf Bin */}
      <SlideOverDrawer
        isOpen={addShelfOpen}
        onClose={() => setAddShelfOpen(false)}
        title={editingShelfId ? 'Edit Warehouse Shelf Bin' : 'Provision Warehouse Shelf Bin'}
        description="Configure spatial topology, bin role, serpentine pick sequence, and automated replenishment thresholds."
        width="max-w-xl"
      >
        <form onSubmit={handleSaveShelf} className="space-y-4">
          {addShelfError && (
            <div className="p-3 bg-rose-950/40 border border-rose-800/60 text-rose-300 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{addShelfError}</span>
            </div>
          )}

          <div className="space-y-1">
            <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
              Warehouse Zone *
            </label>
            <select
              value={shelfZoneId}
              onChange={(e) => setShelfZoneId(e.target.value)}
              className="w-full bg-chrome-950 border border-chrome-800 px-3 py-1.5 text-xs text-zinc-100 focus:border-zinc-400 focus:outline-none"
            >
              {zones.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.code} — {z.name} ({z.type})
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-4 gap-2">
            <div className="space-y-1">
              <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
                Aisle *
              </label>
              <input
                type="text"
                value={aisle}
                onChange={(e) => setAisle(e.target.value.toUpperCase())}
                placeholder="A"
                required
                className="w-full bg-chrome-950 border border-chrome-800 px-2 py-1.5 text-xs text-zinc-100 focus:border-zinc-400 focus:outline-none uppercase text-center"
              />
            </div>
            <div className="space-y-1">
              <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
                Rack *
              </label>
              <input
                type="text"
                value={rack}
                onChange={(e) => setRack(e.target.value)}
                placeholder="01"
                required
                className="w-full bg-chrome-950 border border-chrome-800 px-2 py-1.5 text-xs text-zinc-100 focus:border-zinc-400 focus:outline-none tabular-nums text-center"
              />
            </div>
            <div className="space-y-1">
              <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
                Shelf Tier *
              </label>
              <input
                type="text"
                value={shelfLevel}
                onChange={(e) => setShelfLevel(e.target.value.toUpperCase())}
                placeholder="A1"
                required
                className="w-full bg-chrome-950 border border-chrome-800 px-2 py-1.5 text-xs text-zinc-100 focus:border-zinc-400 focus:outline-none uppercase text-center"
              />
            </div>
            <div className="space-y-1">
              <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
                Bin Sub-slot
              </label>
              <input
                type="text"
                value={binPosition}
                onChange={(e) => setBinPosition(e.target.value.toUpperCase())}
                placeholder="01"
                className="w-full bg-chrome-950 border border-chrome-800 px-2 py-1.5 text-xs text-zinc-100 focus:border-zinc-400 focus:outline-none uppercase text-center"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
                Bin Role *
              </label>
              <select
                value={binRole}
                onChange={(e) => setBinRole(e.target.value as BinRole)}
                className="w-full bg-chrome-950 border border-chrome-800 px-3 py-1.5 text-xs text-zinc-100 focus:border-zinc-400 focus:outline-none"
              >
                <option value="pick_face">Pick Face (Active Fulfillment)</option>
                <option value="bulk_reserve">Bulk Reserve (Pallet / Overstock)</option>
                <option value="staging">Staging (Dock / Pack / Dispatch)</option>
                <option value="quarantine">Quarantine (Damaged / QC Hold)</option>
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
                Walk-Path Pick Sequence *
              </label>
              <input
                type="number"
                min="0"
                max="999999"
                value={pickSequence}
                onChange={(e) => setPickSequence(e.target.value)}
                required
                className="w-full bg-chrome-950 border border-chrome-800 px-3 py-1.5 text-xs text-zinc-100 focus:border-zinc-400 focus:outline-none tabular-nums"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div className="space-y-1">
              <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
                Max Unit Capacity
              </label>
              <input
                type="number"
                min="1"
                max="100000"
                value={maxCapacity}
                onChange={(e) => setMaxCapacity(e.target.value)}
                className="w-full bg-chrome-950 border border-chrome-800 px-3 py-1.5 text-xs text-zinc-100 focus:border-zinc-400 focus:outline-none tabular-nums"
              />
            </div>
            <div className="space-y-1">
              <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
                Min Pick-Face Qty
              </label>
              <input
                type="number"
                min="0"
                max="100000"
                value={minPickFaceQty}
                onChange={(e) => setMinPickFaceQty(e.target.value)}
                className="w-full bg-chrome-950 border border-chrome-800 px-3 py-1.5 text-xs text-zinc-100 focus:border-zinc-400 focus:outline-none tabular-nums"
              />
            </div>
            <div className="space-y-1">
              <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
                Max Pick-Face Qty
              </label>
              <input
                type="number"
                min="0"
                max="100000"
                placeholder="Auto"
                value={maxPickFaceQty}
                onChange={(e) => setMaxPickFaceQty(e.target.value)}
                className="w-full bg-chrome-950 border border-chrome-800 px-3 py-1.5 text-xs text-zinc-100 focus:border-zinc-400 focus:outline-none tabular-nums"
              />
            </div>
          </div>

          {/* 75 x 50 mm Thermal Label Preview */}
          <div className="space-y-1 pt-2">
            <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
              75 x 50 mm Thermal Shelf Label Preview
            </label>
            <div className="p-4 bg-white text-black border border-zinc-300 font-mono space-y-2 select-none shadow-md">
              <div className="flex justify-between items-center text-[10px] border-b border-black pb-1">
                <span className="font-bold">{location?.code} WMS</span>
                <span className="uppercase font-semibold">ZONE: {previewZone?.code || 'BLK'}</span>
              </div>
              <div className="text-center py-1">
                <span className="text-xl font-black tracking-widest block">{computedShelfCoordinate}</span>
                <span className="text-[10px] text-zinc-700">
                  Aisle {aisle || 'A'} &bull; Rack {rack || '01'} &bull; Level {shelfLevel || 'A1'}
                </span>
              </div>
              <div className="flex justify-center py-1 bg-white">
                <Barcode value={computedShelfCoordinate} height={36} width={1.8} displayValue={false} />
              </div>
              <div className="flex justify-between items-center text-[9px] pt-1 border-t border-zinc-300">
                <span>CAP: {maxCapacity} PCS</span>
                <span>ATELIER OMNICHANNEL</span>
              </div>
            </div>
          </div>

          <div className="pt-2 flex justify-end gap-2">
            <Button
              type="button"
              variant="terminal"
              size="sm"
              onClick={() => setAddShelfOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="default"
              size="sm"
              isLoading={isSubmittingShelf}
              className="bg-zinc-100 hover:bg-white text-zinc-950 font-semibold rounded-none"
            >
              {editingShelfId ? 'Save Shelf Changes' : 'Create Shelf Bin'}
            </Button>
          </div>
        </form>
      </SlideOverDrawer>

      {/* DRAWER 1B: Pick-Face Replenishment Queue */}
      <SlideOverDrawer
        isOpen={replenishmentDrawerOpen}
        onClose={() => setReplenishmentDrawerOpen(false)}
        title="Pick-Face Replenishment Queue"
        description="Bulk-reserve to pick-face restock tasks triggered automatically when active pick bins fall below minimum thresholds."
        width="max-w-xl"
      >
        <div className="space-y-4">
          {replenishError && (
            <div className="p-3 bg-rose-950/40 border border-rose-800/60 text-rose-300 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{replenishError}</span>
            </div>
          )}
          {replenishSuccess && (
            <div className="p-3 bg-emerald-950/40 border border-emerald-800/60 text-emerald-300 text-xs flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{replenishSuccess}</span>
            </div>
          )}

          {replenishmentTasks.length === 0 ? (
            <div className="p-8 bg-chrome-950 border border-chrome-800 text-center space-y-2">
              <CheckCircle2 className="w-6 h-6 text-emerald-400 mx-auto" />
              <p className="text-xs font-semibold text-zinc-200">All Pick-Face Bins Stocked Above Threshold</p>
              <p className="text-2xs text-zinc-500">
                Tasks are generated automatically whenever an online pick or POS checkout drops a pick-face bin to or below its minimum quantity.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {replenishmentTasks.map((task) => (
                <div key={task.id} className="p-3 bg-chrome-950 border border-chrome-800 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-zinc-100">
                          {task.variant?.sku || task.variant_id}
                        </span>
                        {task.variant?.size && (
                          <span className="px-1 text-3xs bg-chrome-800 text-zinc-300 border border-chrome-700">
                            Size {task.variant.size}
                          </span>
                        )}
                      </div>
                      <p className="text-2xs text-zinc-400 truncate max-w-xs">
                        {task.variant?.product?.title || 'Garment Variant'}
                      </p>
                    </div>
                    <span className="px-2 py-0.5 text-2xs font-bold bg-amber-950/70 text-amber-300 border border-amber-700/70 tabular-nums">
                      {task.requested_qty} units
                    </span>
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t border-chrome-800/80 text-2xs">
                    <div className="flex items-center gap-2 text-zinc-300">
                      <span className="px-1.5 py-0.5 bg-sky-950/60 text-sky-300 border border-sky-800/70">
                        {task.from_shelf?.coordinate || 'Bulk Reserve'}
                      </span>
                      <span className="text-zinc-500">→</span>
                      <span className="px-1.5 py-0.5 bg-emerald-950/60 text-emerald-300 border border-emerald-800/70">
                        {task.to_shelf?.coordinate || 'Pick Face'}
                      </span>
                    </div>
                    <Button
                      variant="default"
                      size="sm"
                      isLoading={executingTaskId === task.id}
                      onClick={() => handleExecuteReplenishment(task)}
                      className="h-7 px-3 text-2xs bg-amber-400 hover:bg-amber-300 text-zinc-950 font-semibold rounded-none"
                    >
                      Execute Replenishment
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </SlideOverDrawer>

      {/* DRAWER 2: Cycle Count Audit & Stock Relocation */}
      <SlideOverDrawer
        isOpen={relocateDrawerOpen}
        onClose={() => setRelocateDrawerOpen(false)}
        title={`Shelf Audit & Relocation: ${activeShelf?.coordinate}`}
        description="Inspect variants currently on this shelf, adjust cycle counts, or relocate inventory to another bin via atomic ledger transfer."
        width="max-w-xl"
      >
        <div className="space-y-4">
          {relocateSuccess && (
            <div className="p-3 bg-emerald-950/40 border border-emerald-800/60 text-emerald-300 text-xs flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{relocateSuccess}</span>
            </div>
          )}

          {relocateError && (
            <div className="p-3 bg-rose-950/40 border border-rose-800/60 text-rose-300 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{relocateError}</span>
            </div>
          )}

          {/* Shelf summary tile */}
          <div className="p-3 bg-chrome-950 border border-chrome-800 grid grid-cols-3 gap-2 text-2xs">
            <div>
              <span className="text-zinc-500 uppercase block">Shelf Coordinate</span>
              <span className="font-bold text-zinc-200">{activeShelf?.coordinate}</span>
            </div>
            <div>
              <span className="text-zinc-500 uppercase block">Total On Shelf</span>
              <span className="font-bold text-emerald-400 tabular-nums">{activeShelf?.totalItems} units</span>
            </div>
            <div>
              <span className="text-zinc-500 uppercase block">Max Capacity</span>
              <span className="font-bold text-zinc-300 tabular-nums">{activeShelf?.max_unit_capacity} units</span>
            </div>
          </div>

          {/* Current Variants on this Shelf */}
          <div className="space-y-2">
            <span className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
              Stocked Garment Variants ({activeShelf?.items.length || 0})
            </span>

            <div className="border border-chrome-800 divide-y divide-chrome-800 max-h-56 overflow-y-auto bg-chrome-950">
              {activeShelf?.items.map((item) => {
                const isSelected = selectedVariantId === item.variant_id
                return (
                  <div
                    key={item.id}
                    onClick={() => setSelectedVariantId(item.variant_id)}
                    className={`p-2.5 flex items-center justify-between cursor-pointer transition-colors ${
                      isSelected ? 'bg-chrome-850 border-l-2 border-emerald-500' : 'hover:bg-chrome-900'
                    }`}
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-zinc-200 text-xs">
                          {item.variant?.sku || 'Garment SKU'}
                        </span>
                        <span className="px-1 text-3xs font-mono uppercase bg-chrome-800 text-zinc-400 border border-chrome-750">
                          Size {item.variant?.size || 'Standard'}
                        </span>
                      </div>
                      <span className="text-3xs text-zinc-500 font-mono tabular-nums">
                        ID: {item.variant_id}
                      </span>
                    </div>

                    <div className="text-right">
                      <span className="text-xs font-bold text-emerald-400 tabular-nums">
                        {item.quantity} units
                      </span>
                      {isSelected && (
                        <span className="text-3xs text-zinc-400 block">Selected for Move</span>
                      )}
                    </div>
                  </div>
                )
              })}

              {(!activeShelf?.items || activeShelf.items.length === 0) && (
                <div className="p-6 text-center text-xs text-zinc-500">
                  This shelf bin has zero units. Stock can be received into it via Goods Receipt (GRN) or inter-shelf relocation.
                </div>
              )}
            </div>
          </div>

          {/* Relocation Form */}
          {activeShelf && activeShelf.items.length > 0 && (
            <form onSubmit={handleExecuteRelocation} className="space-y-3 pt-3 border-t border-chrome-800">
              <span className="text-2xs uppercase tracking-wider text-zinc-300 font-semibold block flex items-center gap-1.5">
                <ArrowRightLeft className="w-3.5 h-3.5 text-amber-400" />
                Relocate Stock to Another Shelf
              </span>

              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
                    Destination Shelf *
                  </label>
                  <select
                    value={destShelfId}
                    onChange={(e) => setDestShelfId(e.target.value)}
                    required
                    className="w-full bg-chrome-950 border border-chrome-800 px-2 py-1.5 text-xs text-zinc-100 focus:border-zinc-400 focus:outline-none"
                  >
                    <option value="">Select destination shelf...</option>
                    {shelves
                      .filter((s) => s.id !== activeShelf.id)
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.coordinate} ({s.totalItems}/{s.max_unit_capacity} units)
                        </option>
                      ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
                    Quantity to Relocate *
                  </label>
                  <input
                    type="number"
                    min="1"
                    max={activeShelf.items.find((it) => it.variant_id === selectedVariantId)?.quantity || 1}
                    value={moveQuantity}
                    onChange={(e) => setMoveQuantity(e.target.value)}
                    required
                    className="w-full bg-chrome-950 border border-chrome-800 px-3 py-1.5 text-xs text-zinc-100 focus:border-zinc-400 focus:outline-none tabular-nums"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-2xs uppercase tracking-wider text-zinc-400 font-semibold block">
                  Relocation Audit Reason
                </label>
                <select
                  value={moveReason}
                  onChange={(e) => setMoveReason(e.target.value)}
                  className="w-full bg-chrome-950 border border-chrome-800 px-3 py-1.5 text-xs text-zinc-100 focus:border-zinc-400 focus:outline-none"
                >
                  <option value="reorganization">Warehouse Reorganization / Consolidation</option>
                  <option value="replenishment_to_floor">Replenishment to Sales Floor (FLR)</option>
                  <option value="quarantine_damaged">Move Damaged to Quarantine (QRN)</option>
                  <option value="cycle_count_adjustment">Cycle Count Audit Adjustment</option>
                </select>
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <Button
                  type="button"
                  variant="terminal"
                  size="sm"
                  onClick={() => setRelocateDrawerOpen(false)}
                >
                  Close
                </Button>
                <Button
                  type="submit"
                  variant="default"
                  size="sm"
                  isLoading={isRelocating}
                  disabled={!selectedVariantId || !destShelfId}
                  className="bg-zinc-100 hover:bg-white text-zinc-950 font-semibold rounded-none"
                >
                  Execute Relocation
                </Button>
              </div>
            </form>
          )}
        </div>
      </SlideOverDrawer>

      {/* DRAWER 4: Blind Cycle Count Workbench */}
      <SlideOverDrawer
        isOpen={cycleCountDrawerOpen}
        onClose={() => setCycleCountDrawerOpen(false)}
        title="Blind Cycle Count & Variance Reconciliation"
        description="Expected system quantities stay hidden during blind counting until physical counts are submitted."
        width="max-w-2xl"
      >
        <div className="space-y-4 text-xs">
          {cycleError && (
            <div className="p-3 bg-rose-950/40 border border-rose-800/60 text-rose-300 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{cycleError}</span>
            </div>
          )}
          {cycleSuccess && (
            <div className="p-3 bg-emerald-950/40 border border-emerald-800/60 text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{cycleSuccess}</span>
            </div>
          )}

          {/* Create Session Form */}
          <form onSubmit={handleStartCycleCount} className="p-3 bg-chrome-950 border border-chrome-800 space-y-2.5">
            <div className="text-2xs uppercase tracking-wider text-zinc-300 font-semibold">
              Start New Cycle Count Session
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
              <select
                value={newCountType}
                onChange={(e) => setNewCountType(e.target.value as CycleCountType)}
                className="bg-chrome-900 border border-chrome-750 px-2 py-1.5 text-2xs text-zinc-100"
              >
                <option value="blind_bin">Blind Bin Count</option>
                <option value="zone_sweep">Zone Sweep</option>
                <option value="abc_scheduled">ABC Scheduled</option>
                <option value="discrepancy_recount">Discrepancy Recount</option>
              </select>
              <select
                value={newCountZone}
                onChange={(e) => setNewCountZone(e.target.value)}
                className="bg-chrome-900 border border-chrome-750 px-2 py-1.5 text-2xs text-zinc-100"
              >
                <option value="">All Hub Zones</option>
                {zones.map((z) => (
                  <option key={z.id} value={z.code}>
                    {z.code} — {z.name}
                  </option>
                ))}
              </select>
              <label className="flex items-center gap-1.5 px-2 py-1.5 bg-chrome-900 border border-chrome-750 text-2xs text-zinc-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newCountBlind}
                  onChange={(e) => setNewCountBlind(e.target.checked)}
                />
                <span>Blind Mode</span>
              </label>
              <Button
                type="submit"
                size="sm"
                isLoading={isCycleBusy}
                className="bg-cyan-500 hover:bg-cyan-400 text-zinc-950 font-semibold rounded-none"
              >
                Start Count
              </Button>
            </div>
            <input
              type="text"
              value={newCountNotes}
              onChange={(e) => setNewCountNotes(e.target.value)}
              placeholder="Optional audit remarks (e.g. Pre-weekend audit Aisle A)..."
              className="w-full bg-chrome-900 border border-chrome-800 px-2.5 py-1 text-2xs text-zinc-200"
            />
          </form>

          {/* Session Pills */}
          {cycleSessions.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {cycleSessions.map((sess) => (
                <button
                  key={sess.id}
                  type="button"
                  onClick={() => setActiveCycleSessionId(sess.id)}
                  className={`px-2 py-1 border text-3xs flex items-center gap-1.5 ${
                    activeCycleSession?.id === sess.id
                      ? 'bg-cyan-950/50 border-cyan-500 text-cyan-200 font-bold'
                      : 'bg-chrome-950 border-chrome-800 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <span>{sess.count_number}</span>
                  <span className="uppercase px-1 bg-chrome-900 border border-chrome-750 text-[9px]">
                    {sess.status.replace('_', ' ')}
                  </span>
                </button>
              ))}
            </div>
          )}

          {/* Active Session Count / Approval Table */}
          {activeCycleSession ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-2xs bg-chrome-950 border border-chrome-800 p-2.5">
                <div>
                  <span className="font-bold text-zinc-100">{activeCycleSession.count_number}</span>
                  <span className="text-zinc-400 ml-2 uppercase">
                    {activeCycleSession.count_type.replace('_', ' ')} &bull;{' '}
                    {activeCycleSession.blind_mode ? 'Blind Mode Active' : 'Open Expected'}
                  </span>
                </div>
                <span className="uppercase px-2 py-0.5 bg-chrome-900 border border-chrome-700 text-cyan-300 text-3xs font-semibold">
                  {activeCycleSession.status.replace('_', ' ')}
                </span>
              </div>

              <div className="border border-chrome-800 bg-chrome-950 overflow-x-auto max-h-72 overflow-y-auto">
                <table className="w-full text-left text-2xs border-collapse">
                  <thead>
                    <tr className="border-b border-chrome-800 bg-chrome-900 text-3xs uppercase text-zinc-400">
                      <th className="py-2 px-2.5">Bin</th>
                      <th className="py-2 px-2.5">SKU / Size</th>
                      <th className="py-2 px-2.5 text-right">Expected</th>
                      <th className="py-2 px-2.5 text-right">Counted</th>
                      <th className="py-2 px-2.5 text-right">Variance</th>
                      <th className="py-2 px-2.5 text-right">Status / Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-chrome-850">
                    {(activeCycleSession.lines || []).map((ln) => {
                      const canEditCount =
                        activeCycleSession.status === 'open' || activeCycleSession.status === 'in_progress'
                      const isPendingApproval = activeCycleSession.status === 'pending_approval'
                      const hasVar = (ln.variance_qty ?? 0) !== 0
                      return (
                        <tr key={ln.id}>
                          <td className="py-2 px-2.5 font-semibold text-zinc-200">
                            {ln.shelf?.coordinate || ln.shelf_id.slice(0, 8)}
                          </td>
                          <td className="py-2 px-2.5">
                            <span className="text-zinc-100 block">{ln.variant?.sku || ln.variant_id.slice(0, 8)}</span>
                            <span className="text-3xs text-zinc-500">
                              {ln.variant?.product?.title || ''} ({ln.variant?.size || 'OS'})
                            </span>
                          </td>
                          <td className="py-2 px-2.5 text-right tabular-nums text-zinc-400">
                            {ln.expected_qty === null ? (
                              <span className="text-3xs italic text-zinc-500">Blind</span>
                            ) : (
                              ln.expected_qty
                            )}
                          </td>
                          <td className="py-2 px-2.5 text-right">
                            {canEditCount ? (
                              <input
                                type="number"
                                min="0"
                                value={countInputs[ln.id] ?? ''}
                                onChange={(e) =>
                                  setCountInputs((prev) => ({ ...prev, [ln.id]: e.target.value }))
                                }
                                placeholder="Qty..."
                                className="w-20 bg-chrome-900 border border-chrome-750 px-2 py-1 text-right text-zinc-100 tabular-nums"
                              />
                            ) : (
                              <span className="tabular-nums text-zinc-200">{ln.counted_qty ?? '-'}</span>
                            )}
                          </td>
                          <td className="py-2 px-2.5 text-right tabular-nums font-bold">
                            {ln.variance_qty === null ? (
                              <span className="text-zinc-600">—</span>
                            ) : (
                              <span
                                className={
                                  ln.variance_qty === 0
                                    ? 'text-emerald-400'
                                    : ln.variance_qty < 0
                                      ? 'text-rose-400'
                                      : 'text-amber-400'
                                }
                              >
                                {ln.variance_qty > 0 ? `+${ln.variance_qty}` : ln.variance_qty}
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-2.5 text-right">
                            {isPendingApproval && hasVar ? (
                              <button
                                type="button"
                                disabled={isCycleBusy}
                                onClick={() =>
                                  handleApproveOrRecountSession([
                                    { lineId: ln.id, decision: 'recount' },
                                  ])
                                }
                                className="px-2 py-0.5 text-3xs bg-amber-950/50 border border-amber-700/70 text-amber-300 hover:bg-amber-900/50"
                              >
                                Request Recount
                              </button>
                            ) : (
                              <span className="text-3xs uppercase text-zinc-400">
                                {ln.resolution.replace('_', ' ')}
                              </span>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                    {(activeCycleSession.lines || []).length === 0 && (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-zinc-500">
                          No stocked bins matched this cycle count session.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {(activeCycleSession.status === 'open' || activeCycleSession.status === 'in_progress') &&
                (activeCycleSession.lines || []).length > 0 && (
                  <div className="flex justify-end">
                    <Button
                      type="button"
                      size="sm"
                      isLoading={isCycleBusy}
                      onClick={handleSubmitCycleCounts}
                      className="bg-cyan-500 hover:bg-cyan-400 text-zinc-950 font-bold rounded-none"
                    >
                      Submit Physical Counts
                    </Button>
                  </div>
                )}

              {activeCycleSession.status === 'pending_approval' && (
                <div className="flex justify-end gap-2">
                  <Button
                    type="button"
                    size="sm"
                    isLoading={isCycleBusy}
                    onClick={() => handleApproveOrRecountSession()}
                    className="bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-bold rounded-none"
                  >
                    Approve &amp; Post Ledger Adjustment
                  </Button>
                </div>
              )}
            </div>
          ) : (
            <div className="p-6 text-center text-zinc-500 bg-chrome-950 border border-chrome-800">
              No cycle count sessions recorded yet for this hub.
            </div>
          )}
        </div>
      </SlideOverDrawer>

      {/* DRAWER 3: Thermal Shelf Label Modal */}
      {printLabelShelf && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-chrome-900 border border-chrome-800 p-4 shadow-2xl font-mono text-xs space-y-4">
            <div className="flex items-center justify-between border-b border-chrome-800 pb-2">
              <span className="font-semibold text-zinc-200 flex items-center gap-2">
                <Printer className="w-4 h-4 text-emerald-400" />
                Print 75 x 50 mm Shelf Label
              </span>
              <button
                onClick={() => setPrintLabelShelf(null)}
                className="text-zinc-500 hover:text-zinc-200"
              >
                ✕
              </button>
            </div>

            {/* Print Label Container */}
            <div className="p-4 bg-white text-black border border-zinc-300 font-mono space-y-2 select-none shadow-inner">
              <div className="flex justify-between items-center text-[10px] border-b border-black pb-1">
                <span className="font-bold">{location?.code} WMS</span>
                <span className="uppercase font-semibold">BARCODE READY</span>
              </div>
              <div className="text-center py-2">
                <span className="text-2xl font-black tracking-widest block">
                  {printLabelShelf.coordinate}
                </span>
                <span className="text-[10px] text-zinc-700">
                  STANDARD WMS SYMBOLOGY
                </span>
              </div>
              <div className="flex justify-center py-1 bg-white">
                <Barcode value={printLabelShelf.coordinate} height={40} width={2} displayValue={false} />
              </div>
              <div className="flex justify-between items-center text-[9px] pt-1 border-t border-zinc-300">
                <span>MAX CAP: {printLabelShelf.max_unit_capacity} UNITS</span>
                <span>ATELIER OMNICHANNEL</span>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button
                variant="terminal"
                size="sm"
                onClick={() => setPrintLabelShelf(null)}
              >
                Cancel
              </Button>
              <Button
                variant="default"
                size="sm"
                onClick={() => window.print()}
                className="bg-zinc-100 hover:bg-white text-zinc-950 font-semibold rounded-none flex items-center gap-1.5"
              >
                <Printer className="w-3.5 h-3.5" /> Send to Zebra / TSC Printer
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
