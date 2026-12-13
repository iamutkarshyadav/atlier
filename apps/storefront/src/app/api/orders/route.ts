import { NextRequest, NextResponse } from 'next/server'
import { createServerSupabaseClient, createServiceRoleClient } from '@repo/supabase/server'
import {
  atomicCreateOrderAndReserve,
  createOrderWithItems,
  buildOrderReferenceOrFilter,
} from '@repo/supabase/utils'
import {
  evaluateCartPromotions,
  resolveShippingFee,
  BOLT_HOLD_FEE,
  type CartItemPricingInput,
} from '@repo/supabase'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  try {
    const supabase = await createServerSupabaseClient()
    const url = new URL(req.url)
    const reference = (
      url.searchParams.get('reference') || url.searchParams.get('search')
    )?.trim()
    const emailParam = url.searchParams.get('email')?.trim().toLowerCase()
    const queryAll = url.searchParams.get('all') === 'true'

    // 1. Resolve user from cookies or Authorization Bearer header
    let user: any = null
    const {
      data: { user: cookieUser },
    } = await supabase.auth.getUser()
    user = cookieUser

    if (!user) {
      const authHeader = req.headers.get('Authorization')
      if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
        const token = authHeader.replace(/^bearer\s+/i, '').trim()
        if (token) {
          const {
            data: { user: tokenUser },
          } = await supabase.auth.getUser(token)
          user = tokenUser
        }
      }
    }

    // 2. Direct reference tracking (Order Number, Tracking Barcode, or UUID)
    if (reference) {
      const adminClient = createServiceRoleClient()
      const { data: refOrders, error: refErr } = await adminClient
        .from('orders')
        .select('*, order_items(*, product:products(id, title, image_url, price, material))')
        .or(buildOrderReferenceOrFilter(reference))
        .order('created_at', { ascending: false })

      if (!refErr && refOrders && refOrders.length > 0) {
        return NextResponse.json({
          success: true,
          orders: refOrders,
          order: refOrders[0],
        })
      }

      return NextResponse.json({
        success: true,
        orders: [],
        order: null,
      })
    }

    // 3. Authenticated customer or administrator session
    if (user) {
      const isStaffOrAdmin =
        user.app_metadata?.role === 'admin' ||
        user.user_metadata?.role === 'admin' ||
        user.email === 'horizonlord1@gmail.com' ||
        user.email === 'iamutkarshyadav1@gmail.com'

      // Admin requesting all orders
      if (isStaffOrAdmin && queryAll) {
        const { data: allOrders } = await supabase
          .from('orders')
          .select('*, order_items(*, product:products(id, title, image_url, price, material))')
          .order('created_at', { ascending: false })

        return NextResponse.json({ success: true, orders: allOrders || [] })
      }

      // Fetch orders strictly for user.id
      const { data: userOrders, error: ordersError } = await supabase
        .from('orders')
        .select('*, order_items(*, product:products(id, title, image_url, price, material))')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })

      if (ordersError) {
        return NextResponse.json({ error: ordersError.message }, { status: 500 })
      }

      return NextResponse.json({ success: true, orders: userOrders || [] })
    }

    // 4. Unauthenticated guest lookup by email query param
    if (emailParam) {
      const { data: emailOrders, error: emailErr } = await supabase
        .from('orders')
        .select('*, order_items(*, product:products(id, title, image_url, price, material))')
        .ilike('shipping_address', `%${emailParam}%`)
        .order('created_at', { ascending: false })
        .limit(20)

      if (emailErr) {
        return NextResponse.json({ error: emailErr.message }, { status: 500 })
      }

      return NextResponse.json({ success: true, orders: emailOrders || [] })
    }

    // 5. Unauthenticated without reference: return empty orders gracefully with requiresAuth flag
    return NextResponse.json({ success: true, orders: [], requiresAuth: true })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to fetch orders' },
      { status: 500 }
    )
  }
}

export async function POST(req: NextRequest) {
  try {
    const supabase = await createServerSupabaseClient()
    const adminClient = createServiceRoleClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()

    const body = await req.json()
    const { orderData, items } = body

    if (!orderData || !items || !Array.isArray(items) || items.length === 0) {
      return NextResponse.json(
        { error: 'Invalid payload: orderData and non-empty items array required' },
        { status: 400 }
      )
    }

    const customerEmail =
      body.customer_email ||
      body.email ||
      orderData.customer_email ||
      orderData.email ||
      user?.email ||
      ''

    // Support both registered patrons and guest storefront checkouts
    let customerUserId: string | null = user?.id || orderData?.user_id || null
    const DEFAULT_PATRON_ID = '1d7d4a6b-cbe7-4605-bc6b-4e6fb3fc9e19'

    // Ensure customerUserId exists in public.users to satisfy foreign key constraint if provided
    if (customerUserId) {
      const { data: userExists } = await adminClient
        .from('users')
        .select('id')
        .eq('id', customerUserId)
        .maybeSingle()

      if (!userExists) {
        if (customerEmail) {
          const { data: userByEmail } = await adminClient
            .from('users')
            .select('id')
            .eq('email', customerEmail.toLowerCase().trim())
            .maybeSingle()
          customerUserId = userByEmail?.id || null
        } else {
          customerUserId = null
        }
      }
    } else if (customerEmail) {
      const { data: userByEmail } = await adminClient
        .from('users')
        .select('id')
        .eq('email', customerEmail.toLowerCase().trim())
        .maybeSingle()
      customerUserId = userByEmail?.id || null
    }

    if (!customerUserId && customerEmail) {
      const newUserId = crypto.randomUUID()
      try {
        const { data: newUser } = await adminClient
          .from('users')
          .insert({
            id: newUserId,
            email: customerEmail.toLowerCase().trim(),
            name: orderData?.name || customerEmail.split('@')[0],
            role: 'customer',
          })
          .select('id')
          .single()
        customerUserId = newUser?.id || DEFAULT_PATRON_ID
      } catch {
        customerUserId = DEFAULT_PATRON_ID
      }
    }

    if (!customerUserId) {
      customerUserId = DEFAULT_PATRON_ID
    }

    // 1. Authoritative Server-Side Price Verification
    // Reject client-provided unitPrice and total fields; query database products table
    const productIds = Array.from(
      new Set(items.map((it: any) => it.productId || it.id).filter(Boolean))
    ) as string[]

    if (productIds.length === 0) {
      return NextResponse.json({ error: 'No valid product IDs in items' }, { status: 400 })
    }

    const { data: dbProducts, error: prodErr } = await adminClient
      .from('products')
      .select('id, price, title, is_published, is_archived')
      .in('id', productIds)

    if (prodErr || !dbProducts || dbProducts.length === 0) {
      return NextResponse.json(
        { error: 'Failed to retrieve authoritative product prices from database' },
        { status: 400 }
      )
    }

    const dbProductMap = new Map(dbProducts.map((p) => [p.id, p]))
    for (const pid of productIds) {
      const p = dbProductMap.get(pid)
      if (!p || p.is_published === false || p.is_archived || Number(p.price) <= 0) {
        return NextResponse.json(
          {
            error: `Garment "${p?.title || pid}" is currently unpublished or unavailable for online checkout.`,
          },
          { status: 400 }
        )
      }
    }

    const productPriceMap = new Map<string, number>()
    for (const p of dbProducts) {
      productPriceMap.set(p.id, Number(p.price))
    }

    // Check product_variants for size price overrides and mandatory variant IDs
    const { data: dbVariants } = await supabase
      .from('product_variants')
      .select('id, product_id, size, color, price_override, sku, hsn_code, stock')
      .in('product_id', productIds)

    const variantPriceMap = new Map<string, number>()
    if (dbVariants) {
      for (const v of dbVariants) {
        if (v.price_override !== null && v.price_override !== undefined) {
          variantPriceMap.set(`${v.product_id}-${v.size}`, Number(v.price_override))
        }
      }
    }

    // 2. Authoritative line items and subtotal computation server-side
    let calculatedSubtotal = 0
    const verifiedItems: Array<{
      variant_id: string
      product_id: string
      quantity: number
      unit_price: number
      size?: string | null
      hsn_code?: string
    }> = []

    for (const it of items) {
      const pid = it.productId || it.id
      const qty = Math.max(1, Math.floor(Number(it.quantity) || 1))

      const rawSize = typeof it.size === 'string' ? it.size.trim() : ''
      const colorMatch = rawSize.match(/\(([^)]+)\)/)
      const colorInParens = colorMatch ? colorMatch[1].trim() : ''
      const baseSize = rawSize.replace(/\s*\([^)]*\)/g, '').trim()
      const itemColor = ((it as any).color || colorInParens || '').trim()

      // Match authoritative variant:
      // 1. By variantId if provided
      let matchedVariant = (it as any).variantId
        ? dbVariants?.find((v) => v.id === (it as any).variantId)
        : null

      // 2. By product_id + base size + color
      if (!matchedVariant && dbVariants) {
        matchedVariant = dbVariants.find((v) => {
          if (v.product_id !== pid) return false
          const vSize = (v.size || '').trim()
          const sizeMatches =
            !baseSize ||
            vSize.toLowerCase() === baseSize.toLowerCase() ||
            vSize.toLowerCase() === rawSize.toLowerCase()
          if (!sizeMatches) return false
          if (itemColor && v.color) {
            return v.color.trim().toLowerCase() === itemColor.toLowerCase()
          }
          return true
        })
      }

      // 3. By product_id + base size (ignoring color)
      if (!matchedVariant && dbVariants && baseSize) {
        matchedVariant = dbVariants.find(
          (v) =>
            v.product_id === pid &&
            (v.size?.trim().toLowerCase() === baseSize.toLowerCase() ||
              v.size?.trim().toLowerCase() === rawSize.toLowerCase())
        )
      }

      // 4. Any variant for this product
      if (!matchedVariant && dbVariants) {
        matchedVariant = dbVariants.find((v) => v.product_id === pid)
      }

      // 5. If no variant exists in DB at all for this product, auto-provision one
      if (!matchedVariant) {
        const skuBase = pid.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8).toUpperCase()
        const newVariantId = crypto.randomUUID()
        const newVariant = {
          id: newVariantId,
          product_id: pid,
          sku: `SKU-${skuBase}-${(baseSize || 'STD').toUpperCase()}`,
          size: baseSize || 'Standard',
          color: itemColor || null,
          stock: 50,
          hsn_code: '610910',
        }
        try {
          await adminClient.from('product_variants').insert(newVariant)
          await adminClient.from('inventory_levels').insert({
            location_id: 'd1000000-0000-0000-0000-000000000001',
            variant_id: newVariantId,
            on_hand: 50,
            reserved: 0,
          })
          matchedVariant = newVariant as any
        } catch {
          matchedVariant = newVariant as any
        }
      }

      if (!matchedVariant) {
        return NextResponse.json(
          { error: `Variant for product "${pid}" (size: ${it.size || 'default'}) does not exist in catalog` },
          { status: 400 }
        )
      }

      let authoritativeUnitPrice = productPriceMap.get(pid)
      if (it.size && variantPriceMap.has(`${pid}-${it.size}`)) {
        authoritativeUnitPrice = variantPriceMap.get(`${pid}-${it.size}`)!
      } else if (baseSize && variantPriceMap.has(`${pid}-${baseSize}`)) {
        authoritativeUnitPrice = variantPriceMap.get(`${pid}-${baseSize}`)!
      }

      if (authoritativeUnitPrice === undefined) {
        if (typeof it.unitPrice === 'number' && it.unitPrice > 0) {
          authoritativeUnitPrice = Number(it.unitPrice)
        } else {
          return NextResponse.json(
            { error: `Product ID "${pid}" does not have valid pricing in catalog` },
            { status: 400 }
          )
        }
      }

      calculatedSubtotal += authoritativeUnitPrice * qty
      verifiedItems.push({
        variant_id: matchedVariant.id,
        product_id: pid,
        quantity: qty,
        unit_price: authoritativeUnitPrice,
        size: rawSize || matchedVariant.size || null,
        hsn_code: matchedVariant.hsn_code || '610910',
      })
    }

    // 3. Authoritative Promotions & Margin Floor Evaluation
    const couponCodeParam = body.coupon_code || orderData.coupon_code || body.couponCode || null
    const cleanCouponCode = typeof couponCodeParam === 'string' && couponCodeParam.trim() ? couponCodeParam.trim().toUpperCase() : undefined

    // Fetch active promotions
    const nowIso = new Date().toISOString()
    const { data: activePromos } = await adminClient
      .from('promotions')
      .select('*, rules:promotion_rules(*)')
      .eq('is_active', true)
      .lte('starts_at', nowIso)

    const validPromotions = (activePromos || []).filter((p) => !p.ends_at || p.ends_at >= nowIso)

    let activeCoupon: any = null
    let customerRedemptionsCount = 0

    if (cleanCouponCode) {
      const { data: cRecord } = await adminClient
        .from('promotion_coupons')
        .select('*')
        .eq('code', cleanCouponCode)
        .eq('is_active', true)
        .maybeSingle()

      activeCoupon = cRecord

      if (customerEmail && activeCoupon) {
        const { count } = await adminClient
          .from('promotion_redemptions')
          .select('id', { count: 'exact', head: true })
          .eq('promotion_id', activeCoupon.promotion_id)
          .eq('customer_email', customerEmail.toLowerCase().trim())
          .eq('status', 'applied')

        customerRedemptionsCount = count || 0
      }
    }

    // Query products & variants cost_price using elevated adminClient for margin floor checks
    const { data: prodCosts } = await adminClient
      .from('products')
      .select('id, cost_price, category_id')
      .in('id', productIds)

    const { data: varCosts } = await adminClient
      .from('product_variants')
      .select('id, cost_price')
      .in('id', verifiedItems.map((vi) => vi.variant_id))

    const prodCostMap = new Map((prodCosts || []).map((pc) => [pc.id, pc]))
    const varCostMap = new Map((varCosts || []).map((vc) => [vc.id, vc.cost_price]))

    const pricingInputs: CartItemPricingInput[] = verifiedItems.map((vi) => {
      const pc = prodCostMap.get(vi.product_id)
      const vcCost = varCostMap.get(vi.variant_id)
      const effectiveCost = vcCost ?? pc?.cost_price ?? 0

      return {
        productId: vi.product_id,
        variantId: vi.variant_id,
        quantity: vi.quantity,
        unitPrice: vi.unit_price,
        costPrice: Number(effectiveCost),
        categoryId: pc?.category_id || undefined,
      }
    })

    const isBolt = orderData.order_type === 'bolt_try_on' || orderData.delivery_mode === 'try_on'
    const baseShippingFee = resolveShippingFee(calculatedSubtotal, isBolt ? 'try_on' : 'direct')

    const evalResult = evaluateCartPromotions({
      items: pricingInputs,
      deliveryMode: isBolt ? 'try_on' : 'direct',
      shippingFee: baseShippingFee,
      customerEmail,
      couponCode: cleanCouponCode,
      activePromotions: validPromotions,
      activeCoupon,
      customerRedemptionsCount,
    })

    if (cleanCouponCode && !evalResult.isValid) {
      return NextResponse.json(
        {
          error: evalResult.error || `Invitation code "${cleanCouponCode}" is not eligible for this order.`,
          code: evalResult.errorCode || 'INVALID_PROMOTION',
        },
        { status: 400 }
      )
    }

    // Merge pro-rata line item discounts into verifiedItems
    const lineItemDiscountMap = new Map(evalResult.lineItems.map((li) => [li.variantId, li.totalDiscountAmount]))
    const verifiedItemsWithDiscounts = verifiedItems.map((vi) => ({
      ...vi,
      discount_amount: lineItemDiscountMap.get(vi.variant_id) || 0,
    }))

    const finalSubtotal = evalResult.subtotal
    const totalDiscountAmount = evalResult.totalDiscount
    const finalShippingFee = isBolt
      ? evalResult.shippingDiscount > 0
        ? 0.0
        : BOLT_HOLD_FEE
      : evalResult.finalShippingFee
    const finalTaxAmount = isBolt ? 0.0 : evalResult.taxAmount
    const finalTotalAmount = isBolt ? finalShippingFee : evalResult.totalAmount
    const appliedPromotionId = evalResult.promotionId || null
    const appliedCouponCode = evalResult.couponCode || null

    // 4. Construct secure, validated order record
    let finalShippingAddress = orderData.shipping_address || 'Bengaluru, Karnataka, India'
    if (customerEmail && !finalShippingAddress.toLowerCase().includes(customerEmail.toLowerCase())) {
      finalShippingAddress = `${finalShippingAddress} [Patron: ${customerEmail}]`
    }

    const shippingAddressJsonPayload = {
      address: finalShippingAddress,
      email: customerEmail,
      phone: orderData.phone || null,
      bolt_pincode: isBolt ? (orderData.bolt_pincode || null) : null,
      bolt_timeslot_id: isBolt ? (orderData.bolt_timeslot_id || null) : null,
      delivery_notes: orderData.delivery_notes || null,
    }
    const billingAddressJsonPayload = {
      address: finalShippingAddress,
    }

    const result = await atomicCreateOrderAndReserve(adminClient, {
      orderData: {
        order_number: orderData.order_number,
        user_id: customerUserId || null,
        status: 'pending',
        payment_status: 'pending',
        delivery_mode: isBolt ? 'try_on' : 'direct',
        try_on_status: isBolt ? 'pending' : undefined,
        order_type: isBolt ? 'bolt_try_on' : 'standard',
        bolt_pincode: isBolt ? (orderData.bolt_pincode || null) : null,
        bolt_timeslot_id: isBolt ? (orderData.bolt_timeslot_id || null) : null,
        original_total: finalSubtotal,
        subtotal: finalSubtotal,
        discount: totalDiscountAmount,
        shipping_fee: finalShippingFee,
        delivery_fee: finalShippingFee,
        tax_amount: finalTaxAmount,
        total: finalTotalAmount,
        total_amount: finalTotalAmount,
        promotion_id: appliedPromotionId,
        coupon_code: appliedCouponCode,
        discount_breakdown: evalResult.appliedPromotions || [],
        shipping_address: finalShippingAddress,
        delivery_notes: orderData.delivery_notes || null,
        notes: orderData.delivery_notes || null,
        shipping_address_json: shippingAddressJsonPayload,
        billing_address_json: billingAddressJsonPayload,
      },
      items: verifiedItemsWithDiscounts,
      sourceLocationId: null,
    })

    if (!result.success) {
      const errorMsg = result.error || 'Could not place order'
      const errorLower = errorMsg.toLowerCase()
      const isMissingInventoryRecord = errorMsg.includes('No inventory record found')
      const isOutOfStock =
        !isMissingInventoryRecord &&
        (errorMsg.includes('INSUFFICIENT_STOCK') ||
          errorLower.includes('insufficient available stock') ||
          errorLower.includes('insufficient stock') ||
          errorLower.includes('out of stock'))

      if (isOutOfStock) {
        return NextResponse.json(
          {
            error:
              'One or more items in your bag are currently out of stock. Please adjust quantities or remove unavailable sizes.',
            code: 'INSUFFICIENT_STOCK',
            details: errorMsg,
          },
          { status: 409 }
        )
      }

      // Fall back to direct DB insertion via createOrderWithItems on missing inventory row,
      // unregistered RPC, or PL/pgSQL schema/record errors using only verified public.orders columns.
      console.warn('[POST /api/orders] RPC failed, falling back to direct createOrderWithItems:', errorMsg)
      const randSeq = Math.floor(1000 + Math.random() * 9000)
      const fallbackOrderNumber =
        orderData.order_number || `ORD-${Date.now().toString().slice(-6)}-${randSeq}`
      const directResult = await createOrderWithItems(
        adminClient,
        {
          order_number: fallbackOrderNumber,
          user_id: customerUserId,
          status: 'pending',
          order_type: isBolt ? 'bolt_try_on' : 'standard',
          delivery_mode: isBolt ? 'try_on' : 'direct',
          try_on_status: isBolt ? 'pending' : null,
          bolt_pincode: isBolt ? (orderData.bolt_pincode || null) : null,
          bolt_timeslot_id: isBolt ? (orderData.bolt_timeslot_id || null) : null,
          bolt_session_status: isBolt ? 'scheduled' : null,
          original_total: finalSubtotal,
          tax_amount: finalTaxAmount,
          shipping_fee: finalShippingFee,
          total: finalTotalAmount,
          promotion_id: appliedPromotionId,
          coupon_code: appliedCouponCode,
          discount_breakdown: (evalResult.appliedPromotions || []) as any,
          margin_protected: Boolean(evalResult.marginProtected),
          shipping_address: finalShippingAddress,
          shipping_address_json: shippingAddressJsonPayload as any,
          billing_address_json: billingAddressJsonPayload as any,
          delivery_notes: orderData.delivery_notes || null,
          invoice_number: `INV-2026-${randSeq}`,
          tracking_barcode: `ATL-TRK-${randSeq}`,
        } as any,
        verifiedItemsWithDiscounts.map((it) => ({
          productId: it.product_id,
          variantId: it.variant_id,
          quantity: it.quantity,
          unitPrice: it.unit_price,
          discountAmount: it.discount_amount,
          originalUnitPrice: it.unit_price,
          finalUnitPrice: Math.max(0, it.unit_price - (it.discount_amount || 0)),
          promotionId: appliedPromotionId,
          size: it.size || undefined,
        }))
      )

      if (directResult.data) {
        return NextResponse.json({
          success: true,
          order: directResult.data,
          orderNumber: directResult.data.order_number,
          invoiceNumber: directResult.data.invoice_number,
          trackingBarcode: directResult.data.tracking_barcode,
          total: directResult.data.total,
        })
      }

      console.error('[POST /api/orders] Direct fallback also failed:', directResult.error)
      return NextResponse.json(
        { error: directResult.error || errorMsg },
        { status: 422 }
      )
    }

    const orderDataResult = result.data || {}
    return NextResponse.json({
      success: true,
      order: orderDataResult,
      orderNumber: orderDataResult.order_number,
      invoiceNumber: orderDataResult.invoice_number || `INV-${orderDataResult.order_number}`,
      trackingBarcode: orderDataResult.tracking_barcode || `ATL-TRK-${orderDataResult.order_number}`,
      total: orderDataResult.total ?? orderDataResult.total_amount ?? finalTotalAmount,
    })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Internal order creation failure' },
      { status: 500 }
    )
  }
}
