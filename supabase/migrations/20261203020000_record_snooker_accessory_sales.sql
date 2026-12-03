CREATE SEQUENCE public.accessory_sale_number_seq START WITH 1;

CREATE TABLE public.accessory_sales (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id UUID NOT NULL UNIQUE,
  sale_number TEXT NOT NULL UNIQUE,
  customer_id UUID REFERENCES public.customers(id) ON DELETE SET NULL,
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  accessory_id UUID REFERENCES public.snooker_accessories(id) ON DELETE RESTRICT,
  product_name TEXT NOT NULL,
  category TEXT NOT NULL,
  serial_number TEXT,
  unit_price NUMERIC(10,2) NOT NULL CHECK (unit_price > 0),
  discount_type TEXT NOT NULL CHECK (discount_type IN ('value', 'percentage')),
  discount_value NUMERIC(10,2) NOT NULL CHECK (discount_value >= 0),
  discount_amount NUMERIC(10,2) NOT NULL CHECK (discount_amount >= 0),
  total_amount NUMERIC(10,2) NOT NULL CHECK (total_amount >= 0),
  paid_amount NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  payment_method TEXT CHECK (payment_method IN ('cash', 'upi', 'card', 'other')),
  payment_status TEXT NOT NULL CHECK (payment_status IN ('unpaid', 'partial', 'paid')),
  notes TEXT NOT NULL DEFAULT '',
  sold_by_user_id UUID,
  sold_by_email TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (discount_amount <= unit_price),
  CHECK (total_amount = unit_price - discount_amount),
  CHECK (paid_amount <= total_amount),
  CHECK ((paid_amount = 0 AND payment_status = 'unpaid') OR
         (paid_amount > 0 AND paid_amount < total_amount AND payment_status = 'partial') OR
         (paid_amount >= total_amount AND payment_status = 'paid')),
  CHECK (paid_amount = 0 OR payment_method IS NOT NULL),
  CHECK (category NOT IN ('Snooker Cues', 'Pool Cues', 'Cues', 'Cue & Case Sets') OR
         NULLIF(trim(serial_number), '') IS NOT NULL)
);

CREATE UNIQUE INDEX accessory_sales_serial_number_idx
  ON public.accessory_sales (lower(serial_number))
  WHERE serial_number IS NOT NULL AND trim(serial_number) <> '';
CREATE INDEX accessory_sales_customer_idx ON public.accessory_sales(customer_id, created_at DESC);
CREATE INDEX accessory_sales_created_at_idx ON public.accessory_sales(created_at DESC);

ALTER TABLE public.accessory_sales ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Service role manages accessory sales" ON public.accessory_sales
  FOR ALL TO service_role USING (true) WITH CHECK (true);
REVOKE ALL ON public.accessory_sales FROM anon, authenticated;
GRANT ALL ON public.accessory_sales TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.accessory_sale_number_seq TO service_role;

CREATE OR REPLACE FUNCTION public.record_snooker_accessory_sale(
  p_request_id UUID,
  p_customer_name TEXT,
  p_customer_phone TEXT,
  p_customer_email TEXT,
  p_accessory_id UUID,
  p_discount_type TEXT,
  p_discount_value NUMERIC,
  p_serial_number TEXT,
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
  v_customer_id UUID;
  v_product public.snooker_accessories%ROWTYPE;
  v_unit_price NUMERIC(10,2);
  v_discount NUMERIC(10,2);
  v_total NUMERIC(10,2);
  v_paid NUMERIC(10,2);
  v_sale_id UUID;
  v_sale_number TEXT;
  v_status TEXT;
  v_phone TEXT := regexp_replace(COALESCE(p_customer_phone, ''), '[^0-9]', '', 'g');
  v_serial TEXT := NULLIF(trim(COALESCE(p_serial_number, '')), '');
BEGIN
  IF p_request_id IS NULL THEN RAISE EXCEPTION 'Sale request is missing. Please try again.'; END IF;

  SELECT id, accessory_sales.sale_number, accessory_sales.total_amount,
         accessory_sales.discount_amount, accessory_sales.paid_amount, accessory_sales.payment_status
    INTO sale_id, sale_number, total_amount, discount_amount, paid_amount, payment_status
    FROM public.accessory_sales WHERE request_id = p_request_id;
  IF FOUND THEN RETURN NEXT; RETURN; END IF;

  IF length(v_phone) <> 10 THEN RAISE EXCEPTION 'Enter a valid 10-digit customer phone number.'; END IF;
  IF NULLIF(trim(COALESCE(p_customer_name, '')), '') IS NULL THEN RAISE EXCEPTION 'Enter the customer name.'; END IF;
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
  IF v_product.category IN ('Snooker Cues', 'Pool Cues', 'Cues', 'Cue & Case Sets') AND v_serial IS NULL THEN
    RAISE EXCEPTION 'Enter the cue serial number to register it to the customer.';
  END IF;
  IF v_serial IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.accessory_sales WHERE lower(serial_number) = lower(v_serial)
  ) THEN RAISE EXCEPTION 'That serial number is already registered to a sale.'; END IF;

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
  v_customer_id := public.get_or_create_customer(v_phone, trim(p_customer_name), NULLIF(trim(COALESCE(p_customer_email, '')), ''));
  v_sale_number := 'AS-' || to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYYMMDD') || '-' ||
    lpad(nextval('public.accessory_sale_number_seq')::TEXT, 6, '0');

  INSERT INTO public.accessory_sales (
    request_id, sale_number, customer_id, customer_name, customer_phone,
    accessory_id, product_name, category, serial_number, unit_price,
    discount_type, discount_value, discount_amount, total_amount,
    paid_amount, payment_method, payment_status, notes, sold_by_user_id, sold_by_email
  ) VALUES (
    p_request_id, v_sale_number, v_customer_id, trim(p_customer_name), v_phone,
    v_product.id, v_product.name, v_product.category, v_serial, v_unit_price,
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

REVOKE ALL ON FUNCTION public.record_snooker_accessory_sale(UUID, TEXT, TEXT, TEXT, UUID, TEXT, NUMERIC, TEXT, NUMERIC, TEXT, TEXT, UUID, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_snooker_accessory_sale(UUID, TEXT, TEXT, TEXT, UUID, TEXT, NUMERIC, TEXT, NUMERIC, TEXT, TEXT, UUID, TEXT)
  TO service_role;

NOTIFY pgrst, 'reload schema';
