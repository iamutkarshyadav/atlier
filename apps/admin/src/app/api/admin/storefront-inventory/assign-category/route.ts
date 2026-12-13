import { NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { normalizeCategoryRow, resolveEffectiveCategoryAssignment } from '@repo/supabase/utils'
import { resolveAdminStaffContext } from '@/lib/adminAuth'
import { triggerStorefrontRevalidation } from '@/lib/revalidate'

/**
 * List active non-archived garments for inline taxonomy assignment drawers.
 */
export async function GET() {
  try {
    const auth = await resolveAdminStaffContext()
    if (!auth.authorized && process.env.NODE_ENV === 'production') {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 403 })
    }

    const supabase = createServiceRoleClient()
    const { data, error } = await supabase
      .from('products')
      .select('id, title, category_id, category, image_url, price, stock, is_published')
      .eq('is_archived', false)
      .order('title', { ascending: true })

    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 500 })
    }

    return NextResponse.json({ success: true, products: data || [] })
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || 'Server error' }, { status: 500 })
  }
}

/**
 * Atomically assign one or more garments to a canonical Category / Subcategory node
 * and flush Storefront ISR caches so `/shop`, `/`, and `/product/[id]` stay synced.
 */
export async function POST(req: Request) {
  try {
    const auth = await resolveAdminStaffContext()
    if (!auth.authorized && process.env.NODE_ENV === 'production') {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 403 })
    }

    const body = await req.json()
    const productIds: string[] = Array.isArray(body?.productIds)
      ? Array.from(new Set(body.productIds.map((id: unknown) => String(id).trim()).filter(Boolean)))
      : []
    const parentCategoryId = String(body?.parentCategoryId || '').trim()
    const subcategoryId = body?.subcategoryId ? String(body.subcategoryId).trim() : null

    if (productIds.length === 0) {
      return NextResponse.json(
        { success: false, error: 'At least one garment must be selected.' },
        { status: 400 }
      )
    }

    if (!parentCategoryId) {
      return NextResponse.json(
        { success: false, error: 'Parent Category is required.' },
        { status: 400 }
      )
    }

    const supabase = createServiceRoleClient()
    const { data: catRows, error: catError } = await supabase
      .from('categories')
      .select('*')
      .order('display_order', { ascending: true })

    if (catError) {
      return NextResponse.json({ success: false, error: catError.message }, { status: 500 })
    }

    const normalized = (catRows || []).map(normalizeCategoryRow)
    const assignment = resolveEffectiveCategoryAssignment(normalized, parentCategoryId, subcategoryId)

    if (!assignment) {
      return NextResponse.json(
        { success: false, error: 'Selected Parent Category does not exist.' },
        { status: 400 }
      )
    }

    const { data: updatedRows, error: updateError } = await supabase
      .from('products')
      .update({
        category_id: assignment.effectiveCategoryId,
        category: assignment.effectiveCategoryName,
      })
      .in('id', productIds)
      .select('id, category_id, category')

    if (updateError) {
      return NextResponse.json({ success: false, error: updateError.message }, { status: 500 })
    }

    const revalidations: Array<Promise<unknown>> = [
      triggerStorefrontRevalidation({ path: '/' }),
      triggerStorefrontRevalidation({ path: '/shop' }),
      triggerStorefrontRevalidation({ tag: 'products' }),
    ]
    if (productIds.length <= 15) {
      for (const pid of productIds) {
        revalidations.push(triggerStorefrontRevalidation({ path: `/product/${pid}` }))
      }
    }
    await Promise.allSettled(revalidations)

    return NextResponse.json({
      success: true,
      updatedCount: updatedRows?.length ?? productIds.length,
      assignment: {
        categoryId: assignment.effectiveCategoryId,
        categoryName: assignment.effectiveCategoryName,
        parentCategoryId: assignment.parentCategory.id,
        parentCategoryName: assignment.parentCategory.name,
        subcategoryId: assignment.subcategory?.id ?? null,
        subcategoryName: assignment.subcategory?.name ?? null,
      },
    })
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || 'Server error' }, { status: 500 })
  }
}
