import React, { Suspense } from 'react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { Plus, PackageCheck, ArrowLeftRight, FileText, Store } from 'lucide-react'
import { Button } from '@repo/ui'
import { createServiceRoleClient } from '@repo/supabase/server'
import { getCompleteInventory, getCategories, getLocations } from '@repo/supabase/utils'
import { InventoryDataGrid } from '@/components/InventoryDataGrid'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Storefront Inventory & Merchandising | Atelier ERP',
  description:
    'Merchandise vendor inbound items with editorial photography, set retail selling prices & MRP, assign categories, and publish live to Storefront.',
}

export default async function StorefrontInventoryPage() {
  const supabase = createServiceRoleClient()
  const [initialProducts, initialCategories, initialLocations] = await Promise.all([
    getCompleteInventory(supabase),
    getCategories(supabase),
    getLocations(supabase),
  ])

  return (
    <div className="space-y-5 max-w-[1600px] mx-auto pb-16">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-chrome-800 pb-4">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold text-zinc-100 flex items-center gap-2">
            <Store className="w-5 h-5 text-emerald-500 shrink-0" />
            <span>Storefront Inventory &amp; Merchandising</span>
          </h1>
          <p className="text-xs text-zinc-400 mt-1">
            Assign a category, add photos (or generate in AI Studio), set your selling price, and publish live to the storefront.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Link
            href="/inbound"
            className="min-h-[34px] px-3 py-1.5 rounded-md text-xs font-medium bg-chrome-900 text-zinc-200 border border-chrome-800 hover:bg-chrome-850 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
          >
            <PackageCheck className="w-3.5 h-3.5 text-zinc-400" />
            <span>Inbound Desk</span>
          </Link>
          <Link
            href="/transfers"
            className="min-h-[34px] px-3 py-1.5 rounded-md text-xs font-medium bg-chrome-900 text-zinc-200 border border-chrome-800 hover:bg-chrome-850 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
          >
            <ArrowLeftRight className="w-3.5 h-3.5 text-zinc-400" />
            <span>Transfers</span>
          </Link>
          <Link
            href="/ledger"
            className="min-h-[34px] px-3 py-1.5 rounded-md text-xs font-medium bg-chrome-900 text-zinc-200 border border-chrome-800 hover:bg-chrome-850 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
          >
            <FileText className="w-3.5 h-3.5 text-zinc-400" />
            <span>Audit Ledger</span>
          </Link>
          <Link
            href="/storefront-inventory/new"
            className="min-h-[34px] px-3.5 py-1.5 rounded-md text-xs font-semibold bg-zinc-100 hover:bg-white text-zinc-950 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>List Inbound Item</span>
          </Link>
        </div>
      </div>

      {/* Interactive Merchandising & ATP Matrix */}
      <Suspense
        fallback={
          <div className="py-12 text-center text-xs text-zinc-400">
            Loading Storefront Inventory...
          </div>
        }
      >
        <InventoryDataGrid
          initialProducts={initialProducts}
          initialCategories={initialCategories}
          initialLocations={initialLocations}
        />
      </Suspense>
    </div>
  )
}
