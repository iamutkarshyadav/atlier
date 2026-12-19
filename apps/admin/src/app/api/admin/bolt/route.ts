import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import {
  getBoltPincodes,
  createBoltPincode,
  updateBoltPincode,
  deleteBoltPincode,
  getBoltTimeslots,
  createBoltTimeslot,
  updateBoltTimeslot,
  deleteBoltTimeslot,
  getLocations,
} from '@repo/supabase/utils'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { parseJsonBody, uuidSchema } from '@/lib/validation'
import { triggerStorefrontRevalidation } from '@/lib/revalidate'

export const dynamic = 'force-dynamic'

const BOLT_ROLES = ['admin', 'warehouse_manager', 'store_manager'] as const

const createBoltSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('pincode'),
    pincode: z.string().regex(/^\d{6}$/, 'PIN code must be exactly 6 digits'),
    city: z.string().trim().min(1).max(120),
    state: z.string().trim().min(1).max(120),
    hub_location_id: uuidSchema.nullable().optional(),
    max_daily_orders: z.number().int().min(1).max(5000).default(50),
    is_active: z.boolean().default(true),
  }),
  z.object({
    kind: z.literal('timeslot'),
    label: z.string().trim().min(1).max(120),
    slot_start: z.string().trim().min(4).max(16),
    slot_end: z.string().trim().min(4).max(16),
    cutoff_time: z.string().trim().min(4).max(16),
    max_daily_capacity: z.number().int().min(1).max(1000).default(15),
    is_active: z.boolean().default(true),
  }),
])

const patchBoltSchema = z.object({
  kind: z.enum(['pincode', 'timeslot']),
  id: uuidSchema,
  is_active: z.boolean(),
})

const deleteBoltSchema = z.object({
  kind: z.enum(['pincode', 'timeslot']),
  id: uuidSchema,
})

export async function GET() {
  const auth = await requireAdminStaff()
  if (!auth.ok) return auth.response

  try {
    const supabase = createServiceRoleClient()
    const [pincodes, timeslots, locations] = await Promise.all([
      getBoltPincodes(supabase),
      getBoltTimeslots(supabase),
      getLocations(supabase),
    ])
    return NextResponse.json({ success: true, pincodes, timeslots, locations })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to load Bolt configuration' },
      { status: 500 }
    )
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAdminStaff({ allowedRoles: BOLT_ROLES })
  if (!auth.ok) return auth.response

  const parsed = await parseJsonBody(req, createBoltSchema)
  if (!parsed.ok) return parsed.response

  const supabase = createServiceRoleClient()
  if (parsed.data.kind === 'pincode') {
    const { data, error } = await createBoltPincode(supabase, {
      pincode: parsed.data.pincode,
      city: parsed.data.city,
      state: parsed.data.state,
      hub_location_id: parsed.data.hub_location_id || null,
      max_daily_orders: parsed.data.max_daily_orders,
      is_active: parsed.data.is_active,
    })
    if (error) {
      return NextResponse.json({ success: false, error }, { status: 400 })
    }
    await triggerStorefrontRevalidation({ path: '/' })
    return NextResponse.json({ success: true, pincode: data }, { status: 201 })
  }

  const { data, error } = await createBoltTimeslot(supabase, {
    label: parsed.data.label,
    slot_start: parsed.data.slot_start,
    slot_end: parsed.data.slot_end,
    cutoff_time: parsed.data.cutoff_time,
    max_daily_capacity: parsed.data.max_daily_capacity,
    is_active: parsed.data.is_active,
  })
  if (error) {
    return NextResponse.json({ success: false, error }, { status: 400 })
  }
  await triggerStorefrontRevalidation({ path: '/' })
  return NextResponse.json({ success: true, timeslot: data }, { status: 201 })
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAdminStaff({ allowedRoles: BOLT_ROLES })
  if (!auth.ok) return auth.response

  const parsed = await parseJsonBody(req, patchBoltSchema)
  if (!parsed.ok) return parsed.response

  const supabase = createServiceRoleClient()
  const { kind, id, is_active } = parsed.data
  const res =
    kind === 'pincode'
      ? await updateBoltPincode(supabase, id, { is_active })
      : await updateBoltTimeslot(supabase, id, { is_active })

  if (!res.success) {
    return NextResponse.json({ success: false, error: res.error || 'Update failed' }, { status: 400 })
  }
  await triggerStorefrontRevalidation({ path: '/' })
  return NextResponse.json({ success: true })
}

export async function DELETE(req: NextRequest) {
  const auth = await requireAdminStaff({ allowedRoles: BOLT_ROLES })
  if (!auth.ok) return auth.response

  const parsed = await parseJsonBody(req, deleteBoltSchema)
  if (!parsed.ok) return parsed.response

  const supabase = createServiceRoleClient()
  const { kind, id } = parsed.data
  const res =
    kind === 'pincode'
      ? await deleteBoltPincode(supabase, id)
      : await deleteBoltTimeslot(supabase, id)

  if (!res.success) {
    return NextResponse.json({ success: false, error: res.error || 'Delete failed' }, { status: 400 })
  }
  await triggerStorefrontRevalidation({ path: '/' })
  return NextResponse.json({ success: true })
}
