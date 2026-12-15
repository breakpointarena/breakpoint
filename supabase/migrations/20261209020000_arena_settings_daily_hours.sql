-- Add per-day-of-week booking hours to arena_settings (keys "0".."6" for Sun..Sat).
ALTER TABLE public.arena_settings
  ADD COLUMN IF NOT EXISTS daily_booking_hours jsonb;

UPDATE public.arena_settings
SET daily_booking_hours = jsonb_build_object(
  '0', jsonb_build_object('enabled', true, 'openTime', shop_open_time, 'closeTime', shop_close_time),
  '1', jsonb_build_object('enabled', true, 'openTime', shop_open_time, 'closeTime', shop_close_time),
  '2', jsonb_build_object('enabled', true, 'openTime', shop_open_time, 'closeTime', shop_close_time),
  '3', jsonb_build_object('enabled', true, 'openTime', shop_open_time, 'closeTime', shop_close_time),
  '4', jsonb_build_object('enabled', true, 'openTime', shop_open_time, 'closeTime', shop_close_time),
  '5', jsonb_build_object('enabled', true, 'openTime', shop_open_time, 'closeTime', shop_close_time),
  '6', jsonb_build_object('enabled', true, 'openTime', shop_open_time, 'closeTime', shop_close_time)
)
WHERE daily_booking_hours IS NULL;
