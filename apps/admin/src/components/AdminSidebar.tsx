'use client'

import React, { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import {
  LayoutDashboard,
  Store,
  ShoppingBag,
  Truck,
  Boxes,
  Warehouse,
  ArrowLeftRight,
  FileText,
  PackageCheck,
  Building2,
  FolderTree,
  Barcode as BarcodeIcon,
  Users,
  Layers,
  Sparkles,
  LogOut,
  Zap,
  ChevronLeft,
  ChevronRight,
  Sun,
  Moon,
  Tag,
  TrendingDown,
  BarChart3,
  Star,
  ShieldCheck,
  Landmark,
  AlertOctagon,
  BookOpen,
} from 'lucide-react'
import { createBrowserClient } from '@repo/supabase/browser'
import { type AdminMetricsSummary } from '@repo/supabase/utils'
import { useTheme } from '@/context/ThemeContext'
import { useAdminMetrics } from '@/context/AdminMetricsContext'
import { SidebarBadge, type SidebarBadgeVariant } from '@/components/ui/SidebarBadge'

export interface NavItemBadgeConfig {
  key: keyof AdminMetricsSummary
  variant?: SidebarBadgeVariant
  isLive?: boolean
  title?: string
}

interface NavItem {
  href: string
  label: string
  icon: React.ComponentType<{ className?: string }>
  exact?: boolean
  badge?: NavItemBadgeConfig
}

interface NavGroup {
  label: string
  items: NavItem[]
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Operations',
    items: [
      { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, exact: true },
      {
        href: '/exceptions',
        label: 'SLA & Exceptions',
        icon: AlertOctagon,
        badge: {
          key: 'exceptionCount',
          variant: 'rose',
          title: 'Active SLA breaches, stalled waves, quarantine holds & GST retries',
        },
      },
      {
        href: '/pos',
        label: 'POS Terminal',
        icon: Store,
        badge: {
          key: 'activePosSessionsCount',
          isLive: true,
          variant: 'emerald',
          title: 'Active open POS register shifts',
        },
      },
      {
        href: '/orders',
        label: 'Orders',
        icon: ShoppingBag,
        badge: { key: 'openOrdersCount', variant: 'rose', title: 'Open orders requiring fulfillment' },
      },
      {
        href: '/dispatch',
        label: 'Outbound Dispatch',
        icon: Truck,
        badge: {
          key: 'outboundQueueCount',
          variant: 'amber',
          title: 'Orders to pick/dispatch, return requests & quarantine holds',
        },
      },
      {
        href: '/bolt',
        label: 'Bolt Try-On',
        icon: Zap,
        badge: {
          key: 'activeBoltCount',
          isLive: true,
          variant: 'emerald',
          title: 'Active Bolt Concierge doorstep try-on sessions',
        },
      },
    ],
  },
  {
    label: 'Inbound & Sourcing',
    items: [
      {
        href: '/inbound',
        label: 'Inbound Desk',
        icon: PackageCheck,
        exact: false,
        badge: {
          key: 'openPoCount',
          variant: 'neutral',
          title: 'Open POs & vendor deliveries awaiting receipt',
        },
      },
      { href: '/suppliers', label: 'Suppliers', icon: Building2 },
      {
        href: '/accounts-payable',
        label: 'Accounts Payable',
        icon: Landmark,
        badge: {
          key: 'msmeUrgentCount',
          variant: 'rose',
          title: 'MSME Sec 43B(h) invoices overdue or due within 7 days',
        },
      },
    ],
  },
  {
    label: 'Storefront & Catalog',
    items: [
      {
        href: '/storefront-inventory',
        label: 'Storefront Inventory',
        icon: Boxes,
        exact: false,
        badge: {
          key: 'storefrontAttentionCount',
          variant: 'amber',
          title: 'Inbound items needing media/pricing + low-stock SKUs',
        },
      },
      { href: '/media-studio', label: 'AI Media Studio', icon: Sparkles, exact: false },
      { href: '/categories', label: 'Categories', icon: FolderTree },
      { href: '/collections', label: 'Collections & Occasions', icon: Sparkles },
      {
        href: '/reviews',
        label: 'Customer Reviews',
        icon: Star,
        badge: { key: 'pendingReviewsCount', variant: 'amber', title: 'Reviews awaiting moderation' },
      },
      { href: '/barcodes', label: 'Barcode Studio', icon: BarcodeIcon },
    ],
  },
  {
    label: 'Warehouse & WMS',
    items: [
      { href: '/locations', label: 'Locations & Shelves', icon: Warehouse },
      {
        href: '/transfers',
        label: 'Stock Transfers',
        icon: ArrowLeftRight,
        badge: { key: 'pendingTransfersCount', variant: 'neutral', title: 'Pending transfers in-transit' },
      },
      { href: '/ledger', label: 'Audit Ledger', icon: FileText },
    ],
  },
  {
    label: 'Promotions & Engagement',
    items: [
      { href: '/promotions', label: 'Campaigns & Coupons', icon: Tag, exact: true },
      { href: '/popups', label: 'Pop-Up Studio', icon: Layers, exact: false },
      { href: '/promotions/markdowns', label: 'Scheduled Markdowns', icon: TrendingDown },
      { href: '/promotions/analytics', label: 'Redemption Analytics', icon: BarChart3 },
    ],
  },
  {
    label: 'Administration',
    items: [
      { href: '/gst', label: 'GST & Tax Filing', icon: ShieldCheck },
      { href: '/customers', label: 'Customers & Staff', icon: Users },
      { href: '/cms', label: 'Storefront CMS', icon: Layers },
    ],
  },
  {
    label: 'Help & Manual',
    items: [
      { href: '/sop', label: 'SOP Manual', icon: BookOpen, exact: false },
    ],
  },
]

export function AdminSidebar() {
  const pathname = usePathname()
  const router = useRouter()
  const [collapsed, setCollapsed] = useState(false)
  const [userRole, setUserRole] = useState<string | null>(null)

  const { toggleTheme, isLight } = useTheme()
  const { metrics } = useAdminMetrics()

  useEffect(() => {
    let active = true
    async function resolveRole() {
      try {
        const supabase = createBrowserClient()
        const {
          data: { user },
        } = await supabase.auth.getUser()
        if (!user || !active) return

        const { data: profile } = await supabase
          .from('users')
          .select('role')
          .eq('id', user.id)
          .maybeSingle()

        if (!active) return
        setUserRole((profile?.role || user.app_metadata?.role || null) as string | null)
      } catch {
        // Keep full sidebar in dev bypass or transient auth failure
      }
    }
    resolveRole()
    return () => {
      active = false
    }
  }, [])

  const visibleNavGroups = useMemo(() => {
    if (userRole !== 'pos_cashier') return NAV_GROUPS
    const CASHIER_ALLOWED_PREFIXES = ['/pos', '/orders', '/storefront-inventory', '/sop']
    return NAV_GROUPS.map((group) => ({
      ...group,
      items: group.items.filter((item) =>
        CASHIER_ALLOWED_PREFIXES.some((prefix) => item.href.startsWith(prefix))
      ),
    })).filter((group) => group.items.length > 0)
  }, [userRole])

  const handleLogout = async () => {
    try {
      const supabase = createBrowserClient()
      await supabase.auth.signOut()
    } catch {
      // Continue
    }
    router.push('/login')
    router.refresh()
  }

  return (
    <aside
      className={`bg-chrome-950 border-r border-chrome-800 flex flex-col justify-between shrink-0 h-full max-h-screen min-h-0 transition-all duration-200 select-none ${
        collapsed ? 'w-16' : 'w-64'
      }`}
    >
      <div className="flex flex-col min-h-0 flex-1 overflow-hidden">
        {/* Brand & Header */}
        <div className="h-14 px-3.5 flex items-center justify-between border-b border-chrome-800 shrink-0 bg-chrome-900/40">
          {!collapsed ? (
            <Link
              href={userRole === 'pos_cashier' ? '/pos' : '/dashboard'}
              className="flex items-center gap-2.5 group min-w-0"
            >
              <span
                className="w-8 h-8 rounded-lg shrink-0 flex items-center justify-center font-bold text-xs tracking-tight text-white shadow-sm ring-1 ring-emerald-400/40 transition-transform group-hover:scale-105"
                style={{
                  background:
                    'linear-gradient(135deg, #059669 0%, #0d9488 55%, #d97706 100%)',
                }}
              >
                TG
              </span>
              <div className="flex flex-col leading-none min-w-0">
                <div className="flex items-center gap-1">
                  <span className="text-sm font-extrabold tracking-wider text-zinc-100">
                    MAISON
                  </span>
                  <span className="text-sm font-extrabold tracking-wider text-emerald-500">
                    TG
                  </span>
                </div>
                <span className="mt-1 text-3xs uppercase font-bold tracking-widest text-amber-400 leading-none">
                  OMS • WMS
                </span>
              </div>
            </Link>
          ) : (
            <Link
              href={userRole === 'pos_cashier' ? '/pos' : '/dashboard'}
              className="mx-auto"
              title="MAISON TG"
            >
              <span
                className="w-8 h-8 rounded-lg flex items-center justify-center font-bold text-xs tracking-tight text-white shadow-sm ring-1 ring-emerald-400/40"
                style={{
                  background:
                    'linear-gradient(135deg, #059669 0%, #0d9488 55%, #d97706 100%)',
                }}
              >
                TG
              </span>
            </Link>
          )}

          <button
            onClick={() => setCollapsed(!collapsed)}
            className="p-1.5 rounded text-zinc-400 hover:text-zinc-100 hover:bg-chrome-850 transition-colors"
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          >
            {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
        </div>

        {/* Grouped Navigation (Independently Scrollable) */}
        <nav
          aria-label="Admin navigation"
          className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain p-2.5 pb-5 space-y-4 sidebar-scroller"
        >
          {visibleNavGroups.map((group) => (
            <div key={group.label} className="space-y-1">
              {!collapsed && (
                <div className="px-2.5 pt-1 pb-1 text-3xs font-mono uppercase tracking-widest text-zinc-500 font-bold">
                  {group.label}
                </div>
              )}
              {group.items.map((item) => {
                const Icon = item.icon
                const isActive = item.exact
                  ? pathname === item.href
                  : pathname === item.href || (item.href !== '/dashboard' && pathname.startsWith(item.href))

                const badgeValue = item.badge?.key ? metrics[item.badge.key] : 0
                const isLive = Boolean(item.badge?.isLive && badgeValue > 0)
                const hasActiveBadge = typeof badgeValue === 'number' && badgeValue > 0
                const badgeTitle =
                  item.badge?.key === 'outboundQueueCount' && hasActiveBadge
                    ? `Pick/Dispatch: ${metrics.pendingPickOrdersCount} · Returns: ${metrics.pendingReturnsCount} · Quarantine: ${metrics.quarantineItemsCount}`
                    : item.badge?.key === 'storefrontAttentionCount' && hasActiveBadge
                      ? `Inbound awaiting media/price: ${metrics.inboundPendingPublishCount} · Low-stock SKUs: ${metrics.lowStockCount}`
                      : item.badge?.title || item.label

                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={isActive ? 'page' : undefined}
                    className={`flex items-center justify-between px-2.5 py-2 text-2xs font-mono rounded-md transition-all group relative ${
                      isActive
                        ? 'bg-emerald-950/60 text-emerald-300 font-bold border border-emerald-700/70 shadow-sm'
                        : 'text-zinc-400 hover:text-zinc-100 hover:bg-chrome-850 border border-transparent font-medium'
                    }`}
                    title={collapsed ? item.label : undefined}
                  >
                    {isActive && !collapsed && (
                      <span
                        aria-hidden="true"
                        className="w-1 h-5 rounded-full bg-emerald-500 shrink-0 mr-2 -ml-1"
                      />
                    )}
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <div
                        className={`relative shrink-0 flex items-center justify-center transition-colors ${
                          isActive
                            ? 'w-6 h-6 rounded bg-emerald-500 text-zinc-950 shadow-sm'
                            : 'w-5 h-5 text-zinc-400 group-hover:text-zinc-100'
                        }`}
                      >
                        <Icon className={isActive ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
                        {collapsed && hasActiveBadge && (
                          <SidebarBadge
                            value={badgeValue}
                            variant={item.badge?.variant}
                            isLive={isLive}
                            collapsed={true}
                            title={badgeTitle}
                          />
                        )}
                      </div>
                      {!collapsed && (
                        <span className="truncate">{item.label}</span>
                      )}
                    </div>

                    {!collapsed && hasActiveBadge && (
                      <div className="flex items-center shrink-0 ml-2">
                        <SidebarBadge
                          value={badgeValue}
                          variant={item.badge?.variant}
                          isLive={isLive}
                          title={badgeTitle}
                        />
                      </div>
                    )}
                  </Link>
                )
              })}
            </div>
          ))}
        </nav>
      </div>

      {/* Footer Navigation: Theme Selector & Sign Out */}
      <div className="p-2 border-t border-chrome-800 shrink-0 bg-chrome-950">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={toggleTheme}
            className="flex items-center gap-2 flex-1 px-2 py-1.5 text-2xs font-mono text-zinc-400 hover:text-zinc-100 hover:bg-chrome-900 transition-colors rounded"
            title={isLight ? 'Switch to Dark Theme' : 'Switch to Light Theme'}
          >
            {isLight ? <Moon className="w-3.5 h-3.5 text-zinc-400" /> : <Sun className="w-3.5 h-3.5 text-zinc-400" />}
            {!collapsed && <span>{isLight ? 'Dark Mode' : 'Light Mode'}</span>}
          </button>

          <button
            type="button"
            onClick={handleLogout}
            className="flex items-center gap-2 px-2 py-1.5 text-2xs font-mono text-zinc-400 hover:text-rose-400 hover:bg-rose-950/20 transition-colors rounded"
            title={collapsed ? 'Sign Out' : undefined}
          >
            <LogOut className="w-3.5 h-3.5 shrink-0 text-zinc-400 hover:text-rose-400" />
            {!collapsed && <span>Sign Out</span>}
          </button>
        </div>
      </div>
    </aside>
  )
}
