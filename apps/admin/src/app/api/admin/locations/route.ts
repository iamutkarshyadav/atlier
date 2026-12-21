import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { getLocations, getLocationZones, getLocationShelves } from '@repo/supabase/utils'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { parseJsonBody, UUID_REGEX } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const createLocationSchema = z.object({
  code: z.string().trim().min(2, 'Location code is required').max(20),
  name: z.string().trim().min(2, 'Location name is required').max(200),
  type: z.enum(['warehouse', 'boutique', 'quarantine']).default('boutique'),
  gstin: z.string().trim().min(1).max(15).default('29AAAAA0000A1Z5'),
  state_code: z.string().trim().min(1).max(5).default('29'),
  address_line1: z.string().trim().min(1, 'Address line 1 is required').max(300),
  address_line2: z.string().trim().max(300).optional().nullable(),
  city: z.string().trim().min(1, 'City is required').max(100),
  state: z.string().trim().min(1, 'State is required').max(100),
  pincode: z.string().trim().min(4, 'Pincode is required').max(10),
  phone: z.string().trim().min(5).max(20).default('+91 80 4000 0000'),
  email: z.string().trim().email().max(100).optional().nullable(),
  is_active: z.boolean().optional().default(true),
  online_fulfillment_priority: z.coerce.number().int().min(0).max(10000).optional().default(100),
  online_safety_buffer: z.coerce.number().int().min(0).max(1000).optional().default(1),
})

const updateLocationSchema = z.object({
  id: z.string().regex(UUID_REGEX, 'Valid location ID is required'),
  code: z.string().trim().min(2).max(20).optional(),
  name: z.string().trim().min(2).max(200).optional(),
  type: z.enum(['warehouse', 'boutique', 'quarantine']).optional(),
  gstin: z.string().trim().min(1).max(15).optional(),
  state_code: z.string().trim().min(1).max(5).optional(),
  address_line1: z.string().trim().min(1).max(300).optional(),
  address_line2: z.string().trim().max(300).optional().nullable(),
  city: z.string().trim().min(1).max(100).optional(),
  state: z.string().trim().min(1).max(100).optional(),
  pincode: z.string().trim().min(4).max(10).optional(),
  phone: z.string().trim().min(5).max(20).optional(),
  email: z.string().trim().email().max(100).optional().nullable(),
  is_active: z.boolean().optional(),
  online_fulfillment_priority: z.coerce.number().int().min(0).max(10000).optional(),
  online_safety_buffer: z.coerce.number().int().min(0).max(1000).optional(),
})

export async function PATCH(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, updateLocationSchema)
    if (!parsed.ok) return parsed.response

    const { id, ...fields } = parsed.data
    const patch: Record<string, any> = {
      ...fields,
      updated_at: new Date().toISOString(),
    }

    const supabase = createServiceRoleClient()
    const { data, error } = await (supabase as any)
      .from('locations')
      .update(patch)
      .eq('id', id)
      .select('*')
      .single()

    if (error || !data) {
      return NextResponse.json({ error: error?.message || 'Location not found' }, { status: 400 })
    }

    return NextResponse.json({ success: true, location: data }, { status: 200 })
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to update location' }, { status: 500 })
  }
}

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const supabase = createServiceRoleClient()
    const { searchParams } = new URL(req.url)
    const locationId = searchParams.get('id')

    if (locationId) {
      if (!UUID_REGEX.test(locationId)) {
        return NextResponse.json({ error: 'Invalid location ID' }, { status: 400 })
      }
      const { data: loc, error: locErr } = await supabase
        .from('locations')
        .select('*')
        .eq('id', locationId)
        .maybeSingle()

      if (locErr || !loc) {
        return NextResponse.json({ error: locErr?.message || 'Location not found' }, { status: 404 })
      }
      const [zones, shelves] = await Promise.all([
        getLocationZones(supabase, locationId),
        getLocationShelves(supabase, locationId),
      ])
      return NextResponse.json({ success: true, location: loc, zones, shelves }, { status: 200 })
    }

    const shelfQuery = searchParams.get('shelf')?.trim().toUpperCase() || ''
    const locations = await getLocations(supabase)
    const locationIds = locations.map((l) => l.id)

    const [{ data: allZones }, { data: allShelves }] = locationIds.length > 0
      ? await Promise.all([
          supabase.from('location_zones').select('id, location_id').in('location_id', locationIds),
          supabase
            .from('shelves')
            .select('id, location_id, coordinate, barcode')
            .in('location_id', locationIds)
            .eq('is_active', true),
        ])
      : [{ data: [] as any[] }, { data: [] as any[] }]

    const zoneCounts = new Map<string, number>()
    for (const z of allZones || []) {
      zoneCounts.set(z.location_id, (zoneCounts.get(z.location_id) || 0) + 1)
    }
    const shelfCounts = new Map<string, number>()
    const matchedShelfByLoc = new Map<string, { id: string; coordinate: string }>()
    for (const s of allShelves || []) {
      shelfCounts.set(s.location_id, (shelfCounts.get(s.location_id) || 0) + 1)
      if (
        shelfQuery &&
        !matchedShelfByLoc.has(s.location_id) &&
        (String(s.coordinate || '').toUpperCase() === shelfQuery ||
          String(s.barcode || '').toUpperCase() === shelfQuery ||
          String(s.barcode || '').toUpperCase() === `LOC-${shelfQuery}`)
      ) {
        matchedShelfByLoc.set(s.location_id, { id: s.id, coordinate: s.coordinate })
      }
    }

    const detailed = locations.map((loc) => {
      const matched = matchedShelfByLoc.get(loc.id)
      return {
        ...loc,
        zoneCount: zoneCounts.get(loc.id) || 0,
        shelfCount: shelfCounts.get(loc.id) || 0,
        ...(matched
          ? { matchingShelfId: matched.id, matchingShelfCoordinate: matched.coordinate }
          : {}),
      }
    })
    return NextResponse.json({ success: true, locations: detailed }, { status: 200 })
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to list locations' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, createLocationSchema)
    if (!parsed.ok) return parsed.response

    const supabase = createServiceRoleClient()
    const payload = parsed.data

    const { data: newLoc, error: locErr } = await supabase
      .from('locations')
      .insert({
        ...payload,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .select()
      .maybeSingle()

    if (locErr || !newLoc) {
      return NextResponse.json({ error: locErr?.message || 'Failed to insert location' }, { status: 400 })
    }

    const DEFAULT_ZONES = [
      { code: 'RCV', name: 'Receiving Dock', type: 'receiving_dock' as const },
      { code: 'BLK', name: 'Bulk Storage', type: 'bulk_storage' as const },
      { code: 'FLR', name: 'Sales Floor', type: 'sales_floor' as const },
      { code: 'QRN', name: 'Quarantine & Returns', type: 'fitting_room_quarantine' as const },
      { code: 'BCK', name: 'Backroom Reserve', type: 'backroom_stock' as const },
    ]

    const zoneInserts = DEFAULT_ZONES.map((z) => ({
      location_id: newLoc.id,
      code: z.code,
      name: z.name,
      type: z.type,
      zone_type: z.type,
      is_active: true,
      created_at: new Date().toISOString(),
    }))

    const { error: zonesErr } = await supabase.from('location_zones').insert(zoneInserts as any)
    if (zonesErr) {
      console.error('[locations] Failed to auto-provision default zones:', zonesErr)
      return NextResponse.json(
        {
          success: true,
          location: newLoc,
          warning: `Location created, but default zones failed to provision: ${zonesErr.message}`,
        },
        { status: 201 }
      )
    }

    return NextResponse.json({ success: true, location: newLoc }, { status: 201 })
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to create location' }, { status: 500 })
  }
}
