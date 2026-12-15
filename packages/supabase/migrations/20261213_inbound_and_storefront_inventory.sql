-- ==============================================================================
-- Migration: 20261213_inbound_and_storefront_inventory.sql
-- INBOUND VENDOR INTAKE & STOREFRONT INVENTORY SEPARATION
--
-- Features & Safeguards:
-- 1. Separates raw vendor inbound receipts from live Storefront publishing
--    via `products.is_published` (new vendor items default to `false`).
-- 2. Enforces `CHECK (NOT is_published OR price > 0)` at DB constraint level.
-- 3. Hardens `anon` and `authenticated` SELECT RLS policies on `products`,
--    `product_variants`, and `product_media` to strictly return only
--    `is_published = true AND is_archived = false` rows (Admin APIs use service_role).
-- 4. Adds `inbound_shipments` & `inbound_shipment_items` tables + `vendor_sku`
--    and `supplier_id` lineage.
-- 5. Implements `record_vendor_inbound_receipt` RPC with Weighted Average Cost (WAC)
--    recalculation on existing SKU restocks, trigger-synced shelf putaway,
--    and immutable `inventory_ledger` logging (`inbound_grn`).
-- 6. Locks `atomic_create_order_and_reserve` against unpublished, archived, or
--    zero-price garments.
-- ==============================================================================

-- 0. ENSURE ZONE_TYPE & INVENTORY_MOVEMENT_TYPE ENUMS CONTAIN ALL WMS VALUES
ALTER TYPE public.zone_type ADD VALUE IF NOT EXISTS 'quarantine';
ALTER TYPE public.zone_type ADD VALUE IF NOT EXISTS 'damaged_quarantine';
ALTER TYPE public.zone_type ADD VALUE IF NOT EXISTS 'courier_transit';

ALTER TYPE public.inventory_movement_type ADD VALUE IF NOT EXISTS 'in_transit_return';
ALTER TYPE public.inventory_movement_type ADD VALUE IF NOT EXISTS 'allocation_reserved';
ALTER TYPE public.inventory_movement_type ADD VALUE IF NOT EXISTS 'outbound_pick';
ALTER TYPE public.inventory_movement_type ADD VALUE IF NOT EXISTS 'try_on_restock';
ALTER TYPE public.inventory_movement_type ADD VALUE IF NOT EXISTS 'quarantine_isolate';
ALTER TYPE public.inventory_movement_type ADD VALUE IF NOT EXISTS 'quarantine_release';
ALTER TYPE public.inventory_movement_type ADD VALUE IF NOT EXISTS 'shrinkage_writeoff';

CREATE SEQUENCE IF NOT EXISTS public.seq_inbound_number START WITH 1001;

-- Ensure check_is_staff() authorizes server-side service_role calls
CREATE OR REPLACE FUNCTION public.check_is_staff()
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
AS $$
DECLARE
  v_role public.user_role;
  v_jwt_role TEXT;
BEGIN
  v_jwt_role := COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), auth.role()::text, '');
  IF v_jwt_role = 'service_role' THEN
    RETURN TRUE;
  END IF;

  IF auth.uid() IS NULL THEN
    RETURN FALSE;
  END IF;

  SELECT role INTO v_role FROM public.users WHERE id = auth.uid();
  RETURN v_role IN ('admin', 'warehouse_manager', 'store_manager', 'pos_cashier');
END;
$$;

-- 1. EXTEND PRODUCTS & PRODUCT_VARIANTS SCHEMA
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS slug TEXT,
  ADD COLUMN IF NOT EXISTS is_published BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS supplier_id UUID REFERENCES public.suppliers(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS inbound_status TEXT NOT NULL DEFAULT 'published',
  ADD COLUMN IF NOT EXISTS cost_price NUMERIC(10, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS compare_at_price NUMERIC(10, 2);

-- Populate clean unique URL slugs on existing garments where missing
UPDATE public.products
SET slug = lower(
  trim(both '-' FROM regexp_replace(COALESCE(title, 'garment'), '[^a-zA-Z0-9]+', '-', 'g'))
) || '-' || substr(id::text, 1, 6)
WHERE slug IS NULL OR trim(slug) = '';

CREATE UNIQUE INDEX IF NOT EXISTS idx_products_slug_unique
  ON public.products(slug)
  WHERE slug IS NOT NULL;

ALTER TABLE public.product_variants
  ADD COLUMN IF NOT EXISTS vendor_sku TEXT,
  ADD COLUMN IF NOT EXISTS cost_price NUMERIC(10, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS mrp NUMERIC(10, 2),
  ADD COLUMN IF NOT EXISTS hsn_code VARCHAR(10) DEFAULT '610910',
  ADD COLUMN IF NOT EXISTS tax_rate_percent NUMERIC(5, 2) DEFAULT 12.00,
  ADD COLUMN IF NOT EXISTS barcode TEXT,
  ADD COLUMN IF NOT EXISTS barcode_data TEXT,
  ADD COLUMN IF NOT EXISTS barcode_url TEXT;

-- Ensure location_zones has both type and zone_type harmonized cleanly
ALTER TABLE public.location_zones
  ADD COLUMN IF NOT EXISTS type public.zone_type,
  ADD COLUMN IF NOT EXISTS zone_type public.zone_type;

UPDATE public.location_zones
SET zone_type = type
WHERE zone_type IS NULL AND type IS NOT NULL;

UPDATE public.location_zones
SET type = zone_type
WHERE type IS NULL AND zone_type IS NOT NULL;

-- Ensure WMS shelf capacity & inventory sync triggers exist and cast zone_type safely
CREATE OR REPLACE FUNCTION public.check_shelf_capacity_limit()
RETURNS TRIGGER AS $$
DECLARE
  v_max_cap INTEGER;
  v_current_total INTEGER;
BEGIN
  SELECT max_unit_capacity INTO v_max_cap
  FROM public.shelves
  WHERE id = NEW.shelf_id;

  IF v_max_cap IS NOT NULL AND v_max_cap > 0 THEN
    SELECT COALESCE(SUM(quantity), 0) INTO v_current_total
    FROM public.shelf_inventory
    WHERE shelf_id = NEW.shelf_id
      AND id != COALESCE(NEW.id, '00000000-0000-0000-0000-000000000000'::UUID);

    IF (v_current_total + NEW.quantity) > v_max_cap THEN
      RAISE EXCEPTION 'Shelf capacity exceeded for shelf %. Current: %, Added: %, Limit: %',
        NEW.shelf_id, v_current_total, NEW.quantity, v_max_cap;
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trigger_enforce_shelf_capacity ON public.shelf_inventory;
CREATE TRIGGER trigger_enforce_shelf_capacity
  BEFORE INSERT OR UPDATE ON public.shelf_inventory
  FOR EACH ROW EXECUTE PROCEDURE public.check_shelf_capacity_limit();

-- Harden shelf_inventory -> inventory_levels trigger against missing enum casts
CREATE OR REPLACE FUNCTION public.sync_shelf_to_inventory_levels()
RETURNS TRIGGER AS $$
DECLARE
  v_variant_id UUID;
  v_location_id UUID;
  v_total_sellable_on_hand INTEGER;
BEGIN
  IF (TG_OP = 'DELETE') THEN
    v_variant_id := OLD.variant_id;
    SELECT location_id INTO v_location_id FROM public.shelves WHERE id = OLD.shelf_id;
  ELSE
    v_variant_id := NEW.variant_id;
    SELECT location_id INTO v_location_id FROM public.shelves WHERE id = NEW.shelf_id;
  END IF;

  IF v_location_id IS NOT NULL AND v_variant_id IS NOT NULL THEN
    -- Sum ONLY from sellable zones (quarantine, damaged, and transit are excluded!)
    SELECT COALESCE(SUM(si.quantity), 0) INTO v_total_sellable_on_hand
    FROM public.shelf_inventory si
    JOIN public.shelves s ON s.id = si.shelf_id
    LEFT JOIN public.location_zones lz ON lz.id = s.zone_id
    WHERE s.location_id = v_location_id
      AND si.variant_id = v_variant_id
      AND COALESCE(lz.type::TEXT, lz.zone_type::TEXT, 'bulk_storage') NOT IN ('quarantine', 'damaged_quarantine', 'courier_transit', 'fitting_room_quarantine')
      AND s.is_active = true;

    INSERT INTO public.inventory_levels (location_id, variant_id, on_hand, reserved)
    VALUES (v_location_id, v_variant_id, v_total_sellable_on_hand, 0)
    ON CONFLICT (location_id, variant_id) DO UPDATE
    SET on_hand = v_total_sellable_on_hand,
        updated_at = timezone('utc'::text, now());
  END IF;

  RETURN NULL;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS trigger_sync_shelf_to_inventory_levels ON public.shelf_inventory;
CREATE TRIGGER trigger_sync_shelf_to_inventory_levels
  AFTER INSERT OR UPDATE OR DELETE ON public.shelf_inventory
  FOR EACH ROW EXECUTE PROCEDURE public.sync_shelf_to_inventory_levels();

CREATE OR REPLACE FUNCTION public.sync_inventory_levels_to_variants()
RETURNS TRIGGER AS $$
DECLARE
  v_target_variant_id UUID;
  v_total_available INTEGER;
BEGIN
  IF (TG_OP = 'DELETE') THEN
    v_target_variant_id := OLD.variant_id;
  ELSE
    v_target_variant_id := NEW.variant_id;
  END IF;

  IF v_target_variant_id IS NOT NULL THEN
    SELECT COALESCE(SUM(available), 0) INTO v_total_available
    FROM public.inventory_levels
    WHERE variant_id = v_target_variant_id;

    UPDATE public.product_variants
    SET stock = v_total_available,
        updated_at = timezone('utc'::text, now())
    WHERE id = v_target_variant_id;
  END IF;

  RETURN NULL;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS trigger_sync_inventory_levels_to_variants ON public.inventory_levels;
CREATE TRIGGER trigger_sync_inventory_levels_to_variants
  AFTER INSERT OR UPDATE OF on_hand, reserved, available OR DELETE ON public.inventory_levels
  FOR EACH ROW EXECUTE PROCEDURE public.sync_inventory_levels_to_variants();

-- Clean any legacy rows with price <= 0 before enforcing published price check
UPDATE public.products
SET is_published = false,
    inbound_status = CASE WHEN inbound_status = 'published' THEN 'needs_merchandising' ELSE inbound_status END
WHERE is_published = true AND COALESCE(price, 0) <= 0;

ALTER TABLE public.products
  DROP CONSTRAINT IF EXISTS products_published_requires_positive_price;

ALTER TABLE public.products
  ADD CONSTRAINT products_published_requires_positive_price
  CHECK (NOT is_published OR price > 0);

CREATE INDEX IF NOT EXISTS idx_products_storefront_visible
  ON public.products(is_published, is_archived, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_products_supplier_id
  ON public.products(supplier_id);

-- 2. INBOUND SHIPMENTS & LINE ITEMS TABLES
CREATE TABLE IF NOT EXISTS public.inbound_shipments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  inbound_number VARCHAR(50) UNIQUE NOT NULL,
  supplier_id UUID NOT NULL REFERENCES public.suppliers(id) ON DELETE RESTRICT,
  location_id UUID NOT NULL REFERENCES public.locations(id) ON DELETE RESTRICT,
  supplier_invoice_no VARCHAR(100),
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('draft', 'received', 'cancelled')),
  received_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE TABLE IF NOT EXISTS public.inbound_shipment_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shipment_id UUID NOT NULL REFERENCES public.inbound_shipments(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  variant_id UUID NOT NULL REFERENCES public.product_variants(id) ON DELETE RESTRICT,
  sku VARCHAR(100) NOT NULL,
  vendor_sku VARCHAR(100),
  size VARCHAR(50) NOT NULL DEFAULT 'OS',
  quantity_received INT NOT NULL CHECK (quantity_received > 0),
  unit_cost NUMERIC(10, 2) NOT NULL CHECK (unit_cost >= 0),
  hsn_code VARCHAR(10) DEFAULT '610910',
  tax_rate_percent NUMERIC(5, 2) DEFAULT 12.00,
  target_shelf_id UUID NOT NULL REFERENCES public.shelves(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_inbound_shipments_supplier
  ON public.inbound_shipments(supplier_id, received_at DESC);

CREATE INDEX IF NOT EXISTS idx_inbound_shipments_location
  ON public.inbound_shipments(location_id, received_at DESC);

CREATE INDEX IF NOT EXISTS idx_inbound_shipment_items_shipment
  ON public.inbound_shipment_items(shipment_id);

CREATE INDEX IF NOT EXISTS idx_inbound_shipment_items_variant
  ON public.inbound_shipment_items(variant_id);

-- 3. HARDENED RLS POLICIES FOR PUBLIC STOREFRONT ISOLATION
-- anon and authenticated can ONLY view published, non-archived garments.
-- Admin & staff operations execute exclusively through authenticated server routes using service_role.
DROP POLICY IF EXISTS "Public read products" ON public.products;
DROP POLICY IF EXISTS "Storefront read published products" ON public.products;
DROP POLICY IF EXISTS "Admin write products" ON public.products;
DROP POLICY IF EXISTS "Admin insert products" ON public.products;
DROP POLICY IF EXISTS "Admin update products" ON public.products;
DROP POLICY IF EXISTS "Admin delete products" ON public.products;

CREATE POLICY "Storefront read published products"
  ON public.products FOR SELECT
  TO anon, authenticated
  USING (is_published = true AND is_archived = false);

CREATE POLICY "Admin insert products"
  ON public.products FOR INSERT
  TO authenticated
  WITH CHECK (public.get_user_role(auth.uid()) IN ('admin', 'warehouse_manager', 'store_manager'));

CREATE POLICY "Admin update products"
  ON public.products FOR UPDATE
  TO authenticated
  USING (public.get_user_role(auth.uid()) IN ('admin', 'warehouse_manager', 'store_manager'));

CREATE POLICY "Admin delete products"
  ON public.products FOR DELETE
  TO authenticated
  USING (public.get_user_role(auth.uid()) IN ('admin'));

DROP POLICY IF EXISTS "Public read product_variants" ON public.product_variants;
DROP POLICY IF EXISTS "Public can view product variants" ON public.product_variants;
DROP POLICY IF EXISTS "Storefront read published variants" ON public.product_variants;

CREATE POLICY "Storefront read published variants"
  ON public.product_variants FOR SELECT
  TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.products p
      WHERE p.id = product_id
        AND p.is_published = true
        AND p.is_archived = false
    )
  );

DROP POLICY IF EXISTS "Public read product_media" ON public.product_media;
DROP POLICY IF EXISTS "Storefront read published media" ON public.product_media;

CREATE POLICY "Storefront read published media"
  ON public.product_media FOR SELECT
  TO anon, authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.products p
      WHERE p.id = product_id
        AND p.is_published = true
        AND p.is_archived = false
    )
  );

ALTER TABLE public.inbound_shipments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inbound_shipment_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff manage inbound_shipments" ON public.inbound_shipments;
CREATE POLICY "Staff manage inbound_shipments"
  ON public.inbound_shipments FOR ALL
  TO authenticated
  USING (public.check_is_staff())
  WITH CHECK (public.check_is_staff());

DROP POLICY IF EXISTS "Staff manage inbound_shipment_items" ON public.inbound_shipment_items;
CREATE POLICY "Staff manage inbound_shipment_items"
  ON public.inbound_shipment_items FOR ALL
  TO authenticated
  USING (public.check_is_staff())
  WITH CHECK (public.check_is_staff());

-- 4. ATOMIC RPC: RECORD VENDOR INBOUND RECEIPT WITH WEIGHTED AVERAGE COST (WAC)
CREATE OR REPLACE FUNCTION public.record_vendor_inbound_receipt(
  p_supplier_id UUID,
  p_location_id UUID,
  p_default_shelf_id UUID DEFAULT NULL,
  p_supplier_invoice_no VARCHAR(100) DEFAULT NULL,
  p_notes TEXT DEFAULT NULL,
  p_operator_id UUID DEFAULT NULL,
  p_items JSONB DEFAULT '[]'::JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_shipment_id UUID;
  v_inbound_number VARCHAR(50);
  v_seq INT;
  v_item RECORD;
  v_target_shelf_id UUID;
  v_variant RECORD;
  v_variant_id UUID;
  v_product_id UUID;
  v_sku TEXT;
  v_size TEXT;
  v_title TEXT;
  v_existing_on_hand INT := 0;
  v_new_wac NUMERIC(10, 2) := 0;
  v_balance_after INT := 0;
  v_total_units INT := 0;
  v_total_cost NUMERIC(12, 2) := 0;
  v_new_products_created INT := 0;
  v_created_product_ids UUID[] := '{}'::UUID[];
  v_barcode TEXT;
  v_clean_sku TEXT;
  v_safe_operator_id UUID := NULL;
BEGIN
  IF NOT public.check_is_staff() THEN
    RAISE EXCEPTION 'Unauthorized: Omnichannel staff credentials required.';
  END IF;

  IF p_operator_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.users WHERE id = p_operator_id) THEN
    v_safe_operator_id := p_operator_id;
  END IF;

  IF p_supplier_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.suppliers WHERE id = p_supplier_id) THEN
    RAISE EXCEPTION 'INVALID_SUPPLIER: Valid supplier_id is required for inbound receipt';
  END IF;

  IF p_location_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.locations WHERE id = p_location_id AND is_active = true) THEN
    RAISE EXCEPTION 'INVALID_LOCATION: Active receiving warehouse/store location is required';
  END IF;

  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'EMPTY_MANIFEST: At least one inbound garment line item is required';
  END IF;

  v_seq := nextval('public.seq_inbound_number');
  v_inbound_number := 'INB-' || to_char(now(), 'YYYYMMDD') || '-' || lpad(v_seq::TEXT, 4, '0');

  INSERT INTO public.inbound_shipments (
    inbound_number,
    supplier_id,
    location_id,
    supplier_invoice_no,
    notes,
    status,
    received_by
  )
  VALUES (
    v_inbound_number,
    p_supplier_id,
    p_location_id,
    NULLIF(trim(COALESCE(p_supplier_invoice_no, '')), ''),
    NULLIF(trim(COALESCE(p_notes, '')), ''),
    'received',
    v_safe_operator_id
  )
  RETURNING id INTO v_shipment_id;

  FOR v_item IN SELECT * FROM jsonb_to_recordset(p_items) AS x(
    sku TEXT,
    vendor_sku TEXT,
    title TEXT,
    size TEXT,
    color TEXT,
    quantity INT,
    unit_cost NUMERIC(10, 2),
    hsn_code TEXT,
    tax_rate_percent NUMERIC(5, 2),
    target_shelf_id UUID,
    material TEXT,
    category_id UUID,
    barcode TEXT
  )
  LOOP
    v_sku := upper(trim(COALESCE(v_item.sku, '')));
    v_size := COALESCE(NULLIF(trim(COALESCE(v_item.size, '')), ''), 'OS');
    v_title := COALESCE(NULLIF(trim(COALESCE(v_item.title, '')), ''), v_sku);

    IF v_sku = '' THEN
      RAISE EXCEPTION 'INVALID_SKU: Every inbound line item must include a SKU';
    END IF;

    IF v_item.quantity IS NULL OR v_item.quantity <= 0 THEN
      RAISE EXCEPTION 'INVALID_QTY: Inbound quantity for SKU % must be greater than 0', v_sku;
    END IF;

    IF v_item.unit_cost IS NULL OR v_item.unit_cost < 0 THEN
      RAISE EXCEPTION 'INVALID_COST: Vendor unit cost for SKU % cannot be negative', v_sku;
    END IF;

    v_target_shelf_id := COALESCE(v_item.target_shelf_id, p_default_shelf_id);

    IF v_target_shelf_id IS NULL THEN
      SELECT s.id INTO v_target_shelf_id
      FROM public.shelves s
      LEFT JOIN public.location_zones lz ON lz.id = s.zone_id
      WHERE s.location_id = p_location_id
        AND s.is_active = true
        AND COALESCE(lz.type::TEXT, lz.zone_type::TEXT, 'bulk_storage') NOT IN ('quarantine', 'damaged_quarantine', 'courier_transit', 'fitting_room_quarantine')
      ORDER BY CASE WHEN COALESCE(lz.type::TEXT, lz.zone_type::TEXT, 'bulk_storage') IN ('receiving_dock', 'bulk_storage') THEN 0 ELSE 1 END,
               s.coordinate ASC
      LIMIT 1;
    END IF;

    IF v_target_shelf_id IS NULL OR NOT EXISTS (
      SELECT 1
      FROM public.shelves s
      LEFT JOIN public.location_zones lz ON lz.id = s.zone_id
      WHERE s.id = v_target_shelf_id
        AND s.location_id = p_location_id
        AND s.is_active = true
        AND COALESCE(lz.type::TEXT, lz.zone_type::TEXT, 'bulk_storage') NOT IN ('quarantine', 'damaged_quarantine', 'courier_transit', 'fitting_room_quarantine')
    ) THEN
      RAISE EXCEPTION 'INVALID_SHELF: Target shelf for SKU % is not an active sellable/receiving bin at location %',
        v_sku, p_location_id;
    END IF;

    -- Match existing variant by exact SKU (locked FOR UPDATE for WAC accuracy)
    SELECT id, product_id, COALESCE(cost_price, 0) AS cost_price, COALESCE(stock, 0) AS stock
    INTO v_variant
    FROM public.product_variants
    WHERE upper(sku) = v_sku
    FOR UPDATE;

    IF FOUND THEN
      v_variant_id := v_variant.id;
      v_product_id := v_variant.product_id;

      -- Weighted Average Cost (WAC):
      -- ((existing_on_hand * old_cost) + (qty_received * unit_cost)) / (existing_on_hand + qty_received)
      SELECT GREATEST(0, COALESCE(SUM(on_hand), 0))::INT
      INTO v_existing_on_hand
      FROM public.inventory_levels
      WHERE variant_id = v_variant_id;

      IF v_existing_on_hand = 0 AND v_variant.stock > 0 THEN
        v_existing_on_hand := v_variant.stock;
      END IF;

      v_new_wac := ROUND(
        ((v_existing_on_hand * COALESCE(v_variant.cost_price, 0)) + (v_item.quantity * v_item.unit_cost))
        / NULLIF(v_existing_on_hand + v_item.quantity, 0),
        2
      );

      UPDATE public.product_variants
      SET cost_price = v_new_wac,
          vendor_sku = COALESCE(NULLIF(trim(COALESCE(v_item.vendor_sku, '')), ''), vendor_sku),
          hsn_code = left(COALESCE(NULLIF(trim(COALESCE(v_item.hsn_code, '')), ''), hsn_code), 10),
          tax_rate_percent = COALESCE(v_item.tax_rate_percent, tax_rate_percent),
          updated_at = timezone('utc'::text, now())
      WHERE id = v_variant_id;

      UPDATE public.products
      SET supplier_id = COALESCE(supplier_id, p_supplier_id),
          updated_at = timezone('utc'::text, now())
      WHERE id = v_product_id;
    ELSE
      -- Group multi-size intake rows of the same title + supplier into one staged parent garment
      SELECT id INTO v_product_id
      FROM public.products
      WHERE supplier_id = p_supplier_id
        AND is_published = false
        AND is_archived = false
        AND lower(trim(title)) = lower(trim(v_title))
      ORDER BY created_at DESC
      LIMIT 1;

      IF v_product_id IS NULL THEN
        INSERT INTO public.products (
          title,
          slug,
          price,
          cost_price,
          stock,
          supplier_id,
          category_id,
          material,
          is_published,
          is_archived,
          inbound_status
        )
        VALUES (
          v_title,
          COALESCE(NULLIF(trim(both '-' FROM lower(regexp_replace(v_title, '[^a-zA-Z0-9]+', '-', 'g'))), ''), 'garment')
            || '-' || substr(gen_random_uuid()::text, 1, 6),
          0,
          v_item.unit_cost,
          0,
          p_supplier_id,
          v_item.category_id,
          NULLIF(trim(COALESCE(v_item.material, '')), ''),
          false,
          false,
          'needs_merchandising'
        )
        RETURNING id INTO v_product_id;

        v_new_products_created := v_new_products_created + 1;
        v_created_product_ids := array_append(v_created_product_ids, v_product_id);
      END IF;

      v_clean_sku := regexp_replace(v_sku, '[^A-Za-z0-9-]', '', 'g');
      v_barcode := COALESCE(
        NULLIF(trim(COALESCE(v_item.barcode, '')), ''),
        'TG-' || v_clean_sku || '-' || upper(substr(gen_random_uuid()::text, 1, 4))
      );

      INSERT INTO public.product_variants (
        product_id,
        sku,
        vendor_sku,
        size,
        color,
        stock,
        cost_price,
        barcode,
        barcode_data,
        hsn_code,
        tax_rate_percent
      )
      VALUES (
        v_product_id,
        v_sku,
        NULLIF(trim(COALESCE(v_item.vendor_sku, '')), ''),
        v_size,
        NULLIF(trim(COALESCE(v_item.color, '')), ''),
        0,
        v_item.unit_cost,
        v_barcode,
        v_barcode,
        left(COALESCE(NULLIF(trim(COALESCE(v_item.hsn_code, '')), ''), '610910'), 10),
        COALESCE(v_item.tax_rate_percent, 12.00)
      )
      RETURNING id INTO v_variant_id;
    END IF;

    -- Putaway onto Shelf Bin (triggers sync_shelf_to_inventory_levels & sync_inventory_levels_to_variants)
    INSERT INTO public.shelf_inventory (shelf_id, variant_id, quantity, updated_at)
    VALUES (v_target_shelf_id, v_variant_id, v_item.quantity, timezone('utc'::text, now()))
    ON CONFLICT (shelf_id, variant_id) DO UPDATE
    SET quantity = public.shelf_inventory.quantity + EXCLUDED.quantity,
        updated_at = timezone('utc'::text, now());

    SELECT COALESCE(MAX(on_hand), 0) INTO v_balance_after
    FROM public.inventory_levels
    WHERE location_id = p_location_id AND variant_id = v_variant_id;

    v_balance_after := COALESCE(v_balance_after, 0);

    -- Sync parent product aggregate stock and weighted average cost_price across variants
    UPDATE public.products
    SET stock = (SELECT COALESCE(SUM(stock), 0) FROM public.product_variants WHERE product_id = v_product_id),
        cost_price = COALESCE(
          (
            SELECT ROUND(
              SUM(GREATEST(1, stock) * COALESCE(cost_price, 0)) / NULLIF(SUM(GREATEST(1, stock)), 0),
              2
            )
            FROM public.product_variants
            WHERE product_id = v_product_id
          ),
          v_item.unit_cost
        ),
        updated_at = timezone('utc'::text, now())
    WHERE id = v_product_id;

    -- Record Inbound Line Item
    INSERT INTO public.inbound_shipment_items (
      shipment_id,
      product_id,
      variant_id,
      sku,
      vendor_sku,
      size,
      quantity_received,
      unit_cost,
      hsn_code,
      tax_rate_percent,
      target_shelf_id
    )
    VALUES (
      v_shipment_id,
      v_product_id,
      v_variant_id,
      v_sku,
      NULLIF(trim(COALESCE(v_item.vendor_sku, '')), ''),
      v_size,
      v_item.quantity,
      v_item.unit_cost,
      left(COALESCE(NULLIF(trim(COALESCE(v_item.hsn_code, '')), ''), '610910'), 10),
      COALESCE(v_item.tax_rate_percent, 12.00),
      v_target_shelf_id
    );

    -- Record Double-Entry Ledger Audit
    INSERT INTO public.inventory_ledger (
      variant_id,
      location_id,
      to_shelf_id,
      movement_type,
      quantity,
      balance_after,
      reference_doc_type,
      reference_doc_id,
      operator_id,
      notes
    )
    VALUES (
      v_variant_id,
      p_location_id,
      v_target_shelf_id,
      'inbound_grn'::public.inventory_movement_type,
      v_item.quantity,
      v_balance_after,
      'INBOUND_SHIPMENT',
      v_inbound_number,
      v_safe_operator_id,
      COALESCE('Vendor invoice: ' || NULLIF(trim(COALESCE(p_supplier_invoice_no, '')), ''), 'Direct vendor inbound intake')
    );

    v_total_units := v_total_units + v_item.quantity;
    v_total_cost := v_total_cost + (v_item.quantity * v_item.unit_cost);
  END LOOP;

  RETURN jsonb_build_object(
    'shipment_id', v_shipment_id,
    'inbound_number', v_inbound_number,
    'total_units', v_total_units,
    'total_cost', v_total_cost,
    'new_products_created', v_new_products_created,
    'created_product_ids', to_jsonb(v_created_product_ids)
  );
END;
$$;

-- 5. HARD CHECKOUT LOCK ON UNPUBLISHED / ARCHIVED / ZERO-PRICE ITEMS
CREATE OR REPLACE FUNCTION public.atomic_create_order_and_reserve(
  p_order_data JSONB,
  p_items JSONB,
  p_source_location_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_loc_id UUID;
  v_order_id UUID;
  v_order_number VARCHAR(50);
  v_invoice_number TEXT;
  v_tracking_barcode TEXT;
  v_item RECORD;
  v_curr_level RECORD;
  v_user_id UUID;
  v_status public.order_status;
  v_delivery_mode public.delivery_mode;
  v_try_on_status public.try_on_status;
  v_order_type public.order_type;
  v_bolt_pincode VARCHAR(10);
  v_bolt_timeslot_id UUID;
  v_bolt_session_status public.bolt_session_status;
  v_subtotal NUMERIC(10, 2);
  v_discount NUMERIC(10, 2);
  v_delivery_fee NUMERIC(10, 2);
  v_tax_amount NUMERIC(10, 2);
  v_total_amount NUMERIC(10, 2);
  v_notes TEXT;
  v_shipping_address_text TEXT;
  v_shipping_addr JSONB;
  v_billing_addr JSONB;

  -- Promotion & Guardrails Variables
  v_promo_id UUID := NULL;
  v_coupon_id UUID := NULL;
  v_coupon_code VARCHAR(50) := NULL;
  v_customer_email VARCHAR(255) := NULL;
  v_promo RECORD;
  v_coupon RECORD;
  v_enforce_margin_floor BOOLEAN := false;
  v_customer_redemptions_count INT := 0;
  v_item_cost NUMERIC(10, 2);
  v_item_published BOOLEAN := false;
  v_item_archived BOOLEAN := true;
  v_item_catalog_price NUMERIC(10, 2) := 0;
  v_item_unit_price NUMERIC(10, 2);
  v_item_discount NUMERIC(10, 2);
  v_item_final_price NUMERIC(10, 2);
  v_margin_protected BOOLEAN := false;
  v_discount_breakdown JSONB;
BEGIN
  -- 1. Determine fulfillment location
  v_loc_id := p_source_location_id;
  IF v_loc_id IS NULL THEN
    SELECT id INTO v_loc_id
    FROM public.locations
    WHERE is_active = true
    ORDER BY online_fulfillment_priority ASC
    LIMIT 1;
  END IF;

  IF v_loc_id IS NULL THEN
    RAISE EXCEPTION 'No active fulfillment location available';
  END IF;

  -- 2. Validate Items
  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Order must contain at least one item';
  END IF;

  -- Extract Customer Email for Coupon & Promotion Quotas
  v_customer_email := lower(trim(COALESCE(
    p_order_data->>'customer_email',
    p_order_data->'shipping_address_json'->>'email',
    ''
  )));

  -- 3. Promotion & Coupon Locking & Concurrency Quota Check
  v_coupon_code := upper(trim(COALESCE(p_order_data->>'coupon_code', '')));
  IF v_coupon_code <> '' THEN
    SELECT * INTO v_coupon
    FROM public.promotion_coupons
    WHERE upper(code) = v_coupon_code AND is_active = true
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'INVALID_COUPON: Coupon code "%" is invalid or inactive', v_coupon_code;
    END IF;

    IF v_coupon.max_uses IS NOT NULL AND v_coupon.times_used >= v_coupon.max_uses THEN
      RAISE EXCEPTION 'COUPON_EXHAUSTED: Coupon code "%" has reached its maximum redemption limit', v_coupon_code;
    END IF;

    IF v_coupon.assigned_customer_email IS NOT NULL AND lower(v_coupon.assigned_customer_email) <> v_customer_email THEN
      RAISE EXCEPTION 'UNAUTHORIZED_COUPON: This exclusive voucher is reserved for a specific private client';
    END IF;

    v_coupon_id := v_coupon.id;
    v_promo_id := v_coupon.promotion_id;
  ELSE
    v_promo_id := NULLIF(trim(COALESCE(p_order_data->>'promotion_id', '')), '')::UUID;
  END IF;

  IF v_promo_id IS NOT NULL THEN
    SELECT * INTO v_promo
    FROM public.promotions
    WHERE id = v_promo_id AND is_active = true
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'INVALID_PROMOTION: Promotion is inactive or does not exist';
    END IF;

    IF timezone('utc'::text, now()) < v_promo.starts_at
       OR (v_promo.ends_at IS NOT NULL AND timezone('utc'::text, now()) > v_promo.ends_at) THEN
      RAISE EXCEPTION 'PROMOTION_EXPIRED: Promotion is outside its active validity schedule';
    END IF;

    IF v_promo.usage_limit_total IS NOT NULL AND v_promo.total_redemptions_count >= v_promo.usage_limit_total THEN
      RAISE EXCEPTION 'PROMOTION_EXHAUSTED: Total allocation for this privilege has been exhausted';
    END IF;

    IF v_customer_email <> '' AND v_promo.usage_limit_per_customer IS NOT NULL THEN
      SELECT count(*) INTO v_customer_redemptions_count
      FROM public.promotion_redemptions
      WHERE promotion_id = v_promo_id
        AND lower(customer_email) = v_customer_email
        AND status = 'applied';

      IF v_customer_redemptions_count >= v_promo.usage_limit_per_customer THEN
        RAISE EXCEPTION 'USAGE_LIMIT_EXCEEDED: You have already redeemed this privilege the maximum allowable times';
      END IF;
    END IF;

    v_enforce_margin_floor := COALESCE(v_promo.enforce_margin_floor, false);
  END IF;

  -- 4. Inventory Row Locking, Publish Guard & Margin-Floor Validation per Item
  FOR v_item IN SELECT * FROM jsonb_to_recordset(p_items) AS x(
    variant_id UUID,
    product_id UUID,
    quantity INT,
    unit_price NUMERIC(10, 2),
    discount_amount NUMERIC(10, 2),
    final_unit_price NUMERIC(10, 2),
    original_unit_price NUMERIC(10, 2),
    size TEXT,
    hsn_code VARCHAR(10),
    promotion_id UUID
  )
  LOOP
    IF v_item.variant_id IS NULL THEN
      RAISE EXCEPTION 'variant_id is required for all order items';
    END IF;

    IF v_item.quantity <= 0 THEN
      RAISE EXCEPTION 'Item quantity must be greater than 0';
    END IF;

    -- Assert Storefront publish lock & authoritative positive price
    SELECT
      COALESCE(pv.cost_price, p.cost_price, 0.00),
      COALESCE(p.is_published, false),
      COALESCE(p.is_archived, false),
      COALESCE(pv.price_override, p.price, 0.00)
    INTO v_item_cost, v_item_published, v_item_archived, v_item_catalog_price
    FROM public.product_variants pv
    JOIN public.products p ON p.id = pv.product_id
    WHERE pv.id = v_item.variant_id;

    IF NOT FOUND OR NOT v_item_published OR v_item_archived OR v_item_catalog_price <= 0 THEN
      RAISE EXCEPTION 'PRODUCT_UNPUBLISHED: Garment variant % is not published or priced for online checkout', v_item.variant_id;
    END IF;

    -- Row-level lock on inventory_levels
    SELECT on_hand, reserved, available INTO v_curr_level
    FROM public.inventory_levels
    WHERE location_id = v_loc_id AND variant_id = v_item.variant_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'INSUFFICIENT_STOCK: No inventory record found for variant % at location %', v_item.variant_id, v_loc_id;
    END IF;

    IF v_curr_level.available < v_item.quantity THEN
      RAISE EXCEPTION 'INSUFFICIENT_STOCK: Insufficient available stock for variant %. Available: %, Requested: %',
        v_item.variant_id, v_curr_level.available, v_item.quantity;
    END IF;

    v_item_unit_price := v_item.unit_price;
    v_item_discount := COALESCE(v_item.discount_amount, 0.00);
    v_item_final_price := COALESCE(v_item.final_unit_price, (v_item_unit_price - v_item_discount));

    IF v_enforce_margin_floor THEN
      IF (v_item_unit_price - v_item_discount) < COALESCE(v_item_cost, 0.00) THEN
        v_margin_protected := true;
      END IF;
    END IF;

    UPDATE public.inventory_levels
    SET reserved = reserved + v_item.quantity,
        updated_at = timezone('utc'::text, now())
    WHERE location_id = v_loc_id AND variant_id = v_item.variant_id;

    INSERT INTO public.inventory_ledger (
      variant_id,
      location_id,
      movement_type,
      quantity,
      balance_after,
      reference_doc_type,
      reference_doc_id
    )
    VALUES (
      v_item.variant_id,
      v_loc_id,
      'online_reservation',
      v_item.quantity,
      v_curr_level.on_hand - (v_curr_level.reserved + v_item.quantity),
      'CHECKOUT_RESERVATION',
      COALESCE(NULLIF(p_order_data->>'order_number', ''), 'PENDING')
    );
  END LOOP;

  -- 5. Prepare Order fields
  v_order_number := COALESCE(
    NULLIF(p_order_data->>'order_number', ''),
    'ORD-' || to_char(now(), 'YYYYMMDD') || '-' || upper(substr(gen_random_uuid()::text, 1, 6))
  );
  v_invoice_number := COALESCE(
    NULLIF(p_order_data->>'invoice_number', ''),
    'INV-' || v_order_number
  );
  v_tracking_barcode := COALESCE(
    NULLIF(p_order_data->>'tracking_barcode', ''),
    'ATL-TRK-' || v_order_number
  );
  v_user_id := NULLIF(trim(COALESCE(p_order_data->>'user_id', '')), '')::UUID;
  v_status := COALESCE((NULLIF(p_order_data->>'status', ''))::public.order_status, 'pending'::public.order_status);
  v_delivery_mode := COALESCE((NULLIF(p_order_data->>'delivery_mode', ''))::public.delivery_mode, 'direct'::public.delivery_mode);
  v_try_on_status := CASE
    WHEN v_delivery_mode = 'try_on' THEN COALESCE((NULLIF(p_order_data->>'try_on_status', ''))::public.try_on_status, 'pending'::public.try_on_status)
    ELSE NULL
  END;
  v_order_type := CASE
    WHEN v_delivery_mode = 'try_on' THEN 'bolt_try_on'::public.order_type
    ELSE 'standard'::public.order_type
  END;
  v_bolt_pincode := COALESCE(
    NULLIF(p_order_data->>'bolt_pincode', ''),
    NULLIF(p_order_data->'shipping_address_json'->>'bolt_pincode', '')
  );
  v_bolt_timeslot_id := NULLIF(trim(COALESCE(
    p_order_data->>'bolt_timeslot_id',
    p_order_data->'shipping_address_json'->>'bolt_timeslot_id',
    ''
  )), '')::UUID;
  v_bolt_session_status := CASE
    WHEN v_delivery_mode = 'try_on' THEN 'scheduled'::public.bolt_session_status
    ELSE NULL
  END;

  v_subtotal := COALESCE((p_order_data->>'original_total')::NUMERIC, (p_order_data->>'subtotal')::NUMERIC, 0);
  v_discount := COALESCE((p_order_data->>'discount')::NUMERIC, 0);
  v_delivery_fee := COALESCE((p_order_data->>'shipping_fee')::NUMERIC, (p_order_data->>'delivery_fee')::NUMERIC, 0);
  v_tax_amount := COALESCE((p_order_data->>'tax_amount')::NUMERIC, 0);
  v_total_amount := COALESCE(
    (p_order_data->>'total')::NUMERIC,
    (p_order_data->>'total_amount')::NUMERIC,
    GREATEST(0, v_subtotal - v_discount + v_delivery_fee + v_tax_amount)
  );
  v_notes := COALESCE(NULLIF(p_order_data->>'delivery_notes', ''), NULLIF(p_order_data->>'notes', ''));
  v_shipping_address_text := COALESCE(
    NULLIF(p_order_data->>'shipping_address', ''),
    NULLIF(p_order_data->'shipping_address_json'->>'address', '')
  );
  v_shipping_addr := p_order_data->'shipping_address_json';
  v_billing_addr := p_order_data->'billing_address_json';
  v_discount_breakdown := COALESCE(p_order_data->'discount_breakdown', '[]'::jsonb);

  -- 6. Insert into public.orders
  INSERT INTO public.orders (
    order_number,
    invoice_number,
    tracking_barcode,
    user_id,
    status,
    delivery_mode,
    try_on_status,
    order_type,
    bolt_pincode,
    bolt_timeslot_id,
    bolt_session_status,
    original_total,
    total,
    tax_amount,
    shipping_fee,
    source_location_id,
    fulfillment_location_id,
    shipping_address,
    shipping_address_json,
    billing_address_json,
    delivery_notes,
    promotion_id,
    coupon_code,
    discount_breakdown,
    margin_protected,
    created_at,
    updated_at
  )
  VALUES (
    v_order_number,
    v_invoice_number,
    v_tracking_barcode,
    v_user_id,
    v_status,
    v_delivery_mode,
    v_try_on_status,
    v_order_type,
    v_bolt_pincode,
    v_bolt_timeslot_id,
    v_bolt_session_status,
    v_subtotal,
    v_total_amount,
    v_tax_amount,
    v_delivery_fee,
    v_loc_id,
    v_loc_id,
    v_shipping_address_text,
    v_shipping_addr,
    v_billing_addr,
    v_notes,
    v_promo_id,
    NULLIF(v_coupon_code, ''),
    v_discount_breakdown,
    v_margin_protected,
    timezone('utc'::text, now()),
    timezone('utc'::text, now())
  )
  RETURNING id INTO v_order_id;

  -- 7. Insert Order Items
  FOR v_item IN SELECT * FROM jsonb_to_recordset(p_items) AS x(
    variant_id UUID,
    product_id UUID,
    quantity INT,
    unit_price NUMERIC(10, 2),
    discount_amount NUMERIC(10, 2),
    final_unit_price NUMERIC(10, 2),
    original_unit_price NUMERIC(10, 2),
    size TEXT,
    hsn_code VARCHAR(10),
    promotion_id UUID
  )
  LOOP
    INSERT INTO public.order_items (
      order_id,
      product_id,
      variant_id,
      quantity,
      unit_price,
      original_unit_price,
      discount_amount,
      final_unit_price,
      promotion_id,
      size,
      hsn_code,
      try_on_decision,
      created_at
    )
    VALUES (
      v_order_id,
      v_item.product_id,
      v_item.variant_id,
      v_item.quantity,
      v_item.unit_price,
      COALESCE(v_item.original_unit_price, v_item.unit_price),
      COALESCE(v_item.discount_amount, 0.00),
      COALESCE(v_item.final_unit_price, v_item.unit_price - COALESCE(v_item.discount_amount, 0.00)),
      COALESCE(v_item.promotion_id, v_promo_id),
      v_item.size,
      v_item.hsn_code,
      'pending'::public.try_on_decision,
      timezone('utc'::text, now())
    );
  END LOOP;

  -- 8. Increment Promotion/Coupon Redemptions
  IF v_promo_id IS NOT NULL THEN
    UPDATE public.promotions
    SET total_redemptions_count = total_redemptions_count + 1,
        updated_at = timezone('utc'::text, now())
    WHERE id = v_promo_id;

    IF v_coupon_id IS NOT NULL THEN
      UPDATE public.promotion_coupons
      SET times_used = times_used + 1
      WHERE id = v_coupon_id;
    END IF;

    INSERT INTO public.promotion_redemptions (
      promotion_id,
      coupon_id,
      order_id,
      user_id,
      customer_email,
      original_subtotal,
      discount_applied,
      margin_clamped,
      status,
      redeemed_at
    )
    VALUES (
      v_promo_id,
      v_coupon_id,
      v_order_id,
      v_user_id,
      COALESCE(NULLIF(v_customer_email, ''), 'guest@atelier.local'),
      v_subtotal,
      v_discount,
      v_margin_protected,
      'applied',
      timezone('utc'::text, now())
    );
  END IF;

  -- 9. Return Created Order Details
  RETURN jsonb_build_object(
    'id', v_order_id,
    'order_number', v_order_number,
    'invoice_number', v_invoice_number,
    'tracking_barcode', v_tracking_barcode,
    'status', v_status,
    'total', v_total_amount,
    'total_amount', v_total_amount,
    'original_total', v_subtotal,
    'subtotal', v_subtotal,
    'discount', v_discount,
    'tax_amount', v_tax_amount,
    'shipping_fee', v_delivery_fee,
    'delivery_fee', v_delivery_fee,
    'fulfillment_location_id', v_loc_id,
    'promotion_id', v_promo_id,
    'coupon_code', NULLIF(v_coupon_code, ''),
    'margin_protected', v_margin_protected
  );
END;
$$;

-- 6. RPC EXECUTION GRANTS & POSTGREST SCHEMA CACHE RELOAD
GRANT EXECUTE ON FUNCTION public.record_vendor_inbound_receipt(UUID, UUID, UUID, VARCHAR, TEXT, UUID, JSONB)
  TO authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.atomic_create_order_and_reserve(JSONB, JSONB, UUID)
  TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
