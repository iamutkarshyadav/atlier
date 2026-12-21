import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { requireAdminStaff } from '@/lib/adminAuth'
import { getAiRuntimeStatus } from '@/lib/ai/router'
import { isMissingMediaStudioTableError } from '@/lib/ai/mediaStorage'
import { UUID_REGEX } from '@/lib/validation'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const productId = new URL(req.url).searchParams.get('productId')
    const status = getAiRuntimeStatus()
    const supabase = createServiceRoleClient()

    const todayStart = new Date()
    todayStart.setUTCHours(0, 0, 0, 0)

    let jobsQuery = (supabase as any)
      .from('ai_generation_jobs')
      .select('id, job_type, status, provider, model_name, product_id, preset_id, error_message, estimated_cost_usd, tokens_used, duration_ms, created_at, product:products(id, title)')
      .order('created_at', { ascending: false })
      .limit(50)

    if (productId && UUID_REGEX.test(productId)) {
      jobsQuery = jobsQuery.eq('product_id', productId)
    }

    const [jobsRes, countRes] = await Promise.all([
      jobsQuery,
      (supabase as any)
        .from('ai_generation_jobs')
        .select('id', { count: 'exact', head: true })
        .gte('created_at', todayStart.toISOString()),
    ])

    if (jobsRes.error && isMissingMediaStudioTableError(jobsRes.error)) {
      return NextResponse.json({
        success: true,
        runtime: status,
        jobs: [],
        todayJobCount: 0,
        migrationPending: true,
      })
    }

    return NextResponse.json({
      success: true,
      runtime: status,
      jobs: jobsRes.data || [],
      todayJobCount: countRes.count || 0,
      migrationPending: false,
    })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to load AI jobs' },
      { status: 500 }
    )
  }
}
