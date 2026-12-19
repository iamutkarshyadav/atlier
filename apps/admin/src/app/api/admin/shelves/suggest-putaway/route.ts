import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { parseSearchParams, uuidSchema } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const suggestQuerySchema = z.object({
  locationId: uuidSchema,
  variantId: uuidSchema,
  quantity: z.coerce.number().int().positive().max(100000).optional().default(1),
})

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsed = parseSearchParams(req.url, suggestQuerySchema)
    if (!parsed.ok) return parsed.response

    const { locationId, variantId, quantity } = parsed.data
    const supabase = createServiceRoleClient()

    const { data, error } = await supabase.rpc('suggest_putaway_bin', {
      p_location_id: locationId,
      p_variant_id: variantId,
      p_quantity: quantity,
    })

    if (error) {
      return NextResponse.json(
        { success: false, error: error.message || 'Failed to compute putaway suggestion' },
        { status: 400 }
      )
    }

    return NextResponse.json(
      { success: true, suggestions: data ?? [] },
      { status: 200 }
    )
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to compute putaway suggestion' },
      { status: 500 }
    )
  }
}
