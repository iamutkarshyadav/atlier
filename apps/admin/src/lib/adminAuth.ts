import { createServerSupabaseClient } from '@repo/supabase/server'

export const STAFF_ROLES = ['admin', 'warehouse_manager', 'store_manager', 'pos_cashier']

export async function resolveAdminStaffContext(): Promise<{
  authorized: boolean
  userId: string | null
  role: string | null
}> {
  try {
    const supabase = await createServerSupabaseClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()

    if (!user) {
      return { authorized: false, userId: null, role: null }
    }

    const { data: profile } = await supabase
      .from('users')
      .select('role')
      .eq('id', user.id)
      .maybeSingle()

    const role = (profile?.role || user.app_metadata?.role || null) as string | null
    if (!role || !STAFF_ROLES.includes(role)) {
      return { authorized: false, userId: null, role }
    }

    return { authorized: true, userId: user.id, role }
  } catch {
    return { authorized: false, userId: null, role: null }
  }
}
