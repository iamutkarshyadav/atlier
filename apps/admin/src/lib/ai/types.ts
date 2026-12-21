import { z } from 'zod'

export type AiProviderId = 'gemini' | 'openai' | 'fal' | 'mock'

export const aiCopyOutputSchema = z.object({
  title: z.string().min(2).max(160),
  description: z.string().min(10).max(2000),
  material: z.string().max(200),
  edition: z.string().max(120).optional().default(''),
  care_instructions: z.string().max(500).optional().default(''),
  occasion_tags: z.array(z.string()).max(8).optional().default([]),
  suggested_hsn_code: z.string().max(16).optional().default(''),
  suggested_category_name: z.string().max(120).optional().default(''),
  alt_text: z.string().max(240),
  confidence_notes: z.string().max(400).optional().default(''),
})

export type AiCopyOutput = z.infer<typeof aiCopyOutputSchema>

export interface AiInputImage {
  url: string
  mimeType?: string
  filename?: string
  base64?: string
}

export interface AiProductContext {
  id: string
  title: string
  sku?: string
  categoryName?: string
  supplierName?: string
  material?: string | null
  price?: number
  colors?: string[]
  sizes?: string[]
}

export interface AiCopyGenerationRequest {
  product: AiProductContext
  images: AiInputImage[]
  customInstructions?: string
}

export interface AiCopyGenerationResult {
  copy: AiCopyOutput
  provider: AiProviderId
  model: string
  promptUsed: string
  tokensUsed: number
  estimatedCostUsd: number
}

export interface AiImageGenerationRequest {
  product: AiProductContext
  images: AiInputImage[]
  presetId: string
  prompt: string
  aspectRatio: '3:4' | '4:5' | '1:1'
  customInstructions?: string
}

export interface AiImageGenerationResult {
  buffer: Buffer
  mimeType: string
  extension: string
  provider: AiProviderId
  model: string
  promptUsed: string
  tokensUsed: number
  estimatedCostUsd: number
}

export interface AiRuntimeStatus {
  testMode: boolean
  textProvider: AiProviderId
  imageProvider: AiProviderId
  geminiConfigured: boolean
  openaiConfigured: boolean
  falConfigured: boolean
  geminiTextModel: string
  geminiImageModel: string
  dailyJobLimit: number
  maxInputImages: number
}
