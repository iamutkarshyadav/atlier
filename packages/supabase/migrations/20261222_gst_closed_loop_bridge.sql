-- ==============================================================================
-- Closed-Loop GST & Inventory Bridge Migration (Phase 1)
-- Prerequisite: 20261220_gst_compliance_engine.sql
-- ==============================================================================

-- 1. Extend public.suppliers with live GST compliance & MSME risk profile
ALTER TABLE public.suppliers
  ADD COLUMN IF NOT EXISTS einvoice_enabled BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS filing_frequency TEXT NOT NULL DEFAULT 'Unknown',
  ADD COLUMN IF NOT EXISTS gst_status TEXT NOT NULL DEFAULT 'Unknown',
  ADD COLUMN IF NOT EXISTS compliance_score INT,
  ADD COLUMN IF NOT EXISTS udyam_no TEXT,
  ADD COLUMN IF NOT EXISTS msme_category TEXT,
  ADD COLUMN IF NOT EXISTS watchlist_entry_id TEXT,
  ADD COLUMN IF NOT EXISTS last_gst_verified_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'suppliers_filing_frequency_check'
  ) THEN
    ALTER TABLE public.suppliers
      ADD CONSTRAINT suppliers_filing_frequency_check
      CHECK (filing_frequency IN ('Monthly', 'Quarterly', 'Unknown'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'suppliers_gst_status_check'
  ) THEN
    ALTER TABLE public.suppliers
      ADD CONSTRAINT suppliers_gst_status_check
      CHECK (gst_status IN ('Active', 'Cancelled', 'Suspended', 'Unknown'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'suppliers_msme_category_check'
  ) THEN
    ALTER TABLE public.suppliers
      ADD CONSTRAINT suppliers_msme_category_check
      CHECK (msme_category IS NULL OR msme_category IN ('Micro', 'Small', 'Medium'));
  END IF;
END $$;

-- 2. Extend public.gst_entities with configurable reconciliation & watchlist settings
ALTER TABLE public.gst_entities
  ADD COLUMN IF NOT EXISTS itc_match_tolerance NUMERIC(6,2) NOT NULL DEFAULT 2.00,
  ADD COLUMN IF NOT EXISTS default_watchlist_id TEXT;

-- 3. Extend public.gst_einvoices for non-blocking cancellation retries (Fix #5 readiness)
ALTER TABLE public.gst_einvoices
  ADD COLUMN IF NOT EXISTS cancel_retry_pending BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS cancel_error TEXT;

-- 4. Create public.purchase_tax_invoices (legal tax record for every Inbound / GRN receipt)
CREATE TABLE IF NOT EXISTS public.purchase_tax_invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_id UUID NOT NULL REFERENCES public.suppliers(id) ON DELETE RESTRICT,
  po_id UUID REFERENCES public.purchase_orders(id) ON DELETE SET NULL,
  inbound_shipment_id UUID REFERENCES public.inbound_shipments(id) ON DELETE SET NULL,
  grn_ref TEXT,
  entity_gstin VARCHAR(15) NOT NULL,
  supplier_gstin VARCHAR(15) NOT NULL,
  supplier_inv_no TEXT NOT NULL,
  normalized_inv_no TEXT NOT NULL,
  supplier_inv_date DATE NOT NULL,
  fy VARCHAR(7) NOT NULL,          -- e.g. '2026-27' (derived from supplier_inv_date)
  ret_period VARCHAR(6) NOT NULL,  -- MMYYYY
  supplier_irn VARCHAR(64),
  irn_verification_status TEXT NOT NULL DEFAULT 'not_required'
    CHECK (irn_verification_status IN ('not_required', 'verified', 'format_only_pending_2b', 'missing', 'invalid')),
  incoming_ewb_no TEXT,
  taxable_value NUMERIC(14,2) NOT NULL DEFAULT 0,
  igst NUMERIC(14,2) NOT NULL DEFAULT 0,
  cgst NUMERIC(14,2) NOT NULL DEFAULT 0,
  sgst NUMERIC(14,2) NOT NULL DEFAULT 0,
  cess NUMERIC(14,2) NOT NULL DEFAULT 0,
  is_rcm BOOLEAN NOT NULL DEFAULT false,
  itc_eligibility TEXT NOT NULL DEFAULT 'eligible'
    CHECK (itc_eligibility IN ('eligible', 'ineligible_17_5', 'blocked_no_irn')),
  gst_payment_hold BOOLEAN NOT NULL DEFAULT true,
  match_status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (match_status IN ('PENDING', 'MATCHED', 'VALUE_MISMATCH', 'MISSING_IN_BOOKS', 'MISSING_IN_GSTN')),
  match_diff_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  msme_due_date DATE,
  notes TEXT,
  created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  -- Fix #1: Prevent claiming duplicate invoice across different months in the same FY
  CONSTRAINT purchase_tax_invoices_unique_fy_key UNIQUE (entity_gstin, supplier_gstin, normalized_inv_no, fy)
);

-- 5. Create public.purchase_tax_lines (HSN-level breakdown for GSTR-3B & audit)
CREATE TABLE IF NOT EXISTS public.purchase_tax_lines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_tax_invoice_id UUID NOT NULL REFERENCES public.purchase_tax_invoices(id) ON DELETE CASCADE,
  variant_id UUID REFERENCES public.product_variants(id) ON DELETE SET NULL,
  sku TEXT,
  hsn_code VARCHAR(10) NOT NULL DEFAULT '62064000',
  qty_accepted INT NOT NULL DEFAULT 0,
  qty_quarantined INT NOT NULL DEFAULT 0,
  taxable_value NUMERIC(14,2) NOT NULL DEFAULT 0,
  gst_rate NUMERIC(5,2) NOT NULL DEFAULT 0,
  igst NUMERIC(14,2) NOT NULL DEFAULT 0,
  cgst NUMERIC(14,2) NOT NULL DEFAULT 0,
  sgst NUMERIC(14,2) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 6. Create public.gst_credit_debit_notes (unified sales CRN/DBN & vendor rejection DBN)
CREATE TABLE IF NOT EXISTS public.gst_credit_debit_notes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  direction TEXT NOT NULL CHECK (direction IN ('outward_crn', 'outward_dbn', 'inward_dbn')),
  reference_order_id UUID REFERENCES public.orders(id) ON DELETE SET NULL,
  reference_purchase_invoice_id UUID REFERENCES public.purchase_tax_invoices(id) ON DELETE SET NULL,
  entity_gstin VARCHAR(15) NOT NULL,
  counterparty_gstin VARCHAR(15),
  place_of_supply VARCHAR(2),
  is_inter_state BOOLEAN NOT NULL DEFAULT false,
  note_no TEXT NOT NULL,
  note_date DATE NOT NULL,
  ret_period VARCHAR(6) NOT NULL, -- MMYYYY
  reason TEXT,
  taxable_value NUMERIC(14,2) NOT NULL DEFAULT 0,
  igst NUMERIC(14,2) NOT NULL DEFAULT 0,
  cgst NUMERIC(14,2) NOT NULL DEFAULT 0,
  sgst NUMERIC(14,2) NOT NULL DEFAULT 0,
  cess NUMERIC(14,2) NOT NULL DEFAULT 0,
  irn VARCHAR(128),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'issued', 'cancelled')),
  created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 7. Extend public.gst_itc_reconciliation for 4-way auto-matching
ALTER TABLE public.gst_itc_reconciliation
  DROP CONSTRAINT IF EXISTS gst_itc_reconciliation_match_status_check;

ALTER TABLE public.gst_itc_reconciliation
  ADD CONSTRAINT gst_itc_reconciliation_match_status_check
  CHECK (match_status IN ('PENDING', 'MATCHED', 'MISMATCH', 'VALUE_MISMATCH', 'MISSING_IN_BOOKS', 'MISSING_IN_GSTN'));

ALTER TABLE public.gst_itc_reconciliation
  ADD COLUMN IF NOT EXISTS purchase_tax_invoice_id UUID REFERENCES public.purchase_tax_invoices(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS suggested_action TEXT,
  ADD COLUMN IF NOT EXISTS diff_json JSONB;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'gst_itc_reconciliation_suggested_action_check'
  ) THEN
    ALTER TABLE public.gst_itc_reconciliation
      ADD CONSTRAINT gst_itc_reconciliation_suggested_action_check
      CHECK (suggested_action IS NULL OR suggested_action IN ('A', 'R', 'P'));
  END IF;
END $$;

-- 8. Performance Indexes
CREATE INDEX IF NOT EXISTS idx_purchase_tax_invoices_lookup
  ON public.purchase_tax_invoices(entity_gstin, supplier_gstin, normalized_inv_no, fy);
CREATE INDEX IF NOT EXISTS idx_purchase_tax_invoices_period
  ON public.purchase_tax_invoices(entity_gstin, ret_period);
CREATE INDEX IF NOT EXISTS idx_purchase_tax_invoices_hold
  ON public.purchase_tax_invoices(gst_payment_hold) WHERE gst_payment_hold = true;
CREATE INDEX IF NOT EXISTS idx_purchase_tax_invoices_msme_due
  ON public.purchase_tax_invoices(msme_due_date) WHERE msme_due_date IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_purchase_tax_lines_invoice
  ON public.purchase_tax_lines(purchase_tax_invoice_id);
CREATE INDEX IF NOT EXISTS idx_gst_cdn_period
  ON public.gst_credit_debit_notes(entity_gstin, ret_period, direction);

-- 9. RLS Policies (Staff only)
ALTER TABLE public.purchase_tax_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_tax_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gst_credit_debit_notes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff manage purchase_tax_invoices" ON public.purchase_tax_invoices;
CREATE POLICY "Staff manage purchase_tax_invoices" ON public.purchase_tax_invoices FOR ALL TO authenticated
  USING (public.check_is_staff()) WITH CHECK (public.check_is_staff());

DROP POLICY IF EXISTS "Staff manage purchase_tax_lines" ON public.purchase_tax_lines;
CREATE POLICY "Staff manage purchase_tax_lines" ON public.purchase_tax_lines FOR ALL TO authenticated
  USING (public.check_is_staff()) WITH CHECK (public.check_is_staff());

DROP POLICY IF EXISTS "Staff manage gst_credit_debit_notes" ON public.gst_credit_debit_notes;
CREATE POLICY "Staff manage gst_credit_debit_notes" ON public.gst_credit_debit_notes FOR ALL TO authenticated
  USING (public.check_is_staff()) WITH CHECK (public.check_is_staff());
