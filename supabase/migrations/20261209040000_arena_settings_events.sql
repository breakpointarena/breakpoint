-- Add events_enabled feature flag to arena_settings.
ALTER TABLE public.arena_settings
  ADD COLUMN IF NOT EXISTS events_enabled boolean NOT NULL DEFAULT true;
