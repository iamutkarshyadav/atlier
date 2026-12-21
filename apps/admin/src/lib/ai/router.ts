import fs from 'fs/promises'
import path from 'path'
import type {
  AiCopyGenerationRequest,
  AiCopyGenerationResult,
  AiImageGenerationRequest,
  AiImageGenerationResult,
  AiInputImage,
  AiProviderId,
  AiRuntimeStatus,
} from './types'
import { generateCopyMock, generateImageMock } from './providers/mock'
import { generateCopyGemini, generateImageGemini } from './providers/gemini'

function normalizeProvider(raw: string | undefined, fallback: AiProviderId): AiProviderId {
  const v = (raw || '').trim().toLowerCase()
  if (v === 'gemini' || v === 'openai' || v === 'fal' || v === 'mock') return v
  return fallback
}

export function getAiRuntimeStatus(): AiRuntimeStatus {
  const testMode =
    process.env.AI_TEST_MODE === undefined
      ? true
      : process.env.AI_TEST_MODE.toLowerCase() !== 'false'

  const textProvider = testMode
    ? 'mock'
    : normalizeProvider(process.env.AI_TEXT_PROVIDER, 'gemini')
  const imageProvider = testMode
    ? 'mock'
    : normalizeProvider(process.env.AI_IMAGE_PROVIDER, 'gemini')

  return {
    testMode,
    textProvider,
    imageProvider,
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    openaiConfigured: Boolean(process.env.OPENAI_API_KEY?.trim()),
    falConfigured: Boolean(process.env.FAL_API_KEY?.trim()),
    geminiTextModel: process.env.GEMINI_TEXT_MODEL?.trim() || 'gemini-2.5-flash',
    geminiImageModel:
      process.env.GEMINI_IMAGE_MODEL?.trim() || 'gemini-2.0-flash-exp-image-generation',
    dailyJobLimit: Math.max(1, Number(process.env.AI_DAILY_JOB_LIMIT || 100)),
    maxInputImages: Math.min(8, Math.max(1, Number(process.env.AI_MAX_INPUT_IMAGES || 4))),
  }
}

export async function hydrateInputImagesAsBase64(
  images: AiInputImage[],
  maxCount: number
): Promise<AiInputImage[]> {
  const sliced = images.slice(0, maxCount)
  const hydrated: AiInputImage[] = []

  for (const img of sliced) {
    if (img.base64) {
      hydrated.push(img)
      continue
    }

    try {
      if (img.url.startsWith('/uploads/')) {
        const localPath = path.join(process.cwd(), 'public', img.url.replace(/^\/+/, ''))
        const buf = await fs.readFile(localPath)
        hydrated.push({
          ...img,
          mimeType: img.mimeType || inferMimeFromPath(img.url),
          base64: buf.toString('base64'),
        })
        continue
      }

      if (/^https?:\/\//i.test(img.url)) {
        const res = await fetch(img.url)
        if (res.ok) {
          const buf = Buffer.from(await res.arrayBuffer())
          hydrated.push({
            ...img,
            mimeType: res.headers.get('content-type') || img.mimeType || inferMimeFromPath(img.url),
            base64: buf.toString('base64'),
          })
          continue
        }
      }
    } catch {
      // Fall back gracefully without base64
    }

    hydrated.push(img)
  }

  return hydrated
}

function inferMimeFromPath(urlOrName: string): string {
  const lower = urlOrName.toLowerCase()
  if (lower.endsWith('.png')) return 'image/png'
  if (lower.endsWith('.webp')) return 'image/webp'
  if (lower.endsWith('.avif')) return 'image/avif'
  if (lower.endsWith('.svg')) return 'image/svg+xml'
  return 'image/jpeg'
}

export async function runAiCopywriting(
  req: AiCopyGenerationRequest
): Promise<AiCopyGenerationResult> {
  const status = getAiRuntimeStatus()
  if (status.testMode || status.textProvider === 'mock') {
    return generateCopyMock(req)
  }

  const hydratedImages = await hydrateInputImagesAsBase64(req.images, status.maxInputImages)
  if (status.textProvider === 'gemini') {
    return generateCopyGemini({ ...req, images: hydratedImages })
  }

  throw new Error(
    `Text provider "${status.textProvider}" is not yet wired. Set AI_TEXT_PROVIDER=gemini or AI_TEST_MODE=true.`
  )
}

export async function runAiImageGeneration(
  req: AiImageGenerationRequest
): Promise<AiImageGenerationResult> {
  const status = getAiRuntimeStatus()
  if (status.testMode || status.imageProvider === 'mock') {
    return generateImageMock(req)
  }

  const hydratedImages = await hydrateInputImagesAsBase64(req.images, status.maxInputImages)
  if (status.imageProvider === 'gemini') {
    return generateImageGemini({ ...req, images: hydratedImages })
  }

  throw new Error(
    `Image provider "${status.imageProvider}" is not yet wired. Set AI_IMAGE_PROVIDER=gemini or AI_TEST_MODE=true.`
  )
}
