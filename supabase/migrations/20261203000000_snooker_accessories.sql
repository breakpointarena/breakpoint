-- Staff-only snooker accessory inventory. Retail checkout is not enabled yet.
CREATE TABLE IF NOT EXISTS public.snooker_accessories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
  category TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price NUMERIC(10,2) NOT NULL CHECK (price > 0),
  stock_quantity INTEGER NOT NULL DEFAULT 0 CHECK (stock_quantity >= 0),
  image_url TEXT,
  status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'hidden')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.snooker_accessories DROP CONSTRAINT IF EXISTS snooker_accessories_category_check;
ALTER TABLE public.snooker_accessories ADD CONSTRAINT snooker_accessories_category_check CHECK (category IN (
  'Snooker Cues', 'Pool Cues', 'Cues', 'Cue & Case Sets', 'Cue Cases', 'Chalks',
  'Cue Extensions', 'Cue Tips', 'Player Accessories', 'Shaft Care', 'Spare Shafts',
  'Tip Maintenance', 'Ball Accessories', 'Balls', 'American Pool', 'Table Accessories',
  'Chalk', 'Gloves', 'Tips', 'Other'
));
CREATE INDEX IF NOT EXISTS snooker_accessories_catalog_idx ON public.snooker_accessories(status, category, name);
ALTER TABLE public.snooker_accessories ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Service role manages snooker accessories" ON public.snooker_accessories;
CREATE POLICY "Service role manages snooker accessories" ON public.snooker_accessories
  FOR ALL TO service_role USING (true) WITH CHECK (true);
REVOKE ALL ON public.snooker_accessories FROM anon, authenticated;
GRANT ALL ON public.snooker_accessories TO service_role;

