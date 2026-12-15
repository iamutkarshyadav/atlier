-- ==============================================================================
-- Migration: 20261204_quarantine_release_and_writeoff.sql
-- QUARANTINE RELEASE & SHRINKAGE WRITE-OFF AUDIT RPCs
-- ==============================================================================

-- 1. Extend inventory_movement_type enum cleanly
DO $$ BEGIN
  ALTER TYPE public.inventory_movement_type ADD VALUE IF NOT EXISTS 'quarantine_release';
  ALTER TYPE public.inventory_movement_type ADD VALUE IF NOT EXISTS 'shrinkage_writeoff';
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- 2. Release Quarantine Stock to an Active Sellable Shelf
CREATE OR REPLACE FUNCTION public.release_quarantine_stock(
  p_location_id UUID,
  p_quarantine_shelf_id UUID,
  p_target_shelf_id UUID,
  p_variant_id UUID,
  p_quantity INT,
  p_operator_id UUID DEFAULT NULL,
  p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_qrn_qty INT := 0;
  v_balance_after INT := 0;
  v_product_id UUID;
  v_new_variant_stock INT := 0;
BEGIN
  IF NOT public.check_is_staff() THEN
    RAISE EXCEPTION 'Unauthorized: Omnichannel staff credentials required.';
  END IF;

  IF p_quantity IS NULL OR p_quantity <= 0 THEN
    RAISE EXCEPTION 'Release quantity must be greater than 0';
  END IF;

  -- Verify source shelf is an active quarantine shelf at p_location_id
  IF NOT EXISTS (
    SELECT 1
    FROM public.shelves s
    JOIN public.location_zones lz ON lz.id = s.zone_id
    WHERE s.id = p_quarantine_shelf_id
      AND s.location_id = p_location_id
      AND s.is_active = true
      AND COALESCE(lz.type::TEXT, lz.zone_type::TEXT, 'bulk_storage') IN ('quarantine', 'damaged_quarantine')
  ) THEN
    RAISE EXCEPTION 'INVALID_QUARANTINE_SHELF: Source shelf % is not an active quarantine bin at location %',
      p_quarantine_shelf_id, p_location_id;
  END IF;

  -- Verify destination shelf is an active SELLABLE shelf at p_location_id
  IF NOT EXISTS (
    SELECT 1
    FROM public.shelves s
    JOIN public.location_zones lz ON lz.id = s.zone_id
    WHERE s.id = p_target_shelf_id
      AND s.location_id = p_location_id
      AND s.is_active = true
      AND COALESCE(lz.type::TEXT, lz.zone_type::TEXT, 'bulk_storage') NOT IN ('quarantine', 'damaged_quarantine', 'courier_transit', 'fitting_room_quarantine')
  ) THEN
    RAISE EXCEPTION 'INVALID_TARGET_SHELF: Destination shelf % is not an active sellable bin at location %',
      p_target_shelf_id, p_location_id;
  END IF;

  SELECT quantity INTO v_qrn_qty
  FROM public.shelf_inventory
  WHERE shelf_id = p_quarantine_shelf_id AND variant_id = p_variant_id
  FOR UPDATE;

  IF v_qrn_qty IS NULL OR v_qrn_qty < p_quantity THEN
    RAISE EXCEPTION 'INSUFFICIENT_QUARANTINE_STOCK: Quarantine shelf holds % units, requested %',
      COALESCE(v_qrn_qty, 0), p_quantity;
  END IF;

  -- Deduct from Quarantine shelf
  IF v_qrn_qty = p_quantity THEN
    DELETE FROM public.shelf_inventory
    WHERE shelf_id = p_quarantine_shelf_id AND variant_id = p_variant_id;
  ELSE
    UPDATE public.shelf_inventory
    SET quantity = quantity - p_quantity,
        updated_at = timezone('utc'::text, now())
    WHERE shelf_id = p_quarantine_shelf_id AND variant_id = p_variant_id;
  END IF;

  -- Putaway onto Sellable shelf (triggers sync_shelf_to_inventory_levels & sync_inventory_levels_to_variants)
  INSERT INTO public.shelf_inventory (shelf_id, variant_id, quantity)
  VALUES (p_target_shelf_id, p_variant_id, p_quantity)
  ON CONFLICT (shelf_id, variant_id) DO UPDATE
  SET quantity = public.shelf_inventory.quantity + EXCLUDED.quantity,
      updated_at = timezone('utc'::text, now());

  SELECT COALESCE(MAX(on_hand), 0) INTO v_balance_after
  FROM public.inventory_levels
  WHERE location_id = p_location_id AND variant_id = p_variant_id;
  v_balance_after := COALESCE(v_balance_after, 0);

  SELECT product_id, COALESCE(stock, 0)
  INTO v_product_id, v_new_variant_stock
  FROM public.product_variants
  WHERE id = p_variant_id;

  IF v_product_id IS NOT NULL THEN
    UPDATE public.products
    SET stock = (SELECT COALESCE(SUM(stock), 0) FROM public.product_variants WHERE product_id = v_product_id),
        updated_at = timezone('utc'::text, now())
    WHERE id = v_product_id;
  END IF;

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
  )
  VALUES (
    p_variant_id,
    p_location_id,
    p_quarantine_shelf_id,
    p_target_shelf_id,
    'quarantine_release',
    p_quantity,
    v_balance_after,
    'QUARANTINE_RELEASE',
    p_variant_id::text,
    p_operator_id,
    COALESCE(NULLIF(trim(COALESCE(p_notes, '')), ''), 'Passed QC inspection and released back to sellable bin')
  );

  RETURN jsonb_build_object(
    'success', true,
    'action', 'release',
    'quantity_released', p_quantity,
    'product_id', v_product_id,
    'new_variant_stock', v_new_variant_stock
  );
END;
$$;

-- 3. Write Off / Scrap Permanently Damaged Quarantine Stock
CREATE OR REPLACE FUNCTION public.write_off_quarantine_stock(
  p_location_id UUID,
  p_quarantine_shelf_id UUID,
  p_variant_id UUID,
  p_quantity INT,
  p_operator_id UUID DEFAULT NULL,
  p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_qrn_qty INT := 0;
  v_balance_after INT := 0;
BEGIN
  IF NOT public.check_is_staff() THEN
    RAISE EXCEPTION 'Unauthorized: Omnichannel staff credentials required.';
  END IF;

  IF p_quantity IS NULL OR p_quantity <= 0 THEN
    RAISE EXCEPTION 'Write-off quantity must be greater than 0';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.shelves s
    JOIN public.location_zones lz ON lz.id = s.zone_id
    WHERE s.id = p_quarantine_shelf_id
      AND s.location_id = p_location_id
      AND s.is_active = true
      AND COALESCE(lz.type::TEXT, lz.zone_type::TEXT, 'bulk_storage') IN ('quarantine', 'damaged_quarantine')
  ) THEN
    RAISE EXCEPTION 'INVALID_QUARANTINE_SHELF: Source shelf % is not an active quarantine bin at location %',
      p_quarantine_shelf_id, p_location_id;
  END IF;

  SELECT quantity INTO v_qrn_qty
  FROM public.shelf_inventory
  WHERE shelf_id = p_quarantine_shelf_id AND variant_id = p_variant_id
  FOR UPDATE;

  IF v_qrn_qty IS NULL OR v_qrn_qty < p_quantity THEN
    RAISE EXCEPTION 'INSUFFICIENT_QUARANTINE_STOCK: Quarantine shelf holds % units, requested %',
      COALESCE(v_qrn_qty, 0), p_quantity;
  END IF;

  IF v_qrn_qty = p_quantity THEN
    DELETE FROM public.shelf_inventory
    WHERE shelf_id = p_quarantine_shelf_id AND variant_id = p_variant_id;
  ELSE
    UPDATE public.shelf_inventory
    SET quantity = quantity - p_quantity,
        updated_at = timezone('utc'::text, now())
    WHERE shelf_id = p_quarantine_shelf_id AND variant_id = p_variant_id;
  END IF;

  SELECT COALESCE(MAX(on_hand), 0) INTO v_balance_after
  FROM public.inventory_levels
  WHERE location_id = p_location_id AND variant_id = p_variant_id;
  v_balance_after := COALESCE(v_balance_after, 0);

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
    p_variant_id,
    p_location_id,
    p_quarantine_shelf_id,
    'shrinkage_writeoff',
    -p_quantity,
    v_balance_after,
    'QUARANTINE_WRITEOFF',
    p_variant_id::text,
    p_operator_id,
    COALESCE(NULLIF(trim(COALESCE(p_notes, '')), ''), 'Irreparable garment written off / scrapped')
  );

  RETURN jsonb_build_object(
    'success', true,
    'action', 'write_off',
    'quantity_written_off', p_quantity
  );
END;
$$;
