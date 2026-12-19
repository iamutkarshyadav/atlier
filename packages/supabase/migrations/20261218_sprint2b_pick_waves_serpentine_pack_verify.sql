-- ============================================================================
-- SPRINT 2B: Wave / Batch / Cluster / Zone Picking, Serpentine Walk Routing,
--            Bolt 45m SLA Waves & Scan-to-Verify Packing
-- ============================================================================
-- 1. public.pick_waves + public.pick_tasks + active-order-item unique guard
-- 2. public.orders fulfillment telemetry columns (packed_at/by, dispatched_at/by, carrier_tracking_url)
-- 3. public.create_pick_wave(...)
-- 4. public.confirm_wave_pick_task(...)
-- 5. public.verify_and_pack_order(...)
-- ============================================================================

-- 1. Pick Waves & Pick Tasks Tables
CREATE TABLE IF NOT EXISTS public.pick_waves (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  wave_number TEXT NOT NULL UNIQUE DEFAULT (
    'WAVE-' || to_char(timezone('utc'::text, now()), 'YYYYMMDD') || '-' || upper(substr(gen_random_uuid()::text, 1, 6))
  ),
  location_id UUID NOT NULL REFERENCES public.locations(id) ON DELETE CASCADE,
  wave_type TEXT NOT NULL DEFAULT 'batch' CHECK (wave_type IN ('bolt_sla', 'batch', 'cluster', 'zone')),
  zone_filter TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'completed', 'cancelled')),
  assigned_operator_id UUID REFERENCES public.users(id),
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.pick_tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  wave_id UUID NOT NULL REFERENCES public.pick_waves(id) ON DELETE CASCADE,
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  order_item_id UUID NOT NULL REFERENCES public.order_items(id) ON DELETE CASCADE,
  variant_id UUID NOT NULL REFERENCES public.product_variants(id),
  from_shelf_id UUID NOT NULL REFERENCES public.shelves(id),
  pick_sequence INT NOT NULL DEFAULT 1000,
  quantity_required INT NOT NULL CHECK (quantity_required > 0),
  quantity_picked INT NOT NULL DEFAULT 0 CHECK (quantity_picked >= 0 AND quantity_picked <= quantity_required),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'picked', 'short_picked', 'cancelled')),
  picked_by UUID REFERENCES public.users(id),
  picked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_pick_tasks_active_order_item
  ON public.pick_tasks (order_item_id)
  WHERE status IN ('pending', 'picked');

CREATE INDEX IF NOT EXISTS idx_pick_tasks_wave_seq_status
  ON public.pick_tasks (wave_id, pick_sequence ASC, status);

CREATE INDEX IF NOT EXISTS idx_pick_waves_location_status_created
  ON public.pick_waves (location_id, status, created_at DESC);

ALTER TABLE public.pick_waves ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pick_tasks ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'pick_waves' AND policyname = 'Staff manage pick_waves'
  ) THEN
    CREATE POLICY "Staff manage pick_waves"
      ON public.pick_waves FOR ALL
      USING (public.check_is_staff())
      WITH CHECK (public.check_is_staff());
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'pick_tasks' AND policyname = 'Staff manage pick_tasks'
  ) THEN
    CREATE POLICY "Staff manage pick_tasks"
      ON public.pick_tasks FOR ALL
      USING (public.check_is_staff())
      WITH CHECK (public.check_is_staff());
  END IF;
END $$;


-- 2. Order Fulfillment Telemetry Columns
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS packed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS packed_by UUID REFERENCES public.users(id),
  ADD COLUMN IF NOT EXISTS dispatched_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS dispatched_by UUID REFERENCES public.users(id),
  ADD COLUMN IF NOT EXISTS carrier_tracking_url TEXT;


-- 3. Create Pick Wave RPC
CREATE OR REPLACE FUNCTION public.create_pick_wave(
  p_location_id UUID,
  p_wave_type TEXT DEFAULT 'batch',
  p_order_ids UUID[] DEFAULT NULL,
  p_zone_filter TEXT DEFAULT NULL,
  p_max_orders INT DEFAULT 15,
  p_operator_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_safe_operator_id UUID := NULL;
  v_is_default_wh BOOLEAN := false;
  v_clean_zone TEXT := NULLIF(UPPER(TRIM(COALESCE(p_zone_filter, ''))), '');
  v_max_orders INT := GREATEST(COALESCE(p_max_orders, 15), 1);
  v_wave_id UUID := gen_random_uuid();
  v_wave_number TEXT;
  v_order_rec RECORD;
  v_item_rec RECORD;
  v_bin_rec RECORD;
  v_task_count INT := 0;
  v_total_units INT := 0;
  v_order_count INT := 0;
  v_order_has_tasks BOOLEAN;
BEGIN
  IF NOT (
    current_setting('request.jwt.claim.role', true) = 'service_role'
    OR public.check_is_staff()
  ) THEN
    RAISE EXCEPTION 'Unauthorized: Omnichannel staff credentials required.';
  END IF;

  IF p_wave_type NOT IN ('bolt_sla', 'batch', 'cluster', 'zone') THEN
    RAISE EXCEPTION 'INVALID_WAVE_TYPE: Unsupported wave type "%"', p_wave_type;
  END IF;

  IF p_operator_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.users WHERE id = p_operator_id) THEN
    v_safe_operator_id := p_operator_id;
  END IF;

  -- Verify target location exists and check whether it serves as a default warehouse hub
  SELECT (l.type::TEXT = 'warehouse') INTO v_is_default_wh
  FROM public.locations l
  WHERE l.id = p_location_id AND l.is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'LOCATION_NOT_FOUND: Active hub % not found', p_location_id;
  END IF;

  v_wave_number :=
    'WAVE-' || to_char(timezone('utc'::text, now()), 'YYYYMMDD') || '-' || upper(substr(v_wave_id::text, 1, 6));

  INSERT INTO public.pick_waves (
    id,
    wave_number,
    location_id,
    wave_type,
    zone_filter,
    status,
    assigned_operator_id
  )
  VALUES (
    v_wave_id,
    v_wave_number,
    p_location_id,
    p_wave_type,
    v_clean_zone,
    'open',
    v_safe_operator_id
  );

  -- Iterate prioritized eligible orders up to v_max_orders
  FOR v_order_rec IN
    SELECT o.id, o.delivery_mode, o.try_on_window_start, o.created_at
    FROM public.orders o
    WHERE COALESCE(o.is_pos_order, false) = false
      AND o.status::TEXT IN ('pending', 'confirmed', 'processing')
      AND (
        COALESCE(o.fulfillment_location_id, o.source_location_id) = p_location_id
        OR (
          o.fulfillment_location_id IS NULL
          AND o.source_location_id IS NULL
          AND v_is_default_wh = true
        )
      )
      AND (p_order_ids IS NULL OR array_length(p_order_ids, 1) IS NULL OR o.id = ANY(p_order_ids))
      AND (p_wave_type <> 'bolt_sla' OR o.delivery_mode::TEXT = 'try_on')
      AND EXISTS (
        SELECT 1
        FROM public.order_items oi
        WHERE oi.order_id = o.id
          AND oi.picked_from_shelf_id IS NULL
          AND oi.variant_id IS NOT NULL
          AND NOT EXISTS (
            SELECT 1
            FROM public.pick_tasks pt
            WHERE pt.order_item_id = oi.id
              AND pt.status IN ('pending', 'picked')
          )
      )
    ORDER BY
      (CASE WHEN o.delivery_mode::TEXT = 'try_on' THEN 0 ELSE 1 END) ASC,
      o.try_on_window_start ASC NULLS LAST,
      o.created_at ASC
  LOOP
    EXIT WHEN v_order_count >= v_max_orders;
    v_order_has_tasks := false;

    FOR v_item_rec IN
      SELECT oi.id, oi.variant_id, oi.quantity
      FROM public.order_items oi
      WHERE oi.order_id = v_order_rec.id
        AND oi.picked_from_shelf_id IS NULL
        AND oi.variant_id IS NOT NULL
        AND NOT EXISTS (
          SELECT 1
          FROM public.pick_tasks pt
          WHERE pt.order_item_id = oi.id
            AND pt.status IN ('pending', 'picked')
        )
      ORDER BY oi.created_at ASC, oi.id ASC
    LOOP
      -- Resolve best active sellable bin at p_location_id with remaining stock after pending wave tasks
      SELECT
        s.id AS shelf_id,
        COALESCE(s.pick_sequence, 1000) AS pick_sequence
      INTO v_bin_rec
      FROM public.shelf_inventory si
      JOIN public.shelves s ON s.id = si.shelf_id
      JOIN public.location_zones lz ON lz.id = s.zone_id
      WHERE si.variant_id = v_item_rec.variant_id
        AND s.location_id = p_location_id
        AND s.is_active = true
        AND s.bin_role <> 'quarantine'
        AND COALESCE(lz.type::TEXT, lz.zone_type::TEXT, 'bulk_storage') NOT IN (
          'quarantine', 'damaged_quarantine', 'courier_transit', 'fitting_room_quarantine'
        )
        AND (
          p_wave_type <> 'zone'
          OR v_clean_zone IS NULL
          OR UPPER(COALESCE(lz.code::TEXT, '')) = v_clean_zone
        )
        AND (
          si.quantity - COALESCE((
            SELECT SUM(pt2.quantity_required - pt2.quantity_picked)
            FROM public.pick_tasks pt2
            WHERE pt2.from_shelf_id = s.id
              AND pt2.variant_id = v_item_rec.variant_id
              AND pt2.status = 'pending'
          ), 0)
        ) >= v_item_rec.quantity
      ORDER BY
        (CASE
          WHEN s.bin_role = 'pick_face' THEN 0
          WHEN s.bin_role = 'bulk_reserve' THEN 1
          ELSE 2
        END) ASC,
        COALESCE(s.pick_sequence, 1000) ASC,
        s.coordinate ASC
      LIMIT 1;

      IF FOUND THEN
        INSERT INTO public.pick_tasks (
          wave_id,
          order_id,
          order_item_id,
          variant_id,
          from_shelf_id,
          pick_sequence,
          quantity_required,
          status
        )
        VALUES (
          v_wave_id,
          v_order_rec.id,
          v_item_rec.id,
          v_item_rec.variant_id,
          v_bin_rec.shelf_id,
          v_bin_rec.pick_sequence,
          v_item_rec.quantity,
          'pending'
        );

        v_task_count := v_task_count + 1;
        v_total_units := v_total_units + v_item_rec.quantity;
        v_order_has_tasks := true;
      END IF;
    END LOOP;

    IF v_order_has_tasks THEN
      v_order_count := v_order_count + 1;
    END IF;
  END LOOP;

  IF v_task_count = 0 THEN
    RAISE EXCEPTION 'NO_PICKABLE_TASKS: No eligible unpicked order items with sellable bin inventory matched wave criteria (%).',
      p_wave_type;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'wave_id', v_wave_id,
    'wave_number', v_wave_number,
    'wave_type', p_wave_type,
    'zone_filter', v_clean_zone,
    'order_count', v_order_count,
    'task_count', v_task_count,
    'total_units', v_total_units
  );
END;
$$;


-- 4. Scan-Validated Wave Pick RPC
CREATE OR REPLACE FUNCTION public.confirm_wave_pick_task(
  p_pick_task_id UUID,
  p_scanned_bin_barcode TEXT DEFAULT NULL,
  p_scanned_item_barcode TEXT DEFAULT NULL,
  p_operator_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_task RECORD;
  v_wave RECORD;
  v_shelf RECORD;
  v_variant RECORD;
  v_safe_operator_id UUID := NULL;
  v_clean_bin TEXT := NULLIF(UPPER(TRIM(COALESCE(p_scanned_bin_barcode, ''))), '');
  v_clean_item TEXT := NULLIF(UPPER(TRIM(COALESCE(p_scanned_item_barcode, ''))), '');
  v_pick_res JSONB;
  v_remaining_tasks INT := 0;
  v_next_wave_status TEXT;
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

  SELECT * INTO v_task
  FROM public.pick_tasks
  WHERE id = p_pick_task_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PICK_TASK_NOT_FOUND: Pick task % does not exist', p_pick_task_id;
  END IF;

  SELECT * INTO v_wave
  FROM public.pick_waves
  WHERE id = v_task.wave_id
  FOR UPDATE;

  IF v_task.status = 'picked' THEN
    RAISE EXCEPTION 'ALREADY_PICKED: Pick task % has already been picked', p_pick_task_id;
  END IF;

  IF v_task.status <> 'pending' THEN
    RAISE EXCEPTION 'INVALID_PICK_TASK_STATUS: Pick task % is %', p_pick_task_id, v_task.status;
  END IF;

  SELECT * INTO v_shelf
  FROM public.shelves
  WHERE id = v_task.from_shelf_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SHELF_NOT_FOUND: Source shelf % does not exist', v_task.from_shelf_id;
  END IF;

  IF v_clean_bin IS NOT NULL THEN
    IF v_clean_bin <> UPPER(COALESCE(v_shelf.barcode, ''))
       AND v_clean_bin <> UPPER(COALESCE(v_shelf.coordinate, '')) THEN
      RAISE EXCEPTION 'BIN_MISMATCH: Scanned bin "%" does not match target bin "%" (%)',
        p_scanned_bin_barcode, v_shelf.coordinate, v_shelf.barcode;
    END IF;
  END IF;

  SELECT * INTO v_variant
  FROM public.product_variants
  WHERE id = v_task.variant_id;

  IF v_clean_item IS NOT NULL THEN
    IF v_clean_item <> UPPER(COALESCE(v_variant.barcode, ''))
       AND v_clean_item <> UPPER(COALESCE(v_variant.sku, '')) THEN
      RAISE EXCEPTION 'SKU_MISMATCH: Scanned garment "%" does not match expected SKU "%" (Barcode: %)',
        p_scanned_item_barcode, v_variant.sku, COALESCE(v_variant.barcode, 'N/A');
    END IF;
  END IF;

  -- Execute atomic shelf deduction, ledger logging, order item marking & replenishment check
  v_pick_res := public.confirm_shelf_pick(
    v_task.order_item_id,
    v_shelf.id::TEXT,
    NULL,
    v_safe_operator_id,
    v_wave.wave_number
  );

  UPDATE public.pick_tasks
  SET status = 'picked',
      quantity_picked = quantity_required,
      picked_by = v_safe_operator_id,
      picked_at = timezone('utc'::text, now())
  WHERE id = p_pick_task_id;

  SELECT COUNT(*) INTO v_remaining_tasks
  FROM public.pick_tasks
  WHERE wave_id = v_task.wave_id
    AND status = 'pending';

  v_next_wave_status := CASE WHEN v_remaining_tasks = 0 THEN 'completed' ELSE 'in_progress' END;

  UPDATE public.pick_waves
  SET started_at = COALESCE(started_at, timezone('utc'::text, now())),
      status = v_next_wave_status,
      completed_at = CASE WHEN v_remaining_tasks = 0 THEN timezone('utc'::text, now()) ELSE NULL END
  WHERE id = v_task.wave_id;

  RETURN jsonb_build_object(
    'success', true,
    'pick_task_id', p_pick_task_id,
    'wave_id', v_task.wave_id,
    'wave_number', v_wave.wave_number,
    'wave_status', v_next_wave_status,
    'remaining_tasks', v_remaining_tasks,
    'shelf_coordinate', v_shelf.coordinate,
    'sku', v_variant.sku,
    'pick_result', v_pick_res
  );
END;
$$;


-- 5. Scan-to-Verify Packing & Dispatch RPC
CREATE OR REPLACE FUNCTION public.verify_and_pack_order(
  p_order_id UUID,
  p_carrier TEXT,
  p_awb TEXT,
  p_weight_grams INT DEFAULT NULL,
  p_dimensions TEXT DEFAULT NULL,
  p_tracking_url TEXT DEFAULT NULL,
  p_operator_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_order RECORD;
  v_updated RECORD;
  v_unpicked_count INT := 0;
  v_safe_operator_id UUID := NULL;
  v_clean_awb TEXT := NULLIF(UPPER(TRIM(COALESCE(p_awb, ''))), '');
  v_clean_carrier TEXT := NULLIF(TRIM(COALESCE(p_carrier, '')), '');
  v_clean_dims TEXT := NULLIF(TRIM(COALESCE(p_dimensions, '')), '');
  v_clean_url TEXT := NULLIF(TRIM(COALESCE(p_tracking_url, '')), '');
  v_weight_kg NUMERIC;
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

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND: Order % does not exist', p_order_id;
  END IF;

  IF v_order.status::TEXT IN ('cancelled', 'delivered') THEN
    RAISE EXCEPTION 'INVALID_ORDER_STATUS: Cannot pack/dispatch order % while status is %',
      p_order_id, v_order.status;
  END IF;

  SELECT COUNT(*) INTO v_unpicked_count
  FROM public.order_items
  WHERE order_id = p_order_id
    AND picked_from_shelf_id IS NULL;

  IF v_unpicked_count > 0 THEN
    RAISE EXCEPTION 'UNPICKED_ITEMS: Cannot pack/dispatch order % with % unpicked item(s)',
      p_order_id, v_unpicked_count;
  END IF;

  IF p_weight_grams IS NOT NULL AND p_weight_grams > 0 THEN
    v_weight_kg := ROUND((p_weight_grams::NUMERIC / 1000.0), 3);
  ELSE
    v_weight_kg := v_order.package_weight_kg;
  END IF;

  UPDATE public.orders
  SET status = 'out_for_delivery',
      carrier_name = COALESCE(v_clean_carrier, carrier_name),
      awb_code = COALESCE(v_clean_awb, awb_code),
      tracking_barcode = COALESCE(v_clean_awb, tracking_barcode),
      package_weight_kg = v_weight_kg,
      package_dimensions = COALESCE(v_clean_dims, package_dimensions),
      carrier_tracking_url = COALESCE(v_clean_url, carrier_tracking_url),
      packed_at = COALESCE(packed_at, timezone('utc'::text, now())),
      packed_by = COALESCE(packed_by, v_safe_operator_id),
      dispatched_at = timezone('utc'::text, now()),
      dispatched_by = v_safe_operator_id,
      updated_at = timezone('utc'::text, now())
  WHERE id = p_order_id
  RETURNING * INTO v_updated;

  RETURN to_jsonb(v_updated);
END;
$$;

GRANT EXECUTE ON FUNCTION public.create_pick_wave(UUID, TEXT, UUID[], TEXT, INT, UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.confirm_wave_pick_task(UUID, TEXT, TEXT, UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.verify_and_pack_order(UUID, TEXT, TEXT, INT, TEXT, TEXT, UUID) TO authenticated, service_role;
