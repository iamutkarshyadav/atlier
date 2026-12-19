'use client'

import React, { createContext, useContext, useState, useEffect, useCallback } from 'react'
import { createBrowserClient } from '@repo/supabase/browser'
import { getLocations, type StoreLocation, type PosSession } from '@repo/supabase/utils'

interface LocationContextType {
  locations: StoreLocation[]
  activeLocation: 'ALL' | StoreLocation
  /** Explicit selected hub UUID, or undefined when 'ALL' aggregate view is active. */
  activeLocationId?: string
  /** Selected hub UUID if active, otherwise first operational location UUID for single-hub forms. */
  defaultLocationId?: string
  activeLocationCode: string
  activeLocationName: string
  activePosSession: PosSession | null
  isLoading: boolean
  locationError: string | null
  setActiveLocation: (location: 'ALL' | StoreLocation) => void
  setActivePosSession: (session: PosSession | null) => void
  refreshLocations: () => Promise<void>
}

const LocationContext = createContext<LocationContextType | undefined>(undefined)

const STORAGE_KEY_LOCATION = 'atelier_erp_active_location_id'
const STORAGE_KEY_SESSION = 'atelier_erp_pos_session'

export function LocationProvider({ children }: { children: React.ReactNode }) {
  const [locations, setLocations] = useState<StoreLocation[]>([])
  const [activeLocation, setActiveLocationState] = useState<'ALL' | StoreLocation>('ALL')
  const [activePosSession, setActivePosSessionState] = useState<PosSession | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [locationError, setLocationError] = useState<string | null>(null)

  const refreshLocations = useCallback(async () => {
    setLocationError(null)
    try {
      const res = await fetch('/api/admin/locations', { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null)

      if (res?.success && Array.isArray(res.locations)) {
        setLocations(res.locations)
        return
      }

      const supabase = createBrowserClient()
      const data = await getLocations(supabase)
      setLocations(Array.isArray(data) ? data : [])
    } catch (err: any) {
      setLocations([])
      setLocationError(err?.message || 'Failed to load operational locations')
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    refreshLocations()
  }, [refreshLocations])

  // Restore persisted selections from localStorage
  useEffect(() => {
    if (typeof window === 'undefined') return

    try {
      const savedLocId = localStorage.getItem(STORAGE_KEY_LOCATION)
      if (savedLocId && savedLocId !== 'ALL') {
        const found = locations.find((l) => l.id === savedLocId || l.code === savedLocId)
        if (found) {
          setActiveLocationState(found)
        }
      } else if (savedLocId === 'ALL') {
        setActiveLocationState('ALL')
      }

      const savedSession = localStorage.getItem(STORAGE_KEY_SESSION)
      if (savedSession) {
        setActivePosSessionState(JSON.parse(savedSession))
      }
    } catch {
      // Ignore localStorage parse errors
    }
  }, [locations])

  const setActiveLocation = useCallback((loc: 'ALL' | StoreLocation) => {
    setActiveLocationState(loc)
    if (typeof window !== 'undefined') {
      localStorage.setItem(STORAGE_KEY_LOCATION, loc === 'ALL' ? 'ALL' : loc.id)
    }
  }, [])

  const setActivePosSession = useCallback((session: PosSession | null) => {
    setActivePosSessionState(session)
    if (typeof window !== 'undefined') {
      if (session) {
        localStorage.setItem(STORAGE_KEY_SESSION, JSON.stringify(session))
      } else {
        localStorage.removeItem(STORAGE_KEY_SESSION)
      }
    }
  }, [])

  return (
    <LocationContext.Provider
      value={{
        locations,
        activeLocation,
        activeLocationId: activeLocation === 'ALL' ? undefined : activeLocation.id,
        defaultLocationId: activeLocation === 'ALL' ? locations[0]?.id : activeLocation.id,
        activeLocationCode: activeLocation === 'ALL' ? 'ALL' : activeLocation.code,
        activeLocationName: activeLocation === 'ALL' ? 'Global Aggregate ATP' : activeLocation.name,
        activePosSession,
        isLoading,
        locationError,
        setActiveLocation,
        setActivePosSession,
        refreshLocations,
      }}
    >
      {children}
    </LocationContext.Provider>
  )
}

export function useLocation() {
  const context = useContext(LocationContext)
  if (!context) {
    throw new Error('useLocation must be used within a LocationProvider')
  }
  return context
}
