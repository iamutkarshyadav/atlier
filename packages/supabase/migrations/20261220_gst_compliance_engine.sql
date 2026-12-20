-- ==============================================================================
-- GST Filing, E-Invoicing (IRN), E-Way Bill & ITC Compliance Engine (Phase 1)
-- ==============================================================================

-- 1. Registered GST Entities & Portal Sessions
CREATE TABLE IF NOT EXISTS public.gst_entities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gstin VARCHAR(15) NOT NULL UNIQUE,
  legal_name TEXT NOT NULL,
  trade_name TEXT,
  state_code VARCHAR(2) NOT NULL,
  gst_username TEXT,
  connection_status TEXT NOT NULL DEFAULT 'disconnected'
    CHECK (connection_status IN ('disconnected', 'pending', 'active', 'expired', 'revoked')),
  connected_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  encrypted_ewb_creds TEXT,
  encrypted_einv_creds TEXT,
  is_primary BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 2. GSTR-1 & GSTR-3B Return Period State Machine
CREATE TABLE IF NOT EXISTS public.gst_return_periods (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gstin VARCHAR(15) NOT NULL REFERENCES public.gst_entities(gstin) ON DELETE CASCADE,
  ret_period VARCHAR(6) NOT NULL, -- MMYYYY
  return_type TEXT NOT NULL CHECK (return_type IN ('GSTR1', 'GSTR3B')),
  status TEXT NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT', 'SAVING', 'SAVED_PREVIEW', 'OFFSET_PAID', 'OTP_SENT', 'FILED')),
  pending_ref_id TEXT,
  pending_stage TEXT,
  saved_summary_json JSONB,
  chksum TEXT,
  offset_summary_json JSONB,
  filed_ref_id TEXT,
  filed_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  filed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  UNIQUE (gstin, ret_period, return_type)
);

-- 3. E-Invoice (IRN) & Signed Invoice Registry
CREATE TABLE IF NOT EXISTS public.gst_einvoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID REFERENCES public.orders(id) ON DELETE SET NULL,
  seller_gstin VARCHAR(15) NOT NULL,
  doc_no VARCHAR(32) NOT NULL,
  doc_type VARCHAR(8) NOT NULL DEFAULT 'INV',
  doc_date VARCHAR(16) NOT NULL,
  irn VARCHAR(128) UNIQUE,
  ack_no TEXT,
  ack_date TEXT,
  signed_qr_text TEXT,
  signed_invoice_jws TEXT,
  irn_status TEXT NOT NULL DEFAULT 'active' CHECK (irn_status IN ('active', 'cancelled', 'rejected')),
  ewaybill_status TEXT NOT NULL DEFAULT 'not_requested'
    CHECK (ewaybill_status IN ('generated', 'failed', 'not_requested')),
  ewaybill_no TEXT,
  ewaybill_valid_upto TEXT,
  ewaybill_error JSONB,
  test_mode BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  UNIQUE (seller_gstin, doc_type, doc_no)
);

-- 4. Standalone & Consolidated E-Way Bill Tracker
CREATE TABLE IF NOT EXISTS public.gst_ewaybills (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID REFERENCES public.orders(id) ON DELETE SET NULL,
  gstin VARCHAR(15) NOT NULL,
  ewaybill_no TEXT NOT NULL UNIQUE,
  consolidated_ewb_no TEXT,
  doc_type VARCHAR(8) NOT NULL DEFAULT 'INV',
  doc_no VARCHAR(32) NOT NULL,
  valid_upto TEXT,
  vehicle_no TEXT,
  transporter_id TEXT,
  status TEXT NOT NULL DEFAULT 'ACT' CHECK (status IN ('ACT', 'CNL', 'CLS', 'REJ')),
  history_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  test_mode BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 5. Input Tax Credit (GSTR-2B / 2A / IMS) Reconciliation
CREATE TABLE IF NOT EXISTS public.gst_itc_reconciliation (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gstin VARCHAR(15) NOT NULL,
  ret_period VARCHAR(6) NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('2B', '2A', 'IMS')),
  section TEXT,
  supplier_gstin VARCHAR(15),
  invoice_no TEXT,
  gstn_payload_json JSONB NOT NULL,
  ims_action TEXT CHECK (ims_action IN ('A', 'R', 'P')),
  ims_ref_id TEXT,
  match_status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (match_status IN ('PENDING', 'MATCHED', 'MISMATCH', 'MISSING_IN_BOOKS')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 6. Immutable GST API & Credit Telemetry Audit Log
CREATE TABLE IF NOT EXISTS public.gst_api_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  gstin VARCHAR(15),
  ret_period VARCHAR(6),
  endpoint TEXT NOT NULL,
  http_status INT NOT NULL,
  credits_charged INT NOT NULL DEFAULT 0,
  credits_remaining INT,
  billed_to TEXT,
  test_mode BOOLEAN NOT NULL DEFAULT true,
  error_code TEXT,
  ref_id TEXT,
  response_ms INT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_gst_return_periods_lookup ON public.gst_return_periods(gstin, ret_period, return_type);
CREATE INDEX IF NOT EXISTS idx_gst_einvoices_order ON public.gst_einvoices(order_id);
CREATE INDEX IF NOT EXISTS idx_gst_ewaybills_order ON public.gst_ewaybills(order_id);
CREATE INDEX IF NOT EXISTS idx_gst_itc_period ON public.gst_itc_reconciliation(gstin, ret_period, source);
CREATE INDEX IF NOT EXISTS idx_gst_audit_logs_created ON public.gst_api_audit_logs(created_at DESC);

-- RLS Policies (Staff only)
ALTER TABLE public.gst_entities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gst_return_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gst_einvoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gst_ewaybills ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gst_itc_reconciliation ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gst_api_audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff manage gst_entities" ON public.gst_entities;
CREATE POLICY "Staff manage gst_entities" ON public.gst_entities FOR ALL TO authenticated
  USING (public.check_is_staff()) WITH CHECK (public.check_is_staff());

DROP POLICY IF EXISTS "Staff manage gst_return_periods" ON public.gst_return_periods;
CREATE POLICY "Staff manage gst_return_periods" ON public.gst_return_periods FOR ALL TO authenticated
  USING (public.check_is_staff()) WITH CHECK (public.check_is_staff());

DROP POLICY IF EXISTS "Staff manage gst_einvoices" ON public.gst_einvoices;
CREATE POLICY "Staff manage gst_einvoices" ON public.gst_einvoices FOR ALL TO authenticated
  USING (public.check_is_staff()) WITH CHECK (public.check_is_staff());

DROP POLICY IF EXISTS "Staff manage gst_ewaybills" ON public.gst_ewaybills;
CREATE POLICY "Staff manage gst_ewaybills" ON public.gst_ewaybills FOR ALL TO authenticated
  USING (public.check_is_staff()) WITH CHECK (public.check_is_staff());

DROP POLICY IF EXISTS "Staff manage gst_itc_reconciliation" ON public.gst_itc_reconciliation;
CREATE POLICY "Staff manage gst_itc_reconciliation" ON public.gst_itc_reconciliation FOR ALL TO authenticated
  USING (public.check_is_staff()) WITH CHECK (public.check_is_staff());

DROP POLICY IF EXISTS "Staff manage gst_api_audit_logs" ON public.gst_api_audit_logs;
CREATE POLICY "Staff manage gst_api_audit_logs" ON public.gst_api_audit_logs FOR ALL TO authenticated
  USING (public.check_is_staff()) WITH CHECK (public.check_is_staff());
