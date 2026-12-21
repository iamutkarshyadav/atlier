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
  ChevronDown,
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
  Search,
  X,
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
  dotColor: string
  activeAccent: string
  items: NavItem[]
}

const STORAGE_COLLAPSED_GROUPS = 'maison_tg_sidebar_closed_groups_v1'

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Operations',
    dotColor: 'bg-emerald-500',
    activeAccent: 'text-emerald-400',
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
    dotColor: 'bg-amber-500',
    activeAccent: 'text-amber-400',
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
    dotColor: 'bg-violet-500',
    activeAccent: 'text-violet-400',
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
      { href: '/collections', label: 'Collections & Occasions', icon: Layers },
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
    dotColor: 'bg-cyan-500',
    activeAccent: 'text-cyan-400',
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
    dotColor: 'bg-rose-500',
    activeAccent: 'text-rose-400',
    items: [
      { href: '/promotions', label: 'Campaigns & Coupons', icon: Tag, exact: true },
      { href: '/popups', label: 'Pop-Up Studio', icon: Layers, exact: false },
      { href: '/promotions/markdowns', label: 'Scheduled Markdowns', icon: TrendingDown },
      { href: '/promotions/analytics', label: 'Redemption Analytics', icon: BarChart3 },
    ],
  },
  {
    label: 'Administration',
    dotColor: 'bg-sky-500',
    activeAccent: 'text-sky-400',
    items: [
      { href: '/gst', label: 'GST & Tax Filing', icon: ShieldCheck },
      { href: '/customers', label: 'Customers & Staff', icon: Users },
      { href: '/cms', label: 'Storefront CMS', icon: Layers },
    ],
  },
  {
    label: 'Help & Manual',
    dotColor: 'bg-teal-500',
    activeAccent: 'text-teal-400',
    items: [{ href: '/sop', label: 'SOP Manual', icon: BookOpen, exact: false }],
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
  const [menuQuery, setMenuQuery] = useState('')
  const [closedGroups, setClosedGroups] = useState<Record<string, boolean>>({})
  const [userRole, setUserRole] = useState<string | null>(null)

  const { toggleTheme, isLight, setTheme } = useTheme()
  const { metrics } = useAdminMetrics()

  // Hydrate collapsed group state
  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_COLLAPSED_GROUPS)
      if (saved) {
        const parsed = JSON.parse(saved)
        if (parsed && typeof parsed === 'object') setClosedGroups(parsed)
      }
    } catch {
      // Ignore storage errors
    }
  }, [])

  // Auto-open the group containing the active route
  useEffect(() => {
    const activeGroup = NAV_GROUPS.find((g) => g.items.some((it) => isItemActive(pathname, it)))
    if (activeGroup && closedGroups[activeGroup.label]) {
      setClosedGroups((prev) => {
        const next = { ...prev, [activeGroup.label]: false }
        try {
          localStorage.setItem(STORAGE_COLLAPSED_GROUPS, JSON.stringify(next))
        } catch {}
        return next
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname])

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

  const toggleGroup = (label: string) => {
    setClosedGroups((prev) => {
      const next = { ...prev, [label]: !prev[label] }
      try {
        localStorage.setItem(STORAGE_COLLAPSED_GROUPS, JSON.stringify(next))
      } catch {}
      return next
    })
  }

  const visibleNavGroups = useMemo(() => {
    const q = menuQuery.trim().toLowerCase()
    const baseGroups =
      userRole !== 'pos_cashier'
        ? NAV_GROUPS
        : NAV_GROUPS.map((group) => ({
            ...group,
            items: group.items.filter((item) =>
              ['/pos', '/orders', '/storefront-inventory', '/sop'].some((prefix) =>
                item.href.startsWith(prefix)
              )
            ),
          })).filter((group) => group.items.length > 0)

    if (!q) return baseGroups
    return baseGroups
      .map((group) => ({
        ...group,
        items: group.items.filter(
          (item) =>
            item.label.toLowerCase().includes(q) || group.label.toLowerCase().includes(q)
        ),
      }))
      .filter((group) => group.items.length > 0)
  }, [userRole, menuQuery])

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
      className={`bg-chrome-900 border-r border-chrome-800 flex flex-col justify-between shrink-0 h-full max-h-screen min-h-0 transition-all duration-200 select-none ${
        collapsed ? 'w-[72px]' : 'w-[268px]'
      }`}
    >
      {/* Top Section: Brand + Quick Jump + Scrollable Groups */}
      <div className="flex flex-col min-h-0 flex-1 overflow-hidden">
        {/* Luxury Brand Header */}
        <div className="h-16 px-3.5 flex items-center justify-between border-b border-chrome-800 shrink-0 relative">
          {!collapsed ? (
            <Link
              href={userRole === 'pos_cashier' ? '/pos' : '/dashboard'}
              className="flex items-center gap-3 group min-w-0"
            >
              <span
                className="w-9 h-9 rounded-xl shrink-0 flex items-center justify-center font-extrabold text-xs tracking-tight text-white shadow-md ring-1 ring-white/20 transition-transform duration-200 group-hover:scale-105"
                style={{
                  background:
                    'linear-gradient(135deg, #059669 0%, #0d9488 52%, #d97706 100%)',
                }}
              >
                TG
              </span>
              <div className="flex flex-col leading-none min-w-0">
                <div className="flex items-center gap-1">
                  <span className="text-sm font-extrabold tracking-wide text-zinc-100">
                    Maison
                  </span>
                  <span className="text-sm font-extrabold tracking-wide text-emerald-500">
                    TG
                  </span>
                </div>
                <span className="mt-1 text-3xs uppercase font-bold tracking-[0.14em] text-amber-400 leading-none">
                  OMS • WMS
                </span>
              </div>
            </Link>
          ) : (
            <Link
              href={userRole === 'pos_cashier' ? '/pos' : '/dashboard'}
              className="mx-auto group"
              title="Maison TG"
            >
              <span
                className="w-9 h-9 rounded-xl flex items-center justify-center font-extrabold text-xs tracking-tight text-white shadow-md ring-1 ring-white/20 transition-transform group-hover:scale-105"
                style={{
                  background:
                    'linear-gradient(135deg, #059669 0%, #0d9488 52%, #d97706 100%)',
                }}
              >
                TG
              </span>
            </Link>
          )}

          {!collapsed && (
            <button
              type="button"
              onClick={() => setCollapsed(true)}
              className="w-7 h-7 rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-100 hover:bg-chrome-850 border border-transparent hover:border-chrome-800 transition-all"
              title="Collapse sidebar"
              aria-label="Collapse sidebar"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Expand handle when collapsed */}
        {collapsed && (
          <div className="px-3 pt-2.5 pb-1 shrink-0 flex justify-center">
            <button
              type="button"
              onClick={() => setCollapsed(false)}
              className="w-10 h-7 rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-100 hover:bg-chrome-850 border border-chrome-800 transition-all"
              title="Expand sidebar"
              aria-label="Expand sidebar"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Quick Menu Search */}
        {!collapsed && (
          <div className="px-3 pt-3 pb-1 shrink-0">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={menuQuery}
                onChange={(e) => setMenuQuery(e.target.value)}
                placeholder="Quick find menu..."
                className="w-full h-9 rounded-lg bg-chrome-950 border border-chrome-800 pl-8 pr-7 text-2xs text-zinc-100 placeholder-zinc-500 focus:border-emerald-500 focus:outline-none transition-colors"
              />
              {menuQuery && (
                <button
                  type="button"
                  onClick={() => setMenuQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-100"
                  aria-label="Clear menu filter"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Independently Scrollable Collapsible Navigation */}
        <nav
          aria-label="Admin navigation"
          className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain px-2.5 py-3 space-y-2.5 sidebar-scroller"
        >
          {visibleNavGroups.map((group, groupIdx) => {
            const isSearching = menuQuery.trim().length > 0
            const isGroupOpen = isSearching || collapsed || !closedGroups[group.label]
            const groupBadgeTotal = group.items.reduce((sum, it) => {
              const val = it.badge?.key ? Number(metrics[it.badge.key] || 0) : 0
              return sum + (Number.isFinite(val) ? val : 0)
            }, 0)

            return (
              <div
                key={group.label}
                className={
                  collapsed && groupIdx > 0
                    ? 'pt-2.5 border-t border-chrome-800/80 space-y-1.5'
                    : 'space-y-0.5'
                }
              >
                {!collapsed && (
                  <button
                    type="button"
                    onClick={() => toggleGroup(group.label)}
                    className="w-full px-2 py-1.5 rounded-md flex items-center justify-between gap-2 hover:bg-chrome-850/70 transition-colors group"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${group.dotColor}`} />
                      <span className="text-3xs uppercase tracking-[0.1em] font-bold text-zinc-400 group-hover:text-zinc-100 truncate">
                        {group.label}
                      </span>
                    </span>

                    <span className="flex items-center gap-1.5 shrink-0">
                      {!isGroupOpen && groupBadgeTotal > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full text-3xs font-bold tabular-nums bg-emerald-950/60 text-emerald-300 border border-emerald-700/60 leading-none">
                          {groupBadgeTotal > 99 ? '99+' : groupBadgeTotal}
                        </span>
                      )}
                      <ChevronDown
                        className={`w-3.5 h-3.5 text-zinc-500 transition-transform duration-200 ${
                          isGroupOpen ? 'rotate-0' : '-rotate-90'
                        }`}
                      />
                    </span>
                  </button>
                )}

                {isGroupOpen && (
                  <div className={collapsed ? 'space-y-1.5 flex flex-col items-center' : 'space-y-0.5 pt-0.5'}>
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
                            className={`relative w-10 h-10 rounded-xl flex items-center justify-center transition-all ${
                              isActive
                                ? 'bg-emerald-500 text-zinc-950 shadow-md ring-2 ring-emerald-500/30'
                                : 'text-zinc-400 hover:text-zinc-100 hover:bg-chrome-850'
                            }`}
                          >
                            <Icon className="w-[18px] h-[18px]" />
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
                          className={`relative flex items-center justify-between gap-2 pl-2.5 pr-2 py-2 rounded-lg text-2xs transition-all duration-150 group ${
                            isActive
                              ? 'bg-emerald-950/60 border border-emerald-700/70 text-emerald-300 font-bold shadow-sm'
                              : 'border border-transparent text-zinc-300 hover:text-zinc-100 hover:bg-chrome-850 font-medium'
                          }`}
                        >
                          {isActive && (
                            <span
                              aria-hidden="true"
                              className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-emerald-500"
                            />
                          )}

                          <div className="flex items-center gap-2.5 min-w-0 flex-1">
                            <span
                              className={`shrink-0 w-7 h-7 rounded-lg flex items-center justify-center transition-all ${
                                isActive
                                  ? 'bg-emerald-500 text-zinc-950 shadow-sm'
                                  : 'bg-chrome-950/70 border border-chrome-800/80 text-zinc-400 group-hover:text-zinc-100 group-hover:border-chrome-750'
                              }`}
                            >
                              <Icon className="w-4 h-4" />
                            </span>
                            <span className="truncate">{item.label}</span>
                          </div>

                          {hasActiveBadge ? (
                            <div className="flex items-center shrink-0">
                              <SidebarBadge
                                value={badgeValue}
                                variant={item.badge?.variant}
                                isLive={isLive}
                                title={badgeTitle}
                              />
                            </div>
                          ) : isActive ? (
                            <ChevronRight className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          ) : null}
                        </Link>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}

          {visibleNavGroups.length === 0 && !collapsed && (
            <div className="py-8 px-3 text-center space-y-2">
              <p className="text-2xs text-zinc-400">No menu matches &ldquo;{menuQuery}&rdquo;</p>
              <button
                type="button"
                onClick={() => setMenuQuery('')}
                className="text-3xs font-bold text-emerald-400 hover:underline"
              >
                Reset search
              </button>
            </div>
          )}
        </nav>
      </div>

      {/* Elevated Footer Dock */}
      <div className="p-2.5 border-t border-chrome-800 shrink-0 bg-chrome-950/60 space-y-2">
        {!collapsed ? (
          <>
            {/* Segmented Theme Switcher */}
            <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-chrome-950 border border-chrome-800">
              <button
                type="button"
                onClick={() => setTheme('light')}
                className={`h-7 rounded-md text-3xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                  isLight
                    ? 'bg-emerald-500 text-zinc-950 shadow-sm'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                <Sun className="w-3.5 h-3.5" /> Light
              </button>
              <button
                type="button"
                onClick={() => setTheme('dark')}
                className={`h-7 rounded-md text-3xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                  !isLight
                    ? 'bg-emerald-500 text-zinc-950 shadow-sm'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                <Moon className="w-3.5 h-3.5" /> Dark
              </button>
            </div>

            <button
              type="button"
              onClick={handleLogout}
              className="w-full h-9 px-3 rounded-lg flex items-center justify-center gap-2 text-2xs font-semibold text-zinc-300 hover:text-rose-300 bg-chrome-900 hover:bg-rose-950/40 border border-chrome-800 hover:border-rose-700/60 transition-all"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>
          </>
        ) : (
          <div className="flex flex-col items-center gap-1.5">
            <button
              type="button"
              onClick={toggleTheme}
              className="w-10 h-9 rounded-lg flex items-center justify-center text-zinc-300 hover:text-zinc-100 bg-chrome-900 border border-chrome-800 hover:bg-chrome-850 transition-all"
              title={isLight ? 'Switch to Dark Mode' : 'Switch to Light Mode'}
              aria-label="Toggle theme"
            >
              {isLight ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="w-10 h-9 rounded-lg flex items-center justify-center text-zinc-300 hover:text-rose-300 bg-chrome-900 border border-chrome-800 hover:bg-rose-950/40 hover:border-rose-700/60 transition-all"
              title="Sign Out"
              aria-label="Sign Out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>
    </aside>
  )
}
