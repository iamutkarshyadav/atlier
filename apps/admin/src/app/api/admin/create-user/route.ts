import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'
import type { UserRole } from '@repo/supabase/types'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'
import { parseJsonBody } from '@/lib/validation'

export const dynamic = 'force-dynamic'

const createUserSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(150),
  email: z.string().trim().email('Valid email is required'),
  password: z.string().min(6, 'Password must be at least 6 characters').max(200),
  role: z
    .enum([
      'admin',
      'warehouse_manager',
      'store_manager',
      'pos_cashier',
      'delivery_partner',
      'delivery',
      'customer',
    ])
    .default('admin'),
})

export async function POST(req: NextRequest) {
  try {
    // 1. Authoritative admin session verification
    const auth = await requireAdminStaff({ allowedRoles: ['admin'], enforceInDev: true })
    if (!auth.ok) return auth.response

    // 2. Parse request payload
    const parsed = await parseJsonBody(req, createUserSchema)
    if (!parsed.ok) return parsed.response

    const { name, email, password, role } = parsed.data
    const assignedRole = (role === 'delivery' ? 'delivery_partner' : role) as UserRole

    const adminClient = createServiceRoleClient()

    // 3. Create or update user in Supabase Auth via Service Role Client
    const trimmedEmail = email.trim().toLowerCase()
    const trimmedName = name.trim()

    const { data: createdAuth, error: createAuthErr } =
      await adminClient.auth.admin.createUser({
        email: trimmedEmail,
        password,
        email_confirm: true,
        user_metadata: {
          name: trimmedName,
          role: assignedRole,
        },
        app_metadata: {
          role: assignedRole,
        },
      })

    let userId = createdAuth?.user?.id
    const createdFreshAuthUser = Boolean(!createAuthErr && userId)

    if (createAuthErr) {
      // Look up existing user via public.users first (avoids listUsers 50-user page cap), then paginate auth if needed
      const { data: existingProfile } = await adminClient
        .from('users')
        .select('id')
        .ilike('email', trimmedEmail)
        .maybeSingle()

      let existingAuthId: string | undefined = existingProfile?.id

      if (!existingAuthId) {
        let page = 1
        while (!existingAuthId) {
          const { data: listData } = await adminClient.auth.admin.listUsers({ page, perPage: 200 })
          const batch = listData?.users || []
          const match = batch.find((u) => u.email?.toLowerCase() === trimmedEmail)
          if (match) {
            existingAuthId = match.id
            break
          }
          if (batch.length < 200) break
          page += 1
        }
      }

      if (existingAuthId) {
        userId = existingAuthId
        const { error: updateErr } = await adminClient.auth.admin.updateUserById(userId, {
          password,
          user_metadata: { name: trimmedName, role: assignedRole },
          app_metadata: { role: assignedRole },
        })
        if (updateErr) {
          return NextResponse.json(
            { error: `Auth update failed: ${updateErr.message}` },
            { status: 400 }
          )
        }
      } else {
        return NextResponse.json(
          { error: `Auth creation failed: ${createAuthErr.message}` },
          { status: 400 }
        )
      }
    }

    if (userId) {
      const { error: dbErr } = await adminClient.from('users').upsert(
        {
          id: userId,
          email: trimmedEmail,
          name: trimmedName,
          role: assignedRole,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'id' }
      )

      if (dbErr) {
        if (createdFreshAuthUser) {
          await adminClient.auth.admin.deleteUser(userId).catch(() => {})
        }
        return NextResponse.json(
          { error: `Database user record upsert failed: ${dbErr.message}` },
          { status: 500 }
        )
      }
    }

    return NextResponse.json({
      success: true,
      message: `User "${trimmedName}" (${trimmedEmail}) successfully provisioned as ${assignedRole.toUpperCase()} in Supabase.`,
      userId,
      role: assignedRole,
    })
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Internal error creating user' },
      { status: 500 }
    )
  }
}
