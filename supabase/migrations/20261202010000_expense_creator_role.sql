ALTER TABLE public.expenses
  ADD COLUMN IF NOT EXISTS created_by_role TEXT
  CHECK (created_by_role IN ('admin', 'staff'));

UPDATE public.expenses AS expense
SET created_by_role = auth_user.raw_app_meta_data ->> 'role'
FROM auth.users AS auth_user
WHERE expense.created_by = auth_user.id::text
  AND expense.created_by_role IS NULL
  AND auth_user.raw_app_meta_data ->> 'role' IN ('admin', 'staff');
