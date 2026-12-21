import {
  aiCopyOutputSchema,
  type AiCopyGenerationRequest,
  type AiCopyGenerationResult,
  type AiImageGenerationRequest,
  type AiImageGenerationResult,
} from '../types'

const DEFAULT_GEMINI_TEXT_MODEL = 'gemini-2.5-flash'
const DEFAULT_GEMINI_IMAGE_MODEL = 'gemini-2.0-flash-exp-image-generation'

function getGeminiApiKey(): string {
  const key = process.env.GEMINI_API_KEY?.trim()
  if (!key) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Add it to apps/admin/.env.local or enable AI_TEST_MODE=true.'
    )
  }
  return key
}

export async function generateCopyGemini(
  req: AiCopyGenerationRequest
): Promise<AiCopyGenerationResult> {
  const apiKey = getGeminiApiKey()
  const model = process.env.GEMINI_TEXT_MODEL?.trim() || DEFAULT_GEMINI_TEXT_MODEL

  const promptUsed = [
    'You are a luxury Indian apparel merchandiser and catalog copywriter.',
    'Carefully inspect the attached raw garment/fabric sample photos and product metadata.',
    'Return ONLY a valid JSON object matching these exact keys:',
    '{',
    '  "title": "refined storefront product title (3-8 words)",',
    '  "description": "rich editorial product description (40-90 words, no hype/emojis)",',
    '  "material": "specific fabric/weave/GSM guess grounded in photos and hints",',
    '  "edition": "concise collection or craft tag",',
    '  "care_instructions": "practical garment care instructions",',
    '  "occasion_tags": ["up to 5 occasion tags"],',
    '  "suggested_hsn_code": "likely Indian GST HSN code e.g. 5007 / 6204 / 62064000",',
    '  "suggested_category_name": "broad apparel category name",',
    '  "alt_text": "descriptive SEO alt text for primary photo",',
    '  "confidence_notes": "brief caveat if any detail is uncertain from the photos"',
    '}',
    `Product metadata: ${JSON.stringify({
      title: req.product.title,
      sku: req.product.sku,
      category: req.product.categoryName,
      supplier: req.product.supplierName,
      material: req.product.material,
      price_inr: req.product.price,
      colors: req.product.colors,
      sizes: req.product.sizes,
    })}`,
    req.customInstructions ? `Additional instructions: ${req.customInstructions.trim()}` : '',
  ]
    .filter(Boolean)
    .join('\n')

  const parts: Array<Record<string, any>> = [{ text: promptUsed }]
  for (const img of req.images) {
    if (img.base64 && img.mimeType) {
      parts.push({
        inline_data: {
          mime_type: img.mimeType,
          data: img.base64,
        },
      })
    }
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts }],
      generationConfig: {
        temperature: 0.4,
        responseMimeType: 'application/json',
      },
    }),
  })

  const json = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw new Error(
      `Gemini text API error (${res.status}): ${json?.error?.message || 'Request failed'}`
    )
  }

  const rawText = json?.candidates?.[0]?.content?.parts?.[0]?.text
  if (!rawText || typeof rawText !== 'string') {
    throw new Error('Gemini did not return structured copy text.')
  }

  const cleaned = rawText
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()

  const parsedJson = JSON.parse(cleaned)
  const copy = aiCopyOutputSchema.parse(parsedJson)
  const tokensUsed = Number(json?.usageMetadata?.totalTokenCount || 0)

  return {
    copy,
    provider: 'gemini',
    model,
    promptUsed,
    tokensUsed,
    estimatedCostUsd: Number((tokensUsed * 0.0000005).toFixed(4)),
  }
}

export async function generateImageGemini(
  req: AiImageGenerationRequest
): Promise<AiImageGenerationResult> {
  const apiKey = getGeminiApiKey()
  const model = process.env.GEMINI_IMAGE_MODEL?.trim() || DEFAULT_GEMINI_IMAGE_MODEL

  const promptUsed = [
    req.prompt,
    `Target aspect ratio: ${req.aspectRatio}.`,
    `Product title: ${req.product.title}.`,
    req.product.material ? `Material context: ${req.product.material}.` : '',
    req.product.colors?.length ? `Color context: ${req.product.colors.join(', ')}.` : '',
    req.customInstructions ? `Additional styling direction: ${req.customInstructions.trim()}` : '',
  ]
    .filter(Boolean)
    .join('\n')

  const parts: Array<Record<string, any>> = [{ text: promptUsed }]
  for (const img of req.images) {
    if (img.base64 && img.mimeType) {
      parts.push({
        inline_data: {
          mime_type: img.mimeType,
          data: img.base64,
        },
      })
    }
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts }],
      generationConfig: {
        responseModalities: ['TEXT', 'IMAGE'],
      },
    }),
  })

  const json = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw new Error(
      `Gemini image API error (${res.status}): ${json?.error?.message || 'Request failed'}`
    )
  }

  const responseParts: any[] = json?.candidates?.[0]?.content?.parts || []
  const imagePart = responseParts.find((p) => p?.inlineData?.data || p?.inline_data?.data)
  const inline = imagePart?.inlineData || imagePart?.inline_data

  if (!inline?.data) {
    throw new Error(
      `Gemini model "${model}" did not return an image part. Verify GEMINI_IMAGE_MODEL supports image output.`
    )
  }

  const mimeType = String(inline.mimeType || inline.mime_type || 'image/png')
  const extension = mimeType.includes('jpeg') || mimeType.includes('jpg')
    ? 'jpg'
    : mimeType.includes('webp')
      ? 'webp'
      : 'png'

  const tokensUsed = Number(json?.usageMetadata?.totalTokenCount || 0)

  return {
    buffer: Buffer.from(inline.data, 'base64'),
    mimeType,
    extension,
    provider: 'gemini',
    model,
    promptUsed,
    tokensUsed,
    estimatedCostUsd: 0.04,
  }
}
