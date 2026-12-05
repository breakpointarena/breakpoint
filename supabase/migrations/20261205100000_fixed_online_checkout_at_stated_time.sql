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
  v_final_hours NUMERIC;
  v_extension_hours NUMERIC;
  v_extra_players INTEGER;
  v_ext_device NUMERIC;
  v_ext_players NUMERIC;
  v_extension NUMERIC;
  v_existing_extension NUMERIC;
  v_total NUMERIC;
  v_device_subtotal NUMERIC;
BEGIN
  SELECT b.id, b.status, b.checked_in_at, b.total_amount, b.device_subtotal, b.amount_paid,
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
    AND b.booking_source = 'online'
    AND b.billed_on_actual_time = false
    AND b.shared_play_enabled = false
    AND (SELECT count(*) FROM public.booking_device_slots WHERE booking_id = b.id) = 1
  FOR UPDATE OF b, s;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'This is not a checked-in fixed online booking' USING ERRCODE = 'check_violation';
  END IF;

  v_start := v_row.checked_in_at;
  IF v_end <= v_start THEN
    RAISE EXCEPTION 'Checkout must be after check-in' USING ERRCODE = 'check_violation';
  END IF;

  v_base_start := (v_row.slot_date + v_row.slot_start_time) AT TIME ZONE v_zone;
  v_base_end := (v_row.slot_date + v_row.booked_end) AT TIME ZONE v_zone;
  IF v_row.booked_end <= v_row.slot_start_time THEN
    v_base_end := v_base_end + INTERVAL '1 day';
  END IF;

  v_base_hours := COALESCE(v_row.booked_hours, EXTRACT(EPOCH FROM (v_base_end - v_base_start)) / 3600.0);
  v_final_hours := GREATEST(v_base_hours, EXTRACT(EPOCH FROM (v_end - v_base_start)) / 3600.0);
  v_extension_hours := GREATEST(0, v_final_hours - v_base_hours);
  v_extra_players := GREATEST(0, COALESCE(v_row.player_count, 1) - COALESCE(v_row.included_players, 1));
  v_ext_device := ROUND(COALESCE(v_row.hourly_rate, 0) * v_extension_hours);
  v_ext_players := v_extra_players * ROUND(COALESCE(v_row.extra_player_charge, 0) * v_extension_hours);
  v_extension := v_ext_device + v_ext_players;

  v_existing_extension :=
    (COALESCE(v_row.slot_total, 0) - COALESCE(v_row.booked_total, 0))
    + (COALESCE(v_row.extra_players_total, 0) - COALESCE(v_row.booked_extra_players_total, 0));
  v_total := GREATEST(0, COALESCE(v_row.total_amount, 0) - v_existing_extension + v_extension);
  v_device_subtotal := GREATEST(0, COALESCE(v_row.device_subtotal, 0) - v_existing_extension + v_extension);

  UPDATE public.booking_device_slots
  SET booked_slot_end_time = COALESCE(booked_slot_end_time, slot_end_time),
      booked_duration_hours = COALESCE(booked_duration_hours, duration_hours),
      booked_slot_total = COALESCE(booked_slot_total, slot_total),
      booked_extra_players_total = COALESCE(booked_extra_players_total, extra_players_total),
      slot_end_time = (v_end AT TIME ZONE v_zone)::TIME,
      duration_hours = ROUND(v_final_hours, 2),
      slot_total = COALESCE(v_row.booked_total, 0) + v_ext_device,
      extra_players_total = COALESCE(v_row.booked_extra_players_total, 0) + v_ext_players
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

GRANT EXECUTE ON FUNCTION public.checkout_online_booking_at_time(UUID, TIMESTAMPTZ) TO service_role;
NOTIFY pgrst, 'reload schema';
