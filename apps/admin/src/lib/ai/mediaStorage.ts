import { createServiceRoleClient } from '@repo/supabase/server'

export interface StoredBufferResult {
  url: string
  path: string
  bucket: string
}

export async function storeGeneratedBuffer(params: {
  buffer: Buffer
  folder: 'ai-studio' | 'raw-samples'
  filename: string
  mimeType: string
}): Promise<StoredBufferResult> {
  const safeName = params.filename.replace(/[^a-zA-Z0-9.-]/g, '_')
  const filePath = `${params.folder}/${Date.now()}_${Math.random().toString(36).slice(2, 9)}_${safeName}`
  const bucketName = 'product-media'

  try {
    const supabase = createServiceRoleClient()
    const upload = await supabase.storage
      .from(bucketName)
      .upload(filePath, params.buffer, {
        contentType: params.mimeType,
        cacheControl: '3600',
        upsert: true,
      })

    if (!upload.error) {
      const {
        data: { publicUrl },
      } = supabase.storage.from(bucketName).getPublicUrl(filePath)
      if (publicUrl) {
        return { url: publicUrl, path: filePath, bucket: bucketName }
      }
    } else if (upload.error.message?.toLowerCase().includes('not found')) {
      await supabase.storage.createBucket(bucketName, { public: true }).catch(() => {})
      const retry = await supabase.storage
        .from(bucketName)
        .upload(filePath, params.buffer, {
          contentType: params.mimeType,
          cacheControl: '3600',
          upsert: true,
        })
      if (!retry.error) {
        const {
          data: { publicUrl },
        } = supabase.storage.from(bucketName).getPublicUrl(filePath)
        if (publicUrl) {
          return { url: publicUrl, path: filePath, bucket: bucketName }
        }
      }
    }
  } catch {
    // Fall back to local filesystem below
  }

  const fs = await import('fs/promises')
  const path = await import('path')
  const localDir = path.join(process.cwd(), 'public', 'uploads', params.folder)
  await fs.mkdir(localDir, { recursive: true })
  const localFileName = path.basename(filePath)
  await fs.writeFile(path.join(localDir, localFileName), params.buffer)

  try {
    const storefrontDir = path.resolve(process.cwd(), '..', 'storefront', 'public', 'uploads', params.folder)
    await fs.mkdir(storefrontDir, { recursive: true })
    await fs.writeFile(path.join(storefrontDir, localFileName), params.buffer)
  } catch {
    // Best effort sync for local storefront previews
  }

  return {
    url: `/uploads/${params.folder}/${localFileName}`,
    path: filePath,
    bucket: 'local_fallback',
  }
}

export function isMissingMediaStudioTableError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false
  return (
    err.code === '42P01' ||
    err.code === 'PGRST205' ||
    /media_folders|media_assets|ai_generation_jobs/i.test(err.message || '')
  )
}
