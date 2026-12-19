import { NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { normalizeCategoryRow, resolveEffectiveCategoryAssignment } from '@repo/supabase/utils'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { triggerStorefrontRevalidation } from '@/lib/revalidate'
import { optionalUuidSchema, parseJsonBody, uuidSchema } from '@/lib/validation'

const assignCategorySchema = z.object({
  productIds: z.array(uuidSchema).min(1, 'At least one garment must be selected.'),
  parentCategoryId: uuidSchema,
  subcategoryId: optionalUuidSchema,
})

export async function GET() {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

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

export async function POST(req: Request) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, assignCategorySchema)
    if (!parsed.ok) return parsed.response

    const productIds = Array.from(new Set(parsed.data.productIds))
    const parentCategoryId = parsed.data.parentCategoryId
    const subcategoryId = parsed.data.subcategoryId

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
