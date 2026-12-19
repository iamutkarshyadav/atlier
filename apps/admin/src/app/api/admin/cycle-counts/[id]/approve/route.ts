import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { withIdempotency } from '@/lib/idempotency'
import { optionalUuidSchema, uuidSchema, zodErrorResponse } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const decisionItemSchema = z.object({
  lineId: optionalUuidSchema,
  shelfId: optionalUuidSchema,
  variantId: optionalUuidSchema,
  decision: z.enum(['approve', 'recount', 'reject']),
})

const approveBodySchema = z.object({
  decisions: z.array(decisionItemSchema).optional().nullable(),
})

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> | { id: string } }
) {
  try {
    const auth = await requireAdminStaff({
      allowedRoles: ['admin', 'warehouse_manager', 'store_manager'],
    })
    if (!auth.ok) return auth.response

    const resolvedParams = await Promise.resolve(context.params)
    const idCheck = uuidSchema.safeParse(resolvedParams?.id)
    if (!idCheck.success) {
      return zodErrorResponse(idCheck.error, 'Invalid cycle count session ID')
    }
    const sessionId = idCheck.data

    let decisionsPayload: Array<{
      line_id?: string | null
      shelf_id?: string | null
      variant_id?: string | null
      decision: string
    }> | null = null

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

      const parsed = approveBodySchema.safeParse(rawJson)
      if (!parsed.success) {
        return zodErrorResponse(parsed.error)
      }
      if (parsed.data.decisions && parsed.data.decisions.length > 0) {
        decisionsPayload = parsed.data.decisions.map((d) => ({
          line_id: d.lineId ?? null,
          shelf_id: d.shelfId ?? null,
          variant_id: d.variantId ?? null,
          decision: d.decision,
        }))
      }
    }

    const adminClient = createServiceRoleClient()

    return withIdempotency(
      adminClient,
      req,
      `/api/admin/cycle-counts/${sessionId}/approve`,
      auth.staff.userId,
      async () => {
        const { data, error } = await adminClient.rpc('approve_cycle_count_variance', {
          p_session_id: sessionId,
          p_decisions: decisionsPayload,
          p_supervisor_id: auth.staff.userId || null,
        })

        if (error) {
          return NextResponse.json(
            { success: false, error: error.message || 'Failed to approve cycle count variances' },
            { status: 422 }
          )
        }

        return NextResponse.json({ success: true, result: data }, { status: 200 })
      }
    )
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to approve cycle count variances' },
      { status: 500 }
    )
  }
}
