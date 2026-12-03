CREATE OR REPLACE FUNCTION public.delete_snooker_accessory_sale(p_sale_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_sale public.accessory_sales%ROWTYPE;
BEGIN
  SELECT * INTO v_sale
    FROM public.accessory_sales
   WHERE id = p_sale_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'This accessory sale no longer exists.';
  END IF;

  DELETE FROM public.accessory_sales WHERE id = v_sale.id;

  IF v_sale.accessory_id IS NOT NULL THEN
    UPDATE public.snooker_accessories
       SET stock_quantity = stock_quantity + 1,
           updated_at = now()
     WHERE id = v_sale.accessory_id;
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.delete_snooker_accessory_sale(UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_snooker_accessory_sale(UUID)
  TO service_role;

NOTIFY pgrst, 'reload schema';
