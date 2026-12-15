-- Allow staff to move a confirmed advance/fixed booking to a different
-- date/time slot (and automatically or explicitly assign an available station
-- of the same device type under the slot availability lock).

CREATE OR REPLACE FUNCTION public.move_advance_booking_slot_v1(
  p_booking_id UUID,
  p_slot_date DATE,
  p_slot_start_time TIME,
  p_device_id UUID DEFAULT NULL
)
RETURNS TABLE (
  slot_date DATE,
  slot_start_time TIME,
  slot_end_time TIME,
  device_id UUID,
  station_number TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_booking public.bookings%ROWTYPE;
  v_slot public.booking_device_slots%ROWTYPE;
  v_current_device public.devices%ROWTYPE;
  v_target_device public.devices%ROWTYPE;
  v_type public.device_types%ROWTYPE;
  v_duration INTERVAL;
  v_new_start TIMESTAMP WITHOUT TIME ZONE;
  v_new_end TIMESTAMP WITHOUT TIME ZONE;
  v_new_end_time TIME;
BEGIN
  IF p_slot_date IS NULL OR p_slot_start_time IS NULL THEN
    RAISE EXCEPTION 'Choose a valid date and start time';
  END IF;

  SELECT * INTO v_booking
  FROM public.bookings
  WHERE id = p_booking_id
  FOR UPDATE;

  IF NOT FOUND
     OR v_booking.status <> 'confirmed'
     OR v_booking.completed_at IS NOT NULL
     OR v_booking.billed_on_actual_time IS TRUE THEN
    RAISE EXCEPTION 'Only an upcoming confirmed advance booking can be moved';
  END IF;

  SELECT * INTO v_slot
  FROM public.booking_device_slots
  WHERE booking_id = p_booking_id
  FOR UPDATE;

  IF NOT FOUND OR (SELECT count(*) FROM public.booking_device_slots WHERE booking_id = p_booking_id) <> 1 THEN
    RAISE EXCEPTION 'This booking must have exactly one device slot';
  END IF;

  SELECT * INTO v_current_device
  FROM public.devices
  WHERE id = v_slot.device_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Current station could not be found';
  END IF;

  SELECT * INTO v_type
  FROM public.device_types
  WHERE id = v_current_device.device_type_id;

  IF v_slot.slot_date = p_slot_date
     AND v_slot.slot_start_time = p_slot_start_time
     AND (p_device_id IS NULL OR p_device_id = v_slot.device_id) THEN
    slot_date := v_slot.slot_date;
    slot_start_time := v_slot.slot_start_time;
    slot_end_time := v_slot.slot_end_time;
    device_id := v_current_device.id;
    station_number := v_current_device.station_number;
    RETURN NEXT;
    RETURN;
  END IF;

  v_duration := v_slot.slot_end_time - v_slot.slot_start_time;
  IF v_duration <= INTERVAL '0' THEN
    v_duration := v_duration + INTERVAL '24 hours';
  END IF;

  v_new_start := p_slot_date + p_slot_start_time;
  v_new_end := v_new_start + v_duration;
  v_new_end_time := v_new_end::TIME;

  PERFORM pg_advisory_xact_lock(
    hashtext(v_current_device.device_type_id::TEXT || ':' || p_slot_date::TEXT)
  );
  IF v_new_end::DATE <> p_slot_date THEN
    PERFORM pg_advisory_xact_lock(
      hashtext(v_current_device.device_type_id::TEXT || ':' || (v_new_end::DATE)::TEXT)
    );
  END IF;

  IF p_device_id IS NOT NULL THEN
    SELECT * INTO v_target_device
    FROM public.devices
    WHERE id = p_device_id
      AND status = 'available';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Selected station is not available';
    END IF;
    IF v_target_device.device_type_id <> v_current_device.device_type_id THEN
      RAISE EXCEPTION 'Choose a station of the same device type';
    END IF;
    IF NOT public.device_station_free_for_window(v_target_device.id, v_new_start, v_new_end, p_booking_id) THEN
      RAISE EXCEPTION 'That station is already booked or in use for that time slot';
    END IF;
  ELSE
    IF v_current_device.status = 'available'
       AND public.device_station_free_for_window(v_current_device.id, v_new_start, v_new_end, p_booking_id) THEN
      v_target_device := v_current_device;
    ELSE
      SELECT d.* INTO v_target_device
      FROM public.devices d
      WHERE d.device_type_id = v_current_device.device_type_id
        AND d.status = 'available'
        AND public.device_station_free_for_window(d.id, v_new_start, v_new_end, p_booking_id)
      ORDER BY d.station_number ASC
      LIMIT 1;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'No % station is available for that time slot', COALESCE(v_type.display_name, v_slot.device_type);
      END IF;
    END IF;
  END IF;

  DELETE FROM public.booking_device_slots old_slot
  USING public.bookings old_booking
  WHERE old_slot.booking_id = old_booking.id
    AND old_slot.device_id = v_target_device.id
    AND old_slot.slot_date = p_slot_date
    AND old_slot.slot_start_time = p_slot_start_time
    AND old_slot.booking_id <> p_booking_id
    AND (
      old_booking.status IN ('cancelled', 'expired', 'completed')
      OR (old_booking.status = 'locked' AND old_booking.lock_expires_at <= NOW())
    );

  UPDATE public.booking_device_slots
  SET slot_date = p_slot_date,
      slot_start_time = p_slot_start_time,
      slot_end_time = v_new_end_time,
      booked_slot_end_time = CASE WHEN booked_slot_end_time IS NOT NULL THEN v_new_end_time ELSE NULL END,
      device_id = v_target_device.id,
      device_station_number = v_target_device.station_number
  WHERE id = v_slot.id;

  UPDATE public.bookings
  SET walk_in_preferred_device_id = CASE
        WHEN walk_in_preferred_device_id IS NOT NULL THEN v_target_device.id
        ELSE walk_in_preferred_device_id
      END,
      updated_at = NOW()
  WHERE id = p_booking_id;

  slot_date := p_slot_date;
  slot_start_time := p_slot_start_time;
  slot_end_time := v_new_end_time;
  device_id := v_target_device.id;
  station_number := v_target_device.station_number;
  RETURN NEXT;
END;
$function$;

REVOKE ALL ON FUNCTION public.move_advance_booking_slot_v1(UUID, DATE, TIME, UUID)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.move_advance_booking_slot_v1(UUID, DATE, TIME, UUID)
  TO service_role;

NOTIFY pgrst, 'reload schema';
