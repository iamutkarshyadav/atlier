import { NextResponse } from 'next/server'
import { z, type ZodError, type ZodType } from 'zod'

export const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const uuidSchema = z
  .string()
  .trim()
  .regex(UUID_REGEX, 'Expected a valid UUID')

export const optionalUuidSchema = z
  .union([uuidSchema, z.literal(''), z.null()])
  .optional()
  .transform((val) => (val && val.length > 0 ? val : null))

export function zodErrorResponse(error: ZodError, prefix = 'Validation failed') {
  const issues = error.issues.map((issue) => ({
    path: issue.path.join('.'),
    message: issue.message,
  }))
  const summary = issues
    .map((i) => (i.path ? `${i.path}: ${i.message}` : i.message))
    .slice(0, 3)
    .join('; ')

  return NextResponse.json(
    {
      success: false,
      error: summary ? `${prefix}: ${summary}` : prefix,
      issues,
    },
    { status: 400 }
  )
}

export async function parseJsonBody<T>(
  req: Request,
  schema: ZodType<T>
): Promise<{ ok: true; data: T } | { ok: false; response: NextResponse }> {
  let raw: unknown
  try {
    raw = await req.json()
  } catch {
    return {
      ok: false,
      response: NextResponse.json(
        { success: false, error: 'Invalid or malformed JSON request body' },
        { status: 400 }
      ),
    }
  }

  const parsed = schema.safeParse(raw)
  if (!parsed.success) {
    return {
      ok: false,
      response: zodErrorResponse(parsed.error),
    }
  }

  return { ok: true, data: parsed.data }
}

export function parseSearchParams<T>(
  url: string,
  schema: ZodType<T>
): { ok: true; data: T } | { ok: false; response: NextResponse } {
  const { searchParams } = new URL(url)
  const obj: Record<string, string> = {}
  searchParams.forEach((value, key) => {
    obj[key] = value
  })

  const parsed = schema.safeParse(obj)
  if (!parsed.success) {
    return {
      ok: false,
      response: zodErrorResponse(parsed.error, 'Invalid query parameters'),
    }
  }

  return { ok: true, data: parsed.data }
}
