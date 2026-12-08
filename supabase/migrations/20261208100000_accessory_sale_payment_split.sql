-- Support multi-method split payments (cash / upi / card / other) on direct
-- Snooker Accessories sales, matching booking split payments.

ALTER TABLE public.accessory_sales
  ADD COLUMN IF NOT EXISTS cash_amount NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (cash_amount >= 0),
  ADD COLUMN IF NOT EXISTS upi_amount NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (upi_amount >= 0),
  ADD COLUMN IF NOT EXISTS card_amount NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (card_amount >= 0),
  ADD COLUMN IF NOT EXISTS other_amount NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (other_amount >= 0);

ALTER TABLE public.accessory_sales
  DROP CONSTRAINT IF EXISTS accessory_sales_payment_method_check;
ALTER TABLE public.accessory_sales
  ADD CONSTRAINT accessory_sales_payment_method_check
  CHECK (payment_method IN ('cash', 'upi', 'card', 'other', 'split'));

-- Backfill split columns on historical single-method rows.
UPDATE public.accessory_sales
   SET cash_amount  = CASE WHEN payment_method = 'cash'  THEN paid_amount ELSE 0 END,
       upi_amount   = CASE WHEN payment_method = 'upi'   THEN paid_amount ELSE 0 END,
       card_amount  = CASE WHEN payment_method = 'card'  THEN paid_amount ELSE 0 END,
       other_amount = CASE WHEN payment_method = 'other' THEN paid_amount ELSE 0 END
 WHERE paid_amount > 0
   AND cash_amount + upi_amount + card_amount + other_amount = 0;

CREATE OR REPLACE FUNCTION public.record_snooker_accessory_sale(
  p_request_id UUID,
  p_customer_id UUID,
  p_accessory_id UUID,
  p_quantity INTEGER,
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
  v_gross NUMERIC(10,2);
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

  IF p_quantity IS NULL OR p_quantity < 1 THEN RAISE EXCEPTION 'Enter a valid whole-number quantity.'; END IF;

  SELECT * INTO v_customer FROM public.customers WHERE id = p_customer_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Select a customer from the customer database.'; END IF;
  IF p_discount_type IS NULL OR p_discount_type NOT IN ('value', 'percentage') OR p_discount_value IS NULL OR p_discount_value < 0
     OR (p_discount_type = 'percentage' AND p_discount_value > 100) THEN
    RAISE EXCEPTION 'Enter a valid discount.';
  END IF;
  IF p_paid_amount IS NULL OR p_paid_amount < 0 THEN RAISE EXCEPTION 'Enter a valid amount paid.'; END IF;
  IF p_payment_method IS NOT NULL AND p_payment_method NOT IN ('cash', 'upi', 'card', 'other', 'split') THEN
    RAISE EXCEPTION 'Choose a valid payment method.';
  END IF;

  SELECT * INTO v_product FROM public.snooker_accessories
    WHERE id = p_accessory_id AND status = 'available' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'This accessory is no longer available.'; END IF;
  IF v_product.stock_quantity < p_quantity THEN RAISE EXCEPTION 'Only % item(s) remain in stock.', v_product.stock_quantity; END IF;

  v_unit_price := round(v_product.price, 2);
  v_gross := round(v_unit_price * p_quantity, 2);
  v_discount := round(CASE WHEN p_discount_type = 'percentage'
    THEN v_gross * p_discount_value / 100 ELSE p_discount_value END, 2);
  IF v_discount > v_gross THEN RAISE EXCEPTION 'Discount cannot exceed the sale total.'; END IF;
  v_total := round(v_gross - v_discount, 2);
  v_paid := round(p_paid_amount, 2);
  IF v_paid > v_total THEN RAISE EXCEPTION 'Amount paid cannot exceed the discounted total.'; END IF;
  IF v_paid > 0 AND p_payment_method IS NULL THEN RAISE EXCEPTION 'Choose how the customer paid.'; END IF;

  v_status := CASE WHEN v_paid >= v_total THEN 'paid'
                   WHEN v_paid = 0 THEN 'unpaid' ELSE 'partial' END;
  v_sale_number := 'AS-' || to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYYMMDD') || '-' ||
    lpad(nextval('public.accessory_sale_number_seq')::TEXT, 6, '0');

  INSERT INTO public.accessory_sales (
    request_id, sale_number, customer_id, customer_name, customer_phone,
    accessory_id, product_name, category, quantity, unit_price,
    discount_type, discount_value, discount_amount, total_amount,
    paid_amount, payment_method, payment_status,
    cash_amount, upi_amount, card_amount, other_amount,
    notes, sold_by_user_id, sold_by_email
  ) VALUES (
    p_request_id, v_sale_number, v_customer.id, v_customer.name, v_customer.phone,
    v_product.id, v_product.name, v_product.category, p_quantity, v_unit_price,
    p_discount_type, p_discount_value, v_discount, v_total,
    v_paid, p_payment_method, v_status,
    CASE WHEN p_payment_method = 'cash' THEN v_paid ELSE 0 END,
    CASE WHEN p_payment_method = 'upi' THEN v_paid ELSE 0 END,
    CASE WHEN p_payment_method = 'card' THEN v_paid ELSE 0 END,
    CASE WHEN p_payment_method = 'other' THEN v_paid ELSE 0 END,
    left(trim(COALESCE(p_notes, '')), 500),
    p_sold_by_user_id, NULLIF(trim(COALESCE(p_sold_by_email, '')), '')
  ) RETURNING id INTO v_sale_id;

  UPDATE public.snooker_accessories
     SET stock_quantity = stock_quantity - p_quantity, updated_at = now()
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

DROP FUNCTION IF EXISTS public.record_snooker_accessory_sale(
  DATE, UUID, UUID, UUID, INTEGER, TEXT, NUMERIC, NUMERIC, TEXT, TEXT, UUID, TEXT
);

CREATE OR REPLACE FUNCTION public.record_snooker_accessory_sale(
  p_sale_date DATE,
  p_request_id UUID,
  p_customer_id UUID,
  p_accessory_id UUID,
  p_quantity INTEGER,
  p_discount_type TEXT,
  p_discount_value NUMERIC,
  p_paid_amount NUMERIC,
  p_payment_method TEXT,
  p_notes TEXT,
  p_sold_by_user_id UUID,
  p_sold_by_email TEXT,
  p_cash_amount NUMERIC DEFAULT NULL,
  p_upi_amount NUMERIC DEFAULT NULL,
  p_card_amount NUMERIC DEFAULT NULL,
  p_other_amount NUMERIC DEFAULT NULL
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
  v_has_split BOOLEAN := (
    p_cash_amount IS NOT NULL OR p_upi_amount IS NOT NULL OR p_card_amount IS NOT NULL OR p_other_amount IS NOT NULL
  );
  v_cash NUMERIC(10,2) := round(GREATEST(0, COALESCE(p_cash_amount, 0)), 2);
  v_upi NUMERIC(10,2) := round(GREATEST(0, COALESCE(p_upi_amount, 0)), 2);
  v_card NUMERIC(10,2) := round(GREATEST(0, COALESCE(p_card_amount, 0)), 2);
  v_other NUMERIC(10,2) := round(GREATEST(0, COALESCE(p_other_amount, 0)), 2);
  v_split_total NUMERIC(10,2) := 0;
  v_non_zero_count INTEGER := 0;
  v_resolved_method TEXT := p_payment_method;
  v_resolved_paid NUMERIC(10,2) := p_paid_amount;
BEGIN
  IF p_sale_date IS NULL THEN RAISE EXCEPTION 'Choose a valid sale date.'; END IF;

  IF v_has_split THEN
    IF COALESCE(p_cash_amount, 0) < 0 OR COALESCE(p_upi_amount, 0) < 0
       OR COALESCE(p_card_amount, 0) < 0 OR COALESCE(p_other_amount, 0) < 0 THEN
      RAISE EXCEPTION 'Split payment amounts cannot be negative.';
    END IF;
    v_split_total := round(v_cash + v_upi + v_card + v_other, 2);
    IF p_paid_amount IS NOT NULL AND abs(v_split_total - round(p_paid_amount, 2)) > 0.01 THEN
      RAISE EXCEPTION 'Split payment methods must add up to the paid amount.';
    END IF;
    v_resolved_paid := v_split_total;
    v_non_zero_count :=
      (CASE WHEN v_cash > 0 THEN 1 ELSE 0 END) +
      (CASE WHEN v_upi > 0 THEN 1 ELSE 0 END) +
      (CASE WHEN v_card > 0 THEN 1 ELSE 0 END) +
      (CASE WHEN v_other > 0 THEN 1 ELSE 0 END);

    IF v_split_total = 0 THEN
      v_resolved_method := NULL;
    ELSIF v_non_zero_count > 1 THEN
      v_resolved_method := 'split';
    ELSIF v_cash > 0 THEN
      v_resolved_method := 'cash';
    ELSIF v_upi > 0 THEN
      v_resolved_method := 'upi';
    ELSIF v_card > 0 THEN
      v_resolved_method := 'card';
    ELSE
      v_resolved_method := 'other';
    END IF;
  END IF;

  SELECT * INTO v_sale
    FROM public.record_snooker_accessory_sale(
      p_request_id, p_customer_id, p_accessory_id, p_quantity,
      p_discount_type, p_discount_value, v_resolved_paid, v_resolved_method,
      p_notes, p_sold_by_user_id, p_sold_by_email
    );

  UPDATE public.accessory_sales
     SET sale_date = p_sale_date,
         cash_amount = CASE WHEN v_has_split THEN v_cash WHEN v_resolved_method = 'cash' THEN v_sale.paid_amount ELSE 0 END,
         upi_amount = CASE WHEN v_has_split THEN v_upi WHEN v_resolved_method = 'upi' THEN v_sale.paid_amount ELSE 0 END,
         card_amount = CASE WHEN v_has_split THEN v_card WHEN v_resolved_method = 'card' THEN v_sale.paid_amount ELSE 0 END,
         other_amount = CASE WHEN v_has_split THEN v_other WHEN v_resolved_method = 'other' THEN v_sale.paid_amount ELSE 0 END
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

REVOKE ALL ON FUNCTION public.record_snooker_accessory_sale(
  UUID, UUID, UUID, INTEGER, TEXT, NUMERIC, NUMERIC, TEXT, TEXT, UUID, TEXT
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_snooker_accessory_sale(
  UUID, UUID, UUID, INTEGER, TEXT, NUMERIC, NUMERIC, TEXT, TEXT, UUID, TEXT
) TO service_role;

REVOKE ALL ON FUNCTION public.record_snooker_accessory_sale(
  DATE, UUID, UUID, UUID, INTEGER, TEXT, NUMERIC, NUMERIC, TEXT, TEXT, UUID, TEXT, NUMERIC, NUMERIC, NUMERIC, NUMERIC
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_snooker_accessory_sale(
  DATE, UUID, UUID, UUID, INTEGER, TEXT, NUMERIC, NUMERIC, TEXT, TEXT, UUID, TEXT, NUMERIC, NUMERIC, NUMERIC, NUMERIC
) TO service_role;

NOTIFY pgrst, 'reload schema';
