-- ==============================================================================
-- Retail Buying Sheet Columns: Suppliers Defaults, Inbound Costing Waterfall & PD Codes
-- ==============================================================================

-- 1. Suppliers commercial defaults
ALTER TABLE public.suppliers
  ADD COLUMN IF NOT EXISTS default_discount_percent NUMERIC(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS default_margin_percent NUMERIC(5,2) NOT NULL DEFAULT 70,
  ADD COLUMN IF NOT EXISTS tax_regime TEXT NOT NULL DEFAULT 'igst'
    CHECK (tax_regime IN ('igst', 'cgst_sgst'));

-- 2. Inbound Shipments header metadata
ALTER TABLE public.inbound_shipments
  ADD COLUMN IF NOT EXISTS order_date DATE,
  ADD COLUMN IF NOT EXISTS invoice_date DATE,
  ADD COLUMN IF NOT EXISTS receiving_date DATE,
  ADD COLUMN IF NOT EXISTS is_received BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS transportation_cost NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS invoice_format VARCHAR(16),
  ADD COLUMN IF NOT EXISTS date_format VARCHAR(8);

-- 3. Inbound Shipment Items full buying-sheet columns
ALTER TABLE public.inbound_shipment_items
  ADD COLUMN IF NOT EXISTS serial_number TEXT,
  ADD COLUMN IF NOT EXISTS article_code TEXT,
  ADD COLUMN IF NOT EXISTS color TEXT,
  ADD COLUMN IF NOT EXISTS base_price NUMERIC(12,2),
  ADD COLUMN IF NOT EXISTS discount_percent NUMERIC(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS purchase_price NUMERIC(12,2),
  ADD COLUMN IF NOT EXISTS transportation_cost NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cgst_percent NUMERIC(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS igst_percent NUMERIC(5,2) NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS final_pp NUMERIC(12,2),
  ADD COLUMN IF NOT EXISTS margin_percent NUMERIC(5,2) NOT NULL DEFAULT 70,
  ADD COLUMN IF NOT EXISTS suggested_mrp NUMERIC(12,2),
  ADD COLUMN IF NOT EXISTS final_mrp NUMERIC(12,2),
  ADD COLUMN IF NOT EXISTS barcode_pd TEXT,
  ADD COLUMN IF NOT EXISTS product_code_pd TEXT,
  ADD COLUMN IF NOT EXISTS mrp_design TEXT DEFAULT 'MRP-',
  ADD COLUMN IF NOT EXISTS mrp_final_label TEXT;

-- 4. Product Variants buying-sheet & hangtag metadata
ALTER TABLE public.product_variants
  ADD COLUMN IF NOT EXISTS article_code TEXT,
  ADD COLUMN IF NOT EXISTS serial_number TEXT,
  ADD COLUMN IF NOT EXISTS product_code_pd TEXT,
  ADD COLUMN IF NOT EXISTS final_mrp NUMERIC(12,2),
  ADD COLUMN IF NOT EXISTS margin_percent NUMERIC(5,2);

-- 5. Sequential PD Barcode generator (PD0001, PD0002, ...)
CREATE SEQUENCE IF NOT EXISTS public.pd_barcode_seq START WITH 1 INCREMENT BY 1;

CREATE OR REPLACE FUNCTION public.next_pd_barcode()
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_seq BIGINT;
BEGIN
  v_seq := nextval('public.pd_barcode_seq');
  RETURN 'PD' || lpad(v_seq::TEXT, 4, '0');
END;
$$;

GRANT EXECUTE ON FUNCTION public.next_pd_barcode() TO authenticated, service_role;
