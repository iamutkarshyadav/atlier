'use client'

import React, { useMemo, useState } from 'react'
import Link from 'next/link'
import {
  ArrowRight,
  ArrowDown,
  ArrowLeft,
  ExternalLink,
  BookOpen,
  GitBranch,
  Zap,
  Info,
  RotateCcw,
} from 'lucide-react'

type FlowLens = 'all' | 'stock' | 'money' | 'growth'
type FlowLane = 'setup' | 'inbound' | 'sell' | 'finance'

interface FlowNode {
  id: string
  label: string
  shortDesc: string
  lane: FlowLane
  route: string
  guideId: string
  lenses: FlowLens[]
  badge?: string
  accent: 'emerald' | 'cyan' | 'amber' | 'rose' | 'violet' | 'slate'
}

interface FlowEdge {
  from: string
  to: string
  effect: string
  lenses: FlowLens[]
}

const LANE_META: Array<{ id: FlowLane; step: string; title: string; subtitle: string }> = [
  {
    id: 'setup',
    step: 'LANE 1',
    title: 'Foundation (Set up once)',
    subtitle: 'Where things live, what they are, and who sells them to you',
  },
  {
    id: 'inbound',
    step: 'LANE 2',
    title: 'Bring Stock In & Get Ready',
    subtitle: 'Receive goods privately, attach photos/price/HSN, and print tags',
  },
  {
    id: 'sell',
    step: 'LANE 3',
    title: 'Sell, Pack & Deliver',
    subtitle: 'Shoppers browse, place orders, get boxes or 45-min Bolt fittings',
  },
  {
    id: 'finance',
    step: 'LANE 4',
    title: 'Money, Tax, Proof & Alerts',
    subtitle: 'Pay suppliers safely, file GST, track every piece, catch late items',
  },
]

const FLOW_NODES: FlowNode[] = [
  // Lane 1: Setup
  {
    id: 'locations',
    label: 'Locations & Shelves',
    shortDesc: 'Buildings (warehouses/stores), rooms (zones), and labeled shelf bins.',
    lane: 'setup',
    route: '/locations',
    guideId: 'locations-shelves',
    lenses: ['all', 'stock'],
    accent: 'cyan',
  },
  {
    id: 'categories',
    label: 'Categories & Collections',
    shortDesc: 'Organizes items by type (Sarees, Kurtas) and occasion (Weddings, Festive).',
    lane: 'setup',
    route: '/categories',
    guideId: 'categories',
    lenses: ['all', 'growth'],
    accent: 'violet',
  },
  {
    id: 'suppliers',
    label: 'Suppliers (Vendors)',
    shortDesc: 'Who you buy clothes from, including GSTIN, MSME category & 45-day terms.',
    lane: 'setup',
    route: '/suppliers',
    guideId: 'suppliers',
    lenses: ['all', 'stock', 'money'],
    accent: 'amber',
  },

  // Lane 2: Inbound & Ready
  {
    id: 'inbound',
    label: 'Inbound Desk (PO / GRN / ASN)',
    shortDesc: 'Receives vendor boxes into private stock and records purchase cost (WAC).',
    lane: 'inbound',
    route: '/inbound',
    guideId: 'inbound-intake',
    lenses: ['all', 'stock', 'money'],
    accent: 'emerald',
  },
  {
    id: 'ai_studio',
    label: 'AI Media Studio',
    shortDesc: 'Drops photo folders, assigns samples, writes product copy & generates studio shots.',
    lane: 'inbound',
    route: '/media-studio',
    guideId: 'ai-media-studio',
    lenses: ['all', 'growth'],
    badge: 'Gemini Ready',
    accent: 'violet',
  },
  {
    id: 'storefront_inv',
    label: 'Storefront Inventory',
    shortDesc: 'Adds studio photos, selling price, MRP, HSN code, and publishes live.',
    lane: 'inbound',
    route: '/storefront-inventory',
    guideId: 'storefront-publish',
    lenses: ['all', 'stock', 'growth'],
    badge: 'Margin Guard',
    accent: 'emerald',
  },
  {
    id: 'barcodes',
    label: 'Barcode Studio',
    shortDesc: 'Saves EAN-13 / Code-128 barcodes to variants and prints hangtags & bin labels.',
    lane: 'inbound',
    route: '/barcodes',
    guideId: 'barcodes',
    lenses: ['all', 'stock'],
    accent: 'slate',
  },
  {
    id: 'transfers',
    label: 'Stock Transfers',
    shortDesc: 'Moves stock between warehouses and boutiques with inter-state GST records.',
    lane: 'inbound',
    route: '/transfers',
    guideId: 'transfers',
    lenses: ['all', 'stock', 'money'],
    accent: 'cyan',
  },

  // Lane 3: Sell, Pack & Deliver
  {
    id: 'cms_promos',
    label: 'CMS, Promotions & Pop-Ups',
    shortDesc: 'Homepage banners, coupons, BXGY deals, scheduled markdowns & pop-ups.',
    lane: 'sell',
    route: '/cms',
    guideId: 'cms',
    lenses: ['all', 'growth'],
    accent: 'violet',
  },
  {
    id: 'orders',
    label: 'Orders & Auto-Route',
    shortDesc: 'Online, Bolt & POS orders with 1-click Auto-Route, Ekart AWB & GST PDF/QR.',
    lane: 'sell',
    route: '/orders',
    guideId: 'orders-fulfillment',
    lenses: ['all', 'stock', 'money', 'growth'],
    badge: 'Ekart Auto',
    accent: 'emerald',
  },
  {
    id: 'dispatch_bolt',
    label: 'Dispatch & Bolt 45-Min',
    shortDesc: 'Pick waves, packing station, and live 45-min doorstep try-on sessions.',
    lane: 'sell',
    route: '/dispatch',
    guideId: 'dispatch',
    lenses: ['all', 'stock'],
    accent: 'cyan',
  },
  {
    id: 'returns_qrn',
    label: 'Returns & Quarantine',
    shortDesc: 'Inspects returned/damaged items before restocking or claiming vendor credits.',
    lane: 'sell',
    route: '/dispatch?tab=quarantine',
    guideId: 'dispatch',
    lenses: ['all', 'stock', 'money'],
    accent: 'rose',
  },
  {
    id: 'customers_reviews',
    label: 'Customers 360 & Reviews',
    shortDesc: 'Shopper history, LTV, addresses, Bolt keep-rate, and moderated reviews.',
    lane: 'sell',
    route: '/customers',
    guideId: 'customers',
    lenses: ['all', 'growth'],
    accent: 'violet',
  },

  // Lane 4: Money, Tax, Proof & Alerts
  {
    id: 'accounts_payable',
    label: 'Accounts Payable (MSME)',
    shortDesc: 'Pays supplier Base cost on time while locking GST until GSTR-2B matches.',
    lane: 'finance',
    route: '/accounts-payable',
    guideId: 'accounts-payable',
    lenses: ['all', 'money'],
    badge: '45-Day Rule',
    accent: 'amber',
  },
  {
    id: 'gst',
    label: 'GST & Tax Filing',
    shortDesc: '5% / 12% apparel tax, GSTR-1, auto GSTR-3B, ITC/2B matching, IRN & E-Way Bills.',
    lane: 'finance',
    route: '/gst',
    guideId: 'gst-overview',
    lenses: ['all', 'money'],
    badge: 'Test Mode',
    accent: 'amber',
  },
  {
    id: 'ledger',
    label: 'Audit Ledger',
    shortDesc: 'Permanent, uneditable bank-style diary of every single stock movement.',
    lane: 'finance',
    route: '/ledger',
    guideId: 'ledger',
    lenses: ['all', 'stock', 'money'],
    accent: 'slate',
  },
  {
    id: 'exceptions',
    label: 'SLA & Exceptions',
    shortDesc: 'Single supervisor inbox for late Bolt orders, stuck waves, ASNs & GST retries.',
    lane: 'finance',
    route: '/exceptions',
    guideId: 'exceptions',
    lenses: ['all', 'stock', 'money'],
    badge: 'Live Alerts',
    accent: 'rose',
  },
]

const FLOW_EDGES: FlowEdge[] = [
  { from: 'locations', to: 'inbound', effect: 'Gives incoming deliveries a warehouse & shelf bin to land in.', lenses: ['all', 'stock'] },
  { from: 'locations', to: 'transfers', effect: 'Defines source and destination stores/states for stock moves.', lenses: ['all', 'stock', 'money'] },
  { from: 'locations', to: 'barcodes', effect: 'Generates shelf coordinate stickers tied to each building.', lenses: ['all', 'stock'] },
  { from: 'categories', to: 'storefront_inv', effect: 'Lets you place garments inside storefront folders & edits.', lenses: ['all', 'growth'] },
  { from: 'categories', to: 'cms_promos', effect: 'Powers collection links on homepage banners and promos.', lenses: ['all', 'growth'] },
  { from: 'suppliers', to: 'inbound', effect: 'Links each PO, ASN, and receipt to the vendor who sent it.', lenses: ['all', 'stock', 'money'] },
  { from: 'suppliers', to: 'accounts_payable', effect: 'Supplies MSME 45-day deadline, GSTIN & payment terms.', lenses: ['all', 'money'] },
  { from: 'inbound', to: 'ai_studio', effect: 'Newly received items appear as [DRAFT] targets for sample folders & AI assets.', lenses: ['all', 'growth'] },
  { from: 'ai_studio', to: 'storefront_inv', effect: 'Approved AI copy & studio photos publish straight into product_media & storefront.', lenses: ['all', 'growth'] },
  { from: 'inbound', to: 'storefront_inv', effect: 'Stages received items privately with WAC cost for margin safety.', lenses: ['all', 'stock'] },
  { from: 'inbound', to: 'accounts_payable', effect: 'Creates purchase tax invoices owed to the supplier.', lenses: ['all', 'money'] },
  { from: 'inbound', to: 'ledger', effect: 'Records positive stock additions permanently in the diary.', lenses: ['all', 'stock', 'money'] },
  { from: 'inbound', to: 'exceptions', effect: 'Flags late ASNs / stuck deliveries automatically.', lenses: ['all', 'stock'] },
  { from: 'storefront_inv', to: 'barcodes', effect: 'Provides SKU, HSN code & MRP for scannable hangtags.', lenses: ['all', 'stock'] },
  { from: 'storefront_inv', to: 'orders', effect: 'Published live items become buyable on the website & store.', lenses: ['all', 'stock', 'growth'] },
  { from: 'storefront_inv', to: 'cms_promos', effect: 'Feeds live products into promotions, markdowns & banners.', lenses: ['all', 'growth'] },
  { from: 'cms_promos', to: 'orders', effect: 'Applies coupon codes, BXGY deals & markdowns at checkout.', lenses: ['all', 'growth'] },
  { from: 'orders', to: 'dispatch_bolt', effect: 'Queues paid orders for pick waves, packing & 45-min Bolt.', lenses: ['all', 'stock'] },
  { from: 'orders', to: 'gst', effect: 'Feeds GSTR-1 outward sales, E-Invoices (IRN) & QR codes.', lenses: ['all', 'money'] },
  { from: 'orders', to: 'customers_reviews', effect: 'Updates customer LTV, order history & verified review eligibility.', lenses: ['all', 'growth'] },
  { from: 'orders', to: 'ledger', effect: 'Logs stock deductions & reserves ATP automatically.', lenses: ['all', 'stock', 'money'] },
  { from: 'dispatch_bolt', to: 'returns_qrn', effect: 'Sends unkept Bolt outfits or damaged returns for inspection.', lenses: ['all', 'stock'] },
  { from: 'dispatch_bolt', to: 'exceptions', effect: 'Alerts supervisors if Bolt nears 45m or a pick wave stalls.', lenses: ['all', 'stock'] },
  { from: 'returns_qrn', to: 'accounts_payable', effect: 'Defective rejects create Debit Notes that cut supplier payouts.', lenses: ['all', 'money'] },
  { from: 'returns_qrn', to: 'exceptions', effect: 'Surfaces aging quarantine stock waiting for resolution.', lenses: ['all', 'stock'] },
  { from: 'transfers', to: 'gst', effect: 'Applies dynamic 5%/12% GST & E-Way Bills on inter-state moves.', lenses: ['all', 'money'] },
  { from: 'transfers', to: 'ledger', effect: 'Records deduction at source + addition at destination.', lenses: ['all', 'stock', 'money'] },
  { from: 'gst', to: 'accounts_payable', effect: 'Unmatched GSTR-2B bills keep GST locked; matching unlocks it.', lenses: ['all', 'money'] },
  { from: 'gst', to: 'orders', effect: 'Prints IRN, Ack No., EWB & QR code directly onto Invoice PDF.', lenses: ['all', 'money'] },
  { from: 'gst', to: 'exceptions', effect: 'Sends stuck IRN cancel retries to the 1-click alert queue.', lenses: ['all', 'money'] },
  { from: 'customers_reviews', to: 'cms_promos', effect: 'Approved photo reviews & loyalty insights drive campaigns.', lenses: ['all', 'growth'] },
]

const RIPPLE_CARDS = [
  {
    trigger: 'You receive boxes on Inbound Desk',
    outcome: 'Stock goes up + WAC cost updates + bill goes to Accounts Payable + item stays hidden until published.',
    color: 'border-emerald-700/60 bg-emerald-950/25',
    tagColor: 'text-emerald-400',
  },
  {
    trigger: 'You price below Vendor Cost (WAC)',
    outcome: 'Storefront Inventory Margin Guard pauses Publish until you explicitly confirm selling at a loss.',
    color: 'border-amber-700/60 bg-amber-950/25',
    tagColor: 'text-amber-400',
  },
  {
    trigger: 'A damaged garment hits Quarantine',
    outcome: 'Stays off the website + Debit Note reduces how much Accounts Payable pays that supplier.',
    color: 'border-rose-700/60 bg-rose-950/25',
    tagColor: 'text-rose-400',
  },
  {
    trigger: 'A vendor bill is missing in GSTR-2B',
    outcome: 'Accounts Payable locks the GST envelope so you pay Base on time (MSME 45-day rule) without risking ITC.',
    color: 'border-amber-700/60 bg-amber-950/25',
    tagColor: 'text-amber-400',
  },
  {
    trigger: 'A customer places an order / Bolt try-on',
    outcome: 'Reserves stock, queues Dispatch/Bolt SLA timer, builds Invoice PDF (with IRN + QR), and feeds GSTR-1.',
    color: 'border-cyan-700/60 bg-cyan-950/25',
    tagColor: 'text-cyan-400',
  },
  {
    trigger: 'You drop a folder in AI Media Studio',
    outcome: 'Subfolders mirror automatically, duplicates are skipped, and AI drafts copy + studio shots ready for 1-click approval.',
    color: 'border-violet-700/60 bg-violet-950/25',
    tagColor: 'text-violet-400',
  },
  {
    trigger: 'You click Auto-Route on Orders',
    outcome: 'Assigns best warehouse hub, auto-picks shelf stock, books Ekart AWB (mock in Test Mode), and routes Bolt/POS cleanly.',
    color: 'border-emerald-700/60 bg-emerald-950/25',
    tagColor: 'text-emerald-400',
  },
  {
    trigger: 'Anything runs late or gets stuck',
    outcome: 'Overdue Bolt, stalled waves, aging quarantine, late ASNs & GST cancel retries all gather in SLA & Exceptions.',
    color: 'border-rose-700/60 bg-rose-950/25',
    tagColor: 'text-rose-400',
  },
]

const ACCENT_DOT: Record<FlowNode['accent'], string> = {
  emerald: 'bg-emerald-500',
  cyan: 'bg-cyan-500',
  amber: 'bg-amber-500',
  rose: 'bg-rose-500',
  violet: 'bg-violet-500',
  slate: 'bg-zinc-400',
}

export function SystemFlowMap({ onOpenGuide }: { onOpenGuide: (guideId: string) => void }) {
  const [lens, setLens] = useState<FlowLens>('all')
  const [selectedId, setSelectedId] = useState<string>('inbound')

  const visibleNodes = useMemo(
    () => FLOW_NODES.filter((n) => n.lenses.includes(lens)),
    [lens]
  )
  const visibleIds = useMemo(() => new Set(visibleNodes.map((n) => n.id)), [visibleNodes])
  const visibleEdges = useMemo(
    () =>
      FLOW_EDGES.filter(
        (e) => e.lenses.includes(lens) && visibleIds.has(e.from) && visibleIds.has(e.to)
      ),
    [lens, visibleIds]
  )

  const selectedNode = useMemo(
    () => visibleNodes.find((n) => n.id === selectedId) || visibleNodes[0] || FLOW_NODES[0]!,
    [visibleNodes, selectedId]
  )

  const incoming = useMemo(
    () =>
      visibleEdges
        .filter((e) => e.to === selectedNode.id)
        .map((e) => ({ edge: e, node: FLOW_NODES.find((n) => n.id === e.from)! }))
        .filter((x) => Boolean(x.node)),
    [visibleEdges, selectedNode.id]
  )

  const outgoing = useMemo(
    () =>
      visibleEdges
        .filter((e) => e.from === selectedNode.id)
        .map((e) => ({ edge: e, node: FLOW_NODES.find((n) => n.id === e.to)! }))
        .filter((x) => Boolean(x.node)),
    [visibleEdges, selectedNode.id]
  )

  const upstreamIds = useMemo(() => new Set(incoming.map((x) => x.node.id)), [incoming])
  const downstreamIds = useMemo(() => new Set(outgoing.map((x) => x.node.id)), [outgoing])

  const lenses: Array<{ id: FlowLens; label: string }> = [
    { id: 'all', label: 'Complete Map (All 17)' },
    { id: 'stock', label: 'Stock & Warehouse Flow' },
    { id: 'money', label: 'Money, Vendor & GST Flow' },
    { id: 'growth', label: 'Storefront & Sales Flow' },
  ]

  return (
    <div className="space-y-4">
      {/* Intro & Lens Switcher */}
      <div className="bg-chrome-900 border border-chrome-800 p-4 sm:p-5 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1">
            <h2 className="text-sm sm:text-base font-bold text-zinc-100 flex items-center gap-2">
              <GitBranch className="w-4 h-4 text-emerald-400" />
              How Everything Connects (Interactive Flow Map)
            </h2>
            <p className="text-xs text-zinc-400 font-sans">
              Click any box below to see <strong className="text-cyan-300">what feeds into it</strong> and{' '}
              <strong className="text-emerald-300">what it affects downstream</strong> — no technical background needed.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {lenses.map((l) => (
              <button
                key={l.id}
                type="button"
                onClick={() => setLens(l.id)}
                className={`px-2.5 py-1.5 text-2xs border transition-colors ${
                  lens === l.id
                    ? 'bg-zinc-100 text-zinc-950 border-zinc-100 font-semibold'
                    : 'bg-chrome-950 text-zinc-400 border-chrome-800 hover:text-zinc-100'
                }`}
              >
                {l.label}
              </button>
            ))}
          </div>
        </div>

        {/* Color Legend */}
        <div className="flex flex-wrap items-center gap-4 pt-2 border-t border-chrome-800 text-3xs uppercase tracking-wider text-zinc-400">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 border-2 border-zinc-100 bg-chrome-850 inline-block" />
            Selected Box
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 border-2 border-cyan-500 bg-cyan-950/40 inline-block" />
            Feeds INTO Selected ({incoming.length})
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 border-2 border-emerald-500 bg-emerald-950/40 inline-block" />
            AFFECTED BY Selected ({outgoing.length})
          </span>
          <button
            type="button"
            onClick={() => {
              setLens('all')
              setSelectedId('inbound')
            }}
            className="ml-auto inline-flex items-center gap-1 text-zinc-400 hover:text-zinc-100"
          >
            <RotateCcw className="w-3 h-3" /> Reset view
          </button>
        </div>
      </div>

      {/* Main Grid: Visual 4-Lane Graph + Inspector Panel */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* 4-Lane Interactive Graph */}
        <div className="xl:col-span-8 space-y-2">
          {LANE_META.map((lane, laneIdx) => {
            const laneNodes = visibleNodes.filter((n) => n.lane === lane.id)
            if (laneNodes.length === 0) return null
            return (
              <React.Fragment key={lane.id}>
                <div className="bg-chrome-900 border border-chrome-800 p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-3xs font-bold px-1.5 py-0.5 bg-chrome-950 border border-chrome-800 text-zinc-400">
                        {lane.step}
                      </span>
                      <h3 className="text-xs font-bold text-zinc-100">{lane.title}</h3>
                    </div>
                    <span className="text-2xs text-zinc-400 font-sans">{lane.subtitle}</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2">
                    {laneNodes.map((node) => {
                      const isSelected = node.id === selectedNode.id
                      const isUp = upstreamIds.has(node.id)
                      const isDown = downstreamIds.has(node.id)
                      const isDim = !isSelected && !isUp && !isDown

                      const stateClasses = isSelected
                        ? 'bg-chrome-850 border-zinc-100 ring-2 ring-emerald-500/40 shadow-sm'
                        : isUp
                          ? 'bg-cyan-950/35 border-cyan-500/80'
                          : isDown
                            ? 'bg-emerald-950/35 border-emerald-500/80'
                            : 'bg-chrome-950 border-chrome-800 hover:border-chrome-700 opacity-60 hover:opacity-100'

                      return (
                        <button
                          key={node.id}
                          type="button"
                          onClick={() => setSelectedId(node.id)}
                          className={`text-left p-2.5 border transition-all flex flex-col justify-between gap-2 min-h-[82px] ${stateClasses}`}
                        >
                          <div className="flex items-start justify-between gap-1.5">
                            <span className="inline-flex items-center gap-1.5 min-w-0">
                              <span
                                className={`w-2 h-2 rounded-full shrink-0 ${ACCENT_DOT[node.accent]}`}
                              />
                              <span className="text-2xs font-bold text-zinc-100 leading-tight">
                                {node.label}
                              </span>
                            </span>
                            {isSelected && (
                              <span className="text-3xs uppercase font-bold text-emerald-400 shrink-0">
                                ●
                              </span>
                            )}
                            {isUp && (
                              <span className="text-3xs uppercase font-bold text-cyan-300 shrink-0">
                                IN
                              </span>
                            )}
                            {isDown && (
                              <span className="text-3xs uppercase font-bold text-emerald-300 shrink-0">
                                OUT
                              </span>
                            )}
                          </div>

                          <div className="flex items-end justify-between gap-1">
                            <p
                              className={`text-3xs font-sans leading-snug line-clamp-2 ${
                                isDim ? 'text-zinc-500' : 'text-zinc-400'
                              }`}
                            >
                              {node.shortDesc}
                            </p>
                            {node.badge && (
                              <span className="shrink-0 text-3xs px-1 py-0.5 bg-chrome-900 border border-chrome-750 text-zinc-300 whitespace-nowrap">
                                {node.badge}
                              </span>
                            )}
                          </div>
                        </button>
                      )
                    })}
                  </div>
                </div>

                {laneIdx < LANE_META.length - 1 && (
                  <div className="flex justify-center py-0.5">
                    <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 text-3xs uppercase tracking-wider text-zinc-500 bg-chrome-950 border border-chrome-800">
                      <ArrowDown className="w-3 h-3 text-emerald-500" />
                      <span>Flows into next stage</span>
                    </div>
                  </div>
                )}
              </React.Fragment>
            )
          })}
        </div>

        {/* Sticky Connection Inspector */}
        <aside className="xl:col-span-4 bg-chrome-900 border border-chrome-800 xl:sticky xl:top-4 divide-y divide-chrome-800">
          <div className="p-4 space-y-2.5 bg-chrome-950">
            <div className="flex items-center justify-between gap-2">
              <span className="text-3xs uppercase tracking-widest text-zinc-500 font-bold flex items-center gap-1.5">
                <Info className="w-3.5 h-3.5 text-emerald-400" />
                Connection Details
              </span>
              {selectedNode.badge && (
                <span className="text-3xs px-2 py-0.5 bg-amber-950/40 text-amber-300 border border-amber-800/60 font-semibold">
                  {selectedNode.badge}
                </span>
              )}
            </div>
            <h3 className="text-sm font-bold text-zinc-100 flex items-center gap-2">
              <span className={`w-2.5 h-2.5 rounded-full ${ACCENT_DOT[selectedNode.accent]}`} />
              {selectedNode.label}
            </h3>
            <p className="text-xs text-zinc-300 font-sans leading-relaxed">
              {selectedNode.shortDesc}
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => onOpenGuide(selectedNode.guideId)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-2xs font-semibold bg-emerald-500 hover:bg-emerald-400 text-zinc-950 transition-colors"
              >
                <BookOpen className="w-3 h-3" />
                Step-by-Step Guide
              </button>
              <Link
                href={selectedNode.route}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-2xs bg-chrome-900 hover:bg-chrome-850 text-zinc-200 border border-chrome-750 transition-colors"
              >
                Open Screen
                <ExternalLink className="w-3 h-3" />
              </Link>
            </div>
          </div>

          {/* Upstream Inputs */}
          <div className="p-4 space-y-2.5">
            <div className="text-3xs uppercase font-bold tracking-wider text-cyan-400 flex items-center gap-1.5">
              <ArrowLeft className="w-3.5 h-3.5" />
              Feeds Into This ({incoming.length})
            </div>
            {incoming.length === 0 ? (
              <p className="text-xs text-zinc-500 font-sans">
                This is a starting point — nothing upstream is required!
              </p>
            ) : (
              <div className="space-y-2">
                {incoming.map(({ node, edge }) => (
                  <button
                    key={edge.from + edge.to}
                    type="button"
                    onClick={() => setSelectedId(node.id)}
                    className="w-full text-left p-2.5 bg-cyan-950/25 hover:bg-cyan-950/40 border border-cyan-800/50 transition-colors space-y-1"
                  >
                    <div className="text-2xs font-bold text-cyan-300 flex items-center justify-between gap-2">
                      <span>{node.label}</span>
                      <ArrowRight className="w-3 h-3 shrink-0" />
                    </div>
                    <p className="text-2xs text-zinc-300 font-sans leading-snug">{edge.effect}</p>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Downstream Outputs */}
          <div className="p-4 space-y-2.5">
            <div className="text-3xs uppercase font-bold tracking-wider text-emerald-400 flex items-center gap-1.5">
              <ArrowRight className="w-3.5 h-3.5" />
              What This Affects ({outgoing.length})
            </div>
            {outgoing.length === 0 ? (
              <p className="text-xs text-zinc-500 font-sans">
                Final destination — displays summaries, alerts, or permanent records.
              </p>
            ) : (
              <div className="space-y-2">
                {outgoing.map(({ node, edge }) => (
                  <button
                    key={edge.from + edge.to}
                    type="button"
                    onClick={() => setSelectedId(node.id)}
                    className="w-full text-left p-2.5 bg-emerald-950/25 hover:bg-emerald-950/40 border border-emerald-800/50 transition-colors space-y-1"
                  >
                    <div className="text-2xs font-bold text-emerald-300 flex items-center justify-between gap-2">
                      <span>{node.label}</span>
                      <ArrowRight className="w-3 h-3 shrink-0" />
                    </div>
                    <p className="text-2xs text-zinc-300 font-sans leading-snug">{edge.effect}</p>
                  </button>
                ))}
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Cause -> Effect Ripple Summary Cards */}
      <div className="bg-chrome-900 border border-chrome-800 p-4 sm:p-5 space-y-3">
        <div className="space-y-0.5">
          <h3 className="text-xs sm:text-sm font-bold text-zinc-100 flex items-center gap-2">
            <Zap className="w-4 h-4 text-amber-400" />
            At a Glance: &ldquo;If You Do X → What Happens Automatically?&rdquo;
          </h3>
          <p className="text-xs text-zinc-400 font-sans">
            Six automatic connections that keep stock, money, and taxes in sync behind the scenes.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {RIPPLE_CARDS.map((card, i) => (
            <div key={i} className={`p-3.5 border space-y-1.5 ${card.color}`}>
              <div className={`text-2xs font-bold ${card.tagColor}`}>{card.trigger}</div>
              <p className="text-xs text-zinc-200 font-sans leading-relaxed">→ {card.outcome}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
