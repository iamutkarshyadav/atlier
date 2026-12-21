import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createServiceRoleClient } from '@repo/supabase/server'
import { requireAdminStaff } from '@/lib/adminAuth'
import { triggerStorefrontRevalidation } from '@/lib/revalidate'
import { optionalUuidSchema, parseJsonBody, UUID_REGEX } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const promoteSchema = z.object({
  productId: optionalUuidSchema,
  altText: z.string().trim().max(240).optional(),
  setAsPrimary: z.boolean().optional().default(false),
})

export async function POST(
  req: NextRequest,
  context: { params: { id: string } }
) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const assetId = context.params?.id || ''
    if (!UUID_REGEX.test(assetId)) {
      return NextResponse.json({ success: false, error: 'Valid asset ID required' }, { status: 400 })
    }

    const parsed = await parseJsonBody(req, promoteSchema)
    if (!parsed.ok) return parsed.response

    const supabase = createServiceRoleClient()
    const { data: asset, error: assetErr } = await (supabase as any)
      .from('media_assets')
      .select('*, product:products(id, title, image_url)')
      .eq('id', assetId)
      .maybeSingle()

    if (assetErr || !asset) {
      return NextResponse.json({ success: false, error: 'Media asset not found' }, { status: 404 })
    }

    const targetProductId = parsed.data.productId || asset.product_id
    if (!targetProductId || !UUID_REGEX.test(targetProductId)) {
      return NextResponse.json(
        { success: false, error: 'Assign this asset to a product before promoting it to the Storefront.' },
        { status: 400 }
      )
    }

    const { data: existingMedia } = await supabase
      .from('product_media')
      .select('id, display_order')
      .eq('product_id', targetProductId)
      .order('display_order', { ascending: false })
      .limit(1)

    const nextOrder =
      Array.isArray(existingMedia) && existingMedia.length > 0
        ? Number(existingMedia[0]?.display_order ?? 0) + 1
        : 0

    const shouldBePrimary = Boolean(parsed.data.setAsPrimary || nextOrder === 0)

    if (shouldBePrimary) {
      await supabase
        .from('product_media')
        .update({ is_primary: false } as any)
        .eq('product_id', targetProductId)
    }

    const { data: createdMedia, error: insertErr } = await supabase
      .from('product_media')
      .insert({
        product_id: targetProductId,
        url: asset.url,
        alt_text: parsed.data.altText || asset.product?.title || asset.original_filename || 'Product studio view',
        is_primary: shouldBePrimary,
        display_order: nextOrder,
      } as any)
      .select('*')
      .single()

    if (insertErr || !createdMedia) {
      return NextResponse.json(
        { success: false, error: insertErr?.message || 'Failed to add photo to product_media' },
        { status: 400 }
      )
    }

    if (shouldBePrimary) {
      await (supabase as any)
        .from('products')
        .update({ image_url: asset.url, updated_at: new Date().toISOString() })
        .eq('id', targetProductId)
    }

    await (supabase as any)
      .from('media_assets')
      .update({
        product_id: targetProductId,
        is_approved_for_storefront: true,
        promoted_media_id: createdMedia.id,
        updated_at: new Date().toISOString(),
      })
      .eq('id', assetId)

    await triggerStorefrontRevalidation({ tag: 'products', path: `/product/${targetProductId}` })

    return NextResponse.json({
      success: true,
      media: createdMedia,
      setAsPrimary: shouldBePrimary,
    })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to promote asset to product' },
      { status: 500 }
    )
  }
}
