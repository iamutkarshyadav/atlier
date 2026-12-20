import crypto from 'node:crypto'
import { createServiceRoleClient } from '@repo/supabase/server'

const GSTIN_API_BASE = 'https://www.gstinapi.in'
export const GSTIN_FORMAT_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/

const GSTIN_CHARSET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'

export function isGstTestMode(): boolean {
  return process.env.GST_TEST_MODE !== 'false'
}

export function hasGstinApiKey(): boolean {
  return Boolean(process.env.GSTIN_API_KEY && process.env.GSTIN_API_KEY.trim().length > 0)
}

/**
 * Validates Indian GSTIN format AND mod-36 check digit locally (0 credits spent on typos).
 */
export function validateGstinLocally(rawGstin: string): {
  valid: boolean
  gstin: string
  error?: string
} {
  const gstin = rawGstin.trim().toUpperCase()
  if (!GSTIN_FORMAT_REGEX.test(gstin)) {
    return {
      valid: false,
      gstin,
      error: 'Invalid GSTIN format. Expected 15 characters like 29ABCDE1234F1Z5.',
    }
  }

  // Test GSTIN 00AAAAA0000A1ZT is explicitly supported by gstinapi.in sample mode
  if (gstin === '00AAAAA0000A1ZT') {
    return { valid: true, gstin }
  }

  let sum = 0
  for (let i = 0; i < 14; i++) {
    const codePoint = GSTIN_CHARSET.indexOf(gstin[i]!)
    if (codePoint === -1) {
      return { valid: false, gstin, error: 'Invalid character in GSTIN.' }
    }
    const factor = i % 2 === 0 ? 1 : 2
    const product = codePoint * factor
    sum += Math.floor(product / 36) + (product % 36)
  }

  const checkCodePoint = (36 - (sum % 36)) % 36
  const expectedCheckChar = GSTIN_CHARSET[checkCodePoint]
  if (gstin[14] !== expectedCheckChar) {
    return {
      valid: false,
      gstin,
      error: `Invalid GSTIN checksum character (expected "${expectedCheckChar}", got "${gstin[14]}").`,
    }
  }

  return { valid: true, gstin }
}

function getEncryptionKey(): Buffer {
  const rawSecret =
    process.env.GST_CREDENTIALS_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    'dev-fallback-gst-encryption-key-change-me'
  return crypto.createHash('sha256').update(rawSecret).digest()
}

export function encryptPortalCreds(payload: { username: string; password: string }): string {
  const key = getEncryptionKey()
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
  const plaintext = JSON.stringify(payload)
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const authTag = cipher.getAuthTag()
  return `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`
}

export function decryptPortalCreds(ciphertext: string): { username: string; password: string } | null {
  try {
    const parts = ciphertext.split(':')
    if (parts.length !== 3) return null
    const [ivHex, tagHex, dataHex] = parts
    const key = getEncryptionKey()
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex!, 'hex'))
    decipher.setAuthTag(Buffer.from(tagHex!, 'hex'))
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataHex!, 'hex')),
      decipher.final(),
    ]).toString('utf8')
    return JSON.parse(decrypted)
  } catch {
    return null
  }
}

export interface GstinApiCallOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'
  path: string
  body?: Record<string, any>
  userId?: string | null
  gstin?: string | null
  retPeriod?: string | null
  allowTestMode?: boolean
  skipAuditLog?: boolean
}

export interface GstinApiResult<T = Record<string, any>> {
  ok: boolean
  status: number
  data: T
  error?: string
  errorCode?: string | null
  creditsRemaining?: number | null
  testMode: boolean
}

const RETRYABLE_STATUSES = new Set([429, 502, 503])

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export async function gstinApiRequest<T = Record<string, any>>(
  options: GstinApiCallOptions
): Promise<GstinApiResult<T>> {
  const apiKey = process.env.GSTIN_API_KEY?.trim()
  const testMode = isGstTestMode()

  if (!apiKey) {
    return {
      ok: false,
      status: 503,
      data: {} as T,
      error: 'GSTIN_API_KEY is not configured in server environment variables.',
      errorCode: 'MISSING_API_KEY',
      testMode,
    }
  }

  const method = options.method || 'GET'
  const url = `${GSTIN_API_BASE}${options.path}`
  const payloadBody =
    method !== 'GET' && options.body
      ? {
          ...options.body,
          ...(options.allowTestMode && testMode ? { test_mode: true } : {}),
        }
      : undefined

  let attempt = 0
  let lastStatus = 500
  let lastJson: any = {}
  const startedAt = Date.now()

  while (attempt < 3) {
    attempt += 1
    try {
      const res = await fetch(url, {
        method,
        headers: {
          'x-api-key': apiKey,
          ...(payloadBody ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(payloadBody ? { body: JSON.stringify(payloadBody) } : {}),
        cache: 'no-store',
      })

      lastStatus = res.status
      lastJson = await res.json().catch(() => ({}))

      const isRepeatedFailure =
        res.status === 429 && lastJson?.error_code === 'REPEATED_FAILURE'

      if (res.ok || !RETRYABLE_STATUSES.has(res.status) || isRepeatedFailure || attempt >= 3) {
        break
      }

      const retryAfterHeader = Number(res.headers.get('retry-after'))
      const backoffMs =
        Number.isFinite(retryAfterHeader) && retryAfterHeader > 0 && retryAfterHeader <= 5
          ? retryAfterHeader * 1000
          : Math.min(4000, 400 * Math.pow(2, attempt - 1))
      await sleep(backoffMs)
    } catch (err: any) {
      lastStatus = 502
      lastJson = { success: false, error: err?.message || 'Network error calling gstinapi.in' }
      if (attempt >= 3) break
      await sleep(400 * Math.pow(2, attempt - 1))
    }
  }

  const responseMs = Date.now() - startedAt
  const ok = lastStatus >= 200 && lastStatus < 300 && lastJson?.success !== false

  if (!options.skipAuditLog) {
    try {
      const supabase = createServiceRoleClient() as any
      await supabase.from('gst_api_audit_logs').insert({
        user_id: options.userId || null,
        gstin: options.gstin || null,
        ret_period: options.retPeriod || null,
        endpoint: options.path,
        http_status: lastStatus,
        credits_charged: Number(lastJson?.credits_charged ?? (ok && method === 'GET' ? 1 : 0)) || 0,
        credits_remaining:
          typeof lastJson?.credits_remaining === 'number' ? lastJson.credits_remaining : null,
        billed_to: lastJson?.billed_to || null,
        test_mode: Boolean(lastJson?.test_mode ?? (options.allowTestMode && testMode)),
        error_code: lastJson?.error_code || null,
        ref_id: lastJson?.ref_id || lastJson?.irn || lastJson?.ewaybill_no || null,
        response_ms: typeof lastJson?.response_ms === 'number' ? lastJson.response_ms : responseMs,
      })
    } catch {
      // Non-fatal if audit table is not yet migrated
    }
  }

  return {
    ok,
    status: lastStatus,
    data: lastJson as T,
    error: ok ? undefined : lastJson?.error || `gstinapi.in returned HTTP ${lastStatus}`,
    errorCode: lastJson?.error_code || null,
    creditsRemaining:
      typeof lastJson?.credits_remaining === 'number' ? lastJson.credits_remaining : null,
    testMode,
  }
}

export function mapGstinStatusMessage(status: number, fallback?: string): string {
  switch (status) {
    case 400:
      return fallback || 'Invalid GSTIN or request parameters (0 credits charged).'
    case 401:
      return 'Invalid or missing GSTIN_API_KEY on server.'
    case 402:
      return 'Insufficient gstinapi.in credits. Top up your balance to continue.'
    case 403:
      return 'gstinapi.in account is deactivated or requires a paid credit pack for this endpoint.'
    case 404:
      return 'GSTIN not found in the GST registration database (0 credits charged).'
    case 409:
      return fallback || 'GST Portal session not connected or summary checksum changed.'
    case 429:
      return fallback || 'Rate limit exceeded. Please wait a moment before retrying.'
    case 502:
    case 503:
      return fallback || 'GST network is temporarily unavailable. Safe to retry.'
    default:
      return fallback || `Unexpected GST API error (HTTP ${status}).`
  }
}
