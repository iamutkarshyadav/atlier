import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { getAdminReviews, type ReviewStatus } from '@repo/supabase'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { parseSearchParams } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const reviewsQuerySchema = z.object({
  status: z.enum(['all', 'pending', 'approved', 'rejected', 'hidden']).optional(),
  rating: z.coerce.number().int().min(1).max(5).optional(),
  hasPhotos: z.enum(['true', 'false']).optional(),
  isBolt: z.enum(['true', 'false']).optional(),
  search: z.string().trim().max(200).optional(),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(20),
})

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const query = parseSearchParams(request.url, reviewsQuerySchema)
    if (!query.ok) return query.response

    const supabase = createServiceRoleClient()
    const { status: statusParam, rating, hasPhotos: hasPhotosParam, isBolt: isBoltParam, search, page, limit } = query.data

    const status = statusParam as ReviewStatus | 'all' | undefined
    const hasPhotos = hasPhotosParam === 'true' ? true : undefined
    const isBolt = isBoltParam === 'true' ? true : isBoltParam === 'false' ? false : undefined

    const result = await getAdminReviews(supabase, {
      status: status || undefined,
      rating,
      hasPhotos,
      isBolt,
      search,
      page,
      limit,
    })

    return NextResponse.json({
      success: true,
      reviews: result.reviews,
      total: result.total,
      pendingCount: result.pendingCount,
    })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to fetch reviews' },
      { status: 500 }
    )
  }
}
