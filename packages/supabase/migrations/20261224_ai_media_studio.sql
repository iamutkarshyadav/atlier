-- ============================================================================
-- AI Media Studio & Folder Vault (Additive Migration)
-- Tables: media_folders, media_assets, ai_generation_jobs
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.media_folders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id UUID REFERENCES public.media_folders(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  full_path TEXT NOT NULL UNIQUE,
  supplier_id UUID REFERENCES public.suppliers(id) ON DELETE SET NULL,
  default_product_id UUID REFERENCES public.products(id) ON DELETE SET NULL,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_media_folders_parent ON public.media_folders(parent_id);
CREATE INDEX IF NOT EXISTS idx_media_folders_path ON public.media_folders(full_path);

CREATE TABLE IF NOT EXISTS public.media_assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  folder_id UUID REFERENCES public.media_folders(id) ON DELETE SET NULL,
  asset_kind TEXT NOT NULL DEFAULT 'raw_sample' CHECK (asset_kind IN ('raw_sample', 'ai_generated')),
  url TEXT NOT NULL,
  storage_path TEXT NOT NULL,
  bucket TEXT NOT NULL DEFAULT 'product-media',
  original_filename TEXT,
  mime_type TEXT,
  file_size_bytes INTEGER,
  sha256_hash TEXT,
  product_id UUID REFERENCES public.products(id) ON DELETE SET NULL,
  variant_id UUID REFERENCES public.product_variants(id) ON DELETE SET NULL,
  is_approved_for_storefront BOOLEAN NOT NULL DEFAULT false,
  promoted_media_id UUID REFERENCES public.product_media(id) ON DELETE SET NULL,
  source_asset_ids UUID[] NOT NULL DEFAULT '{}',
  tags TEXT[] NOT NULL DEFAULT '{}',
  notes TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_media_assets_folder ON public.media_assets(folder_id);
CREATE INDEX IF NOT EXISTS idx_media_assets_product ON public.media_assets(product_id);
CREATE INDEX IF NOT EXISTS idx_media_assets_kind ON public.media_assets(asset_kind);
CREATE INDEX IF NOT EXISTS idx_media_assets_sha256 ON public.media_assets(sha256_hash) WHERE sha256_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.ai_generation_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_type TEXT NOT NULL CHECK (job_type IN ('copywriting', 'studio_image')),
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'completed', 'failed', 'cancelled')),
  provider TEXT NOT NULL DEFAULT 'mock',
  model_name TEXT,
  product_id UUID REFERENCES public.products(id) ON DELETE CASCADE,
  input_asset_ids UUID[] NOT NULL DEFAULT '{}',
  preset_id TEXT,
  prompt_used TEXT,
  output_payload JSONB,
  error_message TEXT,
  estimated_cost_usd NUMERIC(10, 4) NOT NULL DEFAULT 0,
  tokens_used INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_ai_jobs_product ON public.ai_generation_jobs(product_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_jobs_created ON public.ai_generation_jobs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_jobs_status ON public.ai_generation_jobs(status);

-- Row Level Security (staff-only access; API routes use service role after requireAdminStaff())
ALTER TABLE public.media_folders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_generation_jobs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff manage media folders" ON public.media_folders;
CREATE POLICY "Staff manage media folders"
  ON public.media_folders FOR ALL
  USING (public.check_is_staff())
  WITH CHECK (public.check_is_staff());

DROP POLICY IF EXISTS "Staff manage media assets" ON public.media_assets;
CREATE POLICY "Staff manage media assets"
  ON public.media_assets FOR ALL
  USING (public.check_is_staff())
  WITH CHECK (public.check_is_staff());

DROP POLICY IF EXISTS "Staff manage ai generation jobs" ON public.ai_generation_jobs;
CREATE POLICY "Staff manage ai generation jobs"
  ON public.ai_generation_jobs FOR ALL
  USING (public.check_is_staff())
  WITH CHECK (public.check_is_staff());
