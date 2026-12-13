import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { getCompleteInventory } from '@repo/supabase/utils'
import { resolveAdminStaffContext } from '@/lib/adminAuth'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  try {
    const auth = await resolveAdminStaffContext()
    if (!auth.authorized && process.env.NODE_ENV === 'production') {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
    }

    const { searchParams } = new URL(req.url)
    const publishedOnly = searchParams.get('publishedOnly') === 'true'
    const limitParam = parseInt(searchParams.get('limit') || '0', 10)

    const supabase = createServiceRoleClient()
    const products = await getCompleteInventory(supabase, { publishedOnly })
    const sliced = limitParam > 0 ? products.slice(0, limitParam) : products

    return NextResponse.json({ success: true, products: sliced })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to fetch storefront inventory' },
      { status: 500 }
    )
  }
}
