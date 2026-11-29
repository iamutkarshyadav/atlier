-- ==============================================================================
-- Migration: 20261205_products_compare_at_price.sql
-- Adds compare_at_price & is_try_on_eligible columns to public.products and
-- notifies PostgREST to reload schema cache immediately.
-- ==============================================================================

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS compare_at_price NUMERIC(10, 2) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS is_try_on_eligible BOOLEAN NOT NULL DEFAULT true;

NOTIFY pgrst, 'reload schema';
