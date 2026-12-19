import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { withIdempotency } from '@/lib/idempotency'
import { parseJsonBody, UUID_REGEX, uuidSchema } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const createSessionSchema = z.object({
  locationId: uuidSchema,
  countType: z
    .enum(['blind_bin', 'zone_sweep', 'abc_scheduled', 'discrepancy_recount'])
    .default('blind_bin'),
  shelfIds: z.array(uuidSchema).optional().nullable(),
  zoneFilter: z.string().trim().max(30).optional().nullable(),
  blindMode: z.boolean().optional().default(true),
  notes: z.string().trim().max(500).optional().nullable(),
})

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const { searchParams } = new URL(req.url)
    const locationId = searchParams.get('locationId')
    const status = searchParams.get('status')

    const supabase = createServiceRoleClient()

    let query = supabase
      .from('cycle_count_sessions')
      .select(`
        id,
        count_number,
        location_id,
        count_type,
        zone_filter,
        blind_mode,
        status,
        notes,
        created_by,
        submitted_by,
        submitted_at,
        approved_by,
        approved_at,
        created_at,
        lines:cycle_count_lines (
          id,
          session_id,
          shelf_id,
          variant_id,
          expected_qty,
          counted_qty,
          variance_qty,
          resolution,
          counted_by,
          counted_at,
          shelf:shelves (
            id,
            coordinate,
            barcode,
            bin_role,
            pick_sequence,
            zone_id
          ),
          variant:product_variants (
            id,
            sku,
            barcode,
            size,
            color,
            product:products (
              id,
              title
            )
          )
        )
      `)
      .order('created_at', { ascending: false })
      .limit(50)

    if (locationId && UUID_REGEX.test(locationId)) {
      query = query.eq('location_id', locationId)
    }
    if (status && status !== 'all') {
      const statusCheck = z
        .enum(['open', 'in_progress', 'pending_approval', 'approved', 'cancelled'])
        .safeParse(status)
      if (!statusCheck.success) {
        return NextResponse.json({ success: false, error: 'Invalid cycle count status filter' }, { status: 400 })
      }
      query = query.eq('status', statusCheck.data)
    }

    const { data, error } = await query
    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 400 })
    }

    // Enforce true blind count secrecy at API boundary before submission
    const sanitized = (data || []).map((session: any) => {
      const hideExpected =
        session.blind_mode === true &&
        (session.status === 'open' || session.status === 'in_progress')

      const lines = [...(session.lines || [])]
        .map((line: any) => ({
          ...line,
          expected_qty: hideExpected ? null : line.expected_qty,
          variance_qty: hideExpected ? null : line.variance_qty,
        }))
        .sort((a: any, b: any) => {
          const seqDiff = (a.shelf?.pick_sequence ?? 1000) - (b.shelf?.pick_sequence ?? 1000)
          if (seqDiff !== 0) return seqDiff
          return String(a.shelf?.coordinate || '').localeCompare(String(b.shelf?.coordinate || ''))
        })

      return {
        ...session,
        lines,
      }
    })

    return NextResponse.json({ success: true, sessions: sanitized }, { status: 200 })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to load cycle count sessions' },
      { status: 500 }
    )
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, createSessionSchema)
    if (!parsed.ok) return parsed.response

    const { locationId, countType, shelfIds, zoneFilter, blindMode, notes } = parsed.data
    const adminClient = createServiceRoleClient()

    return withIdempotency(
      adminClient,
      req,
      '/api/admin/cycle-counts',
      auth.staff.userId,
      async () => {
        const { data, error } = await adminClient.rpc('create_cycle_count_session', {
          p_location_id: locationId,
          p_count_type: countType,
          p_shelf_ids: shelfIds && shelfIds.length > 0 ? shelfIds : null,
          p_zone_filter: zoneFilter ? zoneFilter.trim() : null,
          p_blind_mode: blindMode,
          p_notes: notes ? notes.trim() : null,
          p_operator_id: auth.staff.userId || null,
        })

        if (error) {
          return NextResponse.json(
            { success: false, error: error.message || 'Failed to create cycle count session' },
            { status: 422 }
          )
        }

        return NextResponse.json({ success: true, session: data }, { status: 201 })
      }
    )
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to create cycle count session' },
      { status: 500 }
    )
  }
}
