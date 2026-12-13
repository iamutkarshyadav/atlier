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
    const includeInboundMeta = searchParams.get('includeInbound') === 'true'
    const limitParam = parseInt(searchParams.get('limit') || '0', 10)

    const supabase = createServiceRoleClient()
    const products = await getCompleteInventory(supabase, { publishedOnly })
    const sliced = limitParam > 0 ? products.slice(0, limitParam) : products

    if (!includeInboundMeta) {
      return NextResponse.json({ success: true, products: sliced })
    }

    // Attach latest Inbound Desk shipment reference and receiving shelf coordinates per product
    const productIds = sliced.map((p) => p.id)
    const inboundMap = new Map<
      string,
      {
        inboundNumber: string
        receivedAt: string
        supplierInvoiceNo: string | null
        shelfCoordinates: string[]
      }
    >()

    if (productIds.length > 0) {
      const { data: inboundItems } = await supabase
        .from('inbound_shipment_items')
        .select(
          'product_id, created_at, target_shelf:shelves(coordinate), shipment:inbound_shipments(inbound_number, received_at, supplier_invoice_no)'
        )
        .in('product_id', productIds)
        .order('created_at', { ascending: false })

      for (const row of (inboundItems || []) as Array<Record<string, any>>) {
        const pid = row.product_id as string
        const coord = row.target_shelf?.coordinate as string | undefined
        const existing = inboundMap.get(pid)
        if (!existing) {
          inboundMap.set(pid, {
            inboundNumber: row.shipment?.inbound_number || 'INB-BATCH',
            receivedAt: row.shipment?.received_at || row.created_at,
            supplierInvoiceNo: row.shipment?.supplier_invoice_no || null,
            shelfCoordinates: coord ? [coord] : [],
          })
        } else if (coord && !existing.shelfCoordinates.includes(coord)) {
          existing.shelfCoordinates.push(coord)
        }
      }
    }

    const enriched = sliced.map((p) => ({
      ...p,
      latest_inbound: inboundMap.get(p.id) || null,
    }))

    return NextResponse.json({ success: true, products: enriched })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to fetch storefront inventory' },
      { status: 500 }
    )
  }
}
