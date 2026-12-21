import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createServiceRoleClient } from '@repo/supabase/server'
import { requireAdminStaff } from '@/lib/adminAuth'
import { parseJsonBody, UUID_REGEX } from '@/lib/validation'
import { getPresetById } from '@/lib/ai/presets'
import { getAiRuntimeStatus, runAiImageGeneration } from '@/lib/ai/router'
import { isMissingMediaStudioTableError, storeGeneratedBuffer } from '@/lib/ai/mediaStorage'

export const dynamic = 'force-dynamic'

const generateImageSchema = z.object({
  productId: z.string().regex(UUID_REGEX, 'Valid product ID required'),
  assetIds: z.array(z.string().regex(UUID_REGEX)).max(8).optional().default([]),
  presetId: z.string().trim().min(1).max(60).default('editorial_model'),
  aspectRatio: z.enum(['3:4', '4:5', '1:1']).default('3:4'),
  customInstructions: z.string().trim().max(500).optional(),
})

export async function POST(req: NextRequest) {
  const startedAt = Date.now()
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, generateImageSchema)
    if (!parsed.ok) return parsed.response

    const supabase = createServiceRoleClient()
    const status = getAiRuntimeStatus()
    const preset = getPresetById(parsed.data.presetId)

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

    let inputAssets: any[] = []
    if (!countErr || !isMissingMediaStudioTableError(countErr)) {
      if (parsed.data.assetIds.length > 0) {
        const { data } = await (supabase as any)
          .from('media_assets')
          .select('id, url, mime_type, original_filename, folder_id')
          .in('id', parsed.data.assetIds)
        inputAssets = data || []
      } else {
        const { data } = await (supabase as any)
          .from('media_assets')
          .select('id, url, mime_type, original_filename, folder_id')
          .eq('product_id', parsed.data.productId)
          .eq('asset_kind', 'raw_sample')
          .limit(status.maxInputImages)
        inputAssets = data || []
      }
    }

    const result = await runAiImageGeneration({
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
      presetId: preset.id,
      prompt: preset.prompt,
      aspectRatio: parsed.data.aspectRatio,
      customInstructions: parsed.data.customInstructions,
    })

    const stored = await storeGeneratedBuffer({
      buffer: result.buffer,
      folder: 'ai-studio',
      filename: `${preset.id}_${p.title.slice(0, 24).replace(/\s+/g, '-')}.${result.extension}`,
      mimeType: result.mimeType,
    })

    const durationMs = Date.now() - startedAt
    let savedAsset: any = null
    let jobId: string | null = null

    if (!countErr || !isMissingMediaStudioTableError(countErr)) {
      const { data: assetRow } = await (supabase as any)
        .from('media_assets')
        .insert({
          folder_id: inputAssets[0]?.folder_id || null,
          asset_kind: 'ai_generated',
          url: stored.url,
          storage_path: stored.path,
          bucket: stored.bucket,
          original_filename: `${preset.id}_${vars[0]?.sku || 'studio'}.${result.extension}`,
          mime_type: result.mimeType,
          file_size_bytes: result.buffer.byteLength,
          product_id: p.id,
          source_asset_ids: inputAssets.map((a) => a.id),
          tags: ['ai-generated', preset.id, result.provider],
          notes: `Preset: ${preset.label} (${parsed.data.aspectRatio})`,
          created_by: auth.staff.userId,
        })
        .select('*, product:products(id, title, is_published, price), folder:media_folders(id, name, full_path)')
        .maybeSingle()

      savedAsset = assetRow || null

      const { data: jobRow } = await (supabase as any)
        .from('ai_generation_jobs')
        .insert({
          job_type: 'studio_image',
          status: 'completed',
          provider: result.provider,
          model_name: result.model,
          product_id: p.id,
          input_asset_ids: inputAssets.map((a) => a.id),
          preset_id: preset.id,
          prompt_used: result.promptUsed,
          output_payload: {
            asset_id: savedAsset?.id || null,
            url: stored.url,
            aspect_ratio: parsed.data.aspectRatio,
          },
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
      asset: savedAsset || {
        id: null,
        url: stored.url,
        asset_kind: 'ai_generated',
        product_id: p.id,
        original_filename: `${preset.id}.${result.extension}`,
      },
      provider: result.provider,
      model: result.model,
      testMode: status.testMode,
      durationMs,
    })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'AI studio image generation failed' },
      { status: 500 }
    )
  }
}
