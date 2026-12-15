-- Allow Shared Play on checked-in advance/online bookings and support applying
-- pre-paid online/advance booking payments to a selected participant (defaulting
-- to the booking owner) with any remaining surplus credited to the owner's wallet.

ALTER TABLE public.shared_play_participants
  ADD COLUMN IF NOT EXISTS prepaid_credit_applied NUMERIC(10, 2) NOT NULL DEFAULT 0
  CHECK (prepaid_credit_applied >= 0);

ALTER TABLE public.shared_play_payment_events
  ADD COLUMN IF NOT EXISTS prepaid_credit_applied NUMERIC(10, 2) NOT NULL DEFAULT 0
  CHECK (prepaid_credit_applied >= 0);

ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS shared_play_prepaid_surplus_credited NUMERIC(10, 2) NOT NULL DEFAULT 0
  CHECK (shared_play_prepaid_surplus_credited >= 0),
  ADD COLUMN IF NOT EXISTS shared_play_online_credit_participant_id UUID
  REFERENCES public.shared_play_participants(id) ON DELETE SET NULL;

-- 1. Allow set_shared_play_participants on any checked-in booking (walk-in or advance)
--    for supported snooker/pool device types resolved from walk_in_device_type_id
--    or the assigned booking_device_slots device.
DO $migration$
DECLARE
  v_function_oid OID :=
    'public.set_shared_play_participants(uuid, boolean, text[], text[], time without time zone, time without time zone, date, date, boolean)'::regprocedure::oid;
  v_definition TEXT;
  v_updated_definition TEXT;
BEGIN
  v_definition := pg_get_functiondef(v_function_oid);

  v_updated_definition := regexp_replace(
    v_definition,
    $pat$IF\s+v_booking\.status\s*<>\s*'checked_in'\s+OR\s+v_booking\.billed_on_actual_time\s+IS\s+DISTINCT\s+FROM\s+true\s+THEN$pat$,
    $rep$IF v_booking.status <> 'checked_in' THEN$rep$,
    'i'
  );
  IF v_updated_definition = v_definition THEN
    RAISE EXCEPTION 'Could not update checked_in guard in set_shared_play_participants';
  END IF;

  v_definition := v_updated_definition;
  v_updated_definition := regexp_replace(
    v_definition,
    $pat$IF\s+v_booking\.walk_in_device_type_id\s+IS\s+NULL\s+THEN\s+RAISE\s+EXCEPTION\s+'Shared play requires a standard device session';\s+END\s+IF;\s+SELECT\s+name,\s*display_name,\s*max_players\s+INTO\s+v_device_type_name,\s*v_device_display_name,\s*v_max_players\s+FROM\s+(?:public\.)?device_types\s+WHERE\s+id\s*=\s*v_booking\.walk_in_device_type_id;$pat$,
    $rep$SELECT dt.name, dt.display_name, dt.max_players
  INTO v_device_type_name, v_device_display_name, v_max_players
  FROM public.device_types dt
  WHERE dt.id = COALESCE(
    v_booking.walk_in_device_type_id,
    (
      SELECT d.device_type_id
      FROM public.booking_device_slots bds
      JOIN public.devices d ON d.id = bds.device_id
      WHERE bds.booking_id = p_booking_id
      LIMIT 1
    )
  );$rep$,
    'i'
  );
  IF v_updated_definition = v_definition THEN
    RAISE EXCEPTION 'Could not update device type lookup in set_shared_play_participants';
  END IF;

  EXECUTE v_updated_definition;
END;
$migration$;

-- 2. Allow undo/rewind on advance Shared Play bookings as well as walk-ins.
DO $migration$
DECLARE
  v_undo_oid OID := 'public.undo_latest_shared_play_change(uuid)'::regprocedure::oid;
  v_rewind_oid OID := 'public.delete_latest_shared_play_session_and_resume_previous(uuid, timestamp with time zone, timestamp with time zone, uuid[], timestamp with time zone, timestamp with time zone, uuid[], uuid)'::regprocedure::oid;
  v_definition TEXT;
  v_updated_definition TEXT;
BEGIN
  v_definition := pg_get_functiondef(v_undo_oid);
  v_updated_definition := regexp_replace(
    v_definition,
    $pat$\s*OR\s+v_booking\.billed_on_actual_time\s+IS\s+DISTINCT\s+FROM\s+TRUE$pat$,
    '',
    'ig'
  );
  IF v_updated_definition = v_definition THEN
    RAISE EXCEPTION 'Could not update undo_latest_shared_play_change';
  END IF;
  EXECUTE v_updated_definition;

  v_definition := pg_get_functiondef(v_rewind_oid);
  v_updated_definition := regexp_replace(
    v_definition,
    $pat$\s*OR\s+v_booking\.billed_on_actual_time\s+IS\s+DISTINCT\s+FROM\s+TRUE$pat$,
    '',
    'ig'
  );
  IF v_updated_definition = v_definition THEN
    RAISE EXCEPTION 'Could not update delete_latest_shared_play_session_and_resume_previous';
  END IF;
  EXECUTE v_updated_definition;
END;
$migration$;

-- 3. Shared helper to credit remaining unused pre-paid booking balance to the
--    booking owner's wallet and keep bookings.amount_paid & payment breakdown balanced.
CREATE OR REPLACE FUNCTION public.credit_shared_play_prepaid_surplus_to_owner_wallet(
  p_booking_id UUID,
  p_description TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_booking public.bookings%ROWTYPE;
  v_settled_events_total NUMERIC(10, 2) := 0;
  v_prepaid_allocated_total NUMERIC(10, 2) := 0;
  v_prepaid_available NUMERIC(10, 2) := 0;
  v_owner_customer_id UUID;
  v_normalized_phone TEXT;
  v_wallet_tx_id UUID;
  v_remaining NUMERIC(10, 2);
  v_deduct_online NUMERIC(10, 2);
  v_deduct_upi NUMERIC(10, 2);
  v_deduct_card NUMERIC(10, 2);
  v_deduct_cash NUMERIC(10, 2);
  v_deduct_wallet NUMERIC(10, 2);
  v_new_amount_paid NUMERIC(10, 2);
  v_note TEXT;
  v_zone TEXT := 'Asia/Kolkata';
BEGIN
  SELECT * INTO v_booking
  FROM public.bookings
  WHERE id = p_booking_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Booking not found';
  END IF;

  IF COALESCE(v_booking.shared_play_prepaid_surplus_credited, 0) > 0 THEN
    RETURN jsonb_build_object(
      'credited_amount', 0,
      'wallet_transaction_id', NULL,
      'already_credited', true
    );
  END IF;

  SELECT COALESCE(SUM(paid_amount), 0)::NUMERIC(10, 2)
    INTO v_settled_events_total
    FROM public.shared_play_payment_events
   WHERE booking_id = p_booking_id;

  SELECT COALESCE(SUM(prepaid_credit_applied), 0)::NUMERIC(10, 2)
    INTO v_prepaid_allocated_total
    FROM public.shared_play_participants
   WHERE booking_id = p_booking_id;

  v_prepaid_available := GREATEST(
    0,
    round(v_booking.amount_paid - v_settled_events_total - v_prepaid_allocated_total, 2)
  );

  IF v_prepaid_available <= 0 THEN
    RETURN jsonb_build_object(
      'credited_amount', 0,
      'wallet_transaction_id', NULL,
      'already_credited', false
    );
  END IF;

  v_owner_customer_id := v_booking.customer_id;
  IF v_owner_customer_id IS NULL AND NULLIF(btrim(COALESCE(v_booking.customer_phone, '')), '') IS NOT NULL THEN
    v_normalized_phone := right(regexp_replace(v_booking.customer_phone, '\D', '', 'g'), 10);
    IF length(v_normalized_phone) = 10 THEN
      SELECT id INTO v_owner_customer_id
      FROM public.customers
      WHERE right(regexp_replace(phone, '\D', '', 'g'), 10) = v_normalized_phone
      LIMIT 1;
    END IF;
    IF v_owner_customer_id IS NULL THEN
      v_owner_customer_id := public.get_or_create_customer(
        CASE WHEN length(v_normalized_phone) = 10 THEN v_normalized_phone ELSE v_booking.customer_phone END,
        COALESCE(NULLIF(btrim(v_booking.customer_name), ''), 'Customer'),
        v_booking.customer_email,
        NULL
      );
    END IF;
  END IF;

  IF v_owner_customer_id IS NULL THEN
    RAISE EXCEPTION 'Link the booking owner to a customer account before crediting remaining balance to wallet';
  END IF;

  v_note := COALESCE(
    NULLIF(btrim(p_description), ''),
    'Remaining from ' || to_char((COALESCE(v_booking.checked_in_at, v_booking.created_at, NOW()) AT TIME ZONE v_zone)::DATE, 'FMDD Mon YYYY')
      || ' after ₹' || to_char(v_prepaid_allocated_total, 'FM999999990.00')
  );

  v_wallet_tx_id := public.wallet_add_credits(
    v_owner_customer_id,
    v_prepaid_available,
    0,
    NULL,
    'refund',
    v_note,
    'shared_play_surplus',
    p_booking_id,
    'shared-play-surplus:' || p_booking_id::TEXT,
    NULL
  );

  v_remaining := v_prepaid_available;
  v_deduct_online := LEAST(COALESCE(v_booking.online_amount, 0), v_remaining);
  v_remaining := round(v_remaining - v_deduct_online, 2);
  v_deduct_upi := LEAST(COALESCE(v_booking.upi_amount, 0), v_remaining);
  v_remaining := round(v_remaining - v_deduct_upi, 2);
  v_deduct_card := LEAST(COALESCE(v_booking.card_amount, 0), v_remaining);
  v_remaining := round(v_remaining - v_deduct_card, 2);
  v_deduct_cash := LEAST(COALESCE(v_booking.cash_amount, 0), v_remaining);
  v_remaining := round(v_remaining - v_deduct_cash, 2);
  v_deduct_wallet := LEAST(COALESCE(v_booking.wallet_amount, 0), v_remaining);

  v_new_amount_paid := GREATEST(0, round(v_booking.amount_paid - v_prepaid_available, 2));

  UPDATE public.bookings
     SET customer_id = COALESCE(customer_id, v_owner_customer_id),
         amount_paid = v_new_amount_paid,
         online_amount = GREATEST(0, COALESCE(online_amount, 0) - v_deduct_online),
         upi_amount = GREATEST(0, COALESCE(upi_amount, 0) - v_deduct_upi),
         card_amount = GREATEST(0, COALESCE(card_amount, 0) - v_deduct_card),
         cash_amount = GREATEST(0, COALESCE(cash_amount, 0) - v_deduct_cash),
         wallet_amount = GREATEST(0, COALESCE(wallet_amount, 0) - v_deduct_wallet),
         shared_play_prepaid_surplus_credited = shared_play_prepaid_surplus_credited + v_prepaid_available,
         payment_status = CASE
           WHEN status = 'checked_in' THEN CASE WHEN v_new_amount_paid > 0 THEN 'partial' ELSE 'pending' END
           WHEN v_new_amount_paid >= total_amount - 0.01 THEN 'paid'
           WHEN v_new_amount_paid > 0 THEN 'partial'
           ELSE 'pending'
         END,
         updated_at = NOW()
   WHERE id = p_booking_id;

  RETURN jsonb_build_object(
    'credited_amount', v_prepaid_available,
    'wallet_transaction_id', v_wallet_tx_id,
    'already_credited', false
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.credit_shared_play_prepaid_surplus_to_owner_wallet(UUID, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.credit_shared_play_prepaid_surplus_to_owner_wallet(UUID, TEXT)
  TO service_role;

-- 4. Update wallet_settle_shared_play_participant to support applying unallocated
--    pre-paid online/advance booking credit and optionally crediting any remaining
--    surplus to the booking owner's wallet atomically.
DROP FUNCTION IF EXISTS public.wallet_settle_shared_play_participant(
  UUID, UUID, NUMERIC, NUMERIC, NUMERIC, NUMERIC, BOOLEAN, TIMESTAMPTZ, TEXT
);

CREATE OR REPLACE FUNCTION public.wallet_settle_shared_play_participant(
  p_booking_id UUID,
  p_participant_id UUID,
  p_charge_amount NUMERIC,
  p_cash_amount NUMERIC,
  p_card_amount NUMERIC,
  p_upi_amount NUMERIC,
  p_use_wallet BOOLEAN,
  p_checkout_at TIMESTAMPTZ,
  p_idempotency_key TEXT,
  p_apply_prepaid_credit BOOLEAN DEFAULT FALSE,
  p_credit_surplus_to_owner_wallet BOOLEAN DEFAULT FALSE,
  p_surplus_description TEXT DEFAULT NULL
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
  v_balance_due_before_prepaid NUMERIC(10, 2);
  v_settled_events_total NUMERIC(10, 2) := 0;
  v_prepaid_allocated_total NUMERIC(10, 2) := 0;
  v_prepaid_available NUMERIC(10, 2) := 0;
  v_prepaid_applied NUMERIC(10, 2) := 0;
  v_surplus_result JSONB := NULL;
  v_surplus_credited NUMERIC(10, 2) := 0;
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
      'prepaid_credit_applied', v_existing.prepaid_credit_applied,
      'surplus_credited_to_wallet', 0,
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
  v_balance_due_before_prepaid := round(GREATEST(0, v_charge_amount - v_participant.settled_amount), 2);

  SELECT COALESCE(SUM(paid_amount), 0)::NUMERIC(10, 2)
    INTO v_settled_events_total
    FROM public.shared_play_payment_events
   WHERE booking_id = p_booking_id;

  SELECT COALESCE(SUM(prepaid_credit_applied), 0)::NUMERIC(10, 2)
    INTO v_prepaid_allocated_total
    FROM public.shared_play_participants
   WHERE booking_id = p_booking_id;

  v_prepaid_available := GREATEST(
    0,
    round(v_booking.amount_paid - v_settled_events_total - v_prepaid_allocated_total, 2)
  );

  IF p_apply_prepaid_credit AND v_prepaid_available > 0 THEN
    v_prepaid_applied := LEAST(v_balance_due_before_prepaid, v_prepaid_available);
  ELSE
    v_prepaid_applied := 0;
  END IF;

  v_balance_due := round(GREATEST(0, v_balance_due_before_prepaid - v_prepaid_applied), 2);
  v_external_amount := round(p_cash_amount + p_card_amount + p_upi_amount, 2);

  IF p_use_wallet AND v_balance_due > 0 THEN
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
    cash_amount, card_amount, upi_amount, wallet_amount, paid_amount, prepaid_credit_applied
  ) VALUES (
    p_booking_id, p_participant_id, p_idempotency_key, v_charge_amount,
    p_cash_amount, p_card_amount, p_upi_amount, v_wallet_amount, v_payment_amount, v_prepaid_applied
  );

  UPDATE public.shared_play_participants
    SET settled_amount = settled_amount + v_payment_amount + v_prepaid_applied,
        prepaid_credit_applied = prepaid_credit_applied + v_prepaid_applied,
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

  IF p_credit_surplus_to_owner_wallet AND p_apply_prepaid_credit THEN
    v_surplus_result := public.credit_shared_play_prepaid_surplus_to_owner_wallet(
      p_booking_id,
      p_surplus_description
    );
    v_surplus_credited := COALESCE((v_surplus_result ->> 'credited_amount')::NUMERIC(10, 2), 0);
  END IF;

  RETURN jsonb_build_object(
    'charge_amount', v_charge_amount,
    'paid_amount', v_payment_amount,
    'prepaid_credit_applied', v_prepaid_applied,
    'surplus_credited_to_wallet', v_surplus_credited,
    'wallet_amount', v_wallet_amount,
    'external_amount', v_external_amount,
    'remaining_due', GREATEST(0, round(v_charge_amount - v_participant.settled_amount - v_payment_amount - v_prepaid_applied, 2)),
    'wallet_transaction_id', v_wallet_transaction_id,
    'already_processed', false
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.wallet_settle_shared_play_participant(
  UUID, UUID, NUMERIC, NUMERIC, NUMERIC, NUMERIC, BOOLEAN, TIMESTAMPTZ, TEXT, BOOLEAN, BOOLEAN, TEXT
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.wallet_settle_shared_play_participant(
  UUID, UUID, NUMERIC, NUMERIC, NUMERIC, NUMERIC, BOOLEAN, TIMESTAMPTZ, TEXT, BOOLEAN, BOOLEAN, TEXT
) TO service_role;

NOTIFY pgrst, 'reload schema';
