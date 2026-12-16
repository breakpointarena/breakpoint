-- Allow admin check-in station assignment for all device types (not only medium_snooker and ps5).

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

NOTIFY pgrst, 'reload schema';
