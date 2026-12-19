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

  let claimed = false

  // 1. Atomically claim idempotency key via INSERT before executing handler
  try {
    const { error: claimErr } = await supabase.from('api_idempotency_keys').insert({
      idempotency_key: key,
      endpoint,
      operator_id: operatorId && UUID_REGEX.test(operatorId) ? operatorId : null,
      response_status: null,
      response_body: null,
    })

    if (!claimErr) {
      claimed = true
    } else if (claimErr.code === '23505') {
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

        return NextResponse.json(
          {
            success: false,
            error: 'A request with this Idempotency-Key is already in progress',
          },
          { status: 409 }
        )
      }
    }
  } catch {
    // Degrade gracefully if api_idempotency_keys table is not yet migrated
  }

  // 2. Execute handler
  let response: NextResponse
  try {
    response = await handler()
  } catch (err) {
    if (claimed) {
      try {
        await supabase.from('api_idempotency_keys').delete().eq('idempotency_key', key)
      } catch {
        // Best-effort cleanup
      }
    }
    throw err
  }

  // 3. Persist response for non-5xx outcomes, or release lock on 5xx so caller can retry
  if (claimed) {
    if (response.status >= 500) {
      try {
        await supabase.from('api_idempotency_keys').delete().eq('idempotency_key', key)
      } catch {
        // Best-effort cleanup
      }
    } else {
      try {
        const cloned = response.clone()
        const parsedBody = await cloned.json().catch(() => null)
        if (parsedBody !== null) {
          await supabase
            .from('api_idempotency_keys')
            .update({
              response_status: response.status,
              response_body: parsedBody,
            })
            .eq('idempotency_key', key)
        }
      } catch {
        // Non-fatal persistence safeguard
      }
    }
  }

  return response
}
