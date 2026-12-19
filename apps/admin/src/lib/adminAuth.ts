import { NextResponse } from 'next/server'
import { createServerSupabaseClient } from '@repo/supabase/server'

export const STAFF_ROLES = ['admin', 'warehouse_manager', 'store_manager', 'pos_cashier'] as const
export type StaffRole = (typeof STAFF_ROLES)[number]

export interface AdminStaffContext {
  authorized: boolean
  userId: string | null
  role: string | null
  email: string | null
  assignedLocationId: string | null
  status: 200 | 401 | 403
  error?: string
}

export async function resolveAdminStaffContext(): Promise<AdminStaffContext> {
  try {
    const supabase = await createServerSupabaseClient()
    const {
      data: { user },
      error: authErr,
    } = await supabase.auth.getUser()

    if (authErr || !user) {
      return {
        authorized: false,
        userId: null,
        role: null,
        email: null,
        assignedLocationId: null,
        status: 401,
        error: 'Unauthorized: Valid staff session required',
      }
    }

    const { data: profile } = await supabase
      .from('users')
      .select('role, email, assigned_location_id')
      .eq('id', user.id)
      .maybeSingle()

    const role = (profile?.role || user.app_metadata?.role || null) as string | null
    const email = profile?.email || user.email || null
    const assignedLocationId = profile?.assigned_location_id || null

    if (!role || !(STAFF_ROLES as readonly string[]).includes(role)) {
      return {
        authorized: false,
        userId: user.id,
        role,
        email,
        assignedLocationId,
        status: 403,
        error: 'Forbidden: Omnichannel staff privileges required',
      }
    }

    return {
      authorized: true,
      userId: user.id,
      role,
      email,
      assignedLocationId,
      status: 200,
    }
  } catch {
    return {
      authorized: false,
      userId: null,
      role: null,
      email: null,
      assignedLocationId: null,
      status: 401,
      error: 'Unauthorized: Staff session verification failed',
    }
  }
}

export async function requireAdminStaff(options?: {
  allowedRoles?: readonly string[]
  enforceInDev?: boolean
}): Promise<{ ok: true; staff: AdminStaffContext } | { ok: false; response: NextResponse }> {
  const staff = await resolveAdminStaffContext()
  const mustEnforce = options?.enforceInDev || process.env.NODE_ENV === 'production'

  if (!staff.authorized) {
    if (mustEnforce) {
      return {
        ok: false,
        response: NextResponse.json(
          { success: false, error: staff.error || 'Unauthorized' },
          { status: staff.status }
        ),
      }
    }
    return { ok: true, staff }
  }

  if (options?.allowedRoles && staff.role && !options.allowedRoles.includes(staff.role)) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          success: false,
          error: `Forbidden: Requires one of [${options.allowedRoles.join(', ')}]`,
        },
        { status: 403 }
      ),
    }
  }

  return { ok: true, staff }
}
