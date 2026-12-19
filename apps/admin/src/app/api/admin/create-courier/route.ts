import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@repo/supabase'
import type { Database } from '@repo/supabase/types'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { parseJsonBody } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const createCourierSchema = z.object({
  name: z.string().trim().min(1, 'Courier name is required').max(150),
  email: z.string().trim().email('Valid email is required'),
  password: z.string().min(6, 'Password must be at least 6 characters').max(200),
})

export async function POST(req: NextRequest) {
  try {
    // 1. Authoritative admin session verification
    const auth = await requireAdminStaff({ allowedRoles: ['admin'], enforceInDev: true })
    if (!auth.ok) return auth.response

    // 2. Parse request payload
    const parsed = await parseJsonBody(req, createCourierSchema)
    if (!parsed.ok) return parsed.response

    const { name, email, password } = parsed.data

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/"/g, '')
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.replace(/"/g, '')

    if (!supabaseUrl || !serviceRoleKey) {
      return NextResponse.json(
        { error: 'Server misconfiguration: missing service role key' },
        { status: 500 }
      )
    }

    // 3. Service role Supabase Admin client (does not touch caller's cookies)
    const adminClient = createClient<Database>(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    })

    // 4. Provision courier in auth.users
    const { data: createdAuth, error: createAuthErr } =
      await adminClient.auth.admin.createUser({
        email: email.trim(),
        password,
        email_confirm: true,
        user_metadata: {
          name: name.trim(),
          role: 'delivery_partner',
        },
        app_metadata: {
          role: 'delivery_partner',
        },
      })

    if (createAuthErr || !createdAuth.user) {
      return NextResponse.json(
        { error: createAuthErr?.message || 'Failed to create courier user in auth' },
        { status: 400 }
      )
    }

    const courierId = createdAuth.user.id

    // 5. Upsert courier into public.users table
    const { error: dbErr } = await adminClient
      .from('users')
      .upsert(
        {
          id: courierId,
          email: email.trim(),
          name: name.trim(),
          role: 'delivery_partner',
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'id' }
      )

    if (dbErr) {
      await adminClient.auth.admin.deleteUser(courierId).catch(() => {})
      return NextResponse.json(
        { error: `Database courier record upsert failed: ${dbErr.message}` },
        { status: 500 }
      )
    }

    return NextResponse.json({
      success: true,
      message: `Courier "${name.trim()}" successfully provisioned with role "delivery_partner".`,
      userId: courierId,
    })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Internal error creating courier' },
      { status: 500 }
    )
  }
}
