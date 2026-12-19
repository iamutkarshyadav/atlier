import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { adjustVariantStockOnShelf } from '@repo/supabase/utils'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { withIdempotency } from '@/lib/idempotency'
import { triggerStorefrontRevalidation } from '@/lib/revalidate'
import { optionalUuidSchema, parseJsonBody, uuidSchema } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const adjustStockSchema = z.object({
  variantId: uuidSchema,
  delta: z.coerce
    .number()
    .int('Delta must be an integer')
    .refine((n) => n !== 0, 'Delta must be non-zero'),
  locationId: optionalUuidSchema,
  shelfId: optionalUuidSchema,
  notes: z.string().trim().max(500).optional().nullable(),
})

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, adjustStockSchema)
    if (!parsed.ok) return parsed.response

    const { variantId, delta, locationId, shelfId, notes } = parsed.data
    const adminClient = createServiceRoleClient()

    return withIdempotency(
      adminClient,
      req,
      '/api/admin/storefront-inventory/adjust',
      auth.staff.userId,
      async () => {
        const res = await adjustVariantStockOnShelf(adminClient, {
          variantId,
          delta,
          locationId: locationId || null,
          shelfId: shelfId || null,
          operatorId: auth.staff.userId || null,
          notes: notes || 'Storefront Inventory cycle count adjustment',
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
      }
    )
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Inventory adjustment error' },
      { status: 500 }
    )
  }
}
