-- Configurable staff visibility & action permissions controlled by Club Admin in /admin/settings
-- (Admin always retains full access to everything allowed by the tenant's Super Admin package.)

ALTER TABLE public.arena_settings
  ADD COLUMN IF NOT EXISTS staff_dashboard_visible BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS staff_revenue_visible BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS staff_delete_bookings BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS staff_manage_accessories BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS staff_adjust_wallet BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS staff_manage_events BOOLEAN NOT NULL DEFAULT false;

NOTIFY pgrst, 'reload schema';
