-- Booking-linked accessories: behave like booking_food_items (added onto
-- the booking bill, assignable to a shared-play participant or player name,
-- deducted from snooker_accessories stock, and tracked separately under
-- accessories_subtotal so Reports & Business Revenue keep accessory revenue
-- under Snooker Accessories).

ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS accessories_subtotal NUMERIC(10, 2) NOT NULL DEFAULT 0
  CHECK (accessories_subtotal >= 0);

CREATE TABLE IF NOT EXISTS public.booking_accessory_items (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  booking_id UUID NOT NULL REFERENCES public.bookings(id) ON DELETE CASCADE,
  accessory_id UUID REFERENCES public.snooker_accessories(id) ON DELETE SET NULL,
  participant_id UUID REFERENCES public.shared_play_participants(id) ON DELETE SET NULL,
  player_name TEXT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price NUMERIC(10, 2) NOT NULL CHECK (unit_price >= 0),
  line_total NUMERIC(10, 2) NOT NULL CHECK (line_total >= 0),
  item_name TEXT NOT NULL,
  item_category TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_booking_accessory_items_booking
  ON public.booking_accessory_items(booking_id);
CREATE INDEX IF NOT EXISTS idx_booking_accessory_items_participant
  ON public.booking_accessory_items(participant_id)
  WHERE participant_id IS NOT NULL;

ALTER TABLE public.booking_accessory_items ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Service role manages booking accessory items" ON public.booking_accessory_items;
CREATE POLICY "Service role manages booking accessory items" ON public.booking_accessory_items
  FOR ALL TO service_role USING (true) WITH CHECK (true);
REVOKE ALL ON public.booking_accessory_items FROM anon, authenticated;
GRANT ALL ON public.booking_accessory_items TO service_role;

ALTER TABLE public.booking_line_items
  ADD COLUMN IF NOT EXISTS accessory_item_id UUID REFERENCES public.booking_accessory_items(id) ON DELETE SET NULL;

ALTER TABLE public.booking_line_items
  DROP CONSTRAINT IF EXISTS booking_line_items_item_type_check;
ALTER TABLE public.booking_line_items
  ADD CONSTRAINT booking_line_items_item_type_check CHECK (item_type IN (
    'device', 'extra_players', 'food', 'accessory', 'addon',
    'subscription_discount', 'promo_discount', 'happy_hour_discount',
    'hour_pass_discount', 'wallet_payment', 'manual_discount'
  ));

CREATE OR REPLACE FUNCTION public.recompute_booking_subtotals(p_booking_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SET search_path = public
AS $function$
DECLARE
  v_food_subtotal NUMERIC(10, 2);
  v_accessories_subtotal NUMERIC(10, 2);
BEGIN
  SELECT COALESCE(SUM(line_total), 0)
    INTO v_food_subtotal
    FROM public.booking_food_items
   WHERE booking_id = p_booking_id;

  SELECT COALESCE(SUM(line_total), 0)
    INTO v_accessories_subtotal
    FROM public.booking_accessory_items
   WHERE booking_id = p_booking_id;

  UPDATE public.bookings
     SET food_subtotal = v_food_subtotal,
         accessories_subtotal = v_accessories_subtotal,
         total_amount = GREATEST(
           0,
           COALESCE(device_subtotal, 0) +
           v_food_subtotal +
           v_accessories_subtotal -
           COALESCE(subscription_discount, 0) -
           COALESCE(promo_discount, 0) -
           COALESCE(happy_hour_discount, 0) -
           COALESCE(hour_pass_discount, 0) -
           COALESCE(manual_discount, 0)
         )
   WHERE id = p_booking_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.sync_booking_food_subtotal()
RETURNS TRIGGER AS $function$
BEGIN
  PERFORM public.recompute_booking_subtotals(COALESCE(NEW.booking_id, OLD.booking_id));
  RETURN COALESCE(NEW, OLD);
END;
$function$ LANGUAGE plpgsql SET search_path = public;

CREATE OR REPLACE FUNCTION public.sync_booking_accessories_subtotal()
RETURNS TRIGGER AS $function$
BEGIN
  PERFORM public.recompute_booking_subtotals(COALESCE(NEW.booking_id, OLD.booking_id));
  RETURN COALESCE(NEW, OLD);
END;
$function$ LANGUAGE plpgsql SET search_path = public;

DROP TRIGGER IF EXISTS sync_accessories_subtotal_on_insert ON public.booking_accessory_items;
DROP TRIGGER IF EXISTS sync_accessories_subtotal_on_update ON public.booking_accessory_items;
DROP TRIGGER IF EXISTS sync_accessories_subtotal_on_delete ON public.booking_accessory_items;

CREATE TRIGGER sync_accessories_subtotal_on_insert
  AFTER INSERT ON public.booking_accessory_items
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_booking_accessories_subtotal();

CREATE TRIGGER sync_accessories_subtotal_on_update
  AFTER UPDATE ON public.booking_accessory_items
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_booking_accessories_subtotal();

CREATE TRIGGER sync_accessories_subtotal_on_delete
  AFTER DELETE ON public.booking_accessory_items
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_booking_accessories_subtotal();

CREATE OR REPLACE FUNCTION public.set_booking_manual_discount(
  p_booking_id UUID,
  p_kind TEXT,
  p_value NUMERIC
)
RETURNS NUMERIC
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_booking public.bookings%ROWTYPE;
  v_base NUMERIC(10, 2);
  v_discount NUMERIC(10, 2);
  v_total NUMERIC(10, 2);
BEGIN
  IF p_kind NOT IN ('value', 'percentage') OR p_value IS NULL OR p_value < 0
     OR (p_kind = 'percentage' AND p_value > 100) THEN
    RAISE EXCEPTION 'Enter a valid discount value';
  END IF;

  SELECT * INTO v_booking FROM public.bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Booking not found'; END IF;
  IF v_booking.payment_status IN ('paid', 'refunded') THEN
    RAISE EXCEPTION 'A fully paid booking cannot be discounted';
  END IF;

  v_base := round(GREATEST(0,
    COALESCE(v_booking.device_subtotal, 0) +
    COALESCE(v_booking.food_subtotal, 0) +
    COALESCE(v_booking.accessories_subtotal, 0) -
    COALESCE(v_booking.subscription_discount, 0) -
    COALESCE(v_booking.promo_discount, 0) -
    COALESCE(v_booking.happy_hour_discount, 0) -
    COALESCE(v_booking.hour_pass_discount, 0)
  ), 2);
  v_discount := round(CASE WHEN p_kind = 'percentage' THEN v_base * p_value / 100 ELSE p_value END, 2);
  IF v_discount > v_base - COALESCE(v_booking.amount_paid, 0) THEN
    RAISE EXCEPTION 'Discount cannot exceed the remaining amount due (₹%)', round(GREATEST(0, v_base - COALESCE(v_booking.amount_paid, 0)), 2);
  END IF;
  v_total := round(v_base - v_discount, 2);

  UPDATE public.bookings
     SET manual_discount = v_discount,
         manual_discount_type = p_kind,
         total_amount = v_total,
         payment_status = CASE WHEN COALESCE(amount_paid, 0) >= v_total - 0.01 THEN 'paid'
                               WHEN COALESCE(amount_paid, 0) > 0 THEN 'partial' ELSE 'pending' END,
         updated_at = now()
   WHERE id = p_booking_id;

  DELETE FROM public.booking_line_items WHERE booking_id = p_booking_id AND item_type = 'manual_discount';
  IF v_discount > 0 THEN
    INSERT INTO public.booking_line_items (
      booking_id, item_type, description, quantity, unit_price, line_total, added_by, is_paid, display_order
    ) VALUES (
      p_booking_id, 'manual_discount',
      CASE WHEN p_kind = 'percentage' THEN 'Manual discount (' || p_value || '%)' ELSE 'Manual discount' END,
      1, -v_discount, -v_discount, 'admin', false, 6
    );
  END IF;
  RETURN v_discount;
END;
$function$;

REVOKE ALL ON FUNCTION public.set_booking_manual_discount(UUID, TEXT, NUMERIC) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_booking_manual_discount(UUID, TEXT, NUMERIC) TO service_role;

CREATE OR REPLACE FUNCTION public.wallet_settle_shared_play_participant(
  p_booking_id UUID,
  p_participant_id UUID,
  p_charge_amount NUMERIC,
  p_cash_amount NUMERIC,
  p_card_amount NUMERIC,
  p_upi_amount NUMERIC,
  p_use_wallet BOOLEAN,
  p_checkout_at TIMESTAMPTZ,
  p_idempotency_key TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_booking public.bookings%ROWTYPE;
  v_participant public.shared_play_participants%ROWTYPE;
  v_existing public.shared_play_payment_events%ROWTYPE;
  v_wallet_amount NUMERIC(10, 2) := 0;
  v_available NUMERIC(10, 2) := 0;
  v_wallet_transaction_id UUID;
  v_amount_paid NUMERIC(10, 2);
  v_external_amount NUMERIC(10, 2);
  v_payment_amount NUMERIC(10, 2);
  v_charge_amount NUMERIC(10, 2);
  v_balance_due NUMERIC(10, 2);
  v_food_amount NUMERIC(10, 2);
  v_accessories_amount NUMERIC(10, 2);
BEGIN
  IF p_charge_amount IS NULL OR p_cash_amount IS NULL OR p_card_amount IS NULL OR p_upi_amount IS NULL
     OR p_use_wallet IS NULL OR p_checkout_at IS NULL
     OR p_charge_amount < 0 OR p_cash_amount < 0 OR p_card_amount < 0 OR p_upi_amount < 0
     OR p_charge_amount <> round(p_charge_amount, 2)
     OR p_cash_amount <> round(p_cash_amount, 2)
     OR p_card_amount <> round(p_card_amount, 2)
     OR p_upi_amount <> round(p_upi_amount, 2)
     OR length(trim(COALESCE(p_idempotency_key, ''))) < 12 THEN
    RAISE EXCEPTION 'Participant payment must use valid non-negative rupee amounts';
  END IF;

  SELECT * INTO v_booking
  FROM public.bookings
  WHERE id = p_booking_id
  FOR UPDATE;
  IF NOT FOUND OR v_booking.status NOT IN ('checked_in', 'completed') OR NOT v_booking.shared_play_enabled THEN
    RAISE EXCEPTION 'This shared-play booking is no longer active';
  END IF;

  SELECT * INTO v_participant
  FROM public.shared_play_participants
  WHERE id = p_participant_id AND booking_id = p_booking_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Participant not found in this booking'; END IF;

  SELECT * INTO v_existing
  FROM public.shared_play_payment_events
  WHERE participant_id = p_participant_id AND idempotency_key = p_idempotency_key;
  IF FOUND THEN
    IF v_existing.charge_amount <> p_charge_amount
       OR v_existing.cash_amount <> p_cash_amount
       OR v_existing.card_amount <> p_card_amount
       OR v_existing.upi_amount <> p_upi_amount THEN
      RAISE EXCEPTION 'This payment request was already used with different amounts';
    END IF;
    RETURN jsonb_build_object(
      'charge_amount', v_existing.charge_amount,
      'paid_amount', v_existing.paid_amount,
      'wallet_amount', v_existing.wallet_amount,
      'external_amount', v_existing.cash_amount + v_existing.card_amount + v_existing.upi_amount,
      'remaining_due', GREATEST(0, round(v_participant.charge_amount - v_participant.settled_amount, 2)),
      'wallet_transaction_id', NULL,
      'already_processed', true
    );
  END IF;

  IF v_participant.checked_out_at IS NULL AND v_booking.status <> 'checked_in' THEN
    RAISE EXCEPTION 'A participant must check out before payment can be recorded';
  END IF;

  IF v_participant.charge_amount > 0 AND abs(v_participant.charge_amount - p_charge_amount) > 0.01 THEN
    RAISE EXCEPTION 'Participant bill changed; refresh the bill and try again';
  END IF;
  v_charge_amount := CASE WHEN v_participant.charge_amount > 0 THEN v_participant.charge_amount ELSE p_charge_amount END;
  v_balance_due := round(GREATEST(0, v_charge_amount - v_participant.settled_amount), 2);
  v_external_amount := round(p_cash_amount + p_card_amount + p_upi_amount, 2);

  IF p_use_wallet THEN
    IF v_participant.customer_id IS NULL THEN
      RAISE EXCEPTION 'Link this participant to a customer account to use wallet credits';
    END IF;
    SELECT GREATEST(0, balance - reserved_balance)::NUMERIC(10, 2)
      INTO v_available
      FROM public.customer_wallet_balances
      WHERE customer_id = v_participant.customer_id;
    v_wallet_amount := LEAST(v_balance_due, COALESCE(v_available, 0));
  END IF;

  v_payment_amount := round(v_external_amount + v_wallet_amount, 2);
  IF v_payment_amount > v_balance_due + 0.01 THEN
    RAISE EXCEPTION 'Payment cannot exceed this participant''s remaining balance of ₹%', v_balance_due;
  END IF;
  IF v_payment_amount <= 0 AND v_balance_due > 0 THEN
    RAISE EXCEPTION 'Enter a payment greater than zero';
  END IF;

  IF v_wallet_amount > 0 THEN
    v_wallet_transaction_id := public.wallet_spend_credits(
      v_participant.customer_id,
      v_wallet_amount,
      p_booking_id,
      'shared-play-checkout:' || p_idempotency_key,
      NULL
    );
    UPDATE public.wallet_transactions
      SET description = 'Wallet applied to shared-play checkout for ' || v_participant.name
      WHERE id = v_wallet_transaction_id;
  END IF;

  IF v_participant.checked_out_at IS NULL THEN
    IF EXISTS (
      SELECT 1 FROM public.shared_play_periods
      WHERE participant_id = p_participant_id
        AND ended_at IS NULL
        AND started_at >= p_checkout_at
    ) THEN
      RAISE EXCEPTION 'Sit this participant out before checkout';
    END IF;

    UPDATE public.shared_play_periods
      SET ended_at = p_checkout_at
      WHERE participant_id = p_participant_id AND ended_at IS NULL;

    SELECT COALESCE(SUM(line_total), 0)::NUMERIC(10, 2) INTO v_food_amount
    FROM public.booking_food_items
    WHERE participant_id = p_participant_id;

    SELECT COALESCE(SUM(line_total), 0)::NUMERIC(10, 2) INTO v_accessories_amount
    FROM public.booking_accessory_items
    WHERE participant_id = p_participant_id;

    UPDATE public.shared_play_participants
      SET checked_out_at = p_checkout_at,
          charge_amount = v_charge_amount,
          billed_amount = GREATEST(0, v_charge_amount - v_food_amount - v_accessories_amount)
      WHERE id = p_participant_id;

    UPDATE public.booking_food_items
      SET status = 'preparing'
      WHERE participant_id = p_participant_id AND status = 'pending';
  ELSE
    UPDATE public.shared_play_participants
      SET charge_amount = v_charge_amount
      WHERE id = p_participant_id;
  END IF;

  INSERT INTO public.shared_play_payment_events (
    booking_id, participant_id, idempotency_key, charge_amount,
    cash_amount, card_amount, upi_amount, wallet_amount, paid_amount
  ) VALUES (
    p_booking_id, p_participant_id, p_idempotency_key, v_charge_amount,
    p_cash_amount, p_card_amount, p_upi_amount, v_wallet_amount, v_payment_amount
  );

  UPDATE public.shared_play_participants
    SET settled_amount = settled_amount + v_payment_amount,
        wallet_amount = wallet_amount + v_wallet_amount
    WHERE id = p_participant_id;

  v_amount_paid := round(v_booking.amount_paid + v_payment_amount, 2);
  UPDATE public.bookings
    SET amount_paid = v_amount_paid,
        cash_amount = cash_amount + p_cash_amount,
        card_amount = card_amount + p_card_amount,
        upi_amount = upi_amount + p_upi_amount,
        wallet_amount = wallet_amount + v_wallet_amount,
        payment_status = CASE
          WHEN v_booking.status = 'checked_in' THEN CASE WHEN v_amount_paid > 0 THEN 'partial' ELSE 'pending' END
          WHEN v_amount_paid >= total_amount - 0.01 THEN 'paid'
          WHEN v_amount_paid > 0 THEN 'partial'
          ELSE 'pending'
        END,
        updated_at = NOW()
    WHERE id = p_booking_id;

  RETURN jsonb_build_object(
    'charge_amount', v_charge_amount,
    'paid_amount', v_payment_amount,
    'wallet_amount', v_wallet_amount,
    'external_amount', v_external_amount,
    'remaining_due', GREATEST(0, round(v_charge_amount - v_participant.settled_amount - v_payment_amount, 2)),
    'wallet_transaction_id', v_wallet_transaction_id,
    'already_processed', false
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.wallet_settle_shared_play_participant(UUID, UUID, NUMERIC, NUMERIC, NUMERIC, NUMERIC, BOOLEAN, TIMESTAMPTZ, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.wallet_settle_shared_play_participant(UUID, UUID, NUMERIC, NUMERIC, NUMERIC, NUMERIC, BOOLEAN, TIMESTAMPTZ, TEXT)
  TO service_role;

CREATE OR REPLACE FUNCTION public.decrement_snooker_accessory_quantity(item_id UUID, decrement_by INTEGER)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_updated UUID;
BEGIN
  IF decrement_by IS NULL OR decrement_by <= 0 THEN
    RETURN FALSE;
  END IF;

  UPDATE public.snooker_accessories
     SET stock_quantity = stock_quantity - decrement_by,
         updated_at = NOW()
   WHERE id = item_id
     AND status = 'available'
     AND stock_quantity >= decrement_by
   RETURNING id INTO v_updated;

  RETURN v_updated IS NOT NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION public.increment_snooker_accessory_quantity(item_id UUID, increment_by INTEGER)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF increment_by IS NULL OR increment_by <= 0 THEN
    RETURN;
  END IF;

  UPDATE public.snooker_accessories
     SET stock_quantity = stock_quantity + increment_by,
         updated_at = NOW()
   WHERE id = item_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.decrement_snooker_accessory_quantity(UUID, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.increment_snooker_accessory_quantity(UUID, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.decrement_snooker_accessory_quantity(UUID, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.increment_snooker_accessory_quantity(UUID, INTEGER) TO service_role;

NOTIFY pgrst, 'reload schema';
