import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { withIdempotency } from '@/lib/idempotency'
import { uuidSchema, zodErrorResponse } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const completeBodySchema = z.object({
  actualQty: z
    .preprocess(
      (v) => (v === '' || v === undefined || v === null ? null : v),
      z.coerce.number().int().positive().max(100000).nullable()
    )
    .optional(),
})

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> | { id: string } }
) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const resolvedParams = await Promise.resolve(context.params)
    const idCheck = uuidSchema.safeParse(resolvedParams.id)
    if (!idCheck.success) {
      return zodErrorResponse(idCheck.error, 'Invalid replenishment task ID')
    }
    const taskId = idCheck.data

    let actualQty: number | null | undefined = null
    const rawText = await req.text()
    if (rawText.trim().length > 0) {
      let rawJson: unknown
      try {
        rawJson = JSON.parse(rawText)
      } catch {
        return NextResponse.json(
          { success: false, error: 'Invalid or malformed JSON request body' },
          { status: 400 }
        )
      }
      const parsedBody = completeBodySchema.safeParse(rawJson)
      if (!parsedBody.success) {
        return zodErrorResponse(parsedBody.error)
      }
      actualQty = parsedBody.data.actualQty ?? null
    }

    const adminClient = createServiceRoleClient()

    return withIdempotency(
      adminClient,
      req,
      `/api/admin/replenishment/${taskId}/complete`,
      auth.staff.userId,
      async () => {
        const { data, error } = await adminClient.rpc('complete_replenishment_task', {
          p_task_id: taskId,
          p_operator_id: auth.staff.userId || null,
          p_actual_qty: actualQty,
        })

        if (error) {
          return NextResponse.json(
            { success: false, error: error.message || 'Failed to complete replenishment task' },
            { status: 422 }
          )
        }

        return NextResponse.json(
          { success: true, result: data },
          { status: 200 }
        )
      }
    )
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to complete replenishment task' },
      { status: 500 }
    )
  }
}
