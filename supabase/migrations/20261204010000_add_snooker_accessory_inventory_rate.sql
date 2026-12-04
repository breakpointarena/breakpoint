ALTER TABLE public.snooker_accessories
  ADD COLUMN IF NOT EXISTS inventory_rate NUMERIC(10,2) NOT NULL DEFAULT 0;

ALTER TABLE public.snooker_accessories
  DROP CONSTRAINT IF EXISTS snooker_accessories_inventory_rate_check;

ALTER TABLE public.snooker_accessories
  ADD CONSTRAINT snooker_accessories_inventory_rate_check
  CHECK (inventory_rate >= 0);

COMMENT ON COLUMN public.snooker_accessories.inventory_rate IS
  'Admin-only purchase or inventory cost. The existing price column remains the market selling price.';
