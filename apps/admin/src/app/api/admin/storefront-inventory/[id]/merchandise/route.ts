import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import {
  generateBarcodeDataUrl,
  generateStandardBarcode,
  getCategories,
  validateStorefrontPublishReadiness,
  type ProductUpdate,
} from '@repo/supabase/utils'
import { resolveAdminStaffContext } from '@/lib/adminAuth'
import { triggerStorefrontRevalidation } from '@/lib/revalidate'

export const dynamic = 'force-dynamic'

/**
 * Fetch complete dossier for a garment (including unpublished inbound items) via service_role.
 */
export async function GET(
  _req: NextRequest,
  context: { params: { id: string } }
) {
  try {
    const auth = await resolveAdminStaffContext()
    if (!auth.authorized && process.env.NODE_ENV === 'production') {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
    }

    const productId = context.params?.id
    if (!productId) {
      return NextResponse.json({ success: false, error: 'Product ID required' }, { status: 400 })
    }

    const supabase = createServiceRoleClient()
    const [prodRes, varRes, mediaRes] = await Promise.all([
      supabase.from('products').select('*, supplier:suppliers(*)').eq('id', productId).maybeSingle(),
      supabase.from('product_variants').select('*').eq('product_id', productId).order('size', { ascending: true }),
      supabase.from('product_media').select('*').eq('product_id', productId).order('display_order', { ascending: true }),
    ])

    if (prodRes.error || !prodRes.data) {
      return NextResponse.json({ success: false, error: 'Garment not found' }, { status: 404 })
    }

    return NextResponse.json({
      success: true,
      product: prodRes.data,
      variants: varRes.data || [],
      media: mediaRes.data || [],
    })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to load garment dossier' },
      { status: 500 }
    )
  }
}

/**
 * Update retail pricing, MRP, images (up to 10), category, variants, and Storefront publish status.
 * Enforces Storefront readiness guardrails before allowing `is_published = true` and flushes Storefront ISR caches.
 */
export async function PATCH(
  req: NextRequest,
  context: { params: { id: string } }
) {
  try {
    const auth = await resolveAdminStaffContext()
    if (!auth.authorized && process.env.NODE_ENV === 'production') {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
    }

    const productId = context.params?.id
    if (!productId) {
      return NextResponse.json({ success: false, error: 'Product ID required' }, { status: 400 })
    }

    const body = await req.json()
    const supabase = createServiceRoleClient()

    const [existingProdRes, existingMediaRes] = await Promise.all([
      supabase.from('products').select('*').eq('id', productId).maybeSingle(),
      supabase.from('product_media').select('*').eq('product_id', productId).order('display_order', { ascending: true }),
    ])

    if (existingProdRes.error || !existingProdRes.data) {
      return NextResponse.json({ success: false, error: 'Garment not found' }, { status: 404 })
    }

    const currentProd = existingProdRes.data
    const incomingMedia: Array<{ url: string; alt_text?: string; is_primary?: boolean; display_order?: number }> | undefined =
      Array.isArray(body.media) ? body.media.slice(0, 10) : undefined

    const nextPrice = body.price !== undefined ? Number(body.price) : Number(currentProd.price)
    const nextArchived =
      body.is_archived !== undefined ? Boolean(body.is_archived) : Boolean(currentProd.is_archived)
    const nextPrimaryImage =
      incomingMedia !== undefined
        ? incomingMedia.find((m) => m.is_primary)?.url || incomingMedia[0]?.url || null
        : body.image_url !== undefined
          ? body.image_url
          : currentProd.image_url

    const effectiveMediaForCheck =
      incomingMedia !== undefined ? incomingMedia : existingMediaRes.data || []

    const requestedPublish =
      body.is_published !== undefined ? Boolean(body.is_published) : Boolean(currentProd.is_published)

    if (requestedPublish) {
      const readiness = validateStorefrontPublishReadiness({
        price: nextPrice,
        image_url: nextPrimaryImage,
        is_archived: nextArchived,
        media: effectiveMediaForCheck,
      })
      if (!readiness.ready) {
        return NextResponse.json(
          {
            success: false,
            error: `Cannot publish to Storefront: ${readiness.reasons.join(' ')}`,
            reasons: readiness.reasons,
          },
          { status: 400 }
        )
      }
    }

    const readinessAfterEdit = validateStorefrontPublishReadiness({
      price: nextPrice,
      image_url: nextPrimaryImage,
      is_archived: nextArchived,
      media: effectiveMediaForCheck,
    })

    const updatePayload: ProductUpdate = {
      updated_at: new Date().toISOString(),
      is_published: requestedPublish,
      inbound_status: requestedPublish
        ? 'published'
        : readinessAfterEdit.ready
          ? 'ready'
          : 'needs_merchandising',
    }

    if (body.title !== undefined) updatePayload.title = String(body.title).trim()
    if (body.description !== undefined) updatePayload.description = body.description
    if (body.price !== undefined) updatePayload.price = Math.max(0, Number(body.price) || 0)
    if (body.compare_at_price !== undefined) {
      updatePayload.compare_at_price =
        body.compare_at_price === null || body.compare_at_price === ''
          ? null
          : Number(body.compare_at_price)
    }
    if (body.is_try_on_eligible !== undefined) {
      updatePayload.is_try_on_eligible = Boolean(body.is_try_on_eligible)
    }
    if (body.material !== undefined) updatePayload.material = body.material
    if (body.edition !== undefined) updatePayload.edition = body.edition
    if (body.is_archived !== undefined) updatePayload.is_archived = nextArchived
    if (nextPrimaryImage !== undefined) updatePayload.image_url = nextPrimaryImage

    if (body.category_id) {
      updatePayload.category_id = body.category_id
      const categories = await getCategories(supabase)
      updatePayload.category =
        categories.find((c) => c.id === body.category_id)?.name || currentProd.category
    }

    const { error: prodUpdateErr } = await supabase
      .from('products')
      .update(updatePayload)
      .eq('id', productId)

    if (prodUpdateErr) {
      return NextResponse.json(
        { success: false, error: prodUpdateErr.message },
        { status: 400 }
      )
    }

    // Sync compare_at_price markdown schedule if MRP > Selling Price
    if (
      updatePayload.compare_at_price &&
      nextPrice > 0 &&
      Number(updatePayload.compare_at_price) > nextPrice
    ) {
      try {
        await supabase
          .from('price_schedules')
          .update({ is_active: false })
          .eq('product_id', productId)

        await supabase.from('price_schedules').insert({
          product_id: productId,
          original_price: Number(updatePayload.compare_at_price),
          scheduled_price: nextPrice,
          starts_at: new Date().toISOString(),
          ends_at: '2099-12-31T23:59:59Z',
          is_active: true,
          reason: 'archival_markdown',
        })
      } catch {
        // Optional schedule sync
      }
    }

    // Replace product_media if provided (up to 10 images)
    if (incomingMedia !== undefined) {
      await supabase.from('product_media').delete().eq('product_id', productId)
      if (incomingMedia.length > 0) {
        const mediaRows = incomingMedia.map((m, idx) => ({
          product_id: productId,
          url: m.url,
          alt_text: m.alt_text || updatePayload.title || currentProd.title || 'Garment Asset',
          is_primary: m.url === nextPrimaryImage || (idx === 0 && !nextPrimaryImage),
          display_order: m.display_order ?? idx,
        }))
        const { error: mediaErr } = await supabase.from('product_media').insert(mediaRows)
        if (mediaErr) {
          return NextResponse.json({ success: false, error: mediaErr.message }, { status: 400 })
        }
      }
    }

    // Update variants (price overrides / SKUs / stock) if supplied
    if (Array.isArray(body.variants) && body.variants.length > 0) {
      for (const v of body.variants) {
        if (v.id) {
          await supabase
            .from('product_variants')
            .update({
              price_override: v.price_override ?? null,
              stock: v.stock !== undefined ? Number(v.stock) : undefined,
              vendor_sku: v.vendor_sku !== undefined ? v.vendor_sku : undefined,
              updated_at: new Date().toISOString(),
            })
            .eq('id', v.id)
        } else if (v.sku && v.size) {
          const barcodeVal = generateStandardBarcode(v.sku)
          await supabase.from('product_variants').upsert(
            {
              product_id: productId,
              sku: v.sku,
              size: v.size,
              color: v.color || null,
              stock: Number(v.stock) || 0,
              price_override: v.price_override ?? null,
              barcode: barcodeVal,
              barcode_data: barcodeVal,
              barcode_url: generateBarcodeDataUrl(barcodeVal),
              updated_at: new Date().toISOString(),
            },
            { onConflict: 'sku' }
          )
        }
      }
    }

    await Promise.allSettled([
      triggerStorefrontRevalidation({ path: '/' }),
      triggerStorefrontRevalidation({ path: '/shop' }),
      triggerStorefrontRevalidation({ path: '/bolt' }),
      triggerStorefrontRevalidation({ path: `/product/${productId}` }),
      triggerStorefrontRevalidation({ tag: 'products' }),
    ])

    const [updatedProd, updatedMedia, updatedVars] = await Promise.all([
      supabase.from('products').select('*, supplier:suppliers(*)').eq('id', productId).single(),
      supabase.from('product_media').select('*').eq('product_id', productId).order('display_order', { ascending: true }),
      supabase.from('product_variants').select('*').eq('product_id', productId).order('size', { ascending: true }),
    ])

    return NextResponse.json({
      success: true,
      product: updatedProd.data,
      media: updatedMedia.data || [],
      variants: updatedVars.data || [],
    })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Merchandising update failed' },
      { status: 500 }
    )
  }
}
