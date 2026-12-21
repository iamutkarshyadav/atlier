import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createServiceRoleClient } from '@repo/supabase/server'
import { requireAdminStaff } from '@/lib/adminAuth'
import { parseJsonBody, UUID_REGEX } from '@/lib/validation'
import { getAiRuntimeStatus, runAiCopywriting } from '@/lib/ai/router'
import { isMissingMediaStudioTableError } from '@/lib/ai/mediaStorage'

export const dynamic = 'force-dynamic'

const generateCopySchema = z.object({
  productId: z.string().regex(UUID_REGEX, 'Valid product ID required'),
  assetIds: z.array(z.string().regex(UUID_REGEX)).max(8).optional().default([]),
  customInstructions: z.string().trim().max(500).optional(),
})

export async function POST(req: NextRequest) {
  const startedAt = Date.now()
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, generateCopySchema)
    if (!parsed.ok) return parsed.response

    const supabase = createServiceRoleClient()
    const status = getAiRuntimeStatus()

    // Check daily job cap (graceful if migration not yet applied)
    const todayStart = new Date()
    todayStart.setUTCHours(0, 0, 0, 0)
    const { count: todayCount, error: countErr } = await (supabase as any)
      .from('ai_generation_jobs')
      .select('id', { count: 'exact', head: true })
      .gte('created_at', todayStart.toISOString())

    if (!countErr && typeof todayCount === 'number' && todayCount >= status.dailyJobLimit) {
      return NextResponse.json(
        {
          success: false,
          error: `Daily AI job limit reached (${todayCount}/${status.dailyJobLimit}). Increase AI_DAILY_JOB_LIMIT if needed.`,
        },
        { status: 429 }
      )
    }

    const [prodRes, varRes] = await Promise.all([
      supabase
        .from('products')
        .select('id, title, material, price, category:categories(name), supplier:suppliers(name)')
        .eq('id', parsed.data.productId)
        .maybeSingle(),
      supabase
        .from('product_variants')
        .select('sku, color, size')
        .eq('product_id', parsed.data.productId),
    ])

    if (prodRes.error || !prodRes.data) {
      return NextResponse.json({ success: false, error: 'Product not found' }, { status: 404 })
    }

    const p: any = prodRes.data
    const vars: any[] = varRes.data || []

    // Fetch selected sample assets (or fall back to product's assigned raw samples)
    let inputAssets: any[] = []
    if (!countErr || !isMissingMediaStudioTableError(countErr)) {
      if (parsed.data.assetIds.length > 0) {
        const { data } = await (supabase as any)
          .from('media_assets')
          .select('id, url, mime_type, original_filename')
          .in('id', parsed.data.assetIds)
        inputAssets = data || []
      } else {
        const { data } = await (supabase as any)
          .from('media_assets')
          .select('id, url, mime_type, original_filename')
          .eq('product_id', parsed.data.productId)
          .eq('asset_kind', 'raw_sample')
          .limit(status.maxInputImages)
        inputAssets = data || []
      }
    }

    const result = await runAiCopywriting({
      product: {
        id: p.id,
        title: p.title,
        sku: vars[0]?.sku,
        categoryName: p.category?.name,
        supplierName: p.supplier?.name,
        material: p.material,
        price: Number(p.price) || undefined,
        colors: Array.from(new Set(vars.map((v) => v.color).filter(Boolean))),
        sizes: Array.from(new Set(vars.map((v) => v.size).filter(Boolean))),
      },
      images: inputAssets.map((a) => ({
        url: a.url,
        mimeType: a.mime_type || undefined,
        filename: a.original_filename || undefined,
      })),
      customInstructions: parsed.data.customInstructions,
    })

    const durationMs = Date.now() - startedAt
    let jobId: string | null = null

    if (!countErr || !isMissingMediaStudioTableError(countErr)) {
      const { data: jobRow } = await (supabase as any)
        .from('ai_generation_jobs')
        .insert({
          job_type: 'copywriting',
          status: 'completed',
          provider: result.provider,
          model_name: result.model,
          product_id: p.id,
          input_asset_ids: inputAssets.map((a) => a.id),
          prompt_used: result.promptUsed,
          output_payload: result.copy,
          estimated_cost_usd: result.estimatedCostUsd,
          tokens_used: result.tokensUsed,
          duration_ms: durationMs,
          created_by: auth.staff.userId,
          completed_at: new Date().toISOString(),
        })
        .select('id')
        .maybeSingle()
      jobId = jobRow?.id || null
    }

    return NextResponse.json({
      success: true,
      jobId,
      copy: result.copy,
      provider: result.provider,
      model: result.model,
      testMode: status.testMode,
      durationMs,
      usedSampleCount: inputAssets.length,
    })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'AI copywriting failed' },
      { status: 500 }
    )
  }
}
