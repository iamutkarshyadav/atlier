import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { requireAdminStaff } from '@/lib/adminAuth'
import { gstinApiRequest, mapGstinStatusMessage, validateGstinLocally } from '@/lib/gstinapi'
import {
  computeComplianceScore,
  deriveFinancialYear,
  deriveTaxRegime,
  normalizeFilingFrequency,
  normalizeGstStatus,
} from '@/lib/gstBridge'

export const dynamic = 'force-dynamic'

const UDYAM_REGEX = /^UDYAM-(?:I-)?[A-Z]{2}-\d{2}-\d{7}$/i

export async function GET(req: NextRequest) {
  const auth = await requireAdminStaff()
  if (!auth.ok) return auth.response

  const { searchParams } = new URL(req.url)
  const rawGstin = searchParams.get('gstin')?.trim() || ''
  const hsnQuery = searchParams.get('hsn')?.trim() || ''
  const rawUdyam = searchParams.get('udyam')?.trim() || ''
  const mode = searchParams.get('mode')?.trim() || ''
  const fy = searchParams.get('fy')?.trim() || deriveFinancialYear()
  const locationId = searchParams.get('locationId')?.trim() || ''

  // 1. Optional Udyam MSME verification (Section 43B(h))
  if (rawUdyam) {
    const udyamNo = rawUdyam.toUpperCase()
    if (!UDYAM_REGEX.test(udyamNo)) {
      return NextResponse.json(
        { success: false, error: 'Invalid Udyam number format. Expected e.g. UDYAM-GJ-01-0123456.' },
        { status: 400 }
      )
    }
    const apiRes = await gstinApiRequest({
      method: 'GET',
      path: `/v1/udyam/${encodeURIComponent(udyamNo)}`,
      userId: auth.staff.userId,
    })
    if (!apiRes.ok) {
      return NextResponse.json(
        { success: false, error: mapGstinStatusMessage(apiRes.status, apiRes.error) },
        { status: apiRes.status }
      )
    }
    const data = apiRes.data?.data || {}
    const msmeCategory = data?.profile?.enterprise_type || null
    return NextResponse.json({
      success: true,
      mode: 'udyam',
      udyamNo,
      found: Boolean(apiRes.data?.found),
      msmeCategory:
        msmeCategory === 'Micro' || msmeCategory === 'Small' || msmeCategory === 'Medium'
          ? msmeCategory
          : null,
      enterpriseName: data?.profile?.enterprise_name || null,
      result: apiRes.data,
      creditsRemaining: apiRes.creditsRemaining,
    })
  }

  // 2. HSN / SAC search or exact code lookup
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
      { success: false, error: 'Provide ?gstin=, ?hsn=, or ?udyam= query parameter' },
      { status: 400 }
    )
  }

  const check = validateGstinLocally(rawGstin)
  if (!check.valid) {
    return NextResponse.json({ success: false, error: check.error }, { status: 400 })
  }

  // Helper to resolve receiving hub state code for auto-locking tax_regime
  let hubStateCode: string | null = null
  try {
    const supabase = createServiceRoleClient() as any
    if (locationId) {
      const { data: loc } = await supabase
        .from('locations')
        .select('state_code, gstin')
        .eq('id', locationId)
        .maybeSingle()
      hubStateCode = loc?.state_code || (loc?.gstin ? String(loc.gstin).slice(0, 2) : null)
    } else {
      const { data: primary } = await supabase
        .from('gst_entities')
        .select('state_code')
        .order('is_primary', { ascending: false })
        .limit(1)
        .maybeSingle()
      if (primary?.state_code) {
        hubStateCode = String(primary.state_code)
      } else {
        const { data: firstLoc } = await supabase
          .from('locations')
          .select('state_code, gstin')
          .eq('is_active', true)
          .order('online_fulfillment_priority', { ascending: true })
          .limit(1)
          .maybeSingle()
        hubStateCode =
          firstLoc?.state_code || (firstLoc?.gstin ? String(firstLoc.gstin).slice(0, 2) : null)
      }
    }
  } catch {
    hubStateCode = null
  }

  // 3. Full compliance fan-out (Fix #4: resilient Promise.allSettled so 403/502 never blocks profile)
  if (mode === 'full_compliance') {
    const [profileSettled, complianceSettled, preferenceSettled] = await Promise.allSettled([
      gstinApiRequest({
        method: 'GET',
        path: `/v1/gstin/${check.gstin}?include=profile`,
        userId: auth.staff.userId,
        gstin: check.gstin,
      }),
      gstinApiRequest({
        method: 'GET',
        path: `/v1/gstin/${check.gstin}/compliance?fy=${encodeURIComponent(fy)}`,
        userId: auth.staff.userId,
        gstin: check.gstin,
      }),
      gstinApiRequest({
        method: 'GET',
        path: `/v1/gstin/${check.gstin}/filing-preference?fy=${encodeURIComponent(fy)}`,
        userId: auth.staff.userId,
        gstin: check.gstin,
      }),
    ])

    const profileRes = profileSettled.status === 'fulfilled' ? profileSettled.value : null
    if (!profileRes || !profileRes.ok) {
      const status = profileRes?.status || 502
      return NextResponse.json(
        {
          success: false,
          error: mapGstinStatusMessage(status, profileRes?.error),
        },
        { status }
      )
    }

    const complianceRes =
      complianceSettled.status === 'fulfilled' && complianceSettled.value.ok
        ? complianceSettled.value
        : null
    const preferenceRes =
      preferenceSettled.status === 'fulfilled' && preferenceSettled.value.ok
        ? preferenceSettled.value
        : null

    const profile = profileRes.data?.data || profileRes.data || {}
    const supplierStateCode = String(profile.state_code || check.gstin.slice(0, 2))
    const taxRegime = deriveTaxRegime(supplierStateCode, hubStateCode)
    const einvoiceEnabled = String(profile.einvoice_status || '').toLowerCase() === 'yes'
    const gstStatus = normalizeGstStatus(profile.status)
    const filingFrequency = preferenceRes
      ? normalizeFilingFrequency(preferenceRes.data)
      : 'Unknown'
    const complianceScore = complianceRes ? computeComplianceScore(complianceRes.data) : null

    const warnings: string[] = []
    if (complianceSettled.status === 'fulfilled' && !complianceSettled.value.ok) {
      warnings.push(`Compliance history unavailable (${complianceSettled.value.status})`)
    }
    if (preferenceSettled.status === 'fulfilled' && !preferenceSettled.value.ok) {
      warnings.push(`Filing preference unavailable (${preferenceSettled.value.status})`)
    }

    const latestCredits =
      preferenceRes?.creditsRemaining ??
      complianceRes?.creditsRemaining ??
      profileRes.creditsRemaining ??
      null

    return NextResponse.json({
      success: true,
      mode: 'full_compliance',
      gstin: check.gstin,
      fy,
      profile,
      profileComplete: Boolean(profileRes.data?.profile_complete),
      derived: {
        taxRegime,
        hubStateCode,
        supplierStateCode,
        einvoiceEnabled,
        gstStatus,
        filingFrequency,
        complianceScore,
        lastGstVerifiedAt: new Date().toISOString(),
      },
      warnings,
      creditsRemaining: latestCredits,
    })
  }

  // 4. Standard single GSTIN profile lookup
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

  const profile = apiRes.data?.data || apiRes.data || {}
  const supplierStateCode = String(profile.state_code || check.gstin.slice(0, 2))

  return NextResponse.json({
    success: true,
    gstin: check.gstin,
    profile,
    profileComplete: Boolean(apiRes.data?.profile_complete),
    derived: {
      taxRegime: deriveTaxRegime(supplierStateCode, hubStateCode),
      hubStateCode,
      supplierStateCode,
      einvoiceEnabled: String(profile.einvoice_status || '').toLowerCase() === 'yes',
      gstStatus: normalizeGstStatus(profile.status),
    },
    creditsRemaining: apiRes.creditsRemaining,
  })
}
