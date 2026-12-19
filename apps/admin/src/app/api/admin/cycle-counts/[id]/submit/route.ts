import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { withIdempotency } from '@/lib/idempotency'
import { parseJsonBody, uuidSchema, zodErrorResponse } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const countLineSchema = z.object({
  shelfId: uuidSchema,
  variantId: uuidSchema,
  countedQty: z.coerce.number().int().min(0).max(100000),
})

const submitBodySchema = z.object({
  counts: z.array(countLineSchema).min(1, 'At least one counted line is required'),
})

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> | { id: string } }
) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const resolvedParams = await Promise.resolve(context.params)
    const idCheck = uuidSchema.safeParse(resolvedParams?.id)
    if (!idCheck.success) {
      return zodErrorResponse(idCheck.error, 'Invalid cycle count session ID')
    }
    const sessionId = idCheck.data

    const parsed = await parseJsonBody(req, submitBodySchema)
    if (!parsed.ok) return parsed.response

    const countsJson = parsed.data.counts.map((c) => ({
      shelf_id: c.shelfId,
      variant_id: c.variantId,
      counted_qty: c.countedQty,
    }))

    const adminClient = createServiceRoleClient()

    return withIdempotency(
      adminClient,
      req,
      `/api/admin/cycle-counts/${sessionId}/submit`,
      auth.staff.userId,
      async () => {
        const { data, error } = await adminClient.rpc('submit_cycle_count_lines', {
          p_session_id: sessionId,
          p_counts: countsJson,
          p_operator_id: auth.staff.userId || null,
        })

        if (error) {
          return NextResponse.json(
            { success: false, error: error.message || 'Failed to submit cycle counts' },
            { status: 422 }
          )
        }

        return NextResponse.json({ success: true, result: data }, { status: 200 })
      }
    )
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to submit cycle counts' },
      { status: 500 }
    )
  }
}
