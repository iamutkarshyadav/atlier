export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type UserRole =
  | 'admin'
  | 'customer'
  | 'delivery_partner'
  | 'delivery'
  | 'warehouse_manager'
  | 'store_manager'
  | 'pos_cashier'

export type OrderStatus =
  | 'pending'
  | 'processing'
  | 'out_for_delivery'
  | 'delivered'
  | 'cancelled'

export type DeliveryMode = 'direct' | 'try_on'

export type TryOnStatus =
  | 'pending'
  | 'active_timer'
  | 'reconciling'
  | 'completed'
  | 'fitting_in_progress'
  | 'reconciled'
  | 'failed_absent'

export type OrderType = 'standard' | 'bolt_try_on'
export type BoltSessionStatus = 'scheduled' | 'en_route' | 'at_doorstep' | 'completed' | 'cancelled'
export type TryOnDecision = 'pending' | 'kept' | 'rejected'

export type LocationType = 'warehouse' | 'boutique' | 'quarantine'
export type ZoneType =
  | 'receiving_dock'
  | 'bulk_storage'
  | 'sales_floor'
  | 'backroom_stock'
  | 'fitting_room_quarantine'
  | 'packing_bay'
  | 'dispatch_bay'
  | 'quarantine'
  | 'damaged_quarantine'
  | 'courier_transit'

export type BinRole = 'pick_face' | 'bulk_reserve' | 'staging' | 'quarantine'
export type ReplenishmentTaskStatus = 'pending' | 'in_progress' | 'completed' | 'cancelled'
export type PickWaveType = 'bolt_sla' | 'batch' | 'cluster' | 'zone'
export type PickWaveStatus = 'open' | 'in_progress' | 'completed' | 'cancelled'
export type PickTaskStatus = 'pending' | 'picked' | 'short_picked' | 'cancelled'
export type AsnReceivingMode = 'direct' | 'po_asn' | 'blind'
export type AsnStatus = 'expected' | 'dock_arrived' | 'inspecting' | 'putaway_complete' | 'cancelled'
export type CycleCountType = 'blind_bin' | 'zone_sweep' | 'abc_scheduled' | 'discrepancy_recount'
export type CycleCountSessionStatus = 'open' | 'in_progress' | 'pending_approval' | 'approved' | 'cancelled'
export type CycleCountResolution = 'pending' | 'auto_matched' | 'approved_adjust' | 'recount_requested' | 'rejected'

export type InventoryMovementType =
  | 'inbound_grn'
  | 'shelf_putaway'
  | 'shelf_transfer'
  | 'pos_sale'
  | 'pos_return_restock'
  | 'online_reservation'
  | 'online_pick'
  | 'online_dispatch'
  | 'transfer_out'
  | 'transfer_in'
  | 'tryon_return_restock'
  | 'cycle_count_adjustment'
  | 'damaged_quarantine'
  | 'in_transit_return'
  | 'allocation_reserved'
  | 'outbound_pick'
  | 'try_on_restock'
  | 'quarantine_isolate'
  | 'transit_loss'
  | 'transfer_discrepancy'
  | 'quarantine_release'
  | 'shrinkage_writeoff'
  | 'grn_rejected_quarantine'
  | 'order_cancellation_restock'

export type PoStatus = 'draft' | 'issued' | 'partially_received' | 'received' | 'cancelled'
export type QcStatus = 'accepted' | 'rejected_damaged' | 'pending_qc'
export type TransferStatus = 'draft' | 'requested' | 'picked' | 'in_transit' | 'received' | 'cancelled'
export type PosPaymentMethod = 'cash' | 'upi' | 'card' | 'store_credit' | 'split'

export interface Database {
  public: {
    Tables: {
      users: {
        Row: {
          id: string
          role: UserRole
          name: string
          email: string | null
          phone: string | null
          street_address: string | null
          city: string | null
          postal_code: string | null
          country: string | null
          assigned_location_id: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id: string
          role?: UserRole
          name: string
          email?: string | null
          phone?: string | null
          street_address?: string | null
          city?: string | null
          postal_code?: string | null
          country?: string | null
          assigned_location_id?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          role?: UserRole
          name?: string
          email?: string | null
          phone?: string | null
          street_address?: string | null
          city?: string | null
          postal_code?: string | null
          country?: string | null
          assigned_location_id?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "users_id_fkey"
            columns: ["id"]
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "users_assigned_location_id_fkey"
            columns: ["assigned_location_id"]
            referencedRelation: "locations"
            referencedColumns: ["id"]
          }
        ]
      }
      locations: {
        Row: {
          id: string
          code: string
          name: string
          type: LocationType
          gstin: string
          state_code: string
          address_line1: string
          address_line2: string | null
          city: string
          state: string
          pincode: string
          phone: string
          email: string | null
          is_active: boolean
          online_fulfillment_priority: number
          online_safety_buffer: number
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          code: string
          name: string
          type?: LocationType
          gstin: string
          state_code: string
          address_line1: string
          address_line2?: string | null
          city: string
          state: string
          pincode: string
          phone: string
          email?: string | null
          is_active?: boolean
          online_fulfillment_priority?: number
          online_safety_buffer?: number
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          code?: string
          name?: string
          type?: LocationType
          gstin?: string
          state_code?: string
          address_line1?: string
          address_line2?: string | null
          city?: string
          state?: string
          pincode?: string
          phone?: string
          email?: string | null
          is_active?: boolean
          online_fulfillment_priority?: number
          online_safety_buffer?: number
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      location_zones: {
        Row: {
          id: string
          location_id: string
          code: string
          name: string
          type: ZoneType
          is_active: boolean
          created_at: string
        }
        Insert: {
          id?: string
          location_id: string
          code: string
          name: string
          type: ZoneType
          is_active?: boolean
          created_at?: string
        }
        Update: {
          id?: string
          location_id?: string
          code?: string
          name?: string
          type?: ZoneType
          is_active?: boolean
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "location_zones_location_id_fkey"
            columns: ["location_id"]
            referencedRelation: "locations"
            referencedColumns: ["id"]
          }
        ]
      }
      shelves: {
        Row: {
          id: string
          location_id: string
          zone_id: string
          coordinate: string
          barcode: string
          aisle: string | null
          rack: string | null
          level: string | null
          bin_code: string | null
          pick_sequence: number
          bin_role: BinRole
          max_weight_grams: number | null
          max_volume_cm3: number | null
          min_pick_face_qty: number
          max_pick_face_qty: number | null
          assigned_category_id: string | null
          max_unit_capacity: number
          is_active: boolean
          last_cycle_count_at: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          location_id: string
          zone_id: string
          coordinate: string
          barcode: string
          aisle?: string | null
          rack?: string | null
          level?: string | null
          bin_code?: string | null
          pick_sequence?: number
          bin_role?: BinRole
          max_weight_grams?: number | null
          max_volume_cm3?: number | null
          min_pick_face_qty?: number
          max_pick_face_qty?: number | null
          assigned_category_id?: string | null
          max_unit_capacity?: number
          is_active?: boolean
          last_cycle_count_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          location_id?: string
          zone_id?: string
          coordinate?: string
          barcode?: string
          aisle?: string | null
          rack?: string | null
          level?: string | null
          bin_code?: string | null
          pick_sequence?: number
          bin_role?: BinRole
          max_weight_grams?: number | null
          max_volume_cm3?: number | null
          min_pick_face_qty?: number
          max_pick_face_qty?: number | null
          assigned_category_id?: string | null
          max_unit_capacity?: number
          is_active?: boolean
          last_cycle_count_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "shelves_location_id_fkey"
            columns: ["location_id"]
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shelves_zone_id_fkey"
            columns: ["zone_id"]
            referencedRelation: "location_zones"
            referencedColumns: ["id"]
          }
        ]
      }
      replenishment_tasks: {
        Row: {
          id: string
          location_id: string
          variant_id: string
          from_shelf_id: string
          to_shelf_id: string
          requested_qty: number
          status: ReplenishmentTaskStatus
          triggered_by: string
          completed_by: string | null
          completed_at: string | null
          created_at: string
        }
        Insert: {
          id?: string
          location_id: string
          variant_id: string
          from_shelf_id: string
          to_shelf_id: string
          requested_qty: number
          status?: ReplenishmentTaskStatus
          triggered_by?: string
          completed_by?: string | null
          completed_at?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          location_id?: string
          variant_id?: string
          from_shelf_id?: string
          to_shelf_id?: string
          requested_qty?: number
          status?: ReplenishmentTaskStatus
          triggered_by?: string
          completed_by?: string | null
          completed_at?: string | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "replenishment_tasks_location_id_fkey"
            columns: ["location_id"]
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "replenishment_tasks_variant_id_fkey"
            columns: ["variant_id"]
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "replenishment_tasks_from_shelf_id_fkey"
            columns: ["from_shelf_id"]
            referencedRelation: "shelves"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "replenishment_tasks_to_shelf_id_fkey"
            columns: ["to_shelf_id"]
            referencedRelation: "shelves"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "replenishment_tasks_completed_by_fkey"
            columns: ["completed_by"]
            referencedRelation: "users"
            referencedColumns: ["id"]
          }
        ]
      }
      pick_waves: {
        Row: {
          id: string
          wave_number: string
          location_id: string
          wave_type: PickWaveType
          zone_filter: string | null
          status: PickWaveStatus
          assigned_operator_id: string | null
          started_at: string | null
          completed_at: string | null
          created_at: string
        }
        Insert: {
          id?: string
          wave_number?: string
          location_id: string
          wave_type?: PickWaveType
          zone_filter?: string | null
          status?: PickWaveStatus
          assigned_operator_id?: string | null
          started_at?: string | null
          completed_at?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          wave_number?: string
          location_id?: string
          wave_type?: PickWaveType
          zone_filter?: string | null
          status?: PickWaveStatus
          assigned_operator_id?: string | null
          started_at?: string | null
          completed_at?: string | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "pick_waves_location_id_fkey"
            columns: ["location_id"]
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pick_waves_assigned_operator_id_fkey"
            columns: ["assigned_operator_id"]
            referencedRelation: "users"
            referencedColumns: ["id"]
          }
        ]
      }
      pick_tasks: {
        Row: {
          id: string
          wave_id: string
          order_id: string
          order_item_id: string
          variant_id: string
          from_shelf_id: string
          pick_sequence: number
          quantity_required: number
          quantity_picked: number
          status: PickTaskStatus
          picked_by: string | null
          picked_at: string | null
          created_at: string
        }
        Insert: {
          id?: string
          wave_id: string
          order_id: string
          order_item_id: string
          variant_id: string
          from_shelf_id: string
          pick_sequence?: number
          quantity_required: number
          quantity_picked?: number
          status?: PickTaskStatus
          picked_by?: string | null
          picked_at?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          wave_id?: string
          order_id?: string
          order_item_id?: string
          variant_id?: string
          from_shelf_id?: string
          pick_sequence?: number
          quantity_required?: number
          quantity_picked?: number
          status?: PickTaskStatus
          picked_by?: string | null
          picked_at?: string | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "pick_tasks_wave_id_fkey"
            columns: ["wave_id"]
            referencedRelation: "pick_waves"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pick_tasks_order_id_fkey"
            columns: ["order_id"]
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pick_tasks_order_item_id_fkey"
            columns: ["order_item_id"]
            referencedRelation: "order_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pick_tasks_variant_id_fkey"
            columns: ["variant_id"]
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pick_tasks_from_shelf_id_fkey"
            columns: ["from_shelf_id"]
            referencedRelation: "shelves"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pick_tasks_picked_by_fkey"
            columns: ["picked_by"]
            referencedRelation: "users"
            referencedColumns: ["id"]
          }
        ]
      }
      shelf_inventory: {
        Row: {
          id: string
          shelf_id: string
          variant_id: string
          quantity: number
          updated_at: string
        }
        Insert: {
          id?: string
          shelf_id: string
          variant_id: string
          quantity: number
          updated_at?: string
        }
        Update: {
          id?: string
          shelf_id?: string
          variant_id?: string
          quantity?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "shelf_inventory_shelf_id_fkey"
            columns: ["shelf_id"]
            referencedRelation: "shelves"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shelf_inventory_variant_id_fkey"
            columns: ["variant_id"]
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          }
        ]
      }
      inventory_levels: {
        Row: {
          id: string
          location_id: string
          variant_id: string
          on_hand: number
          reserved: number
          available: number
          reorder_point: number
          reorder_quantity: number
          updated_at: string
        }
        Insert: {
          id?: string
          location_id: string
          variant_id: string
          on_hand?: number
          reserved?: number
          reorder_point?: number
          reorder_quantity?: number
          updated_at?: string
        }
        Update: {
          id?: string
          location_id?: string
          variant_id?: string
          on_hand?: number
          reserved?: number
          reorder_point?: number
          reorder_quantity?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "inventory_levels_location_id_fkey"
            columns: ["location_id"]
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_levels_variant_id_fkey"
            columns: ["variant_id"]
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          }
        ]
      }
      inventory_ledger: {
        Row: {
          id: string
          transaction_timestamp: string
          variant_id: string
          location_id: string
          from_shelf_id: string | null
          to_shelf_id: string | null
          movement_type: InventoryMovementType
          quantity: number
          balance_after: number
          reference_doc_type: string
          reference_doc_id: string
          operator_id: string | null
          notes: string | null
        }
        Insert: {
          id?: string
          transaction_timestamp?: string
          variant_id: string
          location_id: string
          from_shelf_id?: string | null
          to_shelf_id?: string | null
          movement_type: InventoryMovementType
          quantity: number
          balance_after: number
          reference_doc_type: string
          reference_doc_id: string
          operator_id?: string | null
          notes?: string | null
        }
        Update: {
          id?: string
          transaction_timestamp?: string
          variant_id?: string
          location_id?: string
          from_shelf_id?: string | null
          to_shelf_id?: string | null
          movement_type?: InventoryMovementType
          quantity?: number
          balance_after?: number
          reference_doc_type?: string
          reference_doc_id?: string
          operator_id?: string | null
          notes?: string | null
        }
        Relationships: []
      }
      suppliers: {
        Row: {
          id: string
          vendor_code: string
          name: string
          gstin: string
          contact_person: string | null
          email: string
          phone: string
          address_line1: string
          city: string
          state: string
          state_code: string
          pincode: string
          lead_time_days: number
          payment_terms: string
          is_active: boolean
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          vendor_code: string
          name: string
          gstin: string
          contact_person?: string | null
          email: string
          phone: string
          address_line1: string
          city: string
          state: string
          state_code: string
          pincode: string
          lead_time_days?: number
          payment_terms?: string
          is_active?: boolean
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          vendor_code?: string
          name?: string
          gstin?: string
          contact_person?: string | null
          email?: string
          phone?: string
          address_line1?: string
          city?: string
          state?: string
          state_code?: string
          pincode?: string
          lead_time_days?: number
          payment_terms?: string
          is_active?: boolean
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      purchase_orders: {
        Row: {
          id: string
          po_number: string
          supplier_id: string
          destination_location_id: string
          status: PoStatus
          expected_delivery_date: string
          subtotal: number
          tax_amount: number
          total_amount: number
          created_by: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          po_number: string
          supplier_id: string
          destination_location_id: string
          status?: PoStatus
          expected_delivery_date: string
          subtotal?: number
          tax_amount?: number
          total_amount?: number
          created_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          po_number?: string
          supplier_id?: string
          destination_location_id?: string
          status?: PoStatus
          expected_delivery_date?: string
          subtotal?: number
          tax_amount?: number
          total_amount?: number
          created_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "purchase_orders_supplier_id_fkey"
            columns: ["supplier_id"]
            referencedRelation: "suppliers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_orders_destination_location_id_fkey"
            columns: ["destination_location_id"]
            referencedRelation: "locations"
            referencedColumns: ["id"]
          }
        ]
      }
      purchase_order_items: {
        Row: {
          id: string
          po_id: string
          variant_id: string
          hsn_code: string
          quantity_ordered: number
          quantity_received: number
          unit_cost: number
          tax_rate_percent: number
          tax_amount: number
          line_total: number
          created_at: string
        }
        Insert: {
          id?: string
          po_id: string
          variant_id: string
          hsn_code?: string
          quantity_ordered: number
          quantity_received?: number
          unit_cost: number
          tax_rate_percent?: number
          tax_amount?: number
          line_total?: number
          created_at?: string
        }
        Update: {
          id?: string
          po_id?: string
          variant_id?: string
          hsn_code?: string
          quantity_ordered?: number
          quantity_received?: number
          unit_cost?: number
          tax_rate_percent?: number
          tax_amount?: number
          line_total?: number
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "purchase_order_items_po_id_fkey"
            columns: ["po_id"]
            referencedRelation: "purchase_orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "purchase_order_items_variant_id_fkey"
            columns: ["variant_id"]
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          }
        ]
      }
      inbound_shipments: {
        Row: {
          id: string
          inbound_number: string
          asn_number: string | null
          purchase_order_id: string | null
          supplier_id: string
          location_id: string
          supplier_invoice_no: string | null
          notes: string | null
          status: string
          receiving_mode: AsnReceivingMode
          asn_status: AsnStatus
          expected_arrival_at: string | null
          dock_arrived_at: string | null
          carrier_name: string | null
          tracking_number: string | null
          freight_cost: number
          duty_cost: number
          other_landed_cost: number
          received_by: string | null
          received_at: string
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          inbound_number: string
          asn_number?: string | null
          purchase_order_id?: string | null
          supplier_id: string
          location_id: string
          supplier_invoice_no?: string | null
          notes?: string | null
          status?: string
          receiving_mode?: AsnReceivingMode
          asn_status?: AsnStatus
          expected_arrival_at?: string | null
          dock_arrived_at?: string | null
          carrier_name?: string | null
          tracking_number?: string | null
          freight_cost?: number
          duty_cost?: number
          other_landed_cost?: number
          received_by?: string | null
          received_at?: string
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          inbound_number?: string
          asn_number?: string | null
          purchase_order_id?: string | null
          supplier_id?: string
          location_id?: string
          supplier_invoice_no?: string | null
          notes?: string | null
          status?: string
          receiving_mode?: AsnReceivingMode
          asn_status?: AsnStatus
          expected_arrival_at?: string | null
          dock_arrived_at?: string | null
          carrier_name?: string | null
          tracking_number?: string | null
          freight_cost?: number
          duty_cost?: number
          other_landed_cost?: number
          received_by?: string | null
          received_at?: string
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "inbound_shipments_supplier_id_fkey"
            columns: ["supplier_id"]
            referencedRelation: "suppliers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inbound_shipments_location_id_fkey"
            columns: ["location_id"]
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inbound_shipments_purchase_order_id_fkey"
            columns: ["purchase_order_id"]
            referencedRelation: "purchase_orders"
            referencedColumns: ["id"]
          }
        ]
      }
      inbound_shipment_items: {
        Row: {
          id: string
          shipment_id: string
          product_id: string
          variant_id: string
          po_item_id: string | null
          sku: string
          vendor_sku: string | null
          size: string
          expected_qty: number
          quantity_received: number
          rejected_qty: number
          unit_cost: number
          hsn_code: string | null
          tax_rate_percent: number | null
          target_shelf_id: string | null
          created_at: string
        }
        Insert: {
          id?: string
          shipment_id: string
          product_id: string
          variant_id: string
          po_item_id?: string | null
          sku: string
          vendor_sku?: string | null
          size?: string
          expected_qty?: number
          quantity_received?: number
          rejected_qty?: number
          unit_cost: number
          hsn_code?: string | null
          tax_rate_percent?: number | null
          target_shelf_id?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          shipment_id?: string
          product_id?: string
          variant_id?: string
          po_item_id?: string | null
          sku?: string
          vendor_sku?: string | null
          size?: string
          expected_qty?: number
          quantity_received?: number
          rejected_qty?: number
          unit_cost?: number
          hsn_code?: string | null
          tax_rate_percent?: number | null
          target_shelf_id?: string | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "inbound_shipment_items_shipment_id_fkey"
            columns: ["shipment_id"]
            referencedRelation: "inbound_shipments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inbound_shipment_items_product_id_fkey"
            columns: ["product_id"]
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inbound_shipment_items_variant_id_fkey"
            columns: ["variant_id"]
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          }
        ]
      }
      cycle_count_sessions: {
        Row: {
          id: string
          count_number: string
          location_id: string
          count_type: CycleCountType
          zone_filter: string | null
          blind_mode: boolean
          status: CycleCountSessionStatus
          notes: string | null
          created_by: string | null
          submitted_by: string | null
          submitted_at: string | null
          approved_by: string | null
          approved_at: string | null
          created_at: string
        }
        Insert: {
          id?: string
          count_number?: string
          location_id: string
          count_type?: CycleCountType
          zone_filter?: string | null
          blind_mode?: boolean
          status?: CycleCountSessionStatus
          notes?: string | null
          created_by?: string | null
          submitted_by?: string | null
          submitted_at?: string | null
          approved_by?: string | null
          approved_at?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          count_number?: string
          location_id?: string
          count_type?: CycleCountType
          zone_filter?: string | null
          blind_mode?: boolean
          status?: CycleCountSessionStatus
          notes?: string | null
          created_by?: string | null
          submitted_by?: string | null
          submitted_at?: string | null
          approved_by?: string | null
          approved_at?: string | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "cycle_count_sessions_location_id_fkey"
            columns: ["location_id"]
            referencedRelation: "locations"
            referencedColumns: ["id"]
          }
        ]
      }
      cycle_count_lines: {
        Row: {
          id: string
          session_id: string
          shelf_id: string
          variant_id: string
          expected_qty: number
          counted_qty: number | null
          variance_qty: number
          resolution: CycleCountResolution
          counted_by: string | null
          counted_at: string | null
        }
        Insert: {
          id?: string
          session_id: string
          shelf_id: string
          variant_id: string
          expected_qty?: number
          counted_qty?: number | null
          variance_qty?: number
          resolution?: CycleCountResolution
          counted_by?: string | null
          counted_at?: string | null
        }
        Update: {
          id?: string
          session_id?: string
          shelf_id?: string
          variant_id?: string
          expected_qty?: number
          counted_qty?: number | null
          variance_qty?: number
          resolution?: CycleCountResolution
          counted_by?: string | null
          counted_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "cycle_count_lines_session_id_fkey"
            columns: ["session_id"]
            referencedRelation: "cycle_count_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cycle_count_lines_shelf_id_fkey"
            columns: ["shelf_id"]
            referencedRelation: "shelves"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cycle_count_lines_variant_id_fkey"
            columns: ["variant_id"]
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          }
        ]
      }
      goods_receipts: {
        Row: {
          id: string
          grn_number: string
          po_id: string
          location_id: string
          received_by: string | null
          invoice_reference: string | null
          received_at: string
        }
        Insert: {
          id?: string
          grn_number: string
          po_id: string
          location_id: string
          received_by?: string | null
          invoice_reference?: string | null
          received_at?: string
        }
        Update: {
          id?: string
          grn_number?: string
          po_id?: string
          location_id?: string
          received_by?: string | null
          invoice_reference?: string | null
          received_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "goods_receipts_po_id_fkey"
            columns: ["po_id"]
            referencedRelation: "purchase_orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "goods_receipts_location_id_fkey"
            columns: ["location_id"]
            referencedRelation: "locations"
            referencedColumns: ["id"]
          }
        ]
      }
      goods_receipt_items: {
        Row: {
          id: string
          grn_id: string
          variant_id: string
          quantity_accepted: number
          quantity_rejected: number
          qc_status: QcStatus
          rejection_notes: string | null
          created_at: string
        }
        Insert: {
          id?: string
          grn_id: string
          variant_id: string
          quantity_accepted?: number
          quantity_rejected?: number
          qc_status?: QcStatus
          rejection_notes?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          grn_id?: string
          variant_id?: string
          quantity_accepted?: number
          quantity_rejected?: number
          qc_status?: QcStatus
          rejection_notes?: string | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "goods_receipt_items_grn_id_fkey"
            columns: ["grn_id"]
            referencedRelation: "goods_receipts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "goods_receipt_items_variant_id_fkey"
            columns: ["variant_id"]
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          }
        ]
      }
      stock_transfers: {
        Row: {
          id: string
          transfer_number: string
          source_location_id: string
          destination_location_id: string
          status: TransferStatus
          eway_bill_number: string | null
          dispatched_at: string | null
          received_at: string | null
          cancelled_at?: string | null
          receiving_notes?: string | null
          dispatched_by?: string | null
          received_by?: string | null
          created_by: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          transfer_number: string
          source_location_id: string
          destination_location_id: string
          status?: TransferStatus
          eway_bill_number?: string | null
          dispatched_at?: string | null
          received_at?: string | null
          cancelled_at?: string | null
          receiving_notes?: string | null
          dispatched_by?: string | null
          received_by?: string | null
          created_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          transfer_number?: string
          source_location_id?: string
          destination_location_id?: string
          status?: TransferStatus
          eway_bill_number?: string | null
          dispatched_at?: string | null
          received_at?: string | null
          cancelled_at?: string | null
          receiving_notes?: string | null
          dispatched_by?: string | null
          received_by?: string | null
          created_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "stock_transfers_source_location_id_fkey"
            columns: ["source_location_id"]
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_transfers_destination_location_id_fkey"
            columns: ["destination_location_id"]
            referencedRelation: "locations"
            referencedColumns: ["id"]
          }
        ]
      }
      stock_transfer_items: {
        Row: {
          id: string
          transfer_id: string
          variant_id: string
          source_shelf_id: string | null
          destination_shelf_id?: string | null
          quantity_requested: number
          quantity_shipped: number
          quantity_received: number
          quantity_damaged?: number
          discrepancy_notes?: string | null
        }
        Insert: {
          id?: string
          transfer_id: string
          variant_id: string
          source_shelf_id?: string | null
          destination_shelf_id?: string | null
          quantity_requested: number
          quantity_shipped?: number
          quantity_received?: number
          quantity_damaged?: number
          discrepancy_notes?: string | null
        }
        Update: {
          id?: string
          transfer_id?: string
          variant_id?: string
          source_shelf_id?: string | null
          destination_shelf_id?: string | null
          quantity_requested?: number
          quantity_shipped?: number
          quantity_received?: number
          quantity_damaged?: number
          discrepancy_notes?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "stock_transfer_items_transfer_id_fkey"
            columns: ["transfer_id"]
            referencedRelation: "stock_transfers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_transfer_items_variant_id_fkey"
            columns: ["variant_id"]
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          }
        ]
      }
      pos_sessions: {
        Row: {
          id: string
          location_id: string
          terminal_id: string
          cashier_id: string
          opening_cash_float: number
          closing_cash_actual: number | null
          cash_discrepancy: number | null
          opened_at: string
          closed_at: string | null
          is_active: boolean
        }
        Insert: {
          id?: string
          location_id: string
          terminal_id: string
          cashier_id: string
          opening_cash_float?: number
          closing_cash_actual?: number | null
          cash_discrepancy?: number | null
          opened_at?: string
          closed_at?: string | null
          is_active?: boolean
        }
        Update: {
          id?: string
          location_id?: string
          terminal_id?: string
          cashier_id?: string
          opening_cash_float?: number
          closing_cash_actual?: number | null
          cash_discrepancy?: number | null
          opened_at?: string
          closed_at?: string | null
          is_active?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "pos_sessions_location_id_fkey"
            columns: ["location_id"]
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pos_sessions_cashier_id_fkey"
            columns: ["cashier_id"]
            referencedRelation: "users"
            referencedColumns: ["id"]
          }
        ]
      }
      user_addresses: {
        Row: {
          id: string
          user_id: string | null
          recipient_name: string
          phone: string
          alternate_phone: string | null
          flat_building: string
          street_area: string
          landmark: string | null
          city: string
          state: string
          state_code: string
          pincode: string
          country: string
          latitude: number | null
          longitude: number | null
          address_type: string
          is_default_shipping: boolean
          is_default_billing: boolean
          gstin: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          user_id?: string | null
          recipient_name: string
          phone: string
          alternate_phone?: string | null
          flat_building: string
          street_area: string
          landmark?: string | null
          city: string
          state: string
          state_code: string
          pincode: string
          country?: string
          latitude?: number | null
          longitude?: number | null
          address_type?: string
          is_default_shipping?: boolean
          is_default_billing?: boolean
          gstin?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          user_id?: string | null
          recipient_name?: string
          phone?: string
          alternate_phone?: string | null
          flat_building?: string
          street_area?: string
          landmark?: string | null
          city?: string
          state?: string
          state_code?: string
          pincode?: string
          country?: string
          latitude?: number | null
          longitude?: number | null
          address_type?: string
          is_default_shipping?: boolean
          is_default_billing?: boolean
          gstin?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_addresses_user_id_fkey"
            columns: ["user_id"]
            referencedRelation: "users"
            referencedColumns: ["id"]
          }
        ]
      }
      categories: {
        Row: {
          id: string
          parent_id: string | null
          name: string
          slug: string
          description: string | null
          image_url: string | null
          display_order: number
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          parent_id?: string | null
          name: string
          slug: string
          description?: string | null
          image_url?: string | null
          display_order?: number
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          parent_id?: string | null
          name?: string
          slug?: string
          description?: string | null
          image_url?: string | null
          display_order?: number
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      collections: {
        Row: {
          id: string
          name: string
          slug: string
          group_type: 'occasion' | 'collection' | 'season' | 'capsule'
          description: string | null
          image_url: string | null
          display_order: number
          is_active: boolean
          show_in_navbar: boolean
          show_on_home: boolean
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          name: string
          slug: string
          group_type?: 'occasion' | 'collection' | 'season' | 'capsule'
          description?: string | null
          image_url?: string | null
          display_order?: number
          is_active?: boolean
          show_in_navbar?: boolean
          show_on_home?: boolean
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          name?: string
          slug?: string
          group_type?: 'occasion' | 'collection' | 'season' | 'capsule'
          description?: string | null
          image_url?: string | null
          display_order?: number
          is_active?: boolean
          show_in_navbar?: boolean
          show_on_home?: boolean
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      collection_categories: {
        Row: {
          collection_id: string
          category_id: string
          created_at: string
        }
        Insert: {
          collection_id: string
          category_id: string
          created_at?: string
        }
        Update: {
          collection_id?: string
          category_id?: string
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "collection_categories_collection_id_fkey"
            columns: ["collection_id"]
            referencedRelation: "collections"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "collection_categories_category_id_fkey"
            columns: ["category_id"]
            referencedRelation: "categories"
            referencedColumns: ["id"]
          }
        ]
      }
      collection_products: {
        Row: {
          collection_id: string
          product_id: string
          display_order: number
          created_at: string
        }
        Insert: {
          collection_id: string
          product_id: string
          display_order?: number
          created_at?: string
        }
        Update: {
          collection_id?: string
          product_id?: string
          display_order?: number
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "collection_products_collection_id_fkey"
            columns: ["collection_id"]
            referencedRelation: "collections"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "collection_products_product_id_fkey"
            columns: ["product_id"]
            referencedRelation: "products"
            referencedColumns: ["id"]
          }
        ]
      }
      addresses: {
        Row: {
          id: string
          user_id: string
          recipient_name: string
          street_address: string
          unit_or_suite: string | null
          city: string
          state_or_province: string | null
          postal_code: string
          country: string
          phone: string | null
          instructions: string | null
          is_default: boolean
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          user_id: string
          recipient_name: string
          street_address: string
          unit_or_suite?: string | null
          city: string
          state_or_province?: string | null
          postal_code: string
          country?: string
          phone?: string | null
          instructions?: string | null
          is_default?: boolean
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          user_id?: string
          recipient_name?: string
          street_address?: string
          unit_or_suite?: string | null
          city?: string
          state_or_province?: string | null
          postal_code?: string
          country?: string
          phone?: string | null
          instructions?: string | null
          is_default?: boolean
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "addresses_user_id_fkey"
            columns: ["user_id"]
            referencedRelation: "users"
            referencedColumns: ["id"]
          }
        ]
      }
      products: {
        Row: {
          id: string
          slug?: string | null
          title: string
          description: string | null
          price: number
          stock: number
          image_url: string | null
          category_id: string | null
          category: string | null
          material: string | null
          edition: string | null
          cost_price?: number
          compare_at_price?: number | null
          supplier_id?: string | null
          is_published?: boolean
          inbound_status?: string
          average_rating?: number
          review_count?: number
          fit_runs_small_count?: number
          fit_true_to_size_count?: number
          fit_runs_large_count?: number
          is_try_on_eligible?: boolean
          is_archived: boolean
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          slug?: string | null
          title: string
          description?: string | null
          price: number
          cost_price?: number
          supplier_id?: string | null
          is_published?: boolean
          inbound_status?: string
          is_try_on_eligible?: boolean
          average_rating?: number
          review_count?: number
          fit_runs_small_count?: number
          fit_true_to_size_count?: number
          fit_runs_large_count?: number
          stock?: number
          image_url?: string | null
          category_id?: string | null
          category?: string | null
          material?: string | null
          edition?: string | null
          compare_at_price?: number | null
          is_archived?: boolean
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          slug?: string | null
          title?: string
          description?: string | null
          price?: number
          cost_price?: number
          supplier_id?: string | null
          is_published?: boolean
          inbound_status?: string
          is_try_on_eligible?: boolean
          average_rating?: number
          review_count?: number
          fit_runs_small_count?: number
          fit_true_to_size_count?: number
          fit_runs_large_count?: number
          stock?: number
          image_url?: string | null
          category_id?: string | null
          category?: string | null
          material?: string | null
          edition?: string | null
          compare_at_price?: number | null
          is_archived?: boolean
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "products_category_id_fkey"
            columns: ["category_id"]
            referencedRelation: "categories"
            referencedColumns: ["id"]
          }
        ]
      }
      product_variants: {
        Row: {
          id: string
          product_id: string
          sku: string
          vendor_sku?: string | null
          size: string
          color: string | null
          stock: number
          price_override: number | null
          barcode: string | null
          barcode_data: string | null
          barcode_url: string | null
          weight_grams: number | null
          hsn_code?: string
          cost_price?: number
          mrp?: number
          tax_rate_percent?: number
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          product_id: string
          sku: string
          vendor_sku?: string | null
          size: string
          color?: string | null
          stock?: number
          price_override?: number | null
          barcode?: string | null
          barcode_data?: string | null
          barcode_url?: string | null
          weight_grams?: number | null
          hsn_code?: string
          cost_price?: number
          mrp?: number
          tax_rate_percent?: number
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          product_id?: string
          sku?: string
          vendor_sku?: string | null
          size?: string
          color?: string | null
          stock?: number
          price_override?: number | null
          barcode?: string | null
          barcode_data?: string | null
          barcode_url?: string | null
          weight_grams?: number | null
          hsn_code?: string
          cost_price?: number
          mrp?: number
          tax_rate_percent?: number
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_variants_product_id_fkey"
            columns: ["product_id"]
            referencedRelation: "products"
            referencedColumns: ["id"]
          }
        ]
      }
      product_media: {
        Row: {
          id: string
          product_id: string
          url: string
          alt_text: string | null
          display_order: number
          is_primary: boolean
          media_type: string
          created_at: string
        }
        Insert: {
          id?: string
          product_id: string
          url: string
          alt_text?: string | null
          display_order?: number
          is_primary?: boolean
          media_type?: string
          created_at?: string
        }
        Update: {
          id?: string
          product_id?: string
          url?: string
          alt_text?: string | null
          display_order?: number
          is_primary?: boolean
          media_type?: string
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_media_product_id_fkey"
            columns: ["product_id"]
            referencedRelation: "products"
            referencedColumns: ["id"]
          }
        ]
      }
      orders: {
        Row: {
          id: string
          order_number: string | null
          user_id: string
          order_type: OrderType
          bolt_pincode: string | null
          bolt_timeslot_id: string | null
          bolt_session_status: BoltSessionStatus | null
          status: OrderStatus
          delivery_mode: DeliveryMode
          try_on_status: TryOnStatus | null
          try_on_window_start: string | null
          try_on_window_end: string | null
          fitting_started_at: string | null
          fitting_duration_minutes: number
          reconciled_at: string | null
          original_total: number | null
          total: number
          invoice_number: string | null
          tracking_barcode: string | null
          tax_amount: number
          shipping_fee: number
          invoice_url: string | null
          delivery_partner_id: string | null
          shipping_address: string | null
          delivery_notes: string | null
          source_location_id?: string | null
          fulfillment_location_id?: string | null
          pos_session_id?: string | null
          is_pos_order?: boolean
          is_endless_aisle?: boolean
          billing_address_json?: Json | null
          shipping_address_json?: Json | null
          pos_payment_method?: PosPaymentMethod | null
          pos_payment_details?: Json | null
          promotion_id?: string | null
          coupon_code?: string | null
          discount_breakdown?: Json | null
          margin_protected?: boolean | null
          carrier_name?: string | null
          awb_code?: string | null
          package_weight_kg?: number | null
          package_dimensions?: string | null
          packed_at?: string | null
          packed_by?: string | null
          dispatched_at?: string | null
          dispatched_by?: string | null
          carrier_tracking_url?: string | null
          delivered_at?: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          order_number?: string | null
          user_id: string
          order_type?: OrderType
          bolt_pincode?: string | null
          bolt_timeslot_id?: string | null
          bolt_session_status?: BoltSessionStatus | null
          status?: OrderStatus
          delivery_mode?: DeliveryMode
          try_on_status?: TryOnStatus | null
          try_on_window_start?: string | null
          try_on_window_end?: string | null
          fitting_started_at?: string | null
          fitting_duration_minutes?: number
          reconciled_at?: string | null
          original_total?: number | null
          total?: number
          invoice_number?: string | null
          tracking_barcode?: string | null
          tax_amount?: number
          shipping_fee?: number
          invoice_url?: string | null
          delivery_partner_id?: string | null
          shipping_address?: string | null
          delivery_notes?: string | null
          source_location_id?: string | null
          fulfillment_location_id?: string | null
          pos_session_id?: string | null
          is_pos_order?: boolean
          is_endless_aisle?: boolean
          billing_address_json?: Json | null
          shipping_address_json?: Json | null
          pos_payment_method?: PosPaymentMethod | null
          pos_payment_details?: Json | null
          promotion_id?: string | null
          coupon_code?: string | null
          discount_breakdown?: Json | null
          margin_protected?: boolean | null
          carrier_name?: string | null
          awb_code?: string | null
          package_weight_kg?: number | null
          package_dimensions?: string | null
          packed_at?: string | null
          packed_by?: string | null
          dispatched_at?: string | null
          dispatched_by?: string | null
          carrier_tracking_url?: string | null
          delivered_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          order_number?: string | null
          user_id?: string
          order_type?: OrderType
          bolt_pincode?: string | null
          bolt_timeslot_id?: string | null
          bolt_session_status?: BoltSessionStatus | null
          status?: OrderStatus
          delivery_mode?: DeliveryMode
          try_on_status?: TryOnStatus | null
          try_on_window_start?: string | null
          try_on_window_end?: string | null
          fitting_started_at?: string | null
          fitting_duration_minutes?: number
          reconciled_at?: string | null
          original_total?: number | null
          total?: number
          invoice_number?: string | null
          tracking_barcode?: string | null
          tax_amount?: number
          shipping_fee?: number
          invoice_url?: string | null
          delivery_partner_id?: string | null
          shipping_address?: string | null
          delivery_notes?: string | null
          source_location_id?: string | null
          fulfillment_location_id?: string | null
          pos_session_id?: string | null
          is_pos_order?: boolean
          is_endless_aisle?: boolean
          billing_address_json?: Json | null
          shipping_address_json?: Json | null
          pos_payment_method?: PosPaymentMethod | null
          pos_payment_details?: Json | null
          promotion_id?: string | null
          coupon_code?: string | null
          discount_breakdown?: Json | null
          margin_protected?: boolean | null
          carrier_name?: string | null
          awb_code?: string | null
          package_weight_kg?: number | null
          package_dimensions?: string | null
          packed_at?: string | null
          packed_by?: string | null
          dispatched_at?: string | null
          dispatched_by?: string | null
          carrier_tracking_url?: string | null
          delivered_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "orders_user_id_fkey"
            columns: ["user_id"]
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_delivery_partner_id_fkey"
            columns: ["delivery_partner_id"]
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_bolt_timeslot_id_fkey"
            columns: ["bolt_timeslot_id"]
            referencedRelation: "bolt_timeslots"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_source_location_id_fkey"
            columns: ["source_location_id"]
            referencedRelation: "locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_fulfillment_location_id_fkey"
            columns: ["fulfillment_location_id"]
            referencedRelation: "locations"
            referencedColumns: ["id"]
          }
        ]
      }
      order_items: {
        Row: {
          id: string
          order_id: string
          product_id: string
          variant_id?: string | null
          quantity: number
          unit_price: number
          original_unit_price?: number | null
          discount_amount?: number | null
          final_unit_price?: number | null
          promotion_id?: string | null
          size: string | null
          is_kept: boolean | null
          try_on_decision: TryOnDecision
          rejection_reason: string | null
          picked_from_shelf_id?: string | null
          picked_at?: string | null
          picked_by?: string | null
          pick_tote_id?: string | null
          return_inwarded_at?: string | null
          return_refund_mode?: string | null
          hsn_code?: string | null
          cgst_rate?: number | null
          cgst_amount?: number | null
          sgst_rate?: number | null
          sgst_amount?: number | null
          igst_rate?: number | null
          igst_amount?: number | null
          created_at: string
        }
        Insert: {
          id?: string
          order_id: string
          product_id: string
          variant_id?: string | null
          quantity?: number
          unit_price: number
          original_unit_price?: number | null
          discount_amount?: number | null
          final_unit_price?: number | null
          promotion_id?: string | null
          size?: string | null
          is_kept?: boolean | null
          try_on_decision?: TryOnDecision
          rejection_reason?: string | null
          picked_from_shelf_id?: string | null
          picked_at?: string | null
          picked_by?: string | null
          pick_tote_id?: string | null
          return_inwarded_at?: string | null
          return_refund_mode?: string | null
          hsn_code?: string | null
          cgst_rate?: number | null
          cgst_amount?: number | null
          sgst_rate?: number | null
          sgst_amount?: number | null
          igst_rate?: number | null
          igst_amount?: number | null
          created_at?: string
        }
        Update: {
          id?: string
          order_id?: string
          product_id?: string
          variant_id?: string | null
          quantity?: number
          unit_price?: number
          original_unit_price?: number | null
          discount_amount?: number | null
          final_unit_price?: number | null
          promotion_id?: string | null
          size?: string | null
          is_kept?: boolean | null
          try_on_decision?: TryOnDecision
          rejection_reason?: string | null
          picked_from_shelf_id?: string | null
          picked_at?: string | null
          picked_by?: string | null
          pick_tote_id?: string | null
          return_inwarded_at?: string | null
          return_refund_mode?: string | null
          hsn_code?: string | null
          cgst_rate?: number | null
          cgst_amount?: number | null
          sgst_rate?: number | null
          sgst_amount?: number | null
          igst_rate?: number | null
          igst_amount?: number | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "order_items_order_id_fkey"
            columns: ["order_id"]
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_items_product_id_fkey"
            columns: ["product_id"]
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_items_variant_id_fkey"
            columns: ["variant_id"]
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          }
        ]
      }
      storefront_config: {
        Row: {
          id: string
          key: string
          value: Json
          description: string | null
          updated_by: string | null
          updated_at: string
        }
        Insert: {
          id?: string
          key: string
          value: Json
          description?: string | null
          updated_by?: string | null
          updated_at?: string
        }
        Update: {
          id?: string
          key?: string
          value?: Json
          description?: string | null
          updated_by?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      promotional_banners: {
        Row: {
          id: string
          title: string
          subtitle: string | null
          badge_text: string | null
          image_url: string | null
          cta_label: string
          cta_link: string
          display_order: number
          is_active: boolean
          start_date: string | null
          end_date: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          title: string
          subtitle?: string | null
          badge_text?: string | null
          image_url?: string | null
          cta_label?: string
          cta_link?: string
          display_order?: number
          is_active?: boolean
          start_date?: string | null
          end_date?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          title?: string
          subtitle?: string | null
          badge_text?: string | null
          image_url?: string | null
          cta_label?: string
          cta_link?: string
          display_order?: number
          is_active?: boolean
          start_date?: string | null
          end_date?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      bolt_pincodes: {
        Row: {
          id: string
          pincode: string
          city: string
          state: string
          is_active: boolean
          hub_location_id?: string | null
          max_daily_orders?: number
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          pincode: string
          city: string
          state?: string
          is_active?: boolean
          hub_location_id?: string | null
          max_daily_orders?: number
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          pincode?: string
          city?: string
          state?: string
          is_active?: boolean
          hub_location_id?: string | null
          max_daily_orders?: number
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      bolt_timeslots: {
        Row: {
          id: string
          label: string
          slot_start: string | null
          slot_end: string | null
          cutoff_time: string
          max_daily_capacity: number
          is_active: boolean
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          label: string
          slot_start?: string | null
          slot_end?: string | null
          cutoff_time?: string
          max_daily_capacity?: number
          is_active?: boolean
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          label?: string
          slot_start?: string | null
          slot_end?: string | null
          cutoff_time?: string
          max_daily_capacity?: number
          is_active?: boolean
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      page_layouts: {
        Row: {
          id: string
          page_slug: string
          page_title: string
          layout_json: Json
          is_published: boolean
          version: number
          meta_description: string | null
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          id?: string
          page_slug: string
          page_title?: string
          layout_json?: Json
          is_published?: boolean
          version?: number
          meta_description?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          id?: string
          page_slug?: string
          page_title?: string
          layout_json?: Json
          is_published?: boolean
          version?: number
          meta_description?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      storefront_tokens: {
        Row: {
          id: string
          theme_name: string
          tokens_json: Json
          is_active: boolean
          updated_at: string
        }
        Insert: {
          id?: string
          theme_name?: string
          tokens_json?: Json
          is_active?: boolean
          updated_at?: string
        }
        Update: {
          id?: string
          theme_name?: string
          tokens_json?: Json
          is_active?: boolean
          updated_at?: string
        }
        Relationships: []
      }
      product_reviews: {
        Row: {
          id: string
          product_id: string
          order_id: string
          order_item_id: string
          user_id: string
          rating: number
          title: string
          comment: string
          fit_indicator: FashionFitIndicator
          verified_purchase: boolean
          size_purchased: string | null
          is_bolt_try_on: boolean
          status: ReviewStatus
          moderated_by: string | null
          moderated_at: string | null
          rejection_reason: string | null
          admin_reply: string | null
          admin_replied_at: string | null
          admin_replied_by: string | null
          helpful_count?: number
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          product_id: string
          order_id: string
          order_item_id: string
          user_id: string
          rating: number
          title: string
          comment: string
          fit_indicator?: FashionFitIndicator
          verified_purchase?: boolean
          size_purchased?: string | null
          is_bolt_try_on?: boolean
          status?: ReviewStatus
          moderated_by?: string | null
          moderated_at?: string | null
          rejection_reason?: string | null
          admin_reply?: string | null
          admin_replied_at?: string | null
          admin_replied_by?: string | null
          helpful_count?: number
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          product_id?: string
          order_id?: string
          order_item_id?: string
          user_id?: string
          rating?: number
          title?: string
          comment?: string
          fit_indicator?: FashionFitIndicator
          verified_purchase?: boolean
          size_purchased?: string | null
          is_bolt_try_on?: boolean
          status?: ReviewStatus
          moderated_by?: string | null
          moderated_at?: string | null
          rejection_reason?: string | null
          admin_reply?: string | null
          admin_replied_at?: string | null
          admin_replied_by?: string | null
          helpful_count?: number
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_reviews_product_id_fkey"
            columns: ["product_id"]
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_reviews_order_id_fkey"
            columns: ["order_id"]
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_reviews_order_item_id_fkey"
            columns: ["order_item_id"]
            referencedRelation: "order_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_reviews_user_id_fkey"
            columns: ["user_id"]
            referencedRelation: "users"
            referencedColumns: ["id"]
          }
        ]
      }
      review_media: {
        Row: {
          id: string
          review_id: string
          image_url: string
          display_order: number
          created_at: string
        }
        Insert: {
          id?: string
          review_id: string
          image_url: string
          display_order?: number
          created_at?: string
        }
        Update: {
          id?: string
          review_id?: string
          image_url?: string
          display_order?: number
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "review_media_review_id_fkey"
            columns: ["review_id"]
            referencedRelation: "product_reviews"
            referencedColumns: ["id"]
          }
        ]
      }
      review_helpful_votes: {
        Row: {
          id: string
          review_id: string
          voter_key: string
          user_id: string | null
          created_at: string
        }
        Insert: {
          id?: string
          review_id: string
          voter_key: string
          user_id?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          review_id?: string
          voter_key?: string
          user_id?: string | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "review_helpful_votes_review_id_fkey"
            columns: ["review_id"]
            referencedRelation: "product_reviews"
            referencedColumns: ["id"]
          }
        ]
      }
      return_requests: {
        Row: {
          id: string
          order_id: string
          order_item_id: string
          user_id: string | null
          request_type: 'exchange' | 'return'
          replacement_size: string | null
          reason: string
          notes: string | null
          status: 'requested' | 'approved' | 'pickup_scheduled' | 'completed' | 'rejected'
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          order_id: string
          order_item_id: string
          user_id?: string | null
          request_type: 'exchange' | 'return'
          replacement_size?: string | null
          reason: string
          notes?: string | null
          status?: 'requested' | 'approved' | 'pickup_scheduled' | 'completed' | 'rejected'
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          order_id?: string
          order_item_id?: string
          user_id?: string | null
          request_type?: 'exchange' | 'return'
          replacement_size?: string | null
          reason?: string
          notes?: string | null
          status?: 'requested' | 'approved' | 'pickup_scheduled' | 'completed' | 'rejected'
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "return_requests_order_id_fkey"
            columns: ["order_id"]
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "return_requests_order_item_id_fkey"
            columns: ["order_item_id"]
            referencedRelation: "order_items"
            referencedColumns: ["id"]
          }
        ]
      }
      promotions: {
        Row: {
          id: string
          name: string
          slug: string
          description: string | null
          banner_image_url?: string | null
          promotion_type: PromotionType
          discount_type: DiscountType
          discount_value: number
          min_order_subtotal: number | null
          max_discount_amount: number | null
          is_stackable: boolean
          priority: number
          tier?: 1 | 2 | 3
          enforce_margin_floor: boolean
          starts_at: string
          ends_at: string | null
          is_active: boolean
          usage_limit_total: number | null
          usage_limit_per_customer: number | null
          total_redemptions_count: number
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          name: string
          slug: string
          description?: string | null
          banner_image_url?: string | null
          promotion_type?: PromotionType
          discount_type?: DiscountType
          discount_value: number
          min_order_subtotal?: number | null
          max_discount_amount?: number | null
          is_stackable?: boolean
          priority?: number
          tier?: 1 | 2 | 3
          enforce_margin_floor?: boolean
          starts_at?: string
          ends_at?: string | null
          is_active?: boolean
          usage_limit_total?: number | null
          usage_limit_per_customer?: number | null
          total_redemptions_count?: number
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          name?: string
          slug?: string
          description?: string | null
          banner_image_url?: string | null
          promotion_type?: PromotionType
          discount_type?: DiscountType
          discount_value?: number
          min_order_subtotal?: number | null
          max_discount_amount?: number | null
          is_stackable?: boolean
          priority?: number
          tier?: 1 | 2 | 3
          enforce_margin_floor?: boolean
          starts_at?: string
          ends_at?: string | null
          is_active?: boolean
          usage_limit_total?: number | null
          usage_limit_per_customer?: number | null
          total_redemptions_count?: number
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      promotion_rules: {
        Row: {
          id: string
          promotion_id: string
          target_type: RuleTargetType
          match_operator: string
          target_id: string | null
          rule_group_id?: string | null
          target_values?: string[]
          min_quantity: number | null
          created_at: string
        }
        Insert: {
          id?: string
          promotion_id: string
          target_type?: RuleTargetType
          match_operator?: string
          target_id?: string | null
          rule_group_id?: string | null
          target_values?: string[]
          min_quantity?: number | null
          created_at?: string
        }
        Update: {
          id?: string
          promotion_id?: string
          target_type?: RuleTargetType
          match_operator?: string
          target_id?: string | null
          rule_group_id?: string | null
          target_values?: string[]
          min_quantity?: number | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "promotion_rules_promotion_id_fkey"
            columns: ["promotion_id"]
            referencedRelation: "promotions"
            referencedColumns: ["id"]
          }
        ]
      }
      promotion_coupons: {
        Row: {
          id: string
          promotion_id: string
          code: string
          is_single_use: boolean
          max_uses: number | null
          times_used: number
          assigned_customer_email: string | null
          is_public?: boolean
          is_active: boolean
          created_at: string
        }
        Insert: {
          id?: string
          promotion_id: string
          code: string
          is_single_use?: boolean
          max_uses?: number | null
          times_used?: number
          assigned_customer_email?: string | null
          is_public?: boolean
          is_active?: boolean
          created_at?: string
        }
        Update: {
          id?: string
          promotion_id?: string
          code?: string
          is_single_use?: boolean
          max_uses?: number | null
          times_used?: number
          assigned_customer_email?: string | null
          is_public?: boolean
          is_active?: boolean
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "promotion_coupons_promotion_id_fkey"
            columns: ["promotion_id"]
            referencedRelation: "promotions"
            referencedColumns: ["id"]
          }
        ]
      }
      popup_campaigns: {
        Row: {
          id: string
          promotion_id: string | null
          title: string
          surface_tier: 'top_bar' | 'bottom_sheet' | 'floating_pill' | 'center_modal'
          target_routes: string[]
          target_categories: string[]
          target_products: string[]
          trigger_type: 'immediate' | 'delay' | 'scroll' | 'exit_intent' | 'cart_threshold'
          trigger_delay_seconds: number | null
          trigger_scroll_percentage: number | null
          priority_rank: number | null
          max_impressions_per_session: number | null
          cooldown_seconds: number | null
          is_active: boolean
          content: Json
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          promotion_id?: string | null
          title: string
          surface_tier?: 'top_bar' | 'bottom_sheet' | 'floating_pill' | 'center_modal'
          target_routes?: string[]
          target_categories?: string[]
          target_products?: string[]
          trigger_type?: 'immediate' | 'delay' | 'scroll' | 'exit_intent' | 'cart_threshold'
          trigger_delay_seconds?: number | null
          trigger_scroll_percentage?: number | null
          priority_rank?: number | null
          max_impressions_per_session?: number | null
          cooldown_seconds?: number | null
          is_active?: boolean
          content?: Json
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          promotion_id?: string | null
          title?: string
          surface_tier?: 'top_bar' | 'bottom_sheet' | 'floating_pill' | 'center_modal'
          target_routes?: string[]
          target_categories?: string[]
          target_products?: string[]
          trigger_type?: 'immediate' | 'delay' | 'scroll' | 'exit_intent' | 'cart_threshold'
          trigger_delay_seconds?: number | null
          trigger_scroll_percentage?: number | null
          priority_rank?: number | null
          max_impressions_per_session?: number | null
          cooldown_seconds?: number | null
          is_active?: boolean
          content?: Json
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "popup_campaigns_promotion_id_fkey"
            columns: ["promotion_id"]
            referencedRelation: "promotions"
            referencedColumns: ["id"]
          }
        ]
      }
      promotion_redemptions: {
        Row: {
          id: string
          promotion_id: string
          coupon_id: string | null
          order_id: string
          user_id: string | null
          customer_email: string
          original_subtotal: number
          discount_applied: number
          margin_clamped: boolean
          status: 'applied' | 'voided'
          voided_at: string | null
          redeemed_at: string
        }
        Insert: {
          id?: string
          promotion_id: string
          coupon_id?: string | null
          order_id: string
          user_id?: string | null
          customer_email: string
          original_subtotal: number
          discount_applied: number
          margin_clamped?: boolean
          status?: 'applied' | 'voided'
          voided_at?: string | null
          redeemed_at?: string
        }
        Update: {
          id?: string
          promotion_id?: string
          coupon_id?: string | null
          order_id?: string
          user_id?: string | null
          customer_email?: string
          original_subtotal?: number
          discount_applied?: number
          margin_clamped?: boolean
          status?: 'applied' | 'voided'
          voided_at?: string | null
          redeemed_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "promotion_redemptions_promotion_id_fkey"
            columns: ["promotion_id"]
            referencedRelation: "promotions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "promotion_redemptions_order_id_fkey"
            columns: ["order_id"]
            referencedRelation: "orders"
            referencedColumns: ["id"]
          }
        ]
      }
      price_schedules: {
        Row: {
          id: string
          product_id: string
          variant_id: string | null
          original_price: number
          scheduled_price: number
          starts_at: string
          ends_at: string
          is_active: boolean
          reason: string | null
          created_at: string
        }
        Insert: {
          id?: string
          product_id: string
          variant_id?: string | null
          original_price: number
          scheduled_price: number
          starts_at: string
          ends_at: string
          is_active?: boolean
          reason?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          product_id?: string
          variant_id?: string | null
          original_price?: number
          scheduled_price?: number
          starts_at?: string
          ends_at?: string
          is_active?: boolean
          reason?: string | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "price_schedules_product_id_fkey"
            columns: ["product_id"]
            referencedRelation: "products"
            referencedColumns: ["id"]
          }
        ]
      }
      api_idempotency_keys: {
        Row: {
          idempotency_key: string
          endpoint: string
          operator_id: string | null
          response_status: number | null
          response_body: Json | null
          created_at: string
        }
        Insert: {
          idempotency_key: string
          endpoint: string
          operator_id?: string | null
          response_status?: number | null
          response_body?: Json | null
          created_at?: string
        }
        Update: {
          idempotency_key?: string
          endpoint?: string
          operator_id?: string | null
          response_status?: number | null
          response_body?: Json | null
          created_at?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      adjust_variant_stock: {
        Args: {
          p_variant_id: string
          p_delta: number
        }
        Returns: {
          variant_id: string
          new_stock: number
          product_id: string
          new_product_stock: number
        }[]
      }
      receive_grn_and_putaway: {
        Args: {
          p_po_id: string
          p_location_id: string
          p_target_shelf_id: string
          p_operator_id: string
          p_received_items: Json
        }
        Returns: Json
      }
      process_pos_checkout: {
        Args: {
          p_location_id: string
          p_pos_session_id: string
          p_cashier_id: string
          p_customer_id: string | null
          p_customer_info: Json
          p_cart_items: Json
          p_payment_method: PosPaymentMethod
          p_payment_details: Json
          p_subtotal: number
          p_tax_amount: number
          p_discount_amount: number
          p_total: number
          p_is_endless_aisle?: boolean
          p_shipping_address?: Json | null
        }
        Returns: Json
      }
      move_shelf_stock: {
        Args: {
          p_location_id: string
          p_from_shelf_id: string
          p_to_shelf_id: string
          p_variant_id: string
          p_quantity: number
          p_operator_id: string
          p_notes?: string | null
        }
        Returns: Json
      }
      execute_stock_transfer: {
        Args: {
          p_transfer_id: string
          p_action: string
          p_target_shelf_id?: string | null
          p_operator_id?: string | null
          p_notes?: string | null
        }
        Returns: Json
      }
      allocate_and_pick_online_order: {
        Args: {
          p_order_id: string
          p_action: string
          p_location_id?: string | null
          p_picks?: Json | null
          p_operator_id?: string | null
        }
        Returns: Json
      }
      process_boris_return: {
        Args: {
          p_order_id: string
          p_order_item_id: string
          p_location_id: string
          p_target_shelf_id: string
          p_condition: QcStatus
          p_refund_mode: string
          p_operator_id: string
          p_notes?: string | null
        }
        Returns: Json
      }
      atomic_create_order_and_reserve: {
        Args: {
          p_order_data: Json
          p_items: Json
          p_source_location_id?: string | null
        }
        Returns: Json
      }
      generate_bin_directed_pick_wave: {
        Args: {
          p_order_ids: string[]
          p_location_id?: string | null
        }
        Returns: Json
      }
      confirm_shelf_pick: {
        Args: {
          p_order_item_id: string
          p_scanned_shelf_barcode: string
          p_scanned_variant_barcode?: string | null
          p_operator_id?: string | null
          p_tote_id?: string | null
        }
        Returns: Json
      }
      complete_bolt_try_on_reconciliation: {
        Args: {
          p_order_id: string
          p_decisions: Json
          p_payment_mode: string
          p_payment_ref?: string | null
          p_courier_id?: string | null
        }
        Returns: Json
      }
      inward_bolt_returns_at_dock: {
        Args: {
          p_order_id: string
          p_return_items: Json
          p_operator_id?: string | null
        }
        Returns: Json
      }
      approve_and_inward_return_request: {
        Args: {
          p_return_request_id: string
          p_action: string
          p_qc_condition?: string
          p_target_shelf_id?: string | null
          p_operator_id?: string | null
          p_notes?: string | null
        }
        Returns: Json
      }
      adjust_variant_stock_on_shelf: {
        Args: {
          p_variant_id: string
          p_delta: number
          p_location_id?: string | null
          p_shelf_id?: string | null
          p_operator_id?: string | null
          p_notes?: string | null
        }
        Returns: Json
      }
      execute_stock_transfer_lifecycle: {
        Args: {
          p_transfer_id: string
          p_action: string
          p_target_shelf_id?: string | null
          p_operator_id?: string | null
          p_notes?: string | null
          p_items_payload?: Json | null
        }
        Returns: Json
      }
      void_order_promotion_redemption: {
        Args: {
          p_order_id: string
        }
        Returns: Json
      }
      record_vendor_inbound_receipt: {
        Args: {
          p_supplier_id: string
          p_location_id: string
          p_default_shelf_id?: string | null
          p_supplier_invoice_no?: string | null
          p_notes?: string | null
          p_operator_id?: string | null
          p_items: Json
        }
        Returns: Json
      }
      receive_split_grn_and_putaway: {
        Args: {
          p_po_id: string
          p_challan_number?: string | null
          p_operator_id?: string | null
          p_splits?: Json
          p_freight_cost?: number
          p_duty_cost?: number
          p_other_landed_cost?: number
          p_asn_id?: string | null
        }
        Returns: Json
      }
      cancel_order_and_restock: {
        Args: {
          p_order_id: string
          p_operator_id?: string | null
          p_reason?: string | null
        }
        Returns: Json
      }
      suggest_putaway_bin: {
        Args: {
          p_location_id: string
          p_variant_id: string
          p_quantity?: number
        }
        Returns: {
          shelf_id: string
          coordinate: string
          barcode: string
          zone_code: string
          bin_role: string
          pick_sequence: number
          available_capacity: number
          score: number
          reason: string
        }[]
      }
      evaluate_pick_face_replenishment: {
        Args: {
          p_location_id: string
          p_shelf_id: string
          p_variant_id: string
        }
        Returns: string | null
      }
      complete_replenishment_task: {
        Args: {
          p_task_id: string
          p_operator_id?: string | null
          p_actual_qty?: number | null
        }
        Returns: Json
      }
      create_pick_wave: {
        Args: {
          p_location_id: string
          p_wave_type?: string
          p_order_ids?: string[] | null
          p_zone_filter?: string | null
          p_max_orders?: number
          p_operator_id?: string | null
        }
        Returns: Json
      }
      confirm_wave_pick_task: {
        Args: {
          p_pick_task_id: string
          p_scanned_bin_barcode?: string | null
          p_scanned_item_barcode?: string | null
          p_operator_id?: string | null
        }
        Returns: Json
      }
      verify_and_pack_order: {
        Args: {
          p_order_id: string
          p_carrier: string
          p_awb: string
          p_weight_grams?: number | null
          p_dimensions?: string | null
          p_tracking_url?: string | null
          p_operator_id?: string | null
        }
        Returns: Json
      }
      create_cycle_count_session: {
        Args: {
          p_location_id: string
          p_count_type?: string
          p_shelf_ids?: string[] | null
          p_zone_filter?: string | null
          p_blind_mode?: boolean
          p_notes?: string | null
          p_operator_id?: string | null
        }
        Returns: Json
      }
      submit_cycle_count_lines: {
        Args: {
          p_session_id: string
          p_counts: Json
          p_operator_id?: string | null
        }
        Returns: Json
      }
      approve_cycle_count_variance: {
        Args: {
          p_session_id: string
          p_decisions?: Json | null
          p_supervisor_id?: string | null
        }
        Returns: Json
      }
    }
    Enums: {
      user_role: UserRole
      order_status: OrderStatus
      delivery_mode: DeliveryMode
      try_on_status: TryOnStatus
      order_type: OrderType
      bolt_session_status: BoltSessionStatus
      try_on_decision: TryOnDecision
      location_type: LocationType
      zone_type: ZoneType
      inventory_movement_type: InventoryMovementType
      po_status: PoStatus
      qc_status: QcStatus
      transfer_status: TransferStatus
      pos_payment_method: PosPaymentMethod
      promotion_type: PromotionType
      discount_type: DiscountType
      rule_target_type: RuleTargetType
      review_status: ReviewStatus
      fashion_fit_indicator: FashionFitIndicator
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

// Model Type Aliases
export type StoreLocation = Database['public']['Tables']['locations']['Row']
export type Location = StoreLocation
export type LocationInsert = Database['public']['Tables']['locations']['Insert']
export type LocationUpdate = Database['public']['Tables']['locations']['Update']

export type LocationZone = Database['public']['Tables']['location_zones']['Row']
export type LocationZoneInsert = Database['public']['Tables']['location_zones']['Insert']
export type LocationZoneUpdate = Database['public']['Tables']['location_zones']['Update']

export type Shelf = Database['public']['Tables']['shelves']['Row']
export type ShelfInsert = Database['public']['Tables']['shelves']['Insert']
export type ShelfUpdate = Database['public']['Tables']['shelves']['Update']

export type ReplenishmentTask = Database['public']['Tables']['replenishment_tasks']['Row']
export type ReplenishmentTaskInsert = Database['public']['Tables']['replenishment_tasks']['Insert']
export type ReplenishmentTaskUpdate = Database['public']['Tables']['replenishment_tasks']['Update']

export type PickWave = Database['public']['Tables']['pick_waves']['Row']
export type PickWaveInsert = Database['public']['Tables']['pick_waves']['Insert']
export type PickWaveUpdate = Database['public']['Tables']['pick_waves']['Update']

export type PickTaskRow = Database['public']['Tables']['pick_tasks']['Row']
export type PickTaskInsert = Database['public']['Tables']['pick_tasks']['Insert']
export type PickTaskUpdate = Database['public']['Tables']['pick_tasks']['Update']

export interface PutawaySuggestion {
  shelf_id: string
  coordinate: string
  barcode: string
  zone_code: string
  bin_role: BinRole | string
  pick_sequence: number
  available_capacity: number
  score: number
  reason: string
}

export type ShelfInventory = Database['public']['Tables']['shelf_inventory']['Row']
export type ShelfInventoryInsert = Database['public']['Tables']['shelf_inventory']['Insert']
export type ShelfInventoryUpdate = Database['public']['Tables']['shelf_inventory']['Update']

export type InventoryLevel = Database['public']['Tables']['inventory_levels']['Row']
export type InventoryLevelInsert = Database['public']['Tables']['inventory_levels']['Insert']
export type InventoryLevelUpdate = Database['public']['Tables']['inventory_levels']['Update']

export type InventoryLedgerEntry = Database['public']['Tables']['inventory_ledger']['Row']
export type InventoryLedgerInsert = Database['public']['Tables']['inventory_ledger']['Insert']

export type Supplier = Database['public']['Tables']['suppliers']['Row']
export type SupplierInsert = Database['public']['Tables']['suppliers']['Insert']
export type SupplierUpdate = Database['public']['Tables']['suppliers']['Update']

export type PurchaseOrder = Database['public']['Tables']['purchase_orders']['Row']
export type PurchaseOrderInsert = Database['public']['Tables']['purchase_orders']['Insert']
export type PurchaseOrderUpdate = Database['public']['Tables']['purchase_orders']['Update']

export type PurchaseOrderItem = Database['public']['Tables']['purchase_order_items']['Row']
export type PurchaseOrderItemInsert = Database['public']['Tables']['purchase_order_items']['Insert']
export type PurchaseOrderItemUpdate = Database['public']['Tables']['purchase_order_items']['Update']

export type GoodsReceipt = Database['public']['Tables']['goods_receipts']['Row']
export type GoodsReceiptInsert = Database['public']['Tables']['goods_receipts']['Insert']

export type InboundShipment = Database['public']['Tables']['inbound_shipments']['Row']
export type InboundShipmentInsert = Database['public']['Tables']['inbound_shipments']['Insert']

export type InboundShipmentItem = Database['public']['Tables']['inbound_shipment_items']['Row']
export type InboundShipmentItemInsert = Database['public']['Tables']['inbound_shipment_items']['Insert']

export type CycleCountSession = Database['public']['Tables']['cycle_count_sessions']['Row']
export type CycleCountSessionInsert = Database['public']['Tables']['cycle_count_sessions']['Insert']

export type CycleCountLine = Database['public']['Tables']['cycle_count_lines']['Row']
export type CycleCountLineInsert = Database['public']['Tables']['cycle_count_lines']['Insert']

export type GoodsReceiptItem = Database['public']['Tables']['goods_receipt_items']['Row']
export type GoodsReceiptItemInsert = Database['public']['Tables']['goods_receipt_items']['Insert']

export type StockTransfer = Database['public']['Tables']['stock_transfers']['Row']
export type StockTransferInsert = Database['public']['Tables']['stock_transfers']['Insert']
export type StockTransferUpdate = Database['public']['Tables']['stock_transfers']['Update']

export type StockTransferItem = Database['public']['Tables']['stock_transfer_items']['Row']
export type StockTransferItemInsert = Database['public']['Tables']['stock_transfer_items']['Insert']

export type PosSession = Database['public']['Tables']['pos_sessions']['Row']
export type PosSessionInsert = Database['public']['Tables']['pos_sessions']['Insert']
export type PosSessionUpdate = Database['public']['Tables']['pos_sessions']['Update']

export type UserAddress = Database['public']['Tables']['user_addresses']['Row']
export type UserAddressInsert = Database['public']['Tables']['user_addresses']['Insert']
export type UserAddressUpdate = Database['public']['Tables']['user_addresses']['Update']

export type BoltPincode = Database['public']['Tables']['bolt_pincodes']['Row']
export type BoltPincodeInsert = Database['public']['Tables']['bolt_pincodes']['Insert']
export type BoltPincodeUpdate = Database['public']['Tables']['bolt_pincodes']['Update']

export type BoltTimeslot = Database['public']['Tables']['bolt_timeslots']['Row']
export type BoltTimeslotInsert = Database['public']['Tables']['bolt_timeslots']['Insert']
export type BoltTimeslotUpdate = Database['public']['Tables']['bolt_timeslots']['Update']

export type UserProfile = Database['public']['Tables']['users']['Row']
export type UserInsert = Database['public']['Tables']['users']['Insert']
export type UserUpdate = Database['public']['Tables']['users']['Update']

export type Category = Database['public']['Tables']['categories']['Row']
export type CategoryInsert = Database['public']['Tables']['categories']['Insert']
export type CategoryUpdate = Database['public']['Tables']['categories']['Update']

export type Address = Database['public']['Tables']['addresses']['Row']
export type AddressInsert = Database['public']['Tables']['addresses']['Insert']
export type AddressUpdate = Database['public']['Tables']['addresses']['Update']

export type Product = Database['public']['Tables']['products']['Row']
export type ProductInsert = Database['public']['Tables']['products']['Insert']
export type ProductUpdate = Database['public']['Tables']['products']['Update']

export type ProductMedia = Database['public']['Tables']['product_media']['Row']
export type ProductMediaInsert = Database['public']['Tables']['product_media']['Insert']
export type ProductMediaUpdate = Database['public']['Tables']['product_media']['Update']

export type ProductVariant = Database['public']['Tables']['product_variants']['Row']
export type ProductVariantInsert = Database['public']['Tables']['product_variants']['Insert']
export type ProductVariantUpdate = Database['public']['Tables']['product_variants']['Update']

export type StorefrontConfig = Database['public']['Tables']['storefront_config']['Row']
export type StorefrontConfigInsert = Database['public']['Tables']['storefront_config']['Insert']
export type StorefrontConfigUpdate = Database['public']['Tables']['storefront_config']['Update']

export type PromotionalBanner = Database['public']['Tables']['promotional_banners']['Row']
export type PromotionalBannerInsert = Database['public']['Tables']['promotional_banners']['Insert']
export type PromotionalBannerUpdate = Database['public']['Tables']['promotional_banners']['Update']

export type Order = Database['public']['Tables']['orders']['Row']
export type OrderInsert = Database['public']['Tables']['orders']['Insert']
export type OrderUpdate = Database['public']['Tables']['orders']['Update']

export type OrderItem = Database['public']['Tables']['order_items']['Row']
export type OrderItemInsert = Database['public']['Tables']['order_items']['Insert']
export type OrderItemUpdate = Database['public']['Tables']['order_items']['Update']

export interface OrderItemWithProduct extends OrderItem {
  product?: {
    id: string
    title: string
    image_url: string | null
    price: number
    material?: string | null
    category?: string | null
  } | null
  variant?: ProductVariant | null
}

export interface OrderWithItems extends Order {
  order_items?: OrderItemWithProduct[]
  user?: UserProfile | null
  courier?: UserProfile | null
  bolt_timeslot?: BoltTimeslot | null
  source_location?: Location | null
  fulfillment_location?: Location | null
}

// ==========================================
// SDUI (Server-Driven UI) & CMS Types
// ==========================================

export type ComponentType =
  | 'HeroBanner'
  | 'ProductGrid'
  | 'EditorialSplit'
  | 'MarqueeTicker'
  | 'CategoryCarousel'
  | 'ReviewsShowcase'
  | 'CustomDivBlock'
  | 'Spacer'
  | 'TextBanner'
  | 'Container'

export interface LayoutNode {
  id: string
  type: ComponentType
  name?: string
  isVisible: boolean
  className?: string
  styles?: Record<string, string | number>
  props: Record<string, any>
  children?: LayoutNode[]
}

export type PageLayout = Database['public']['Tables']['page_layouts']['Row']
export type PageLayoutInsert = Database['public']['Tables']['page_layouts']['Insert']
export type PageLayoutUpdate = Database['public']['Tables']['page_layouts']['Update']

export type StorefrontTokens = Database['public']['Tables']['storefront_tokens']['Row']
export type StorefrontTokensInsert = Database['public']['Tables']['storefront_tokens']['Insert']
export type StorefrontTokensUpdate = Database['public']['Tables']['storefront_tokens']['Update']

export type Collection = Database['public']['Tables']['collections']['Row']
export type CollectionInsert = Database['public']['Tables']['collections']['Insert']
export type CollectionUpdate = Database['public']['Tables']['collections']['Update']

export type CollectionCategory = Database['public']['Tables']['collection_categories']['Row']
export type CollectionCategoryInsert = Database['public']['Tables']['collection_categories']['Insert']

export type CollectionProduct = Database['public']['Tables']['collection_products']['Row']
export type CollectionProductInsert = Database['public']['Tables']['collection_products']['Insert']

export type CollectionGroupType = 'occasion' | 'collection' | 'season' | 'capsule'

export interface CollectionWithRelations extends Collection {
  category_ids?: string[]
  product_ids?: string[]
  product_count?: number
}

// Promotions & Pricing Engine Types
export type PromotionType = 'coupon' | 'automatic_cart' | 'tiered_threshold' | 'buy_x_get_y' | 'shipping_waiver'
export type DiscountType = 'percentage' | 'fixed_amount' | 'fixed_price' | 'free_shipping'
export type RuleTargetType =
  | 'entire_order'
  | 'category'
  | 'subcategory'
  | 'collection'
  | 'product'
  | 'variant'
  | 'try_on_eligible'
  | 'specific_sku'
  | 'delivery_mode'
  | 'customer_tier'

export type Promotion = Database['public']['Tables']['promotions']['Row']
export type PromotionInsert = Database['public']['Tables']['promotions']['Insert']
export type PromotionUpdate = Database['public']['Tables']['promotions']['Update']

export type PromotionRule = Database['public']['Tables']['promotion_rules']['Row']
export type PromotionRuleInsert = Database['public']['Tables']['promotion_rules']['Insert']
export type PromotionRuleUpdate = Database['public']['Tables']['promotion_rules']['Update']

export type PromotionCoupon = Database['public']['Tables']['promotion_coupons']['Row']
export type PromotionCouponInsert = Database['public']['Tables']['promotion_coupons']['Insert']
export type PromotionCouponUpdate = Database['public']['Tables']['promotion_coupons']['Update']

export type PromotionRedemption = Database['public']['Tables']['promotion_redemptions']['Row']
export type PromotionRedemptionInsert = Database['public']['Tables']['promotion_redemptions']['Insert']
export type PromotionRedemptionUpdate = Database['public']['Tables']['promotion_redemptions']['Update']

export type PriceSchedule = Database['public']['Tables']['price_schedules']['Row']
export type PriceScheduleInsert = Database['public']['Tables']['price_schedules']['Insert']
export type PriceScheduleUpdate = Database['public']['Tables']['price_schedules']['Update']

export interface PromotionWithRules extends Promotion {
  rules?: PromotionRule[]
  coupons?: PromotionCoupon[]
}

// =============================================================================
// Verified Purchase Reviews & Ratings Types
// =============================================================================
export type ReviewStatus = 'pending' | 'approved' | 'rejected' | 'hidden'
export type FashionFitIndicator = 'runs_small' | 'true_to_size' | 'runs_large'

export type ProductReview = Database['public']['Tables']['product_reviews']['Row']
export type ProductReviewInsert = Database['public']['Tables']['product_reviews']['Insert']
export type ProductReviewUpdate = Database['public']['Tables']['product_reviews']['Update']

export type ReviewMedia = Database['public']['Tables']['review_media']['Row']
export type ReviewMediaInsert = Database['public']['Tables']['review_media']['Insert']
export type ReviewMediaUpdate = Database['public']['Tables']['review_media']['Update']

export interface ProductReviewWithMedia extends ProductReview {
  media?: ReviewMedia[]
  user?: {
    id: string
    name?: string | null
    full_name?: string | null
    email?: string | null
  } | null
  order?: {
    id?: string
    order_number?: string
    created_at?: string
  } | null
  product?: {
    id: string
    title: string
    image_url: string | null
  } | null
}

export interface ProductRatingAggregate {
  average_rating: number
  review_count: number
  fit_runs_small_count: number
  fit_true_to_size_count: number
  fit_runs_large_count: number
  distribution: {
    1: number
    2: number
    3: number
    4: number
    5: number
  }
}

export interface EligibleReviewOrderItem {
  orderId: string
  orderItemId: string
  orderNumber: string
  size: string | null
  isBolt: boolean
  deliveredAt: string | null
}

export type ReturnRequest = Database['public']['Tables']['return_requests']['Row']
export type ReturnRequestInsert = Database['public']['Tables']['return_requests']['Insert']
export type ReturnRequestUpdate = Database['public']['Tables']['return_requests']['Update']

