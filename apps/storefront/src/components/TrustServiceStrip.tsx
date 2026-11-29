'use client'

import React from 'react'
import Link from 'next/link'
import {
  ArrowUpRight,
  PackageCheck,
  ShieldCheck,
  Truck,
  Zap,
  type LucideIcon,
} from 'lucide-react'
import {
  BOLT_HOLD_FEE,
  BOLT_MAX_TRY_ON_ITEMS,
  FREE_SHIPPING_THRESHOLD,
} from '@repo/supabase/pricing'

function formatWholeINR(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount)
}

export interface TrustItem {
  code: string
  kicker: string
  icon: LucideIcon
  title: string
  subtitle: string
  ctaLabel: string
  href: string
  highlight?: boolean
}

const FREE_SHIPPING_LABEL = formatWholeINR(FREE_SHIPPING_THRESHOLD)
const BOLT_HOLD_LABEL = formatWholeINR(BOLT_HOLD_FEE)

export const TRUST_ITEMS: TrustItem[] = [
  {
    code: '01',
    kicker: 'DOORSTEP FITTING',
    icon: Zap,
    title: 'Bolt 45-Min Home Try-On',
    subtitle: `Book a live delivery slot across serviceable metro PIN codes. Try up to ${BOLT_MAX_TRY_ON_ITEMS} pieces with a ${BOLT_HOLD_LABEL} hold.`,
    ctaLabel: 'Check PIN Eligibility',
    href: '/bolt',
    highlight: true,
  },
  {
    code: '02',
    kicker: 'EXPRESS DISPATCH',
    icon: Truck,
    title: `Free Express Shipping (${FREE_SHIPPING_LABEL}+)`,
    subtitle: `Direct warehouse dispatch with GST invoice and barcode tracking on orders ${FREE_SHIPPING_LABEL} and above.`,
    ctaLabel: 'Shop Collection',
    href: '/shop',
    highlight: false,
  },
  {
    code: '03',
    kicker: 'ORDER TRACKING',
    icon: PackageCheck,
    title: 'Live Courier & Item Settlement',
    subtitle: 'Track every dispatch milestone from atelier pick to instant doorstep reconciliation.',
    ctaLabel: 'Track an Order',
    href: '/orders',
    highlight: false,
  },
  {
    code: '04',
    kicker: 'ATELIER TEXTILES',
    icon: ShieldCheck,
    title: 'Tailored Quality, Zero Shortcuts',
    subtitle: 'Combed organic cotton, 480 GSM loopback fleece, raw selvedge denim, and pure linen.',
    ctaLabel: 'Explore Our Craft',
    href: '/about',
    highlight: false,
  },
]

export interface TrustServiceStripProps {
  className?: string
}

export function TrustServiceStrip({ className = '' }: TrustServiceStripProps) {
  return (
    <section
      aria-labelledby="trust-service-heading"
      className={`border-y border-[#d3d6db] bg-white font-sans ${className}`}
    >
      <h2 id="trust-service-heading" className="sr-only">
        Maison TG Service Guarantees
      </h2>

      <div className="max-w-[1320px] mx-auto border-x border-[#e5e7eb] bg-[#e5e7eb] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-px">
        {TRUST_ITEMS.map((item) => {
          const Icon = item.icon
          return (
            <Link
              key={item.code}
              href={item.href}
              className="group flex flex-col justify-between bg-white hover:bg-[#f8f8f8] p-5 sm:p-6 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#14293a]"
            >
              <div>
                <div className="flex items-center justify-between gap-2 pb-3">
                  <span
                    className={`text-[10px] font-bold uppercase tracking-[0.14em] ${
                      item.highlight ? 'text-[#b91c1c]' : 'text-[#6c7079]'
                    }`}
                  >
                    {item.code} / {item.kicker}
                  </span>
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      item.highlight ? 'text-[#b91c1c]' : 'text-[#14293a]'
                    }`}
                    strokeWidth={1.6}
                  />
                </div>

                <h3 className="text-[13px] sm:text-sm font-bold tracking-tight text-[#14293a] group-hover:text-[#b91c1c] transition-colors">
                  {item.title}
                </h3>

                <p className="mt-1.5 text-xs text-[#6c7079] leading-relaxed">
                  {item.subtitle}
                </p>
              </div>

              <div className="mt-4 pt-3 border-t border-[#f0f1f3] flex items-center justify-between text-[11px] font-semibold text-[#14293a] group-hover:text-[#b91c1c] transition-colors">
                <span>{item.ctaLabel}</span>
                <ArrowUpRight
                  className="w-3.5 h-3.5 text-[#6c7079] group-hover:text-[#b91c1c] group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all"
                  strokeWidth={1.75}
                />
              </div>
            </Link>
          )
        })}
      </div>
    </section>
  )
}
