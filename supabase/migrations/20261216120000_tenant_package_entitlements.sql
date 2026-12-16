-- ============================================================================
-- Super Admin Package Tiers & Module Entitlements
--
-- Lets Super Admin assign each tenant a package preset ('starter', 'medium',
-- 'full', or 'custom') plus per-module overrides (`allowed_modules`), which
-- act as a hard ceiling over branch `arena_settings`.
-- ============================================================================

ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS package_tier TEXT NOT NULL DEFAULT 'full'
    CHECK (package_tier IN ('starter', 'medium', 'full', 'custom'));

ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS allowed_modules JSONB NOT NULL DEFAULT '{
    "reportsEnabled": true,
    "foodEnabled": true,
    "accessoriesEnabled": true,
    "expensesEnabled": true,
    "duePaymentsEnabled": true,
    "walletEnabled": true,
    "promoCodesEnabled": true,
    "happyHoursEnabled": true,
    "subscriptionEnabled": true,
    "eventsEnabled": true
  }'::jsonb;

ALTER TABLE public.arena_settings
  ADD COLUMN IF NOT EXISTS reports_enabled BOOLEAN NOT NULL DEFAULT true;

-- Ensure Break Point Arena stays on the Full package.
UPDATE public.tenants
SET
  package_tier = 'full',
  allowed_modules = '{
    "reportsEnabled": true,
    "foodEnabled": true,
    "accessoriesEnabled": true,
    "expensesEnabled": true,
    "duePaymentsEnabled": true,
    "walletEnabled": true,
    "promoCodesEnabled": true,
    "happyHoursEnabled": true,
    "subscriptionEnabled": true,
    "eventsEnabled": true
  }'::jsonb
WHERE slug = 'breakpoint' OR id = '00000000-0000-4000-8000-000000000001'::UUID;

NOTIFY pgrst, 'reload schema';
