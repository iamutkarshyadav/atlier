import { NextRequest, NextResponse } from 'next/server'
import { requireAdminStaff } from '@/lib/adminAuth'
import { gstinApiRequest, mapGstinStatusMessage, validateGstinLocally } from '@/lib/gstinapi'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const auth = await requireAdminStaff()
  if (!auth.ok) return auth.response

  const { searchParams } = new URL(req.url)
  const rawGstin = searchParams.get('gstin')?.trim() || ''
  const hsnQuery = searchParams.get('hsn')?.trim() || ''

  if (hsnQuery) {
    if (hsnQuery.length < 2) {
      return NextResponse.json(
        { success: false, error: 'HSN search query must be at least 2 characters' },
        { status: 400 }
      )
    }
    const isExactCode = /^\d{2,8}$/.test(hsnQuery)
    const apiRes = await gstinApiRequest({
      method: 'GET',
      path: isExactCode
        ? `/v1/hsn/${encodeURIComponent(hsnQuery)}`
        : `/v1/hsn/search?q=${encodeURIComponent(hsnQuery)}&kind=hsn&limit=20`,
      userId: auth.staff.userId,
    })

    if (!apiRes.ok) {
      return NextResponse.json(
        { success: false, error: mapGstinStatusMessage(apiRes.status, apiRes.error) },
        { status: apiRes.status }
      )
    }
    return NextResponse.json({
      success: true,
      mode: isExactCode ? 'hsn_code' : 'hsn_search',
      result: apiRes.data,
      creditsRemaining: apiRes.creditsRemaining,
    })
  }

  if (!rawGstin) {
    return NextResponse.json(
      { success: false, error: 'Provide ?gstin= or ?hsn= query parameter' },
      { status: 400 }
    )
  }

  const check = validateGstinLocally(rawGstin)
  if (!check.valid) {
    return NextResponse.json({ success: false, error: check.error }, { status: 400 })
  }

  const apiRes = await gstinApiRequest({
    method: 'GET',
    path: `/v1/gstin/${check.gstin}?include=profile`,
    userId: auth.staff.userId,
    gstin: check.gstin,
  })

  if (!apiRes.ok) {
    return NextResponse.json(
      { success: false, error: mapGstinStatusMessage(apiRes.status, apiRes.error) },
      { status: apiRes.status }
    )
  }

  return NextResponse.json({
    success: true,
    gstin: check.gstin,
    profile: apiRes.data?.data || apiRes.data,
    profileComplete: Boolean(apiRes.data?.profile_complete),
    creditsRemaining: apiRes.creditsRemaining,
  })
}
