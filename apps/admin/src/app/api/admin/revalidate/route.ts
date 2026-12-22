import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { requireAdminStaff } from '@/lib/adminAuth'

const revalidateSchema = z.object({
  path: z.string().trim().min(1).max(200).optional(),
  tag: z.string().trim().min(1).max(200).optional(),
})

/**
 * Server-side Storefront ISR Revalidation Proxy
 * Keeps REVALIDATION_SECRET strictly on the server and avoids browser CORS/secret exposure.
 */
export async function POST(req: NextRequest) {
  const auth = await requireAdminStaff()
  if (!auth.ok) return auth.response

  try {
    const rawBody = await req.json().catch(() => ({}))
    const parsed = revalidateSchema.safeParse(rawBody)
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: 'Invalid revalidation payload' },
        { status: 400 }
      )
    }

    const storefrontUrl = process.env.NEXT_PUBLIC_STOREFRONT_URL || 'http://localhost:3000'
    const secret = process.env.REVALIDATION_SECRET || 'atelier-isr-secret-2026'

    const res = await fetch(`${storefrontUrl}/api/revalidate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-revalidation-secret': secret,
      },
      body: JSON.stringify({
        path: parsed.data.path || '/',
        tag: parsed.data.tag,
      }),
      signal: AbortSignal.timeout(3000),
    })

    if (!res.ok) {
      const err = await res.json().catch(() => ({}))
      return NextResponse.json(
        {
          success: false,
          skipped: true,
          message: err.error || `Storefront revalidation returned HTTP ${res.status}`,
        },
        { status: 200 }
      )
    }

    return NextResponse.json({
      success: true,
      message: 'Storefront ISR cache purged successfully',
    })
  } catch (err: any) {
    const code = err?.cause?.code || err?.code || ''
    const isOffline =
      code === 'ECONNREFUSED' ||
      code === 'ENOTFOUND' ||
      err?.name === 'TimeoutError' ||
      /fetch failed/i.test(err?.message || '')

    if (isOffline) {
      return NextResponse.json(
        {
          success: false,
          skipped: true,
          message: 'Storefront is offline locally — saved changes will appear when Storefront starts.',
        },
        { status: 200 }
      )
    }

    return NextResponse.json(
      { success: false, message: err?.message || 'Network error triggering revalidation' },
      { status: 500 }
    )
  }
}
