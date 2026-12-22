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
  PanelLeftClose,
  PanelLeftOpen,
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
    label: 'Inbound & Payables',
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
    label: 'Catalog & Storefront',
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
      { href: '/collections', label: 'Collections', icon: Layers },
      {
        href: '/reviews',
        label: 'Reviews',
        icon: Star,
        badge: { key: 'pendingReviewsCount', variant: 'amber', title: 'Reviews awaiting moderation' },
      },
      { href: '/barcodes', label: 'Barcode Studio', icon: BarcodeIcon },
    ],
  },
  {
    label: 'Warehouse',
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
    label: 'Growth',
    items: [
      { href: '/promotions', label: 'Campaigns & Coupons', icon: Tag, exact: true },
      { href: '/popups', label: 'Pop-Up Studio', icon: Layers, exact: false },
      { href: '/promotions/markdowns', label: 'Markdowns', icon: TrendingDown },
      { href: '/promotions/analytics', label: 'Analytics', icon: BarChart3 },
    ],
  },
  {
    label: 'Admin',
    items: [
      { href: '/gst', label: 'GST & Tax Filing', icon: ShieldCheck },
      { href: '/customers', label: 'Customers & Staff', icon: Users },
      { href: '/cms', label: 'Storefront CMS', icon: Layers },
      { href: '/sop', label: 'SOP Manual', icon: BookOpen, exact: false },
    ],
  },
]

function isItemActive(pathname: string, item: NavItem): boolean {
  return item.exact
    ? pathname === item.href
    : pathname === item.href || (item.href !== '/dashboard' && pathname.startsWith(item.href))
}

export function AdminSidebar() {
  const pathname = usePathname() || ''
  const router = useRouter()
  const [collapsed, setCollapsed] = useState(false)
  const [userRole, setUserRole] = useState<string | null>(null)

  const { isLight, setTheme, toggleTheme } = useTheme()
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
        // Keep default sidebar on transient auth read failure
      }
    }
    resolveRole()
    return () => {
      active = false
    }
  }, [])

  const visibleNavGroups = useMemo(() => {
    if (userRole !== 'pos_cashier') return NAV_GROUPS
    return NAV_GROUPS.map((group) => ({
      ...group,
      items: group.items.filter((item) =>
        ['/pos', '/orders', '/storefront-inventory', '/sop'].some((prefix) =>
          item.href.startsWith(prefix)
        )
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
      className={`bg-chrome-900 border-r border-chrome-800 flex flex-col justify-between shrink-0 h-full max-h-screen min-h-0 transition-[width] duration-200 select-none ${
        collapsed ? 'w-[68px]' : 'w-[244px]'
      }`}
    >
      {/* Top: Quiet Architectural Brand + Scrollable Navigation */}
      <div className="flex flex-col min-h-0 flex-1 overflow-hidden">
        {/* Brand Header (Matches h-14 Top Bar) */}
        <div className="h-14 px-3.5 flex items-center justify-between border-b border-chrome-800 shrink-0">
          {!collapsed ? (
            <Link
              href={userRole === 'pos_cashier' ? '/pos' : '/dashboard'}
              className="flex items-center gap-2.5 min-w-0 group"
            >
              <span
                className="w-7 h-7 rounded-md shrink-0 flex items-center justify-center text-2xs font-bold tracking-tight text-white"
                style={{ backgroundColor: '#065f46' }}
              >
                TG
              </span>
              <span className="text-sm font-semibold tracking-tight text-zinc-100 truncate">
                Maison TG
              </span>
            </Link>
          ) : (
            <Link
              href={userRole === 'pos_cashier' ? '/pos' : '/dashboard'}
              className="mx-auto"
              title="Maison TG"
            >
              <span
                className="w-8 h-8 rounded-md flex items-center justify-center text-2xs font-bold text-white"
                style={{ backgroundColor: '#065f46' }}
              >
                TG
              </span>
            </Link>
          )}

          {!collapsed && (
            <button
              type="button"
              onClick={() => setCollapsed(true)}
              className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-chrome-850 transition-colors"
              title="Collapse sidebar"
              aria-label="Collapse sidebar"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
          )}
        </div>

        {collapsed && (
          <div className="pt-2 flex justify-center shrink-0">
            <button
              type="button"
              onClick={() => setCollapsed(false)}
              className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-chrome-850 transition-colors"
              title="Expand sidebar"
              aria-label="Expand sidebar"
            >
              <PanelLeftOpen className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Calm, Clean, Independently Scrollable Menu */}
        <nav
          aria-label="Admin navigation"
          className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain px-2.5 py-3 space-y-5 sidebar-scroller"
        >
          {visibleNavGroups.map((group, groupIdx) => (
            <div
              key={group.label}
              className={
                collapsed && groupIdx > 0
                  ? 'pt-3 border-t border-chrome-800 space-y-1'
                  : 'space-y-0.5'
              }
            >
              {!collapsed && (
                <div className="px-2.5 pb-1.5 text-3xs font-medium text-zinc-500">
                  {group.label}
                </div>
              )}

              <div className={collapsed ? 'flex flex-col items-center gap-1' : 'space-y-0.5'}>
                {group.items.map((item) => {
                  const Icon = item.icon
                  const isActive = isItemActive(pathname, item)
                  const badgeValue = item.badge?.key ? metrics[item.badge.key] : 0
                  const isLive = Boolean(item.badge?.isLive && badgeValue > 0)
                  const hasActiveBadge = typeof badgeValue === 'number' && badgeValue > 0
                  const badgeTitle =
                    item.badge?.key === 'outboundQueueCount' && hasActiveBadge
                      ? `Pick/Dispatch: ${metrics.pendingPickOrdersCount} · Returns: ${metrics.pendingReturnsCount} · Quarantine: ${metrics.quarantineItemsCount}`
                      : item.badge?.key === 'storefrontAttentionCount' && hasActiveBadge
                        ? `Inbound awaiting media/price: ${metrics.inboundPendingPublishCount} · Low-stock SKUs: ${metrics.lowStockCount}`
                        : item.badge?.title || item.label

                  if (collapsed) {
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        aria-current={isActive ? 'page' : undefined}
                        title={item.label}
                        className={`relative w-10 h-9 rounded-md flex items-center justify-center transition-colors ${
                          isActive
                            ? 'bg-emerald-950/60 text-emerald-400'
                            : 'text-zinc-400 hover:text-zinc-100 hover:bg-chrome-850'
                        }`}
                      >
                        <Icon className="w-4 h-4" />
                        {hasActiveBadge && (
                          <SidebarBadge
                            value={badgeValue}
                            variant={item.badge?.variant}
                            isLive={isLive}
                            collapsed={true}
                            title={badgeTitle}
                          />
                        )}
                      </Link>
                    )
                  }

                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      aria-current={isActive ? 'page' : undefined}
                      className={`relative flex items-center justify-between gap-2 px-2.5 py-2 rounded-md text-xs transition-colors ${
                        isActive
                          ? 'bg-chrome-850 text-zinc-100 font-semibold'
                          : 'text-zinc-400 hover:text-zinc-100 hover:bg-chrome-850/70 font-normal'
                      }`}
                    >
                      {isActive && (
                        <span
                          aria-hidden="true"
                          className="absolute left-0 top-1.5 bottom-1.5 w-[2.5px] rounded-full bg-emerald-500"
                        />
                      )}

                      <span className="flex items-center gap-2.5 min-w-0">
                        <Icon
                          className={`w-4 h-4 shrink-0 ${
                            isActive ? 'text-emerald-500' : 'text-zinc-500'
                          }`}
                        />
                        <span className="truncate">{item.label}</span>
                      </span>

                      {hasActiveBadge && (
                        <SidebarBadge
                          value={badgeValue}
                          variant={item.badge?.variant}
                          isLive={isLive}
                          title={badgeTitle}
                        />
                      )}
                    </Link>
                  )
                })}
              </div>
            </div>
          ))}
        </nav>
      </div>

      {/* Minimal Footer: Theme Switch + Sign Out */}
      <div className="p-2.5 border-t border-chrome-800 shrink-0 space-y-1.5">
        {!collapsed ? (
          <>
            <div className="grid grid-cols-2 gap-1 p-0.5 rounded-md bg-chrome-950 border border-chrome-800">
              <button
                type="button"
                onClick={() => setTheme('light')}
                className={`h-7 rounded text-3xs font-medium flex items-center justify-center gap-1.5 transition-colors ${
                  isLight
                    ? 'bg-chrome-900 text-zinc-100 shadow-sm border border-chrome-800'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                <Sun className="w-3.5 h-3.5" /> Light
              </button>
              <button
                type="button"
                onClick={() => setTheme('dark')}
                className={`h-7 rounded text-3xs font-medium flex items-center justify-center gap-1.5 transition-colors ${
                  !isLight
                    ? 'bg-chrome-900 text-zinc-100 shadow-sm border border-chrome-800'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                <Moon className="w-3.5 h-3.5" /> Dark
              </button>
            </div>

            <button
              type="button"
              onClick={handleLogout}
              className="w-full h-8 px-2.5 rounded-md flex items-center gap-2.5 text-xs text-zinc-400 hover:text-rose-400 hover:bg-chrome-850 transition-colors"
            >
              <LogOut className="w-4 h-4 shrink-0" />
              <span>Sign out</span>
            </button>
          </>
        ) : (
          <div className="flex flex-col items-center gap-1">
            <button
              type="button"
              onClick={toggleTheme}
              className="w-10 h-8 rounded-md flex items-center justify-center text-zinc-400 hover:text-zinc-100 hover:bg-chrome-850 transition-colors"
              title={isLight ? 'Switch to Dark Mode' : 'Switch to Light Mode'}
              aria-label="Toggle theme"
            >
              {isLight ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="w-10 h-8 rounded-md flex items-center justify-center text-zinc-400 hover:text-rose-400 hover:bg-chrome-850 transition-colors"
              title="Sign out"
              aria-label="Sign out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>
    </aside>
  )
}
