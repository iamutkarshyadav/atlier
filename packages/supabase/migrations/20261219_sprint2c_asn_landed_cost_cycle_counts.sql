-- ============================================================================
-- SPRINT 2C: ASN Dock-to-Stock Receiving, Landed-Cost WAC Split-GRN
--            & Blind Cycle Counting
-- ============================================================================
-- 1. Extend public.inbound_shipments & public.inbound_shipment_items for ASNs
-- 2. Extend public.receive_split_grn_and_putaway with landed-cost proration & ASN completion
-- 3. Create public.cycle_count_sessions & public.cycle_count_lines + RPCs:
--    - create_cycle_count_session
--    - submit_cycle_count_lines
--    - approve_cycle_count_variance
-- ============================================================================

-- 1. ASN Dock-to-Stock Columns on inbound_shipments & inbound_shipment_items
ALTER TABLE public.inbound_shipments
  ADD COLUMN IF NOT EXISTS asn_number TEXT UNIQUE,
  ADD COLUMN IF NOT EXISTS purchase_order_id UUID REFERENCES public.purchase_orders(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS receiving_mode TEXT NOT NULL DEFAULT 'direct',
  ADD COLUMN IF NOT EXISTS asn_status TEXT NOT NULL DEFAULT 'putaway_complete',
  ADD COLUMN IF NOT EXISTS expected_arrival_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS dock_arrived_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS carrier_name TEXT,
  ADD COLUMN IF NOT EXISTS tracking_number TEXT,
  ADD COLUMN IF NOT EXISTS freight_cost NUMERIC(12, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS duty_cost NUMERIC(12, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS other_landed_cost NUMERIC(12, 2) NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_inbound_receiving_mode') THEN
    ALTER TABLE public.inbound_shipments
      ADD CONSTRAINT chk_inbound_receiving_mode
      CHECK (receiving_mode IN ('direct', 'po_asn', 'blind'));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_inbound_asn_status') THEN
    ALTER TABLE public.inbound_shipments
      ADD CONSTRAINT chk_inbound_asn_status
      CHECK (asn_status IN ('expected', 'dock_arrived', 'inspecting', 'putaway_complete', 'cancelled'));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_inbound_landed_costs_non_neg') THEN
    ALTER TABLE public.inbound_shipments
      ADD CONSTRAINT chk_inbound_landed_costs_non_neg
      CHECK (freight_cost >= 0 AND duty_cost >= 0 AND other_landed_cost >= 0);
  END IF;
END $$;

ALTER TABLE public.inbound_shipment_items
  ADD COLUMN IF NOT EXISTS po_item_id UUID REFERENCES public.purchase_order_items(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS expected_qty INT NOT NULL DEFAULT 0 CHECK (expected_qty >= 0),
  ADD COLUMN IF NOT EXISTS rejected_qty INT NOT NULL DEFAULT 0 CHECK (rejected_qty >= 0);

-- Allow expected ASN items to omit target_shelf_id & start with quantity_received = 0
ALTER TABLE public.inbound_shipment_items
  ALTER COLUMN target_shelf_id DROP NOT NULL,
  ALTER COLUMN quantity_received SET DEFAULT 0;

ALTER TABLE public.inbound_shipment_items
  DROP CONSTRAINT IF EXISTS inbound_shipment_items_quantity_received_check;

ALTER TABLE public.inbound_shipment_items
  ADD CONSTRAINT inbound_shipment_items_quantity_received_check
  CHECK (quantity_received >= 0);

CREATE INDEX IF NOT EXISTS idx_inbound_shipments_asn_status
  ON public.inbound_shipments (location_id, asn_status, created_at DESC);


-- 2. Extend receive_split_grn_and_putaway with Landed-Cost Proration & ASN Completion
DROP FUNCTION IF EXISTS public.receive_split_grn_and_putaway(UUID, VARCHAR, UUID, JSONB);
DROP FUNCTION IF EXISTS public.receive_split_grn_and_putaway(UUID, TEXT, UUID, JSONB);

CREATE OR REPLACE FUNCTION public.receive_split_grn_and_putaway(
  p_po_id UUID,
  p_challan_number TEXT DEFAULT NULL,
  p_operator_id UUID DEFAULT NULL,
  p_splits JSONB DEFAULT '[]'::JSONB,
  p_freight_cost NUMERIC DEFAULT 0,
  p_duty_cost NUMERIC DEFAULT 0,
  p_other_landed_cost NUMERIC DEFAULT 0,
  p_asn_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_po RECORD;
  v_grn_number VARCHAR(50);
  v_seq INT;
  v_item RECORD;
  v_split RECORD;
  v_shelf RECORD;
  v_variant RECORD;
  v_qrn_shelf_id UUID;
  v_zone_type TEXT;
  v_is_non_sellable BOOLEAN;
  v_existing_on_hand INT := 0;
  v_incoming_unit_cost NUMERIC(12, 4);
  v_landed_per_unit NUMERIC(12, 4) := 0;
  v_effective_unit_cost NUMERIC(12, 4) := 0;
  v_new_wac NUMERIC(10, 2);
  v_current_loc_on_hand INT := 0;
  v_total_accepted INT := 0;
  v_total_rejected INT := 0;
  v_qty_accepted INT := 0;
  v_qty_rejected INT := 0;
  v_grn_id UUID;
  v_all_received BOOLEAN := TRUE;
  v_safe_operator_id UUID := NULL;
  v_total_landed NUMERIC(12, 2) := 0;
  v_total_merch_value NUMERIC(14, 4) := 0;
  v_total_accepted_pre INT := 0;
  v_line_base_cost NUMERIC(12, 4) := 0;
BEGIN
  IF NOT (
    current_setting('request.jwt.claim.role', true) = 'service_role'
    OR public.check_is_staff()
  ) THEN
    RAISE EXCEPTION 'Unauthorized: Omnichannel staff credentials required.';
  END IF;

  IF p_operator_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.users WHERE id = p_operator_id) THEN
    v_safe_operator_id := p_operator_id;
  END IF;

  IF p_splits IS NULL OR jsonb_array_length(p_splits) = 0 THEN
    RAISE EXCEPTION 'EMPTY_GRN_SPLITS: At least one split item allocation is required';
  END IF;

  v_total_landed :=
    GREATEST(0, COALESCE(p_freight_cost, 0)) +
    GREATEST(0, COALESCE(p_duty_cost, 0)) +
    GREATEST(0, COALESCE(p_other_landed_cost, 0));

  -- 1. Lock and Verify Purchase Order
  SELECT * INTO v_po
  FROM public.purchase_orders
  WHERE id = p_po_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Purchase Order % does not exist.', p_po_id;
  END IF;

  IF v_po.status NOT IN ('issued', 'partially_received') THEN
    RAISE EXCEPTION 'PO % is not open for receipt (Current Status: %)', p_po_id, v_po.status;
  END IF;

  -- Pre-scan accepted units & total merchandise value for proportional landed-cost proration
  FOR v_item IN SELECT * FROM jsonb_to_recordset(p_splits) AS x(
    order_item_id UUID,
    variant_id UUID,
    unit_cost NUMERIC,
    destinations JSONB
  )
  LOOP
    SELECT COALESCE(cost_price, 0) INTO v_line_base_cost
    FROM public.product_variants
    WHERE id = v_item.variant_id;

    v_line_base_cost := COALESCE(v_item.unit_cost, v_line_base_cost, 0);

    FOR v_split IN SELECT * FROM jsonb_to_recordset(COALESCE(v_item.destinations, '[]'::JSONB)) AS s(
      location_id UUID,
      shelf_id UUID,
      qty_accepted INT,
      qty_rejected INT,
      rejection_notes TEXT
    )
    LOOP
      IF COALESCE(v_split.qty_accepted, 0) > 0 THEN
        v_total_accepted_pre := v_total_accepted_pre + v_split.qty_accepted;
        v_total_merch_value := v_total_merch_value + (v_split.qty_accepted * v_line_base_cost);
      END IF;
    END LOOP;
  END LOOP;

  -- 2. Generate Master GRN Sequence & Record
  v_seq := nextval('public.seq_grn_number');
  v_grn_number := 'GRN-' || TO_CHAR(now(), 'YYYYMMDD') || '-' || LPAD(v_seq::TEXT, 5, '0');

  INSERT INTO public.goods_receipts (
    grn_number,
    po_id,
    location_id,
    received_by,
    invoice_reference,
    received_at
  ) VALUES (
    v_grn_number,
    p_po_id,
    v_po.destination_location_id,
    v_safe_operator_id,
    COALESCE(NULLIF(trim(COALESCE(p_challan_number, '')), ''), 'DC-SUPPLIER'),
    timezone('utc'::text, now())
  )
  RETURNING id INTO v_grn_id;

  -- 3. Process Each Item & Multi-Location Split Allocation
  FOR v_item IN SELECT * FROM jsonb_to_recordset(p_splits) AS x(
    order_item_id UUID,
    variant_id UUID,
    unit_cost NUMERIC,
    destinations JSONB
  )
  LOOP
    IF v_item.variant_id IS NULL THEN
      RAISE EXCEPTION 'INVALID_VARIANT: variant_id is required on every GRN item';
    END IF;

    FOR v_split IN SELECT * FROM jsonb_to_recordset(COALESCE(v_item.destinations, '[]'::JSONB)) AS s(
      location_id UUID,
      shelf_id UUID,
      qty_accepted INT,
      qty_rejected INT,
      rejection_notes TEXT
    )
    LOOP
      v_qty_accepted := COALESCE(v_split.qty_accepted, 0);
      v_qty_rejected := COALESCE(v_split.qty_rejected, 0);

      IF v_qty_accepted < 0 OR v_qty_rejected < 0 THEN
        RAISE EXCEPTION 'INVALID_QTY: Accepted and rejected quantities must be non-negative';
      END IF;

      IF v_qty_accepted = 0 AND v_qty_rejected = 0 THEN
        CONTINUE;
      END IF;

      SELECT s.id, s.location_id, s.is_active,
             COALESCE(lz.type::TEXT, lz.zone_type::TEXT, 'bulk_storage') AS zone_type
      INTO v_shelf
      FROM public.shelves s
      LEFT JOIN public.location_zones lz ON lz.id = s.zone_id
      WHERE s.id = v_split.shelf_id
        AND s.location_id = v_split.location_id
        AND s.is_active = true
      FOR UPDATE OF s;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Target active shelf % does not exist at location %', v_split.shelf_id, v_split.location_id;
      END IF;

      v_zone_type := v_shelf.zone_type;
      v_is_non_sellable := v_zone_type IN ('quarantine', 'damaged_quarantine', 'courier_transit', 'fitting_room_quarantine');

      INSERT INTO public.goods_receipt_items (
        grn_id,
        variant_id,
        quantity_accepted,
        quantity_rejected,
        qc_status,
        rejection_notes
      ) VALUES (
        v_grn_id,
        v_item.variant_id,
        v_qty_accepted,
        v_qty_rejected,
        CASE
          WHEN v_qty_rejected > 0 AND v_qty_accepted = 0 THEN 'rejected_damaged'::public.qc_status
          ELSE 'accepted'::public.qc_status
        END,
        v_split.rejection_notes
      );

      IF v_qty_accepted > 0 THEN
        IF v_is_non_sellable THEN
          RAISE EXCEPTION 'ZONE_PURITY_VIOLATION: Accepted GRN units cannot be put away into non-sellable zone (%) on shelf %',
            v_zone_type, v_split.shelf_id;
        END IF;

        v_total_accepted := v_total_accepted + v_qty_accepted;

        SELECT id, product_id, COALESCE(cost_price, 0) AS cost_price, COALESCE(stock, 0) AS stock
        INTO v_variant
        FROM public.product_variants
        WHERE id = v_item.variant_id
        FOR UPDATE;

        IF NOT FOUND THEN
          RAISE EXCEPTION 'Variant % not found during GRN putaway', v_item.variant_id;
        END IF;

        SELECT GREATEST(0, COALESCE(SUM(on_hand), 0))::INT INTO v_existing_on_hand
        FROM public.inventory_levels
        WHERE variant_id = v_item.variant_id;

        IF v_existing_on_hand = 0 AND v_variant.stock > 0 THEN
          v_existing_on_hand := v_variant.stock;
        END IF;

        v_incoming_unit_cost := COALESCE(v_item.unit_cost, v_variant.cost_price, 0);

        IF v_total_landed > 0 AND v_total_accepted_pre > 0 THEN
          IF v_total_merch_value > 0 THEN
            v_landed_per_unit := (v_total_landed * (v_incoming_unit_cost / v_total_merch_value));
          ELSE
            v_landed_per_unit := (v_total_landed / v_total_accepted_pre);
          END IF;
        ELSE
          v_landed_per_unit := 0;
        END IF;

        v_effective_unit_cost := v_incoming_unit_cost + v_landed_per_unit;
        v_new_wac := ROUND(
          ((v_existing_on_hand * COALESCE(v_variant.cost_price, 0)) + (v_qty_accepted * v_effective_unit_cost))
          / NULLIF(v_existing_on_hand + v_qty_accepted, 0),
          2
        );

        UPDATE public.product_variants
        SET cost_price = COALESCE(v_new_wac, cost_price),
            updated_at = timezone('utc'::text, now())
        WHERE id = v_item.variant_id;

        INSERT INTO public.shelf_inventory (shelf_id, variant_id, quantity, updated_at)
        VALUES (v_split.shelf_id, v_item.variant_id, v_qty_accepted, timezone('utc'::text, now()))
        ON CONFLICT (shelf_id, variant_id) DO UPDATE
        SET quantity = COALESCE(public.shelf_inventory.quantity, 0) + EXCLUDED.quantity,
            updated_at = timezone('utc'::text, now());

        SELECT COALESCE(on_hand, 0) INTO v_current_loc_on_hand
        FROM public.inventory_levels
        WHERE location_id = v_split.location_id AND variant_id = v_item.variant_id;
        v_current_loc_on_hand := COALESCE(v_current_loc_on_hand, 0);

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
        ) VALUES (
          v_item.variant_id,
          v_split.location_id,
          v_split.shelf_id,
          'inbound_grn'::public.inventory_movement_type,
          v_qty_accepted,
          v_current_loc_on_hand,
          'INBOUND_SPLIT_GRN',
          v_grn_number,
          v_safe_operator_id,
          'Accepted GRN putaway (Effective Cost: ' || ROUND(v_effective_unit_cost, 2) || ', WAC: ' || COALESCE(v_new_wac, 0) || ')'
        );
      END IF;

      IF v_qty_rejected > 0 THEN
        v_total_rejected := v_total_rejected + v_qty_rejected;

        IF v_zone_type IN ('quarantine', 'damaged_quarantine') THEN
          v_qrn_shelf_id := v_split.shelf_id;
        ELSE
          v_qrn_shelf_id := public.resolve_quarantine_shelf_id(v_split.location_id);
        END IF;

        INSERT INTO public.shelf_inventory (shelf_id, variant_id, quantity, updated_at)
        VALUES (v_qrn_shelf_id, v_item.variant_id, v_qty_rejected, timezone('utc'::text, now()))
        ON CONFLICT (shelf_id, variant_id) DO UPDATE
        SET quantity = COALESCE(public.shelf_inventory.quantity, 0) + EXCLUDED.quantity,
            updated_at = timezone('utc'::text, now());

        SELECT COALESCE(on_hand, 0) INTO v_current_loc_on_hand
        FROM public.inventory_levels
        WHERE location_id = v_split.location_id AND variant_id = v_item.variant_id;
        v_current_loc_on_hand := COALESCE(v_current_loc_on_hand, 0);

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
        ) VALUES (
          v_item.variant_id,
          v_split.location_id,
          v_qrn_shelf_id,
          'grn_rejected_quarantine'::public.inventory_movement_type,
          v_qty_rejected,
          v_current_loc_on_hand,
          'INBOUND_SPLIT_GRN_QUARANTINE',
          v_grn_number,
          v_safe_operator_id,
          COALESCE(NULLIF(trim(COALESCE(v_split.rejection_notes, '')), ''), 'QC rejected at dock; routed to quarantine')
        );
      END IF;
    END LOOP;

    IF v_item.order_item_id IS NOT NULL THEN
      UPDATE public.purchase_order_items
      SET quantity_received = quantity_received + (
        SELECT COALESCE(SUM(COALESCE((d->>'qty_accepted')::INT, 0)), 0)
        FROM jsonb_array_elements(COALESCE(v_item.destinations, '[]'::JSONB)) AS d
      )
      WHERE id = v_item.order_item_id;
    ELSE
      UPDATE public.purchase_order_items
      SET quantity_received = quantity_received + (
        SELECT COALESCE(SUM(COALESCE((d->>'qty_accepted')::INT, 0)), 0)
        FROM jsonb_array_elements(COALESCE(v_item.destinations, '[]'::JSONB)) AS d
      )
      WHERE po_id = p_po_id AND variant_id = v_item.variant_id;
    END IF;
  END LOOP;

  -- 4. Update PO Status
  FOR v_item IN
    SELECT quantity_ordered, quantity_received
    FROM public.purchase_order_items
    WHERE po_id = p_po_id
  LOOP
    IF v_item.quantity_received < v_item.quantity_ordered THEN
      v_all_received := FALSE;
    END IF;
  END LOOP;

  UPDATE public.purchase_orders
  SET status = CASE WHEN v_all_received THEN 'received'::public.po_status ELSE 'partially_received'::public.po_status END,
      updated_at = timezone('utc'::text, now())
  WHERE id = p_po_id;

  -- 5. Complete linked ASN if supplied
  IF p_asn_id IS NOT NULL THEN
    UPDATE public.inbound_shipments
    SET asn_status = 'putaway_complete',
        status = 'received',
        freight_cost = GREATEST(0, COALESCE(p_freight_cost, 0)),
        duty_cost = GREATEST(0, COALESCE(p_duty_cost, 0)),
        other_landed_cost = GREATEST(0, COALESCE(p_other_landed_cost, 0)),
        received_by = COALESCE(v_safe_operator_id, received_by),
        received_at = timezone('utc'::text, now()),
        updated_at = timezone('utc'::text, now())
    WHERE id = p_asn_id;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'grn_id', v_grn_id,
    'grn_number', v_grn_number,
    'total_accepted', v_total_accepted,
    'total_rejected', v_total_rejected,
    'total_landed_cost', v_total_landed,
    'asn_id', p_asn_id,
    'po_status', CASE WHEN v_all_received THEN 'received' ELSE 'partially_received' END
  );
END;
$$;


-- 3. Blind Cycle Counting Tables
CREATE TABLE IF NOT EXISTS public.cycle_count_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  count_number TEXT NOT NULL UNIQUE DEFAULT (
    'CC-' || to_char(timezone('utc'::text, now()), 'YYYYMMDD') || '-' || upper(substr(gen_random_uuid()::text, 1, 6))
  ),
  location_id UUID NOT NULL REFERENCES public.locations(id) ON DELETE CASCADE,
  count_type TEXT NOT NULL DEFAULT 'blind_bin' CHECK (
    count_type IN ('blind_bin', 'zone_sweep', 'abc_scheduled', 'discrepancy_recount')
  ),
  zone_filter TEXT,
  blind_mode BOOLEAN NOT NULL DEFAULT true,
  status TEXT NOT NULL DEFAULT 'open' CHECK (
    status IN ('open', 'in_progress', 'pending_approval', 'approved', 'cancelled')
  ),
  notes TEXT,
  created_by UUID REFERENCES public.users(id),
  submitted_by UUID REFERENCES public.users(id),
  submitted_at TIMESTAMPTZ,
  approved_by UUID REFERENCES public.users(id),
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.cycle_count_lines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES public.cycle_count_sessions(id) ON DELETE CASCADE,
  shelf_id UUID NOT NULL REFERENCES public.shelves(id),
  variant_id UUID NOT NULL REFERENCES public.product_variants(id),
  expected_qty INT NOT NULL DEFAULT 0 CHECK (expected_qty >= 0),
  counted_qty INT CHECK (counted_qty IS NULL OR counted_qty >= 0),
  variance_qty INT NOT NULL DEFAULT 0,
  resolution TEXT NOT NULL DEFAULT 'pending' CHECK (
    resolution IN ('pending', 'auto_matched', 'approved_adjust', 'recount_requested', 'rejected')
  ),
  counted_by UUID REFERENCES public.users(id),
  counted_at TIMESTAMPTZ,
  UNIQUE (session_id, shelf_id, variant_id)
);

CREATE INDEX IF NOT EXISTS idx_cycle_count_sessions_loc_status
  ON public.cycle_count_sessions (location_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_cycle_count_lines_session_shelf
  ON public.cycle_count_lines (session_id, shelf_id);

ALTER TABLE public.cycle_count_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cycle_count_lines ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'cycle_count_sessions' AND policyname = 'Staff manage cycle_count_sessions'
  ) THEN
    CREATE POLICY "Staff manage cycle_count_sessions"
      ON public.cycle_count_sessions FOR ALL
      USING (public.check_is_staff())
      WITH CHECK (public.check_is_staff());
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'cycle_count_lines' AND policyname = 'Staff manage cycle_count_lines'
  ) THEN
    CREATE POLICY "Staff manage cycle_count_lines"
      ON public.cycle_count_lines FOR ALL
      USING (public.check_is_staff())
      WITH CHECK (public.check_is_staff());
  END IF;
END $$;


-- 4. Cycle Count RPCs
CREATE OR REPLACE FUNCTION public.create_cycle_count_session(
  p_location_id UUID,
  p_count_type TEXT DEFAULT 'blind_bin',
  p_shelf_ids UUID[] DEFAULT NULL,
  p_zone_filter TEXT DEFAULT NULL,
  p_blind_mode BOOLEAN DEFAULT true,
  p_notes TEXT DEFAULT NULL,
  p_operator_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_safe_operator_id UUID := NULL;
  v_clean_zone TEXT := NULLIF(UPPER(TRIM(COALESCE(p_zone_filter, ''))), '');
  v_session_id UUID := gen_random_uuid();
  v_count_number TEXT;
  v_line_count INT := 0;
BEGIN
  IF NOT (
    current_setting('request.jwt.claim.role', true) = 'service_role'
    OR public.check_is_staff()
  ) THEN
    RAISE EXCEPTION 'Unauthorized: Omnichannel staff credentials required.';
  END IF;

  IF p_count_type NOT IN ('blind_bin', 'zone_sweep', 'abc_scheduled', 'discrepancy_recount') THEN
    RAISE EXCEPTION 'INVALID_COUNT_TYPE: Unsupported count_type "%"', p_count_type;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.locations WHERE id = p_location_id AND is_active = true) THEN
    RAISE EXCEPTION 'LOCATION_NOT_FOUND: Active hub % not found', p_location_id;
  END IF;

  IF p_operator_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.users WHERE id = p_operator_id) THEN
    v_safe_operator_id := p_operator_id;
  END IF;

  v_count_number :=
    'CC-' || to_char(timezone('utc'::text, now()), 'YYYYMMDD') || '-' || upper(substr(v_session_id::text, 1, 6));

  INSERT INTO public.cycle_count_sessions (
    id,
    count_number,
    location_id,
    count_type,
    zone_filter,
    blind_mode,
    status,
    notes,
    created_by
  )
  VALUES (
    v_session_id,
    v_count_number,
    p_location_id,
    p_count_type,
    v_clean_zone,
    COALESCE(p_blind_mode, true),
    'open',
    NULLIF(TRIM(COALESCE(p_notes, '')), ''),
    v_safe_operator_id
  );

  INSERT INTO public.cycle_count_lines (
    session_id,
    shelf_id,
    variant_id,
    expected_qty,
    resolution
  )
  SELECT
    v_session_id,
    s.id,
    si.variant_id,
    GREATEST(0, COALESCE(si.quantity, 0)),
    'pending'
  FROM public.shelf_inventory si
  JOIN public.shelves s ON s.id = si.shelf_id
  LEFT JOIN public.location_zones lz ON lz.id = s.zone_id
  WHERE s.location_id = p_location_id
    AND s.is_active = true
    AND (p_shelf_ids IS NULL OR array_length(p_shelf_ids, 1) IS NULL OR s.id = ANY(p_shelf_ids))
    AND (v_clean_zone IS NULL OR UPPER(COALESCE(lz.code::TEXT, '')) = v_clean_zone);

  GET DIAGNOSTICS v_line_count = ROW_COUNT;

  RETURN jsonb_build_object(
    'success', true,
    'session_id', v_session_id,
    'count_number', v_count_number,
    'blind_mode', COALESCE(p_blind_mode, true),
    'line_count', v_line_count
  );
END;
$$;


CREATE OR REPLACE FUNCTION public.submit_cycle_count_lines(
  p_session_id UUID,
  p_counts JSONB,
  p_operator_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_session RECORD;
  v_safe_operator_id UUID := NULL;
  v_entry RECORD;
  v_existing RECORD;
  v_variance INT;
  v_variance_lines INT := 0;
  v_total_lines INT := 0;
  v_next_status TEXT;
BEGIN
  IF NOT (
    current_setting('request.jwt.claim.role', true) = 'service_role'
    OR public.check_is_staff()
  ) THEN
    RAISE EXCEPTION 'Unauthorized: Omnichannel staff credentials required.';
  END IF;

  IF p_counts IS NULL OR jsonb_typeof(p_counts) <> 'array' OR jsonb_array_length(p_counts) = 0 THEN
    RAISE EXCEPTION 'EMPTY_COUNTS: At least one counted shelf/variant row is required';
  END IF;

  IF p_operator_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.users WHERE id = p_operator_id) THEN
    v_safe_operator_id := p_operator_id;
  END IF;

  SELECT * INTO v_session
  FROM public.cycle_count_sessions
  WHERE id = p_session_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SESSION_NOT_FOUND: Cycle count session % not found', p_session_id;
  END IF;

  IF v_session.status NOT IN ('open', 'in_progress') THEN
    RAISE EXCEPTION 'INVALID_SESSION_STATUS: Session % is % and cannot accept counts',
      p_session_id, v_session.status;
  END IF;

  FOR v_entry IN SELECT * FROM jsonb_to_recordset(p_counts) AS c(
    shelf_id UUID,
    variant_id UUID,
    counted_qty INT
  )
  LOOP
    IF v_entry.shelf_id IS NULL OR v_entry.variant_id IS NULL OR v_entry.counted_qty IS NULL OR v_entry.counted_qty < 0 THEN
      RAISE EXCEPTION 'INVALID_COUNT_LINE: Valid shelf_id, variant_id, and counted_qty >= 0 are required';
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM public.shelves
      WHERE id = v_entry.shelf_id AND location_id = v_session.location_id
    ) THEN
      RAISE EXCEPTION 'SHELF_LOCATION_MISMATCH: Shelf % does not belong to location %',
        v_entry.shelf_id, v_session.location_id;
    END IF;

    SELECT * INTO v_existing
    FROM public.cycle_count_lines
    WHERE session_id = p_session_id
      AND shelf_id = v_entry.shelf_id
      AND variant_id = v_entry.variant_id
    FOR UPDATE;

    IF FOUND THEN
      v_variance := v_entry.counted_qty - v_existing.expected_qty;
      UPDATE public.cycle_count_lines
      SET counted_qty = v_entry.counted_qty,
          variance_qty = v_variance,
          resolution = CASE WHEN v_variance = 0 THEN 'auto_matched' ELSE 'pending' END,
          counted_by = v_safe_operator_id,
          counted_at = timezone('utc'::text, now())
      WHERE id = v_existing.id;
    ELSE
      v_variance := v_entry.counted_qty;
      INSERT INTO public.cycle_count_lines (
        session_id,
        shelf_id,
        variant_id,
        expected_qty,
        counted_qty,
        variance_qty,
        resolution,
        counted_by,
        counted_at
      )
      VALUES (
        p_session_id,
        v_entry.shelf_id,
        v_entry.variant_id,
        0,
        v_entry.counted_qty,
        v_variance,
        CASE WHEN v_variance = 0 THEN 'auto_matched' ELSE 'pending' END,
        v_safe_operator_id,
        timezone('utc'::text, now())
      );
    END IF;
  END LOOP;

  SELECT
    COUNT(*)::INT,
    COUNT(*) FILTER (WHERE variance_qty <> 0)::INT
  INTO v_total_lines, v_variance_lines
  FROM public.cycle_count_lines
  WHERE session_id = p_session_id;

  IF v_variance_lines = 0 THEN
    v_next_status := 'approved';
    UPDATE public.cycle_count_sessions
    SET status = v_next_status,
        submitted_by = v_safe_operator_id,
        submitted_at = timezone('utc'::text, now()),
        approved_by = v_safe_operator_id,
        approved_at = timezone('utc'::text, now())
    WHERE id = p_session_id;
  ELSE
    v_next_status := 'pending_approval';
    UPDATE public.cycle_count_sessions
    SET status = v_next_status,
        submitted_by = v_safe_operator_id,
        submitted_at = timezone('utc'::text, now())
    WHERE id = p_session_id;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'session_id', p_session_id,
    'status', v_next_status,
    'total_lines', v_total_lines,
    'variance_lines', v_variance_lines
  );
END;
$$;


CREATE OR REPLACE FUNCTION public.approve_cycle_count_variance(
  p_session_id UUID,
  p_decisions JSONB DEFAULT NULL,
  p_supervisor_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_session RECORD;
  v_safe_supervisor_id UUID := NULL;
  v_line RECORD;
  v_decision_rec RECORD;
  v_decision TEXT;
  v_curr_qty INT := 0;
  v_new_qty INT := 0;
  v_delta INT := 0;
  v_loc_on_hand INT := 0;
  v_has_recount BOOLEAN := false;
  v_adjusted_lines INT := 0;
  v_recount_lines INT := 0;
  v_next_status TEXT;
BEGIN
  IF NOT (
    current_setting('request.jwt.claim.role', true) = 'service_role'
    OR public.check_is_staff()
  ) THEN
    RAISE EXCEPTION 'Unauthorized: Omnichannel staff credentials required.';
  END IF;

  IF p_supervisor_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.users WHERE id = p_supervisor_id) THEN
    v_safe_supervisor_id := p_supervisor_id;
  END IF;

  SELECT * INTO v_session
  FROM public.cycle_count_sessions
  WHERE id = p_session_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SESSION_NOT_FOUND: Cycle count session % not found', p_session_id;
  END IF;

  IF v_session.status <> 'pending_approval' THEN
    RAISE EXCEPTION 'INVALID_SESSION_STATUS: Session % is % (must be pending_approval)',
      p_session_id, v_session.status;
  END IF;

  FOR v_line IN
    SELECT *
    FROM public.cycle_count_lines
    WHERE session_id = p_session_id
      AND variance_qty <> 0
    FOR UPDATE
  LOOP
    v_decision := 'approve';

    IF p_decisions IS NOT NULL AND jsonb_typeof(p_decisions) = 'array' AND jsonb_array_length(p_decisions) > 0 THEN
      SELECT d.decision INTO v_decision_rec
      FROM jsonb_to_recordset(p_decisions) AS d(
        line_id UUID,
        shelf_id UUID,
        variant_id UUID,
        decision TEXT
      )
      WHERE d.line_id = v_line.id
         OR (d.shelf_id = v_line.shelf_id AND d.variant_id = v_line.variant_id)
      LIMIT 1;

      IF FOUND AND v_decision_rec.decision IS NOT NULL THEN
        v_decision := LOWER(TRIM(v_decision_rec.decision));
      END IF;
    END IF;

    IF v_decision = 'recount' THEN
      v_has_recount := true;
      v_recount_lines := v_recount_lines + 1;

      UPDATE public.cycle_count_lines
      SET counted_qty = NULL,
          variance_qty = 0,
          resolution = 'recount_requested',
          counted_by = NULL,
          counted_at = NULL
      WHERE id = v_line.id;

    ELSIF v_decision = 'reject' THEN
      UPDATE public.cycle_count_lines
      SET resolution = 'rejected'
      WHERE id = v_line.id;

    ELSE
      -- Approve variance & post atomic shelf + cycle_count_adjustment ledger entry
      SELECT COALESCE(quantity, 0) INTO v_curr_qty
      FROM public.shelf_inventory
      WHERE shelf_id = v_line.shelf_id AND variant_id = v_line.variant_id
      FOR UPDATE;
      v_curr_qty := COALESCE(v_curr_qty, 0);

      v_new_qty := GREATEST(0, COALESCE(v_line.counted_qty, v_curr_qty + v_line.variance_qty));
      v_delta := v_new_qty - v_curr_qty;

      IF v_new_qty = 0 THEN
        DELETE FROM public.shelf_inventory
        WHERE shelf_id = v_line.shelf_id AND variant_id = v_line.variant_id;
      ELSE
        INSERT INTO public.shelf_inventory (shelf_id, variant_id, quantity, updated_at)
        VALUES (v_line.shelf_id, v_line.variant_id, v_new_qty, timezone('utc'::text, now()))
        ON CONFLICT (shelf_id, variant_id) DO UPDATE
        SET quantity = v_new_qty,
            updated_at = timezone('utc'::text, now());
      END IF;

      -- Update shelf cycle timestamp
      UPDATE public.shelves
      SET last_cycle_count_at = timezone('utc'::text, now()),
          updated_at = timezone('utc'::text, now())
      WHERE id = v_line.shelf_id;

      IF v_delta <> 0 THEN
        SELECT COALESCE(on_hand, 0) INTO v_loc_on_hand
        FROM public.inventory_levels
        WHERE location_id = v_session.location_id AND variant_id = v_line.variant_id;
        v_loc_on_hand := COALESCE(v_loc_on_hand, 0);

        INSERT INTO public.inventory_ledger (
          variant_id,
          location_id,
          from_shelf_id,
          to_shelf_id,
          movement_type,
          quantity,
          balance_after,
          reference_doc_type,
          reference_doc_id,
          operator_id,
          notes
        ) VALUES (
          v_line.variant_id,
          v_session.location_id,
          CASE WHEN v_delta < 0 THEN v_line.shelf_id ELSE NULL END,
          CASE WHEN v_delta > 0 THEN v_line.shelf_id ELSE NULL END,
          'cycle_count_adjustment'::public.inventory_movement_type,
          v_delta,
          v_loc_on_hand,
          'CYCLE_COUNT',
          v_session.count_number,
          v_safe_supervisor_id,
          'Approved cycle count variance (Expected: ' || v_line.expected_qty || ', Counted: ' || COALESCE(v_line.counted_qty, 0) || ')'
        );
      END IF;

      UPDATE public.cycle_count_lines
      SET resolution = 'approved_adjust'
      WHERE id = v_line.id;

      v_adjusted_lines := v_adjusted_lines + 1;
    END IF;
  END LOOP;

  IF v_has_recount THEN
    v_next_status := 'in_progress';
    UPDATE public.cycle_count_sessions
    SET status = v_next_status
    WHERE id = p_session_id;
  ELSE
    v_next_status := 'approved';
    UPDATE public.cycle_count_sessions
    SET status = v_next_status,
        approved_by = v_safe_supervisor_id,
        approved_at = timezone('utc'::text, now())
    WHERE id = p_session_id;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'session_id', p_session_id,
    'status', v_next_status,
    'adjusted_lines', v_adjusted_lines,
    'recount_lines', v_recount_lines
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.receive_split_grn_and_putaway(UUID, TEXT, UUID, JSONB, NUMERIC, NUMERIC, NUMERIC, UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_cycle_count_session(UUID, TEXT, UUID[], TEXT, BOOLEAN, TEXT, UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.submit_cycle_count_lines(UUID, JSONB, UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.approve_cycle_count_variance(UUID, JSONB, UUID) TO authenticated, service_role;
