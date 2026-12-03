ALTER TABLE public.accessory_sales
  ADD COLUMN IF NOT EXISTS sale_date DATE;

UPDATE public.accessory_sales
   SET sale_date = (created_at AT TIME ZONE 'Asia/Kolkata')::DATE
 WHERE sale_date IS NULL;

ALTER TABLE public.accessory_sales
  ALTER COLUMN sale_date SET DEFAULT ((now() AT TIME ZONE 'Asia/Kolkata')::DATE),
  ALTER COLUMN sale_date SET NOT NULL;

CREATE INDEX IF NOT EXISTS accessory_sales_sale_date_idx
  ON public.accessory_sales(sale_date DESC);

CREATE FUNCTION public.record_snooker_accessory_sale(
  p_sale_date DATE,
  p_request_id UUID,
  p_customer_id UUID,
  p_accessory_id UUID,
  p_discount_type TEXT,
  p_discount_value NUMERIC,
  p_paid_amount NUMERIC,
  p_payment_method TEXT,
  p_notes TEXT,
  p_sold_by_user_id UUID,
  p_sold_by_email TEXT
) RETURNS TABLE (
  sale_id UUID,
  sale_number TEXT,
  total_amount NUMERIC,
  discount_amount NUMERIC,
  paid_amount NUMERIC,
  payment_status TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_sale RECORD;
BEGIN
  IF p_sale_date IS NULL THEN RAISE EXCEPTION 'Choose a valid sale date.'; END IF;

  SELECT * INTO v_sale
    FROM public.record_snooker_accessory_sale(
      p_request_id,
      p_customer_id,
      p_accessory_id,
      p_discount_type,
      p_discount_value,
      p_paid_amount,
      p_payment_method,
      p_notes,
      p_sold_by_user_id,
      p_sold_by_email
    );

  UPDATE public.accessory_sales
     SET sale_date = p_sale_date
   WHERE id = v_sale.sale_id;

  sale_id := v_sale.sale_id;
  sale_number := v_sale.sale_number;
  total_amount := v_sale.total_amount;
  discount_amount := v_sale.discount_amount;
  paid_amount := v_sale.paid_amount;
  payment_status := v_sale.payment_status;
  RETURN NEXT;
END;
$function$;

REVOKE ALL ON FUNCTION public.record_snooker_accessory_sale(DATE, UUID, UUID, UUID, TEXT, NUMERIC, NUMERIC, TEXT, TEXT, UUID, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_snooker_accessory_sale(DATE, UUID, UUID, UUID, TEXT, NUMERIC, NUMERIC, TEXT, TEXT, UUID, TEXT)
  TO service_role;

NOTIFY pgrst, 'reload schema';
