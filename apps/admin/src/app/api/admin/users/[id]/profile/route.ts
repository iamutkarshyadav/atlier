import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { requireAdminStaff } from '@/lib/adminAuth'
import { uuidSchema } from '@/lib/validation'

export const dynamic = 'force-dynamic'

export async function GET(
  _req: NextRequest,
  context: { params: { id: string } }
) {
  try {
    const auth = await requireAdminStaff({
      allowedRoles: ['admin', 'warehouse_manager', 'store_manager'],
    })
    if (!auth.ok) return auth.response

    const parsedId = uuidSchema.safeParse(context.params?.id)
    if (!parsedId.success) {
      return NextResponse.json({ error: 'Invalid user ID' }, { status: 400 })
    }
    const userId = parsedId.data
    const supabase = createServiceRoleClient()

    const [userRes, addressesRes, ordersRes, returnsRes] = await Promise.all([
      supabase
        .from('users')
        .select('id, email, name, role, phone, created_at, updated_at')
        .eq('id', userId)
        .maybeSingle(),
      (supabase as any)
        .from('user_addresses')
        .select('*')
        .eq('user_id', userId)
        .limit(10),
      supabase
        .from('orders')
        .select(
          'id, order_number, status, delivery_mode, try_on_status, total, created_at, shipping_address, order_items(id, quantity, is_kept, try_on_decision)'
        )
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(50),
      (supabase as any)
        .from('return_requests')
        .select('id, order_id, status, reason, created_at')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(20),
    ])

    if (!userRes.data) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 })
    }

    // Fallback to legacy `addresses` table if `user_addresses` returned empty/errored
    let addresses: any[] = Array.isArray(addressesRes?.data) ? addressesRes.data : []
    if (addresses.length === 0) {
      const legacy = await (supabase as any)
        .from('addresses')
        .select('*')
        .eq('user_id', userId)
        .limit(10)
      if (Array.isArray(legacy?.data)) addresses = legacy.data
    }

    const orders = (ordersRes.data || []) as any[]
    const returns = Array.isArray(returnsRes?.data) ? returnsRes.data : []

    const realizedOrders = orders.filter((o) => o.status !== 'cancelled')
    const ltv = Math.round(realizedOrders.reduce((s, o) => s + Number(o.total || 0), 0) * 100) / 100
    const avgOrderValue = realizedOrders.length > 0 ? Math.round(ltv / realizedOrders.length) : 0

    let boltKept = 0
    let boltDecided = 0
    for (const o of orders) {
      if (o.delivery_mode !== 'try_on') continue
      for (const it of o.order_items || []) {
        if (it.try_on_decision === 'kept' || it.is_kept === true) {
          boltKept += 1
          boltDecided += 1
        } else if (it.try_on_decision === 'rejected' || it.is_kept === false) {
          boltDecided += 1
        }
      }
    }
    const boltKeepRate = boltDecided > 0 ? Math.round((boltKept / boltDecided) * 100) : null

    return NextResponse.json({
      success: true,
      user: userRes.data,
      addresses,
      orders,
      returns,
      stats: {
        totalOrders: orders.length,
        realizedOrders: realizedOrders.length,
        returnCount: returns.length,
        ltv,
        avgOrderValue,
        boltKeepRate,
        boltKept,
        boltDecided,
      },
    })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to load customer 360 profile' },
      { status: 500 }
    )
  }
}
