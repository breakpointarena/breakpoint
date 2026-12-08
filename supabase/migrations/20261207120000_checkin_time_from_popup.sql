-- Allow admin check-in popup to confirm or adjust the actual check-in time,
-- and calculate fixed-booking play time and any overtime from checked_in_at.

DROP FUNCTION IF EXISTS public.checkin_booking_on_medium_station_v1(UUID, UUID);

CREATE OR REPLACE FUNCTION public.checkin_booking_on_medium_station_v1(
  p_booking_id UUID,
  p_device_id UUID,
  p_checked_in_at TIMESTAMPTZ DEFAULT NULL
)
RETURNS TABLE (station_number TEXT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_booking RECORD;
  v_station RECORD;
  v_start TIMESTAMP WITHOUT TIME ZONE;
  v_end TIMESTAMP WITHOUT TIME ZONE;
  v_checkin TIMESTAMPTZ := COALESCE(p_checked_in_at, NOW());
BEGIN
  SELECT b.status, b.checked_in_at, s.id AS slot_id, s.device_id AS current_device_id,
         s.slot_date, s.slot_start_time, s.slot_end_time, current_device.device_type_id
  INTO v_booking
  FROM public.bookings b
  JOIN public.booking_device_slots s ON s.booking_id = b.id
  JOIN public.devices current_device ON current_device.id = s.device_id
  WHERE b.id = p_booking_id
  ORDER BY s.created_at
  LIMIT 1
  FOR UPDATE OF b, s;

  IF NOT FOUND OR v_booking.status <> 'confirmed' OR v_booking.checked_in_at IS NOT NULL THEN
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.device_types t
    WHERE t.id = v_booking.device_type_id AND t.name IN ('medium_snooker', 'ps5')
  ) THEN
    RAISE EXCEPTION 'Only Medium Snooker and PS5 bookings can be assigned here';
  END IF;

  SELECT d.id, d.station_number, d.device_type_id
  INTO v_station
  FROM public.devices d
  WHERE d.id = p_device_id;
  IF NOT FOUND OR v_station.device_type_id <> v_booking.device_type_id THEN
    RAISE EXCEPTION 'Select a station that belongs to this device type';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtext(v_booking.device_type_id::TEXT || ':' || v_booking.slot_date::TEXT)
  );

  v_start := v_booking.slot_date + v_booking.slot_start_time;
  v_end := v_booking.slot_date + v_booking.slot_end_time
    + CASE WHEN v_booking.slot_end_time <= v_booking.slot_start_time THEN INTERVAL '24 hours' ELSE INTERVAL '0' END;

  IF NOT public.device_station_free_for_window(p_device_id, v_start, v_end, p_booking_id) THEN
    RAISE EXCEPTION 'That station is already booked for this time';
  END IF;

  DELETE FROM public.booking_device_slots old_slot
  USING public.bookings old_booking
  WHERE old_slot.booking_id = old_booking.id
    AND old_slot.device_id = p_device_id
    AND old_slot.slot_date = v_booking.slot_date
    AND old_slot.slot_start_time = v_booking.slot_start_time
    AND old_slot.booking_id <> p_booking_id
    AND (
      old_booking.status IN ('cancelled', 'expired', 'completed')
      OR (old_booking.status = 'locked' AND old_booking.lock_expires_at <= NOW())
    );

  UPDATE public.booking_device_slots
  SET device_id = p_device_id,
      device_station_number = v_station.station_number
  WHERE id = v_booking.slot_id;

  UPDATE public.bookings
  SET status = 'checked_in',
      checked_in_at = v_checkin,
      updated_at = NOW()
  WHERE id = p_booking_id AND status = 'confirmed' AND checked_in_at IS NULL;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  station_number := v_station.station_number;
  RETURN NEXT;
END;
$function$;

REVOKE ALL ON FUNCTION public.checkin_booking_on_medium_station_v1(UUID, UUID, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.checkin_booking_on_medium_station_v1(UUID, UUID, TIMESTAMPTZ) TO service_role;

CREATE OR REPLACE FUNCTION public.set_online_booking_expected_finish(
  p_booking_id UUID,
  p_expected_end TIME
)
RETURNS TABLE (expected_end TIMESTAMPTZ, station_number TEXT)
LANGUAGE plpgsql
AS $function$
DECLARE
  v_zone TEXT := 'Asia/Kolkata';
  v_now TIMESTAMPTZ := NOW();
  v_booking RECORD;
  v_base_start TIMESTAMPTZ;
  v_play_start TIMESTAMPTZ;
  v_base_end TIMESTAMPTZ;
  v_new_end TIMESTAMPTZ;
  v_new_duration NUMERIC;
  v_extension_hours NUMERIC;
  v_extra_players INTEGER;
  v_ext_device NUMERIC;
  v_ext_players NUMERIC;
  v_existing_extension NUMERIC;
  v_delta NUMERIC;
  v_new_device_subtotal NUMERIC;
  v_new_total NUMERIC;
BEGIN
  SELECT b.id, b.status, b.checked_in_at, b.booking_source, b.billed_on_actual_time,
         b.total_amount, b.device_subtotal, b.amount_paid, b.payment_status,
         s.id AS slot_id, s.device_id, s.slot_date, s.slot_start_time,
         s.slot_end_time, s.duration_hours, s.hourly_rate, s.player_count,
         s.included_players, s.extra_player_charge, s.slot_total, s.extra_players_total,
         COALESCE(s.booked_slot_end_time, s.slot_end_time) AS booked_slot_end_time,
         COALESCE(s.booked_duration_hours, s.duration_hours) AS booked_duration_hours,
         COALESCE(s.booked_slot_total, s.slot_total) AS booked_slot_total,
         COALESCE(s.booked_extra_players_total, s.extra_players_total) AS booked_extra_players_total
  INTO v_booking
  FROM public.bookings b
  JOIN public.booking_device_slots s ON s.booking_id = b.id
  WHERE b.id = p_booking_id
    AND b.status = 'checked_in'
    AND b.billed_on_actual_time = false
    AND b.shared_play_enabled = false
    AND (SELECT count(*) FROM public.booking_device_slots WHERE booking_id = b.id) = 1
  FOR UPDATE OF b, s;

  IF NOT FOUND THEN RETURN; END IF;

  v_base_start := (v_booking.slot_date + v_booking.slot_start_time) AT TIME ZONE v_zone;
  v_play_start := COALESCE(v_booking.checked_in_at, v_base_start);
  v_base_end := (v_booking.slot_date + v_booking.booked_slot_end_time) AT TIME ZONE v_zone;
  IF v_booking.booked_slot_end_time <= v_booking.slot_start_time THEN
    v_base_end := v_base_end + INTERVAL '1 day';
  END IF;

  v_new_end := ((v_play_start AT TIME ZONE v_zone)::DATE + p_expected_end) AT TIME ZONE v_zone;
  IF v_new_end <= v_play_start THEN
    v_new_end := v_new_end + INTERVAL '1 day';
  END IF;
  IF v_new_end <= v_now THEN
    RAISE EXCEPTION 'Expected finish must be in the future' USING ERRCODE = 'check_violation';
  END IF;
  IF v_new_end > v_play_start + INTERVAL '12 hours' THEN
    RAISE EXCEPTION 'Expected finish can be at most 12 hours after check-in' USING ERRCODE = 'check_violation';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtext((SELECT d.device_type_id::TEXT FROM public.devices d WHERE d.id = v_booking.device_id)
      || ':' || v_booking.slot_date::TEXT)
  );

  v_new_duration := GREATEST(
    v_booking.booked_duration_hours,
    EXTRACT(EPOCH FROM (v_new_end - v_play_start)) / 3600.0
  );
  IF EXISTS (
    SELECT 1 FROM public.booking_device_slots other_slot
    JOIN public.bookings other_booking ON other_booking.id = other_slot.booking_id
    WHERE other_slot.device_id = v_booking.device_id
      AND other_slot.booking_id <> p_booking_id
      AND other_booking.status IN ('locked', 'confirmed', 'checked_in')
      AND (other_booking.status <> 'locked' OR other_booking.lock_expires_at > v_now)
      AND other_slot.slot_date BETWEEN v_booking.slot_date - 1 AND v_booking.slot_date + 1
      AND tsrange(
        (other_slot.slot_date + other_slot.slot_start_time)::TIMESTAMP,
        (other_slot.slot_date + other_slot.slot_start_time)::TIMESTAMP +
          CASE WHEN other_slot.slot_end_time > other_slot.slot_start_time
            THEN other_slot.slot_end_time - other_slot.slot_start_time
            ELSE (other_slot.slot_end_time - other_slot.slot_start_time) + INTERVAL '24 hours'
          END, '[)'
      ) && tsrange(
        (LEAST(v_base_start, v_play_start) AT TIME ZONE v_zone),
        (GREATEST(v_base_end, v_new_end) AT TIME ZONE v_zone), '[)'
      )
  ) THEN
    RAISE EXCEPTION 'That station is booked before the new finish time' USING ERRCODE = 'exclusion_violation';
  END IF;

  v_extension_hours := GREATEST(0, v_new_duration - v_booking.booked_duration_hours);
  v_extra_players := GREATEST(0, COALESCE(v_booking.player_count, 1) - COALESCE(v_booking.included_players, 1));
  v_ext_device := ROUND(COALESCE(v_booking.hourly_rate, 0) * v_extension_hours);
  v_ext_players := v_extra_players * ROUND(COALESCE(v_booking.extra_player_charge, 0) * v_extension_hours);
  v_existing_extension :=
    (COALESCE(v_booking.slot_total, 0) - COALESCE(v_booking.booked_slot_total, 0))
    + (COALESCE(v_booking.extra_players_total, 0) - COALESCE(v_booking.booked_extra_players_total, 0));
  v_delta := (v_ext_device + v_ext_players) - v_existing_extension;
  v_new_device_subtotal := GREATEST(0, COALESCE(v_booking.device_subtotal, 0) + v_delta);
  v_new_total := GREATEST(0, COALESCE(v_booking.total_amount, 0) + v_delta);

  UPDATE public.booking_device_slots
  SET booked_slot_end_time = COALESCE(booked_slot_end_time, slot_end_time),
      booked_duration_hours = COALESCE(booked_duration_hours, duration_hours),
      booked_slot_total = COALESCE(booked_slot_total, slot_total),
      booked_extra_players_total = COALESCE(booked_extra_players_total, extra_players_total),
      slot_end_time = (v_new_end AT TIME ZONE v_zone)::TIME,
      duration_hours = ROUND(v_new_duration, 2),
      slot_total = COALESCE(v_booking.booked_slot_total, 0) + v_ext_device,
      extra_players_total = COALESCE(v_booking.booked_extra_players_total, 0) + v_ext_players
  WHERE id = v_booking.slot_id;

  UPDATE public.bookings
  SET walk_in_planned_end = v_new_end,
      device_subtotal = v_new_device_subtotal,
      total_amount = v_new_total,
      payment_status = CASE
        WHEN COALESCE(v_booking.amount_paid, 0) >= v_new_total THEN 'paid'
        WHEN COALESCE(v_booking.amount_paid, 0) > 0 THEN 'partial'
        ELSE 'pending'
      END,
      updated_at = v_now
  WHERE id = p_booking_id;

  expected_end := v_new_end;
  station_number := (SELECT d.station_number FROM public.devices d WHERE d.id = v_booking.device_id);
  RETURN NEXT;
END;
$function$;

CREATE OR REPLACE FUNCTION public.checkout_online_booking_at_time(
  p_booking_id UUID,
  p_completed_at TIMESTAMPTZ DEFAULT NULL
)
RETURNS TABLE (completed_at TIMESTAMPTZ, total_amount NUMERIC, extension_amount NUMERIC)
LANGUAGE plpgsql
AS $function$
DECLARE
  v_now TIMESTAMPTZ := NOW();
  v_end TIMESTAMPTZ := COALESCE(p_completed_at, NOW());
  v_zone TEXT := 'Asia/Kolkata';
  v_row RECORD;
  v_start TIMESTAMPTZ;
  v_base_start TIMESTAMPTZ;
  v_base_end TIMESTAMPTZ;
  v_base_hours NUMERIC;
  v_actual_hours NUMERIC;
  v_final_hours NUMERIC;
  v_extension_hours NUMERIC;
  v_extra_players INTEGER;
  v_ext_device NUMERIC;
  v_ext_players NUMERIC;
  v_slot_total NUMERIC;
  v_extra_total NUMERIC;
  v_extension NUMERIC;
  v_existing_device NUMERIC;
  v_delta NUMERIC;
  v_total NUMERIC;
  v_device_subtotal NUMERIC;
BEGIN
  SELECT b.id, b.status, b.booking_source, b.checked_in_at, b.total_amount, b.device_subtotal, b.amount_paid,
         s.id AS slot_id, s.slot_date, s.slot_start_time, s.slot_end_time, s.hourly_rate,
         s.player_count, s.included_players, s.extra_player_charge, s.duration_hours,
         s.slot_total, s.extra_players_total,
         COALESCE(s.booked_slot_end_time, s.slot_end_time) AS booked_end,
         COALESCE(s.booked_duration_hours, s.duration_hours) AS booked_hours,
         COALESCE(s.booked_slot_total, s.slot_total) AS booked_total,
         COALESCE(s.booked_extra_players_total, s.extra_players_total) AS booked_extra_players_total
  INTO v_row
  FROM public.bookings b
  JOIN public.booking_device_slots s ON s.booking_id = b.id
  WHERE b.id = p_booking_id
    AND b.status = 'checked_in'
    AND b.billed_on_actual_time = false
    AND b.shared_play_enabled = false
    AND (SELECT count(*) FROM public.booking_device_slots WHERE booking_id = b.id) = 1
  FOR UPDATE OF b, s;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'This is not a checked-in fixed booking' USING ERRCODE = 'check_violation';
  END IF;

  v_base_start := (v_row.slot_date + v_row.slot_start_time) AT TIME ZONE v_zone;
  v_start := COALESCE(v_row.checked_in_at, v_base_start);
  IF v_end <= v_start THEN
    RAISE EXCEPTION 'Checkout must be after check-in' USING ERRCODE = 'check_violation';
  END IF;

  v_base_end := (v_row.slot_date + v_row.booked_end) AT TIME ZONE v_zone;
  IF v_row.booked_end <= v_row.slot_start_time THEN
    v_base_end := v_base_end + INTERVAL '1 day';
  END IF;

  v_base_hours := COALESCE(v_row.booked_hours, EXTRACT(EPOCH FROM (v_base_end - v_base_start)) / 3600.0);
  v_actual_hours := GREATEST(1.0 / 60.0, EXTRACT(EPOCH FROM (v_end - v_start)) / 3600.0);
  v_extra_players := GREATEST(0, COALESCE(v_row.player_count, 1) - COALESCE(v_row.included_players, 1));

  IF COALESCE(v_row.amount_paid, 0) > 0 OR v_row.booking_source = 'online' THEN
    -- Paid online or deposit already collected: keep booked minimum and add any overtime.
    v_final_hours := GREATEST(v_base_hours, v_actual_hours);
    v_extension_hours := GREATEST(0, v_final_hours - v_base_hours);
    v_ext_device := ROUND(COALESCE(v_row.hourly_rate, 0) * v_extension_hours);
    v_ext_players := v_extra_players * ROUND(COALESCE(v_row.extra_player_charge, 0) * v_extension_hours);
    v_slot_total := COALESCE(v_row.booked_total, 0) + v_ext_device;
    v_extra_total := COALESCE(v_row.booked_extra_players_total, 0) + v_ext_players;
    v_extension := v_ext_device + v_ext_players;
  ELSE
    -- Unpaid booking: calculate device total strictly from actual played window (check-in to checkout).
    v_final_hours := v_actual_hours;
    v_slot_total := ROUND(COALESCE(v_row.hourly_rate, 0) * v_final_hours);
    v_extra_total := v_extra_players * ROUND(COALESCE(v_row.extra_player_charge, 0) * v_final_hours);
    v_extension := GREATEST(0, (v_slot_total + v_extra_total) - (COALESCE(v_row.booked_total, 0) + COALESCE(v_row.booked_extra_players_total, 0)));
  END IF;

  v_existing_device := COALESCE(v_row.slot_total, 0) + COALESCE(v_row.extra_players_total, 0);
  v_delta := (v_slot_total + v_extra_total) - v_existing_device;
  v_total := GREATEST(0, COALESCE(v_row.total_amount, 0) + v_delta);
  v_device_subtotal := GREATEST(0, COALESCE(v_row.device_subtotal, 0) + v_delta);

  UPDATE public.booking_device_slots
  SET booked_slot_end_time = COALESCE(booked_slot_end_time, slot_end_time),
      booked_duration_hours = COALESCE(booked_duration_hours, duration_hours),
      booked_slot_total = COALESCE(booked_slot_total, slot_total),
      booked_extra_players_total = COALESCE(booked_extra_players_total, extra_players_total),
      slot_end_time = (v_end AT TIME ZONE v_zone)::TIME,
      duration_hours = ROUND(v_final_hours, 2),
      slot_total = v_slot_total,
      extra_players_total = v_extra_total
  WHERE id = v_row.slot_id;

  UPDATE public.bookings
  SET status = 'completed',
      completed_at = v_end,
      completed_at_is_stated = (p_completed_at IS NOT NULL),
      walk_in_planned_end = NULL,
      total_amount = v_total,
      device_subtotal = v_device_subtotal,
      payment_status = CASE
        WHEN COALESCE(v_row.amount_paid, 0) >= v_total THEN 'paid'
        WHEN COALESCE(v_row.amount_paid, 0) > 0 THEN 'partial'
        ELSE 'pending'
      END,
      updated_at = v_now
  WHERE id = v_row.id;

  completed_at := v_end;
  total_amount := v_total;
  extension_amount := v_extension;
  RETURN NEXT;
END;
$function$;

NOTIFY pgrst, 'reload schema';
