-- ============================================================================
-- Sprint 2C Verification Script (Rollback-Safe)
-- Tests:
--   1. Landed-cost WAC calculation (unit_cost=1000 + freight=200 across 2u -> cost_price=1100)
--      plus linked ASN completion (asn_status='putaway_complete')
--   2. Blind cycle counting workflow: create_cycle_count_session -> submit_cycle_count_lines (-2 variance)
--      -> pending_approval -> approve_cycle_count_variance -> reconcile shelf, on_hand,
--      variant stock & cycle_count_adjustment ledger
-- ============================================================================
BEGIN;

SET LOCAL request.jwt.claim.role = 'service_role';

DO $$
DECLARE
  v_loc_id UUID := gen_random_uuid();
  v_zone_blk UUID := gen_random_uuid();
  v_shelf_id UUID := gen_random_uuid();
  v_sup_id UUID := gen_random_uuid();
  v_user_id UUID := gen_random_uuid();
  v_prod_id UUID := gen_random_uuid();
  v_var_id UUID := gen_random_uuid();

  v_po_id UUID := gen_random_uuid();
  v_po_item_id UUID := gen_random_uuid();
  v_asn_id UUID := gen_random_uuid();

  v_grn_res JSONB;
  v_asn_status TEXT;
  v_cost_price NUMERIC(10, 2);

  v_cc_res JSONB;
  v_session_id UUID;
  v_sub_res JSONB;
  v_app_res JSONB;

  v_shelf_qty INT;
  v_on_hand INT;
  v_var_stock INT;
  v_ledger_sum INT;
  v_cc_ledger_qty INT;
BEGIN
  -- 1. Seed fixtures
  INSERT INTO auth.users (id, email)
  VALUES (v_user_id, 'verify-2c-' || v_user_id::TEXT || '@atelier.test')
  ON CONFLICT DO NOTHING;

  INSERT INTO public.users (id, role, name, email)
  VALUES (v_user_id, 'warehouse_manager', 'Sprint 2C Verifier', 'verify-2c@atelier.test');

  INSERT INTO public.locations (id, code, name, type, gstin, state_code, address_line1, city, state, pincode, phone)
  VALUES (v_loc_id, 'V2C-' || SUBSTRING(v_loc_id::TEXT FROM 1 FOR 4), 'Verify Hub 2C', 'warehouse', '29AAAAA0000A1Z5', '29', 'Test St', 'Bengaluru', 'Karnataka', '560001', '+918000000000');

  INSERT INTO public.location_zones (id, location_id, code, name, type)
  VALUES (v_zone_blk, v_loc_id, 'BLK', 'Bulk Reserve', 'bulk_storage');

  INSERT INTO public.shelves (id, location_id, zone_id, coordinate, barcode, max_unit_capacity, bin_role)
  VALUES (v_shelf_id, v_loc_id, v_zone_blk, 'BLK-C-01-01', 'BIN-2C-01', 100, 'bulk_reserve');

  INSERT INTO public.suppliers (id, vendor_code, name)
  VALUES (v_sup_id, 'SUP-2C-' || SUBSTRING(v_sup_id::TEXT FROM 1 FOR 4), 'Atelier Loom 2C');

  INSERT INTO public.products (id, title, price, supplier_id)
  VALUES (v_prod_id, 'Cashmere Knit 2C', 4500, v_sup_id);

  INSERT INTO public.product_variants (id, product_id, sku, size, stock, cost_price)
  VALUES (v_var_id, v_prod_id, 'SKU-2C-' || SUBSTRING(v_var_id::TEXT FROM 1 FOR 6), 'M', 0, 0);

  INSERT INTO public.purchase_orders (id, po_number, supplier_id, destination_location_id, status, created_by)
  VALUES (v_po_id, 'PO-2C-' || SUBSTRING(v_po_id::TEXT FROM 1 FOR 6), v_sup_id, v_loc_id, 'issued', v_user_id);

  INSERT INTO public.purchase_order_items (id, po_id, variant_id, quantity_ordered, unit_cost)
  VALUES (v_po_item_id, v_po_id, v_var_id, 5, 1000);

  INSERT INTO public.inbound_shipments (
    id, inbound_number, asn_number, purchase_order_id, supplier_id, location_id,
    receiving_mode, asn_status, status, freight_cost
  ) VALUES (
    v_asn_id, 'ASN-2C-' || SUBSTRING(v_asn_id::TEXT FROM 1 FOR 6), 'ASN-2C-' || SUBSTRING(v_asn_id::TEXT FROM 1 FOR 6),
    v_po_id, v_sup_id, v_loc_id, 'po_asn', 'dock_arrived', 'draft', 200
  );

  -- 2. Execute Landed-Cost WAC Split-GRN: 5 units @ 1000? Test prompt specifies: unit_cost=1000 + freight=200 across 2 units -> cost_price=1100
  v_grn_res := public.receive_split_grn_and_putaway(
    v_po_id,
    'DC-2C-TEST',
    v_user_id,
    jsonb_build_array(
      jsonb_build_object(
        'order_item_id', v_po_item_id,
        'variant_id', v_var_id,
        'unit_cost', 1000,
        'destinations', jsonb_build_array(
          jsonb_build_object(
            'location_id', v_loc_id,
            'shelf_id', v_shelf_id,
            'qty_accepted', 2,
            'qty_rejected', 0
          )
        )
      )
    ),
    200,
    0,
    0,
    v_asn_id
  );

  SELECT cost_price INTO v_cost_price FROM public.product_variants WHERE id = v_var_id;
  SELECT asn_status INTO v_asn_status FROM public.inbound_shipments WHERE id = v_asn_id;

  IF v_cost_price <> 1100.00 THEN
    RAISE EXCEPTION 'ASSERTION FAILED: Expected landed-cost WAC 1100.00, got %', v_cost_price;
  END IF;
  IF v_asn_status <> 'putaway_complete' THEN
    RAISE EXCEPTION 'ASSERTION FAILED: Expected ASN status putaway_complete, got %', v_asn_status;
  END IF;

  -- Add 3 more units cleanly for cycle count baseline = 5u total on shelf
  PERFORM public.receive_split_grn_and_putaway(
    v_po_id,
    'DC-2C-TEST-2',
    v_user_id,
    jsonb_build_array(
      jsonb_build_object(
        'order_item_id', v_po_item_id,
        'variant_id', v_var_id,
        'unit_cost', 1100,
        'destinations', jsonb_build_array(
          jsonb_build_object(
            'location_id', v_loc_id,
            'shelf_id', v_shelf_id,
            'qty_accepted', 3,
            'qty_rejected', 0
          )
        )
      )
    ),
    0, 0, 0, NULL
  );

  -- 3. Blind Cycle Count: snapshot (expected = 5), submit counted = 3 (-2 variance) -> pending_approval
  v_cc_res := public.create_cycle_count_session(
    v_loc_id,
    'blind_bin',
    ARRAY[v_shelf_id],
    NULL,
    true,
    'Sprint 2C blind bin verify',
    v_user_id
  );
  v_session_id := (v_cc_res->>'session_id')::UUID;

  IF (v_cc_res->>'line_count')::INT <> 1 THEN
    RAISE EXCEPTION 'ASSERTION FAILED: Expected 1 cycle count line, got %', v_cc_res;
  END IF;

  v_sub_res := public.submit_cycle_count_lines(
    v_session_id,
    jsonb_build_array(
      jsonb_build_object(
        'shelf_id', v_shelf_id,
        'variant_id', v_var_id,
        'counted_qty', 3
      )
    ),
    v_user_id
  );

  IF v_sub_res->>'status' <> 'pending_approval' OR (v_sub_res->>'variance_lines')::INT <> 1 THEN
    RAISE EXCEPTION 'ASSERTION FAILED: Expected pending_approval with 1 variance line, got %', v_sub_res;
  END IF;

  -- Approve variance (-2 adjustment)
  v_app_res := public.approve_cycle_count_variance(v_session_id, NULL, v_user_id);
  IF v_app_res->>'status' <> 'approved' OR (v_app_res->>'adjusted_lines')::INT <> 1 THEN
    RAISE EXCEPTION 'ASSERTION FAILED: Expected approved with 1 adjusted line, got %', v_app_res;
  END IF;

  -- 4. Verify Shelf = on_hand = variant.stock = ledger_sum = 3
  SELECT COALESCE(quantity, 0) INTO v_shelf_qty
  FROM public.shelf_inventory WHERE shelf_id = v_shelf_id AND variant_id = v_var_id;

  SELECT COALESCE(on_hand, 0) INTO v_on_hand
  FROM public.inventory_levels WHERE location_id = v_loc_id AND variant_id = v_var_id;

  SELECT COALESCE(stock, 0) INTO v_var_stock
  FROM public.product_variants WHERE id = v_var_id;

  SELECT COALESCE(SUM(quantity), 0) INTO v_ledger_sum
  FROM public.inventory_ledger WHERE location_id = v_loc_id AND variant_id = v_var_id;

  SELECT COALESCE(SUM(quantity), 0) INTO v_cc_ledger_qty
  FROM public.inventory_ledger
  WHERE location_id = v_loc_id AND variant_id = v_var_id AND movement_type = 'cycle_count_adjustment';

  IF v_shelf_qty <> 3 OR v_on_hand <> 3 OR v_var_stock <> 3 OR v_ledger_sum <> 3 OR v_cc_ledger_qty <> -2 THEN
    RAISE EXCEPTION 'INVARIANT VIOLATION: shelf=%, on_hand=%, stock=%, ledger=%, cc_delta=%',
      v_shelf_qty, v_on_hand, v_var_stock, v_ledger_sum, v_cc_ledger_qty;
  END IF;

  RAISE NOTICE 'Sprint 2C Verification PASSED: landed-cost WAC = %, ASN putaway_complete, blind cycle count (-2) reconciled.',
    v_cost_price;
END $$;

ROLLBACK;
