-- Allow Admins to restrict Staff Quick Filters to Today, Yesterday, and Future only
ALTER TABLE public.arena_settings
  ADD COLUMN IF NOT EXISTS staff_restrict_quick_filters BOOLEAN NOT NULL DEFAULT false;

NOTIFY pgrst, 'reload schema';
