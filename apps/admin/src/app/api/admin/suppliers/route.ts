import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { optionalUuidSchema, parseJsonBody, UUID_REGEX } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const supplierSchema = z.object({
  id: optionalUuidSchema,
  isUpdate: z.boolean().optional(),
  vendor_code: z.string().trim().min(1, 'vendor_code is required').max(20),
  name: z.string().trim().min(1, 'Supplier name is required').max(200),
  gstin: z.string().trim().min(1, 'GSTIN is required').max(15),
  contact_person: z.string().trim().max(100).optional().nullable(),
  email: z.string().trim().email('Valid email is required').max(100),
  phone: z.string().trim().min(5, 'Phone is required').max(20),
  address_line1: z.string().trim().min(1, 'Address is required').max(300),
  city: z.string().trim().min(1, 'City is required').max(100),
  state: z.string().trim().min(1, 'State is required').max(100),
  state_code: z.string().trim().min(1, 'State code is required').max(5),
  pincode: z.string().trim().min(4, 'Pincode is required').max(10),
  lead_time_days: z.coerce.number().int().min(0).max(365).optional().default(14),
  payment_terms: z.string().trim().max(50).optional().default('Net 30'),
  default_discount_percent: z.coerce.number().min(0).max(100).optional().default(0),
  default_margin_percent: z.coerce.number().min(0).max(500).optional().default(70),
  tax_regime: z.enum(['igst', 'cgst_sgst']).optional().default('igst'),
  einvoice_enabled: z.boolean().optional().default(false),
  filing_frequency: z.enum(['Monthly', 'Quarterly', 'Unknown']).optional().default('Unknown'),
  gst_status: z.enum(['Active', 'Cancelled', 'Suspended', 'Unknown']).optional().default('Unknown'),
  compliance_score: z.coerce.number().int().min(0).max(100).optional().nullable(),
  udyam_no: z.string().trim().max(40).optional().nullable(),
  msme_category: z.enum(['Micro', 'Small', 'Medium']).optional().nullable(),
  watchlist_entry_id: z.string().trim().max(100).optional().nullable(),
  last_gst_verified_at: z.string().trim().max(64).optional().nullable(),
  is_active: z.boolean().optional().default(true),
})

export async function GET() {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const supabase = createServiceRoleClient()
    const { data, error } = await supabase
      .from('suppliers')
      .select('*')
      .order('created_at', { ascending: false })

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }
    return NextResponse.json({ suppliers: data || [] }, { status: 200 })
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to list suppliers' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, supplierSchema)
    if (!parsed.ok) return parsed.response

    const { id, isUpdate, ...payload } = parsed.data
    const supabase = createServiceRoleClient()

    if (isUpdate && id) {
      const { data, error } = await supabase
        .from('suppliers')
        .update({ ...payload, updated_at: new Date().toISOString() } as any)
        .eq('id', id)
        .select()
        .maybeSingle()

      if (error) {
        return NextResponse.json({ error: error.message }, { status: 400 })
      }
      return NextResponse.json({ success: true, supplier: data }, { status: 200 })
    }

    const { data, error } = await supabase
      .from('suppliers')
      .insert({
        ...payload,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      } as any)
      .select()
      .maybeSingle()

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }

    return NextResponse.json({ success: true, supplier: data }, { status: 200 })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to save supplier' },
      { status: 500 }
    )
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const auth = await requireAdminStaff()
    if (!auth.ok) return auth.response

    const { searchParams } = new URL(req.url)
    const id = searchParams.get('id')
    if (!id || !UUID_REGEX.test(id)) {
      return NextResponse.json({ error: 'Valid Supplier ID is required' }, { status: 400 })
    }

    const supabase = createServiceRoleClient()
    const { error } = await supabase.from('suppliers').delete().eq('id', id)
    if (error) {
      if (error.code === '23503') {
        const { error: archiveErr } = await supabase
          .from('suppliers')
          .update({ is_active: false, updated_at: new Date().toISOString() })
          .eq('id', id)
        if (archiveErr) {
          return NextResponse.json({ error: archiveErr.message }, { status: 400 })
        }
        return NextResponse.json({ success: true, archived: true }, { status: 200 })
      }
      return NextResponse.json({ error: error.message }, { status: 400 })
    }
    return NextResponse.json({ success: true }, { status: 200 })
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to delete supplier' }, { status: 500 })
  }
}
