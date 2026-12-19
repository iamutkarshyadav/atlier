import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { processPosCheckout } from '@repo/supabase/utils'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { withIdempotency } from '@/lib/idempotency'
import { triggerStorefrontRevalidation } from '@/lib/revalidate'
import { optionalUuidSchema, parseJsonBody, UUID_REGEX, uuidSchema } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const POS_ALLOWED_ROLES = ['admin', 'warehouse_manager', 'store_manager', 'pos_cashier'] as const
const QUARANTINE_ZONE_TYPES = new Set([
  'quarantine',
  'damaged_quarantine',
  'fitting_room_quarantine',
  'courier_transit',
])

const posCartItemSchema = z.object({
  variant_id: uuidSchema,
  shelf_id: optionalUuidSchema,
  quantity: z.coerce.number().int().min(1, 'Item quantity must be at least 1'),
  unit_price: z.coerce.number().min(0),
  discount: z.coerce.number().min(0).default(0),
  hsn_code: z.string().trim().max(20).default('6201.11'),
})

const splitTenderEntrySchema = z.object({
  method: z.enum(['cash', 'card', 'upi', 'store_credit']),
  amount: z.coerce.number().positive('Split tender amount must be positive'),
  reference: z.string().trim().max(120).optional(),
})

const posCheckoutSchema = z.object({
  locationId: uuidSchema,
  posSessionId: z
    .string()
    .trim()
    .nullable()
    .optional()
    .transform((v) => (v && UUID_REGEX.test(v) ? v : null)),
  terminalId: z.string().trim().max(64).optional().default('REG-01'),
  customerId: optionalUuidSchema,
  customerInfo: z
    .object({
      name: z.string().trim().max(150).default('Walk-in Client'),
      phone: z.string().trim().max(32).default('9999999999'),
      email: z.string().trim().email().optional().or(z.literal('')),
      gstin: z.string().trim().max(32).optional(),
    })
    .default({ name: 'Walk-in Client', phone: '9999999999' }),
  cartItems: z.array(posCartItemSchema).min(1, 'Cart must contain at least one item'),
  paymentMethod: z.enum(['cash', 'upi', 'card', 'store_credit', 'split']),
  paymentDetails: z
    .object({
      tendered: z.coerce.number().min(0).optional(),
      change: z.coerce.number().min(0).optional(),
      cardRef: z.string().trim().max(120).optional(),
      upiRef: z.string().trim().max(120).optional(),
      split_tenders: z.array(splitTenderEntrySchema).optional(),
    })
    .passthrough()
    .default({}),
  subtotal: z.coerce.number().min(0),
  taxAmount: z.coerce.number().min(0),
  discountAmount: z.coerce.number().min(0).default(0),
  total: z.coerce.number().min(0),
  isEndlessAisle: z.boolean().optional().default(false),
  shippingAddress: z.record(z.string(), z.unknown()).nullable().optional(),
})

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAdminStaff({ allowedRoles: POS_ALLOWED_ROLES })
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, posCheckoutSchema)
    if (!parsed.ok) return parsed.response

    const payload = parsed.data

    // Validate split-tender amounts match invoice total within 1 paisa
    if (payload.paymentMethod === 'split') {
      const tenders = payload.paymentDetails.split_tenders || []
      if (tenders.length < 2) {
        return NextResponse.json(
          { success: false, error: 'Split tender requires at least two payment entries.' },
          { status: 400 }
        )
      }
      const tenderSum = tenders.reduce((sum, t) => sum + Number(t.amount || 0), 0)
      if (Math.abs(tenderSum - payload.total) >= 0.01) {
        return NextResponse.json(
          {
            success: false,
            error: `Split tender sum (₹${tenderSum.toFixed(2)}) does not match total payable (₹${payload.total.toFixed(2)}).`,
          },
          { status: 400 }
        )
      }
    }

    const adminClient = createServiceRoleClient()
    const operatorUuid =
      auth.staff.userId && UUID_REGEX.test(auth.staff.userId) ? auth.staff.userId : null

    return withIdempotency(
      adminClient,
      req,
      '/api/admin/pos/checkout',
      operatorUuid,
      async () => {
        // 1. Resolve or open an active POS shift session UUID at this location
        let resolvedSessionId = payload.posSessionId
        if (resolvedSessionId) {
          const { data: sess } = await adminClient
            .from('pos_sessions')
            .select('id, is_active')
            .eq('id', resolvedSessionId)
            .maybeSingle()
          if (!sess || !sess.is_active) {
            resolvedSessionId = null
          }
        }

        if (!resolvedSessionId) {
          const { data: activeSess } = await adminClient
            .from('pos_sessions')
            .select('id')
            .eq('location_id', payload.locationId)
            .eq('is_active', true)
            .order('opened_at', { ascending: false })
            .limit(1)
            .maybeSingle()

          resolvedSessionId = activeSess?.id || null
        }

        if (!resolvedSessionId) {
          // Auto-open register shift under the authenticated operator (or valid staff row)
          let cashierUuid = operatorUuid
          if (!cashierUuid) {
            const { data: fallbackStaff } = await adminClient
              .from('users')
              .select('id')
              .in('role', ['admin', 'store_manager', 'pos_cashier'])
              .limit(1)
              .maybeSingle()
            cashierUuid = fallbackStaff?.id || null
          }

          if (!cashierUuid) {
            return NextResponse.json(
              {
                success: false,
                error: 'No active POS session found and no valid staff operator available to open a register shift.',
              },
              { status: 400 }
            )
          }

          const { data: createdSess, error: sessErr } = await adminClient
            .from('pos_sessions')
            .insert({
              location_id: payload.locationId,
              terminal_id: payload.terminalId || 'REG-01',
              cashier_id: cashierUuid,
              opening_cash_float: 500,
              is_active: true,
            })
            .select('id')
            .single()

          if (sessErr || !createdSess) {
            return NextResponse.json(
              { success: false, error: sessErr?.message || 'Failed to open POS register session.' },
              { status: 500 }
            )
          }
          resolvedSessionId = createdSess.id
        }

        // 2. Resolve active sellable fallback shelf in case any cart line omitted shelf_id
        let fallbackSellableShelfId: string | null = null
        if (payload.cartItems.some((item) => !item.shelf_id)) {
          const { data: shelves } = await adminClient
            .from('shelves')
            .select('id, coordinate, location_zones(type, zone_type)')
            .eq('location_id', payload.locationId)
            .eq('is_active', true)

          const sellable = (shelves || []).filter((s: any) => {
            const zt = String(s.location_zones?.type || s.location_zones?.zone_type || 'bulk_storage')
            return !QUARANTINE_ZONE_TYPES.has(zt)
          })
          const preferred =
            sellable.find((s: any) => String(s.coordinate || '').includes('FLR')) || sellable[0]
          fallbackSellableShelfId = preferred?.id || null
        }

        const resolvedCartItems = []
        for (const item of payload.cartItems) {
          const shelfId = item.shelf_id || fallbackSellableShelfId
          if (!shelfId) {
            return NextResponse.json(
              {
                success: false,
                error: 'No active sellable shelf available at this boutique location for checkout.',
              },
              { status: 422 }
            )
          }
          resolvedCartItems.push({
            variant_id: item.variant_id,
            shelf_id: shelfId,
            quantity: item.quantity,
            unit_price: item.unit_price,
            discount: item.discount,
            hsn_code: item.hsn_code,
          })
        }

        // 3. Call atomic process_pos_checkout RPC (passing valid UUIDs or null—never mock strings)
        const rpcRes = await processPosCheckout(adminClient, {
          locationId: payload.locationId,
          posSessionId: resolvedSessionId,
          cashierId: operatorUuid as any,
          customerId: payload.customerId ?? null,
          customerInfo: {
            name: payload.customerInfo.name || 'Walk-in Client',
            phone: payload.customerInfo.phone || '9999999999',
            email: payload.customerInfo.email || undefined,
            gstin: payload.customerInfo.gstin || undefined,
          },
          cartItems: resolvedCartItems,
          paymentMethod: payload.paymentMethod,
          paymentDetails: payload.paymentDetails,
          subtotal: payload.subtotal,
          taxAmount: payload.taxAmount,
          discountAmount: payload.discountAmount,
          total: payload.total,
          isEndlessAisle: payload.isEndlessAisle,
          shippingAddress: payload.shippingAddress ?? null,
        })

        if (!rpcRes.success) {
          return NextResponse.json(
            { success: false, error: rpcRes.error || 'POS checkout failed' },
            { status: 422 }
          )
        }

        await Promise.allSettled([
          triggerStorefrontRevalidation({ path: '/' }),
          triggerStorefrontRevalidation({ path: '/shop' }),
          triggerStorefrontRevalidation({ tag: 'products' }),
        ])

        return NextResponse.json(
          {
            success: true,
            orderId: rpcRes.orderId,
            orderNumber: rpcRes.orderNumber,
            invoiceNumber: rpcRes.invoiceNumber,
            total: rpcRes.total,
            isEndlessAisle: rpcRes.isEndlessAisle,
            posSessionId: resolvedSessionId,
          },
          { status: 201 }
        )
      }
    )
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'POS checkout internal failure' },
      { status: 500 }
    )
  }
}
