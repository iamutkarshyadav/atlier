import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { parseJsonBody, parseSearchParams, uuidSchema } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const usersQuerySchema = z.object({
  role: z.string().trim().max(200).optional(),
})

const patchUserRoleSchema = z.object({
  userId: uuidSchema,
  role: z.enum([
    'admin',
    'warehouse_manager',
    'store_manager',
    'pos_cashier',
    'delivery_partner',
    'delivery',
    'customer',
  ]),
})

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAdminStaff({ allowedRoles: ['admin', 'warehouse_manager', 'store_manager'] })
    if (!auth.ok) return auth.response

    const query = parseSearchParams(req.url, usersQuerySchema)
    if (!query.ok) return query.response

    const roleParam = query.data.role
    const supabase = createServiceRoleClient()

    // Query all users from the public.users table
    const { data, error } = await supabase
      .from('users')
      .select('*')
      .order('created_at', { ascending: false })

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }

    let users = data || []

    // Filter in the application layer to avoid PostgreSQL enum cast errors
    // (e.g. 'delivery_partner' vs 'delivery')
    if (roleParam) {
      const allowedRoles = roleParam
        .split(',')
        .map((r) => r.trim().toLowerCase())
        .filter(Boolean)

      if (allowedRoles.length > 0) {
        users = users.filter((u: any) => {
          const userRole = (u.role || '').toLowerCase()
          return (
            allowedRoles.includes(userRole) ||
            (allowedRoles.includes('delivery') && userRole === 'delivery_partner') ||
            (allowedRoles.includes('delivery_partner') && userRole === 'delivery')
          )
        })
      }
    }

    return NextResponse.json({ users }, { status: 200 })
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to list users' }, { status: 500 })
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const auth = await requireAdminStaff({ allowedRoles: ['admin'] })
    if (!auth.ok) return auth.response

    const parsed = await parseJsonBody(req, patchUserRoleSchema)
    if (!parsed.ok) return parsed.response

    const { userId, role } = parsed.data

    // Normalize legacy 'delivery' alias to canonical 'delivery_partner'
    const canonicalRole = role === 'delivery' ? 'delivery_partner' : role

    const supabase = createServiceRoleClient()
    const { data, error } = await supabase
      .from('users')
      .update({ role: canonicalRole as any, updated_at: new Date().toISOString() })
      .eq('id', userId)
      .select()
      .maybeSingle()

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }

    // Keep Supabase Auth JWT claims aligned with public.users.role
    const { error: authSyncErr } = await supabase.auth.admin.updateUserById(userId, {
      user_metadata: { role: canonicalRole },
      app_metadata: { role: canonicalRole },
    })
    if (authSyncErr) {
      console.warn('Auth metadata role sync note:', authSyncErr.message)
    }

    return NextResponse.json({ success: true, user: data, role: canonicalRole }, { status: 200 })
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to update user' }, { status: 500 })
  }
}
