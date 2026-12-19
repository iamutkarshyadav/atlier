import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { updateProductReviewModeration, type ReviewStatus } from '@repo/supabase'
import { z } from 'zod'
import { triggerStorefrontRevalidation } from '@/lib/revalidate'
import { requireAdminStaff } from '@/lib/adminAuth'
import { optionalUuidSchema, parseJsonBody, uuidSchema } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const patchReviewSchema = z.object({
  status: z.enum(['pending', 'approved', 'rejected', 'hidden']).optional(),
  rejectionReason: z.string().trim().max(1000).nullable().optional(),
  adminReply: z.string().trim().max(2000).nullable().optional(),
  adminRepliedBy: optionalUuidSchema,
  moderatedBy: optionalUuidSchema,
})

export async function PATCH(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsedId = uuidSchema.safeParse(params.id)
    if (!parsedId.success) {
      return NextResponse.json({ success: false, error: 'Invalid Review ID' }, { status: 400 })
    }

    const parsed = await parseJsonBody(request, patchReviewSchema)
    if (!parsed.ok) return parsed.response

    const supabase = createServiceRoleClient()
    const reviewId = parsedId.data
    const { status, rejectionReason, adminReply, adminRepliedBy, moderatedBy } = parsed.data

    const result = await updateProductReviewModeration(supabase, reviewId, {
      status: status as ReviewStatus,
      rejectionReason: rejectionReason ?? undefined,
      adminReply: adminReply ?? undefined,
      adminRepliedBy: adminRepliedBy ?? auth.staff.userId ?? undefined,
      moderatedBy: moderatedBy ?? auth.staff.userId ?? undefined,
    })

    if (!result.success || !result.review) {
      return NextResponse.json(
        { success: false, error: result.error || 'Failed to update review' },
        { status: 400 }
      )
    }

    // Trigger ISR revalidation for the garment's PDP
    if (result.review.product_id) {
      triggerStorefrontRevalidation({ path: `/product/${result.review.product_id}` }).catch((err) =>
        console.warn('Storefront ISR purge failed for reviewed product:', err)
      )
    }

    return NextResponse.json({
      success: true,
      review: result.review,
    })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Server error updating review' },
      { status: 500 }
    )
  }
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsedId = uuidSchema.safeParse(params.id)
    if (!parsedId.success) {
      return NextResponse.json({ success: false, error: 'Invalid Review ID' }, { status: 400 })
    }

    const supabase = createServiceRoleClient()
    const reviewId = parsedId.data

    // Fetch review to get product_id before deleting
    const { data: review, error: lookupErr } = await supabase
      .from('product_reviews')
      .select('product_id')
      .eq('id', reviewId)
      .maybeSingle()

    if (lookupErr) {
      return NextResponse.json({ success: false, error: lookupErr.message }, { status: 400 })
    }
    if (!review) {
      return NextResponse.json({ success: false, error: 'Review not found' }, { status: 404 })
    }

    const { error } = await supabase.from('product_reviews').delete().eq('id', reviewId)

    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 400 })
    }

    if (review?.product_id) {
      triggerStorefrontRevalidation({ path: `/product/${review.product_id}` }).catch(() => {})
    }

    return NextResponse.json({ success: true, message: 'Review deleted successfully' })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Server error deleting review' },
      { status: 500 }
    )
  }
}
