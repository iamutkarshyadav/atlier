import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { requireAdminStaff } from '@/lib/adminAuth'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const { searchParams } = new URL(req.url)
    const fromParam = searchParams.get('from')
    const toParam = searchParams.get('to')

    const supabase = createServiceRoleClient()

    const [promosRes, redemptionsRes] = await Promise.all([
      supabase
        .from('promotions')
        .select('id, name, promotion_type, enforce_margin_floor')
        .order('created_at', { ascending: false }),
      (() => {
        let q = supabase
          .from('promotion_redemptions')
          .select('id, promotion_id, order_id, discount_applied, margin_clamped, status, created_at')
          .neq('status', 'voided')
        if (fromParam) q = q.gte('created_at', new Date(fromParam).toISOString())
        if (toParam) {
          const end = new Date(toParam)
          end.setUTCHours(23, 59, 59, 999)
          q = q.lte('created_at', end.toISOString())
        }
        return q
      })(),
    ])

    const promos = promosRes.data || []
    const redemptions = redemptionsRes.data || []

    const orderIds = Array.from(
      new Set(redemptions.map((r: any) => r.order_id).filter(Boolean))
    ) as string[]

    const orderTotalById = new Map<string, number>()
    if (orderIds.length > 0) {
      const { data: ordersData } = await supabase
        .from('orders')
        .select('id, total, status')
        .in('id', orderIds)
        .neq('status', 'cancelled')
      for (const o of ordersData || []) {
        orderTotalById.set(o.id, Number(o.total || 0))
      }
    }

    const byPromo = new Map<
      string,
      { redemptions: number; totalDiscount: number; attributedRevenue: number; marginClampedCount: number }
    >()

    let totalRedemptions = 0
    let totalDiscountAmount = 0
    let totalAttributedRevenue = 0
    let totalMarginClamped = 0

    for (const r of redemptions as any[]) {
      const disc = Number(r.discount_applied || 0)
      const ordTotal = r.order_id ? orderTotalById.get(r.order_id) || 0 : 0
      const clamped = r.margin_clamped ? 1 : 0

      totalRedemptions += 1
      totalDiscountAmount += disc
      totalAttributedRevenue += ordTotal
      totalMarginClamped += clamped

      const cur = byPromo.get(r.promotion_id) || {
        redemptions: 0,
        totalDiscount: 0,
        attributedRevenue: 0,
        marginClampedCount: 0,
      }
      cur.redemptions += 1
      cur.totalDiscount += disc
      cur.attributedRevenue += ordTotal
      cur.marginClampedCount += clamped
      byPromo.set(r.promotion_id, cur)
    }

    const campaigns = promos.map((p: any) => {
      const agg = byPromo.get(p.id) || {
        redemptions: 0,
        totalDiscount: 0,
        attributedRevenue: 0,
        marginClampedCount: 0,
      }
      return {
        id: p.id,
        name: p.name,
        type: p.promotion_type,
        marginProtected: Boolean(p.enforce_margin_floor),
        redemptions: agg.redemptions,
        totalDiscount: Math.round(agg.totalDiscount * 100) / 100,
        attributedRevenue: Math.round(agg.attributedRevenue * 100) / 100,
        avgOrderValue: agg.redemptions > 0 ? Math.round(agg.attributedRevenue / agg.redemptions) : 0,
        marginClampedCount: agg.marginClampedCount,
      }
    })

    return NextResponse.json({
      success: true,
      totalRedemptions,
      totalDiscountAmount: Math.round(totalDiscountAmount * 100) / 100,
      totalAttributedRevenue: Math.round(totalAttributedRevenue * 100) / 100,
      averageOrderValue: totalRedemptions > 0 ? Math.round(totalAttributedRevenue / totalRedemptions) : 0,
      averageDiscountValue: totalRedemptions > 0 ? Math.round(totalDiscountAmount / totalRedemptions) : 0,
      marginProtectedCount: promos.filter((p: any) => p.enforce_margin_floor).length,
      marginClampedTotal: totalMarginClamped,
      campaigns,
    })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to compute promotion analytics' },
      { status: 500 }
    )
  }
}
