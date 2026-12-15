-- Add per-module feature flags to arena_settings.
ALTER TABLE public.arena_settings
  ADD COLUMN IF NOT EXISTS wallet_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS due_payments_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS expenses_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS promo_codes_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS happy_hours_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS subscription_enabled boolean NOT NULL DEFAULT true;
