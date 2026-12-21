import {
  type AiCopyGenerationRequest,
  type AiCopyGenerationResult,
  type AiImageGenerationRequest,
  type AiImageGenerationResult,
} from '../types'
import { getPresetById } from '../presets'

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

/**
 * Offline zero-cost simulator used when AI_TEST_MODE=true.
 * Lets staff test folder assignment, copy review, studio preset workflows,
 * and promote-to-product publishing without spending live API credits.
 */
export async function generateCopyMock(
  req: AiCopyGenerationRequest
): Promise<AiCopyGenerationResult> {
  const cleanTitle = (req.product.title || 'Atelier Garment').trim()
  const colorList = req.product.colors?.filter(Boolean).join(', ')
  const materialHint = req.product.material?.trim() || 'Fine Handloom Textile Blend'
  const categoryHint = req.product.categoryName || 'Signature Apparel'
  const sampleCount = req.images.length

  const suggestedHsn = /saree/i.test(cleanTitle + ' ' + categoryHint)
    ? '5007'
    : /kurta|suit|anarkali/i.test(cleanTitle + ' ' + categoryHint)
      ? '6204'
      : '62064000'

  const copy = {
    title: cleanTitle,
    description: `${cleanTitle} crafted from ${materialHint.toLowerCase()}, refined for graceful movement and enduring comfort. ${
      colorList ? `Presented in ${colorList}. ` : ''
    }Finished with clean architectural tailoring and delicate surface detailing that transitions effortlessly from festive gatherings to intimate evening occasions.${
      req.customInstructions ? ` Note: ${req.customInstructions.trim()}.` : ''
    } [Generated in AI Test Mode from ${sampleCount} sample photo(s)]`,
    material: materialHint,
    edition: req.product.supplierName
      ? `${req.product.supplierName} Curated Edit`
      : 'Atelier Seasonal Edit',
    care_instructions: 'Dry clean only. Store folded in breathable muslin away from direct sunlight.',
    occasion_tags: ['Festive', 'Evening', 'Boutique Edit', 'Occasionwear'],
    suggested_hsn_code: suggestedHsn,
    suggested_category_name: categoryHint,
    alt_text: `${cleanTitle} in ${materialHint}${colorList ? `, ${colorList}` : ''} — studio editorial view`,
    confidence_notes:
      'AI_TEST_MODE is enabled. Connect GEMINI_API_KEY and set AI_TEST_MODE=false for live visual inspection of fabric weave, motifs, and exact shades.',
  }

  return {
    copy,
    provider: 'mock',
    model: 'offline-mock-v1',
    promptUsed: `[AI_TEST_MODE] Copywriting simulation for "${cleanTitle}" (${sampleCount} reference photo(s)).`,
    tokensUsed: 0,
    estimatedCostUsd: 0,
  }
}

export async function generateImageMock(
  req: AiImageGenerationRequest
): Promise<AiImageGenerationResult> {
  const preset = getPresetById(req.presetId)
  const dims =
    req.aspectRatio === '1:1'
      ? { w: 900, h: 900 }
      : req.aspectRatio === '4:5'
        ? { w: 900, h: 1125 }
        : { w: 900, h: 1200 }

  const palette: Record<typeof preset.accent, { bg1: string; bg2: string; accent: string }> = {
    emerald: { bg1: '#f0f5f2', bg2: '#d9e7e0', accent: '#065f46' },
    amber: { bg1: '#f8f4ed', bg2: '#eadcc6', accent: '#92400e' },
    cyan: { bg1: '#eef5f7', bg2: '#d2e5ec', accent: '#155e75' },
    violet: { bg1: '#f4f1f8', bg2: '#e1d7ec', accent: '#5b21b6' },
  }
  const c = palette[preset.accent]
  const title = escapeXml((req.product.title || 'Atelier Garment').slice(0, 42))
  const presetLabel = escapeXml(preset.label)
  const skuLabel = escapeXml(req.product.sku || 'SAMPLE-REF')
  const sampleBadge = `${req.images.length} sample ref(s) • ${req.aspectRatio}`

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${dims.w}" height="${dims.h}" viewBox="0 0 ${dims.w} ${dims.h}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${c.bg1}"/>
      <stop offset="100%" stop-color="${c.bg2}"/>
    </linearGradient>
  </defs>
  <rect width="100%" height="100%" fill="url(#bg)"/>
  <rect x="48" y="48" width="${dims.w - 96}" height="${dims.h - 96}" fill="none" stroke="${c.accent}" stroke-opacity="0.35" stroke-width="2"/>
  <circle cx="${dims.w / 2}" cy="${dims.h * 0.42}" r="145" fill="${c.accent}" fill-opacity="0.08" stroke="${c.accent}" stroke-opacity="0.25" stroke-width="1.5"/>
  <path d="M ${dims.w / 2 - 58} ${dims.h * 0.34} L ${dims.w / 2} ${dims.h * 0.29} L ${dims.w / 2 + 58} ${dims.h * 0.34} L ${dims.w / 2 + 78} ${dims.h * 0.56} L ${dims.w / 2 - 78} ${dims.h * 0.56} Z" fill="${c.accent}" fill-opacity="0.16" stroke="${c.accent}" stroke-width="2.5"/>
  <text x="50%" y="${dims.h * 0.64}" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="22" font-weight="700" fill="${c.accent}" letter-spacing="3">AI STUDIO PREVIEW (TEST MODE)</text>
  <text x="50%" y="${dims.h * 0.70}" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="34" font-weight="600" fill="#0f172a">${title}</text>
  <text x="50%" y="${dims.h * 0.75}" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="22" fill="#334155">${presetLabel}</text>
  <text x="50%" y="${dims.h * 0.80}" text-anchor="middle" font-family="monospace" font-size="18" fill="#475569">${skuLabel} • ${escapeXml(sampleBadge)}</text>
  <text x="50%" y="${dims.h * 0.88}" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="16" fill="#64748b">Add GEMINI_API_KEY &amp; set AI_TEST_MODE=false for live photorealistic renders</text>
</svg>`

  return {
    buffer: Buffer.from(svg, 'utf8'),
    mimeType: 'image/svg+xml',
    extension: 'svg',
    provider: 'mock',
    model: 'offline-studio-svg-v1',
    promptUsed: req.prompt,
    tokensUsed: 0,
    estimatedCostUsd: 0,
  }
}
