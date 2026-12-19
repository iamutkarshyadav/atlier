-- ============================================================================
-- Sprint 2B Verification Script (Rollback-Safe)
-- Tests:
--   1. create_pick_wave prioritizes Bolt 45m SLA orders & orders tasks by pick_sequence ASC
--   2. verify_and_pack_order rejects orders with unpicked items (UNPICKED_ITEMS)
--   3. confirm_wave_pick_task rejects bin/SKU mismatch, confirms valid scan,
--      auto-completes the wave, allows verify_and_pack_order to succeed, and
--      maintains sellable_shelf == inventory_levels.on_hand & shelf == ledger parity
-- ============================================================================
BEGIN;

SET LOCAL request.jwt.claim.role = 'service_role';

DO $$
DECLARE
  v_loc_id UUID := gen_random_uuid();
  v_zone_flr UUID := gen_random_uuid();
  v_user_id UUID := gen_random_uuid();
  v_prod_id UUID := gen_random_uuid();
  v_var_a UUID := gen_random_uuid();
  v_var_b UUID := gen_random_uuid();

  v_shelf_seq10 UUID := gen_random_uuid();
  v_shelf_seq30 UUID := gen_random_uuid();

  v_order_bolt UUID := gen_random_uuid();
  v_order_std UUID := gen_random_uuid();
  v_oi_bolt_a UUID := gen_random_uuid();
  v_oi_bolt_b UUID := gen_random_uuid();
  v_oi_std_a UUID := gen_random_uuid();

  v_wave_res JSONB;
  v_wave_id UUID;
  v_task_seqs INT[];
  v_first_task_id UUID;
  v_second_task_id UUID;
  v_err TEXT;
  v_pick_res JSONB;
  v_pack_res JSONB;

  v_sellable_sum INT;
  v_on_hand INT;
  v_all_shelf_sum INT;
  v_ledger_sum INT;
BEGIN
  -- 1. Seed fixtures
  INSERT INTO auth.users (id, email)
  VALUES (v_user_id, 'verify-2b-' || v_user_id::TEXT || '@atelier.test')
  ON CONFLICT DO NOTHING;

  INSERT INTO public.users (id, role, name, email)
  VALUES (v_user_id, 'warehouse_manager', 'Sprint 2B Verifier', 'verify-2b@atelier.test');

  INSERT INTO public.locations (id, code, name, type, gstin, state_code, address_line1, city, state, pincode, phone)
  VALUES (v_loc_id, 'V2B-' || SUBSTRING(v_loc_id::TEXT FROM 1 FOR 4), 'Verify Hub 2B', 'warehouse', '29AAAAA0000A1Z5', '29', 'Test St', 'Bengaluru', 'Karnataka', '560001', '+918000000000');

  INSERT INTO public.location_zones (id, location_id, code, name, type)
  VALUES (v_zone_flr, v_loc_id, 'FLR', 'Pick Face', 'sales_floor');

  INSERT INTO public.products (id, title, price)
  VALUES (v_prod_id, 'Verify Trench 2B', 14900);

  INSERT INTO public.product_variants (id, product_id, sku, barcode, size, stock) VALUES
    (v_var_a, v_prod_id, 'SKU-2B-A', 'BC-2B-A', 'M', 0),
    (v_var_b, v_prod_id, 'SKU-2B-B', 'BC-2B-B', 'L', 0);

  INSERT INTO public.shelves (
    id, location_id, zone_id, coordinate, barcode, max_unit_capacity, pick_sequence, bin_role
  ) VALUES
    (v_shelf_seq10, v_loc_id, v_zone_flr, 'FLR-A-01-01', 'BIN-2B-10', 50, 10, 'pick_face'),
    (v_shelf_seq30, v_loc_id, v_zone_flr, 'FLR-A-03-01', 'BIN-2B-30', 50, 30, 'pick_face');

  -- Stock both bins & log opening ledger
  INSERT INTO public.shelf_inventory (shelf_id, variant_id, quantity) VALUES
    (v_shelf_seq30, v_var_a, 5),
    (v_shelf_seq10, v_var_b, 5);

  INSERT INTO public.inventory_ledger (
    variant_id, location_id, to_shelf_id, movement_type, quantity, balance_after, reference_doc_type, reference_doc_id, operator_id
  ) VALUES
    (v_var_a, v_loc_id, v_shelf_seq30, 'inbound_grn', 5, 5, 'VERIFY_2B', 'OPEN-A', v_user_id),
    (v_var_b, v_loc_id, v_shelf_seq10, 'inbound_grn', 5, 5, 'VERIFY_2B', 'OPEN-B', v_user_id);

  UPDATE public.inventory_levels
  SET reserved = 2
  WHERE location_id = v_loc_id AND variant_id IN (v_var_a, v_var_b);

  -- Standard order created earlier + Bolt Try-On order created later
  INSERT INTO public.orders (
    id, order_number, user_id, status, delivery_mode, try_on_window_start,
    total, fulfillment_location_id, source_location_id, created_at
  ) VALUES
    (
      v_order_std, 'ORD-STD-2B', v_user_id, 'pending', 'direct', NULL,
      14900, v_loc_id, v_loc_id, now() - interval '30 minutes'
    ),
    (
      v_order_bolt, 'ORD-BOLT-2B', v_user_id, 'pending', 'try_on', now() + interval '25 minutes',
      29800, v_loc_id, v_loc_id, now()
    );

  INSERT INTO public.order_items (id, order_id, product_id, variant_id, quantity, unit_price, size) VALUES
    (v_oi_std_a, v_order_std, v_prod_id, v_var_a, 1, 14900, 'M'),
    (v_oi_bolt_a, v_order_bolt, v_prod_id, v_var_a, 1, 14900, 'M'),
    (v_oi_bolt_b, v_order_bolt, v_prod_id, v_var_b, 1, 14900, 'L');

  -- 2. Verify create_pick_wave for bolt_sla selects Bolt order only & orders tasks by pick_sequence ASC
  v_wave_res := public.create_pick_wave(v_loc_id, 'bolt_sla', NULL, NULL, 10, v_user_id);
  v_wave_id := (v_wave_res->>'wave_id')::UUID;

  IF (v_wave_res->>'order_count')::INT <> 1 OR (v_wave_res->>'task_count')::INT <> 2 THEN
    RAISE EXCEPTION 'ASSERTION FAILED: Expected 1 Bolt order & 2 tasks, got %', v_wave_res;
  END IF;

  SELECT ARRAY_AGG(pt.pick_sequence ORDER BY pt.pick_sequence ASC)
  INTO v_task_seqs
  FROM public.pick_tasks pt
  WHERE pt.wave_id = v_wave_id;

  IF v_task_seqs <> ARRAY[10, 30] THEN
    RAISE EXCEPTION 'ASSERTION FAILED: Expected serpentine sequences [10, 30], got %', v_task_seqs;
  END IF;

  SELECT id INTO v_first_task_id
  FROM public.pick_tasks
  WHERE wave_id = v_wave_id
  ORDER BY pick_sequence ASC
  LIMIT 1;

  SELECT id INTO v_second_task_id
  FROM public.pick_tasks
  WHERE wave_id = v_wave_id
  ORDER BY pick_sequence DESC
  LIMIT 1;

  -- 3. verify_and_pack_order MUST fail while items are unpicked
  BEGIN
    PERFORM public.verify_and_pack_order(v_order_bolt, 'Maison TG Bolt Fleet', 'AWB-TEST-2B', 1250, '32x24x10', NULL, v_user_id);
    RAISE EXCEPTION 'ASSERTION FAILED: verify_and_pack_order should fail on unpicked items';
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
    IF POSITION('UNPICKED_ITEMS' IN v_err) = 0 THEN
      RAISE EXCEPTION 'ASSERTION FAILED: Expected UNPICKED_ITEMS error, got: %', v_err;
    END IF;
  END;

  -- 4. confirm_wave_pick_task MUST reject mismatched bin and mismatched SKU
  BEGIN
    PERFORM public.confirm_wave_pick_task(v_first_task_id, 'WRONG-BIN', 'BC-2B-B', v_user_id);
    RAISE EXCEPTION 'ASSERTION FAILED: confirm_wave_pick_task should fail on BIN_MISMATCH';
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
    IF POSITION('BIN_MISMATCH' IN v_err) = 0 THEN
      RAISE EXCEPTION 'ASSERTION FAILED: Expected BIN_MISMATCH, got: %', v_err;
    END IF;
  END;

  BEGIN
    PERFORM public.confirm_wave_pick_task(v_first_task_id, 'BIN-2B-10', 'WRONG-SKU', v_user_id);
    RAISE EXCEPTION 'ASSERTION FAILED: confirm_wave_pick_task should fail on SKU_MISMATCH';
  EXCEPTION WHEN OTHERS THEN
    v_err := SQLERRM;
    IF POSITION('SKU_MISMATCH' IN v_err) = 0 THEN
      RAISE EXCEPTION 'ASSERTION FAILED: Expected SKU_MISMATCH, got: %', v_err;
    END IF;
  END;

  -- 5. Confirm first task (wave -> in_progress) and second task (wave -> completed)
  v_pick_res := public.confirm_wave_pick_task(v_first_task_id, 'BIN-2B-10', 'BC-2B-B', v_user_id);
  IF v_pick_res->>'wave_status' <> 'in_progress' THEN
    RAISE EXCEPTION 'ASSERTION FAILED: Expected wave_status=in_progress, got %', v_pick_res;
  END IF;

  v_pick_res := public.confirm_wave_pick_task(v_second_task_id, 'BIN-2B-30', 'SKU-2B-A', v_user_id);
  IF v_pick_res->>'wave_status' <> 'completed' OR (v_pick_res->>'remaining_tasks')::INT <> 0 THEN
    RAISE EXCEPTION 'ASSERTION FAILED: Expected wave_status=completed & remaining_tasks=0, got %', v_pick_res;
  END IF;

  -- 6. Pack & dispatch Bolt order now that all items are picked
  v_pack_res := public.verify_and_pack_order(
    v_order_bolt,
    'Maison TG Bolt Fleet',
    'AWB-BOLT-2B',
    1250,
    '32 x 24 x 10 cm',
    'https://track.example.com/AWB-BOLT-2B',
    v_user_id
  );
  IF v_pack_res->>'status' <> 'out_for_delivery' OR v_pack_res->>'awb_code' <> 'AWB-BOLT-2B' THEN
    RAISE EXCEPTION 'ASSERTION FAILED: verify_and_pack_order returned unexpected order state: %', v_pack_res;
  END IF;

  -- 7. Check inventory invariants for both variants at v_loc_id
  FOR v_sellable_sum, v_on_hand, v_all_shelf_sum, v_ledger_sum IN
    SELECT
      COALESCE((
        SELECT SUM(si.quantity)
        FROM public.shelf_inventory si
        JOIN public.shelves s ON s.id = si.shelf_id
        WHERE s.location_id = v_loc_id AND si.variant_id = v.vid AND s.bin_role <> 'quarantine'
      ), 0),
      COALESCE((
        SELECT il.on_hand
        FROM public.inventory_levels il
        WHERE il.location_id = v_loc_id AND il.variant_id = v.vid
      ), 0),
      COALESCE((
        SELECT SUM(si.quantity)
        FROM public.shelf_inventory si
        JOIN public.shelves s ON s.id = si.shelf_id
        WHERE s.location_id = v_loc_id AND si.variant_id = v.vid
      ), 0),
      COALESCE((
        SELECT SUM(led.quantity)
        FROM public.inventory_ledger led
        WHERE led.location_id = v_loc_id AND led.variant_id = v.vid
      ), 0)
    FROM (VALUES (v_var_a), (v_var_b)) AS v(vid)
  LOOP
    IF v_sellable_sum <> v_on_hand THEN
      RAISE EXCEPTION 'INVARIANT VIOLATION: sellable_sum (%) <> on_hand (%)', v_sellable_sum, v_on_hand;
    END IF;
    IF v_all_shelf_sum <> v_ledger_sum THEN
      RAISE EXCEPTION 'INVARIANT VIOLATION: shelf_sum (%) <> ledger_sum (%)', v_all_shelf_sum, v_ledger_sum;
    END IF;
  END LOOP;

  RAISE NOTICE 'Sprint 2B Verification PASSED: bolt_sla wave, serpentine seq [10,30], scan validation, pack lock & ledger invariants verified.';
END $$;

ROLLBACK;
