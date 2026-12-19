-- ==============================================================================
-- Migration: 20261216_sprint1a_wms_ledger_rpc_integrity.sql
-- SPRINT 1A: DATABASE & RPC INTEGRITY (SINGLE SOURCE OF TRUTH)
--
-- Features & Safeguards:
-- 1. Pre-constraint drift audit & ledger reconciliation (clamps invalid counts,
--    logs cycle_count_adjustment variance entries, resyncs levels & variants).
-- 2. Single-source-of-truth trigger parity (shelf_inventory -> inventory_levels
--    excluding quarantine/transit -> product_variants.stock).
-- 3. Patches double-counting & zone-purity defects in:
--    - receive_split_grn_and_putaway (WAC, service_role/staff auth, quarantine routing)
--    - process_pos_checkout (trigger-derived stock, deterministic lock ordering)
--    - process_boris_return (condition-vs-zone validation, zero manual stock mutations)
--    - move_shelf_stock (COALESCE, canonical lock ordering, 0-row cleanup, paired ledger)
-- 4. Adds atomic cancel_order_and_restock RPC & removes legacy cancellation trigger.
-- 5. Enforces DB CHECK constraints & per-location composite UNIQUE(location_id, barcode).
-- 6. Creates api_idempotency_keys table for BFF idempotency.
-- ==============================================================================

-- 0. EXTEND ENUM VALUES & REMOVE LEGACY CANCELLATION TRIGGER
ALTER TYPE public.inventory_movement_type ADD VALUE IF NOT EXISTS 'grn_rejected_quarantine';
ALTER TYPE public.inventory_movement_type ADD VALUE IF NOT EXISTS 'order_cancellation_restock';

DROP TRIGGER IF EXISTS trigger_order_cancellation_inventory ON public.orders;
DROP FUNCTION IF EXISTS public.handle_order_cancellation_inventory();

-- Ensure check_is_staff() supports both service_role and staff profiles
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

-- ==============================================================================
-- 1. PRE-CONSTRAINT DRIFT AUDIT & RECONCILIATION
-- ==============================================================================
DO $$
DECLARE
  v_neg_shelf RECORD;
  v_pair RECORD;
  v_sellable_on_hand INT;
  v_all_shelf_qty INT;
  v_physical_ledger_qty INT;
  v_old_on_hand INT;
  v_old_reserved INT;
  v_clamped_reserved INT;
  v_variance INT;
BEGIN
  -- 1A. Clamp any negative shelf_inventory rows to 0 and delete zeroed rows if needed
  FOR v_neg_shelf IN
    SELECT si.id, si.shelf_id, si.variant_id, si.quantity, s.location_id
    FROM public.shelf_inventory si
    JOIN public.shelves s ON s.id = si.shelf_id
    WHERE si.quantity < 0
  LOOP
    UPDATE public.shelf_inventory
    SET quantity = 0,
        updated_at = timezone('utc'::text, now())
    WHERE id = v_neg_shelf.id;

    INSERT INTO public.inventory_ledger (
      variant_id,
      location_id,
      to_shelf_id,
      movement_type,
      quantity,
      balance_after,
      reference_doc_type,
      reference_doc_id,
      notes
    )
    VALUES (
      v_neg_shelf.variant_id,
      v_neg_shelf.location_id,
      v_neg_shelf.shelf_id,
      'cycle_count_adjustment',
      ABS(v_neg_shelf.quantity),
      0,
      'PRE_CONSTRAINT_CLAMP',
      'MIGRATION_20261216',
      'Clamped negative shelf_inventory quantity (' || v_neg_shelf.quantity || ') to 0'
    );
  END LOOP;

  -- 1B. Reconcile every (location_id, variant_id) across shelf_inventory and inventory_levels
  FOR v_pair IN
    SELECT DISTINCT s.location_id, si.variant_id
    FROM public.shelf_inventory si
    JOIN public.shelves s ON s.id = si.shelf_id
    UNION
    SELECT DISTINCT il.location_id, il.variant_id
    FROM public.inventory_levels il
  LOOP
    -- Total sellable on-hand across active, non-quarantine, non-transit bins
    SELECT COALESCE(SUM(si.quantity), 0)::INT INTO v_sellable_on_hand
    FROM public.shelf_inventory si
    JOIN public.shelves s ON s.id = si.shelf_id
    LEFT JOIN public.location_zones lz ON lz.id = s.zone_id
    WHERE s.location_id = v_pair.location_id
      AND si.variant_id = v_pair.variant_id
      AND s.is_active = true
      AND COALESCE(lz.type::TEXT, lz.zone_type::TEXT, 'bulk_storage')
          NOT IN ('quarantine', 'damaged_quarantine', 'courier_transit', 'fitting_room_quarantine');

    -- Total physical units across all bins (sellable + quarantine) at this location
    SELECT COALESCE(SUM(si.quantity), 0)::INT INTO v_all_shelf_qty
    FROM public.shelf_inventory si
    JOIN public.shelves s ON s.id = si.shelf_id
    WHERE s.location_id = v_pair.location_id
      AND si.variant_id = v_pair.variant_id;

    SELECT on_hand, reserved INTO v_old_on_hand, v_old_reserved
    FROM public.inventory_levels
    WHERE location_id = v_pair.location_id
      AND variant_id = v_pair.variant_id;

    IF NOT FOUND THEN
      IF v_sellable_on_hand > 0 THEN
        INSERT INTO public.inventory_levels (location_id, variant_id, on_hand, reserved)
        VALUES (v_pair.location_id, v_pair.variant_id, v_sellable_on_hand, 0);
      END IF;
    ELSE
      v_clamped_reserved := LEAST(GREATEST(0, COALESCE(v_old_reserved, 0)), v_sellable_on_hand);

      IF COALESCE(v_old_on_hand, 0) <> v_sellable_on_hand
         OR COALESCE(v_old_reserved, 0) <> v_clamped_reserved THEN
        UPDATE public.inventory_levels
        SET on_hand = v_sellable_on_hand,
            reserved = v_clamped_reserved,
            updated_at = timezone('utc'::text, now())
        WHERE location_id = v_pair.location_id
          AND variant_id = v_pair.variant_id;
      END IF;
    END IF;

    -- Reconcile physical ledger balance vs total shelf_inventory for this (location_id, variant_id)
    SELECT COALESCE(SUM(quantity), 0)::INT INTO v_physical_ledger_qty
    FROM public.inventory_ledger
    WHERE location_id = v_pair.location_id
      AND variant_id = v_pair.variant_id
      AND movement_type NOT IN ('online_reservation', 'allocation_reserved');

    v_variance := v_all_shelf_qty - v_physical_ledger_qty;

    IF v_variance <> 0 THEN
      INSERT INTO public.inventory_ledger (
        variant_id,
        location_id,
        movement_type,
        quantity,
        balance_after,
        reference_doc_type,
        reference_doc_id,
        notes
      )
      VALUES (
        v_pair.variant_id,
        v_pair.location_id,
        'cycle_count_adjustment',
        v_variance,
        v_sellable_on_hand,
        'PRE_CONSTRAINT_RECONCILIATION',
        'MIGRATION_20261216',
        'Reconciled ledger variance against shelf_inventory (old_on_hand='
          || COALESCE(v_old_on_hand, 0) || ', sellable=' || v_sellable_on_hand
          || ', all_bins=' || v_all_shelf_qty || ')'
      );
    END IF;
  END LOOP;

  -- 1C. Resync product_variants.stock and products.stock from inventory_levels.available
  UPDATE public.product_variants pv
  SET stock = COALESCE((
        SELECT SUM(il.available)
        FROM public.inventory_levels il
        WHERE il.variant_id = pv.id
      ), 0),
      updated_at = timezone('utc'::text, now());

  UPDATE public.products p
  SET stock = COALESCE((
        SELECT SUM(pv.stock)
        FROM public.product_variants pv
        WHERE pv.product_id = p.id
      ), 0),
      updated_at = timezone('utc'::text, now());
END $$;

-- ==============================================================================
-- 2. SINGLE-SOURCE-OF-TRUTH TRIGGER PARITY
-- ==============================================================================
CREATE OR REPLACE FUNCTION public.sync_shelf_to_inventory_levels()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_variant_id UUID;
  v_location_id UUID;
  v_old_location_id UUID;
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
    SELECT COALESCE(SUM(si.quantity), 0)::INTEGER INTO v_total_sellable_on_hand
    FROM public.shelf_inventory si
    JOIN public.shelves s ON s.id = si.shelf_id
    LEFT JOIN public.location_zones lz ON lz.id = s.zone_id
    WHERE s.location_id = v_location_id
      AND si.variant_id = v_variant_id
      AND s.is_active = true
      AND COALESCE(lz.type::TEXT, lz.zone_type::TEXT, 'bulk_storage')
          NOT IN ('quarantine', 'damaged_quarantine', 'courier_transit', 'fitting_room_quarantine');

    INSERT INTO public.inventory_levels (location_id, variant_id, on_hand, reserved)
    VALUES (v_location_id, v_variant_id, v_total_sellable_on_hand, 0)
    ON CONFLICT (location_id, variant_id) DO UPDATE
    SET on_hand = v_total_sellable_on_hand,
        updated_at = timezone('utc'::text, now());
  END IF;

  -- Handle rare shelf_id relocation via UPDATE across locations
  IF (TG_OP = 'UPDATE') AND (OLD.shelf_id IS DISTINCT FROM NEW.shelf_id) THEN
    SELECT location_id INTO v_old_location_id FROM public.shelves WHERE id = OLD.shelf_id;
    IF v_old_location_id IS NOT NULL AND v_old_location_id IS DISTINCT FROM v_location_id THEN
      SELECT COALESCE(SUM(si.quantity), 0)::INTEGER INTO v_total_sellable_on_hand
      FROM public.shelf_inventory si
      JOIN public.shelves s ON s.id = si.shelf_id
      LEFT JOIN public.location_zones lz ON lz.id = s.zone_id
      WHERE s.location_id = v_old_location_id
        AND si.variant_id = OLD.variant_id
        AND s.is_active = true
        AND COALESCE(lz.type::TEXT, lz.zone_type::TEXT, 'bulk_storage')
            NOT IN ('quarantine', 'damaged_quarantine', 'courier_transit', 'fitting_room_quarantine');

      INSERT INTO public.inventory_levels (location_id, variant_id, on_hand, reserved)
      VALUES (v_old_location_id, OLD.variant_id, v_total_sellable_on_hand, 0)
      ON CONFLICT (location_id, variant_id) DO UPDATE
      SET on_hand = v_total_sellable_on_hand,
          updated_at = timezone('utc'::text, now());
    END IF;
  END IF;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trigger_sync_shelf_to_inventory_levels ON public.shelf_inventory;
CREATE TRIGGER trigger_sync_shelf_to_inventory_levels
  AFTER INSERT OR UPDATE OR DELETE ON public.shelf_inventory
  FOR EACH ROW EXECUTE PROCEDURE public.sync_shelf_to_inventory_levels();

CREATE OR REPLACE FUNCTION public.sync_inventory_levels_to_variants()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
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
    SELECT COALESCE(SUM(available), 0)::INTEGER INTO v_total_available
    FROM public.inventory_levels
    WHERE variant_id = v_target_variant_id;

    UPDATE public.product_variants
    SET stock = v_total_available,
        updated_at = timezone('utc'::text, now())
    WHERE id = v_target_variant_id;
  END IF;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trigger_sync_inventory_levels_to_variants ON public.inventory_levels;
CREATE TRIGGER trigger_sync_inventory_levels_to_variants
  AFTER INSERT OR UPDATE OF on_hand, reserved, available OR DELETE ON public.inventory_levels
  FOR EACH ROW EXECUTE PROCEDURE public.sync_inventory_levels_to_variants();

-- ==============================================================================
-- 3. PATCH BROKEN & DOUBLE-COUNTING RPCS
-- ==============================================================================

-- 3A. receive_split_grn_and_putaway:
--     - Authorizes service_role OR check_is_staff()
--     - Eliminates manual inventory_levels / product_variants.stock updates (triggers derive)
--     - Computes Weighted Average Cost (WAC) on product_variants.cost_price
--     - Enforces zone purity & routes rejected units strictly to quarantine + ledger
CREATE OR REPLACE FUNCTION public.receive_split_grn_and_putaway(
  p_po_id UUID,
  p_challan_number VARCHAR(50),
  p_operator_id UUID DEFAULT NULL,
  p_splits JSONB DEFAULT '[]'::JSONB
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
  v_incoming_unit_cost NUMERIC(10, 2);
  v_new_wac NUMERIC(10, 2);
  v_current_loc_on_hand INT := 0;
  v_total_accepted INT := 0;
  v_total_rejected INT := 0;
  v_qty_accepted INT := 0;
  v_qty_rejected INT := 0;
  v_grn_id UUID;
  v_all_received BOOLEAN := TRUE;
  v_safe_operator_id UUID := NULL;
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

      -- Resolve & lock target shelf with zone metadata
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

      -- A. Record GRN Line Item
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

      -- B. Accepted Putaway (Must land in sellable zone; triggers sync inventory_levels & variant stock)
      IF v_qty_accepted > 0 THEN
        IF v_is_non_sellable THEN
          RAISE EXCEPTION 'ZONE_PURITY_VIOLATION: Accepted GRN units cannot be put away into non-sellable zone (%) on shelf %',
            v_zone_type, v_split.shelf_id;
        END IF;

        v_total_accepted := v_total_accepted + v_qty_accepted;

        -- Lock variant row & compute Weighted Average Cost (WAC) BEFORE shelf upsert updates on_hand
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
        v_new_wac := ROUND(
          ((v_existing_on_hand * COALESCE(v_variant.cost_price, 0)) + (v_qty_accepted * v_incoming_unit_cost))
          / NULLIF(v_existing_on_hand + v_qty_accepted, 0),
          2
        );

        UPDATE public.product_variants
        SET cost_price = COALESCE(v_new_wac, cost_price),
            updated_at = timezone('utc'::text, now())
        WHERE id = v_item.variant_id;

        -- Upsert shelf_inventory ONLY (triggers derive inventory_levels.on_hand & product_variants.stock)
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
          'Accepted GRN putaway (WAC: ' || COALESCE(v_new_wac, 0) || ')'
        );
      END IF;

      -- C. Rejected Units (Strictly routed to active quarantine bin; raises exception if missing)
      IF v_qty_rejected > 0 THEN
        v_total_rejected := v_total_rejected + v_qty_rejected;

        IF v_zone_type IN ('quarantine', 'damaged_quarantine') THEN
          v_qrn_shelf_id := v_split.shelf_id;
        ELSE
          v_qrn_shelf_id := public.resolve_quarantine_shelf_id(v_split.location_id);
        END IF;

        -- Upsert quarantine shelf_inventory (trigger excludes quarantine from sellable on_hand)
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

    -- Update PO Item Received Qty (accepted units)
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

  RETURN jsonb_build_object(
    'success', true,
    'grn_id', v_grn_id,
    'grn_number', v_grn_number,
    'total_accepted', v_total_accepted,
    'total_rejected', v_total_rejected,
    'po_status', CASE WHEN v_all_received THEN 'received' ELSE 'partially_received' END
  );
END;
$$;

-- 3B. process_pos_checkout:
--     - Deterministic (shelf_id ASC, variant_id ASC) row locking
--     - Respects reserved stock (available = on_hand - reserved >= quantity)
--     - Eliminates manual inventory_levels / product_variants.stock updates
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

  -- Deterministic row-level locking across all (shelf_id, variant_id) & inventory_levels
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

  -- Sequential Order & Invoice Numbers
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

    -- Verify shelf is active sellable bin at p_location_id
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

    -- Deduct shelf_inventory ONLY (triggers sync inventory_levels.on_hand & product_variants.stock)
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

-- 3C. process_boris_return:
--     - Validates p_target_shelf_id zone strictly matches p_condition
--     - Removes manual inventory_levels & product_variants.stock mutations
CREATE OR REPLACE FUNCTION public.process_boris_return(
  p_order_id UUID,
  p_order_item_id UUID,
  p_location_id UUID,
  p_target_shelf_id UUID,
  p_condition public.qc_status,
  p_refund_mode VARCHAR(20),
  p_operator_id UUID,
  p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_item RECORD;
  v_shelf RECORD;
  v_is_quarantine_zone BOOLEAN;
  v_loc_on_hand INT := 0;
  v_movement public.inventory_movement_type;
  v_safe_operator_id UUID := NULL;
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

  -- 1. Verify target shelf & zone purity against p_condition
  SELECT s.id, COALESCE(lz.type::TEXT, lz.zone_type::TEXT, 'bulk_storage') AS zone_type
  INTO v_shelf
  FROM public.shelves s
  LEFT JOIN public.location_zones lz ON lz.id = s.zone_id
  WHERE s.id = p_target_shelf_id
    AND s.location_id = p_location_id
    AND s.is_active = true
  FOR UPDATE OF s;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVALID_SHELF: Target shelf % is not an active bin at location %', p_target_shelf_id, p_location_id;
  END IF;

  v_is_quarantine_zone := v_shelf.zone_type IN ('quarantine', 'damaged_quarantine', 'fitting_room_quarantine');

  IF p_condition = 'accepted' THEN
    IF v_is_quarantine_zone OR v_shelf.zone_type = 'courier_transit' THEN
      RAISE EXCEPTION 'ZONE_PURITY_VIOLATION: Accepted BORIS return must be restocked to an active sellable shelf, not %',
        v_shelf.zone_type;
    END IF;
    v_movement := 'pos_return_restock'::public.inventory_movement_type;
  ELSE
    IF NOT v_is_quarantine_zone THEN
      RAISE EXCEPTION 'ZONE_PURITY_VIOLATION: Damaged or pending_qc BORIS return (%) must be routed to a quarantine shelf, not %',
        p_condition, v_shelf.zone_type;
    END IF;
    v_movement := 'damaged_quarantine'::public.inventory_movement_type;
  END IF;

  -- 2. Lock Order Item & prevent duplicate return restocking
  SELECT * INTO v_item
  FROM public.order_items
  WHERE id = p_order_item_id AND order_id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order item % not found in order %', p_order_item_id, p_order_id;
  END IF;

  IF v_item.return_inwarded_at IS NOT NULL THEN
    RAISE EXCEPTION 'DUPLICATE_RETURN: Order item % has already been inwarded at %', p_order_item_id, v_item.return_inwarded_at;
  END IF;

  UPDATE public.order_items
  SET is_kept = false,
      try_on_decision = 'rejected',
      rejection_reason = COALESCE(p_notes, 'BORIS in-store return'),
      return_inwarded_at = timezone('utc'::text, now()),
      return_refund_mode = p_refund_mode
  WHERE id = p_order_item_id;

  -- 3. Upsert shelf_inventory ONLY (triggers derive inventory_levels & product_variants.stock)
  INSERT INTO public.shelf_inventory (shelf_id, variant_id, quantity, updated_at)
  VALUES (p_target_shelf_id, v_item.variant_id, v_item.quantity, timezone('utc'::text, now()))
  ON CONFLICT (shelf_id, variant_id) DO UPDATE
  SET quantity = COALESCE(public.shelf_inventory.quantity, 0) + v_item.quantity,
      updated_at = timezone('utc'::text, now());

  SELECT COALESCE(on_hand, 0) INTO v_loc_on_hand
  FROM public.inventory_levels
  WHERE location_id = p_location_id AND variant_id = v_item.variant_id;
  v_loc_on_hand := COALESCE(v_loc_on_hand, 0);

  INSERT INTO public.inventory_ledger (
    variant_id, location_id, to_shelf_id, movement_type,
    quantity, balance_after, reference_doc_type, reference_doc_id, operator_id, notes
  ) VALUES (
    v_item.variant_id, p_location_id, p_target_shelf_id, v_movement,
    v_item.quantity, v_loc_on_hand, 'BORIS_RETURN', p_order_id::TEXT, v_safe_operator_id, p_notes
  );

  RETURN jsonb_build_object(
    'success', true,
    'refund_mode', p_refund_mode,
    'restocked_shelf_id', p_target_shelf_id,
    'condition', p_condition,
    'location_on_hand', v_loc_on_hand
  );
END;
$$;

-- 3D. move_shelf_stock:
--     - COALESCE nullable quantities
--     - Canonical LEAST/GREATEST shelf locking
--     - Deletes source shelf_inventory row when quantity reaches 0
--     - Protects reserved stock when moving sellable -> quarantine
--     - Paired double-entry ledger rows (net sum = 0 across physical shelves)
CREATE OR REPLACE FUNCTION public.move_shelf_stock(
  p_location_id UUID,
  p_from_shelf_id UUID,
  p_to_shelf_id UUID,
  p_variant_id UUID,
  p_quantity INT,
  p_operator_id UUID,
  p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_first_shelf UUID;
  v_second_shelf UUID;
  v_from_zone TEXT;
  v_to_zone TEXT;
  v_from_is_non_sellable BOOLEAN;
  v_to_is_non_sellable BOOLEAN;
  v_source_qty INT := 0;
  v_loc_level RECORD;
  v_loc_on_hand INT := 0;
  v_safe_operator_id UUID := NULL;
BEGIN
  IF NOT (
    current_setting('request.jwt.claim.role', true) = 'service_role'
    OR public.check_is_staff()
  ) THEN
    RAISE EXCEPTION 'Unauthorized: Omnichannel staff credentials required.';
  END IF;

  IF p_quantity IS NULL OR p_quantity <= 0 THEN
    RAISE EXCEPTION 'Transfer quantity must be greater than zero.';
  END IF;

  IF p_from_shelf_id = p_to_shelf_id THEN
    RAISE EXCEPTION 'Source and destination shelf cannot be identical.';
  END IF;

  IF p_operator_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.users WHERE id = p_operator_id) THEN
    v_safe_operator_id := p_operator_id;
  END IF;

  -- Canonical lock order on shelves & shelf_inventory to eliminate deadlocks
  v_first_shelf := LEAST(p_from_shelf_id, p_to_shelf_id);
  v_second_shelf := GREATEST(p_from_shelf_id, p_to_shelf_id);

  PERFORM 1 FROM public.shelves WHERE id = v_first_shelf AND location_id = p_location_id AND is_active = true FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Shelf % is missing or inactive at location %', v_first_shelf, p_location_id;
  END IF;

  PERFORM 1 FROM public.shelves WHERE id = v_second_shelf AND location_id = p_location_id AND is_active = true FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Shelf % is missing or inactive at location %', v_second_shelf, p_location_id;
  END IF;

  PERFORM 1 FROM public.shelf_inventory WHERE shelf_id = v_first_shelf AND variant_id = p_variant_id FOR UPDATE;
  PERFORM 1 FROM public.shelf_inventory WHERE shelf_id = v_second_shelf AND variant_id = p_variant_id FOR UPDATE;

  SELECT COALESCE(lz.type::TEXT, lz.zone_type::TEXT, 'bulk_storage') INTO v_from_zone
  FROM public.shelves s
  LEFT JOIN public.location_zones lz ON lz.id = s.zone_id
  WHERE s.id = p_from_shelf_id;

  SELECT COALESCE(lz.type::TEXT, lz.zone_type::TEXT, 'bulk_storage') INTO v_to_zone
  FROM public.shelves s
  LEFT JOIN public.location_zones lz ON lz.id = s.zone_id
  WHERE s.id = p_to_shelf_id;

  v_from_is_non_sellable := v_from_zone IN ('quarantine', 'damaged_quarantine', 'courier_transit', 'fitting_room_quarantine');
  v_to_is_non_sellable := v_to_zone IN ('quarantine', 'damaged_quarantine', 'courier_transit', 'fitting_room_quarantine');

  SELECT COALESCE(quantity, 0) INTO v_source_qty
  FROM public.shelf_inventory
  WHERE shelf_id = p_from_shelf_id AND variant_id = p_variant_id;
  v_source_qty := COALESCE(v_source_qty, 0);

  IF v_source_qty < p_quantity THEN
    RAISE EXCEPTION 'Insufficient stock on source shelf. Available: %, Requested: %', v_source_qty, p_quantity;
  END IF;

  -- Guard reserved stock when moving from sellable -> quarantine/non-sellable
  IF (NOT v_from_is_non_sellable) AND v_to_is_non_sellable THEN
    SELECT COALESCE(on_hand, 0) AS on_hand, COALESCE(reserved, 0) AS reserved
    INTO v_loc_level
    FROM public.inventory_levels
    WHERE location_id = p_location_id AND variant_id = p_variant_id
    FOR UPDATE;

    IF (COALESCE(v_loc_level.on_hand, 0) - COALESCE(v_loc_level.reserved, 0)) < p_quantity THEN
      RAISE EXCEPTION 'INSUFFICIENT_UNRESERVED_STOCK: Cannot move % units to %; % units are reserved for open orders',
        p_quantity, v_to_zone, COALESCE(v_loc_level.reserved, 0);
    END IF;
  END IF;

  -- Deduct source (DELETE row cleanly when quantity reaches 0)
  IF v_source_qty = p_quantity THEN
    DELETE FROM public.shelf_inventory
    WHERE shelf_id = p_from_shelf_id AND variant_id = p_variant_id;
  ELSE
    UPDATE public.shelf_inventory
    SET quantity = v_source_qty - p_quantity,
        updated_at = timezone('utc'::text, now())
    WHERE shelf_id = p_from_shelf_id AND variant_id = p_variant_id;
  END IF;

  -- Increment destination
  INSERT INTO public.shelf_inventory (shelf_id, variant_id, quantity, updated_at)
  VALUES (p_to_shelf_id, p_variant_id, p_quantity, timezone('utc'::text, now()))
  ON CONFLICT (shelf_id, variant_id) DO UPDATE
  SET quantity = COALESCE(public.shelf_inventory.quantity, 0) + p_quantity,
      updated_at = timezone('utc'::text, now());

  SELECT COALESCE(on_hand, 0) INTO v_loc_on_hand
  FROM public.inventory_levels
  WHERE location_id = p_location_id AND variant_id = p_variant_id;
  v_loc_on_hand := COALESCE(v_loc_on_hand, 0);

  -- Paired double-entry ledger rows (net quantity = 0 across total shelf_inventory)
  INSERT INTO public.inventory_ledger (
    variant_id, location_id, from_shelf_id, to_shelf_id,
    movement_type, quantity, balance_after, reference_doc_type,
    reference_doc_id, operator_id, notes
  ) VALUES (
    p_variant_id, p_location_id, p_from_shelf_id, NULL,
    'shelf_transfer'::public.inventory_movement_type, -p_quantity, v_loc_on_hand, 'SHELF_RELOCATION_OUT',
    p_from_shelf_id::TEXT || '->' || p_to_shelf_id::TEXT, v_safe_operator_id,
    COALESCE(p_notes, 'Shelf relocation out (' || v_from_zone || ')')
  );

  INSERT INTO public.inventory_ledger (
    variant_id, location_id, from_shelf_id, to_shelf_id,
    movement_type, quantity, balance_after, reference_doc_type,
    reference_doc_id, operator_id, notes
  ) VALUES (
    p_variant_id, p_location_id, NULL, p_to_shelf_id,
    CASE WHEN v_to_is_non_sellable THEN 'quarantine_isolate'::public.inventory_movement_type ELSE 'shelf_transfer'::public.inventory_movement_type END,
    p_quantity, v_loc_on_hand, 'SHELF_RELOCATION_IN',
    p_from_shelf_id::TEXT || '->' || p_to_shelf_id::TEXT, v_safe_operator_id,
    COALESCE(p_notes, 'Shelf relocation in (' || v_to_zone || ')')
  );

  RETURN jsonb_build_object(
    'success', true,
    'quantity_moved', p_quantity,
    'location_on_hand', v_loc_on_hand
  );
END;
$$;

-- ==============================================================================
-- 4. ATOMIC ORDER CANCELLATION RPC (cancel_order_and_restock)
-- ==============================================================================
CREATE OR REPLACE FUNCTION public.cancel_order_and_restock(
  p_order_id UUID,
  p_operator_id UUID DEFAULT NULL,
  p_reason TEXT DEFAULT 'Order cancelled'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_order RECORD;
  v_item RECORD;
  v_loc_id UUID;
  v_restock_shelf_id UUID;
  v_loc_level RECORD;
  v_balance_after INT := 0;
  v_restocked_picked_units INT := 0;
  v_released_reserved_units INT := 0;
  v_safe_operator_id UUID := NULL;
  v_void_result JSONB := NULL;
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

  -- Lock order row
  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND: Order % does not exist', p_order_id;
  END IF;

  IF v_order.status IN ('cancelled', 'delivered') THEN
    RAISE EXCEPTION 'INVALID_ORDER_STATE: Order % cannot be cancelled from status %',
      COALESCE(v_order.order_number, p_order_id::TEXT), v_order.status;
  END IF;

  v_loc_id := COALESCE(
    v_order.fulfillment_location_id,
    v_order.source_location_id,
    (SELECT id FROM public.locations WHERE is_active = true ORDER BY online_fulfillment_priority ASC LIMIT 1)
  );

  -- Process each order line item
  FOR v_item IN
    SELECT *
    FROM public.order_items
    WHERE order_id = p_order_id
    ORDER BY id ASC
    FOR UPDATE
  LOOP
    -- Skip items already rejected/returned
    IF v_item.is_kept = false THEN
      CONTINUE;
    END IF;

    IF v_item.picked_from_shelf_id IS NOT NULL THEN
      -- Item was physically picked from a shelf: return to original shelf if active sellable, else staging/receiving bin
      SELECT s.id INTO v_restock_shelf_id
      FROM public.shelves s
      LEFT JOIN public.location_zones lz ON lz.id = s.zone_id
      WHERE s.id = v_item.picked_from_shelf_id
        AND s.location_id = v_loc_id
        AND s.is_active = true
        AND COALESCE(lz.type::TEXT, lz.zone_type::TEXT, 'bulk_storage')
            NOT IN ('quarantine', 'damaged_quarantine', 'courier_transit', 'fitting_room_quarantine');

      IF v_restock_shelf_id IS NULL THEN
        SELECT s.id INTO v_restock_shelf_id
        FROM public.shelves s
        LEFT JOIN public.location_zones lz ON lz.id = s.zone_id
        WHERE s.location_id = v_loc_id
          AND s.is_active = true
          AND COALESCE(lz.type::TEXT, lz.zone_type::TEXT, 'bulk_storage')
              NOT IN ('quarantine', 'damaged_quarantine', 'courier_transit', 'fitting_room_quarantine')
        ORDER BY CASE COALESCE(lz.type::TEXT, lz.zone_type::TEXT, 'bulk_storage')
          WHEN 'receiving_dock' THEN 0
          WHEN 'packing_bay' THEN 1
          WHEN 'backroom_stock' THEN 2
          WHEN 'bulk_storage' THEN 3
          ELSE 4
        END, s.coordinate ASC
        LIMIT 1;
      END IF;

      IF v_restock_shelf_id IS NULL THEN
        RAISE EXCEPTION 'NO_SELLABLE_BIN: Location % has no active sellable bin for cancellation restock', v_loc_id;
      END IF;

      -- Upsert shelf_inventory ONLY (triggers derive inventory_levels.on_hand & product_variants.stock)
      INSERT INTO public.shelf_inventory (shelf_id, variant_id, quantity, updated_at)
      VALUES (v_restock_shelf_id, v_item.variant_id, v_item.quantity, timezone('utc'::text, now()))
      ON CONFLICT (shelf_id, variant_id) DO UPDATE
      SET quantity = COALESCE(public.shelf_inventory.quantity, 0) + EXCLUDED.quantity,
          updated_at = timezone('utc'::text, now());

      SELECT COALESCE(on_hand, 0) INTO v_balance_after
      FROM public.inventory_levels
      WHERE location_id = v_loc_id AND variant_id = v_item.variant_id;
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
      ) VALUES (
        v_item.variant_id,
        v_loc_id,
        v_restock_shelf_id,
        'order_cancellation_restock'::public.inventory_movement_type,
        v_item.quantity,
        v_balance_after,
        'ORDER_CANCEL_RESTOCK',
        COALESCE(v_order.order_number, v_order.id::TEXT),
        v_safe_operator_id,
        COALESCE(NULLIF(trim(COALESCE(p_reason, '')), ''), 'Order cancelled after pick; restocked to shelf')
      );

      v_restocked_picked_units := v_restocked_picked_units + v_item.quantity;
    ELSE
      -- Unpicked item: release reservation cleanly from inventory_levels (triggers update variant stock)
      SELECT on_hand, reserved INTO v_loc_level
      FROM public.inventory_levels
      WHERE location_id = v_loc_id AND variant_id = v_item.variant_id
      FOR UPDATE;

      IF FOUND THEN
        UPDATE public.inventory_levels
        SET reserved = GREATEST(0, reserved - v_item.quantity),
            updated_at = timezone('utc'::text, now())
        WHERE location_id = v_loc_id AND variant_id = v_item.variant_id;

        v_balance_after := GREATEST(0, COALESCE(v_loc_level.on_hand, 0) - GREATEST(0, COALESCE(v_loc_level.reserved, 0) - v_item.quantity));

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
        ) VALUES (
          v_item.variant_id,
          v_loc_id,
          'online_reservation'::public.inventory_movement_type,
          -LEAST(v_item.quantity, GREATEST(0, COALESCE(v_loc_level.reserved, 0))),
          v_balance_after,
          'ORDER_CANCEL_RELEASE',
          COALESCE(v_order.order_number, v_order.id::TEXT),
          v_safe_operator_id,
          COALESCE(NULLIF(trim(COALESCE(p_reason, '')), ''), 'Order cancelled prior to pick; reservation released')
        );

        v_released_reserved_units := v_released_reserved_units + v_item.quantity;
      END IF;
    END IF;
  END LOOP;

  -- Void any applied promotion redemption cleanly if void_order_promotion_redemption exists
  IF EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'void_order_promotion_redemption'
  ) THEN
    v_void_result := public.void_order_promotion_redemption(p_order_id);
  END IF;

  UPDATE public.orders
  SET status = 'cancelled'::public.order_status,
      delivery_notes = CASE
        WHEN NULLIF(trim(COALESCE(p_reason, '')), '') IS NOT NULL
          THEN COALESCE(NULLIF(delivery_notes, '') || E'\n', '') || '[Cancelled]: ' || trim(p_reason)
        ELSE delivery_notes
      END,
      updated_at = timezone('utc'::text, now())
  WHERE id = p_order_id;

  RETURN jsonb_build_object(
    'success', true,
    'order_id', p_order_id,
    'order_number', v_order.order_number,
    'status', 'cancelled',
    'restocked_picked_units', v_restocked_picked_units,
    'released_reserved_units', v_released_reserved_units,
    'promotion_voided', v_void_result
  );
END;
$$;

-- ==============================================================================
-- 5. DATABASE INVARIANT CONSTRAINTS & MULTI-HUB BARCODE UNIQUENESS
-- ==============================================================================
DO $$
DECLARE
  v_con RECORD;
  v_idx RECORD;
BEGIN
  -- 5A. shelf_inventory non-negative CHECK
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.shelf_inventory'::regclass
      AND conname = 'chk_shelf_inventory_non_negative'
  ) THEN
    ALTER TABLE public.shelf_inventory
      ADD CONSTRAINT chk_shelf_inventory_non_negative CHECK (quantity >= 0);
  END IF;

  -- 5B. inventory_levels non-negative & reserved <= on_hand CHECKs
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.inventory_levels'::regclass
      AND conname = 'chk_inventory_levels_on_hand_non_negative'
  ) THEN
    ALTER TABLE public.inventory_levels
      ADD CONSTRAINT chk_inventory_levels_on_hand_non_negative CHECK (on_hand >= 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.inventory_levels'::regclass
      AND conname = 'chk_inventory_levels_reserved_non_negative'
  ) THEN
    ALTER TABLE public.inventory_levels
      ADD CONSTRAINT chk_inventory_levels_reserved_non_negative CHECK (reserved >= 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.inventory_levels'::regclass
      AND conname = 'chk_inventory_levels_reserved_lte_on_hand'
  ) THEN
    ALTER TABLE public.inventory_levels
      ADD CONSTRAINT chk_inventory_levels_reserved_lte_on_hand CHECK (reserved <= on_hand);
  END IF;

  -- 5C. Replace any global UNIQUE constraint / unique index on shelves(barcode)
  --     with composite UNIQUE(location_id, barcode)
  FOR v_con IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = ANY(con.conkey)
    WHERE con.conrelid = 'public.shelves'::regclass
      AND con.contype = 'u'
      AND array_length(con.conkey, 1) = 1
      AND att.attname = 'barcode'
  LOOP
    EXECUTE format('ALTER TABLE public.shelves DROP CONSTRAINT IF EXISTS %I', v_con.conname);
  END LOOP;

  FOR v_idx IN
    SELECT i.relname AS index_name
    FROM pg_index ix
    JOIN pg_class i ON i.oid = ix.indexrelid
    JOIN pg_attribute a ON a.attrelid = ix.indrelid AND a.attnum = ix.indkey[0]
    WHERE ix.indrelid = 'public.shelves'::regclass
      AND ix.indisunique = true
      AND ix.indisprimary = false
      AND ix.indnkeyatts = 1
      AND a.attname = 'barcode'
  LOOP
    EXECUTE format('DROP INDEX IF EXISTS public.%I', v_idx.index_name);
  END LOOP;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.shelves'::regclass
      AND conname = 'uq_shelves_location_barcode'
  ) THEN
    ALTER TABLE public.shelves
      ADD CONSTRAINT uq_shelves_location_barcode UNIQUE (location_id, barcode);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_shelves_barcode ON public.shelves(barcode);

-- ==============================================================================
-- 6. IDEMPOTENCY KEYS TABLE FOR BFF MIDDLEWARE
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.api_idempotency_keys (
  idempotency_key TEXT PRIMARY KEY,
  endpoint TEXT NOT NULL,
  operator_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  response_status INT,
  response_body JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_api_idempotency_keys_created_at
  ON public.api_idempotency_keys(created_at DESC);

ALTER TABLE public.api_idempotency_keys ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff manage api_idempotency_keys" ON public.api_idempotency_keys;
CREATE POLICY "Staff manage api_idempotency_keys"
  ON public.api_idempotency_keys FOR ALL
  TO authenticated
  USING (public.check_is_staff())
  WITH CHECK (public.check_is_staff());

-- Grants & PostgREST Schema Reload
GRANT EXECUTE ON FUNCTION public.receive_split_grn_and_putaway(UUID, VARCHAR, UUID, JSONB)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.process_pos_checkout(UUID, UUID, UUID, UUID, JSONB, JSONB, public.pos_payment_method, JSONB, NUMERIC, NUMERIC, NUMERIC, NUMERIC, BOOLEAN, JSONB)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.process_boris_return(UUID, UUID, UUID, UUID, public.qc_status, VARCHAR, UUID, TEXT)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.move_shelf_stock(UUID, UUID, UUID, UUID, INT, UUID, TEXT)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cancel_order_and_restock(UUID, UUID, TEXT)
  TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
