export type SopCategoryId =
  | 'start_here'
  | 'operations'
  | 'inbound_finance'
  | 'catalog'
  | 'warehouse'
  | 'promotions'
  | 'tax_compliance'
  | 'people'

export type SopDifficulty = 'Easy' | 'Medium' | 'Careful'

export interface SopStep {
  id: string
  title: string
  action: string
  whereToClick?: string
  simpleWhy?: string
  tip?: string
  warning?: string
}

export interface SopFaq {
  question: string
  answer: string
}

export interface SopGuide {
  id: string
  category: SopCategoryId
  title: string
  shortTitle: string
  route: string
  routeLabel: string
  timeEstimate: string
  difficulty: SopDifficulty
  emoji: string
  summary: string
  analogy: string
  whenToUse: string
  prerequisites?: Array<{ guideId: string; label: string }>
  steps: SopStep[]
  verifyChecks: string[]
  faqs: SopFaq[]
  visualDiagram?: 'first_sale_flow' | 'gst_slab' | 'ap_gst_hold' | 'daily_routine'
  nextGuideId?: string
  keywords: string[]
  cashierVisible?: boolean
}

export interface SopCategory {
  id: SopCategoryId
  label: string
  description: string
}

export interface GlossaryTerm {
  term: string
  fullName: string
  simpleMeaning: string
  example: string
  relatedGuideId: string
}

export const SOP_CATEGORIES: SopCategory[] = [
  {
    id: 'start_here',
    label: 'Start Here (First Setup)',
    description: 'Follow these in order to take an empty store to its very first live item.',
  },
  {
    id: 'operations',
    label: 'Daily Operations',
    description: 'Dashboard, exceptions, orders, packing, dispatch, and Bolt try-on.',
  },
  {
    id: 'inbound_finance',
    label: 'Inbound & Accounts Payable',
    description: 'Vendors, receiving deliveries, purchase orders, and paying suppliers safely.',
  },
  {
    id: 'catalog',
    label: 'Catalog & Storefront',
    description: 'Photos, prices, categories, collections, reviews, and barcode labels.',
  },
  {
    id: 'warehouse',
    label: 'Warehouse & Audit',
    description: 'Stores, shelf bins, stock transfers, cycle counts, and the audit ledger.',
  },
  {
    id: 'promotions',
    label: 'Promotions & Storefront CMS',
    description: 'Coupons, sales, markdowns, pop-ups, analytics, and homepage design.',
  },
  {
    id: 'tax_compliance',
    label: 'GST, Tax & Invoices',
    description: 'Plain-English guides for GST slabs, GSTR-1, GSTR-3B, ITC, E-Invoices, and PDFs.',
  },
  {
    id: 'people',
    label: 'Customers & Staff',
    description: 'Customer profiles, order history, Bolt keep-rate, and team roles.',
  },
]

export const FIRST_TIME_SETUP_IDS: string[] = [
  'locations-shelves',
  'categories',
  'suppliers',
  'inbound-intake',
  'ai-media-studio',
  'storefront-publish',
  'barcodes',
  'orders-fulfillment',
]

export const SOP_GUIDES: SopGuide[] = [
  // =====================================================================
  // START HERE / WAREHOUSE & FIRST-TIME SETUP
  // =====================================================================
  {
    id: 'locations-shelves',
    category: 'start_here',
    title: 'Step 1: Add Your Store, Warehouse & First Shelf Bin',
    shortTitle: 'Locations & Shelves',
    route: '/locations',
    routeLabel: 'Open Locations & Shelves',
    timeEstimate: '3 min',
    difficulty: 'Easy',
    emoji: '1',
    summary:
      'Before you can store a single kurta or saree, the app needs to know which building it lives in and which shelf it sits on.',
    analogy:
      'Think of a Location as your house, Zones as rooms (Receiving, Storage, Display, Returns), and Shelf Bins as labeled boxes inside each room.',
    whenToUse: 'Once when opening a new warehouse or boutique, or whenever you add new racks/bins.',
    steps: [
      {
        id: 'loc-1',
        title: 'Open Locations & Shelves',
        action: 'Click "Locations & Shelves" in the left sidebar under Warehouse & WMS.',
        whereToClick: 'Sidebar → Locations & Shelves',
        simpleWhy: 'This page lists every warehouse, store, and returns hub in your business.',
      },
      {
        id: 'loc-2',
        title: 'Click Add Location',
        action: 'Press the white "Add Location" button in the top-right corner.',
        whereToClick: 'Top-right → Add Location',
        simpleWhy: 'A slide-over form opens on the right so you can enter the building details.',
      },
      {
        id: 'loc-3',
        title: 'Fill in the Location details',
        action:
          'Enter a short Location Code (like BLR-WH01), pick Node Type (Mother Warehouse / Physical Boutique / Quarantine & Returns Center), enter Node Name, Address, City, State, PIN Code, and GSTIN if you have it.',
        simpleWhy: 'The Location Code shows up on shelf labels, transfers, and reports. The State helps pick the right 2-digit GST code automatically (for example, Karnataka = 29).',
        tip: 'Keep codes short and memorable: BLR-WH01 for Bengaluru Warehouse, BOM-ST01 for Mumbai Store.',
      },
      {
        id: 'loc-4',
        title: 'Click Provision Node',
        action: 'Save the location. The app automatically creates 5 starter rooms (zones): RCV (Receiving Dock), BLK (Bulk Storage), FLR (Sales Floor), QRN (Quarantine & Returns), and BCK (Backroom Reserve).',
        whereToClick: 'Drawer bottom → Provision Node',
        simpleWhy: 'You do not have to build the rooms by hand — the system sets them up for you!',
      },
      {
        id: 'loc-5',
        title: 'Open Manage Shelves and create your first bin',
        action: 'On the new row in the table, click "Manage Shelves", then click "Add Shelf" / "Add Bin". Pick a Zone (start with FLR or BLK), enter Aisle (A), Rack (01), Shelf (A1), capacity, and save.',
        whereToClick: 'Table row → Manage Shelves → Add Shelf',
        simpleWhy: 'Every item you receive needs a home shelf coordinate like BLK-A-01-A1 so warehouse staff can find it fast.',
      },
      {
        id: 'loc-6',
        title: 'Switch active hub anytime from the top bar',
        action: 'Notice the location dropdown in the top header. Leave it on ALL to see every store combined, or choose one hub to focus on just that building.',
        simpleWhy: 'It keeps your counts tidy when you grow to multiple boutiques and warehouses.',
      },
    ],
    verifyChecks: [
      'Your new Location row appears in the table with status "Active" and "5 Zones".',
      'Inside "Manage Shelves", you see at least 1 shelf bin (e.g., BLK-A-01-A1).',
      'The new Location also appears inside the top header hub switcher dropdown.',
    ],
    faqs: [
      {
        question: 'Can I edit or pause a store later?',
        answer: 'Yes! Click the pencil icon to edit name/address/GSTIN, or the power icon to switch a location between Active and Offline.',
      },
      {
        question: 'What is a Pick Face vs Bulk Reserve bin?',
        answer: 'Pick Face bins are easy-to-reach shelves used when packing orders fast. Bulk Reserve bins hold extra backup stock high up or in the back room.',
      },
    ],
    visualDiagram: 'first_sale_flow',
    nextGuideId: 'categories',
    keywords: ['location', 'store', 'warehouse', 'boutique', 'shelf', 'bin', 'zone', 'setup', 'first', 'provision', 'state code', 'gstin', 'replenishment', 'cycle count'],
  },
  {
    id: 'categories',
    category: 'start_here',
    title: 'Step 2: Create Product Categories',
    shortTitle: 'Categories',
    route: '/categories',
    routeLabel: 'Open Categories',
    timeEstimate: '2 min',
    difficulty: 'Easy',
    emoji: '2',
    summary:
      'Categories are the clean folders that organize your clothes on the website (like Kurta Sets, Sarees, Anarkali Sets, or Hoodies).',
    analogy:
      'Like aisles inside a supermarket — shoppers click "Kurta Sets" instead of digging through every single item at once.',
    whenToUse: 'Before adding your first items, or when launching a brand-new clothing type.',
    steps: [
      {
        id: 'cat-1',
        title: 'Open Categories',
        action: 'Click "Categories" under Storefront & Catalog in the left sidebar.',
        whereToClick: 'Sidebar → Categories',
      },
      {
        id: 'cat-2',
        title: 'Add a new category',
        action: 'Click the button to create a new category. Enter a clear name (for example, "Banarasi Sarees").',
        simpleWhy: 'The URL slug (like banarasi-sarees) is created cleanly for your storefront links.',
        tip: 'Keep names short, plural, and shopper-friendly — "Silk Sarees" is better than "SS-2026-VEND-SILK".',
      },
      {
        id: 'cat-3',
        title: 'Save and repeat for your main clothing types',
        action: 'Save your category. Start simple with 3–5 broad categories before adding sub-types.',
      },
    ],
    verifyChecks: [
      'Your new category appears in the Categories list.',
      'It is selectable when you publish an item in Storefront Inventory.',
    ],
    faqs: [
      {
        question: 'Category vs Collection — what is the difference?',
        answer: 'A Category is WHAT the item is (Saree, Kurta, Lehenga). A Collection is the MOOD or OCCASION (Royal Weddings, Festive Edit, Resort & Travel). One Saree can sit in 1 Category and many Collections!',
      },
    ],
    nextGuideId: 'suppliers',
    keywords: ['category', 'categories', 'folder', 'type', 'slug', 'kurta', 'saree', 'setup', 'first'],
  },
  {
    id: 'suppliers',
    category: 'start_here',
    title: 'Step 3: Add Your First Supplier (Vendor)',
    shortTitle: 'Suppliers / Vendors',
    route: '/suppliers',
    routeLabel: 'Open Suppliers',
    timeEstimate: '3 min',
    difficulty: 'Easy',
    emoji: '3',
    summary:
      'Every time stock arrives at your warehouse, the app tracks who sent it, what they charge, and whether you need to pay them under MSME 45-day rules.',
    analogy:
      'Like your phone contacts book, except for the weavers, factories, and wholesalers you buy clothes from.',
    whenToUse: 'Whenever you start buying from a new vendor, or need to update a vendor bank/GST detail or pause an old vendor.',
    prerequisites: [{ guideId: 'locations-shelves', label: 'Location Setup' }],
    steps: [
      {
        id: 'sup-1',
        title: 'Open Suppliers',
        action: 'Click "Suppliers" in the left sidebar under Inbound & Sourcing.',
        whereToClick: 'Sidebar → Suppliers',
      },
      {
        id: 'sup-2',
        title: 'Click Add Supplier',
        action: 'Click the "+ Add Supplier" button at the top right.',
        whereToClick: 'Top-right → Add Supplier',
      },
      {
        id: 'sup-3',
        title: 'Fill in basic identity & contact details',
        action: 'Enter the Supplier Name, contact person, phone number, email, and address.',
        simpleWhy: 'Your warehouse team uses this to chase late deliveries, and finance uses it on purchase orders.',
      },
      {
        id: 'sup-4',
        title: 'Add Tax & MSME details (important for Finance!)',
        action: 'If available, enter their GSTIN, MSME category (Micro / Small / Medium / Non-MSME), Udyam registration number, and payment terms (e.g., 30 or 45 days).',
        simpleWhy: 'In India, MSME Micro/Small suppliers must be paid within 45 days (Section 43B(h)). Entering this now lets the Accounts Payable desk warn you BEFORE a bill turns overdue!',
        warning: 'Never leave GSTIN wrong if you claim tax credit (ITC). You can double-check any GSTIN inside the GST Overview tab.',
      },
      {
        id: 'sup-5',
        title: 'Click Register Supplier',
        action: 'Press "Register Supplier" at the bottom of the drawer to save.',
        whereToClick: 'Drawer bottom → Register Supplier',
      },
    ],
    verifyChecks: [
      'The new supplier shows up in the Suppliers table with its vendor code.',
      'You can pick this supplier inside Inbound Desk → Vendor Direct Intake.',
    ],
    faqs: [
      {
        question: 'A vendor stopped working with us. Should I delete them?',
        answer: 'No — use the Archive / Deactivate toggle instead! Archiving hides them from active lists while keeping past bills, purchase orders, and tax records safely intact.',
      },
      {
        question: 'Where do I see archived vendors?',
        answer: 'Use the Active / Archived filter at the top of the Suppliers page to view or restore them anytime.',
      },
    ],
    nextGuideId: 'inbound-intake',
    keywords: ['supplier', 'vendor', 'add vendor', 'first vendor', 'msme', 'udyam', 'gstin', 'archive', 'deactivate', '43b', 'setup'],
  },
  {
    id: 'inbound-intake',
    category: 'start_here',
    title: 'Step 4: Receive Your First Inbound Stock (Intake, POs & ASNs)',
    shortTitle: 'Inbound Desk',
    route: '/inbound',
    routeLabel: 'Open Inbound Desk',
    timeEstimate: '5 min',
    difficulty: 'Medium',
    emoji: '4',
    summary:
      'Inbound Desk is where garments officially enter your warehouse. Items received here stay private until you price, photograph, and publish them.',
    analogy:
      'Think of this as the back door of your shop where boxes arrive from the delivery truck. You count what arrived and put it in a safe box — customers cannot see it yet!',
    whenToUse: 'Every time stock arrives from a supplier, when creating a Purchase Order (PO), or tracking an incoming shipment (ASN).',
    prerequisites: [
      { guideId: 'locations-shelves', label: 'Location + Shelf Bin' },
      { guideId: 'suppliers', label: 'At least 1 Supplier' },
    ],
    steps: [
      {
        id: 'inb-1',
        title: 'Choose the right tab on the Inbound Desk',
        action:
          'Open Inbound Desk. There are 4 tabs: "Vendor Direct Intake" (fastest for stock that already arrived), "Receipts" (past deliveries you can inspect or edit), "Purchase Orders & Split-GRN" (order first, receive later in parts), and "ASN" (advance notice of trucks coming soon).',
        whereToClick: 'Sidebar → Inbound Desk → choose tab',
        tip: 'Adding your very first item? Use "Vendor Direct Intake" — it takes 2 minutes!',
      },
      {
        id: 'inb-2',
        title: 'Pick the Supplier and Destination Location',
        action: 'Select the vendor who sent the clothes, the warehouse/store receiving them, and the invoice/challan number and date.',
        simpleWhy: 'Linking the vendor invoice number connects directly to your Accounts Payable and GST ITC matching later.',
      },
      {
        id: 'inb-3',
        title: 'Add garment rows (SKU, size, color, quantity & vendor cost)',
        action: 'Enter each item name, SKU, size, color, quantity received, and the vendor unit cost (what YOU paid the supplier). Pick the shelf bin if prompted.',
        simpleWhy: 'Unit cost updates the item’s WAC (Weighted Average Cost). That is how the app protects your profit margin when you set selling prices later!',
      },
      {
        id: 'inb-4',
        title: 'Submit the intake to stage stock privately',
        action: 'Save/submit the delivery. Your items now exist in inventory and in the Audit Ledger, marked as unpublished/private.',
        simpleWhy: 'Customers will never accidentally see a half-finished product with zero photos or ₹0 price.',
      },
      {
        id: 'inb-5',
        title: 'Using Purchase Orders? Follow Draft → Approve → Split-GRN',
        action: 'In the "Purchase Orders & Split-GRN" tab, create a draft PO, edit if needed, click Approve when ready, and record partial deliveries (GRN) as boxes arrive. Cancel drafts you do not need.',
        whereToClick: 'Inbound Desk → Purchase Orders & Split-GRN',
      },
    ],
    verifyChecks: [
      'Your delivery appears under the "Receipts" tab on Inbound Desk.',
      'The item shows up in Storefront Inventory as "Awaiting Listing" / unpublished.',
      'Stock quantity is logged in the Audit Ledger with a reference back to this receipt.',
    ],
    faqs: [
      {
        question: 'I made a typo in the invoice number or freight cost on a receipt. Can I fix it?',
        answer: 'Yes! Open the "Receipts" tab and use the edit button on the shipment header or item row, then click "Save Changes".',
      },
      {
        question: 'What is Split-GRN?',
        answer: 'If you ordered 100 kurtas and the truck only brought 60 today and 40 next week, Split-GRN lets you receive 60 today and keep the PO open for the remaining 40.',
      },
    ],
    nextGuideId: 'ai-media-studio',
    keywords: ['inbound', 'intake', 'first order', 'po', 'purchase order', 'grn', 'split grn', 'asn', 'receipt', 'wac', 'vendor direct', 'freight', 'landed cost'],
  },
  {
    id: 'ai-media-studio',
    category: 'start_here',
    title: 'AI Media Studio: Drop Photo Folders & Generate Studio Assets',
    shortTitle: 'AI Media Studio',
    route: '/media-studio',
    routeLabel: 'Open AI Media Studio',
    timeEstimate: '4 min',
    difficulty: 'Easy',
    emoji: 'A',
    summary:
      'Drag entire folders of raw garment photos from your computer, assign them to inventory items, draft product copy with AI, and generate editorial studio photos before publishing.',
    analogy:
      'A digital photo studio and copywriter right inside your admin panel — drop messy vendor photos in one side, get polished boutique descriptions and model shots out the other.',
    whenToUse: 'After receiving new stock on the Inbound Desk, before publishing products in Storefront Inventory, or when refreshing photos/copy on existing items.',
    prerequisites: [
      { guideId: 'inbound-intake', label: 'Received Inventory Item' },
    ],
    steps: [
      {
        id: 'ai-1',
        title: 'Stage 1 — Drop Folders in Vault & Folders',
        action:
          'Open AI Media Studio and drag an entire folder (including subfolders) of garment photos anywhere onto the screen — or click "Drop / Import Folder". Nested folders recreate automatically and duplicate photos are skipped via SHA-256 checks.',
        whereToClick: 'Sidebar → AI Media Studio → 1. Vault & Folders',
        tip: 'Supported formats: JPEG, PNG, WebP & AVIF (up to 10 MB per photo).',
      },
      {
        id: 'ai-2',
        title: 'Pick your Active Inventory Item & assign photos',
        action:
          'Use the searchable Active Inventory Item bar at the top to choose a [DRAFT] or [LIVE] garment. Select one or more photos in the grid — a floating bar slides up at the bottom. Click "Assign to Item" to link them.',
        whereToClick: 'Floating Bottom Bar → Assign to Item',
      },
      {
        id: 'ai-3',
        title: 'Stage 2 — Generate Product Copy',
        action:
          'Switch to "2. AI Copywriter". Add optional tone notes, then click "Generate Product Copy". Review the draft title, editorial description, material, edition tag, occasion tags, and suggested HSN code. Tick the fields you want and press "Apply Selected Fields to Product".',
        whereToClick: '2. AI Copywriter → Generate Product Copy → Apply Selected Fields',
        simpleWhy: 'Nothing overwrites your live product automatically — you always review and approve first.',
      },
      {
        id: 'ai-4',
        title: 'Stage 3 — Generate Studio Photos & Approve',
        action:
          'Switch to "3. AI Photo Studio". Choose from 6 fashion presets (Editorial Indian Model, Architectural Lookbook, Ghost Mannequin Studio, Luxury Flat-Lay Drape, Macro Weave Detail, or Pure E-Commerce Backdrop), pick aspect ratio (3:4, 4:5, 1:1), and click "Generate Studio Photo". Compare Before vs After side-by-side, then click "Add to Product Gallery" or "Approve & Set as Primary Photo".',
        whereToClick: '3. AI Photo Studio → Generate Studio Photo → Approve & Set as Primary Photo',
      },
      {
        id: 'ai-5',
        title: 'Stage 4 — Monitor Activity, Test Mode & Gemini Keys',
        action:
          'Switch to "4. Activity & Keys" to view daily quota usage, job logs, and provider status. By default, AI_TEST_MODE=true runs safely at zero cost with realistic previews. When ready for live Gemini output, add GEMINI_API_KEY to apps/admin/.env.local and set AI_TEST_MODE=false.',
        whereToClick: '4. Activity & Keys',
        warning: 'Run migration packages/supabase/migrations/20261224_ai_media_studio.sql in Supabase SQL Editor once so folders, assets, and job history persist.',
      },
    ],
    verifyChecks: [
      'Dropped folders appear in the left Library Folders tree with accurate photo counts.',
      'Approved AI photos appear inside the product gallery on Storefront Inventory and persist on reload.',
      'Applied copy fields (Title, Description, Material, HSN) appear immediately on the product edit page.',
    ],
    faqs: [
      {
        question: 'Can I swap Gemini for another image provider later?',
        answer: 'Yes! Text (AI_TEXT_PROVIDER) and images (AI_IMAGE_PROVIDER) are configured separately in .env.local so you can plug in another provider anytime without changing the UI.',
      },
      {
        question: 'Does AI Media Studio work without spending API credits?',
        answer: 'Yes — while AI_TEST_MODE=true, both Copywriter and Photo Studio run free offline simulations so your team can practice the entire flow first.',
      },
    ],
    nextGuideId: 'storefront-publish',
    keywords: ['ai', 'media studio', 'folder', 'drag and drop', 'gemini', 'copywriter', 'photo studio', 'preset', 'studio photos', 'sample', 'raw', 'test mode', 'sha256', 'approve'],
  },
  {
    id: 'storefront-publish',
    category: 'start_here',
    title: 'Step 5: Add Photos, Price & Publish to the Storefront',
    shortTitle: 'Storefront Inventory & Publish',
    route: '/storefront-inventory',
    routeLabel: 'Open Storefront Inventory',
    timeEstimate: '4 min',
    difficulty: 'Easy',
    emoji: '5',
    summary:
      'Turn a privately staged warehouse batch into a gorgeous live product on your customer website — with studio photos, MRP, selling price, HSN code, and margin protection.',
    analogy:
      'Like ironing a dress, clipping on the price tag, putting it on the mannequin, and moving it into the front display window!',
    whenToUse: 'Right after receiving new stock on the Inbound Desk, or anytime you update photos, prices, or HSN codes.',
    prerequisites: [
      { guideId: 'categories', label: 'At least 1 Category' },
      { guideId: 'inbound-intake', label: 'Received Inbound Item' },
    ],
    steps: [
      {
        id: 'pub-1',
        title: 'Open Storefront Inventory',
        action: 'Click "Storefront Inventory" in the sidebar. You will see both live products and newly received items waiting to be published.',
        whereToClick: 'Sidebar → Storefront Inventory',
      },
      {
        id: 'pub-2',
        title: 'Open the unpublished item (New Listing screen)',
        action: 'Click into the item marked "Awaiting Listing" (or go to /storefront-inventory/new and pick a batch from the inbound queue).',
        whereToClick: 'Click item row or "+ New Listing"',
      },
      {
        id: 'pub-3',
        title: 'Set Title, URL Slug, Category & HSN Code',
        action: 'Give the item a clean customer-facing title, confirm the auto-generated URL slug, pick its Category, and enter the HSN Code (e.g., 62064000 for blouses / 5007 for silk sarees).',
        simpleWhy: 'The HSN code is required on GST invoices so the right tax category is printed and filed automatically.',
      },
      {
        id: 'pub-4',
        title: 'Set Selling Price & MRP (Watch the Margin Guard!)',
        action: 'Enter the Selling Price (what customers pay) and MRP (the higher struck-through price). If your selling price is lower than your Vendor Cost (WAC), the app warns you with a safety checkbox so you never lose money by accident.',
        tip: 'For apparel in India, items at or below ₹1,000 attract 5% GST, while items above ₹1,000 attract 12% GST.',
      },
      {
        id: 'pub-5',
        title: 'Upload at least 1 studio photo (up to 10)',
        action: 'Upload clear vertical photos of the garment. The Publish button stays safely locked until at least 1 photo is attached.',
        warning: 'Use bright, clean photos with consistent aspect ratio so your storefront grid looks like a luxury boutique.',
      },
      {
        id: 'pub-6',
        title: 'Check readiness & click Publish Live',
        action: 'Look at the publish readiness checklist at the bottom. Save as Draft if you want to finish later, or click Publish Live to show it on the storefront immediately!',
        whereToClick: 'Bottom bar → Publish Live',
      },
    ],
    verifyChecks: [
      'The item badge changes from "Awaiting Listing" to "Live".',
      'Its HSN code, selling price, MRP, and photos remain after refreshing the page.',
      'The storefront attention badge in the sidebar decreases by 1.',
    ],
    faqs: [
      {
        question: 'Why won’t the Publish button let me click it?',
        answer: 'Check the readiness message at the bottom! It usually means you are missing at least 1 photo, a price greater than ₹0, a category, or the below-cost confirmation checkbox.',
      },
      {
        question: 'Can I save prices and photos without making it public yet?',
        answer: 'Yes! Save Draft keeps all your work safely stored while the item stays hidden from shoppers.',
      },
    ],
    nextGuideId: 'barcodes',
    keywords: ['storefront', 'publish', 'first item', 'photo', 'image', 'price', 'mrp', 'hsn', 'draft', 'live', 'margin', 'wac', 'merchandising'],
  },
  {
    id: 'barcodes',
    category: 'start_here',
    title: 'Step 6: Generate, Save & Print Barcodes and Shelf Labels',
    shortTitle: 'Barcode Studio',
    route: '/barcodes',
    routeLabel: 'Open Barcode Studio',
    timeEstimate: '2 min',
    difficulty: 'Easy',
    emoji: '6',
    summary:
      'Create scannable EAN-13 / Code-128 hangtags for clothes, coordinate stickers for shelves, and reference barcodes for POs or shipments.',
    analogy:
      'Giving every dress and every shelf its own unique secret fingerprint so a barcode scanner recognizes it in a split second.',
    whenToUse: 'After adding new garments or setting up new warehouse shelves.',
    prerequisites: [
      { guideId: 'locations-shelves', label: 'Shelf Bins' },
      { guideId: 'storefront-publish', label: 'Product Variants' },
    ],
    steps: [
      {
        id: 'bar-1',
        title: 'Open Barcode Studio & pick your tab',
        action: 'Choose from 3 tabs: "Hangtags" (product tags with price/HSN/Mfg date), "Shelves" (bin stickers like LOC-BLR-WH01-BLK-A-01-A1), or "Documents" (custom barcodes for POs/manifests).',
        whereToClick: 'Sidebar → Barcode Studio',
      },
      {
        id: 'bar-2',
        title: 'Pick Product & Variant (for Hangtags)',
        action: 'Select the garment and size/color variant. Choose EAN-13 (standard retail barcode with auto check-digit) or Code-128 (letters + numbers).',
      },
      {
        id: 'bar-3',
        title: 'Set Prefix, HSN Code & Mfg Date',
        action: 'Enter your EAN prefix (optional custom value), verify the HSN code, and confirm the Mfg Date (defaults to the current month/year).',
      },
      {
        id: 'bar-4',
        title: 'Save Barcode to Database before printing!',
        action: 'Click the Save button so the barcode writes directly to the product variant in the database — not just on your screen.',
        simpleWhy: 'If you print without saving, your scanner will not recognize the tag later!',
      },
      {
        id: 'bar-5',
        title: 'Print your batch',
        action: 'Choose tag size (50×25mm standard or 38×25mm compact), set batch count, and print.',
      },
    ],
    verifyChecks: [
      'A green saved confirmation appears after saving the barcode.',
      'Reloading the page still displays the exact same barcode for that variant.',
      'On the Shelves tab, your location dropdown lists your hubs and shelf bins.',
    ],
    faqs: [
      {
        question: 'What is the difference between EAN-13 and Code-128?',
        answer: 'EAN-13 is 13 digits only (classic supermarket/retail hangtag). Code-128 handles letters, dashes, and numbers — perfect for shelf bins (BLK-A-01-A1) and document IDs (PO-2026-001).',
      },
    ],
    nextGuideId: 'orders-fulfillment',
    keywords: ['barcode', 'ean13', 'code128', 'hangtag', 'sticker', 'label', 'shelf label', 'print', 'mfg date', 'scan'],
  },

  // =====================================================================
  // DAILY OPERATIONS
  // =====================================================================
  {
    id: 'dashboard',
    category: 'operations',
    title: 'Dashboard: Read Your Store Pulse in 30 Seconds',
    shortTitle: 'Dashboard',
    route: '/dashboard',
    routeLabel: 'Open Dashboard',
    timeEstimate: '1 min',
    difficulty: 'Easy',
    emoji: 'D',
    summary:
      'Your morning home screen showing sales, order counts, and trends across Today, 7D, or 30D.',
    analogy:
      'Like the dashboard of a car — one glance tells you how fast you are going and if any warning light is on.',
    whenToUse: 'First thing every morning and at end-of-day wrap-up.',
    steps: [
      {
        id: 'dash-1',
        title: 'Switch the time window',
        action: 'Click "Today", "7D", or "30D" at the top of the dashboard to compare today’s pulse against the past week or month.',
        whereToClick: 'Top-right → Today / 7D / 30D',
      },
      {
        id: 'dash-2',
        title: 'Navigate effortlessly with the redesigned Sidebar & Top Bar',
        action:
          'Use "Quick find menu..." in the sidebar to jump straight to any module. Click any group header to collapse/expand sections (collapsed groups still show total pending badge counts). Use the sidebar footer for the Light/Dark theme switcher and Sign Out. In the top bar, use the Node Switcher (ALL / specific hub), ⌘K Search/Scanner, Alerts Bell, and the Typography (T) menu for Font Family + Text Size (A- / A / A+).',
        tip: 'Press T → A+ in the top header anytime if you want larger, easier-to-read text across the entire app!',
      },
      {
        id: 'dash-3',
        title: 'Look at the colored badges in the sidebar',
        action: 'Any colored number next to a sidebar item means work is waiting (open orders, exceptions, reviews, or urgent MSME bills).',
        tip: 'Your daily goal: drive red badges down to zero!',
      },
    ],
    verifyChecks: [
      'Numbers update cleanly when switching between Today, 7D, and 30D.',
      'You know which sidebar items have pending work badges.',
    ],
    faqs: [
      {
        question: 'What does a green pulsing dot badge mean?',
        answer: 'That indicates something is LIVE right now — like an open Bolt Try-On fitting session or an active register shift.',
      },
    ],
    visualDiagram: 'daily_routine',
    nextGuideId: 'exceptions',
    keywords: ['dashboard', 'home', 'kpi', 'revenue', 'today', '7d', '30d', 'chart', 'morning', 'routine'],
  },
  {
    id: 'exceptions',
    category: 'operations',
    title: 'SLA & Exceptions Command: Fix Fires First',
    shortTitle: 'SLA & Exceptions',
    route: '/exceptions',
    routeLabel: 'Open SLA & Exceptions',
    timeEstimate: '2 min',
    difficulty: 'Easy',
    emoji: '!',
    summary:
      'One single inbox showing everything that is late, stuck, aging, or blocked across the entire company.',
    analogy:
      'Think of it as the emergency room whiteboard — instead of checking 7 different screens, every urgent problem waves its hand right here.',
    whenToUse: 'At the start of every shift and every few hours during busy sales days.',
    steps: [
      {
        id: 'exc-1',
        title: 'Scan Critical vs Warning counts',
        action: 'Open SLA & Exceptions. Red "Critical" items need immediate action (like an overdue 45-min Bolt try-on or failed GST cancellation retry). Amber "Warning" items are approaching deadlines.',
        whereToClick: 'Sidebar → SLA & Exceptions',
      },
      {
        id: 'exc-2',
        title: 'Filter by category or hub',
        action: 'Use the filter pills to focus on one problem type: Bolt 45-min SLA, Stalled Pick Waves, Open Replenishment, Pending Cycle Counts, Aging Quarantine Stock, Late ASNs, or GST IRN Cancel Retries.',
      },
      {
        id: 'exc-3',
        title: 'Click the deep-link button to fix it',
        action: 'Each row links straight to the owning workbench (/bolt, /dispatch, /locations/[id]/shelves, /inbound, or /gst). Acknowledge or snooze items you are actively handling.',
      },
    ],
    verifyChecks: [
      'Critical count drops as you resolve items in their owning modules.',
      'Healthy empty state shows when everything is running smoothly.',
    ],
    faqs: [
      {
        question: 'Does Acknowledge delete the problem?',
        answer: 'No — it marks that a supervisor has seen it. The underlying order, wave, or retry still stays visible in its module until actually fixed.',
      },
    ],
    nextGuideId: 'orders-fulfillment',
    keywords: ['exceptions', 'sla', 'alerts', 'overdue', 'critical', 'warning', 'bolt', 'wave', 'quarantine', 'asn', 'retry', 'supervisor'],
  },
  {
    id: 'orders-fulfillment',
    category: 'operations',
    title: 'Orders, Auto-Routing Pipeline & Ekart Pickup',
    shortTitle: 'Orders & Auto-Routing',
    route: '/orders',
    routeLabel: 'Open Orders',
    timeEstimate: '3 min',
    difficulty: 'Easy',
    emoji: '7',
    summary:
      'Every order — Online Direct, Bolt 45-min, Offline/POS, and Endless Aisle — lands in one view with its exact Next Step, 1-click Auto-Routing to Outbound Dispatch, Ekart AWB booking, and GST Invoice PDFs.',
    analogy:
      'A smart air-traffic controller for orders: instead of guessing what to do next, each order tells you its next step and moves straight to shelf picking or Ekart pickup in one click.',
    whenToUse: 'Continuously as orders arrive, when routing batches to Outbound Dispatch, booking Ekart pickups, or downloading GST invoice PDFs.',
    steps: [
      {
        id: 'ord-1',
        title: 'Check the 6-Stage Pipeline Strip at the top of Orders',
        action:
          'Click any stage card to filter the manifest: 1. New / Unrouted → 2. Pick from Shelf → 3. Pack & Ekart AWB → 4. Pickup / Transit → 5. Delivered → Offline / POS.',
        whereToClick: 'Sidebar → Orders → Pipeline Stage Cards',
      },
      {
        id: 'ord-2',
        title: 'Run 1-click Auto-Route (single or batch)',
        action:
          'Click "Auto-Route Ready (N)" to route every pending online order at once — or use the Next Steps Requiring Action queue to advance orders one by one. Auto-routing assigns the best active warehouse hub, moves pending → processing, auto-picks available shelf stock, and books an Ekart AWB for eligible online orders.',
        whereToClick: 'Orders → Auto-Route Ready (N)',
        tip: 'Bolt 45-min orders stay routed to Bolt Courier (never Ekart), and POS/offline orders appear under Offline / POS for counter handoff.',
      },
      {
        id: 'ord-3',
        title: 'Book Ekart Pickup & monitor AWB status',
        action:
          'When items are picked, click "Book Ekart Pickup" to generate the AWB tracking number and schedule pickup. By default, COURIER_TEST_MODE=true generates safe EKART-TEST-* AWBs with zero shipping charges. Add EKART_API_BASE_URL & EKART_API_KEY in apps/admin/.env.local and set COURIER_TEST_MODE=false when going live.',
      },
      {
        id: 'ord-4',
        title: 'Jump to Outbound Dispatch or Download Invoice PDF',
        action:
          'Click "Open Outbound Dispatch" for wave picking, packing verification, returns, or quarantine. Expand any order row to download its GST Invoice PDF (automatically includes IRN, Ack No., E-Way Bill No., and scannable QR code when an active E-Invoice exists).',
      },
    ],
    verifyChecks: [
      'Pipeline stage counts match your open orders across Online, Bolt, and Offline/POS.',
      'Auto-routed online orders receive a hub assignment and Ekart AWB badge.',
      'Generated invoice PDF opens cleanly and displays IRN/QR when an E-Invoice exists.',
    ],
    faqs: [
      {
        question: 'Does Auto-Route touch live Ekart shipping before I am ready?',
        answer: 'No! While COURIER_TEST_MODE=true (the safe default), Ekart bookings generate simulated EKART-TEST-* tracking numbers with zero charges.',
      },
      {
        question: 'What if an order cannot be auto-picked because shelf stock is empty?',
        answer: 'Auto-Route still assigns the hub and moves the order to processing, then displays a clear note telling you which items need manual shelf pick or stock in Outbound Dispatch.',
      },
      {
        question: 'Why don’t I see a QR code on a small customer invoice?',
        answer: 'QR codes and IRNs only appear on invoices that have an active record in E-Invoices (gst_einvoices). Normal B2C receipts still generate a clean tax invoice PDF.',
      },
    ],
    nextGuideId: 'dispatch',
    keywords: ['orders', 'auto route', 'auto-routing', 'pipeline', 'ekart', 'ecard', 'awb', 'pickup', 'tracking', 'outbound', 'invoice', 'pdf', 'qr', 'irn', 'offline', 'pos', 'courier test mode'],
    cashierVisible: true,
  },
  {
    id: 'dispatch',
    category: 'operations',
    title: 'Outbound Dispatch: Pick Waves, Packing, Returns & Quarantine',
    shortTitle: 'Outbound Dispatch',
    route: '/dispatch',
    routeLabel: 'Open Outbound Dispatch',
    timeEstimate: '4 min',
    difficulty: 'Medium',
    emoji: 'P',
    summary:
      'The warehouse command center for getting boxes out the door fast and inspecting returned clothes before putting them back on sale.',
    analogy:
      'Like a restaurant kitchen pass: pickers grab ingredients (pick waves), packers box the meal (packing station), and any sent-back plate gets inspected (returns & quarantine).',
    whenToUse: 'All day while packing customer orders or processing returns.',
    steps: [
      {
        id: 'dis-1',
        title: 'Pick Waves tab — walk the warehouse once, not 10 times',
        action: 'Open Outbound Dispatch → Pick Waves. Group open orders into a wave so staff walk down the shelves in order picking everything at once.',
        whereToClick: 'Outbound Dispatch → Pick Waves',
      },
      {
        id: 'dis-2',
        title: 'Packing Station tab — scan, verify & hand off',
        action: 'Move picked orders to Packing Station. Verify every item matches the order, seal the box, attach shipping label/invoice, and mark dispatched.',
        whereToClick: 'Outbound Dispatch → Packing Station',
      },
      {
        id: 'dis-3',
        title: 'Unified Returns tab — handle incoming returns',
        action: 'When a customer returns an item, locate it in Unified Returns to track inspection, approval, or restocking.',
        whereToClick: 'Outbound Dispatch → Unified Returns',
      },
      {
        id: 'dis-4',
        title: 'Quarantine tab — keep damaged items off the website',
        action: 'Any item with stains, missing tags, or stitching defects goes into Quarantine. Never restock damaged garments directly to Sales Floor bins! Rejects can be linked to vendor Debit Notes.',
        simpleWhy: 'This prevents sending a damaged dress to the next happy customer.',
      },
    ],
    verifyChecks: [
      'Completed waves clear out of the open Pick Waves queue.',
      'Returned items either re-enter sellable bins or sit clearly inside Quarantine.',
    ],
    faqs: [
      {
        question: 'What happens to Quarantine items financially?',
        answer: 'Defective items from suppliers can generate an inward Debit Note, which Accounts Payable automatically subtracts from what you owe that supplier!',
      },
    ],
    nextGuideId: 'bolt',
    keywords: ['dispatch', 'outbound', 'pick wave', 'packing', 'returns', 'quarantine', 'ship', 'pack'],
  },
  {
    id: 'bolt',
    category: 'operations',
    title: 'Bolt Try-On: Manage 45-Minute Doorstep Fittings',
    shortTitle: 'Bolt Try-On',
    route: '/bolt',
    routeLabel: 'Open Bolt Try-On',
    timeEstimate: '3 min',
    difficulty: 'Medium',
    emoji: 'Z',
    summary:
      'Track live doorstep try-on sessions against the 45-minute SLA promise, and manage which PIN codes and timeslots customers can book.',
    analogy:
      'A personal boutique on wheels — a courier brings outfits to the customer’s home, waits while they try them on, and brings back what they did not keep.',
    whenToUse: 'During active Bolt delivery hours or when expanding delivery PIN codes and fitting slots.',
    steps: [
      {
        id: 'bolt-1',
        title: 'Monitor active fittings in Live Sessions',
        action: 'Open Bolt Try-On → Live Sessions tab. Watch the 45-minute countdown timer, assigned courier, and whether try-on items are reconciled (kept vs returned).',
        whereToClick: 'Bolt Try-On → Sessions',
        warning: 'If a timer nears 45 minutes or turns red, contact the courier immediately so you do not miss the promise.',
      },
      {
        id: 'bolt-2',
        title: 'Manage serviceable PIN codes',
        action: 'Switch to the PIN Codes tab to add new delivery areas or edit existing PIN codes.',
        whereToClick: 'Bolt Try-On → PIN Codes',
      },
      {
        id: 'bolt-3',
        title: 'Manage fitting timeslots',
        action: 'Switch to the Timeslots tab to add or edit booking windows and capacities.',
        whereToClick: 'Bolt Try-On → Timeslots',
      },
    ],
    verifyChecks: [
      'Live sessions show countdown timers and courier assignments.',
      'Edited PIN codes and timeslots persist after refreshing the page.',
    ],
    faqs: [
      {
        question: 'Where do I see overdue Bolt sessions alongside other problems?',
        answer: 'Open SLA & Exceptions — overdue and near-breach Bolt fittings automatically surface at the top.',
      },
    ],
    nextGuideId: 'pos-overview',
    keywords: ['bolt', 'try on', '45 min', 'sla', 'pincode', 'timeslot', 'courier', 'doorstep', 'fitting', 'live sessions'],
  },
  {
    id: 'pos-overview',
    category: 'operations',
    title: 'POS Terminal: In-Store Counter Overview',
    shortTitle: 'POS Terminal',
    route: '/pos',
    routeLabel: 'Open POS Terminal',
    timeEstimate: '1 min',
    difficulty: 'Easy',
    emoji: 'C',
    summary:
      'Quick reference for boutique counter staff ringing up walk-in shoppers inside your physical store.',
    analogy:
      'The digital cash register sitting on the boutique front desk.',
    whenToUse: 'During in-store boutique opening hours when serving walk-in guests.',
    steps: [
      {
        id: 'pos-1',
        title: 'Open POS Terminal',
        action: 'Click "POS Terminal" in the sidebar. Confirm your active boutique hub is selected.',
        whereToClick: 'Sidebar → POS Terminal',
      },
      {
        id: 'pos-2',
        title: 'Scan or select items and complete checkout',
        action: 'Use your barcode scanner or search to add garments to the guest’s basket, confirm payment, and issue the receipt.',
      },
      {
        id: 'pos-3',
        title: 'Check synced orders later in Orders & Ledger',
        action: 'Completed sales flow into Orders and deduct stock from the boutique’s inventory levels.',
      },
    ],
    verifyChecks: [
      'Active register shift reflects in the green live badge next to POS Terminal.',
      'Stock quantities update after sales.',
    ],
    faqs: [
      {
        question: 'Which pages can a cashier see?',
        answer: 'Staff assigned the Cashier role automatically see a focused menu: POS Terminal, Orders, Storefront Inventory, and this SOP Manual.',
      },
    ],
    nextGuideId: 'accounts-payable',
    keywords: ['pos', 'counter', 'register', 'walk in', 'cashier', 'boutique'],
    cashierVisible: true,
  },

  // =====================================================================
  // INBOUND & ACCOUNTS PAYABLE
  // =====================================================================
  {
    id: 'accounts-payable',
    category: 'inbound_finance',
    title: 'Accounts Payable & MSME 43B(h) Desk: Pay Vendors Safely',
    shortTitle: 'Accounts Payable',
    route: '/accounts-payable',
    routeLabel: 'Open Accounts Payable',
    timeEstimate: '5 min',
    difficulty: 'Careful',
    emoji: '₹',
    summary:
      'Decide exactly how much money to pay each supplier today — holding back GST if their bill is missing in GSTR-2B, subtracting quarantine debit notes, and beating the 45-day MSME deadline.',
    analogy:
      'Think of every supplier bill as TWO envelopes: Envelope 1 is the Cost of Clothes (Base). Envelope 2 is the Tax (GST). If the supplier has not filed their tax properly yet, you pay Envelope 1 now and keep Envelope 2 locked until the government shows their filing!',
    whenToUse: 'Weekly payout runs, before paying any supplier bank transfer, or when the red MSME badge lights up.',
    prerequisites: [
      { guideId: 'suppliers', label: 'Supplier with MSME / GSTIN' },
      { guideId: 'inbound-intake', label: 'Supplier Invoice Recorded' },
    ],
    steps: [
      {
        id: 'ap-1',
        title: 'Read the 4 top KPI cards',
        action:
          'Check: Net Payable Now (safe amount to pay today), GST Locked on Hold (unmatched in GSTR-2B/IMS), MSME 43B(h) Urgent (overdue or due in ≤ 7 days), and Quarantine Debit Notes (auto-deducted for defective goods).',
        whereToClick: 'Sidebar → Accounts Payable',
      },
      {
        id: 'ap-2',
        title: 'Filter the bills you want to pay',
        action: 'Use Search, the MSME 43B(h) Only toggle, GST Hold status, and Payment Status (unpaid / base_paid_gst_held / paid) to find urgent bills.',
      },
      {
        id: 'ap-3',
        title: 'Look closely at row badges before paying',
        action:
          'Red "MSME 43B(h)" means overdue or urgent. "GST Held (Missing in 2B/IMS)" locks the GST portion automatically. "Debit Note -₹X" shows deductions already subtracted for damaged stock.',
        warning: 'Only override a GST Hold if an admin has verified the supplier’s filing and entered a clear audit note!',
      },
      {
        id: 'ap-4',
        title: 'Pay one invoice via Record Payment',
        action: 'Click "Record Payment" on a row. Choose Base Only (keeps GST safely locked) or Full (when GST is cleared), paste the bank UTR/NEFT reference, add notes, and save.',
        whereToClick: 'Row → Record Payment',
      },
      {
        id: 'ap-5',
        title: 'Or pay many invoices with a Batch Payout & NEFT CSV',
        action: 'Check the boxes beside multiple invoices, click "Create Payout Batch & Export NEFT CSV", upload the CSV to your bank, then open the "Payout Batches" tab and click Mark Settled with the bank UTR reference.',
        whereToClick: 'Table checkboxes → Create Payout Batch → Payout Batches tab',
      },
    ],
    verifyChecks: [
      'A bill paid Base-only moves to status "base_paid_gst_held" and keeps GST locked.',
      'Once GST is matched and paid, status becomes "paid".',
      'Downloaded NEFT CSV opens cleanly in Excel with exact Net Payable amounts.',
    ],
    faqs: [
      {
        question: 'Why does India’s MSME 43B(h) rule matter?',
        answer: 'If you pay a Micro or Small supplier late (past 45 days), you lose the tax deduction on that expense for that year. Paying Base on time protects your company’s taxes while holding GST protects your ITC!',
      },
      {
        question: 'Where do I check if a supplier’s GST bill has matched in 2B?',
        answer: 'Open GST & Tax Filing → ITC & IMS (2B/2A) tab. Click the link directly from any held row.',
      },
    ],
    visualDiagram: 'ap_gst_hold',
    nextGuideId: 'gst-overview',
    keywords: ['accounts payable', 'ap', 'pay vendor', 'msme', '43b', 'utr', 'neft', 'csv', 'batch payout', 'gst hold', 'debit note', 'finance', 'accounts', '2b'],
  },

  // =====================================================================
  // CATALOG & ENGAGEMENT
  // =====================================================================
  {
    id: 'collections',
    category: 'catalog',
    title: 'Collections & Occasions: Build Curated Shopping Edits',
    shortTitle: 'Collections & Occasions',
    route: '/collections',
    routeLabel: 'Open Collections',
    timeEstimate: '2 min',
    difficulty: 'Easy',
    emoji: 'S',
    summary:
      'Group products into seasonal or festive stories like "Royal Weddings", "Festivals & Celebrations", or "Minimalist Workwear".',
    analogy:
      'Like creating playlists on a music app — one song (dress) can be in both "Wedding Party" and "Gold Favorites".',
    whenToUse: 'Before festivals, wedding season, new drops, or homepage banner refreshes.',
    steps: [
      {
        id: 'col-1',
        title: 'Open Collections & Occasions',
        action: 'Click "Collections & Occasions" under Storefront & Catalog.',
        whereToClick: 'Sidebar → Collections & Occasions',
      },
      {
        id: 'col-2',
        title: 'Create or pick a collection',
        action: 'Add a new collection name (e.g., "Monsoon Linen Edit") or edit an existing one.',
      },
      {
        id: 'col-3',
        title: 'Attach categories or products',
        action: 'Link the matching published products and categories so shoppers immediately see curated items.',
      },
    ],
    verifyChecks: [
      'The collection shows the expected count of linked products.',
      'It is ready to be linked from a Hero slide or Layout Builder block in Storefront CMS.',
    ],
    faqs: [
      {
        question: 'Can a product belong to multiple collections?',
        answer: 'Yes! Unlike its single primary category, a product can join as many collections as you want.',
      },
    ],
    nextGuideId: 'reviews',
    keywords: ['collections', 'occasions', 'festive', 'wedding', 'edit', 'curated', 'group'],
  },
  {
    id: 'reviews',
    category: 'catalog',
    title: 'Customer Reviews: Moderate Ratings & Photos',
    shortTitle: 'Customer Reviews',
    route: '/reviews',
    routeLabel: 'Open Customer Reviews',
    timeEstimate: '2 min',
    difficulty: 'Easy',
    emoji: '★',
    summary:
      'Approve genuine customer reviews (including photo reviews and Bolt try-on reviews) before they go public, and reject spam.',
    analogy:
      'Being the friendly bouncer for your product review wall — real customer voices come in, spam stays outside.',
    whenToUse: 'Daily or every couple of days when the amber badge appears on Customer Reviews.',
    steps: [
      {
        id: 'rev-1',
        title: 'Start in the Pending tab',
        action: 'Click "Customer Reviews" in the sidebar. Pending reviews waiting for approval load first.',
        whereToClick: 'Sidebar → Customer Reviews → Pending',
      },
      {
        id: 'rev-2',
        title: 'Filter for photos, ratings, or Bolt try-on reviews',
        action: 'Use the quick filters (rating stars, Bolt Only, With Photos, search) to spot helpful reviews quickly.',
      },
      {
        id: 'rev-3',
        title: 'Approve or Reject',
        action: 'Approve honest feedback (even polite criticism!). Only reject spam, profanity, or irrelevant posts.',
      },
    ],
    verifyChecks: [
      'Approved reviews move to the Approved tab and appear on the storefront.',
      'Pending badge drops to 0.',
    ],
    faqs: [
      {
        question: 'Can I change a decision later?',
        answer: 'Yes — switch to Approved or Rejected tab anytime to review or re-moderate.',
      },
    ],
    nextGuideId: 'transfers',
    keywords: ['reviews', 'ratings', 'moderation', 'approve', 'reject', 'photos', 'bolt review'],
  },

  // =====================================================================
  // WAREHOUSE & AUDIT
  // =====================================================================
  {
    id: 'transfers',
    category: 'warehouse',
    title: 'Stock Transfers: Move Clothes Between Stores & Warehouses',
    shortTitle: 'Stock Transfers',
    route: '/transfers',
    routeLabel: 'Open Stock Transfers',
    timeEstimate: '3 min',
    difficulty: 'Medium',
    emoji: '⇄',
    summary:
      'Move inventory from your main warehouse to a boutique (or between two boutiques) while keeping stock counts and GST transit records accurate.',
    analogy:
      'Like moving books from the main library to a branch library with a signed slip so nobody wonders where the books went!',
    whenToUse: 'Whenever restocking a boutique from the mother warehouse or rebalancing sizes across stores.',
    prerequisites: [{ guideId: 'locations-shelves', label: 'At least 2 Locations' }],
    steps: [
      {
        id: 'trf-1',
        title: 'Open Stock Transfers',
        action: 'Click "Stock Transfers" under Warehouse & WMS.',
        whereToClick: 'Sidebar → Stock Transfers',
      },
      {
        id: 'trf-2',
        title: 'Create a transfer from Source → Destination',
        action: 'Pick the sending location (Source), receiving location (Destination), and the product variants + quantities to move.',
        simpleWhy: 'When moving between two different states/GSTINs, the app applies dynamic GST rules automatically instead of guessing a flat tax rate.',
      },
      {
        id: 'trf-3',
        title: 'Track via Outgoing, Incoming & Completed tabs',
        action: 'Watch dispatched shipments move through Outgoing / In-Transit. The receiving store confirms arrival to move stock into their bins.',
      },
    ],
    verifyChecks: [
      'Transfer appears under Completed once received.',
      'Audit Ledger shows both the deduction at source and addition at destination.',
    ],
    faqs: [
      {
        question: 'Do I need an E-Way Bill for stock transfers?',
        answer: 'Inter-state or high-value movements may require an E-Way Bill. Check GST & Tax Filing → E-Invoices & E-Way Bills for transit documents.',
      },
    ],
    nextGuideId: 'ledger',
    keywords: ['transfer', 'stock transfer', 'move stock', 'warehouse to store', 'outgoing', 'incoming', 'in transit', 'inter-state'],
  },
  {
    id: 'ledger',
    category: 'warehouse',
    title: 'Audit Ledger: Trace Every Single Piece of Stock',
    shortTitle: 'Audit Ledger',
    route: '/ledger',
    routeLabel: 'Open Audit Ledger',
    timeEstimate: '2 min',
    difficulty: 'Easy',
    emoji: 'L',
    summary:
      'A permanent, tamper-proof diary of every single stock movement — who moved what, when, how many, and why.',
    analogy:
      'Like a bank statement, except for clothes instead of rupees! Nobody can erase a line — every movement leaves a footprint.',
    whenToUse: 'During audits, when stock counts feel off, or to double-check a receipt, order, or transfer.',
    steps: [
      {
        id: 'led-1',
        title: 'Open Audit Ledger & filter',
        action: 'Click "Audit Ledger" under Warehouse & WMS. Use search, location, or movement type filters to narrow down the SKU or document.',
        whereToClick: 'Sidebar → Audit Ledger',
      },
      {
        id: 'led-2',
        title: 'Page through full history',
        action: 'Use server-side pagination at the bottom to inspect older movements without any 200-row cutoff.',
      },
      {
        id: 'led-3',
        title: 'Click any reference ID to jump to the proof',
        action: 'Reference IDs are clickable deep-links that jump straight to the matching Order, Purchase Order, Stock Transfer, or Inbound receipt.',
        tip: 'Need to send records to your accountant or auditor? Click Export CSV!',
      },
    ],
    verifyChecks: [
      'Every stock increase/decrease has a matching balance-after number and reference document.',
      'Export CSV downloads cleanly for offline audit review.',
    ],
    faqs: [
      {
        question: 'Can I edit or delete a wrong line in the Audit Ledger?',
        answer: 'No — the ledger is immutable on purpose so auditors can trust it. To correct a mistake, post an opposite adjustment (for example, via a cycle count or receiving adjustment).',
      },
    ],
    nextGuideId: 'promotions',
    keywords: ['ledger', 'audit', 'audit ledger', 'history', 'trace', 'stock movement', 'csv', 'export', 'pagination', 'deep link', 'bank statement'],
  },

  // =====================================================================
  // PROMOTIONS & CMS
  // =====================================================================
  {
    id: 'promotions',
    category: 'promotions',
    title: 'Campaigns & Coupons: Create Discounts & BXGY Deals',
    shortTitle: 'Campaigns & Coupons',
    route: '/promotions',
    routeLabel: 'Open Campaigns & Coupons',
    timeEstimate: '3 min',
    difficulty: 'Easy',
    emoji: '%',
    summary:
      'Set up coupon codes, automatic cart offers, tiered spend rewards, free-shipping waivers, and Buy X Get Y (BXGY) deals.',
    analogy:
      'Like printing golden discount tickets or hanging a "Buy 2, Get 1 Free" sign inside your shop.',
    whenToUse: 'When running festive sales, VIP codes, or cart incentives.',
    steps: [
      {
        id: 'prm-1',
        title: 'Open Campaigns & Coupons',
        action: 'Click "Campaigns & Coupons" under Promotions & Engagement.',
        whereToClick: 'Sidebar → Campaigns & Coupons',
      },
      {
        id: 'prm-2',
        title: 'Filter by privilege type',
        action: 'Tabs let you browse All Privileges, Invitation Codes (coupons), Automatic Cart offers, Tiered Thresholds, and Shipping Waivers.',
      },
      {
        id: 'prm-3',
        title: 'Create a new campaign (including BXGY)',
        action: 'Click New Promotion. Pick the type — if you choose BXGY, fill in the Buy X quantity and Get Y reward fields. Set dates, usage limits, and save.',
        whereToClick: 'Top-right → New Promotion',
      },
      {
        id: 'prm-4',
        title: 'Edit or pause individual coupons anytime',
        action: 'Open any campaign and use the coupon drawer to edit or deactivate an individual invitation code without deleting the whole campaign.',
      },
    ],
    verifyChecks: [
      'New campaign appears in the right filter tab with active dates.',
      'Deactivated coupons immediately show inactive status.',
    ],
    faqs: [
      {
        question: 'Where do I see if a coupon actually made money?',
        answer: 'Open Redemption Analytics right below Campaigns to check revenue, AOV, and export CSV reports.',
      },
    ],
    nextGuideId: 'popups',
    keywords: ['promotions', 'coupons', 'discount', 'bxgy', 'buy x get y', 'campaign', 'free shipping', 'tiered', 'invitation code'],
  },
  {
    id: 'popups',
    category: 'promotions',
    title: 'Pop-Up Studio: Schedule Storefront Announcements & Offers',
    shortTitle: 'Pop-Up Studio',
    route: '/popups',
    routeLabel: 'Open Pop-Up Studio',
    timeEstimate: '2 min',
    difficulty: 'Easy',
    emoji: 'M',
    summary:
      'Design and schedule eye-catching pop-ups for flash sales, feature spotlights, or customer review prompts.',
    analogy:
      'Like taping a neat little welcome note on the front door that pops up only during the dates you pick.',
    whenToUse: 'When promoting a launch, limited sale, or collecting reviews.',
    steps: [
      {
        id: 'pop-1',
        title: 'Open Pop-Up Studio',
        action: 'Click "Pop-Up Studio" under Promotions & Engagement. Filter by All, Active Only, Sales & Offers, Feature Spotlights, or Review Prompts.',
      },
      {
        id: 'pop-2',
        title: 'Create or edit a pop-up',
        action: 'Upload a banner image, write a headline/subheadline, badge text, and primary/secondary button labels.',
      },
      {
        id: 'pop-3',
        title: 'Set Start & End Schedule date-times',
        action: 'Pick exactly when the pop-up should turn on and automatically turn off, pick target pages and cooldown minutes, then save.',
      },
    ],
    verifyChecks: [
      'Refresh the edit screen to verify banner image, copy, and start/end dates all persisted.',
    ],
    faqs: [
      {
        question: 'What is Cooldown?',
        answer: 'After a shopper closes a pop-up, cooldown tells the site how many minutes to wait before showing it again so visitors are never annoyed.',
      },
    ],
    nextGuideId: 'markdowns',
    keywords: ['popup', 'pop-up', 'modal', 'banner', 'schedule', 'sale', 'review prompt', 'cooldown'],
  },
  {
    id: 'markdowns',
    category: 'promotions',
    title: 'Scheduled Markdowns: Time Price Drops Automatically',
    shortTitle: 'Scheduled Markdowns',
    route: '/promotions/markdowns',
    routeLabel: 'Open Scheduled Markdowns',
    timeEstimate: '2 min',
    difficulty: 'Easy',
    emoji: '↓',
    summary:
      'Schedule temporary price drops for specific products or variants without manually changing prices at midnight.',
    analogy:
      'An alarm clock for sale prices — it turns the discount ON when the sale starts and puts the normal price back when the sale ends.',
    whenToUse: 'End-of-season sales, weekend flash drops, or clearance on specific sizes.',
    steps: [
      {
        id: 'mkd-1',
        title: 'Open Scheduled Markdowns',
        action: 'Click "Scheduled Markdowns" under Promotions & Engagement.',
      },
      {
        id: 'mkd-2',
        title: 'Select product or specific variant + new price + dates',
        action: 'Use the variant-level selector if you only want to discount one size/color, pick the schedule window, and save.',
      },
      {
        id: 'mkd-3',
        title: 'Edit, Pause/Resume, or Delete anytime',
        action: 'Each scheduled row supports quick Edit, Pause/Cancel, and Delete controls.',
      },
    ],
    verifyChecks: [
      'Paused markdowns immediately show paused state.',
      'Scheduled dates and variant details persist after refresh.',
    ],
    faqs: [
      {
        question: 'Markdown vs Coupon — which should I use?',
        answer: 'Use a Markdown when you want every shopper to see a lower price automatically. Use a Coupon when you want only people with a secret code to get the discount.',
      },
    ],
    nextGuideId: 'promo-analytics',
    keywords: ['markdown', 'price drop', 'clearance', 'schedule', 'variant', 'pause', 'resume', 'sale'],
  },
  {
    id: 'promo-analytics',
    category: 'promotions',
    title: 'Redemption Analytics: See Which Offers Actually Work',
    shortTitle: 'Redemption Analytics',
    route: '/promotions/analytics',
    routeLabel: 'Open Redemption Analytics',
    timeEstimate: '1 min',
    difficulty: 'Easy',
    emoji: 'A',
    summary:
      'Measure how many times coupons were used, total revenue generated, average order value (AOV), and export clean CSV reports.',
    analogy:
      'The report card after your sale — tells you which coupons brought real shoppers and which ones barely got used.',
    whenToUse: 'After any sale, festival campaign, or monthly marketing review.',
    steps: [
      {
        id: 'ana-1',
        title: 'Open Redemption Analytics',
        action: 'Click "Redemption Analytics" under Promotions & Engagement.',
      },
      {
        id: 'ana-2',
        title: 'Pick your date range',
        action: 'Filter by the exact dates your campaign ran to isolate revenue and AOV attribution.',
      },
      {
        id: 'ana-3',
        title: 'Export CSV',
        action: 'Click Export CSV to share performance numbers with finance or marketing.',
      },
    ],
    verifyChecks: [
      'Revenue and AOV metrics update when changing the date range.',
      'CSV file opens cleanly in Excel or Google Sheets.',
    ],
    faqs: [
      {
        question: 'What is AOV?',
        answer: 'Average Order Value — total sales divided by number of orders. Good tiered offers usually push AOV higher!',
      },
    ],
    nextGuideId: 'cms',
    keywords: ['analytics', 'redemption', 'aov', 'revenue', 'attribution', 'csv', 'report', 'marketing'],
  },
  {
    id: 'cms',
    category: 'promotions',
    title: 'Storefront CMS: Edit Homepage Banners, Colors & Layout',
    shortTitle: 'Storefront CMS',
    route: '/cms',
    routeLabel: 'Open Storefront CMS',
    timeEstimate: '4 min',
    difficulty: 'Medium',
    emoji: 'W',
    summary:
      'Change your website’s announcement strip, hero carousel slides, homepage sections, brand tokens, and page layouts with zero coding.',
    analogy:
      'Like redecorating your shop window with Lego blocks — swap banners, edit headlines, upload images, and preview on phone vs desktop.',
    whenToUse: 'When launching new collections, festive themes, or updating announcements.',
    steps: [
      {
        id: 'cms-1',
        title: 'Pick the CMS tab you need',
        action:
          '5 tabs are available: Announcement (top strip), Hero Carousel (big homepage slider), Homepage Sections, Tokens Studio (brand fonts/colors), and Layout Builder (page blocks).',
        whereToClick: 'Sidebar → Storefront CMS',
      },
      {
        id: 'cms-2',
        title: 'Edit Hero Carousel slides',
        action: 'Add new slides or click Edit on any existing slide to change headlines, images, and buttons ("Shop Collection", "Explore Lookbook").',
      },
      {
        id: 'cms-3',
        title: 'Build pages in Layout Builder',
        action: 'Select the page (home / shop / about), edit block props or upload images, toggle desktop/tablet/mobile viewport preview to check width, or use Reset Default to safely revert that page.',
      },
    ],
    verifyChecks: [
      'Saved banner/slide text persists on reload.',
      'Viewport switcher visibly changes preview width inside Layout Builder.',
    ],
    faqs: [
      {
        question: 'Does Reset Default wipe the whole site?',
        answer: 'No — it only resets the single page currently selected (Home, Shop, or About).',
      },
    ],
    nextGuideId: 'gst-overview',
    keywords: ['cms', 'homepage', 'hero', 'carousel', 'banner', 'announcement', 'layout builder', 'tokens', 'design', 'reset default', 'viewport'],
  },

  // =====================================================================
  // TAX, GST & COMPLIANCE
  // =====================================================================
  {
    id: 'gst-overview',
    category: 'tax_compliance',
    title: 'GST Overview & Lookup: Understand Tax in Plain English',
    shortTitle: 'GST Overview & Lookup',
    route: '/gst',
    routeLabel: 'Open GST & Tax Filing',
    timeEstimate: '3 min',
    difficulty: 'Careful',
    emoji: 'G',
    summary:
      'Your tax command center. Understand the Indian apparel 5% vs 12% GST rule, scope numbers to one legal GSTIN, and look up vendor GSTINs safely.',
    analogy:
      'A smart tax helper that separates what tax you collected from customers (Output Tax) and what tax you already paid to suppliers (Input Tax Credit / ITC).',
    whenToUse: 'Monthly tax checks, onboarding new suppliers, or reviewing GST entity health.',
    steps: [
      {
        id: 'gst-1',
        title: 'Select the right GST Entity / Location GSTIN',
        action: 'Open GST & Tax Filing → Overview & Lookup. Always confirm which GSTIN entity is selected so your numbers stay scoped to the right state registration.',
        whereToClick: 'Sidebar → GST & Tax Filing → Overview & Lookup',
      },
      {
        id: 'gst-2',
        title: 'Remember the simple 5% vs 12% apparel tax rule',
        action:
          'When taxable value per garment is ₹1,000 or less → 5% GST. When taxable value is more than ₹1,000 → 12% GST (or the HSN/item-specific tax rate if explicitly configured).',
      },
      {
        id: 'gst-3',
        title: 'Check test mode status before running lookups',
        action: 'When running in safe Test Mode (offline sandbox), lookups and filings return simulated responses without spending live API credits.',
        tip: 'Keep Test Mode enabled during training and practice!',
      },
    ],
    verifyChecks: [
      'Entity GSTIN filter scopes all metrics cleanly.',
      'You understand the ₹1,000 threshold for 5% vs 12% GST.',
    ],
    faqs: [
      {
        question: 'Same state vs different state sale — what changes?',
        answer: 'Same state splits GST in half: CGST + SGST (e.g., 2.5% + 2.5%). Different state uses one tax: IGST (e.g., 5%). The total % is identical!',
      },
    ],
    visualDiagram: 'gst_slab',
    nextGuideId: 'gst-gstr1-3b',
    keywords: ['gst', 'tax', 'gstin', 'lookup', '5%', '12%', 'cgst', 'sgst', 'igst', 'slab', '1000', 'compliance', 'entity', 'test mode'],
  },
  {
    id: 'gst-gstr1-3b',
    category: 'tax_compliance',
    title: 'GSTR-1 & GSTR-3B: Prepare Monthly Sales & Tax Returns',
    shortTitle: 'GSTR-1 & GSTR-3B',
    route: '/gst',
    routeLabel: 'Open GST Returns',
    timeEstimate: '4 min',
    difficulty: 'Careful',
    emoji: 'R',
    summary:
      'GSTR-1 reports everything you SOLD this month. GSTR-3B is the final monthly summary showing Tax Collected minus Tax Credit (ITC) = Net Tax Payable.',
    analogy:
      'GSTR-1 is your sales report card ("Here is what we sold!"). GSTR-3B is your checkout bill with the government ("Tax we collected minus tax we already paid suppliers!").',
    whenToUse: 'Monthly tax preparation with your accountant / CA.',
    prerequisites: [{ guideId: 'gst-overview', label: 'GST Entity Selected' }],
    steps: [
      {
        id: 'gstr-1',
        title: 'Review GSTR-1 (Outward) tab',
        action: 'Check outward orders, B2B/B2C totals, and GSTIN-scoped figures for the selected return period.',
        whereToClick: 'GST & Tax Filing → GSTR-1 (Outward)',
      },
      {
        id: 'gstr-2',
        title: 'Open GSTR-3B (Return) tab & auto-compile',
        action: 'The app automatically compiles the GSTR-3B payload from your local DB (GSTR-1 outward sales totals + matched GSTR-2B / purchase invoice ITC) — no manual JSON typing required!',
        whereToClick: 'GST & Tax Filing → GSTR-3B (Return)',
      },
      {
        id: 'gstr-3',
        title: 'Double-check with your CA before live submission',
        action: 'Always verify outward totals, credit/debit notes, and ITC figures against bank statements and physical invoices before filing with the government portal.',
      },
    ],
    verifyChecks: [
      'GSTR-1 outward totals match your Orders for that month and GSTIN.',
      'GSTR-3B auto-compiled summary cleanly shows Output Tax vs Eligible ITC.',
    ],
    faqs: [
      {
        question: 'Why does GSTR-3B use local matched 2B data?',
        answer: 'You are only legally allowed to claim tax credit (ITC) for supplier invoices that match GSTR-2B. Auto-compiling prevents over-claiming!',
      },
    ],
    nextGuideId: 'gst-itc-einvoice',
    keywords: ['gstr1', 'gstr-1', 'gstr3b', 'gstr-3b', 'return', 'monthly', 'filing', 'tax return', 'ca', 'accountant', 'auto compile'],
  },
  {
    id: 'gst-itc-einvoice',
    category: 'tax_compliance',
    title: 'ITC / IMS (2B/2A), E-Invoices (IRN) & E-Way Bills',
    shortTitle: 'ITC, E-Invoice & EWB',
    route: '/gst',
    routeLabel: 'Open ITC & E-Invoices',
    timeEstimate: '4 min',
    difficulty: 'Careful',
    emoji: 'E',
    summary:
      'Match supplier tax bills so Accounts Payable unlocks held GST, manage E-Invoice IRNs & E-Way Bills, and retry stuck IRN cancellations in 1 click.',
    analogy:
      'Like matching your store receipt with your friend’s copy — once both copies match, the tax credit unlocks automatically!',
    whenToUse: 'Weekly when reconciling vendor bills, dispatching high-value/B2B orders, or fixing a cancelled invoice.',
    steps: [
      {
        id: 'itc-1',
        title: 'Open ITC & IMS (2B/2A) tab',
        action: 'Compare purchase tax invoices from your suppliers against GSTR-2B/2A records. Missing/unmatched bills stay flagged so Accounts Payable holds the GST portion.',
        whereToClick: 'GST & Tax Filing → ITC & IMS (2B/2A)',
      },
      {
        id: 'itc-2',
        title: 'Check E-Invoices & E-Way Bills tab',
        action: 'Inspect active IRNs, Acknowledgement Numbers, and E-Way Bills generated for B2B invoices or stock transfers. For incoming supplier E-Way Bills, creating an ASN stages it cleanly as "expected" in Inbound Desk.',
        whereToClick: 'GST & Tax Filing → E-Invoices & E-Way Bills',
      },
      {
        id: 'itc-3',
        title: 'Use 1-click Retry Cancel if stuck',
        action: 'If an IRN cancellation ever hits cancel_retry_pending, use the "Retry Cancel" button on that row (also surfaced in SLA & Exceptions).',
      },
    ],
    verifyChecks: [
      'Matched supplier bills clear their GST hold in Accounts Payable.',
      'Active IRNs print cleanly with QR codes on invoice PDFs inside Orders.',
    ],
    faqs: [
      {
        question: 'What happens if I cancel an order with an IRN?',
        answer: 'GST rules allow IRN cancellation within 24 hours; after 24 hours, issue a Credit Note instead.',
      },
    ],
    nextGuideId: 'customers',
    keywords: ['itc', 'ims', '2b', '2a', 'gstr2b', 'einvoice', 'e-invoice', 'irn', 'eway', 'e-way bill', 'ewb', 'retry cancel', 'credit note', 'debit note'],
  },

  // =====================================================================
  // PEOPLE & ACCESS
  // =====================================================================
  {
    id: 'customers',
    category: 'people',
    title: 'Customers & Staff CRM: Customer 360 & Team Roles',
    shortTitle: 'Customers & Staff',
    route: '/customers',
    routeLabel: 'Open Customers & Staff',
    timeEstimate: '2 min',
    difficulty: 'Easy',
    emoji: 'U',
    summary:
      'Look up any shopper’s full 360° profile (orders, returns, saved addresses, Bolt keep-rate, lifetime spend) and create team member accounts with the right role.',
    analogy:
      'Your smart address book — shows VIP shoppers on one tab and lets you hand out keys (roles) to warehouse, store, and cashier staff.',
    whenToUse: 'During customer support calls, VIP checks, or onboarding new staff members.',
    steps: [
      {
        id: 'cus-1',
        title: 'Search & filter customers or staff',
        action: 'Click "Customers & Staff". Use the search box, role/type filter, and pagination to locate any shopper or teammate.',
        whereToClick: 'Sidebar → Customers & Staff',
      },
      {
        id: 'cus-2',
        title: 'Open the Customer 360 Drawer',
        action: 'Click any customer row to slide open their full profile: phone number, saved addresses, order & return history, Bolt try-on keep-rate, and lifetime value (LTV).',
      },
      {
        id: 'cus-3',
        title: 'Create a new staff or delivery partner account',
        action: 'Use the team provisioning form to add an Admin, Warehouse Manager, Store Manager, Cashier, or Delivery Partner.',
        simpleWhy: 'Cashiers automatically get a simplified sidebar with just POS, Orders, Storefront Inventory, and SOP Manual so their screen stays clutter-free.',
      },
    ],
    verifyChecks: [
      'Customer 360 Drawer loads phone, addresses, orders, and LTV without errors.',
      'New staff members appear immediately under their assigned role filter.',
    ],
    faqs: [
      {
        question: 'What is Bolt Keep-Rate?',
        answer: 'Out of all outfits a customer tried at home with Bolt, the % they actually decided to buy and keep!',
      },
    ],
    keywords: ['customers', 'staff', 'crm', 'customer 360', 'ltv', 'addresses', 'role', 'team', 'delivery partner', 'cashier', 'warehouse manager', 'keep rate'],
  },
]

export const SOP_GLOSSARY: GlossaryTerm[] = [
  {
    term: 'SKU',
    fullName: 'Stock Keeping Unit',
    simpleMeaning: 'The unique secret code for one exact item + size + color.',
    example: 'KUR-RED-M means Red Kurta in Medium size.',
    relatedGuideId: 'inbound-intake',
  },
  {
    term: 'WAC',
    fullName: 'Weighted Average Cost',
    simpleMeaning: 'The true average price you paid suppliers for one unit of an item.',
    example: 'Buy 10 at ₹500 and 10 at ₹600 → your WAC is ₹550.',
    relatedGuideId: 'storefront-publish',
  },
  {
    term: 'MRP',
    fullName: 'Maximum Retail Price',
    simpleMeaning: 'The higher tag price shown struck through beside your selling price.',
    example: 'MRP ₹2,999, Selling Price ₹1,999 (Save 33%).',
    relatedGuideId: 'storefront-publish',
  },
  {
    term: 'PO',
    fullName: 'Purchase Order',
    simpleMeaning: 'An official shopping list you send to a supplier before they ship clothes.',
    example: 'Order 50 Banarasi Sarees from Weaver Co. via PO-1001.',
    relatedGuideId: 'inbound-intake',
  },
  {
    term: 'GRN',
    fullName: 'Goods Receipt Note',
    simpleMeaning: 'The confirmation slip you record when boxes physically reach your dock.',
    example: 'Split-GRN: 30 arrived Monday, 20 arrived Thursday.',
    relatedGuideId: 'inbound-intake',
  },
  {
    term: 'ASN',
    fullName: 'Advance Shipping Notice',
    simpleMeaning: 'A heads-up message saying a delivery truck is on its way with ETA.',
    example: 'Late ASNs show up inside SLA & Exceptions.',
    relatedGuideId: 'inbound-intake',
  },
  {
    term: 'ATP',
    fullName: 'Available to Promise',
    simpleMeaning: 'Total stock sitting on hand minus pieces already reserved by orders.',
    example: '10 on shelf − 3 ordered = 7 ATP left to sell.',
    relatedGuideId: 'locations-shelves',
  },
  {
    term: 'SLA',
    fullName: 'Service Level Agreement',
    simpleMeaning: 'A time promise we make to customers (like Bolt Try-On in 45 minutes).',
    example: 'A Bolt order at 42 minutes flashes an amber warning.',
    relatedGuideId: 'exceptions',
  },
  {
    term: 'HSN',
    fullName: 'Harmonized System of Nomenclature',
    simpleMeaning: 'The official government code that says what type of garment you sold.',
    example: '62064000 for certain blouses; used on GST invoices.',
    relatedGuideId: 'storefront-publish',
  },
  {
    term: 'GSTIN',
    fullName: 'GST Identification Number',
    simpleMeaning: 'A 15-character tax ID card for a business in a specific Indian state.',
    example: 'Starts with 29 for Karnataka, 27 for Maharashtra.',
    relatedGuideId: 'gst-overview',
  },
  {
    term: 'ITC',
    fullName: 'Input Tax Credit',
    simpleMeaning: 'GST you already paid to suppliers that lowers the tax you owe the government.',
    example: 'Collected ₹120 GST − Paid ₹50 GST = Pay only ₹70.',
    relatedGuideId: 'gst-itc-einvoice',
  },
  {
    term: 'GSTR-2B',
    fullName: 'Auto-Drafted ITC Statement',
    simpleMeaning: 'The government list proving your supplier actually reported their bill.',
    example: 'If a bill is missing in 2B, Accounts Payable holds the GST.',
    relatedGuideId: 'accounts-payable',
  },
  {
    term: 'IRN',
    fullName: 'Invoice Reference Number',
    simpleMeaning: 'A unique digital stamp the GST portal puts on an official E-Invoice.',
    example: 'Printed with a scannable QR code on your Invoice PDF.',
    relatedGuideId: 'gst-itc-einvoice',
  },
  {
    term: 'EWB',
    fullName: 'E-Way Bill',
    simpleMeaning: 'A road-permit pass required when trucks carry qualifying goods between places.',
    example: 'Generated for eligible B2B sales or stock transfers.',
    relatedGuideId: 'gst-itc-einvoice',
  },
  {
    term: 'MSME 43B(h)',
    fullName: '45-Day Small Supplier Payment Rule',
    simpleMeaning: 'Tax law encouraging timely payment (within 45 days) to Micro & Small vendors.',
    example: 'Overdue bills turn bright red inside Accounts Payable.',
    relatedGuideId: 'accounts-payable',
  },
  {
    term: 'UTR',
    fullName: 'Unique Transaction Reference',
    simpleMeaning: 'The bank receipt number proving you actually sent a NEFT/RTGS transfer.',
    example: 'Paste it when clicking Mark Settled on a payout batch.',
    relatedGuideId: 'accounts-payable',
  },
  {
    term: 'AOV',
    fullName: 'Average Order Value',
    simpleMeaning: 'The typical rupee amount a customer spends in one checkout.',
    example: '₹10,000 sales ÷ 4 orders = ₹2,500 AOV.',
    relatedGuideId: 'promo-analytics',
  },
  {
    term: 'LTV',
    fullName: 'Lifetime Value',
    simpleMeaning: 'Total money one loyal customer has spent with you across all orders.',
    example: 'Shown inside the Customer 360 Drawer.',
    relatedGuideId: 'customers',
  },
  {
    term: 'AWB',
    fullName: 'Air Waybill Number',
    simpleMeaning: 'The unique tracking number a shipping partner gives a packed parcel.',
    example: 'EKART-TEST-ATL1006-4821 generated when booking Ekart pickup.',
    relatedGuideId: 'orders-fulfillment',
  },
  {
    term: 'Ekart',
    fullName: 'Ekart Logistics API',
    simpleMeaning: 'Courier integration that books warehouse pickups, generates AWBs, and tracks delivery.',
    example: 'Runs safely in COURIER_TEST_MODE=true until live keys are added.',
    relatedGuideId: 'orders-fulfillment',
  },
  {
    term: 'SHA-256',
    fullName: 'Duplicate File Fingerprint',
    simpleMeaning: 'A unique digital fingerprint used to skip duplicate photos if you drop the same folder twice.',
    example: 'Re-dropping Banarasi-Red skips already uploaded images automatically.',
    relatedGuideId: 'ai-media-studio',
  },
  {
    term: 'ISR',
    fullName: 'Instant Storefront Refresh',
    simpleMeaning: 'Automatically refreshes the customer website right after you approve photos or prices.',
    example: 'Approving an AI studio photo updates the storefront product page automatically.',
    relatedGuideId: 'ai-media-studio',
  },
]
