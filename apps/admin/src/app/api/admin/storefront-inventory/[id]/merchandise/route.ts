import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import {
  generateBarcodeDataUrl,
  generateStandardBarcode,
  getCategories,
  normalizeProductSlug,
  validateStorefrontPricingBounds,
  validateStorefrontPublishReadiness,
  type ProductUpdate,
} from '@repo/supabase/utils'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { triggerStorefrontRevalidation } from '@/lib/revalidate'
import { optionalUuidSchema, parseJsonBody, UUID_REGEX } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const mediaItemSchema = z.object({
  url: z.string().trim().min(1),
  alt_text: z.string().trim().optional(),
  is_primary: z.boolean().optional(),
  display_order: z.coerce.number().int().min(0).optional(),
})

const variantPatchSchema = z.object({
  id: optionalUuidSchema,
  size: z.string().trim().optional(),
  color: z.string().trim().optional().nullable(),
  sku: z.string().trim().optional(),
  stock: z.coerce.number().int().min(0).optional(),
  price_override: z.union([z.coerce.number().min(0), z.literal(''), z.null()]).optional(),
  vendor_sku: z.string().trim().optional().nullable(),
  hsn_code: z.string().trim().max(16).optional().nullable(),
})

const merchandisePatchSchema = z.object({
  title: z.string().trim().min(1).max(300).optional(),
  slug: z.string().trim().max(120).optional(),
  category_id: optionalUuidSchema,
  description: z.string().optional().nullable(),
  price: z.coerce.number().min(0).optional(),
  compare_at_price: z.union([z.coerce.number().min(0), z.literal(''), z.null()]).optional(),
  is_published: z.boolean().optional(),
  confirmBelowCost: z.boolean().optional(),
  is_try_on_eligible: z.boolean().optional(),
  is_archived: z.boolean().optional(),
  material: z.string().optional().nullable(),
  edition: z.string().optional().nullable(),
  hsn_code: z.string().trim().max(16).optional().nullable(),
  image_url: z.string().optional().nullable(),
  media: z.array(mediaItemSchema).max(20).optional(),
  variants: z.array(variantPatchSchema).optional(),
})

function isMissingSlugColumnError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false
  return err.code === '42703' || err.code === 'PGRST204' || /slug/i.test(err.message || '')
}

export async function GET(
  _req: NextRequest,
  context: { params: { id: string } }
) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const productId = context.params?.id
    if (!productId || !UUID_REGEX.test(productId)) {
      return NextResponse.json({ success: false, error: 'Valid Product ID required' }, { status: 400 })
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

export async function PATCH(
  req: NextRequest,
  context: { params: { id: string } }
) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const productId = context.params?.id
    if (!productId || !UUID_REGEX.test(productId)) {
      return NextResponse.json({ success: false, error: 'Valid Product ID required' }, { status: 400 })
    }

    const parsed = await parseJsonBody(req, merchandisePatchSchema)
    if (!parsed.ok) return parsed.response

    const body = parsed.data
    const supabase = createServiceRoleClient()

    const [existingProdRes, existingMediaRes, existingVarsRes] = await Promise.all([
      supabase.from('products').select('*').eq('id', productId).maybeSingle(),
      supabase.from('product_media').select('*').eq('product_id', productId).order('display_order', { ascending: true }),
      supabase.from('product_variants').select('*').eq('product_id', productId),
    ])

    if (existingProdRes.error || !existingProdRes.data) {
      return NextResponse.json({ success: false, error: 'Garment not found' }, { status: 404 })
    }

    const currentProd = existingProdRes.data
    const existingVars = existingVarsRes.data || []
    const incomingMedia = Array.isArray(body.media) ? body.media.slice(0, 10) : undefined

    const nextTitle = body.title !== undefined ? body.title.trim() : currentProd.title
    const nextPrice = body.price !== undefined ? Number(body.price) : Number(currentProd.price)
    const nextCompareAtMrp =
      body.compare_at_price !== undefined
        ? body.compare_at_price === null || body.compare_at_price === ''
          ? null
          : Number(body.compare_at_price)
        : (currentProd.compare_at_price ?? null)
    const nextCategoryId =
      body.category_id !== undefined ? body.category_id : currentProd.category_id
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

    const incomingVarById = new Map<string, any>()
    if (Array.isArray(body.variants)) {
      for (const v of body.variants) {
        if (v?.id) incomingVarById.set(v.id, v)
      }
    }
    const mergedVariantsForPricing = existingVars.map((ev) => {
      const overrideObj = incomingVarById.get(ev.id)
      return {
        sku: ev.sku,
        size: ev.size,
        cost_price: Number(ev.cost_price ?? currentProd.cost_price ?? 0),
        price_override:
          overrideObj && overrideObj.price_override !== undefined
            ? overrideObj.price_override
            : ev.price_override,
      }
    })

    const pricingCheck = validateStorefrontPricingBounds({
      price: nextPrice,
      compareAtPrice: nextCompareAtMrp,
      costPrice: Number(currentProd.cost_price ?? 0),
      variants: mergedVariantsForPricing,
    })

    if (!pricingCheck.validMrp) {
      return NextResponse.json(
        {
          success: false,
          error: pricingCheck.mrpError,
        },
        { status: 400 }
      )
    }

    const requestedPublish =
      body.is_published !== undefined ? Boolean(body.is_published) : Boolean(currentProd.is_published)

    if (requestedPublish) {
      const readiness = validateStorefrontPublishReadiness({
        price: nextPrice,
        category_id: nextCategoryId,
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

      if (pricingCheck.belowCost && !body.confirmBelowCost) {
        return NextResponse.json(
          {
            success: false,
            requiresBelowCostConfirmation: true,
            affectedSkus: pricingCheck.affectedSkus,
            error: `Pricing below Vendor Cost (WAC) on: ${pricingCheck.affectedSkus.join(', ')}. Confirm below-cost publish to proceed.`,
          },
          { status: 400 }
        )
      }
    }

    const readinessAfterEdit = validateStorefrontPublishReadiness({
      price: nextPrice,
      category_id: nextCategoryId,
      image_url: nextPrimaryImage,
      is_archived: nextArchived,
      media: effectiveMediaForCheck,
    })

    let nextSlug: string | undefined
    if (body.slug !== undefined) {
      const normalized = normalizeProductSlug(String(body.slug))
      nextSlug = normalized || normalizeProductSlug(nextTitle) || `garment-${productId.slice(0, 6)}`
    } else if (requestedPublish && !(currentProd as any).slug) {
      nextSlug = normalizeProductSlug(nextTitle) || `garment-${productId.slice(0, 6)}`
    }

    const updatePayload: ProductUpdate = {
      updated_at: new Date().toISOString(),
      is_published: requestedPublish,
      inbound_status: requestedPublish
        ? 'published'
        : readinessAfterEdit.ready
          ? 'ready'
          : 'needs_merchandising',
    }

    if (body.title !== undefined) updatePayload.title = nextTitle
    if (body.description !== undefined) updatePayload.description = body.description
    if (body.price !== undefined) updatePayload.price = Math.max(0, Number(body.price) || 0)
    if (body.compare_at_price !== undefined) updatePayload.compare_at_price = nextCompareAtMrp
    if (body.is_try_on_eligible !== undefined) {
      updatePayload.is_try_on_eligible = Boolean(body.is_try_on_eligible)
    }
    if (body.material !== undefined) updatePayload.material = body.material
    if (body.edition !== undefined) updatePayload.edition = body.edition
    if (body.is_archived !== undefined) updatePayload.is_archived = nextArchived
    if (nextPrimaryImage !== undefined) updatePayload.image_url = nextPrimaryImage
    if (nextSlug) (updatePayload as any).slug = nextSlug

    if (body.category_id) {
      updatePayload.category_id = body.category_id
      const categories = await getCategories(supabase)
      updatePayload.category =
        categories.find((c) => c.id === body.category_id)?.name || currentProd.category
    }

    let { error: prodUpdateErr } = await supabase
      .from('products')
      .update(updatePayload)
      .eq('id', productId)

    if (prodUpdateErr && nextSlug) {
      if (prodUpdateErr.code === '23505') {
        ;(updatePayload as any).slug = `${nextSlug}-${productId.slice(0, 6)}`
        const retryUnique = await supabase
          .from('products')
          .update(updatePayload)
          .eq('id', productId)
        prodUpdateErr = retryUnique.error
      } else if (isMissingSlugColumnError(prodUpdateErr)) {
        const fallbackPayload = { ...updatePayload }
        delete (fallbackPayload as any).slug
        const retryMissingCol = await supabase
          .from('products')
          .update(fallbackPayload)
          .eq('id', productId)
        prodUpdateErr = retryMissingCol.error
      }
    }

    if (prodUpdateErr) {
      return NextResponse.json(
        { success: false, error: prodUpdateErr.message },
        { status: 400 }
      )
    }

    if (nextCompareAtMrp && nextPrice > 0 && nextCompareAtMrp > nextPrice) {
      try {
        await supabase
          .from('price_schedules')
          .update({ is_active: false })
          .eq('product_id', productId)

        await supabase.from('price_schedules').insert({
          product_id: productId,
          original_price: nextCompareAtMrp,
          scheduled_price: nextPrice,
          starts_at: new Date().toISOString(),
          ends_at: '2099-12-31T23:59:59Z',
          is_active: true,
          reason: 'archival_markdown',
        })
      } catch {
        // Optional schedule sync
      }
    } else if (nextCompareAtMrp === null || (nextCompareAtMrp !== undefined && nextCompareAtMrp <= nextPrice)) {
      try {
        await supabase
          .from('price_schedules')
          .update({ is_active: false })
          .eq('product_id', productId)
          .eq('reason', 'archival_markdown')
          .eq('is_active', true)
      } catch {
        // Optional schedule sync
      }
    }

    if (incomingMedia !== undefined) {
      const { data: existingMedia } = await supabase
        .from('product_media')
        .select('id')
        .eq('product_id', productId)
      const oldMediaIds = (existingMedia || []).map((m) => m.id)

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

      if (oldMediaIds.length > 0) {
        await supabase.from('product_media').delete().in('id', oldMediaIds)
      }
    }

    const normalizedProductHsn =
      body.hsn_code !== undefined && body.hsn_code !== null
        ? String(body.hsn_code).trim().replace(/[^a-zA-Z0-9]/g, '').slice(0, 12) || null
        : undefined

    if (normalizedProductHsn !== undefined && existingVars.length > 0) {
      await supabase
        .from('product_variants')
        .update({
          hsn_code: normalizedProductHsn,
          updated_at: new Date().toISOString(),
        } as any)
        .eq('product_id', productId)
    }

    if (Array.isArray(body.variants) && body.variants.length > 0) {
      for (const v of body.variants) {
        const varHsn =
          v.hsn_code !== undefined
            ? v.hsn_code
              ? String(v.hsn_code).trim().replace(/[^a-zA-Z0-9]/g, '').slice(0, 12)
              : null
            : undefined
        if (v.id) {
          const patch: Record<string, any> = {
            price_override:
              v.price_override === '' || v.price_override === null || v.price_override === undefined
                ? null
                : Number(v.price_override),
            vendor_sku: v.vendor_sku !== undefined ? v.vendor_sku : undefined,
            updated_at: new Date().toISOString(),
          }
          if (varHsn !== undefined) patch.hsn_code = varHsn
          await (supabase as any)
            .from('product_variants')
            .update(patch)
            .eq('id', v.id)
            .eq('product_id', productId)
        } else if (v.sku && v.size) {
          const barcodeVal = generateStandardBarcode(v.sku)
          const insertVar: Record<string, any> = {
            product_id: productId,
            sku: v.sku,
            size: v.size,
            color: v.color || null,
            stock: Number(v.stock) || 0,
            price_override:
              v.price_override === '' || v.price_override === null || v.price_override === undefined
                ? null
                : Number(v.price_override),
            barcode: barcodeVal,
            barcode_data: barcodeVal,
            barcode_url: generateBarcodeDataUrl(barcodeVal),
            updated_at: new Date().toISOString(),
          }
          if (varHsn !== undefined || normalizedProductHsn !== undefined) {
            insertVar.hsn_code = varHsn ?? normalizedProductHsn ?? null
          }
          await supabase.from('product_variants').upsert(insertVar as any, { onConflict: 'sku' })
        }
      }
    }

    const revalidations: Array<Promise<unknown>> = [
      triggerStorefrontRevalidation({ path: '/' }),
      triggerStorefrontRevalidation({ path: '/shop' }),
      triggerStorefrontRevalidation({ path: '/bolt' }),
      triggerStorefrontRevalidation({ path: `/product/${productId}` }),
      triggerStorefrontRevalidation({ tag: 'products' }),
    ]
    if (nextSlug) {
      revalidations.push(triggerStorefrontRevalidation({ path: `/product/${nextSlug}` }))
    }
    await Promise.allSettled(revalidations)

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
