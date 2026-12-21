-- ==============================================================================
-- Accounts Payable & MSME Sec 43B(h) Desk Migration
-- Prerequisite: 20261222_gst_closed_loop_bridge.sql
-- ==============================================================================

-- 1. Extend public.purchase_tax_invoices with payout tracking columns
ALTER TABLE public.purchase_tax_invoices
  ADD COLUMN IF NOT EXISTS base_paid_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS gst_paid_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS payment_status TEXT NOT NULL DEFAULT 'unpaid',
  ADD COLUMN IF NOT EXISTS last_paid_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS payment_reference TEXT,
  ADD COLUMN IF NOT EXISTS payment_notes TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'purchase_tax_invoices_payment_status_check'
  ) THEN
    ALTER TABLE public.purchase_tax_invoices
      ADD CONSTRAINT purchase_tax_invoices_payment_status_check
      CHECK (payment_status IN ('unpaid', 'base_paid_gst_held', 'partial', 'paid'));
  END IF;
END $$;

-- 2. Create public.vendor_payout_batches (audit trail for recorded payouts & bank CSV exports)
CREATE TABLE IF NOT EXISTS public.vendor_payout_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_code TEXT UNIQUE NOT NULL,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  total_base_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  total_gst_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  total_debit_note_deductions NUMERIC(12,2) NOT NULL DEFAULT 0,
  net_payout_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  invoice_count INT NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'exported'
    CHECK (status IN ('draft', 'exported', 'settled')),
  utr_reference TEXT,
  settled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 3. Create public.vendor_payout_items
CREATE TABLE IF NOT EXISTS public.vendor_payout_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id UUID NOT NULL REFERENCES public.vendor_payout_batches(id) ON DELETE CASCADE,
  purchase_tax_invoice_id UUID NOT NULL REFERENCES public.purchase_tax_invoices(id) ON DELETE RESTRICT,
  supplier_id UUID REFERENCES public.suppliers(id) ON DELETE SET NULL,
  base_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  gst_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  debit_note_deduction NUMERIC(12,2) NOT NULL DEFAULT 0,
  net_amount NUMERIC(12,2) NOT NULL DEFAULT 0
);

-- 4. Indexes
CREATE INDEX IF NOT EXISTS idx_purchase_tax_invoices_payment_status
  ON public.purchase_tax_invoices(payment_status);
CREATE INDEX IF NOT EXISTS idx_vendor_payout_items_batch_id
  ON public.vendor_payout_items(batch_id);
CREATE INDEX IF NOT EXISTS idx_vendor_payout_items_invoice_id
  ON public.vendor_payout_items(purchase_tax_invoice_id);
CREATE INDEX IF NOT EXISTS idx_vendor_payout_batches_status
  ON public.vendor_payout_batches(status);

-- 5. RLS Policies (Staff only)
ALTER TABLE public.vendor_payout_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vendor_payout_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff manage vendor_payout_batches" ON public.vendor_payout_batches;
CREATE POLICY "Staff manage vendor_payout_batches" ON public.vendor_payout_batches
  FOR ALL TO authenticated
  USING (public.check_is_staff())
  WITH CHECK (public.check_is_staff());

DROP POLICY IF EXISTS "Staff manage vendor_payout_items" ON public.vendor_payout_items;
CREATE POLICY "Staff manage vendor_payout_items" ON public.vendor_payout_items
  FOR ALL TO authenticated
  USING (public.check_is_staff())
  WITH CHECK (public.check_is_staff());
