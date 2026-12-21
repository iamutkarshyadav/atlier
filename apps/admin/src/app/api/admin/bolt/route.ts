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

const patchBoltSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('pincode'),
    id: uuidSchema,
    pincode: z.string().regex(/^\d{6}$/, 'PIN code must be exactly 6 digits').optional(),
    city: z.string().trim().min(1).max(120).optional(),
    state: z.string().trim().min(1).max(120).optional(),
    hub_location_id: uuidSchema.nullable().optional(),
    max_daily_orders: z.number().int().min(1).max(5000).optional(),
    is_active: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal('timeslot'),
    id: uuidSchema,
    label: z.string().trim().min(1).max(120).optional(),
    slot_start: z.string().trim().min(4).max(16).optional(),
    slot_end: z.string().trim().min(4).max(16).optional(),
    cutoff_time: z.string().trim().min(4).max(16).optional(),
    max_daily_capacity: z.number().int().min(1).max(1000).optional(),
    is_active: z.boolean().optional(),
  }),
])

const deleteBoltSchema = z.object({
  kind: z.enum(['pincode', 'timeslot']),
  id: uuidSchema,
})

export async function GET() {
  const auth = await requireAdminStaff()
  if (!auth.ok) return auth.response

  try {
    const supabase = createServiceRoleClient()
    const [pincodes, timeslots, locations, sessionsRes, couriersRes] = await Promise.all([
      getBoltPincodes(supabase),
      getBoltTimeslots(supabase),
      getLocations(supabase),
      supabase
        .from('orders')
        .select(
          'id, order_number, status, try_on_status, delivery_partner_id, total, shipping_address, created_at, dispatched_at, order_items(id, quantity, is_kept, try_on_decision, product:products(title))'
        )
        .eq('delivery_mode', 'try_on')
        .order('created_at', { ascending: false })
        .limit(100),
      supabase
        .from('users')
        .select('id, name, email, phone, role'),
    ])

    const courierById = new Map<string, { id: string; name: string; email: string | null; phone: string | null }>()
    for (const c of couriersRes.data || []) {
      const r = String((c as any).role || '').toLowerCase()
      if (r === 'delivery_partner' || r === 'delivery') {
        courierById.set(c.id, { id: c.id, name: c.name, email: c.email, phone: c.phone })
      }
    }

    const nowMs = Date.now()
    const liveSessions = (sessionsRes.data || []).map((ord: any) => {
      const items = Array.isArray(ord.order_items) ? ord.order_items : []
      const keptCount = items.filter((i: any) => i.try_on_decision === 'kept' || i.is_kept === true).length
      const rejectedCount = items.filter((i: any) => i.try_on_decision === 'rejected' || i.is_kept === false).length
      const pendingCount = Math.max(0, items.length - keptCount - rejectedCount)
      const anchorIso = ord.dispatched_at || ord.created_at
      const anchorMs = anchorIso ? new Date(anchorIso).getTime() : nowMs
      const deadlineMs = anchorMs + 45 * 60 * 1000
      const isClosed = ord.status === 'delivered' || ord.status === 'cancelled' || ord.try_on_status === 'reconciled'
      const remainingMinutes = Math.round((deadlineMs - nowMs) / 60000)

      return {
        id: ord.id,
        order_number: ord.order_number || `ORD-${ord.id.slice(0, 8).toUpperCase()}`,
        status: ord.status,
        try_on_status: ord.try_on_status || 'pending',
        total: Number(ord.total || 0),
        shipping_address: ord.shipping_address || '',
        created_at: ord.created_at,
        dispatched_at: ord.dispatched_at,
        courier: ord.delivery_partner_id ? courierById.get(ord.delivery_partner_id) || null : null,
        itemCount: items.length,
        keptCount,
        rejectedCount,
        pendingCount,
        remainingMinutes,
        slaBreached: !isClosed && remainingMinutes < 0,
        isClosed,
      }
    })

    return NextResponse.json({ success: true, pincodes, timeslots, locations, liveSessions })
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
  const { kind, id, ...updates } = parsed.data
  const res =
    kind === 'pincode'
      ? await updateBoltPincode(supabase, id, updates as any)
      : await updateBoltTimeslot(supabase, id, updates as any)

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
