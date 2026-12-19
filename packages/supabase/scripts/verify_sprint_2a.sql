-- ============================================================================
-- Sprint 2A Verification Script (Rollback-Safe)
-- Tests:
--   1. suggest_putaway_bin deterministic scoring (Co-location > Category > Role/Cap)
--   2. confirm_shelf_pick dropping pick_face <= min_pick_face_qty -> replenishment_tasks
--   3. complete_replenishment_task moving bulk_reserve -> pick_face & preserving invariants
-- ============================================================================
BEGIN;

SET LOCAL request.jwt.claim.role = 'service_role';

DO $$
DECLARE
  v_loc_id UUID := gen_random_uuid();
  v_zone_flr UUID := gen_random_uuid();
  v_zone_blk UUID := gen_random_uuid();
  v_zone_qrn UUID := gen_random_uuid();
  v_cat_id UUID := gen_random_uuid();
  v_other_cat_id UUID := gen_random_uuid();
  v_user_id UUID := gen_random_uuid();
  v_prod_id UUID := gen_random_uuid();
  v_var_id UUID := gen_random_uuid();

  v_shelf_coloc UUID := gen_random_uuid();
  v_shelf_cat UUID := gen_random_uuid();
  v_shelf_generic UUID := gen_random_uuid();
  v_shelf_qrn UUID := gen_random_uuid();
  v_shelf_pick UUID := gen_random_uuid();
  v_shelf_bulk UUID := gen_random_uuid();

  v_order_id UUID := gen_random_uuid();
  v_order_item_id UUID := gen_random_uuid();

  v_top_shelf UUID;
  v_top_score INT;
  v_second_shelf UUID;
  v_second_score INT;
  v_pick_res JSONB;
  v_task_id UUID;
  v_task_rec RECORD;
  v_complete_res JSONB;

  v_sellable_sum INT;
  v_on_hand INT;
  v_all_shelf_sum INT;
  v_ledger_sum INT;
BEGIN
  -- Setup fixtures
  INSERT INTO auth.users (id, email)
  VALUES (v_user_id, 'verify-2a-' || v_user_id::TEXT || '@atelier.test')
  ON CONFLICT DO NOTHING;

  INSERT INTO public.users (id, role, name, email)
  VALUES (v_user_id, 'admin', 'Sprint 2A Verifier', 'verify-2a@atelier.test');

  INSERT INTO public.locations (id, code, name, type, gstin, state_code, address_line1, city, state, pincode, phone)
  VALUES (v_loc_id, 'V2A-' || SUBSTRING(v_loc_id::TEXT FROM 1 FOR 4), 'Verify Hub 2A', 'warehouse', '29AAAAA0000A1Z5', '29', 'Test St', 'Bengaluru', 'Karnataka', '560001', '+918000000000');

  INSERT INTO public.location_zones (id, location_id, code, name, type) VALUES
    (v_zone_flr, v_loc_id, 'FLR', 'Pick Face', 'sales_floor'),
    (v_zone_blk, v_loc_id, 'BLK', 'Bulk Reserve', 'bulk_storage'),
    (v_zone_qrn, v_loc_id, 'QRN', 'Quarantine', 'quarantine');

  INSERT INTO public.categories (id, name, slug) VALUES
    (v_cat_id, 'Coats 2A', 'coats-2a-' || SUBSTRING(v_cat_id::TEXT FROM 1 FOR 4)),
    (v_other_cat_id, 'Other 2A', 'other-2a-' || SUBSTRING(v_other_cat_id::TEXT FROM 1 FOR 4));

  INSERT INTO public.products (id, title, price, category_id)
  VALUES (v_prod_id, 'Verify Overcoat 2A', 12000, v_cat_id);

  INSERT INTO public.product_variants (id, product_id, sku, size, stock)
  VALUES (v_var_id, v_prod_id, 'SKU-V2A-' || SUBSTRING(v_var_id::TEXT FROM 1 FOR 6), 'M', 0);

  -- Create shelves for putaway scoring + replenishment testing
  INSERT INTO public.shelves (
    id, location_id, zone_id, coordinate, barcode, assigned_category_id,
    max_unit_capacity, pick_sequence, bin_role, min_pick_face_qty, max_pick_face_qty
  ) VALUES
    (v_shelf_coloc, v_loc_id, v_zone_flr, 'FLR-A-01-A1', 'LOC-2A-COLOC', v_other_cat_id, 50, 20, 'pick_face', 0, NULL),
    (v_shelf_cat, v_loc_id, v_zone_flr, 'FLR-A-01-A2', 'LOC-2A-CAT', v_cat_id, 50, 10, 'pick_face', 0, NULL),
    (v_shelf_generic, v_loc_id, v_zone_blk, 'BLK-A-01-A1', 'LOC-2A-GEN', NULL, 100, 30, 'bulk_reserve', 0, NULL),
    (v_shelf_qrn, v_loc_id, v_zone_qrn, 'QRN-A-01-A1', 'LOC-2A-QRN', v_cat_id, 50, 1, 'quarantine', 0, NULL),
    (v_shelf_pick, v_loc_id, v_zone_flr, 'FLR-B-01-A1', 'LOC-2A-PICK', v_cat_id, 30, 5, 'pick_face', 5, 20),
    (v_shelf_bulk, v_loc_id, v_zone_blk, 'BLK-B-01-A1', 'LOC-2A-BULK', NULL, 200, 100, 'bulk_reserve', 0, NULL);

  -- Seed co-location shelf with 4 units + bulk shelf with 50 units + pick face with 8 units
  INSERT INTO public.shelf_inventory (shelf_id, variant_id, quantity) VALUES
    (v_shelf_coloc, v_var_id, 4),
    (v_shelf_pick, v_var_id, 8),
    (v_shelf_bulk, v_var_id, 50);

  INSERT INTO public.inventory_ledger (variant_id, location_id, to_shelf_id, movement_type, quantity, balance_after, reference_doc_type, reference_doc_id)
  VALUES
    (v_var_id, v_loc_id, v_shelf_coloc, 'inbound_grn', 4, 4, 'VERIFY_2A', 'SEED-1'),
    (v_var_id, v_loc_id, v_shelf_pick, 'inbound_grn', 8, 12, 'VERIFY_2A', 'SEED-2'),
    (v_var_id, v_loc_id, v_shelf_bulk, 'inbound_grn', 50, 62, 'VERIFY_2A', 'SEED-3');

  -- TEST 1: suggest_putaway_bin scoring
  SELECT shelf_id, score INTO v_top_shelf, v_top_score
  FROM public.suggest_putaway_bin(v_loc_id, v_var_id, 5)
  LIMIT 1;

  IF v_top_shelf <> v_shelf_coloc THEN
    RAISE EXCEPTION 'TEST 1 FAILED: Expected co-located shelf % (score 70+), got % (score %)', v_shelf_coloc, v_top_shelf, v_top_score;
  END IF;

  SELECT shelf_id, score INTO v_second_shelf, v_second_score
  FROM public.suggest_putaway_bin(v_loc_id, v_var_id, 5)
  OFFSET 1 LIMIT 1;

  -- v_shelf_pick (score 50, seq 5) and v_shelf_cat (score 50, seq 10) tie at 50 and tie-break by pick_sequence ASC
  IF v_second_shelf <> v_shelf_pick OR v_second_score <> 50 THEN
    RAISE EXCEPTION 'TEST 1b FAILED: Expected v_shelf_pick % (score 50, seq 5) as 2nd, got % (score %)', v_shelf_pick, v_second_shelf, v_second_score;
  END IF;

  -- TEST 2: confirm_shelf_pick drops pick_face below min_pick_face_qty (8 - 5 = 3 <= 5) -> triggers replenishment_tasks
  UPDATE public.inventory_levels
  SET reserved = 5
  WHERE location_id = v_loc_id AND variant_id = v_var_id;

  INSERT INTO public.orders (id, order_number, user_id, status, delivery_mode, fulfillment_location_id, total)
  VALUES (v_order_id, 'ORD-V2A-' || SUBSTRING(v_order_id::TEXT FROM 1 FOR 6), v_user_id, 'pending', 'direct', v_loc_id, 60000);

  INSERT INTO public.order_items (id, order_id, product_id, variant_id, quantity, unit_price, size)
  VALUES (v_order_item_id, v_order_id, v_prod_id, v_var_id, 5, 12000, 'M');

  v_pick_res := public.confirm_shelf_pick(v_order_item_id, 'LOC-2A-PICK', NULL, v_user_id, 'TOTE-2A');
  v_task_id := (v_pick_res->>'replenishment_task_id')::UUID;

  IF v_task_id IS NULL THEN
    RAISE EXCEPTION 'TEST 2 FAILED: Expected confirm_shelf_pick to auto-create replenishment_tasks row';
  END IF;

  SELECT * INTO v_task_rec FROM public.replenishment_tasks WHERE id = v_task_id;
  IF v_task_rec.from_shelf_id <> v_shelf_bulk OR v_task_rec.to_shelf_id <> v_shelf_pick OR v_task_rec.requested_qty <> 17 THEN
    RAISE EXCEPTION 'TEST 2b FAILED: Unexpected task % (from %, to %, qty %)', v_task_id, v_task_rec.from_shelf_id, v_task_rec.to_shelf_id, v_task_rec.requested_qty;
  END IF;

  -- TEST 3: complete_replenishment_task moves 17u from bulk -> pick_face & preserves invariants
  v_complete_res := public.complete_replenishment_task(v_task_id, v_user_id, NULL);
  IF COALESCE((v_complete_res->>'success')::BOOLEAN, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'TEST 3 FAILED: complete_replenishment_task did not succeed';
  END IF;

  SELECT * INTO v_task_rec FROM public.replenishment_tasks WHERE id = v_task_id;
  IF v_task_rec.status <> 'completed' THEN
    RAISE EXCEPTION 'TEST 3b FAILED: Task status is %, expected completed', v_task_rec.status;
  END IF;

  -- Assert ledger-vs-shelf & ATP invariants
  SELECT COALESCE(SUM(si.quantity), 0) INTO v_sellable_sum
  FROM public.shelf_inventory si
  JOIN public.shelves s ON s.id = si.shelf_id
  LEFT JOIN public.location_zones lz ON lz.id = s.zone_id
  WHERE s.location_id = v_loc_id
    AND si.variant_id = v_var_id
    AND s.is_active = true
    AND COALESCE(lz.type::TEXT, lz.zone_type::TEXT, 'bulk_storage') NOT IN ('quarantine', 'damaged_quarantine', 'courier_transit', 'fitting_room_quarantine');

  SELECT COALESCE(on_hand, 0) INTO v_on_hand
  FROM public.inventory_levels
  WHERE location_id = v_loc_id AND variant_id = v_var_id;

  IF v_sellable_sum <> v_on_hand THEN
    RAISE EXCEPTION 'INVARIANT VIOLATION: sellable shelf sum (%) <> inventory_levels.on_hand (%)', v_sellable_sum, v_on_hand;
  END IF;

  SELECT COALESCE(SUM(si.quantity), 0) INTO v_all_shelf_sum
  FROM public.shelf_inventory si
  JOIN public.shelves s ON s.id = si.shelf_id
  WHERE s.location_id = v_loc_id AND si.variant_id = v_var_id;

  SELECT COALESCE(SUM(quantity), 0) INTO v_ledger_sum
  FROM public.inventory_ledger
  WHERE location_id = v_loc_id AND variant_id = v_var_id;

  IF v_all_shelf_sum <> v_ledger_sum THEN
    RAISE EXCEPTION 'INVARIANT VIOLATION: shelf_inventory sum (%) <> inventory_ledger sum (%)', v_all_shelf_sum, v_ledger_sum;
  END IF;

  RAISE NOTICE 'Sprint 2A Verification PASSED: putaway score=%, replenishment moved=%u, on_hand=%, ledger=%',
    v_top_score, v_task_rec.requested_qty, v_on_hand, v_ledger_sum;
END $$;

ROLLBACK;
