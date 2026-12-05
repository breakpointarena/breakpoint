-- The original unnamed total check includes quantity=1 only. It remains
-- under this generated name because Postgres parenthesizes the expression in
-- pg_get_constraintdef differently from the matcher in the quantity migration.
ALTER TABLE public.accessory_sales
  DROP CONSTRAINT IF EXISTS accessory_sales_check1;
