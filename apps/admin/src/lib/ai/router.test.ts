import assert from 'node:assert/strict'
import { aiCopyOutputSchema } from './types'
import { getPresetById, STUDIO_PHOTO_PRESETS } from './presets'
import { getAiRuntimeStatus, runAiCopywriting, runAiImageGeneration } from './router'

async function main() {
  // 1. Defaults to safe AI_TEST_MODE=true when unset
  const prev = process.env.AI_TEST_MODE
  delete process.env.AI_TEST_MODE
  const status = getAiRuntimeStatus()
  assert.equal(status.testMode, true)
  assert.equal(status.textProvider, 'mock')
  assert.equal(status.imageProvider, 'mock')

  // 2. Presets integrity
  assert.ok(STUDIO_PHOTO_PRESETS.length >= 6)
  const fallback = getPresetById('nonexistent_preset')
  assert.equal(fallback.id, STUDIO_PHOTO_PRESETS[0]!.id)

  // 3. Offline copywriting simulator returns Zod-valid payload
  const copyRes = await runAiCopywriting({
    product: {
      id: '00000000-0000-0000-0000-000000000001',
      title: 'Banarasi Silk Saree',
      categoryName: 'Sarees',
      material: 'Pure Katan Silk',
      colors: ['Crimson Red'],
    },
    images: [{ url: '/uploads/raw-samples/sample1.jpg' }],
  })
  assert.equal(copyRes.provider, 'mock')
  assert.equal(copyRes.estimatedCostUsd, 0)
  const parsed = aiCopyOutputSchema.parse(copyRes.copy)
  assert.equal(parsed.suggested_hsn_code, '5007')

  // 4. Offline studio image generator returns crisp SVG buffer
  const imgRes = await runAiImageGeneration({
    product: { id: '00000000-0000-0000-0000-000000000001', title: 'Banarasi Silk Saree', sku: 'BAN-01' },
    images: [{ url: '/uploads/raw-samples/sample1.jpg' }],
    presetId: 'editorial_model',
    prompt: STUDIO_PHOTO_PRESETS[0]!.prompt,
    aspectRatio: '3:4',
  })
  assert.equal(imgRes.provider, 'mock')
  assert.equal(imgRes.mimeType, 'image/svg+xml')
  assert.ok(imgRes.buffer.toString('utf8').includes('Banarasi Silk Saree'))

  if (prev !== undefined) process.env.AI_TEST_MODE = prev
  console.log('AI_STUDIO_TESTS_PASS: 4/4')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
