DO $$
DECLARE
  v_constraint RECORD;
BEGIN
  FOR v_constraint IN
    SELECT conname
      FROM pg_constraint
     WHERE conrelid = 'public.accessory_sales'::regclass
       AND pg_get_constraintdef(oid) ILIKE '%serial_number%'
  LOOP
    EXECUTE format('ALTER TABLE public.accessory_sales DROP CONSTRAINT %I', v_constraint.conname);
  END LOOP;
END;
$$;

DROP INDEX IF EXISTS public.accessory_sales_serial_number_idx;
ALTER TABLE public.accessory_sales DROP COLUMN IF EXISTS serial_number;

DROP FUNCTION IF EXISTS public.record_snooker_accessory_sale(UUID, TEXT, TEXT, TEXT, UUID, TEXT, NUMERIC, TEXT, NUMERIC, TEXT, TEXT, UUID, TEXT);

CREATE FUNCTION public.record_snooker_accessory_sale(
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
  v_customer public.customers%ROWTYPE;
  v_product public.snooker_accessories%ROWTYPE;
  v_unit_price NUMERIC(10,2);
  v_discount NUMERIC(10,2);
  v_total NUMERIC(10,2);
  v_paid NUMERIC(10,2);
  v_sale_id UUID;
  v_sale_number TEXT;
  v_status TEXT;
BEGIN
  IF p_request_id IS NULL THEN RAISE EXCEPTION 'Sale request is missing. Please try again.'; END IF;

  SELECT id, accessory_sales.sale_number, accessory_sales.total_amount,
         accessory_sales.discount_amount, accessory_sales.paid_amount, accessory_sales.payment_status
    INTO sale_id, sale_number, total_amount, discount_amount, paid_amount, payment_status
    FROM public.accessory_sales WHERE request_id = p_request_id;
  IF FOUND THEN RETURN NEXT; RETURN; END IF;

  SELECT * INTO v_customer FROM public.customers WHERE id = p_customer_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Select a customer from the customer database.'; END IF;
  IF p_discount_type IS NULL OR p_discount_type NOT IN ('value', 'percentage') OR p_discount_value IS NULL OR p_discount_value < 0
     OR (p_discount_type = 'percentage' AND p_discount_value > 100) THEN
    RAISE EXCEPTION 'Enter a valid discount.';
  END IF;
  IF p_paid_amount IS NULL OR p_paid_amount < 0 THEN RAISE EXCEPTION 'Enter a valid amount paid.'; END IF;
  IF p_payment_method IS NOT NULL AND p_payment_method NOT IN ('cash', 'upi', 'card', 'other') THEN
    RAISE EXCEPTION 'Choose a valid payment method.';
  END IF;

  SELECT * INTO v_product FROM public.snooker_accessories
    WHERE id = p_accessory_id AND status = 'available' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'This accessory is no longer available.'; END IF;
  IF v_product.stock_quantity < 1 THEN RAISE EXCEPTION 'This accessory is out of stock.'; END IF;

  v_unit_price := round(v_product.price, 2);
  v_discount := round(CASE WHEN p_discount_type = 'percentage'
    THEN v_unit_price * p_discount_value / 100 ELSE p_discount_value END, 2);
  IF v_discount > v_unit_price THEN RAISE EXCEPTION 'Discount cannot exceed the accessory price.'; END IF;
  v_total := round(v_unit_price - v_discount, 2);
  v_paid := round(p_paid_amount, 2);
  IF v_paid > v_total THEN RAISE EXCEPTION 'Amount paid cannot exceed the discounted total.'; END IF;
  IF v_paid > 0 AND p_payment_method IS NULL THEN RAISE EXCEPTION 'Choose how the customer paid.'; END IF;

  v_status := CASE WHEN v_paid >= v_total THEN 'paid'
                   WHEN v_paid = 0 THEN 'unpaid' ELSE 'partial' END;
  v_sale_number := 'AS-' || to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYYMMDD') || '-' ||
    lpad(nextval('public.accessory_sale_number_seq')::TEXT, 6, '0');

  INSERT INTO public.accessory_sales (
    request_id, sale_number, customer_id, customer_name, customer_phone,
    accessory_id, product_name, category, unit_price,
    discount_type, discount_value, discount_amount, total_amount,
    paid_amount, payment_method, payment_status, notes, sold_by_user_id, sold_by_email
  ) VALUES (
    p_request_id, v_sale_number, v_customer.id, v_customer.name, v_customer.phone,
    v_product.id, v_product.name, v_product.category, v_unit_price,
    p_discount_type, p_discount_value, v_discount, v_total,
    v_paid, p_payment_method, v_status, left(trim(COALESCE(p_notes, '')), 500),
    p_sold_by_user_id, NULLIF(trim(COALESCE(p_sold_by_email, '')), '')
  ) RETURNING id INTO v_sale_id;

  UPDATE public.snooker_accessories
     SET stock_quantity = stock_quantity - 1, updated_at = now()
   WHERE id = v_product.id;

  sale_id := v_sale_id;
  sale_number := v_sale_number;
  total_amount := v_total;
  discount_amount := v_discount;
  paid_amount := v_paid;
  payment_status := v_status;
  RETURN NEXT;
END;
$function$;

REVOKE ALL ON FUNCTION public.record_snooker_accessory_sale(UUID, UUID, UUID, TEXT, NUMERIC, NUMERIC, TEXT, TEXT, UUID, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_snooker_accessory_sale(UUID, UUID, UUID, TEXT, NUMERIC, NUMERIC, TEXT, TEXT, UUID, TEXT)
  TO service_role;

NOTIFY pgrst, 'reload schema';
