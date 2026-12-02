ALTER TABLE public.expenses
  ADD COLUMN IF NOT EXISTS expense_group TEXT,
  ADD COLUMN IF NOT EXISTS subcategory TEXT,
  ADD COLUMN IF NOT EXISTS vendor TEXT,
  ADD COLUMN IF NOT EXISTS gst_applicable BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS gstin TEXT,
  ADD COLUMN IF NOT EXISTS gst_rate NUMERIC(5, 2),
  ADD COLUMN IF NOT EXISTS gst_tax_type TEXT,
  ADD COLUMN IF NOT EXISTS taxable_amount NUMERIC(10, 2),
  ADD COLUMN IF NOT EXISTS cgst_amount NUMERIC(10, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS sgst_amount NUMERIC(10, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS igst_amount NUMERIC(10, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS payment_method TEXT,
  ADD COLUMN IF NOT EXISTS payment_status TEXT NOT NULL DEFAULT 'paid',
  ADD COLUMN IF NOT EXISTS invoice_number TEXT,
  ADD COLUMN IF NOT EXISTS notes TEXT,
  ADD COLUMN IF NOT EXISTS asset_category TEXT,
  ADD COLUMN IF NOT EXISTS asset_name TEXT,
  ADD COLUMN IF NOT EXISTS brand_model TEXT,
  ADD COLUMN IF NOT EXISTS serial_number TEXT,
  ADD COLUMN IF NOT EXISTS warranty_expiry DATE,
  ADD COLUMN IF NOT EXISTS asset_location TEXT,
  ADD COLUMN IF NOT EXISTS asset_status TEXT;

UPDATE public.expenses
SET taxable_amount = amount
WHERE taxable_amount IS NULL;

ALTER TABLE public.expenses
  DROP CONSTRAINT IF EXISTS expenses_gst_tax_type_check,
  ADD CONSTRAINT expenses_gst_tax_type_check
    CHECK (gst_tax_type IS NULL OR gst_tax_type IN ('intra_state', 'inter_state')),
  DROP CONSTRAINT IF EXISTS expenses_payment_status_check,
  ADD CONSTRAINT expenses_payment_status_check
    CHECK (payment_status IN ('paid', 'pending')),
  DROP CONSTRAINT IF EXISTS expenses_asset_status_check,
  ADD CONSTRAINT expenses_asset_status_check
    CHECK (asset_status IS NULL OR asset_status IN ('active', 'sold', 'scrapped'));

ALTER TABLE public.menu_items
  ADD COLUMN IF NOT EXISTS subcategory TEXT;

ALTER TABLE public.menu_items
  DROP CONSTRAINT IF EXISTS menu_items_category_check,
  ADD CONSTRAINT menu_items_category_check
    CHECK (category IN (
      'Snacks', 'Drinks', 'Meals',
      'Beverages', 'Bakery & Packaged Snacks', 'Momos', 'Burgers',
      'Sandwiches', 'Instant Meals', 'Egg Specials'
    ));
