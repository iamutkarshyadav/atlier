-- ==============================================================================
-- Verification Script: packages/supabase/scripts/verify_sprint_1a.sql
-- SPRINT 1A: ROLLBACK-WRAPPED DATABASE & RPC INTEGRITY VERIFICATION
--
-- Exercises inside a single rolled-back transaction:
--   0. Multi-hub shelf barcode uniqueness (same barcode across 2 locations)
--   1. Split-GRN putaway + rejected quarantine units (WAC + zero double-count)
--   2. Inter-shelf relocation via move_shelf_stock (sellable->sellable & sellable->quarantine)
--   3. POS checkout deduction via process_pos_checkout
--   4. BORIS return (accepted vs rejected_damaged + zone purity rejection test)
--   5. cancel_order_and_restock (both unpicked reserved release & picked shelf restock)
--
-- Asserts at every checkpoint:
--   - SUM(sellable shelf_inventory) == inventory_levels.on_hand
--   - SUM(all shelf_inventory) == SUM(physical inventory_ledger.quantity)
--   - product_variants.stock == SUM(inventory_levels.available)
-- ==============================================================================

BEGIN;

-- Emulate authenticated service_role BFF session
SELECT set_config('request.jwt.claim.role', 'service_role', true);

DO $$
DECLARE
  v_user_id UUID;
  v_loc_1 UUID := gen_random_uuid();
  v_loc_2 UUID := gen_random_uuid();
  v_zone_sell_1 UUID := gen_random_uuid();
  v_zone_qrn_1 UUID := gen_random_uuid();
  v_zone_sell_2 UUID := gen_random_uuid();
  v_shelf_sell_a UUID := gen_random_uuid();
  v_shelf_sell_b UUID := gen_random_uuid();
  v_shelf_qrn_1 UUID := gen_random_uuid();
  v_shelf_loc2 UUID := gen_random_uuid();
  v_supplier_id UUID := gen_random_uuid();
  v_product_id UUID := gen_random_uuid();
  v_variant_id UUID := gen_random_uuid();
  v_po_id UUID := gen_random_uuid();
  v_po_item_id UUID := gen_random_uuid();
  v_pos_session_id UUID := gen_random_uuid();

  v_grn_res JSONB;
  v_pos_res_1 JSONB;
  v_pos_res_2 JSONB;
  v_pos_order_item_1 UUID;
  v_pos_order_item_2 UUID;
  v_order_unpicked_res JSONB;
  v_order_unpicked_id UUID;
  v_order_picked_res JSONB;
  v_order_picked_id UUID;
  v_order_picked_item_id UUID;

  v_sellable_sum INT;
  v_all_shelf_sum INT;
  v_on_hand INT;
  v_reserved INT;
  v_available INT;
  v_variant_stock INT;
  v_variant_cost NUMERIC(10, 2);
  v_ledger_sum INT;
  v_zone_guard_triggered BOOLEAN := false;

  -- Helper inline assertion block variables
  v_expected_sellable INT;
  v_expected_total INT;
BEGIN
  -- 0. Ensure a valid staff operator exists in auth.users & public.users
  SELECT id INTO v_user_id FROM public.users LIMIT 1;
  IF v_user_id IS NULL THEN
    v_user_id := gen_random_uuid();
    INSERT INTO auth.users (id, email, encrypted_password, email_confirmed_at, created_at, updated_at)
    VALUES (v_user_id, 'verify-1a-' || substr(v_user_id::text, 1, 8) || '@atelier.test', 'x', now(), now(), now());

    INSERT INTO public.users (id, role, name, email)
    VALUES (v_user_id, 'admin', 'Sprint 1A Verifier', 'verify-1a@atelier.test')
    ON CONFLICT (id) DO NOTHING;
  END IF;

  -- Setup 2 locations, zones, and shelves (testing identical shelf barcodes across locations)
  INSERT INTO public.locations (id, code, name, type, gstin, state_code, address_line1, city, state, pincode, phone, is_active)
  VALUES
    (v_loc_1, 'TST-WH-1A', 'Test Mother Hub', 'warehouse', '29AAAAA0000A1Z5', '29', '1 Test St', 'Bengaluru', 'Karnataka', '560001', '9999999991', true),
    (v_loc_2, 'TST-ST-1A', 'Test Boutique', 'boutique', '29AAAAA0000A1Z5', '29', '2 Test St', 'Bengaluru', 'Karnataka', '560002', '9999999992', true);

  INSERT INTO public.location_zones (id, location_id, code, name, type, zone_type)
  VALUES
    (v_zone_sell_1, v_loc_1, 'BLK', 'Bulk Storage', 'bulk_storage', 'bulk_storage'),
    (v_zone_qrn_1, v_loc_1, 'QRN', 'Quarantine', 'damaged_quarantine', 'damaged_quarantine'),
    (v_zone_sell_2, v_loc_2, 'FLR', 'Sales Floor', 'sales_floor', 'sales_floor');

  -- Same shelf barcode 'BLK-A-01-A1' across TWO different locations must succeed
  INSERT INTO public.shelves (id, location_id, zone_id, coordinate, barcode, max_unit_capacity, is_active)
  VALUES
    (v_shelf_sell_a, v_loc_1, v_zone_sell_1, 'BLK-A-01-A1', 'BLK-A-01-A1', 100, true),
    (v_shelf_sell_b, v_loc_1, v_zone_sell_1, 'BLK-A-01-A2', 'BLK-A-01-A2', 100, true),
    (v_shelf_qrn_1,  v_loc_1, v_zone_qrn_1,  'QRN-BIN-01',  'QRN-BIN-01',  100, true),
    (v_shelf_loc2,   v_loc_2, v_zone_sell_2, 'BLK-A-01-A1', 'BLK-A-01-A1', 100, true);

  -- Supplier, Product & Variant (start at 0 stock, initial cost_price = 1000.00)
  INSERT INTO public.suppliers (id, vendor_code, name, gstin, email, phone, address_line1, city, state, state_code, pincode)
  VALUES (v_supplier_id, 'SUP-TST-1A', 'Test Loom', '29AAAAA0000A1Z5', 'sup@test.local', '9999999993', 'Addr', 'Bengaluru', 'Karnataka', '29', '560001');

  INSERT INTO public.products (id, title, slug, price, cost_price, stock, is_published, is_archived)
  VALUES (v_product_id, 'Sprint 1A Test Garment', 'sprint-1a-test-' || substr(v_product_id::text, 1, 6), 4000.00, 1000.00, 0, true, false);

  INSERT INTO public.product_variants (id, product_id, sku, size, color, stock, cost_price, barcode)
  VALUES (v_variant_id, v_product_id, 'TST-1A-' || substr(v_variant_id::text, 1, 6), 'M', 'Onyx', 0, 1000.00, '890999' || substr(replace(v_variant_id::text, '-', ''), 1, 7));

  -- Seed initial PO for 10 accepted + 2 rejected = 12 units
  INSERT INTO public.purchase_orders (id, po_number, supplier_id, destination_location_id, status, expected_delivery_date, subtotal, tax_amount, total_amount)
  VALUES (v_po_id, 'PO-TST-' || substr(v_po_id::text, 1, 6), v_supplier_id, v_loc_1, 'issued', CURRENT_DATE, 15000.00, 1800.00, 16800.00);

  INSERT INTO public.purchase_order_items (id, po_id, variant_id, quantity_ordered, unit_cost, line_total)
  VALUES (v_po_item_id, v_po_id, v_variant_id, 12, 1500.00, 18000.00);

  -- ============================================================================
  -- CHECKPOINT 1: Split-GRN Putaway (10 accepted @ 1500) + 2 Rejected Quarantine
  -- First seed 5 units at old cost 1000 via direct GRN #1 or test WAC directly:
  -- Let's do TWO GRNs so WAC calculation is proven:
  --   GRN 1: 10 accepted @ 1000.00, 0 rejected -> WAC = 1000.00
  --   GRN 2: 10 accepted @ 1600.00, 2 rejected -> WAC = ((10*1000)+(10*1600))/20 = 1300.00
  -- ============================================================================
  UPDATE public.purchase_order_items SET quantity_ordered = 22 WHERE id = v_po_item_id;

  v_grn_res := public.receive_split_grn_and_putaway(
    v_po_id,
    'DC-1A-001',
    v_user_id,
    jsonb_build_array(
      jsonb_build_object(
        'order_item_id', v_po_item_id,
        'variant_id', v_variant_id,
        'unit_cost', 1000.00,
        'destinations', jsonb_build_array(
          jsonb_build_object('location_id', v_loc_1, 'shelf_id', v_shelf_sell_a, 'qty_accepted', 10, 'qty_rejected', 0)
        )
      )
    )
  );

  v_grn_res := public.receive_split_grn_and_putaway(
    v_po_id,
    'DC-1A-002',
    v_user_id,
    jsonb_build_array(
      jsonb_build_object(
        'order_item_id', v_po_item_id,
        'variant_id', v_variant_id,
        'unit_cost', 1600.00,
        'destinations', jsonb_build_array(
          jsonb_build_object('location_id', v_loc_1, 'shelf_id', v_shelf_sell_a, 'qty_accepted', 10, 'qty_rejected', 2, 'rejection_notes', 'Torn hem')
        )
      )
    )
  );

  SELECT cost_price, stock INTO v_variant_cost, v_variant_stock FROM public.product_variants WHERE id = v_variant_id;
  IF v_variant_cost <> 1300.00 THEN
    RAISE EXCEPTION 'CHECKPOINT 1 FAILED: Expected WAC 1300.00, got %', v_variant_cost;
  END IF;

  -- Verify Checkpoint 1 invariants: 20 sellable, 22 total (20 sellable + 2 quarantine)
  SELECT COALESCE(SUM(si.quantity), 0)::INT INTO v_sellable_sum
  FROM public.shelf_inventory si
  JOIN public.shelves s ON s.id = si.shelf_id
  JOIN public.location_zones lz ON lz.id = s.zone_id
  WHERE s.location_id = v_loc_1 AND si.variant_id = v_variant_id
    AND COALESCE(lz.type::TEXT, lz.zone_type::TEXT) NOT IN ('quarantine', 'damaged_quarantine', 'courier_transit', 'fitting_room_quarantine');

  SELECT COALESCE(SUM(si.quantity), 0)::INT INTO v_all_shelf_sum
  FROM public.shelf_inventory si
  JOIN public.shelves s ON s.id = si.shelf_id
  WHERE s.location_id = v_loc_1 AND si.variant_id = v_variant_id;

  SELECT on_hand, reserved, available INTO v_on_hand, v_reserved, v_available
  FROM public.inventory_levels WHERE location_id = v_loc_1 AND variant_id = v_variant_id;

  SELECT COALESCE(SUM(quantity), 0)::INT INTO v_ledger_sum
  FROM public.inventory_ledger
  WHERE location_id = v_loc_1 AND variant_id = v_variant_id
    AND movement_type NOT IN ('online_reservation', 'allocation_reserved');

  IF v_sellable_sum <> 20 OR v_on_hand <> 20 OR v_all_shelf_sum <> 22 OR v_ledger_sum <> 22 OR v_variant_stock <> 20 THEN
    RAISE EXCEPTION 'CHECKPOINT 1 INVARIANT FAILED: sellable=%, on_hand=%, all_shelf=%, ledger=%, var_stock=%',
      v_sellable_sum, v_on_hand, v_all_shelf_sum, v_ledger_sum, v_variant_stock;
  END IF;

  -- ============================================================================
  -- CHECKPOINT 2: Inter-Shelf Relocation (sellable -> sellable, sellable -> quarantine)
  -- ============================================================================
  -- Move 5 from shelf A -> shelf B (sellable -> sellable)
  PERFORM public.move_shelf_stock(v_loc_1, v_shelf_sell_a, v_shelf_sell_b, v_variant_id, 5, v_user_id, 'Balance shelf A->B');
  -- Move 3 from shelf A -> quarantine (sellable -> quarantine)
  PERFORM public.move_shelf_stock(v_loc_1, v_shelf_sell_a, v_shelf_qrn_1, v_variant_id, 3, v_user_id, 'Isolate 3 damaged');

  SELECT COALESCE(SUM(si.quantity), 0)::INT INTO v_sellable_sum
  FROM public.shelf_inventory si
  JOIN public.shelves s ON s.id = si.shelf_id
  JOIN public.location_zones lz ON lz.id = s.zone_id
  WHERE s.location_id = v_loc_1 AND si.variant_id = v_variant_id
    AND COALESCE(lz.type::TEXT, lz.zone_type::TEXT) NOT IN ('quarantine', 'damaged_quarantine', 'courier_transit', 'fitting_room_quarantine');

  SELECT COALESCE(SUM(si.quantity), 0)::INT INTO v_all_shelf_sum
  FROM public.shelf_inventory si JOIN public.shelves s ON s.id = si.shelf_id
  WHERE s.location_id = v_loc_1 AND si.variant_id = v_variant_id;

  SELECT on_hand INTO v_on_hand FROM public.inventory_levels WHERE location_id = v_loc_1 AND variant_id = v_variant_id;
  SELECT stock INTO v_variant_stock FROM public.product_variants WHERE id = v_variant_id;
  SELECT COALESCE(SUM(quantity), 0)::INT INTO v_ledger_sum
  FROM public.inventory_ledger
  WHERE location_id = v_loc_1 AND variant_id = v_variant_id
    AND movement_type NOT IN ('online_reservation', 'allocation_reserved');

  IF v_sellable_sum <> 17 OR v_on_hand <> 17 OR v_all_shelf_sum <> 22 OR v_ledger_sum <> 22 OR v_variant_stock <> 17 THEN
    RAISE EXCEPTION 'CHECKPOINT 2 INVARIANT FAILED: sellable=%, on_hand=%, all_shelf=%, ledger=%, var_stock=%',
      v_sellable_sum, v_on_hand, v_all_shelf_sum, v_ledger_sum, v_variant_stock;
  END IF;

  -- ============================================================================
  -- CHECKPOINT 3: POS Checkout Deduction (sell 2 units from shelf B)
  -- ============================================================================
  INSERT INTO public.pos_sessions (id, location_id, terminal_id, cashier_id, opening_cash_float, is_active)
  VALUES (v_pos_session_id, v_loc_1, 'REG-TEST-01', v_user_id, 1000.00, true);

  v_pos_res_1 := public.process_pos_checkout(
    v_loc_1, v_pos_session_id, v_user_id, NULL,
    '{"name":"Test Patron","phone":"9999999999"}'::jsonb,
    jsonb_build_array(
      jsonb_build_object('variant_id', v_variant_id, 'shelf_id', v_shelf_sell_b, 'quantity', 2, 'unit_price', 4000.00, 'discount', 0, 'hsn_code', '610910')
    ),
    'upi'::public.pos_payment_method,
    '{"utr":"UTR-TEST-1"}'::jsonb,
    8000.00, 960.00, 0.00, 8960.00, false, NULL
  );

  -- Create a second POS sale of 1 unit from shelf B for damaged BORIS test
  v_pos_res_2 := public.process_pos_checkout(
    v_loc_1, v_pos_session_id, v_user_id, NULL,
    '{"name":"Test Patron 2","phone":"9999999998"}'::jsonb,
    jsonb_build_array(
      jsonb_build_object('variant_id', v_variant_id, 'shelf_id', v_shelf_sell_b, 'quantity', 1, 'unit_price', 4000.00, 'discount', 0, 'hsn_code', '610910')
    ),
    'cash'::public.pos_payment_method,
    '{}'::jsonb,
    4000.00, 480.00, 0.00, 4480.00, false, NULL
  );

  SELECT COALESCE(SUM(si.quantity), 0)::INT INTO v_sellable_sum
  FROM public.shelf_inventory si
  JOIN public.shelves s ON s.id = si.shelf_id
  JOIN public.location_zones lz ON lz.id = s.zone_id
  WHERE s.location_id = v_loc_1 AND si.variant_id = v_variant_id
    AND COALESCE(lz.type::TEXT, lz.zone_type::TEXT) NOT IN ('quarantine', 'damaged_quarantine', 'courier_transit', 'fitting_room_quarantine');

  SELECT COALESCE(SUM(si.quantity), 0)::INT INTO v_all_shelf_sum
  FROM public.shelf_inventory si JOIN public.shelves s ON s.id = si.shelf_id
  WHERE s.location_id = v_loc_1 AND si.variant_id = v_variant_id;

  SELECT on_hand INTO v_on_hand FROM public.inventory_levels WHERE location_id = v_loc_1 AND variant_id = v_variant_id;
  SELECT stock INTO v_variant_stock FROM public.product_variants WHERE id = v_variant_id;
  SELECT COALESCE(SUM(quantity), 0)::INT INTO v_ledger_sum
  FROM public.inventory_ledger
  WHERE location_id = v_loc_1 AND variant_id = v_variant_id
    AND movement_type NOT IN ('online_reservation', 'allocation_reserved');

  IF v_sellable_sum <> 14 OR v_on_hand <> 14 OR v_all_shelf_sum <> 19 OR v_ledger_sum <> 19 OR v_variant_stock <> 14 THEN
    RAISE EXCEPTION 'CHECKPOINT 3 INVARIANT FAILED: sellable=%, on_hand=%, all_shelf=%, ledger=%, var_stock=%',
      v_sellable_sum, v_on_hand, v_all_shelf_sum, v_ledger_sum, v_variant_stock;
  END IF;

  -- ============================================================================
  -- CHECKPOINT 4: BORIS Return (accepted -> sellable; rejected_damaged -> quarantine)
  -- ============================================================================
  SELECT id INTO v_pos_order_item_1 FROM public.order_items WHERE order_id = (v_pos_res_1->>'order_id')::UUID LIMIT 1;
  SELECT id INTO v_pos_order_item_2 FROM public.order_items WHERE order_id = (v_pos_res_2->>'order_id')::UUID LIMIT 1;

  -- Assert zone purity rejects damaged return onto sellable shelf
  BEGIN
    PERFORM public.process_boris_return(
      (v_pos_res_2->>'order_id')::UUID,
      v_pos_order_item_2,
      v_loc_1,
      v_shelf_sell_a,
      'rejected_damaged'::public.qc_status,
      'original_payment',
      v_user_id,
      'Should fail zone purity'
    );
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%ZONE_PURITY_VIOLATION%' THEN
      v_zone_guard_triggered := true;
    ELSE
      RAISE;
    END IF;
  END;

  IF NOT v_zone_guard_triggered THEN
    RAISE EXCEPTION 'CHECKPOINT 4 FAILED: process_boris_return allowed damaged item onto sellable shelf';
  END IF;

  -- Accepted return of 2 units onto shelf A (+2 sellable)
  PERFORM public.process_boris_return(
    (v_pos_res_1->>'order_id')::UUID,
    v_pos_order_item_1,
    v_loc_1,
    v_shelf_sell_a,
    'accepted'::public.qc_status,
    'store_credit',
    v_user_id,
    'Clean in-store return'
  );

  -- Damaged return of 1 unit onto quarantine shelf (+1 quarantine, 0 sellable)
  PERFORM public.process_boris_return(
    (v_pos_res_2->>'order_id')::UUID,
    v_pos_order_item_2,
    v_loc_1,
    v_shelf_qrn_1,
    'rejected_damaged'::public.qc_status,
    'original_payment',
    v_user_id,
    'Stained collar'
  );

  SELECT COALESCE(SUM(si.quantity), 0)::INT INTO v_sellable_sum
  FROM public.shelf_inventory si
  JOIN public.shelves s ON s.id = si.shelf_id
  JOIN public.location_zones lz ON lz.id = s.zone_id
  WHERE s.location_id = v_loc_1 AND si.variant_id = v_variant_id
    AND COALESCE(lz.type::TEXT, lz.zone_type::TEXT) NOT IN ('quarantine', 'damaged_quarantine', 'courier_transit', 'fitting_room_quarantine');

  SELECT COALESCE(SUM(si.quantity), 0)::INT INTO v_all_shelf_sum
  FROM public.shelf_inventory si JOIN public.shelves s ON s.id = si.shelf_id
  WHERE s.location_id = v_loc_1 AND si.variant_id = v_variant_id;

  SELECT on_hand INTO v_on_hand FROM public.inventory_levels WHERE location_id = v_loc_1 AND variant_id = v_variant_id;
  SELECT stock INTO v_variant_stock FROM public.product_variants WHERE id = v_variant_id;
  SELECT COALESCE(SUM(quantity), 0)::INT INTO v_ledger_sum
  FROM public.inventory_ledger
  WHERE location_id = v_loc_1 AND variant_id = v_variant_id
    AND movement_type NOT IN ('online_reservation', 'allocation_reserved');

  IF v_sellable_sum <> 16 OR v_on_hand <> 16 OR v_all_shelf_sum <> 22 OR v_ledger_sum <> 22 OR v_variant_stock <> 16 THEN
    RAISE EXCEPTION 'CHECKPOINT 4 INVARIANT FAILED: sellable=%, on_hand=%, all_shelf=%, ledger=%, var_stock=%',
      v_sellable_sum, v_on_hand, v_all_shelf_sum, v_ledger_sum, v_variant_stock;
  END IF;

  -- ============================================================================
  -- CHECKPOINT 5: cancel_order_and_restock (unpicked reserved + picked shelf restock)
  -- ============================================================================
  -- 5A. Unpicked order reserving 3 units -> cancelled
  v_order_unpicked_res := public.atomic_create_order_and_reserve(
    jsonb_build_object('user_id', v_user_id, 'delivery_mode', 'direct', 'total', 12000),
    jsonb_build_array(jsonb_build_object('variant_id', v_variant_id, 'product_id', v_product_id, 'quantity', 3, 'unit_price', 4000, 'size', 'M')),
    v_loc_1
  );
  v_order_unpicked_id := (v_order_unpicked_res->>'id')::UUID;

  SELECT reserved, available INTO v_reserved, v_available FROM public.inventory_levels WHERE location_id = v_loc_1 AND variant_id = v_variant_id;
  IF v_reserved <> 3 OR v_available <> 13 THEN
    RAISE EXCEPTION 'CHECKPOINT 5A PRE-CANCEL FAILED: reserved=%, available=%', v_reserved, v_available;
  END IF;

  PERFORM public.cancel_order_and_restock(v_order_unpicked_id, v_user_id, 'Customer cancelled pre-pick');

  SELECT reserved, available INTO v_reserved, v_available FROM public.inventory_levels WHERE location_id = v_loc_1 AND variant_id = v_variant_id;
  IF v_reserved <> 0 OR v_available <> 16 THEN
    RAISE EXCEPTION 'CHECKPOINT 5A POST-CANCEL FAILED: reserved=%, available=%', v_reserved, v_available;
  END IF;

  -- 5B. Picked order of 4 units -> picked via confirm_shelf_pick -> cancelled via cancel_order_and_restock
  v_order_picked_res := public.atomic_create_order_and_reserve(
    jsonb_build_object('user_id', v_user_id, 'delivery_mode', 'direct', 'total', 16000),
    jsonb_build_array(jsonb_build_object('variant_id', v_variant_id, 'product_id', v_product_id, 'quantity', 4, 'unit_price', 4000, 'size', 'M')),
    v_loc_1
  );
  v_order_picked_id := (v_order_picked_res->>'id')::UUID;
  SELECT id INTO v_order_picked_item_id FROM public.order_items WHERE order_id = v_order_picked_id LIMIT 1;

  PERFORM public.confirm_shelf_pick(v_order_picked_item_id, 'BLK-A-01-A1', NULL, v_user_id, 'TOTE-1A');

  SELECT on_hand, reserved INTO v_on_hand, v_reserved FROM public.inventory_levels WHERE location_id = v_loc_1 AND variant_id = v_variant_id;
  IF v_on_hand <> 12 OR v_reserved <> 0 THEN
    RAISE EXCEPTION 'CHECKPOINT 5B POST-PICK FAILED: on_hand=%, reserved=%', v_on_hand, v_reserved;
  END IF;

  PERFORM public.cancel_order_and_restock(v_order_picked_id, v_user_id, 'Customer cancelled post-pick');

  SELECT COALESCE(SUM(si.quantity), 0)::INT INTO v_sellable_sum
  FROM public.shelf_inventory si
  JOIN public.shelves s ON s.id = si.shelf_id
  JOIN public.location_zones lz ON lz.id = s.zone_id
  WHERE s.location_id = v_loc_1 AND si.variant_id = v_variant_id
    AND COALESCE(lz.type::TEXT, lz.zone_type::TEXT) NOT IN ('quarantine', 'damaged_quarantine', 'courier_transit', 'fitting_room_quarantine');

  SELECT COALESCE(SUM(si.quantity), 0)::INT INTO v_all_shelf_sum
  FROM public.shelf_inventory si JOIN public.shelves s ON s.id = si.shelf_id
  WHERE s.location_id = v_loc_1 AND si.variant_id = v_variant_id;

  SELECT on_hand, reserved, available INTO v_on_hand, v_reserved, v_available
  FROM public.inventory_levels WHERE location_id = v_loc_1 AND variant_id = v_variant_id;

  SELECT stock INTO v_variant_stock FROM public.product_variants WHERE id = v_variant_id;

  -- Check physical double-entry ledger parity against all shelf_inventory bins
  SELECT COALESCE(SUM(quantity), 0)::INT INTO v_ledger_sum
  FROM public.inventory_ledger
  WHERE location_id = v_loc_1 AND variant_id = v_variant_id
    AND movement_type NOT IN ('online_reservation', 'allocation_reserved');

  IF v_sellable_sum <> 16 OR v_on_hand <> 16 OR v_reserved <> 0 OR v_available <> 16 OR v_all_shelf_sum <> 22 OR v_ledger_sum <> 22 OR v_variant_stock <> 16 THEN
    RAISE EXCEPTION 'CHECKPOINT 5 INVARIANT FAILED: sellable=%, on_hand=%, reserved=%, available=%, all_shelf=%, ledger=%, var_stock=%',
      v_sellable_sum, v_on_hand, v_reserved, v_available, v_all_shelf_sum, v_ledger_sum, v_variant_stock;
  END IF;

  RAISE NOTICE 'SPRINT 1A VERIFICATION PASSED: All 5 WMS/OMS/POS/BORIS/Cancel invariant checkpoints matched.';
END $$;

ROLLBACK;
