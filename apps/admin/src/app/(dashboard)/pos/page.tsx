'use client'

import React, { useState, useEffect, useMemo, useCallback } from 'react'
import { createBrowserClient } from '@repo/supabase/browser'
import {
  getLocationShelves,
  getAllProductsAdmin,
  getVariantByBarcodeOrSku,
  type Shelf,
  type QcStatus,
} from '@repo/supabase/utils'
import { useLocation } from '@/context/LocationContext'
import { useBarcodeScanner } from '@/lib/useBarcodeScanner'
import { PosReceiptModal, type PosReceiptData } from '@/components/ui/PrintTemplates'

// Modular Luxury POS UI Components
import { type CartItem, type ParkedCart, type PaymentMethod } from '@/components/pos/PosTypes'
import { PosHeader } from '@/components/pos/PosHeader'
import { PosCatalog, type PosProductWithLocation } from '@/components/pos/PosCatalog'
import { PosCart } from '@/components/pos/PosCart'
import { PosSettlement, type SplitTenderMethod } from '@/components/pos/PosSettlement'
import { PosBorisModal } from '@/components/pos/PosBorisModal'
import { PosShiftModal } from '@/components/pos/PosShiftModal'
import { PosShortcutsModal } from '@/components/pos/PosShortcutsModal'

export default function PosTerminalPage() {
  const {
    locations,
    activeLocation,
    setActiveLocation,
    activeLocationCode,
    activePosSession,
    setActivePosSession,
  } = useLocation()

  // 1. Terminal & Shift State
  const [terminalId] = useState('REG-01')
  const [cashierName, setCashierName] = useState('Counter Operator')
  const [openingFloat] = useState(500.0)
  const [cashSales, setCashSales] = useState(0)
  const [cardSales, setCardSales] = useState(0)
  const [upiSales, setUpiSales] = useState(0)

  useEffect(() => {
    let active = true
    async function resolveOperator() {
      try {
        const supabase = createBrowserClient()
        const {
          data: { user },
        } = await supabase.auth.getUser()
        if (!user || !active) return
        const displayName =
          (user.user_metadata?.name as string | undefined) ||
          user.email?.split('@')[0] ||
          'Counter Operator'
        setCashierName(displayName)
      } catch {
        // Keep Counter Operator label in dev bypass
      }
    }
    resolveOperator()
    return () => {
      active = false
    }
  }, [])

  // 2. Hardware Scanner Heartbeat
  const [scannerActive, setScannerActive] = useState(false)
  const [lastScannedBarcode, setLastScannedBarcode] = useState<string | null>(null)
  const [toastMessage, setToastMessage] = useState<string | null>(null)

  const showToast = (msg: string) => {
    setToastMessage(msg)
    setTimeout(() => setToastMessage(null), 4000)
  }

  // 3. Modals & Mode Controls
  const [borisModalOpen, setBorisModalOpen] = useState(false)
  const [shiftModalOpen, setShiftModalOpen] = useState(false)
  const [shortcutsModalOpen, setShortcutsModalOpen] = useState(false)
  const [receiptData, setReceiptData] = useState<PosReceiptData | null>(null)

  // 4. Catalog & Physical Shelves State
  const [products, setProducts] = useState<PosProductWithLocation[]>([])
  const [boutiqueShelves, setBoutiqueShelves] = useState<Shelf[]>([])

  // 5. Multi-Cart Parking System
  const [activeCartIndex, setActiveCartIndex] = useState(0)
  const [carts, setCarts] = useState<ParkedCart[]>([
    {
      id: 'cart-1',
      name: 'Register 1',
      items: [],
      customerName: '',
      customerPhone: '',
      customerEmail: '',
      customerGstin: '',
      customerDiscountPercent: 0,
    },
    {
      id: 'cart-2',
      name: 'Parked A',
      items: [],
      customerName: '',
      customerPhone: '',
      customerEmail: '',
      customerGstin: '',
      customerDiscountPercent: 0,
    },
    {
      id: 'cart-3',
      name: 'Parked B',
      items: [],
      customerName: '',
      customerPhone: '',
      customerEmail: '',
      customerGstin: '',
      customerDiscountPercent: 0,
    },
  ])

  // 6. Payment Settlement State
  const [paymentMode, setPaymentMode] = useState<PaymentMethod>('upi')
  const [cashTendered, setCashTendered] = useState<string>('')
  const [cardAuthRef, setCardAuthRef] = useState('')
  const [upiRefNumber, setUpiRefNumber] = useState('')
  const [splitMethod1, setSplitMethod1] = useState<SplitTenderMethod>('cash')
  const [splitAmount1, setSplitAmount1] = useState<string>('')
  const [splitMethod2, setSplitMethod2] = useState<SplitTenderMethod>('upi')
  const [splitAmount2, setSplitAmount2] = useState<string>('')
  const [isCheckingOut, setIsCheckingOut] = useState(false)
  const [checkoutError, setCheckoutError] = useState<string | null>(null)

  // Active Cart Reference
  const activeCart = carts[activeCartIndex] || carts[0]

  // Primary Sales Floor Shelf Reference
  const floorShelf = useMemo(() => {
    return boutiqueShelves.find((s) => s.coordinate.includes('FLR')) || boutiqueShelves[0]
  }, [boutiqueShelves])

  const floorShelfCoordinate = floorShelf?.coordinate || 'FLR-A-01-A1'
  const floorShelfId = floorShelf?.id || null

  // Load Catalog (real variants + per-location shelf stock) & Shelves
  const loadPosData = useCallback(async () => {
    try {
      const supabase = createBrowserClient()
      const targetLocId =
        activeLocation === 'ALL' ? (locations[0]?.id || '') : activeLocation.id
      const invUrl = targetLocId
        ? `/api/admin/storefront-inventory?locationId=${encodeURIComponent(targetLocId)}`
        : '/api/admin/storefront-inventory'
      const invRes = await fetch(invUrl, { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null)
      const allProds: PosProductWithLocation[] = Array.isArray(invRes?.products)
        ? invRes.products
        : ((await getAllProductsAdmin(supabase)) as PosProductWithLocation[])
      setProducts(allProds.filter((p) => !p.is_archived && Number(p.price) > 0))

      if (targetLocId) {
        const shelves = await getLocationShelves(supabase, targetLocId)
        setBoutiqueShelves(shelves)
      }
    } catch {
      // Continue gracefully
    }
  }, [activeLocation, locations])

  useEffect(() => {
    loadPosData()
  }, [loadPosData])

  // Add Item to Cart
  const handleAddToCart = (
    variantId: string,
    productId: string,
    title: string,
    size: string,
    sku: string,
    price: number,
    imageUrl?: string | null,
    category?: string | null,
    material?: string | null,
    isEndlessAisle = false,
    originLocCode = activeLocationCode,
    shelfId?: string | null,
    shelfCoordinate?: string | null
  ) => {
    setCarts((prev) =>
      prev.map((cart, idx) => {
        if (idx !== activeCartIndex) return cart

        const existing = cart.items.find((it) => it.variantId === variantId)
        if (existing) {
          return {
            ...cart,
            items: cart.items.map((it) =>
              it.variantId === variantId ? { ...it, quantity: it.quantity + 1 } : it
            ),
          }
        }

        const newItem: CartItem = {
          variantId,
          productId,
          title,
          size,
          sku,
          price,
          quantity: 1,
          discountPercent: 0,
          shelfId: shelfId || floorShelfId || '',
          shelfCoordinate: shelfCoordinate || floorShelfCoordinate,
          imageUrl,
          category,
          material,
          isEndlessAisle,
          originLocationCode: originLocCode,
        }

        return {
          ...cart,
          items: [...cart.items, newItem],
        }
      })
    )
  }

  // Authoritative Barcode-First Scanner Resolution (Direct product_variants.barcode / sku lookup)
  const handleBarcodeScan = useCallback(
    async (scanned: string) => {
      const code = scanned.trim().toUpperCase()
      if (!code) return

      setScannerActive(true)
      setLastScannedBarcode(code)
      setTimeout(() => setScannerActive(false), 1500)

      try {
        const supabase = createBrowserClient()
        const result = await getVariantByBarcodeOrSku(supabase, code)

        if (result.success && result.variant) {
          const v = result.variant
          const p = v.product || {}
          const catalogProd = products.find((prod) => prod.id === v.product_id)
          const catalogVariant = catalogProd?.variants?.find((cv) => cv.id === v.id)
          const localQty = catalogVariant?.local_stock ?? 0
          handleAddToCart(
            v.id,
            v.product_id,
            p.title || 'Atelier Luxury Piece',
            v.size || 'M',
            v.sku,
            Number(v.price_override || p.price) || 0,
            p.image_url,
            p.category,
            p.material,
            localQty <= 0,
            localQty <= 0 ? 'BLR-WH01' : activeLocationCode,
            catalogVariant?.primary_shelf_id || floorShelfId,
            catalogVariant?.primary_shelf_coordinate || floorShelfCoordinate
          )
          showToast(`Added to cart: ${p.title} (${v.sku}) - Size ${v.size || 'M'}`)
        } else {
          showToast(`Barcode not found: "${code}". No matching product variant in catalog.`)
        }
      } catch {
        showToast(`Lookup error for barcode: "${code}"`)
      }
    },
    [activeLocationCode, floorShelfCoordinate, floorShelfId, products]
  )

  useBarcodeScanner({
    onScan: (scanned) => {
      handleBarcodeScan(scanned)
    },
  })

  // Cart Quantities & Modifications
  const handleUpdateQuantity = (variantId: string, delta: number) => {
    setCarts((prev) =>
      prev.map((cart, idx) => {
        if (idx !== activeCartIndex) return cart
        return {
          ...cart,
          items: cart.items
            .map((it) => {
              if (it.variantId === variantId) {
                const nextQty = it.quantity + delta
                return nextQty > 0 ? { ...it, quantity: nextQty } : null
              }
              return it
            })
            .filter(Boolean) as CartItem[],
        }
      })
    )
  }

  const handleRemoveItem = (variantId: string) => {
    setCarts((prev) =>
      prev.map((cart, idx) => {
        if (idx !== activeCartIndex) return cart
        return {
          ...cart,
          items: cart.items.filter((it) => it.variantId !== variantId),
        }
      })
    )
  }

  const handleUpdateLineDiscount = (variantId: string, percent: number) => {
    setCarts((prev) =>
      prev.map((cart, idx) => {
        if (idx !== activeCartIndex) return cart
        return {
          ...cart,
          items: cart.items.map((it) =>
            it.variantId === variantId
              ? { ...it, discountPercent: Math.min(100, Math.max(0, percent)) }
              : it
          ),
        }
      })
    )
  }

  const handleClearCart = (index: number) => {
    setCarts((prev) =>
      prev.map((cart, idx) => {
        if (idx !== index) return cart
        return {
          ...cart,
          items: [],
          customerName: '',
          customerPhone: '',
          customerEmail: '',
          customerGstin: '',
          customerDiscountPercent: 0,
        }
      })
    )
  }

  const handleAddCart = () => {
    if (carts.length >= 5) return
    const newIdx = carts.length + 1
    const newCart: ParkedCart = {
      id: `cart-${Date.now()}`,
      name: `Parked ${String.fromCharCode(64 + newIdx)}`,
      items: [],
      customerName: '',
      customerPhone: '',
      customerEmail: '',
      customerGstin: '',
      customerDiscountPercent: 0,
    }
    setCarts((prev) => [...prev, newCart])
    setActiveCartIndex(carts.length)
  }

  // Patron Data Mutators
  const handleChangeCustomerName = (val: string) => {
    setCarts((prev) =>
      prev.map((c, idx) => (idx === activeCartIndex ? { ...c, customerName: val } : c))
    )
  }
  const handleChangeCustomerPhone = (val: string) => {
    setCarts((prev) =>
      prev.map((c, idx) => (idx === activeCartIndex ? { ...c, customerPhone: val } : c))
    )
  }
  const handleChangeCustomerEmail = (val: string) => {
    setCarts((prev) =>
      prev.map((c, idx) => (idx === activeCartIndex ? { ...c, customerEmail: val } : c))
    )
  }
  const handleChangeCustomerGstin = (val: string) => {
    setCarts((prev) =>
      prev.map((c, idx) => (idx === activeCartIndex ? { ...c, customerGstin: val } : c))
    )
  }
  const handleChangeCustomerDiscountPercent = (val: number) => {
    setCarts((prev) =>
      prev.map((c, idx) =>
        idx === activeCartIndex ? { ...c, customerDiscountPercent: val } : c
      )
    )
  }

  // Cart Financials
  const { subtotal, discountAmount, grandTotal, cgst, sgst } = useMemo(() => {
    if (!activeCart || activeCart.items.length === 0) {
      return { subtotal: 0, discountAmount: 0, grandTotal: 0, cgst: 0, sgst: 0 }
    }

    let gross = 0
    let discounted = 0

    activeCart.items.forEach((it) => {
      const lineGross = it.price * it.quantity
      gross += lineGross

      const effectiveDisc = Math.max(it.discountPercent, activeCart.customerDiscountPercent)
      const lineNet = lineGross * (1 - effectiveDisc / 100)
      discounted += lineNet
    })

    const discTotal = Math.max(0, gross - discounted)
    const tax = discounted * 0.12 // 12% total GST (6% CGST + 6% SGST)
    const halfTax = tax / 2
    const total = discounted + tax

    return {
      subtotal: gross,
      discountAmount: discTotal,
      grandTotal: total,
      cgst: halfTax,
      sgst: halfTax,
    }
  }, [activeCart])

  const changeDue = useMemo(() => {
    const tendered = parseFloat(cashTendered) || 0
    return Math.max(0, tendered - grandTotal)
  }, [cashTendered, grandTotal])

  // Checkout Execution via Authenticated Idempotent BFF Endpoint
  const handleCheckout = useCallback(async () => {
    if (!activeCart || activeCart.items.length === 0) return

    const targetLocId =
      activeLocation === 'ALL' ? locations[0]?.id || '' : activeLocation.id
    if (!targetLocId) {
      setCheckoutError('Select a boutique location before settling checkout.')
      return
    }

    if (paymentMode === 'cash') {
      const tendered = parseFloat(cashTendered)
      if (!Number.isFinite(tendered) || tendered < grandTotal - 0.01) {
        setCheckoutError(
          `Cash tendered (₹${Number.isFinite(tendered) ? tendered.toFixed(2) : '0.00'}) cannot be less than total payable (₹${grandTotal.toFixed(2)}).`
        )
        return
      }
    }

    const splitAmt1 = parseFloat(splitAmount1) || 0
    const splitAmt2 = parseFloat(splitAmount2) || 0
    if (paymentMode === 'split') {
      if (splitAmt1 <= 0 || splitAmt2 <= 0) {
        setCheckoutError('Enter positive amounts for both split tenders.')
        return
      }
      if (Math.abs(splitAmt1 + splitAmt2 - grandTotal) >= 0.01) {
        setCheckoutError(
          `Split tender sum (₹${(splitAmt1 + splitAmt2).toFixed(2)}) must equal total payable (₹${grandTotal.toFixed(2)}).`
        )
        return
      }
    }

    setIsCheckingOut(true)
    setCheckoutError(null)

    try {
      const paymentDetails: Record<string, any> =
        paymentMode === 'split'
          ? {
              split_tenders: [
                { method: splitMethod1, amount: splitAmt1 },
                { method: splitMethod2, amount: splitAmt2 },
              ],
            }
          : {
              tendered:
                paymentMode === 'cash'
                  ? parseFloat(cashTendered) || grandTotal
                  : grandTotal,
              change: changeDue,
              cardRef: cardAuthRef || undefined,
              upiRef: upiRefNumber || undefined,
            }

      const response = await fetch('/api/admin/pos/checkout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key':
            typeof crypto !== 'undefined' && crypto.randomUUID
              ? crypto.randomUUID()
              : `${Date.now()}-${Math.random()}`,
        },
        body: JSON.stringify({
          locationId: targetLocId,
          posSessionId: activePosSession?.id || null,
          terminalId,
          customerId: null,
          customerInfo: {
            name: activeCart.customerName || 'Walk-in Client',
            phone: activeCart.customerPhone || '9999999999',
            email: activeCart.customerEmail || undefined,
            gstin: activeCart.customerGstin || undefined,
          },
          cartItems: activeCart.items.map((it) => {
            const effectiveDisc = Math.max(it.discountPercent, activeCart.customerDiscountPercent)
            const discountAmt = it.price * (effectiveDisc / 100)
            return {
              variant_id: it.variantId,
              quantity: it.quantity,
              shelf_id: it.shelfId || floorShelfId || null,
              unit_price: it.price,
              discount: discountAmt,
              hsn_code: '6201.11',
            }
          }),
          paymentMethod: paymentMode,
          paymentDetails,
          subtotal,
          taxAmount: cgst + sgst,
          discountAmount,
          total: grandTotal,
          isEndlessAisle: activeCart.items.some((it) => it.isEndlessAisle),
        }),
      })

      const res = await response.json()
      if (!response.ok || !res.success) {
        throw new Error(res.error || 'Checkout failed')
      }

      if (res.posSessionId && (!activePosSession || activePosSession.id !== res.posSessionId)) {
        setActivePosSession({
          ...(activePosSession || ({} as any)),
          id: res.posSessionId,
          location_id: targetLocId,
          terminal_id: terminalId,
          is_active: true,
        })
      }

      // Record Shift Totals using actual split tender amounts
      if (paymentMode === 'cash') {
        setCashSales((prev) => prev + grandTotal)
      } else if (paymentMode === 'card') {
        setCardSales((prev) => prev + grandTotal)
      } else if (paymentMode === 'upi') {
        setUpiSales((prev) => prev + grandTotal)
      } else if (paymentMode === 'split') {
        const tenders = [
          { method: splitMethod1, amount: splitAmt1 },
          { method: splitMethod2, amount: splitAmt2 },
        ]
        for (const t of tenders) {
          if (t.method === 'cash') setCashSales((prev) => prev + t.amount)
          else if (t.method === 'card') setCardSales((prev) => prev + t.amount)
          else if (t.method === 'upi') setUpiSales((prev) => prev + t.amount)
        }
      }

      // Open Instant 80mm ESC/POS Thermal Receipt
      const receipt: PosReceiptData = {
        receiptNumber: res.orderNumber || 'POS-RECEIPT',
        invoiceNumber: res.invoiceNumber || 'INV-POS',
        storeName:
          activeLocation === 'ALL'
            ? 'Atelier Flagship Boutique'
            : activeLocation.name,
        storeCode: activeLocationCode,
        storeGstin:
          activeLocation !== 'ALL' && activeLocation.gstin
            ? activeLocation.gstin
            : '29AAAAA0000A1Z5',
        storeAddress:
          activeLocation !== 'ALL'
            ? `${activeLocation.address_line1}, ${activeLocation.city}`
            : '100 Feet Road, HAL 2nd Stage, Indiranagar, Bengaluru',
        cashierName,
        terminalId,
        timestamp: new Date().toLocaleString(),
        customerName: activeCart.customerName || 'Walk-in Client',
        customerPhone: activeCart.customerPhone || undefined,
        customerGstin: activeCart.customerGstin || undefined,
        items: activeCart.items.map((it) => ({
          title: it.title,
          size: it.size,
          sku: it.sku,
          quantity: it.quantity,
          price: it.price,
          discount: Math.max(it.discountPercent, activeCart.customerDiscountPercent),
          hsn: '6201.11',
        })),
        subtotal,
        discountAmount,
        cgst,
        sgst,
        grandTotal,
        paymentMode,
        tenderedAmount:
          paymentMode === 'cash'
            ? parseFloat(cashTendered) || grandTotal
            : undefined,
        changeDue: paymentMode === 'cash' ? changeDue : undefined,
        cardRefNumber: cardAuthRef || undefined,
        upiRefNumber: upiRefNumber || undefined,
      }

      setReceiptData(receipt)

      // Clear checked out cart & reset inputs
      handleClearCart(activeCartIndex)
      setCashTendered('')
      setCardAuthRef('')
      setUpiRefNumber('')
      setSplitAmount1('')
      setSplitAmount2('')
      loadPosData()
    } catch (err: any) {
      setCheckoutError(err?.message || 'Transaction settlement failed')
    } finally {
      setIsCheckingOut(false)
    }
  }, [
    activeCart,
    activeLocation,
    activeLocationCode,
    activePosSession,
    cashierName,
    cashTendered,
    changeDue,
    cardAuthRef,
    cgst,
    discountAmount,
    floorShelfId,
    grandTotal,
    loadPosData,
    locations,
    paymentMode,
    sgst,
    splitAmount1,
    splitAmount2,
    splitMethod1,
    splitMethod2,
    subtotal,
    terminalId,
    upiRefNumber,
    activeCartIndex,
  ])

  // Handle BORIS Return Execution via Authenticated Idempotent BFF Endpoint
  const handleBorisSubmit = async (payload: {
    orderId: string
    orderItemId: string
    condition: QcStatus
    refundMode: 'store_credit' | 'original_payment'
    notes: string
  }) => {
    const targetLocId =
      activeLocation === 'ALL' ? (locations[0]?.id || '') : activeLocation.id
    if (!targetLocId) {
      return { success: false, message: 'Select a boutique location before executing BORIS return.' }
    }

    const response = await fetch('/api/admin/pos/boris', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key':
          typeof crypto !== 'undefined' && crypto.randomUUID
            ? crypto.randomUUID()
            : `${Date.now()}-${Math.random()}`,
      },
      body: JSON.stringify({
        orderId: payload.orderId,
        orderItemId: payload.orderItemId,
        locationId: targetLocId,
        targetShelfId: payload.condition === 'accepted' ? floorShelfId : null,
        condition: payload.condition,
        refundMode: payload.refundMode,
        notes: payload.notes,
      }),
    })

    const res = await response.json()
    if (!response.ok || !res.success) {
      return { success: false, message: res.error || 'BORIS return failed' }
    }

    loadPosData()
    return {
      success: true,
      message: `Return settled! Routed to ${res.restockedShelfCoordinate || floorShelfCoordinate}. Refund Mode: ${payload.refundMode}.`,
    }
  }

  // Keyboard Shortcuts Listener
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // ⌘ + Enter or Ctrl + Enter -> Settle Transaction
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault()
        if (activeCart?.items.length > 0 && !isCheckingOut) {
          handleCheckout()
        }
      }
      // Ctrl + 1..3 -> Switch Cart
      if (e.ctrlKey && e.key >= '1' && e.key <= '5') {
        const targetIdx = parseInt(e.key, 10) - 1
        if (targetIdx < carts.length) {
          e.preventDefault()
          setActiveCartIndex(targetIdx)
        }
      }
      // ? -> Shortcuts cheat sheet
      if (e.key === '?' && !['INPUT', 'TEXTAREA'].includes((e.target as any)?.tagName)) {
        e.preventDefault()
        setShortcutsModalOpen((prev) => !prev)
      }
      // F1 or / -> Focus Garment & Barcode Search
      if (
        (e.key === 'F1' || e.key === '/') &&
        !['INPUT', 'TEXTAREA'].includes((e.target as any)?.tagName)
      ) {
        e.preventDefault()
        const searchEl = document.querySelector<HTMLInputElement>(
          'input[placeholder*="Search" i], input[placeholder*="Barcode" i]'
        )
        searchEl?.focus()
      }
      // Esc -> Close open dialogs
      if (e.key === 'Escape') {
        setReceiptData(null)
        setBorisModalOpen(false)
        setShiftModalOpen(false)
        setShortcutsModalOpen(false)
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [activeCart, isCheckingOut, handleCheckout, carts.length])

  return (
    <div className="space-y-3 font-sans pb-12 select-none">
      {/* 1. Sleek Modern Header Bar */}
      <PosHeader
        locations={locations}
        activeLocation={activeLocation}
        activeLocationCode={activeLocationCode}
        setActiveLocation={setActiveLocation}
        terminalId={terminalId}
        cashierName={cashierName}
        openingFloat={openingFloat}
        scannerActive={scannerActive}
        lastScannedBarcode={lastScannedBarcode}
        borisMode={borisModalOpen}
        shiftActive={Boolean(activePosSession?.is_active)}
        onToggleBoris={() => setBorisModalOpen((prev) => !prev)}
        onOpenShiftModal={() => setShiftModalOpen(true)}
        onOpenShortcutsModal={() => setShortcutsModalOpen(true)}
      />

      {toastMessage && (
        <div className="p-2.5 bg-chrome-850 border border-cyan-500/60 text-cyan-300 text-xs flex justify-between items-center shadow-lg font-mono">
          <span className="font-semibold">{toastMessage}</span>
          <button onClick={() => setToastMessage(null)} className="text-zinc-400 hover:text-white font-bold ml-4">
            ×
          </button>
        </div>
      )}

      {/* 2. Main High-Speed Split View */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
        {/* Left Column: Garment Catalog & Filter Matrix (60% width) */}
        <div className="lg:col-span-7 xl:col-span-7 h-[calc(100vh-140px)] min-h-[580px]">
          <PosCatalog
            products={products}
            boutiqueShelves={boutiqueShelves}
            activeLocationCode={activeLocationCode}
            onAddToCart={handleAddToCart}
            onBarcodeScanSubmit={handleBarcodeScan}
          />
        </div>

        {/* Right Column: Register Manifest & Payment Settlement (40% width) */}
        <div className="lg:col-span-5 xl:col-span-5 space-y-3">
          {/* Active Cart & Patron Manager */}
          <PosCart
            carts={carts}
            activeCartIndex={activeCartIndex}
            onSelectCart={setActiveCartIndex}
            onAddCart={handleAddCart}
            onClearCart={handleClearCart}
            onUpdateQuantity={handleUpdateQuantity}
            onRemoveItem={handleRemoveItem}
            onUpdateLineDiscount={handleUpdateLineDiscount}
            customerName={activeCart?.customerName || ''}
            customerPhone={activeCart?.customerPhone || ''}
            customerEmail={activeCart?.customerEmail || ''}
            customerGstin={activeCart?.customerGstin || ''}
            customerDiscountPercent={activeCart?.customerDiscountPercent || 0}
            onChangeCustomerName={handleChangeCustomerName}
            onChangeCustomerPhone={handleChangeCustomerPhone}
            onChangeCustomerEmail={handleChangeCustomerEmail}
            onChangeCustomerGstin={handleChangeCustomerGstin}
            onChangeCustomerDiscountPercent={handleChangeCustomerDiscountPercent}
          />

          {/* Payment Settlement Pad & Atomic RPC Trigger */}
          <PosSettlement
            subtotal={subtotal}
            discountAmount={discountAmount}
            cgst={cgst}
            sgst={sgst}
            grandTotal={grandTotal}
            paymentMode={paymentMode}
            onChangePaymentMode={setPaymentMode}
            cashTendered={cashTendered}
            onChangeCashTendered={setCashTendered}
            changeDue={changeDue}
            cardAuthRef={cardAuthRef}
            onChangeCardAuthRef={setCardAuthRef}
            upiRefNumber={upiRefNumber}
            onChangeUpiRefNumber={setUpiRefNumber}
            splitMethod1={splitMethod1}
            onChangeSplitMethod1={setSplitMethod1}
            splitAmount1={splitAmount1}
            onChangeSplitAmount1={setSplitAmount1}
            splitMethod2={splitMethod2}
            onChangeSplitMethod2={setSplitMethod2}
            splitAmount2={splitAmount2}
            onChangeSplitAmount2={setSplitAmount2}
            isCheckingOut={isCheckingOut}
            checkoutError={checkoutError}
            onCheckout={handleCheckout}
            hasItems={Boolean(activeCart?.items && activeCart.items.length > 0)}
          />
        </div>
      </div>

      {/* 3. ESC/POS 80mm Thermal Receipt Modal */}
      {receiptData && (
        <PosReceiptModal
          isOpen={Boolean(receiptData)}
          onClose={() => setReceiptData(null)}
          data={receiptData}
        />
      )}

      {/* 4. BORIS Return Modal */}
      <PosBorisModal
        isOpen={borisModalOpen}
        onClose={() => setBorisModalOpen(false)}
        locationId={activeLocation === 'ALL' ? (locations[0]?.id || '') : activeLocation.id}
        activeLocationCode={activeLocationCode}
        floorShelfCoordinate={floorShelfCoordinate}
        onSubmitReturn={handleBorisSubmit}
      />

      {/* 5. Shift & Cash Drawer Reconciliation Modal */}
      <PosShiftModal
        isOpen={shiftModalOpen}
        onClose={() => setShiftModalOpen(false)}
        terminalId={terminalId}
        cashierName={cashierName}
        openingFloat={openingFloat}
        cashSales={cashSales}
        cardSales={cardSales}
        upiSales={upiSales}
        onCloseShift={async (cashDrop) => {
          const targetLocId = activeLocation === 'ALL' ? locations[0]?.id || '' : activeLocation.id
          if (!targetLocId) return
          const res = await fetch('/api/admin/pos/shift', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              sessionId: activePosSession?.id || null,
              locationId: targetLocId,
              terminalId,
              cashDrop,
            }),
          })
          if (res.ok) {
            setActivePosSession(null)
            setCashSales(0)
            setCardSales(0)
            setUpiSales(0)
            setToastMessage('POS shift reconciled and closed in ledger.')
          }
        }}
      />

      {/* 6. Keyboard Shortcuts Cheat Sheet */}
      <PosShortcutsModal
        isOpen={shortcutsModalOpen}
        onClose={() => setShortcutsModalOpen(false)}
      />
    </div>
  )
}
