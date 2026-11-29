import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { adjustVariantStockOnShelf } from '@repo/supabase/utils'
import { resolveAdminStaffContext } from '@/lib/adminAuth'
import { triggerStorefrontRevalidation } from '@/lib/revalidate'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  try {
    const auth = await resolveAdminStaffContext()
    if (!auth.authorized && process.env.NODE_ENV === 'production') {
      return NextResponse.json({ error: 'Unauthorized: Staff session required' }, { status: 401 })
    }

    const body = await req.json()
    const { variantId, delta, locationId, shelfId, notes } = body as {
      variantId: string
      delta: number
      locationId?: string | null
      shelfId?: string | null
      notes?: string | null
    }

    if (!variantId || typeof delta !== 'number' || !Number.isInteger(delta) || delta === 0) {
      return NextResponse.json(
        { error: 'variantId and non-zero integer delta are required' },
        { status: 400 }
      )
    }

    const adminClient = createServiceRoleClient()
    const res = await adjustVariantStockOnShelf(adminClient, {
      variantId,
      delta,
      locationId: locationId || null,
      shelfId: shelfId || null,
      operatorId: auth.userId || null,
      notes: notes || 'Inventory Matrix inline cycle count adjustment',
    })

    if (!res.success) {
      return NextResponse.json(
        { error: res.error || 'Failed to adjust shelf-backed stock' },
        { status: 422 }
      )
    }

    await Promise.all([
      triggerStorefrontRevalidation({ path: '/' }),
      triggerStorefrontRevalidation({ path: '/shop' }),
      res.productId
        ? triggerStorefrontRevalidation({ path: `/product/${res.productId}` })
        : Promise.resolve(),
    ])

    return NextResponse.json({
      success: true,
      newStock: res.newStock,
      newProductStock: res.newProductStock,
      productId: res.productId,
      shelfId: res.shelfId,
    })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Inventory adjustment error' },
      { status: 500 }
    )
  }
}
