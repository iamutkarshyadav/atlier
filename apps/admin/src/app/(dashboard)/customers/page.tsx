'use client'

import React, { useState, useEffect, useMemo } from 'react'
import Link from 'next/link'
import {
  Table,
  TableHeader,
  TableBody,
  TableHead,
  TableRow,
  TableCell,
  Button,
} from '@repo/ui'
import {
  Shield,
  Truck,
  User,
  RefreshCw,
  CheckCircle2,
  UserPlus,
  AlertCircle,
  X,
  Search,
  ChevronLeft,
  ChevronRight,
  MapPin,
  Phone,
  ShoppingBag,
  Eye,
} from 'lucide-react'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { SlideOverDrawer } from '@/components/ui/SlideOverDrawer'
import { type UserProfile, type UserRole } from '@repo/supabase/utils'

const PAGE_SIZE = 25

interface Customer360 {
  user: UserProfile
  addresses: any[]
  orders: any[]
  returns: any[]
  stats: {
    totalOrders: number
    realizedOrders: number
    returnCount: number
    ltv: number
    avgOrderValue: number
    boltKeepRate: number | null
    boltKept: number
    boltDecided: number
  }
}

export default function LuxuryCustomersPage() {
  const [users, setUsers] = useState<UserProfile[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [updatingUserId, setUpdatingUserId] = useState<string | null>(null)
  const [notification, setNotification] = useState<{ type: 'success' | 'error'; message: string } | null>(null)

  // Search, Filter & Pagination
  const [searchQuery, setSearchQuery] = useState('')
  const [roleFilter, setRoleFilter] = useState<string>('all')
  const [currentPage, setCurrentPage] = useState(1)

  // Customer 360 Drawer
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [selectedProfile, setSelectedProfile] = useState<Customer360 | null>(null)
  const [loadingProfile, setLoadingProfile] = useState(false)

  // Direct Provisioning Drawer State
  const [showAddUser, setShowAddUser] = useState(false)
  const [newUserName, setNewUserName] = useState('')
  const [newUserEmail, setNewUserEmail] = useState('')
  const [newUserPassword, setNewUserPassword] = useState('')
  const [newUserRole, setNewUserRole] = useState<UserRole>('admin')
  const [isCreatingUser, setIsCreatingUser] = useState(false)
  const [pendingAdminPromotion, setPendingAdminPromotion] = useState<{
    userId: string
    targetName: string
  } | null>(null)

  const loadUsers = async () => {
    setIsLoading(true)
    try {
      const res = await fetch('/api/admin/users?limit=500', { cache: 'no-store' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(data?.error || 'Failed to load users directory')
      }
      setUsers(Array.isArray(data?.users) ? data.users : [])
    } catch (err: any) {
      setNotification({
        type: 'error',
        message: err?.message || 'Unable to load users directory',
      })
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    loadUsers()
  }, [])

  const openCustomer360 = async (userId: string) => {
    setDrawerOpen(true)
    setLoadingProfile(true)
    setSelectedProfile(null)
    try {
      const res = await fetch(`/api/admin/users/${encodeURIComponent(userId)}/profile`, {
        cache: 'no-store',
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to load profile')
      }
      setSelectedProfile(json)
    } catch (err: any) {
      setNotification({ type: 'error', message: err?.message || 'Could not load Customer 360 profile' })
      setDrawerOpen(false)
    } finally {
      setLoadingProfile(false)
    }
  }

  const executeRoleChange = async (userId: string, targetName: string, newRole: UserRole) => {
    setUpdatingUserId(userId)
    setNotification(null)

    try {
      const res = await fetch('/api/admin/users', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, role: newRole }),
      })
      const data = await res.json().catch(() => ({}))

      const canonicalRole = (data.user?.role || (newRole === 'delivery' ? 'delivery_partner' : newRole)) as UserRole
      if (!res.ok || !data.success) {
        setNotification({
          type: 'error',
          message: `Failed to assign role: ${data?.error || 'Permission error'}`,
        })
      } else {
        setUsers((prev) =>
          prev.map((u) => (u.id === userId ? { ...u, role: canonicalRole } : u))
        )
        setNotification({
          type: 'success',
          message: `Updated ${targetName} to role "${canonicalRole.toUpperCase()}".`,
        })
      }
    } catch (err: any) {
      setNotification({
        type: 'error',
        message: `Failed to assign role: ${err?.message || 'Server error'}`,
      })
    } finally {
      setUpdatingUserId(null)
    }
  }

  const handleRoleChange = async (userId: string, targetName: string, newRole: UserRole) => {
    if (newRole === 'admin') {
      setPendingAdminPromotion({ userId, targetName })
      return
    }
    await executeRoleChange(userId, targetName, newRole)
  }

  const handleCreateNewUser = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newUserEmail.trim() || !newUserName.trim() || !newUserPassword) return

    setIsCreatingUser(true)
    setNotification(null)

    try {
      const res = await fetch('/api/admin/create-user', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newUserName.trim(),
          email: newUserEmail.trim(),
          password: newUserPassword,
          role: newUserRole,
        }),
      })

      const data = await res.json()

      if (!res.ok || !data.success) {
        setNotification({ type: 'error', message: data.error || 'Failed to create user' })
      } else {
        setNotification({
          type: 'success',
          message: data.message || `User "${newUserName}" registered with role "${newUserRole.toUpperCase()}".`,
        })
        setNewUserName('')
        setNewUserEmail('')
        setNewUserPassword('')
        setShowAddUser(false)
        await loadUsers()
      }
    } catch (err: any) {
      setNotification({ type: 'error', message: err?.message || 'Error creating user' })
    } finally {
      setIsCreatingUser(false)
    }
  }

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return users.filter((u) => {
      const normRole = u.role === 'delivery' ? 'delivery_partner' : u.role
      if (roleFilter === 'staff' && normRole === 'customer') return false
      if (roleFilter !== 'all' && roleFilter !== 'staff' && normRole !== roleFilter) return false
      if (!q) return true
      return (
        (u.name || '').toLowerCase().includes(q) ||
        (u.email || '').toLowerCase().includes(q) ||
        ((u as any).phone || '').toLowerCase().includes(q) ||
        u.id.toLowerCase().includes(q)
      )
    })
  }, [users, searchQuery, roleFilter])

  const totalPages = Math.max(1, Math.ceil(filteredUsers.length / PAGE_SIZE))
  const safePage = Math.min(currentPage, totalPages)
  const paginatedUsers = useMemo(
    () => filteredUsers.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filteredUsers, safePage]
  )

  useEffect(() => {
    setCurrentPage(1)
  }, [searchQuery, roleFilter])

  const getRoleBadge = (role: UserRole) => {
    switch (role) {
      case 'admin':
        return (
          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 text-3xs font-mono uppercase bg-amber-950/40 text-amber-500 dark:text-amber-400 border border-amber-800/60 font-semibold">
            <Shield className="w-3 h-3" /> Studio Admin
          </span>
        )
      case 'warehouse_manager':
        return (
          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 text-3xs font-mono uppercase bg-sky-950/40 text-sky-400 border border-sky-800/60 font-semibold">
            <Shield className="w-3 h-3" /> Warehouse Mgr
          </span>
        )
      case 'store_manager':
        return (
          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 text-3xs font-mono uppercase bg-violet-950/40 text-violet-400 border border-violet-800/60 font-semibold">
            <Shield className="w-3 h-3" /> Store Mgr
          </span>
        )
      case 'pos_cashier':
        return (
          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 text-3xs font-mono uppercase bg-amber-950/40 text-amber-400 border border-amber-800/60 font-semibold">
            <User className="w-3 h-3" /> POS Cashier
          </span>
        )
      case 'delivery':
      case 'delivery_partner':
        return (
          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 text-3xs font-mono uppercase bg-emerald-950/40 text-emerald-400 border border-emerald-800/60 font-semibold">
            <Truck className="w-3 h-3" /> Logistics Courier
          </span>
        )
      case 'customer':
      default:
        return (
          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 text-3xs font-mono uppercase bg-chrome-950 text-zinc-400 border border-chrome-800 font-semibold">
            <User className="w-3 h-3" /> Private Patron
          </span>
        )
    }
  }

  return (
    <div className="space-y-5 font-mono">
      {/* Title Bar */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-end gap-4 border-b border-chrome-800 pb-4">
        <div>
          <span className="text-3xs uppercase tracking-wider text-zinc-500 font-semibold block">
            Customer 360 CRM &amp; Staff Access Governance
          </span>
          <h1 className="text-2xl font-light text-zinc-100 mt-0.5">
            Patrons &amp; Staff Directory
          </h1>
          <p className="text-xs text-zinc-400 font-sans mt-1">
            Inspect patron LTV, Bolt try-on keep rate, saved addresses, and order history — or manage staff roles.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="terminal"
            size="sm"
            onClick={loadUsers}
            isLoading={isLoading}
            className="flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </Button>

          <Button
            variant="default"
            size="sm"
            onClick={() => setShowAddUser(!showAddUser)}
            className="bg-zinc-100 hover:bg-white text-zinc-950 font-bold flex items-center gap-1.5 rounded-none"
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>{showAddUser ? 'Close Form' : 'Provision Account'}</span>
          </Button>
        </div>
      </div>

      {/* Notification Banner */}
      {notification && (
        <div
          className={`p-3.5 border text-xs flex items-center justify-between ${
            notification.type === 'success'
              ? 'bg-emerald-950/40 border-emerald-800/60 text-emerald-400'
              : 'bg-rose-950/40 border-rose-800/60 text-rose-400'
          }`}
        >
          <div className="flex items-center gap-2">
            {notification.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{notification.message}</span>
          </div>
          <button onClick={() => setNotification(null)} className="text-zinc-400 hover:text-zinc-100">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Provisioning Drawer */}
      {showAddUser && (
        <div className="p-5 bg-chrome-900 border border-chrome-800 space-y-4">
          <div className="flex items-center justify-between border-b border-chrome-800 pb-2">
            <span className="text-xs uppercase tracking-wider text-amber-400 font-semibold flex items-center gap-2">
              <Shield className="w-4 h-4" /> Provision Dedicated Account
            </span>
            <span className="text-3xs text-zinc-500">Supports Admins, Staff, Couriers &amp; Patrons</span>
          </div>

          <form onSubmit={handleCreateNewUser} className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <div className="space-y-1">
              <label className="text-3xs uppercase text-zinc-400 font-semibold">Full Name *</label>
              <input
                type="text"
                placeholder="e.g. Alex Vance"
                value={newUserName}
                onChange={(e) => setNewUserName(e.target.value)}
                className="w-full h-9 bg-chrome-950 border border-chrome-800 px-3 text-xs text-zinc-100"
                required
              />
            </div>

            <div className="space-y-1">
              <label className="text-3xs uppercase text-zinc-400 font-semibold">Email Address *</label>
              <input
                type="email"
                placeholder="e.g. user@atelier.internal"
                value={newUserEmail}
                onChange={(e) => setNewUserEmail(e.target.value)}
                className="w-full h-9 bg-chrome-950 border border-chrome-800 px-3 text-xs text-zinc-100"
                required
              />
            </div>

            <div className="space-y-1">
              <label className="text-3xs uppercase text-zinc-400 font-semibold">Passkey / Password *</label>
              <input
                type="text"
                value={newUserPassword}
                onChange={(e) => setNewUserPassword(e.target.value)}
                className="w-full h-9 bg-chrome-950 border border-chrome-800 px-3 text-xs text-zinc-100"
                required
              />
            </div>

            <div className="space-y-1">
              <label className="text-3xs uppercase text-zinc-400 font-semibold">Assigned Role *</label>
              <select
                value={newUserRole}
                onChange={(e) => setNewUserRole(e.target.value as UserRole)}
                className="w-full h-9 bg-chrome-950 border border-chrome-800 px-3 text-xs text-zinc-100"
              >
                <option value="admin">Studio Admin</option>
                <option value="warehouse_manager">Warehouse Manager</option>
                <option value="store_manager">Store Manager</option>
                <option value="pos_cashier">POS Cashier</option>
                <option value="delivery_partner">Logistics Courier</option>
                <option value="customer">Private Patron</option>
              </select>
            </div>

            <div className="sm:col-span-4 flex justify-end gap-2">
              <Button type="button" variant="terminal" size="sm" onClick={() => setShowAddUser(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                isLoading={isCreatingUser}
                className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-none"
              >
                Create Account
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* Search & Role Filters */}
      <div className="p-2.5 bg-chrome-900 border border-chrome-800 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2 text-xs">
        <div className="relative flex-1 max-w-md">
          <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-2.5" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search name, email, phone, or UUID..."
            className="w-full h-8 bg-chrome-950 border border-chrome-800 pl-8 pr-3 text-xs text-zinc-100"
          />
        </div>

        <div className="flex items-center gap-2">
          <select
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
            className="h-8 bg-chrome-950 border border-chrome-800 px-2.5 text-2xs text-zinc-200"
          >
            <option value="all">All Roles ({users.length})</option>
            <option value="customer">Customers Only</option>
            <option value="staff">Staff &amp; Fleet Only</option>
            <option value="admin">Admins</option>
            <option value="warehouse_manager">Warehouse Managers</option>
            <option value="store_manager">Store Managers</option>
            <option value="pos_cashier">POS Cashiers</option>
            <option value="delivery_partner">Couriers</option>
          </select>
          <span className="text-3xs text-zinc-500 tabular-nums whitespace-nowrap">
            {filteredUsers.length} matches
          </span>
        </div>
      </div>

      {/* Users & Roles Directory Table */}
      <div className="border border-chrome-800 bg-chrome-900 overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow className="border-b border-chrome-800 bg-chrome-950 hover:bg-transparent">
              <TableHead className="font-semibold text-zinc-400">Identity</TableHead>
              <TableHead className="font-semibold text-zinc-400">Contact</TableHead>
              <TableHead className="font-semibold text-zinc-400">Role</TableHead>
              <TableHead className="font-semibold text-zinc-400">Reassign Role</TableHead>
              <TableHead className="text-right font-semibold text-zinc-400">Registered</TableHead>
              <TableHead className="text-right font-semibold text-zinc-400">CRM 360</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {paginatedUsers.map((u) => (
              <TableRow key={u.id} className="border-b border-chrome-850 hover:bg-chrome-850 transition-colors">
                <TableCell>
                  <div className="space-y-0.5">
                    <p className="font-semibold text-zinc-100 text-xs">{u.name || 'Anonymous Patron'}</p>
                    <p className="text-3xs text-zinc-500">UUID: {u.id.slice(0, 8)}...{u.id.slice(-4)}</p>
                  </div>
                </TableCell>
                <TableCell className="text-xs text-zinc-300">
                  <div>{u.email || 'N/A'}</div>
                  {(u as any).phone && (
                    <div className="text-3xs text-zinc-500 flex items-center gap-1 mt-0.5">
                      <Phone className="w-2.5 h-2.5" />
                      <span>{(u as any).phone}</span>
                    </div>
                  )}
                </TableCell>
                <TableCell>{getRoleBadge(u.role)}</TableCell>
                <TableCell>
                  <div className="flex items-center gap-2">
                    <select
                      value={u.role === 'delivery' ? 'delivery_partner' : u.role}
                      disabled={updatingUserId === u.id}
                      onChange={(e) => handleRoleChange(u.id, u.name, e.target.value as UserRole)}
                      className="bg-chrome-950 border border-chrome-750 text-xs text-zinc-100 px-2 py-1"
                    >
                      <option value="customer">Customer (Patron)</option>
                      <option value="delivery_partner">Delivery Partner (Courier)</option>
                      <option value="pos_cashier">POS Cashier</option>
                      <option value="store_manager">Store Manager</option>
                      <option value="warehouse_manager">Warehouse Manager</option>
                      <option value="admin">Studio Admin (Owner)</option>
                    </select>
                    {updatingUserId === u.id && (
                      <span className="text-3xs text-amber-400 animate-pulse">Syncing...</span>
                    )}
                  </div>
                </TableCell>
                <TableCell className="text-right text-xs text-zinc-500 tabular-nums">
                  {u.created_at ? new Date(u.created_at).toLocaleDateString() : 'Active'}
                </TableCell>
                <TableCell className="text-right">
                  <Button
                    variant="terminal"
                    size="sm"
                    onClick={() => openCustomer360(u.id)}
                    className="h-7 px-2.5 text-3xs inline-flex items-center gap-1"
                  >
                    <Eye className="w-3 h-3 text-cyan-400" />
                    <span>360°</span>
                  </Button>
                </TableCell>
              </TableRow>
            ))}

            {paginatedUsers.length === 0 && !isLoading && (
              <TableRow>
                <TableCell colSpan={6} className="py-12 text-center text-xs text-zinc-500">
                  No patron or staff profiles match your filter.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>

      {/* Pagination Bar */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between text-2xs text-zinc-400">
          <span>
            Page {safePage} of {totalPages} ({filteredUsers.length} total)
          </span>
          <div className="flex items-center gap-2">
            <Button
              variant="terminal"
              size="sm"
              disabled={safePage <= 1}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              className="h-7 px-2 text-3xs"
            >
              <ChevronLeft className="w-3 h-3" /> Prev
            </Button>
            <Button
              variant="terminal"
              size="sm"
              disabled={safePage >= totalPages}
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              className="h-7 px-2 text-3xs"
            >
              Next <ChevronRight className="w-3 h-3" />
            </Button>
          </div>
        </div>
      )}

      {/* Customer 360 Slide-Over Drawer */}
      <SlideOverDrawer
        isOpen={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={selectedProfile?.user.name || 'Customer 360 Profile'}
        description={selectedProfile?.user.email || 'Loading customer intelligence...'}
        width="max-w-xl"
      >
        {loadingProfile || !selectedProfile ? (
          <div className="py-12 text-center text-xs text-zinc-500 animate-pulse">
            Loading Customer 360 profile...
          </div>
        ) : (
          <div className="space-y-5 text-xs">
            {/* Contact */}
            <div className="p-3 bg-chrome-950 border border-chrome-800 space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-zinc-100">{selectedProfile.user.name}</span>
                {getRoleBadge(selectedProfile.user.role)}
              </div>
              <div className="text-2xs text-zinc-400">{selectedProfile.user.email}</div>
              <div className="text-2xs text-zinc-400 flex items-center gap-1">
                <Phone className="w-3 h-3" />
                <span>{(selectedProfile.user as any).phone || 'No phone on file'}</span>
              </div>
            </div>

            {/* KPI Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
              <div className="p-2.5 bg-chrome-950 border border-chrome-800">
                <div className="text-3xs text-zinc-500 uppercase">LTV</div>
                <div className="text-sm font-bold text-emerald-400 tabular-nums">
                  ₹{selectedProfile.stats.ltv.toLocaleString('en-IN')}
                </div>
              </div>
              <div className="p-2.5 bg-chrome-950 border border-chrome-800">
                <div className="text-3xs text-zinc-500 uppercase">Orders</div>
                <div className="text-sm font-bold text-zinc-100 tabular-nums">
                  {selectedProfile.stats.totalOrders}
                </div>
              </div>
              <div className="p-2.5 bg-chrome-950 border border-chrome-800">
                <div className="text-3xs text-zinc-500 uppercase">Returns</div>
                <div className="text-sm font-bold text-amber-400 tabular-nums">
                  {selectedProfile.stats.returnCount}
                </div>
              </div>
              <div className="p-2.5 bg-chrome-950 border border-chrome-800">
                <div className="text-3xs text-zinc-500 uppercase">Bolt Keep %</div>
                <div className="text-sm font-bold text-cyan-400 tabular-nums">
                  {selectedProfile.stats.boltKeepRate !== null
                    ? `${selectedProfile.stats.boltKeepRate}%`
                    : '—'}
                </div>
              </div>
            </div>

            {/* Saved Addresses */}
            <div className="space-y-2">
              <h4 className="text-3xs uppercase font-bold text-zinc-400 flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-cyan-400" />
                Saved Addresses ({selectedProfile.addresses.length})
              </h4>
              {selectedProfile.addresses.length === 0 ? (
                <div className="p-3 bg-chrome-950 border border-chrome-800 text-2xs text-zinc-500">
                  No saved addresses on file.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {selectedProfile.addresses.map((addr: any, idx: number) => (
                    <div key={addr.id || idx} className="p-2.5 bg-chrome-950 border border-chrome-800 text-2xs text-zinc-300">
                      <div className="font-semibold text-zinc-100">
                        {addr.label || addr.recipient_name || addr.full_name || addr.address_type || `Address ${idx + 1}`}
                        {addr.is_default || addr.is_default_shipping ? ' (Default)' : ''}
                      </div>
                      <div>
                        {[
                          addr.flat_building,
                          addr.street_area || addr.street_address || addr.address_line1 || addr.street,
                          addr.unit_or_suite || addr.address_line2,
                          addr.landmark,
                          addr.city,
                          addr.state_or_province || addr.state,
                          addr.postal_code || addr.pincode,
                          addr.country,
                        ]
                          .filter(Boolean)
                          .join(', ')}
                      </div>
                      {addr.phone && (
                        <div className="text-3xs text-zinc-500 mt-0.5">{addr.phone}</div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Order History */}
            <div className="space-y-2">
              <h4 className="text-3xs uppercase font-bold text-zinc-400 flex items-center gap-1.5">
                <ShoppingBag className="w-3.5 h-3.5 text-emerald-400" />
                Order History ({selectedProfile.orders.length})
              </h4>
              {selectedProfile.orders.length === 0 ? (
                <div className="p-3 bg-chrome-950 border border-chrome-800 text-2xs text-zinc-500">
                  No orders placed yet.
                </div>
              ) : (
                <div className="divide-y divide-chrome-800 border border-chrome-800 bg-chrome-950 max-h-60 overflow-y-auto">
                  {selectedProfile.orders.map((ord: any) => (
                    <div key={ord.id} className="p-2.5 flex items-center justify-between text-2xs">
                      <div>
                        <Link
                          href={`/orders?search=${encodeURIComponent(ord.order_number || ord.id.slice(0, 8))}`}
                          className="font-bold text-cyan-300 hover:underline"
                        >
                          {ord.order_number || `ORD-${ord.id.slice(0, 8)}`}
                        </Link>
                        <div className="text-3xs text-zinc-500 uppercase">
                          {ord.status} · {ord.delivery_mode === 'try_on' ? 'Bolt Try-On' : 'Standard'} · {String(ord.created_at || '').slice(0, 10)}
                        </div>
                      </div>
                      <span className="font-bold text-zinc-100 tabular-nums">
                        ₹{Number(ord.total || 0).toLocaleString('en-IN')}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Return Requests */}
            {selectedProfile.returns.length > 0 && (
              <div className="space-y-2">
                <h4 className="text-3xs uppercase font-bold text-zinc-400">
                  Return Requests ({selectedProfile.returns.length})
                </h4>
                <div className="divide-y divide-chrome-800 border border-chrome-800 bg-chrome-950">
                  {selectedProfile.returns.map((ret: any) => (
                    <div key={ret.id} className="p-2.5 flex items-center justify-between text-2xs">
                      <span className="text-zinc-300">{ret.reason || 'Return requested'}</span>
                      <span className="text-3xs uppercase text-amber-400">{ret.status}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </SlideOverDrawer>

      <ConfirmModal
        isOpen={Boolean(pendingAdminPromotion)}
        title="Promote User to Studio Admin"
        description={`Grant full Studio Admin privileges to "${pendingAdminPromotion?.targetName || 'this user'}"? Admins can manage inventory, pricing, orders, and staff roles.`}
        confirmLabel="Confirm Admin Promotion"
        variant="warning"
        isLoading={Boolean(pendingAdminPromotion && updatingUserId === pendingAdminPromotion.userId)}
        onConfirm={async () => {
          if (!pendingAdminPromotion) return
          const target = pendingAdminPromotion
          setPendingAdminPromotion(null)
          await executeRoleChange(target.userId, target.targetName, 'admin')
        }}
        onCancel={() => setPendingAdminPromotion(null)}
      />
    </div>
  )
}
