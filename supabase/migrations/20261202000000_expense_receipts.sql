ALTER TABLE public.expenses
  ADD COLUMN IF NOT EXISTS receipt_image_path TEXT;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'expense-receipts',
  'expense-receipts',
  false,
  8388608,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/avif']
)
ON CONFLICT (id) DO UPDATE
SET public = false,
    file_size_limit = 8388608,
    allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/avif'];

DROP POLICY IF EXISTS "Admins can read expense receipts" ON storage.objects;
CREATE POLICY "Admins can read expense receipts"
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'expense-receipts'
    AND (auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
  );

COMMENT ON COLUMN public.expenses.receipt_image_path IS
  'Private storage path for the expense receipt; signed links are generated only for administrators.';
