-- Arena-wide operational settings: configurable online booking hours window
-- and feature toggles for Food and Snooker Accessories.
CREATE TABLE IF NOT EXISTS public.arena_settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  booking_hours_restricted boolean NOT NULL DEFAULT false,
  shop_open_time text NOT NULL DEFAULT '14:00' CHECK (shop_open_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  shop_close_time text NOT NULL DEFAULT '02:00' CHECK (shop_close_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  food_enabled boolean NOT NULL DEFAULT true,
  accessories_enabled boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL
);

INSERT INTO public.arena_settings (id)
VALUES (true)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.arena_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read arena_settings" ON public.arena_settings;
CREATE POLICY "Public read arena_settings"
  ON public.arena_settings
  FOR SELECT
  USING (true);
