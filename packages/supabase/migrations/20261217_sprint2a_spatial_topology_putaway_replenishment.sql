-- ============================================================================
-- SPRINT 2A: Spatial Topology, Directed Putaway & Pick-Face Replenishment
-- ============================================================================
-- 1. Extend public.shelves with aisle/rack/level/bin_code, pick_sequence,
--    bin_role, weight/volume caps, and min/max pick-face thresholds.
-- 2. Directed putaway RPC: public.suggest_putaway_bin(location, variant, qty)
-- 3. Automated pick-face replenishment table & RPCs:
--    - public.replenishment_tasks + partial unique index
--    - public.evaluate_pick_face_replenishment(location, shelf, variant)
--    - Hooks inside confirm_shelf_pick & process_pos_checkout
--    - Atomic public.complete_replenishment_task(task_id, operator_id, actual_qty)
-- ============================================================================

-- 1. Extend public.shelves with full spatial & slotting topology
ALTER TABLE public.shelves
  ADD COLUMN IF NOT EXISTS aisle TEXT,
  ADD COLUMN IF NOT EXISTS rack TEXT,
  ADD COLUMN IF NOT EXISTS level TEXT,
  ADD COLUMN IF NOT EXISTS bin_code TEXT,
  ADD COLUMN IF NOT EXISTS pick_sequence INT NOT NULL DEFAULT 1000,
  ADD COLUMN IF NOT EXISTS bin_role TEXT NOT NULL DEFAULT 'pick_face',
  ADD COLUMN IF NOT EXISTS max_weight_grams INT,
  ADD COLUMN IF NOT EXISTS max_volume_cm3 INT,
  ADD COLUMN IF NOT EXISTS min_pick_face_qty INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS max_pick_face_qty INT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_shelves_bin_role') THEN
    ALTER TABLE public.shelves
      ADD CONSTRAINT chk_shelves_bin_role
      CHECK (bin_role IN ('pick_face', 'bulk_reserve', 'staging', 'quarantine'));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_shelves_max_weight_grams') THEN
    ALTER TABLE public.shelves
      ADD CONSTRAINT chk_shelves_max_weight_grams
      CHECK (max_weight_grams IS NULL OR max_weight_grams > 0);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_shelves_max_volume_cm3') THEN
    ALTER TABLE public.shelves
      ADD CONSTRAINT chk_shelves_max_volume_cm3
      CHECK (max_volume_cm3 IS NULL OR max_volume_cm3 > 0);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_shelves_min_pick_face_qty') THEN
    ALTER TABLE public.shelves
      ADD CONSTRAINT chk_shelves_min_pick_face_qty
      CHECK (min_pick_face_qty >= 0);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_shelves_max_pick_face_qty') THEN
    ALTER TABLE public.shelves
      ADD CONSTRAINT chk_shelves_max_pick_face_qty
      CHECK (max_pick_face_qty IS NULL OR max_pick_face_qty >= min_pick_face_qty);
  END IF;
END $$;

-- Backfill spatial coordinates & bin_role from existing coordinates + location_zones
UPDATE public.shelves s
SET
  aisle = COALESCE(s.aisle, NULLIF(split_part(s.coordinate, '-', 2), '')),
  rack = COALESCE(s.rack, NULLIF(split_part(s.coordinate, '-', 3), '')),
  level = COALESCE(s.level, NULLIF(split_part(s.coordinate, '-', 4), '')),
  bin_code = COALESCE(s.bin_code, NULLIF(split_part(s.coordinate, '-', 5), '')),
  bin_role = CASE
    WHEN COALESCE(lz.type::TEXT, lz.zone_type::TEXT, '') IN ('quarantine', 'damaged_quarantine', 'fitting_room_quarantine')
      THEN 'quarantine'
    WHEN COALESCE(lz.type::TEXT, lz.zone_type::TEXT, '') IN ('bulk_storage', 'backroom_stock')
      THEN 'bulk_reserve'
    WHEN COALESCE(lz.type::TEXT, lz.zone_type::TEXT, '') IN ('receiving_dock', 'packing_bay', 'dispatch_bay')
      THEN 'staging'
    ELSE 'pick_face'
  END
FROM public.location_zones lz
WHERE lz.id = s.zone_id;

CREATE INDEX IF NOT EXISTS idx_shelves_location_role_seq
  ON public.shelves (location_id, bin_role, pick_sequence ASC);


-- 2. Directed Putaway Recommendation RPC
DROP FUNCTION IF EXISTS public.suggest_putaway_bin(UUID, UUID, INT);
CREATE OR REPLACE FUNCTION public.suggest_putaway_bin(
  p_location_id UUID,
  p_variant_id UUID,
  p_quantity INT DEFAULT 1
)
RETURNS TABLE (
  shelf_id UUID,
  coordinate TEXT,
  barcode TEXT,
  zone_code TEXT,
  bin_role TEXT,
  pick_sequence INT,
  available_capacity INT,
  score INT,
  reason TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_category_id UUID;
  v_req_qty INT := GREATEST(COALESCE(p_quantity, 1), 1);
BEGIN
  IF NOT (
    current_setting('request.jwt.claim.role', true) = 'service_role'
    OR public.check_is_staff()
  ) THEN
    RAISE EXCEPTION 'Unauthorized: Omnichannel staff credentials required.';
  END IF;

  SELECT p.category_id INTO v_category_id
  FROM public.product_variants pv
  JOIN public.products p ON p.id = pv.product_id
  WHERE pv.id = p_variant_id;

  RETURN QUERY
  WITH shelf_occupancy AS (
    SELECT
      s.id,
      s.coordinate::TEXT AS coordinate,
      s.barcode::TEXT AS barcode,
      COALESCE(lz.code::TEXT, 'GEN') AS zone_code,
      s.bin_role::TEXT AS bin_role,
      s.pick_sequence,
      s.assigned_category_id,
      COALESCE(lz.type::TEXT, lz.zone_type::TEXT, 'bulk_storage') AS zone_type,
      (COALESCE(s.max_unit_capacity, 999999) - COALESCE(SUM(si.quantity), 0))::INT AS avail_cap,
      BOOL_OR(si.variant_id = p_variant_id AND si.quantity > 0) AS has_variant
    FROM public.shelves s
    LEFT JOIN public.location_zones lz ON lz.id = s.zone_id
    LEFT JOIN public.shelf_inventory si ON si.shelf_id = s.id
    WHERE s.location_id = p_location_id
      AND s.is_active = true
    GROUP BY s.id, s.coordinate, s.barcode, lz.code, s.bin_role, s.pick_sequence,
             s.assigned_category_id, lz.type, lz.zone_type, s.max_unit_capacity
  ),
  scored AS (
    SELECT
      so.id AS shelf_id,
      so.coordinate,
      so.barcode,
      so.zone_code,
      so.bin_role,
      so.pick_sequence,
      so.avail_cap AS available_capacity,
      (
        (CASE WHEN COALESCE(so.has_variant, false) AND so.avail_cap >= v_req_qty THEN 50 ELSE 0 END) +
        (CASE WHEN v_category_id IS NOT NULL AND so.assigned_category_id = v_category_id THEN 30 ELSE 0 END) +
        (CASE WHEN so.bin_role IN ('pick_face', 'bulk_reserve') AND so.avail_cap >= v_req_qty THEN 20 ELSE 0 END)
      )::INT AS score,
      TRIM(BOTH ' + ' FROM CONCAT_WS(
        ' + ',
        CASE WHEN COALESCE(so.has_variant, false) AND so.avail_cap >= v_req_qty THEN 'SKU Co-Location' END,
        CASE WHEN v_category_id IS NOT NULL AND so.assigned_category_id = v_category_id THEN 'Category Affinity' END,
        CASE WHEN so.bin_role IN ('pick_face', 'bulk_reserve') AND so.avail_cap >= v_req_qty
          THEN CASE WHEN so.bin_role = 'pick_face' THEN 'Pick-Face Fit' ELSE 'Bulk Reserve Fit' END
        END
      )) AS reason
    FROM shelf_occupancy so
    WHERE so.bin_role <> 'quarantine'
      AND so.zone_type NOT IN ('quarantine', 'damaged_quarantine', 'fitting_room_quarantine', 'courier_transit')
      AND so.avail_cap >= v_req_qty
  )
  SELECT
    sc.shelf_id,
    sc.coordinate,
    sc.barcode,
    sc.zone_code,
    sc.bin_role,
    sc.pick_sequence,
    sc.available_capacity,
    sc.score,
    CASE WHEN sc.reason = '' THEN 'Available Sellable Bin' ELSE sc.reason END AS reason
  FROM scored sc
  ORDER BY sc.score DESC, sc.pick_sequence ASC, sc.barcode ASC
  LIMIT 10;
END;
$$;


-- 3. Automated Pick-Face Replenishment Tasks Table
CREATE TABLE IF NOT EXISTS public.replenishment_tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  location_id UUID NOT NULL REFERENCES public.locations(id) ON DELETE CASCADE,
  variant_id UUID NOT NULL REFERENCES public.product_variants(id) ON DELETE CASCADE,
  from_shelf_id UUID NOT NULL REFERENCES public.shelves(id),
  to_shelf_id UUID NOT NULL REFERENCES public.shelves(id),
  requested_qty INT NOT NULL CHECK (requested_qty > 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'completed', 'cancelled')),
  triggered_by TEXT NOT NULL DEFAULT 'low_pick_face',
  completed_by UUID REFERENCES public.users(id),
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_replenishment_open_shelf_variant
  ON public.replenishment_tasks (to_shelf_id, variant_id)
  WHERE status IN ('pending', 'in_progress');

CREATE INDEX IF NOT EXISTS idx_replenishment_location_status
  ON public.replenishment_tasks (location_id, status, created_at DESC);

ALTER TABLE public.replenishment_tasks ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'replenishment_tasks' AND policyname = 'Staff manage replenishment tasks'
  ) THEN
    CREATE POLICY "Staff manage replenishment tasks"
      ON public.replenishment_tasks FOR ALL
      USING (public.check_is_staff())
      WITH CHECK (public.check_is_staff());
  END IF;
END $$;


-- 4. Pick-Face Threshold Evaluator
CREATE OR REPLACE FUNCTION public.evaluate_pick_face_replenishment(
  p_location_id UUID,
  p_shelf_id UUID,
  p_variant_id UUID
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_pick_shelf RECORD;
  v_current_pick_qty INT := 0;
  v_pick_total_units INT := 0;
  v_remaining_cap INT := 0;
  v_existing_task_id UUID;
  v_bulk RECORD;
  v_target_qty INT;
  v_needed_qty INT;
  v_new_task_id UUID;
BEGIN
  SELECT
    s.id,
    s.location_id,
    s.bin_role,
    s.min_pick_face_qty,
    s.max_pick_face_qty,
    s.max_unit_capacity,
    COALESCE(lz.type::TEXT, lz.zone_type::TEXT, 'sales_floor') AS zone_type
  INTO v_pick_shelf
  FROM public.shelves s
  LEFT JOIN public.location_zones lz ON lz.id = s.zone_id
  WHERE s.id = p_shelf_id
    AND s.location_id = p_location_id
    AND s.is_active = true;

  IF NOT FOUND OR v_pick_shelf.bin_role <> 'pick_face' THEN
    RETURN NULL;
  END IF;

  IF v_pick_shelf.zone_type IN ('quarantine', 'damaged_quarantine', 'fitting_room_quarantine', 'courier_transit') THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(quantity, 0) INTO v_current_pick_qty
  FROM public.shelf_inventory
  WHERE shelf_id = p_shelf_id AND variant_id = p_variant_id;
  v_current_pick_qty := COALESCE(v_current_pick_qty, 0);

  IF v_current_pick_qty > v_pick_shelf.min_pick_face_qty THEN
    RETURN NULL;
  END IF;

  -- Skip if an open task already exists for (to_shelf_id, variant_id)
  SELECT id INTO v_existing_task_id
  FROM public.replenishment_tasks
  WHERE to_shelf_id = p_shelf_id
    AND variant_id = p_variant_id
    AND status IN ('pending', 'in_progress')
  LIMIT 1;

  IF v_existing_task_id IS NOT NULL THEN
    RETURN v_existing_task_id;
  END IF;

  -- Find best bulk_reserve bin at this location with available units
  SELECT s.id AS from_shelf_id, si.quantity AS bulk_qty
  INTO v_bulk
  FROM public.shelves s
  JOIN public.shelf_inventory si ON si.shelf_id = s.id
  LEFT JOIN public.location_zones lz ON lz.id = s.zone_id
  WHERE s.location_id = p_location_id
    AND s.is_active = true
    AND s.bin_role = 'bulk_reserve'
    AND s.id <> p_shelf_id
    AND si.variant_id = p_variant_id
    AND si.quantity > 0
    AND COALESCE(lz.type::TEXT, lz.zone_type::TEXT, 'bulk_storage') NOT IN ('quarantine', 'damaged_quarantine', 'fitting_room_quarantine', 'courier_transit')
  ORDER BY si.quantity DESC, s.pick_sequence ASC, s.id ASC
  LIMIT 1;

  IF NOT FOUND OR COALESCE(v_bulk.bulk_qty, 0) <= 0 THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(SUM(quantity), 0) INTO v_pick_total_units
  FROM public.shelf_inventory
  WHERE shelf_id = p_shelf_id;

  v_remaining_cap := GREATEST(0, COALESCE(v_pick_shelf.max_unit_capacity, 999999) - COALESCE(v_pick_total_units, 0));
  IF v_remaining_cap <= 0 THEN
    RETURN NULL;
  END IF;

  v_target_qty := COALESCE(
    v_pick_shelf.max_pick_face_qty,
    GREATEST(v_pick_shelf.min_pick_face_qty * 3, 10)
  );
  v_needed_qty := LEAST(
    v_bulk.bulk_qty,
    v_remaining_cap,
    GREATEST(v_target_qty - v_current_pick_qty, 1)
  );

  IF v_needed_qty <= 0 THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.replenishment_tasks (
    location_id,
    variant_id,
    from_shelf_id,
    to_shelf_id,
    requested_qty,
    status,
    triggered_by
  )
  VALUES (
    p_location_id,
    p_variant_id,
    v_bulk.from_shelf_id,
    p_shelf_id,
    v_needed_qty,
    'pending',
    'low_pick_face'
  )
  ON CONFLICT DO NOTHING
  RETURNING id INTO v_new_task_id;

  RETURN COALESCE(v_new_task_id, (
    SELECT id FROM public.replenishment_tasks
    WHERE to_shelf_id = p_shelf_id
      AND variant_id = p_variant_id
      AND status IN ('pending', 'in_progress')
    LIMIT 1
  ));
END;
$$;


-- 5. Complete Replenishment Task Atomic RPC
CREATE OR REPLACE FUNCTION public.complete_replenishment_task(
  p_task_id UUID,
  p_operator_id UUID DEFAULT NULL,
  p_actual_qty INT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_task RECORD;
  v_qty INT;
  v_move_res JSONB;
  v_safe_operator_id UUID := NULL;
BEGIN
  IF NOT (
    current_setting('request.jwt.claim.role', true) = 'service_role'
    OR public.check_is_staff()
  ) THEN
    RAISE EXCEPTION 'Unauthorized: Omnichannel staff credentials required.';
  END IF;

  SELECT * INTO v_task
  FROM public.replenishment_tasks
  WHERE id = p_task_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'REPLENISHMENT_TASK_NOT_FOUND: Task % does not exist', p_task_id;
  END IF;

  IF v_task.status NOT IN ('pending', 'in_progress') THEN
    RAISE EXCEPTION 'INVALID_REPLENISHMENT_STATUS: Task % is already %', p_task_id, v_task.status;
  END IF;

  v_qty := COALESCE(p_actual_qty, v_task.requested_qty);
  IF v_qty IS NULL OR v_qty <= 0 THEN
    RAISE EXCEPTION 'INVALID_QTY: Replenishment quantity must be greater than 0';
  END IF;

  v_move_res := public.move_shelf_stock(
    v_task.location_id,
    v_task.from_shelf_id,
    v_task.to_shelf_id,
    v_task.variant_id,
    v_qty,
    p_operator_id,
    'Pick-face replenishment task ' || v_task.id::TEXT
  );

  IF COALESCE((v_move_res->>'success')::BOOLEAN, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'REPLENISHMENT_MOVE_FAILED: %', COALESCE(v_move_res->>'error', 'Unknown move error');
  END IF;

  IF p_operator_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.users WHERE id = p_operator_id) THEN
    v_safe_operator_id := p_operator_id;
  END IF;

  UPDATE public.replenishment_tasks
  SET status = 'completed',
      completed_by = v_safe_operator_id,
      completed_at = timezone('utc'::text, now())
  WHERE id = p_task_id;

  RETURN jsonb_build_object(
    'success', true,
    'task_id', p_task_id,
    'location_id', v_task.location_id,
    'variant_id', v_task.variant_id,
    'from_shelf_id', v_task.from_shelf_id,
    'to_shelf_id', v_task.to_shelf_id,
    'moved_qty', v_qty,
    'move_result', v_move_res
  );
END;
$$;


-- 6. Hook evaluate_pick_face_replenishment into confirm_shelf_pick & process_pos_checkout
CREATE OR REPLACE FUNCTION public.confirm_shelf_pick(
  p_order_item_id UUID,
  p_scanned_shelf_barcode TEXT,
  p_scanned_variant_barcode TEXT DEFAULT NULL,
  p_operator_id UUID DEFAULT NULL,
  p_tote_id TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_item RECORD;
  v_order RECORD;
  v_variant RECORD;
  v_shelf RECORD;
  v_shelf_qty INT;
  v_remaining_unpicked INT;
  v_clean_shelf TEXT;
  v_balance_after INT := 0;
  v_safe_operator_id UUID := NULL;
  v_replenish_task_id UUID;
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

  SELECT oi.* INTO v_item
  FROM public.order_items oi
  WHERE oi.id = p_order_item_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order item % not found', p_order_item_id;
  END IF;

  IF v_item.picked_from_shelf_id IS NOT NULL THEN
    RAISE EXCEPTION 'Order item % has already been picked from shelf %', p_order_item_id, v_item.picked_from_shelf_id;
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = v_item.order_id
  FOR UPDATE;

  SELECT * INTO v_variant
  FROM public.product_variants
  WHERE id = v_item.variant_id;

  IF p_scanned_variant_barcode IS NOT NULL AND trim(p_scanned_variant_barcode) <> '' THEN
    IF COALESCE(v_variant.barcode, '') <> trim(p_scanned_variant_barcode)
       AND COALESCE(v_variant.sku, '') <> trim(p_scanned_variant_barcode) THEN
      RAISE EXCEPTION 'VARIANT_BARCODE_MISMATCH: Scanned barcode "%" does not match expected variant % (Barcode: %, SKU: %)',
        p_scanned_variant_barcode, v_variant.id, v_variant.barcode, v_variant.sku;
    END IF;
  END IF;

  v_clean_shelf := trim(COALESCE(p_scanned_shelf_barcode, ''));
  SELECT s.* INTO v_shelf
  FROM public.shelves s
  JOIN public.location_zones lz ON lz.id = s.zone_id
  WHERE (
    s.barcode = v_clean_shelf
    OR s.coordinate = v_clean_shelf
    OR s.id::text = v_clean_shelf
  )
    AND s.is_active = true
    AND COALESCE(lz.type::TEXT, lz.zone_type::TEXT, 'bulk_storage') NOT IN ('quarantine', 'damaged_quarantine', 'courier_transit', 'fitting_room_quarantine')
    AND (v_order.fulfillment_location_id IS NULL OR s.location_id = v_order.fulfillment_location_id)
  ORDER BY (s.location_id = v_order.fulfillment_location_id) DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SHELF_NOT_FOUND: Active sellable shelf "%" not found for fulfillment hub', p_scanned_shelf_barcode;
  END IF;

  SELECT quantity INTO v_shelf_qty
  FROM public.shelf_inventory
  WHERE shelf_id = v_shelf.id AND variant_id = v_item.variant_id
  FOR UPDATE;

  IF v_shelf_qty IS NULL OR v_shelf_qty < v_item.quantity THEN
    RAISE EXCEPTION 'INSUFFICIENT_SHELF_STOCK: Shelf % only has % units of variant %, but % requested',
      v_shelf.coordinate, COALESCE(v_shelf_qty, 0), v_item.variant_id, v_item.quantity;
  END IF;

  IF v_shelf_qty = v_item.quantity THEN
    DELETE FROM public.shelf_inventory
    WHERE shelf_id = v_shelf.id AND variant_id = v_item.variant_id;
  ELSE
    UPDATE public.shelf_inventory
    SET quantity = quantity - v_item.quantity,
        updated_at = timezone('utc'::text, now())
    WHERE shelf_id = v_shelf.id AND variant_id = v_item.variant_id;
  END IF;

  UPDATE public.inventory_levels
  SET reserved = GREATEST(0, reserved - v_item.quantity),
      updated_at = timezone('utc'::text, now())
  WHERE location_id = v_shelf.location_id AND variant_id = v_item.variant_id;

  SELECT COALESCE(MAX(on_hand), 0) INTO v_balance_after
  FROM public.inventory_levels
  WHERE location_id = v_shelf.location_id AND variant_id = v_item.variant_id;
  v_balance_after := COALESCE(v_balance_after, 0);

  UPDATE public.order_items
  SET picked_from_shelf_id = v_shelf.id,
      picked_at = timezone('utc'::text, now()),
      picked_by = v_safe_operator_id,
      pick_tote_id = NULLIF(trim(COALESCE(p_tote_id, '')), '')
  WHERE id = p_order_item_id;

  SELECT COUNT(*) INTO v_remaining_unpicked
  FROM public.order_items
  WHERE order_id = v_order.id AND picked_from_shelf_id IS NULL;

  IF v_remaining_unpicked = 0 AND v_order.status = 'pending' THEN
    UPDATE public.orders
    SET status = 'processing',
        fulfillment_location_id = COALESCE(fulfillment_location_id, v_shelf.location_id),
        updated_at = timezone('utc'::text, now())
    WHERE id = v_order.id;
  END IF;

  INSERT INTO public.inventory_ledger (
    variant_id,
    location_id,
    from_shelf_id,
    movement_type,
    quantity,
    balance_after,
    reference_doc_type,
    reference_doc_id,
    operator_id,
    notes
  )
  VALUES (
    v_item.variant_id,
    v_shelf.location_id,
    v_shelf.id,
    'outbound_pick',
    -v_item.quantity,
    v_balance_after,
    'PICK_CONFIRMATION',
    COALESCE(v_order.order_number, v_order.id::text),
    v_safe_operator_id,
    CASE WHEN NULLIF(trim(COALESCE(p_tote_id, '')), '') IS NOT NULL
      THEN 'Picked into ' || trim(p_tote_id)
      ELSE 'Shelf pick confirmed'
    END
  );

  -- Evaluate automated pick-face replenishment
  v_replenish_task_id := public.evaluate_pick_face_replenishment(
    v_shelf.location_id,
    v_shelf.id,
    v_item.variant_id
  );

  RETURN jsonb_build_object(
    'success', true,
    'order_item_id', p_order_item_id,
    'order_id', v_order.id,
    'shelf_id', v_shelf.id,
    'shelf_barcode', v_shelf.barcode,
    'shelf_coordinate', v_shelf.coordinate,
    'tote_id', p_tote_id,
    'order_all_picked', (v_remaining_unpicked = 0),
    'replenishment_task_id', v_replenish_task_id
  );
END;
$$;


CREATE OR REPLACE FUNCTION public.process_pos_checkout(
  p_location_id UUID,
  p_pos_session_id UUID,
  p_cashier_id UUID,
  p_customer_id UUID,
  p_customer_info JSONB,
  p_cart_items JSONB,
  p_payment_method public.pos_payment_method,
  p_payment_details JSONB,
  p_subtotal NUMERIC,
  p_tax_amount NUMERIC,
  p_discount_amount NUMERIC,
  p_total NUMERIC,
  p_is_endless_aisle BOOLEAN DEFAULT false,
  p_shipping_address JSONB DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_order_id UUID;
  v_order_number VARCHAR(50);
  v_invoice_number VARCHAR(50);
  v_order_seq INT;
  v_invoice_seq INT;
  v_lock_rec RECORD;
  v_item RECORD;
  v_shelf_rec RECORD;
  v_available_qty INT;
  v_loc_level RECORD;
  v_loc_state VARCHAR(5);
  v_is_intra_state BOOLEAN := true;
  v_line_tax_rate NUMERIC;
  v_cgst NUMERIC;
  v_sgst NUMERIC;
  v_igst NUMERIC;
  v_loc_on_hand INT := 0;
  v_order_status public.order_status;
  v_safe_cashier_id UUID := NULL;
BEGIN
  IF NOT (
    current_setting('request.jwt.claim.role', true) = 'service_role'
    OR public.check_is_staff()
  ) THEN
    RAISE EXCEPTION 'Unauthorized: Omnichannel staff credentials required.';
  END IF;

  IF p_cart_items IS NULL OR jsonb_array_length(p_cart_items) = 0 THEN
    RAISE EXCEPTION 'EMPTY_POS_CART: At least one cart item is required for checkout';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.pos_sessions
    WHERE id = p_pos_session_id AND is_active = true
  ) THEN
    RAISE EXCEPTION 'POS session % is closed or invalid.', p_pos_session_id;
  END IF;

  IF p_cashier_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.users WHERE id = p_cashier_id) THEN
    v_safe_cashier_id := p_cashier_id;
  END IF;

  SELECT state_code INTO v_loc_state FROM public.locations WHERE id = p_location_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVALID_LOCATION: POS location % does not exist', p_location_id;
  END IF;

  IF p_customer_info->>'gstin' IS NOT NULL AND LENGTH(p_customer_info->>'gstin') >= 2 THEN
    v_is_intra_state := (SUBSTRING(p_customer_info->>'gstin' FROM 1 FOR 2) = v_loc_state);
  END IF;

  FOR v_lock_rec IN
    SELECT DISTINCT x.shelf_id, x.variant_id
    FROM jsonb_to_recordset(p_cart_items) AS x(shelf_id UUID, variant_id UUID)
    ORDER BY x.shelf_id ASC, x.variant_id ASC
  LOOP
    PERFORM 1
    FROM public.shelf_inventory si
    WHERE si.shelf_id = v_lock_rec.shelf_id
      AND si.variant_id = v_lock_rec.variant_id
    FOR UPDATE;

    PERFORM 1
    FROM public.inventory_levels il
    WHERE il.location_id = p_location_id
      AND il.variant_id = v_lock_rec.variant_id
    FOR UPDATE;
  END LOOP;

  v_order_seq := nextval('public.seq_pos_order_number');
  v_invoice_seq := nextval('public.seq_pos_invoice_number');
  v_order_number := 'POS-' || TO_CHAR(now(), 'YYYYMMDD') || '-' || LPAD(v_order_seq::TEXT, 5, '0');
  v_invoice_number := 'INV-POS-' || TO_CHAR(now(), 'YYYYMMDD') || '-' || LPAD(v_invoice_seq::TEXT, 5, '0');

  v_order_status := CASE WHEN p_is_endless_aisle THEN 'processing'::public.order_status ELSE 'delivered'::public.order_status END;

  INSERT INTO public.orders (
    order_number, user_id, status, delivery_mode,
    source_location_id, fulfillment_location_id, pos_session_id,
    is_pos_order, is_endless_aisle, total, tax_amount,
    invoice_number, tracking_barcode, pos_payment_method, pos_payment_details,
    billing_address_json, shipping_address_json
  ) VALUES (
    v_order_number, COALESCE(p_customer_id, v_safe_cashier_id), v_order_status, 'direct',
    p_location_id, p_location_id, p_pos_session_id,
    true, p_is_endless_aisle, p_total, p_tax_amount,
    v_invoice_number, 'POS-BAR-' || SUBSTRING(v_order_number FROM 5), p_payment_method, p_payment_details,
    p_customer_info, COALESCE(p_shipping_address, p_customer_info)
  )
  RETURNING id INTO v_order_id;

  FOR v_item IN SELECT * FROM jsonb_to_recordset(p_cart_items) AS x(
    variant_id UUID,
    shelf_id UUID,
    quantity INT,
    unit_price NUMERIC,
    discount NUMERIC,
    hsn_code VARCHAR(10)
  )
  LOOP
    IF v_item.quantity IS NULL OR v_item.quantity <= 0 THEN
      RAISE EXCEPTION 'INVALID_QTY: Cart item quantity must be greater than 0';
    END IF;

    SELECT s.id, COALESCE(lz.type::TEXT, lz.zone_type::TEXT, 'bulk_storage') AS zone_type
    INTO v_shelf_rec
    FROM public.shelves s
    LEFT JOIN public.location_zones lz ON lz.id = s.zone_id
    WHERE s.id = v_item.shelf_id
      AND s.location_id = p_location_id
      AND s.is_active = true;

    IF NOT FOUND OR v_shelf_rec.zone_type IN ('quarantine', 'damaged_quarantine', 'courier_transit', 'fitting_room_quarantine') THEN
      RAISE EXCEPTION 'INVALID_POS_SHELF: Shelf % is not an active sellable shelf at location %',
        v_item.shelf_id, p_location_id;
    END IF;

    SELECT COALESCE(quantity, 0) INTO v_available_qty
    FROM public.shelf_inventory
    WHERE shelf_id = v_item.shelf_id AND variant_id = v_item.variant_id;

    IF v_available_qty IS NULL OR v_available_qty < v_item.quantity THEN
      RAISE EXCEPTION 'INSUFFICIENT_SHELF_STOCK: Insufficient stock on shelf % for variant %. Requested: %, Available: %',
        v_item.shelf_id, v_item.variant_id, v_item.quantity, COALESCE(v_available_qty, 0);
    END IF;

    SELECT COALESCE(on_hand, 0) AS on_hand, COALESCE(reserved, 0) AS reserved
    INTO v_loc_level
    FROM public.inventory_levels
    WHERE location_id = p_location_id AND variant_id = v_item.variant_id;

    IF (COALESCE(v_loc_level.on_hand, 0) - COALESCE(v_loc_level.reserved, 0)) < v_item.quantity THEN
      RAISE EXCEPTION 'INSUFFICIENT_AVAILABLE_STOCK: Variant % has % unreserved units at location %, requested %',
        v_item.variant_id, GREATEST(0, COALESCE(v_loc_level.on_hand, 0) - COALESCE(v_loc_level.reserved, 0)),
        p_location_id, v_item.quantity;
    END IF;

    SELECT tax_rate_percent INTO v_line_tax_rate
    FROM public.product_variants
    WHERE id = v_item.variant_id;
    v_line_tax_rate := COALESCE(v_line_tax_rate, 12.00);

    IF v_is_intra_state THEN
      v_cgst := ROUND(((v_item.unit_price * v_item.quantity - COALESCE(v_item.discount, 0)) * (v_line_tax_rate / 200)), 2);
      v_sgst := v_cgst;
      v_igst := 0.00;
    ELSE
      v_cgst := 0.00;
      v_sgst := 0.00;
      v_igst := ROUND(((v_item.unit_price * v_item.quantity - COALESCE(v_item.discount, 0)) * (v_line_tax_rate / 100)), 2);
    END IF;

    INSERT INTO public.order_items (
      order_id, product_id, variant_id, quantity, unit_price, size, is_kept,
      try_on_decision, picked_from_shelf_id, hsn_code,
      cgst_rate, cgst_amount, sgst_rate, sgst_amount, igst_rate, igst_amount
    )
    SELECT
      v_order_id, pv.product_id, v_item.variant_id, v_item.quantity, v_item.unit_price, pv.size, true,
      'kept', v_item.shelf_id, COALESCE(v_item.hsn_code, pv.hsn_code),
      CASE WHEN v_is_intra_state THEN v_line_tax_rate / 2 ELSE 0 END, v_cgst,
      CASE WHEN v_is_intra_state THEN v_line_tax_rate / 2 ELSE 0 END, v_sgst,
      CASE WHEN NOT v_is_intra_state THEN v_line_tax_rate ELSE 0 END, v_igst
    FROM public.product_variants pv
    WHERE pv.id = v_item.variant_id;

    IF v_available_qty = v_item.quantity THEN
      DELETE FROM public.shelf_inventory
      WHERE shelf_id = v_item.shelf_id AND variant_id = v_item.variant_id;
    ELSE
      UPDATE public.shelf_inventory
      SET quantity = quantity - v_item.quantity,
          updated_at = timezone('utc'::text, now())
      WHERE shelf_id = v_item.shelf_id AND variant_id = v_item.variant_id;
    END IF;

    SELECT COALESCE(on_hand, 0) INTO v_loc_on_hand
    FROM public.inventory_levels
    WHERE location_id = p_location_id AND variant_id = v_item.variant_id;
    v_loc_on_hand := COALESCE(v_loc_on_hand, 0);

    INSERT INTO public.inventory_ledger (
      variant_id, location_id, from_shelf_id, movement_type,
      quantity, balance_after, reference_doc_type, reference_doc_id, operator_id
    ) VALUES (
      v_item.variant_id, p_location_id, v_item.shelf_id, 'pos_sale',
      -v_item.quantity, v_loc_on_hand, 'POS', v_order_number, v_safe_cashier_id
    );

    -- Evaluate automated pick-face replenishment
    PERFORM public.evaluate_pick_face_replenishment(p_location_id, v_item.shelf_id, v_item.variant_id);
  END LOOP;

  RETURN jsonb_build_object(
    'success', true,
    'order_id', v_order_id,
    'order_number', v_order_number,
    'invoice_number', v_invoice_number,
    'is_endless_aisle', p_is_endless_aisle,
    'total', p_total
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.suggest_putaway_bin(UUID, UUID, INT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.evaluate_pick_face_replenishment(UUID, UUID, UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.complete_replenishment_task(UUID, UUID, INT) TO authenticated, service_role;
