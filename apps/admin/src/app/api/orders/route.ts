import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import {
  getAllOrders,
  createOrderWithItems,
  updateOrderStatus,
  assignOrderCourier,
  type OrderStatus,
} from '@repo/supabase/utils'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { handleOrderCancellationTaxHook } from '@/lib/gstOutwardHooks'
import { parseJsonBody, uuidSchema } from '@/lib/validation'

export const dynamic = 'force-dynamic'
export const revalidate = 0

const createOrderSchema = z.object({
  orderData: z.record(z.string(), z.unknown()),
  items: z.array(z.record(z.string(), z.unknown())).min(1, 'At least one order item is required'),
})

const patchOrderSchema = z
  .object({
    orderId: uuidSchema,
    status: z
      .enum(['pending', 'processing', 'out_for_delivery', 'delivered', 'cancelled'])
      .optional(),
    courierId: z.union([uuidSchema, z.literal('unassigned'), z.null()]).optional(),
    deliveryNotes: z.string().trim().max(1000).nullable().optional(),
  })
  .refine((d) => d.status !== undefined || d.courierId !== undefined, {
    message: 'Either status or courierId must be provided',
  })

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const { searchParams } = new URL(req.url)
    const rawLimit = parseInt(searchParams.get('limit') || '250', 10)
    const rawOffset = parseInt(searchParams.get('offset') || '0', 10)
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 1000) : 250
    const offset = Number.isFinite(rawOffset) ? Math.max(rawOffset, 0) : 0

    const adminClient = createServiceRoleClient()
    const orders = (await getAllOrders(adminClient, { limit, offset })) as any[]

    return NextResponse.json({ success: true, orders })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to fetch orders' },
      { status: 500 }
    )
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, createOrderSchema)
    if (!parsed.ok) return parsed.response

    const { orderData, items } = parsed.data

    const adminClient = createServiceRoleClient()
    const result = await createOrderWithItems(adminClient, orderData as any, items as any)

    if (!result.data) {
      return NextResponse.json(
        { error: result.error || 'Could not place order' },
        { status: 422 }
      )
    }

    return NextResponse.json({
      success: true,
      order: result.data,
      orderNumber: result.data.order_number,
      invoiceNumber: result.data.invoice_number,
      trackingBarcode: result.data.tracking_barcode,
      total: result.data.total,
    })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Internal order creation failure' },
      { status: 500 }
    )
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, patchOrderSchema)
    if (!parsed.ok) return parsed.response

    const { orderId, status, courierId, deliveryNotes } = parsed.data

    // Elevated service role client bypasses RLS and guarantees update persists in PostgreSQL
    const adminClient = createServiceRoleClient()

    if (courierId !== undefined) {
      const res = await assignOrderCourier(
        adminClient,
        orderId,
        courierId === 'unassigned' ? null : courierId
      )
      if (!res.success) {
        return NextResponse.json(
          { error: res.error || 'Failed to assign courier' },
          { status: 400 }
        )
      }
    }

    if (status !== undefined) {
      const res = await updateOrderStatus(
        adminClient,
        orderId,
        status as OrderStatus,
        deliveryNotes ?? undefined
      )
      if (!res.success) {
        return NextResponse.json(
          { error: res.error || 'Failed to update order status' },
          { status: 400 }
        )
      }

      // Fix #5: Non-blocking tax hook AFTER cancellation/restock is committed
      if (status === 'cancelled') {
        await handleOrderCancellationTaxHook(adminClient as any, {
          orderId,
          userId: auth.staff.userId,
          reason: deliveryNotes || 'Order cancelled via admin OMS',
        })
      }
    }

    // Retrieve updated order to return authoritative state
    const { data: updatedOrder } = await adminClient
      .from('orders')
      .select('*, order_items(*, product:products(id, title, image_url, price, material))')
      .eq('id', orderId)
      .single()

    return NextResponse.json({ success: true, orderId, order: updatedOrder })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Update failed' },
      { status: 500 }
    )
  }
}
