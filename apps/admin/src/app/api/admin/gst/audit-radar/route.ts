import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { requireAdminStaff } from '@/lib/adminAuth'
import { runNoticeRadarForPeriod } from '@/lib/gstOutwardUtils'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const auth = await requireAdminStaff()
  if (!auth.ok) return auth.response

  const { searchParams } = new URL(req.url)
  const gstin = (searchParams.get('gstin') || '').trim().toUpperCase()
  const retPeriod = (searchParams.get('retPeriod') || '').trim()

  if (!gstin || !/^\d{6}$/.test(retPeriod)) {
    return NextResponse.json(
      { success: false, error: 'Valid gstin and retPeriod (MMYYYY) required' },
      { status: 400 }
    )
  }

  const supabase = createServiceRoleClient() as any
  const radar = await runNoticeRadarForPeriod(supabase, gstin, retPeriod)
  return NextResponse.json({ success: true, ...radar })
}
