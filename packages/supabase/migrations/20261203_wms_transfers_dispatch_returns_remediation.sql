-- ==============================================================================
-- Migration: 20261203_wms_transfers_dispatch_returns_remediation.sql
-- PRODUCTION WMS TRANSFERS, PICK-PACK-DISPATCH, RETURNS & INVENTORY REMEDIATION
--
-- Safeguards Incorporated:
-- 1. Transfer Receive Bounds & Transit Loss:
--    Assert (quantity_received + quantity_damaged) <= quantity_shipped;
--    Explicitly record shortfall as `transit_loss` in `inventory_ledger`.
-- 2. Safe `reserved` Decrement on Pick:
--    `confirm_shelf_pick` decrements `reserved` with `GREATEST(0, reserved - qty)`
--    alongside deducting `shelf_inventory` (trigger updates `on_hand`, zero double deduction).
-- 3. Dynamic Quarantine Bin Lookup:
--    Zero hardcoded `'QRN-BIN-01'`. `resolve_quarantine_shelf_id(location_id)` resolves
--    the active shelf where `zone_type IN ('quarantine', 'damaged_quarantine')`.
-- 4. Exchange Out-of-Stock Fallback:
--    `approve_and_inward_return_request` completes inwarding even when the requested
--    replacement size lacks ATP, returning `exchange_out_of_stock: true`.
-- 5. Service-Role Compatibility in `check_is_staff()` for authenticated Admin APIs.
-- ==============================================================================

-- 1. EXTEND INVENTORY MOVEMENT ENUM SAFELY
DO $$ BEGIN
  ALTER TYPE public.inventory_movement_type ADD VALUE IF NOT EXISTS 'transit_loss';
  ALTER TYPE public.inventory_movement_type ADD VALUE IF NOT EXISTS 'transfer_discrepancy';
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- 2. ALLOW SERVER SERVICE-ROLE CALLS IN check_is_staff()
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

-- 3. SCHEMA EXTENSIONS FOR DISPATCH, PICK AUDIT, TRANSFERS & RETURNS
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS carrier_name TEXT,
  ADD COLUMN IF NOT EXISTS awb_code VARCHAR(100),
  ADD COLUMN IF NOT EXISTS package_weight_kg NUMERIC(6, 2),
  ADD COLUMN IF NOT EXISTS package_dimensions TEXT,
  ADD COLUMN IF NOT EXISTS packed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS dispatched_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMPTZ;

ALTER TABLE public.order_items
  ADD COLUMN IF NOT EXISTS picked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS picked_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS pick_tote_id VARCHAR(50),
  ADD COLUMN IF NOT EXISTS return_inwarded_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS return_refund_mode VARCHAR(30);

ALTER TABLE public.stock_transfers
  ADD COLUMN IF NOT EXISTS receiving_notes TEXT,
  ADD COLUMN IF NOT EXISTS dispatched_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS received_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;

ALTER TABLE public.stock_transfer_items
  ADD COLUMN IF NOT EXISTS destination_shelf_id UUID REFERENCES public.shelves(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS quantity_damaged INTEGER NOT NULL DEFAULT 0 CHECK (quantity_damaged >= 0),
  ADD COLUMN IF NOT EXISTS discrepancy_notes TEXT;

-- 4. DYNAMIC QUARANTINE BIN RESOLVER (Safeguard #3)
CREATE OR REPLACE FUNCTION public.resolve_quarantine_shelf_id(p_location_id UUID)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
AS $$
DECLARE
  v_qrn_shelf_id UUID;
BEGIN
  SELECT s.id INTO v_qrn_shelf_id
  FROM public.shelves s
  JOIN public.location_zones lz ON lz.id = s.zone_id
  WHERE s.location_id = p_location_id
    AND COALESCE(lz.type::TEXT, lz.zone_type::TEXT, 'bulk_storage') IN ('quarantine', 'damaged_quarantine')
    AND s.is_active = true
  ORDER BY (COALESCE(lz.type::TEXT, lz.zone_type::TEXT, 'bulk_storage') = 'quarantine') DESC, s.coordinate ASC
  LIMIT 1;

  IF v_qrn_shelf_id IS NULL THEN
    RAISE EXCEPTION 'QUARANTINE_SHELF_MISSING: Location % has no active quarantine shelf configured', p_location_id;
  END IF;

  RETURN v_qrn_shelf_id;
END;
$$;

-- 5. UPGRADED PICK CONFIRMATION WITH SAFE RESERVED DECREMENT (Safeguard #2)
DROP FUNCTION IF EXISTS public.confirm_shelf_pick(UUID, TEXT, TEXT, UUID);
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
BEGIN
  IF NOT public.check_is_staff() THEN
    RAISE EXCEPTION 'Unauthorized: Omnichannel staff credentials required.';
  END IF;

  -- 1. Lock Order Item and parent Order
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

  -- 2. Verify Variant Barcode / SKU if supplied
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

  -- 3. Resolve Active Sellable Shelf (by barcode, coordinate, or UUID)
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

  -- 4. Lock & Verify Shelf Stock
  SELECT quantity INTO v_shelf_qty
  FROM public.shelf_inventory
  WHERE shelf_id = v_shelf.id AND variant_id = v_item.variant_id
  FOR UPDATE;

  IF v_shelf_qty IS NULL OR v_shelf_qty < v_item.quantity THEN
    RAISE EXCEPTION 'INSUFFICIENT_SHELF_STOCK: Shelf % only has % units of variant %, but % requested',
      v_shelf.coordinate, COALESCE(v_shelf_qty, 0), v_item.variant_id, v_item.quantity;
  END IF;

  -- 5. Deduct Physical Shelf (trigger sync_shelf_to_inventory_levels updates inventory_levels.on_hand automatically)
  UPDATE public.shelf_inventory
  SET quantity = quantity - v_item.quantity,
      updated_at = timezone('utc'::text, now())
  WHERE shelf_id = v_shelf.id AND variant_id = v_item.variant_id;

  -- 6. Safely release reserved count without double-deducting on_hand (Safeguard #2)
  UPDATE public.inventory_levels
  SET reserved = GREATEST(0, reserved - v_item.quantity),
      updated_at = timezone('utc'::text, now())
  WHERE location_id = v_shelf.location_id AND variant_id = v_item.variant_id;

  SELECT COALESCE(MAX(on_hand), 0) INTO v_balance_after
  FROM public.inventory_levels
  WHERE location_id = v_shelf.location_id AND variant_id = v_item.variant_id;
  v_balance_after := COALESCE(v_balance_after, 0);

  -- 7. Record Pick Audit Metadata on Order Item
  UPDATE public.order_items
  SET picked_from_shelf_id = v_shelf.id,
      picked_at = timezone('utc'::text, now()),
      picked_by = p_operator_id,
      pick_tote_id = NULLIF(trim(COALESCE(p_tote_id, '')), '')
  WHERE id = p_order_item_id;

  -- 8. Advance Order to 'processing' once every line item is picked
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

  -- 9. Immutable Double-Entry Ledger Record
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
    p_operator_id,
    CASE WHEN NULLIF(trim(COALESCE(p_tote_id, '')), '') IS NOT NULL
      THEN 'Picked into ' || trim(p_tote_id)
      ELSE 'Shelf pick confirmed'
    END
  );

  RETURN jsonb_build_object(
    'success', true,
    'order_item_id', p_order_item_id,
    'order_id', v_order.id,
    'shelf_id', v_shelf.id,
    'shelf_barcode', v_shelf.barcode,
    'shelf_coordinate', v_shelf.coordinate,
    'tote_id', p_tote_id,
    'order_all_picked', (v_remaining_unpicked = 0)
  );
END;
$$;

-- 6. UPGRADED INTER-LOCATION TRANSFER LIFECYCLE (Safeguards #1 & #3 + Auto Shelf Deduction)
CREATE OR REPLACE FUNCTION public.execute_stock_transfer_lifecycle(
  p_transfer_id UUID,
  p_action TEXT,
  p_target_shelf_id UUID DEFAULT NULL,
  p_operator_id UUID DEFAULT NULL,
  p_notes TEXT DEFAULT NULL,
  p_items_payload JSONB DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_transfer RECORD;
  v_item RECORD;
  v_payload_row JSONB;
  v_source_shelf_id UUID;
  v_dest_shelf_id UUID;
  v_qrn_shelf_id UUID;
  v_shelf_qty INT;
  v_qty_to_ship INT;
  v_qty_received INT;
  v_qty_damaged INT;
  v_transit_loss INT;
  v_item_notes TEXT;
  v_balance_after INT := 0;
  v_total_shipped INT := 0;
  v_total_received INT := 0;
  v_total_damaged INT := 0;
  v_total_loss INT := 0;
BEGIN
  IF NOT public.check_is_staff() THEN
    RAISE EXCEPTION 'Unauthorized: Omnichannel staff credentials required.';
  END IF;

  SELECT * INTO v_transfer
  FROM public.stock_transfers
  WHERE id = p_transfer_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Stock transfer % not found', p_transfer_id;
  END IF;

  IF p_action = 'cancel' THEN
    IF v_transfer.status NOT IN ('draft', 'requested') THEN
      RAISE EXCEPTION 'Transfer % cannot be cancelled once status is %', v_transfer.transfer_number, v_transfer.status;
    END IF;

    UPDATE public.stock_transfers
    SET status = 'cancelled',
        cancelled_at = timezone('utc'::text, now()),
        receiving_notes = COALESCE(p_notes, receiving_notes),
        updated_at = timezone('utc'::text, now())
    WHERE id = p_transfer_id;

    RETURN jsonb_build_object('success', true, 'transfer_id', p_transfer_id, 'status', 'cancelled');

  ELSIF p_action = 'dispatch' THEN
    IF v_transfer.status NOT IN ('draft', 'requested', 'picked') THEN
      RAISE EXCEPTION 'Transfer % cannot be dispatched from status %', v_transfer.transfer_number, v_transfer.status;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.stock_transfer_items WHERE transfer_id = p_transfer_id) THEN
      RAISE EXCEPTION 'Transfer % contains no manifest items to dispatch', v_transfer.transfer_number;
    END IF;

    FOR v_item IN SELECT * FROM public.stock_transfer_items WHERE transfer_id = p_transfer_id ORDER BY id ASC LOOP
      v_payload_row := NULL;
      IF p_items_payload IS NOT NULL AND jsonb_typeof(p_items_payload) = 'array' THEN
        SELECT elem INTO v_payload_row
        FROM jsonb_array_elements(p_items_payload) AS elem
        WHERE elem->>'transfer_item_id' = v_item.id::text
        LIMIT 1;
      END IF;

      v_qty_to_ship := COALESCE(NULLIF(v_payload_row->>'quantity_shipped', '')::INT, v_item.quantity_requested);
      IF v_qty_to_ship <= 0 OR v_qty_to_ship > v_item.quantity_requested THEN
        RAISE EXCEPTION 'Invalid ship quantity % for requested quantity %', v_qty_to_ship, v_item.quantity_requested;
      END IF;

      v_source_shelf_id := COALESCE(
        NULLIF(v_payload_row->>'source_shelf_id', '')::UUID,
        v_item.source_shelf_id
      );

      -- Prevent stock duplication: if no source shelf was pre-selected, resolve the highest-stock sellable bin at origin
      IF v_source_shelf_id IS NULL THEN
        SELECT si.shelf_id INTO v_source_shelf_id
        FROM public.shelf_inventory si
        JOIN public.shelves s ON s.id = si.shelf_id
        JOIN public.location_zones lz ON lz.id = s.zone_id
        WHERE s.location_id = v_transfer.source_location_id
          AND s.is_active = true
          AND COALESCE(lz.type::TEXT, lz.zone_type::TEXT, 'bulk_storage') NOT IN ('quarantine', 'damaged_quarantine', 'courier_transit', 'fitting_room_quarantine')
          AND si.variant_id = v_item.variant_id
          AND si.quantity >= v_qty_to_ship
        ORDER BY si.quantity DESC, s.coordinate ASC
        LIMIT 1;
      END IF;

      IF v_source_shelf_id IS NULL THEN
        RAISE EXCEPTION 'INSUFFICIENT_SHELF_STOCK: No active sellable shelf at source hub has % units of variant %',
          v_qty_to_ship, v_item.variant_id;
      END IF;

      -- Ensure shelf belongs to origin location
      IF NOT EXISTS (
        SELECT 1 FROM public.shelves
        WHERE id = v_source_shelf_id AND location_id = v_transfer.source_location_id AND is_active = true
      ) THEN
        RAISE EXCEPTION 'Source shelf % does not belong to origin location %', v_source_shelf_id, v_transfer.source_location_id;
      END IF;

      SELECT quantity INTO v_shelf_qty
      FROM public.shelf_inventory
      WHERE shelf_id = v_source_shelf_id AND variant_id = v_item.variant_id
      FOR UPDATE;

      IF v_shelf_qty IS NULL OR v_shelf_qty < v_qty_to_ship THEN
        RAISE EXCEPTION 'INSUFFICIENT_SHELF_STOCK: Source shelf % has % units of variant %, but % needed for dispatch',
          v_source_shelf_id, COALESCE(v_shelf_qty, 0), v_item.variant_id, v_qty_to_ship;
      END IF;

      -- Deduct from origin shelf (trigger syncs inventory_levels.on_hand & product_variants.stock)
      UPDATE public.shelf_inventory
      SET quantity = quantity - v_qty_to_ship,
          updated_at = timezone('utc'::text, now())
      WHERE shelf_id = v_source_shelf_id AND variant_id = v_item.variant_id;

      SELECT COALESCE(MAX(on_hand), 0) INTO v_balance_after
      FROM public.inventory_levels
      WHERE location_id = v_transfer.source_location_id AND variant_id = v_item.variant_id;
      v_balance_after := COALESCE(v_balance_after, 0);

      UPDATE public.stock_transfer_items
      SET source_shelf_id = v_source_shelf_id,
          quantity_shipped = v_qty_to_ship
      WHERE id = v_item.id;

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
        v_transfer.source_location_id,
        v_source_shelf_id,
        'transfer_out',
        -v_qty_to_ship,
        v_balance_after,
        'STOCK_TRANSFER_DISPATCH',
        v_transfer.transfer_number,
        p_operator_id,
        p_notes
      );

      v_total_shipped := v_total_shipped + v_qty_to_ship;
    END LOOP;

    UPDATE public.stock_transfers
    SET status = 'in_transit',
        dispatched_at = timezone('utc'::text, now()),
        dispatched_by = p_operator_id,
        updated_at = timezone('utc'::text, now())
    WHERE id = p_transfer_id;

    RETURN jsonb_build_object(
      'success', true,
      'transfer_id', p_transfer_id,
      'status', 'in_transit',
      'total_shipped', v_total_shipped
    );

  ELSIF p_action = 'receive' THEN
    IF v_transfer.status <> 'in_transit' THEN
      RAISE EXCEPTION 'Transfer % cannot be received from status %', v_transfer.transfer_number, v_transfer.status;
    END IF;

    FOR v_item IN SELECT * FROM public.stock_transfer_items WHERE transfer_id = p_transfer_id ORDER BY id ASC LOOP
      v_payload_row := NULL;
      IF p_items_payload IS NOT NULL AND jsonb_typeof(p_items_payload) = 'array' THEN
        SELECT elem INTO v_payload_row
        FROM jsonb_array_elements(p_items_payload) AS elem
        WHERE elem->>'transfer_item_id' = v_item.id::text
        LIMIT 1;
      END IF;

      v_qty_received := COALESCE(NULLIF(v_payload_row->>'quantity_received', '')::INT, v_item.quantity_shipped);
      v_qty_damaged := COALESCE(NULLIF(v_payload_row->>'quantity_damaged', '')::INT, 0);
      v_item_notes := COALESCE(NULLIF(v_payload_row->>'discrepancy_notes', ''), p_notes);

      -- Safeguard #1: Strict bounds validation
      IF v_qty_received < 0 OR v_qty_damaged < 0 THEN
        RAISE EXCEPTION 'INVALID_QUANTITY: Received (%) and damaged (%) counts must be non-negative', v_qty_received, v_qty_damaged;
      END IF;

      IF (v_qty_received + v_qty_damaged) > v_item.quantity_shipped THEN
        RAISE EXCEPTION 'RECEIVE_EXCEEDS_SHIPPED: Received (%) + Damaged (%) exceeds shipped quantity (%) for variant %',
          v_qty_received, v_qty_damaged, v_item.quantity_shipped, v_item.variant_id;
      END IF;

      v_transit_loss := v_item.quantity_shipped - (v_qty_received + v_qty_damaged);

      v_dest_shelf_id := COALESCE(
        NULLIF(v_payload_row->>'destination_shelf_id', '')::UUID,
        p_target_shelf_id
      );

      IF v_qty_received > 0 THEN
        IF v_dest_shelf_id IS NULL THEN
          SELECT s.id INTO v_dest_shelf_id
          FROM public.shelves s
          JOIN public.location_zones lz ON lz.id = s.zone_id
          WHERE s.location_id = v_transfer.destination_location_id
            AND COALESCE(lz.type::TEXT, lz.zone_type::TEXT, 'bulk_storage') NOT IN ('quarantine', 'damaged_quarantine', 'courier_transit', 'fitting_room_quarantine')
            AND s.is_active = true
          ORDER BY s.coordinate ASC
          LIMIT 1;
        END IF;

        IF v_dest_shelf_id IS NULL THEN
          RAISE EXCEPTION 'No active sellable shelf found at destination location %', v_transfer.destination_location_id;
        END IF;

        IF NOT EXISTS (
          SELECT 1
          FROM public.shelves s
          JOIN public.location_zones lz ON lz.id = s.zone_id
          WHERE s.id = v_dest_shelf_id
            AND s.location_id = v_transfer.destination_location_id
            AND s.is_active = true
            AND COALESCE(lz.type::TEXT, lz.zone_type::TEXT, 'bulk_storage') NOT IN ('quarantine', 'damaged_quarantine', 'courier_transit', 'fitting_room_quarantine')
        ) THEN
          RAISE EXCEPTION 'Target putaway shelf % is not an active sellable shelf at destination %',
            v_dest_shelf_id, v_transfer.destination_location_id;
        END IF;

        INSERT INTO public.shelf_inventory (shelf_id, variant_id, quantity)
        VALUES (v_dest_shelf_id, v_item.variant_id, v_qty_received)
        ON CONFLICT (shelf_id, variant_id) DO UPDATE
        SET quantity = public.shelf_inventory.quantity + EXCLUDED.quantity,
            updated_at = timezone('utc'::text, now());

        SELECT COALESCE(MAX(on_hand), 0) INTO v_balance_after
        FROM public.inventory_levels
        WHERE location_id = v_transfer.destination_location_id AND variant_id = v_item.variant_id;
        v_balance_after := COALESCE(v_balance_after, 0);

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
          v_item.variant_id,
          v_transfer.destination_location_id,
          v_dest_shelf_id,
          'transfer_in',
          v_qty_received,
          v_balance_after,
          'STOCK_TRANSFER_RECEIVE',
          v_transfer.transfer_number,
          p_operator_id,
          p_notes
        );
      END IF;

      -- Safeguard #3: Dynamic Quarantine bin lookup for damaged units on arrival
      IF v_qty_damaged > 0 THEN
        v_qrn_shelf_id := public.resolve_quarantine_shelf_id(v_transfer.destination_location_id);

        INSERT INTO public.shelf_inventory (shelf_id, variant_id, quantity)
        VALUES (v_qrn_shelf_id, v_item.variant_id, v_qty_damaged)
        ON CONFLICT (shelf_id, variant_id) DO UPDATE
        SET quantity = public.shelf_inventory.quantity + EXCLUDED.quantity,
            updated_at = timezone('utc'::text, now());

        SELECT COALESCE(MAX(on_hand), 0) INTO v_balance_after
        FROM public.inventory_levels
        WHERE location_id = v_transfer.destination_location_id AND variant_id = v_item.variant_id;
        v_balance_after := COALESCE(v_balance_after, 0);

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
          v_item.variant_id,
          v_transfer.destination_location_id,
          v_qrn_shelf_id,
          'quarantine_isolate',
          v_qty_damaged,
          v_balance_after,
          'STOCK_TRANSFER_DAMAGED',
          v_transfer.transfer_number,
          p_operator_id,
          COALESCE(v_item_notes, 'Damaged in inter-location transit')
        );
      END IF;

      -- Safeguard #1: Explicit audit entry for missing / short-received units
      IF v_transit_loss > 0 THEN
        SELECT COALESCE(MAX(on_hand), 0) INTO v_balance_after
        FROM public.inventory_levels
        WHERE location_id = v_transfer.destination_location_id AND variant_id = v_item.variant_id;
        v_balance_after := COALESCE(v_balance_after, 0);

        INSERT INTO public.inventory_ledger (
          variant_id,
          location_id,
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
          v_transfer.destination_location_id,
          'transit_loss',
          -v_transit_loss,
          v_balance_after,
          'STOCK_TRANSFER_DISCREPANCY',
          v_transfer.transfer_number,
          p_operator_id,
          COALESCE(v_item_notes, 'Shortage / transit loss recorded on destination receipt')
        );
      END IF;

      UPDATE public.stock_transfer_items
      SET destination_shelf_id = v_dest_shelf_id,
          quantity_received = v_qty_received,
          quantity_damaged = v_qty_damaged,
          discrepancy_notes = v_item_notes
      WHERE id = v_item.id;

      v_total_received := v_total_received + v_qty_received;
      v_total_damaged := v_total_damaged + v_qty_damaged;
      v_total_loss := v_total_loss + v_transit_loss;
    END LOOP;

    UPDATE public.stock_transfers
    SET status = 'received',
        received_at = timezone('utc'::text, now()),
        received_by = p_operator_id,
        receiving_notes = p_notes,
        updated_at = timezone('utc'::text, now())
    WHERE id = p_transfer_id;

    RETURN jsonb_build_object(
      'success', true,
      'transfer_id', p_transfer_id,
      'status', 'received',
      'total_received', v_total_received,
      'total_damaged', v_total_damaged,
      'total_transit_loss', v_total_loss
    );
  ELSE
    RAISE EXCEPTION 'Unknown transfer action: %', p_action;
  END IF;
END;
$$;

-- Backward compatible 5-arg wrapper + alias
CREATE OR REPLACE FUNCTION public.execute_stock_transfer(
  p_transfer_id UUID,
  p_action VARCHAR(20),
  p_target_shelf_id UUID DEFAULT NULL,
  p_operator_id UUID DEFAULT NULL,
  p_notes TEXT DEFAULT NULL,
  p_items_payload JSONB DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  RETURN public.execute_stock_transfer_lifecycle(
    p_transfer_id,
    p_action::TEXT,
    p_target_shelf_id,
    p_operator_id,
    p_notes,
    p_items_payload
  );
END;
$$;

-- 7. BOLT RETURNS DOCK INWARDING (Idempotent + Dynamic Quarantine + pending_qc Safety)
CREATE OR REPLACE FUNCTION public.inward_bolt_returns_at_dock(
  p_order_id UUID,
  p_return_items JSONB,
  p_operator_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_order RECORD;
  v_ret RECORD;
  v_item RECORD;
  v_loc_id UUID;
  v_qrn_shelf_id UUID;
  v_default_shelf_id UUID;
  v_target_shelf_id UUID;
  v_balance_after INT := 0;
  v_pass_count INT := 0;
  v_quarantine_count INT := 0;
  v_skipped_count INT := 0;
BEGIN
  IF NOT public.check_is_staff() THEN
    RAISE EXCEPTION 'Unauthorized: Omnichannel staff credentials required.';
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order % not found', p_order_id;
  END IF;

  v_loc_id := COALESCE(v_order.fulfillment_location_id, (
    SELECT id FROM public.locations WHERE is_active = true ORDER BY online_fulfillment_priority ASC LIMIT 1
  ));

  SELECT s.id INTO v_default_shelf_id
  FROM public.shelves s
  JOIN public.location_zones lz ON lz.id = s.zone_id
  WHERE s.location_id = v_loc_id
    AND COALESCE(lz.type::TEXT, lz.zone_type::TEXT, 'bulk_storage') NOT IN ('quarantine', 'damaged_quarantine', 'courier_transit', 'fitting_room_quarantine')
    AND s.is_active = true
  ORDER BY s.coordinate ASC
  LIMIT 1;

  FOR v_ret IN SELECT * FROM jsonb_to_recordset(p_return_items) AS x(
    order_item_id UUID,
    variant_id UUID,
    qc_condition TEXT,
    target_shelf_id UUID,
    refund_mode TEXT
  )
  LOOP
    SELECT * INTO v_item
    FROM public.order_items
    WHERE id = v_ret.order_item_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Order item % not found', v_ret.order_item_id;
    END IF;

    -- Idempotency guard: never double-restock an already inwarded return
    IF v_item.return_inwarded_at IS NOT NULL THEN
      v_skipped_count := v_skipped_count + 1;
      CONTINUE;
    END IF;

    IF v_ret.qc_condition IN ('damaged', 'rejected_damaged', 'pending_qc') THEN
      -- Safeguard #3: dynamic quarantine shelf lookup (never hardcoded)
      v_qrn_shelf_id := public.resolve_quarantine_shelf_id(v_loc_id);
      v_target_shelf_id := COALESCE(v_ret.target_shelf_id, v_qrn_shelf_id);

      INSERT INTO public.shelf_inventory (shelf_id, variant_id, quantity)
      VALUES (v_target_shelf_id, v_ret.variant_id, v_item.quantity)
      ON CONFLICT (shelf_id, variant_id) DO UPDATE
      SET quantity = public.shelf_inventory.quantity + EXCLUDED.quantity,
          updated_at = timezone('utc'::text, now());

      SELECT COALESCE(MAX(on_hand), 0) INTO v_balance_after
      FROM public.inventory_levels
      WHERE location_id = v_loc_id AND variant_id = v_ret.variant_id;
      v_balance_after := COALESCE(v_balance_after, 0);

      INSERT INTO public.inventory_ledger (
        variant_id, location_id, to_shelf_id, movement_type, quantity, balance_after,
        reference_doc_type, reference_doc_id, operator_id, notes
      )
      VALUES (
        v_ret.variant_id, v_loc_id, v_target_shelf_id, 'quarantine_isolate',
        v_item.quantity, v_balance_after, 'BOLT_DOCK_INWARD_QUARANTINE',
        v_order.order_number, p_operator_id,
        'QC state: ' || COALESCE(v_ret.qc_condition, 'damaged')
      );

      v_quarantine_count := v_quarantine_count + 1;
    ELSE
      v_target_shelf_id := COALESCE(v_ret.target_shelf_id, v_default_shelf_id);
      IF v_target_shelf_id IS NULL THEN
        RAISE EXCEPTION 'No active sellable shelf found at location %', v_loc_id;
      END IF;

      INSERT INTO public.shelf_inventory (shelf_id, variant_id, quantity)
      VALUES (v_target_shelf_id, v_ret.variant_id, v_item.quantity)
      ON CONFLICT (shelf_id, variant_id) DO UPDATE
      SET quantity = public.shelf_inventory.quantity + EXCLUDED.quantity,
          updated_at = timezone('utc'::text, now());

      SELECT COALESCE(MAX(on_hand), 0) INTO v_balance_after
      FROM public.inventory_levels
      WHERE location_id = v_loc_id AND variant_id = v_ret.variant_id;
      v_balance_after := COALESCE(v_balance_after, 0);

      INSERT INTO public.inventory_ledger (
        variant_id, location_id, to_shelf_id, movement_type, quantity, balance_after,
        reference_doc_type, reference_doc_id, operator_id
      )
      VALUES (
        v_ret.variant_id, v_loc_id, v_target_shelf_id, 'try_on_restock',
        v_item.quantity, v_balance_after, 'BOLT_DOCK_INWARD_RESTOCK',
        v_order.order_number, p_operator_id
      );

      v_pass_count := v_pass_count + 1;
    END IF;

    UPDATE public.order_items
    SET return_inwarded_at = timezone('utc'::text, now()),
        return_refund_mode = COALESCE(NULLIF(v_ret.refund_mode, ''), 'original_payment')
    WHERE id = v_item.id;
  END LOOP;

  RETURN jsonb_build_object(
    'success', true,
    'order_id', p_order_id,
    'total_inwarded', (v_pass_count + v_quarantine_count),
    'restocked_sellable', v_pass_count,
    'quarantined', v_quarantine_count,
    'skipped_duplicate', v_skipped_count
  );
END;
$$;

-- 8. STOREFRONT RETURN & EXCHANGE APPROVAL + DOCK INWARDING (Safeguards #3 & #4)
CREATE OR REPLACE FUNCTION public.approve_and_inward_return_request(
  p_return_request_id UUID,
  p_action TEXT,
  p_qc_condition TEXT DEFAULT 'accepted',
  p_target_shelf_id UUID DEFAULT NULL,
  p_operator_id UUID DEFAULT NULL,
  p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_req RECORD;
  v_order RECORD;
  v_item RECORD;
  v_loc_id UUID;
  v_target_shelf_id UUID;
  v_qrn_shelf_id UUID;
  v_repl_variant RECORD;
  v_repl_level RECORD;
  v_balance_after INT := 0;
  v_exchange_out_of_stock BOOLEAN := false;
  v_replacement_variant_id UUID := NULL;
BEGIN
  IF NOT public.check_is_staff() THEN
    RAISE EXCEPTION 'Unauthorized: Omnichannel staff credentials required.';
  END IF;

  SELECT * INTO v_req
  FROM public.return_requests
  WHERE id = p_return_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Return request % not found', p_return_request_id;
  END IF;

  IF p_action = 'reject' THEN
    UPDATE public.return_requests
    SET status = 'rejected',
        notes = COALESCE(p_notes, notes),
        updated_at = timezone('utc'::text, now())
    WHERE id = p_return_request_id;

    RETURN jsonb_build_object('success', true, 'status', 'rejected');

  ELSIF p_action = 'approve_pickup' THEN
    UPDATE public.return_requests
    SET status = 'pickup_scheduled',
        notes = COALESCE(p_notes, notes),
        updated_at = timezone('utc'::text, now())
    WHERE id = p_return_request_id;

    RETURN jsonb_build_object('success', true, 'status', 'pickup_scheduled');

  ELSIF p_action = 'inward_complete' THEN
    SELECT * INTO v_order FROM public.orders WHERE id = v_req.order_id FOR UPDATE;
    SELECT * INTO v_item FROM public.order_items WHERE id = v_req.order_item_id FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Associated order item % not found', v_req.order_item_id;
    END IF;

    IF v_item.return_inwarded_at IS NOT NULL THEN
      RETURN jsonb_build_object(
        'success', true,
        'already_inwarded', true,
        'status', v_req.status,
        'exchange_out_of_stock', false
      );
    END IF;

    v_loc_id := COALESCE(v_order.fulfillment_location_id, (
      SELECT id FROM public.locations WHERE is_active = true ORDER BY online_fulfillment_priority ASC LIMIT 1
    ));

    -- Putaway returned garment (Quarantine for damaged/pending_qc, Sellable shelf for accepted)
    IF p_qc_condition IN ('damaged', 'rejected_damaged', 'pending_qc') THEN
      v_qrn_shelf_id := public.resolve_quarantine_shelf_id(v_loc_id);
      v_target_shelf_id := COALESCE(p_target_shelf_id, v_qrn_shelf_id);

      INSERT INTO public.shelf_inventory (shelf_id, variant_id, quantity)
      VALUES (v_target_shelf_id, v_item.variant_id, v_item.quantity)
      ON CONFLICT (shelf_id, variant_id) DO UPDATE
      SET quantity = public.shelf_inventory.quantity + EXCLUDED.quantity,
          updated_at = timezone('utc'::text, now());

      SELECT COALESCE(MAX(on_hand), 0) INTO v_balance_after
      FROM public.inventory_levels
      WHERE location_id = v_loc_id AND variant_id = v_item.variant_id;
      v_balance_after := COALESCE(v_balance_after, 0);

      INSERT INTO public.inventory_ledger (
        variant_id, location_id, to_shelf_id, movement_type, quantity, balance_after,
        reference_doc_type, reference_doc_id, operator_id, notes
      )
      VALUES (
        v_item.variant_id, v_loc_id, v_target_shelf_id, 'quarantine_isolate',
        v_item.quantity, v_balance_after, 'STOREFRONT_RETURN_QUARANTINE',
        v_order.order_number, p_operator_id, p_notes
      );
    ELSE
      v_target_shelf_id := COALESCE(p_target_shelf_id, (
        SELECT s.id
        FROM public.shelves s
        JOIN public.location_zones lz ON lz.id = s.zone_id
        WHERE s.location_id = v_loc_id
          AND COALESCE(lz.type::TEXT, lz.zone_type::TEXT, 'bulk_storage') NOT IN ('quarantine', 'damaged_quarantine', 'courier_transit', 'fitting_room_quarantine')
          AND s.is_active = true
        ORDER BY s.coordinate ASC
        LIMIT 1
      ));

      IF v_target_shelf_id IS NULL THEN
        RAISE EXCEPTION 'No active sellable shelf found at location %', v_loc_id;
      END IF;

      INSERT INTO public.shelf_inventory (shelf_id, variant_id, quantity)
      VALUES (v_target_shelf_id, v_item.variant_id, v_item.quantity)
      ON CONFLICT (shelf_id, variant_id) DO UPDATE
      SET quantity = public.shelf_inventory.quantity + EXCLUDED.quantity,
          updated_at = timezone('utc'::text, now());

      SELECT COALESCE(MAX(on_hand), 0) INTO v_balance_after
      FROM public.inventory_levels
      WHERE location_id = v_loc_id AND variant_id = v_item.variant_id;
      v_balance_after := COALESCE(v_balance_after, 0);

      INSERT INTO public.inventory_ledger (
        variant_id, location_id, to_shelf_id, movement_type, quantity, balance_after,
        reference_doc_type, reference_doc_id, operator_id, notes
      )
      VALUES (
        v_item.variant_id, v_loc_id, v_target_shelf_id, 'pos_return_restock',
        v_item.quantity, v_balance_after, 'STOREFRONT_RETURN_RESTOCK',
        v_order.order_number, p_operator_id, p_notes
      );
    END IF;

    UPDATE public.order_items
    SET return_inwarded_at = timezone('utc'::text, now()),
        is_kept = false
    WHERE id = v_item.id;

    -- Safeguard #4: Non-blocking Exchange Stock Check
    IF v_req.request_type = 'exchange' AND v_req.replacement_size IS NOT NULL THEN
      SELECT * INTO v_repl_variant
      FROM public.product_variants
      WHERE product_id = v_item.product_id
        AND size = v_req.replacement_size
      LIMIT 1;

      IF NOT FOUND THEN
        v_exchange_out_of_stock := true;
      ELSE
        SELECT * INTO v_repl_level
        FROM public.inventory_levels
        WHERE location_id = v_loc_id AND variant_id = v_repl_variant.id
        FOR UPDATE;

        IF NOT FOUND OR v_repl_level.available < v_item.quantity THEN
          v_exchange_out_of_stock := true;
        ELSE
          v_replacement_variant_id := v_repl_variant.id;

          UPDATE public.inventory_levels
          SET reserved = reserved + v_item.quantity,
              updated_at = timezone('utc'::text, now())
          WHERE location_id = v_loc_id AND variant_id = v_repl_variant.id;

          INSERT INTO public.inventory_ledger (
            variant_id, location_id, movement_type, quantity, balance_after,
            reference_doc_type, reference_doc_id, operator_id, notes
          )
          VALUES (
            v_repl_variant.id, v_loc_id, 'online_reservation', v_item.quantity,
            GREATEST(0, v_repl_level.on_hand - (v_repl_level.reserved + v_item.quantity)),
            'EXCHANGE_RESERVATION', v_order.order_number, p_operator_id,
            'Reserved replacement size ' || v_req.replacement_size
          );
        END IF;
      END IF;
    END IF;

    IF v_exchange_out_of_stock THEN
      UPDATE public.return_requests
      SET status = 'approved',
          notes = TRIM(COALESCE(p_notes, notes, '') || ' [EXCHANGE_OUT_OF_STOCK: Replacement size unavailable; issue refund or store credit.]'),
          updated_at = timezone('utc'::text, now())
      WHERE id = p_return_request_id;
    ELSE
      UPDATE public.return_requests
      SET status = 'completed',
          notes = COALESCE(p_notes, notes),
          updated_at = timezone('utc'::text, now())
      WHERE id = p_return_request_id;
    END IF;

    RETURN jsonb_build_object(
      'success', true,
      'status', CASE WHEN v_exchange_out_of_stock THEN 'approved' ELSE 'completed' END,
      'exchange_out_of_stock', v_exchange_out_of_stock,
      'fallback_action', CASE WHEN v_exchange_out_of_stock THEN 'refund_or_store_credit' ELSE NULL END,
      'replacement_variant_id', v_replacement_variant_id
    );
  ELSE
    RAISE EXCEPTION 'Unknown return request action: %', p_action;
  END IF;
END;
$$;

-- 9. SHELF-BACKED INLINE INVENTORY ADJUSTMENT (Eliminates Matrix vs WMS Split-Brain)
CREATE OR REPLACE FUNCTION public.adjust_variant_stock_on_shelf(
  p_variant_id UUID,
  p_delta INT,
  p_location_id UUID DEFAULT NULL,
  p_shelf_id UUID DEFAULT NULL,
  p_operator_id UUID DEFAULT NULL,
  p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_loc_id UUID;
  v_shelf_id UUID;
  v_curr_qty INT := 0;
  v_next_qty INT := 0;
  v_new_stock INT := 0;
  v_product_id UUID;
  v_new_product_stock INT := 0;
BEGIN
  IF NOT public.check_is_staff() THEN
    RAISE EXCEPTION 'Unauthorized: Omnichannel staff credentials required.';
  END IF;

  SELECT product_id INTO v_product_id FROM public.product_variants WHERE id = p_variant_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Variant % not found', p_variant_id;
  END IF;

  v_loc_id := COALESCE(p_location_id, (
    SELECT id FROM public.locations WHERE is_active = true ORDER BY online_fulfillment_priority ASC LIMIT 1
  ));

  v_shelf_id := p_shelf_id;
  IF v_shelf_id IS NULL THEN
    SELECT si.shelf_id INTO v_shelf_id
    FROM public.shelf_inventory si
    JOIN public.shelves s ON s.id = si.shelf_id
    JOIN public.location_zones lz ON lz.id = s.zone_id
    WHERE s.location_id = v_loc_id
      AND si.variant_id = p_variant_id
      AND s.is_active = true
      AND COALESCE(lz.type::TEXT, lz.zone_type::TEXT, 'bulk_storage') NOT IN ('quarantine', 'damaged_quarantine', 'courier_transit', 'fitting_room_quarantine')
    ORDER BY si.quantity DESC, s.coordinate ASC
    LIMIT 1;
  END IF;

  IF v_shelf_id IS NULL THEN
    SELECT s.id INTO v_shelf_id
    FROM public.shelves s
    JOIN public.location_zones lz ON lz.id = s.zone_id
    WHERE s.location_id = v_loc_id
      AND s.is_active = true
      AND COALESCE(lz.type::TEXT, lz.zone_type::TEXT, 'bulk_storage') NOT IN ('quarantine', 'damaged_quarantine', 'courier_transit', 'fitting_room_quarantine')
    ORDER BY s.coordinate ASC
    LIMIT 1;
  END IF;

  IF v_shelf_id IS NULL THEN
    RAISE EXCEPTION 'No active sellable shelf found at location % for cycle count adjustment', v_loc_id;
  END IF;

  SELECT COALESCE(quantity, 0) INTO v_curr_qty
  FROM public.shelf_inventory
  WHERE shelf_id = v_shelf_id AND variant_id = p_variant_id
  FOR UPDATE;

  v_next_qty := GREATEST(0, COALESCE(v_curr_qty, 0) + p_delta);

  INSERT INTO public.shelf_inventory (shelf_id, variant_id, quantity)
  VALUES (v_shelf_id, p_variant_id, v_next_qty)
  ON CONFLICT (shelf_id, variant_id) DO UPDATE
  SET quantity = v_next_qty,
      updated_at = timezone('utc'::text, now());

  SELECT COALESCE(stock, 0) INTO v_new_stock FROM public.product_variants WHERE id = p_variant_id;
  SELECT COALESCE(SUM(stock), 0) INTO v_new_product_stock FROM public.product_variants WHERE product_id = v_product_id;

  UPDATE public.products SET stock = v_new_product_stock, updated_at = timezone('utc'::text, now()) WHERE id = v_product_id;

  INSERT INTO public.inventory_ledger (
    variant_id, location_id, to_shelf_id, movement_type, quantity, balance_after,
    reference_doc_type, reference_doc_id, operator_id, notes
  )
  VALUES (
    p_variant_id, v_loc_id, v_shelf_id, 'cycle_count_adjustment',
    p_delta, v_new_stock, 'CYCLE_COUNT_ADJUST', p_variant_id::text, p_operator_id,
    COALESCE(p_notes, 'Inventory Matrix shelf cycle adjustment')
  );

  RETURN jsonb_build_object(
    'success', true,
    'variant_id', p_variant_id,
    'shelf_id', v_shelf_id,
    'new_stock', v_new_stock,
    'product_id', v_product_id,
    'new_product_stock', v_new_product_stock
  );
END;
$$;
