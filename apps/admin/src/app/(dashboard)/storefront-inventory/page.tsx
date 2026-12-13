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
    <div className="space-y-4 font-mono pb-16">
      {/* Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 border-b border-chrome-800 pb-3">
        <div>
          <h1 className="text-base font-semibold text-zinc-100 flex items-center gap-2">
            <Store className="w-4 h-4 text-emerald-400" />
            <span>Storefront Inventory & Merchandising</span>
          </h1>
          <p className="text-2xs text-zinc-400">
            All vendor inbound items & live Storefront garments — upload up to 10 photos, adjust retail prices & MRP, and control live publication
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Link href="/inbound">
            <Button
              variant="terminal"
              size="sm"
              className="h-7 px-2.5 text-2xs bg-chrome-900 text-emerald-300 border border-emerald-800/70 hover:bg-emerald-950/40 flex items-center gap-1.5"
            >
              <PackageCheck className="w-3 h-3" /> Inbound Desk
            </Button>
          </Link>
          <Link href="/transfers">
            <Button
              variant="terminal"
              size="sm"
              className="h-7 px-2.5 text-2xs bg-chrome-900 text-zinc-300 border border-chrome-800 hover:bg-chrome-850 flex items-center gap-1.5"
            >
              <ArrowLeftRight className="w-3 h-3 text-zinc-400" /> Transfers
            </Button>
          </Link>
          <Link href="/ledger">
            <Button
              variant="terminal"
              size="sm"
              className="h-7 px-2.5 text-2xs bg-chrome-900 text-zinc-300 border border-chrome-800 hover:bg-chrome-850 flex items-center gap-1.5"
            >
              <FileText className="w-3 h-3 text-zinc-400" /> Audit Ledger
            </Button>
          </Link>
          <Link href="/storefront-inventory/new">
            <Button
              size="sm"
              className="h-7 px-3 text-2xs bg-zinc-100 hover:bg-white text-zinc-950 font-semibold rounded-none flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" /> Add Manual Garment
            </Button>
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
