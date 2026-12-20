import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { generateBarcodeDataUrl } from '@repo/supabase/utils'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { parseJsonBody, uuidSchema } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const persistBarcodeSchema = z.object({
  variantId: uuidSchema,
  barcode: z.string().trim().min(4).max(64),
  hsnCode: z.string().trim().max(16).optional().nullable(),
})

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, persistBarcodeSchema)
    if (!parsed.ok) return parsed.response

    const { variantId, barcode, hsnCode } = parsed.data
    const cleanBarcode = barcode.replace(/\s+/g, '')
    const supabase = createServiceRoleClient()

    const updatePayload: Record<string, any> = {
      barcode: cleanBarcode,
      barcode_data: cleanBarcode,
      barcode_url: generateBarcodeDataUrl(cleanBarcode),
      updated_at: new Date().toISOString(),
    }

    if (hsnCode !== undefined && hsnCode !== null && hsnCode.trim() !== '') {
      updatePayload.hsn_code = hsnCode.trim().replace(/[^a-zA-Z0-9]/g, '').slice(0, 12)
    }

    const { data, error } = await (supabase as any)
      .from('product_variants')
      .update(updatePayload)
      .eq('id', variantId)
      .select('id, sku, barcode, barcode_data, hsn_code')
      .single()

    if (error || !data) {
      return NextResponse.json(
        { success: false, error: error?.message || 'Variant not found' },
        { status: 400 }
      )
    }

    return NextResponse.json({ success: true, variant: data })
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to persist barcode' },
      { status: 500 }
    )
  }
}
