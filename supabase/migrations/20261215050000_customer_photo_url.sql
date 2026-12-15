ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS photo_url TEXT;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'customer-photos',
  'customer-photos',
  true,
  8388608,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/avif']
)
ON CONFLICT (id) DO UPDATE
SET public = true,
    file_size_limit = 8388608,
    allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/avif'];

DROP POLICY IF EXISTS "Allow public read customer-photos" ON storage.objects;
CREATE POLICY "Allow public read customer-photos"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'customer-photos');

DROP POLICY IF EXISTS "Allow staff upload customer-photos" ON storage.objects;
CREATE POLICY "Allow staff upload customer-photos"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'customer-photos'
    AND (auth.jwt() -> 'app_metadata' ->> 'role') IN ('admin', 'staff')
  );

DROP POLICY IF EXISTS "Allow staff update customer-photos" ON storage.objects;
CREATE POLICY "Allow staff update customer-photos"
  ON storage.objects FOR UPDATE TO authenticated
  USING (
    bucket_id = 'customer-photos'
    AND (auth.jwt() -> 'app_metadata' ->> 'role') IN ('admin', 'staff')
  )
  WITH CHECK (
    bucket_id = 'customer-photos'
    AND (auth.jwt() -> 'app_metadata' ->> 'role') IN ('admin', 'staff')
  );
