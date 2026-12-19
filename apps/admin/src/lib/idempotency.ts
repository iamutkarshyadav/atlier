import { NextResponse } from 'next/server'
import { createServiceRoleClient } from '@repo/supabase/server'

type ServiceSupabaseClient = ReturnType<typeof createServiceRoleClient>

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function withIdempotency(
  supabase: ServiceSupabaseClient,
  req: Request,
  endpoint: string,
  operatorId: string | null,
  handler: () => Promise<NextResponse>
): Promise<NextResponse> {
  const rawKey =
    req.headers.get('idempotency-key') || req.headers.get('Idempotency-Key')
  const key = rawKey ? rawKey.trim() : ''

  if (!key) {
    return handler()
  }

  // 1. Check for existing idempotent response
  try {
    const { data: existing, error: lookupErr } = await supabase
      .from('api_idempotency_keys')
      .select('endpoint, response_status, response_body')
      .eq('idempotency_key', key)
      .maybeSingle()

    if (!lookupErr && existing) {
      if (existing.endpoint !== endpoint) {
        return NextResponse.json(
          {
            success: false,
            error: 'Idempotency-Key has already been used on a different endpoint',
          },
          { status: 409 }
        )
      }

      if (existing.response_status !== null && existing.response_body !== null) {
        return NextResponse.json(existing.response_body as any, {
          status: existing.response_status,
          headers: { 'X-Idempotency-Replayed': 'true' },
        })
      }
    }
  } catch {
    // Degrade gracefully if api_idempotency_keys table is not yet migrated
  }

  // 2. Execute handler
  const response = await handler()

  // 3. Persist response for non-5xx outcomes
  if (response.status < 500) {
    try {
      const cloned = response.clone()
      const parsedBody = await cloned.json().catch(() => null)
      if (parsedBody !== null) {
        await supabase.from('api_idempotency_keys').upsert(
          {
            idempotency_key: key,
            endpoint,
            operator_id: operatorId && UUID_REGEX.test(operatorId) ? operatorId : null,
            response_status: response.status,
            response_body: parsedBody,
          },
          { onConflict: 'idempotency_key' }
        )
      }
    } catch {
      // Non-fatal persistence safeguard
    }
  }

  return response
}
