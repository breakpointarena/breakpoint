-- Store an explicitly selected staff start date instead of inferring it from
-- the time of day. Yesterday entries can be any time yesterday; same-day manual
-- entries retain the six-hour limit. Running stations stay protected by the
-- existing window availability checks.
DROP FUNCTION IF EXISTS public.checkin_walkin_session_on_medium_station_v1(UUID, UUID, TEXT, NUMERIC, INTEGER, INTEGER, NUMERIC, NUMERIC, TIME, NUMERIC, TIME, NUMERIC, UUID);
DROP FUNCTION IF EXISTS public.checkin_walkin_session(UUID, UUID, TEXT, NUMERIC, INTEGER, INTEGER, NUMERIC, NUMERIC, TIME, NUMERIC, TIME, NUMERIC);

CREATE OR REPLACE FUNCTION public.checkin_walkin_session(
  p_booking_id UUID,
  p_device_type_id UUID,
  p_device_type TEXT,
  p_hourly_rate NUMERIC,
  p_player_count INTEGER,
  p_included_players INTEGER,
  p_extra_player_charge NUMERIC,
  -- How long the station is claimed for when nobody has said otherwise.
  p_provisional_hours NUMERIC,
  -- Time of day the customer actually started. NULL means now.
  p_started_clock TIME DEFAULT NULL,
  -- How far back p_started_clock may reach: MAX_BACKDATED_START_HOURS.
  p_max_backdate_hours NUMERIC DEFAULT 6,
  -- Time of day the customer expects to finish. NULL keeps the placeholder.
  p_planned_end TIME DEFAULT NULL,
  -- How long the station may be held from the start: MAX_PLANNED_SESSION_HOURS
  -- in lib/bookings/walkInSession.ts, which ties it to how long a session is
  -- believed to be live. The default here only covers a direct psql call.
  p_max_session_hours NUMERIC DEFAULT 12,
  p_started_date DATE DEFAULT NULL
)
RETURNS TABLE (
  started_at TIMESTAMPTZ,
  device_id UUID,
  station_number TEXT,
  -- When the station is claimed until: the planned end, or the placeholder.
  held_until TIMESTAMPTZ
)
LANGUAGE plpgsql
AS $function$
DECLARE
  v_now TIMESTAMPTZ := NOW();
  -- Named, and deliberately not current_setting('TimeZone'). The database runs
  -- in UTC and 20260815100000 replaced exactly that call here because of it: a
  -- session checked in at 00:07 IST was being filed under the previous day.
  v_zone TEXT := 'Asia/Kolkata';
  v_started TIMESTAMPTZ;
  v_held_until TIMESTAMPTZ;
  v_hours NUMERIC;
  v_start TIME;
  v_date DATE;
  v_end TIME;
  v_assigned RECORD;
BEGIN
  IF p_started_clock IS NULL THEN
    v_started := v_now;
  ELSE
    IF p_started_date IS NOT NULL THEN
      IF p_started_date NOT IN (
        (v_now AT TIME ZONE v_zone)::DATE,
        (v_now AT TIME ZONE v_zone)::DATE - 1
      ) THEN
        RAISE EXCEPTION 'A walk-in start date must be today or yesterday'
          USING ERRCODE = 'check_violation';
      END IF;
      v_started := (p_started_date + p_started_clock) AT TIME ZONE v_zone;
      IF v_started > v_now THEN
        RAISE EXCEPTION 'A walk-in start cannot be in the future'
          USING ERRCODE = 'check_violation';
      END IF;
    ELSE
      -- Legacy callers that only send a clock keep the original inference rule.
      v_started := ((v_now AT TIME ZONE v_zone)::DATE + p_started_clock) AT TIME ZONE v_zone;
      IF v_started > v_now THEN
        v_started := v_started - INTERVAL '1 day';
      END IF;
      IF v_started < v_now - (p_max_backdate_hours || ' hours')::INTERVAL THEN
        RAISE EXCEPTION
          'A walk-in cannot be started more than % hours ago', p_max_backdate_hours
          USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;

  IF p_planned_end IS NULL THEN
    v_held_until := v_started + (p_provisional_hours || ' hours')::INTERVAL;
    v_hours := p_provisional_hours;
  ELSE
    -- Built on the day the session *starts*, not the day it is being typed on,
    -- so a 11:50 PM start planning to finish at 12:30 AM resolves against its
    -- own evening rather than against whatever midnight has done to today.
    v_held_until := ((v_started AT TIME ZONE v_zone)::DATE + p_planned_end) AT TIME ZONE v_zone;

    -- At or before the start means the small hours of the next day - the arena
    -- trades through midnight - which is also what makes a planned end that has
    -- already passed come out about a day long and get refused below.
    IF v_held_until <= v_started THEN
      v_held_until := v_held_until + INTERVAL '1 day';
    END IF;

    IF v_held_until <= v_now THEN
      RAISE EXCEPTION
        'A planned end has to be in the future'
        USING ERRCODE = 'check_violation';
    END IF;

    IF v_held_until > v_started + (p_max_session_hours || ' hours')::INTERVAL THEN
      RAISE EXCEPTION
        'A walk-in cannot be held for more than % hours', p_max_session_hours
        USING ERRCODE = 'check_violation';
    END IF;

    -- Exact, from the two instants. Deriving it in the application would mean
    -- handing down a fraction of an hour and rebuilding the same end from it,
    -- which is how a window ends up at 20:39:59.9.
    v_hours := EXTRACT(EPOCH FROM (v_held_until - v_started)) / 3600.0;
  END IF;

  -- Claim the booking first. Anything not sitting in 'confirmed' and waiting -
  -- already checked in, cancelled, completed, or an advance booking that is not
  -- an open-ended session - matches nothing and gets zero rows back.
  --
  -- `updated_at` stays on the real clock while `checked_in_at` moves: one records
  -- when the row was touched, the other when the customer started playing, and
  -- backdating the first would falsify the audit trail to fix the bill.
  UPDATE public.bookings
  SET status = 'checked_in',
      checked_in_at = v_started,
      -- Only when one was named. NULL here is what makes the placeholder a
      -- placeholder, and it is what the overlap rule keys on.
      walk_in_planned_end = CASE WHEN p_planned_end IS NULL THEN NULL ELSE v_held_until END,
      updated_at = v_now
  WHERE id = p_booking_id
    AND status = 'confirmed'
    AND checked_in_at IS NULL
    AND billed_on_actual_time = true;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  v_start := (v_started AT TIME ZONE v_zone)::TIME;
  v_date := (v_started AT TIME ZONE v_zone)::DATE;
  v_end := (v_held_until AT TIME ZONE v_zone)::TIME;

  -- The block runs from the real start, so a backdated session holds the station
  -- over the time it has already been played on. That is what makes the overlap
  -- test below meaningful: a station somebody else was on during those minutes
  -- is correctly refused rather than double-booked in the past.
  SELECT * INTO v_assigned
  FROM public.assign_device_slot(
    p_booking_id,
    p_device_type_id,
    v_date,
    v_start,
    v_end,
    v_hours,
    p_hourly_rate,
    0,
    p_device_type,
    p_player_count,
    p_included_players,
    p_extra_player_charge,
    0
  );

  -- Floor is full. Undo the check-in so the booking goes back to waiting and the
  -- front desk can try again or move the customer to another device type -
  -- raising would do the same thing but lose the reason.
  IF NOT FOUND THEN
    UPDATE public.bookings
    SET status = 'confirmed',
        checked_in_at = NULL,
        walk_in_planned_end = NULL,
        updated_at = v_now
    WHERE id = p_booking_id;
    RETURN;
  END IF;

  started_at := v_started;
  device_id := v_assigned.device_id;
  station_number := v_assigned.station_number;
  held_until := v_held_until;
  RETURN NEXT;
END;
$function$;

COMMENT ON FUNCTION public.checkin_walkin_session IS 'Starts a walk-in session: claims a station atomically and stamps checked_in_at. Uses the database clock unless p_started_clock gives a time of day to start from, and holds the station for p_provisional_hours unless p_planned_end gives the time the customer expects to finish. Both are resolved against the arena calendar; the start is refused beyond p_max_backdate_hours, the planned end beyond p_max_session_hours or already past. Returns zero rows when the booking is not waiting for check-in, or when no station of that type is free. Prices nothing: the bill is still worked out at checkout from the time actually played.';

REVOKE ALL ON FUNCTION public.checkin_walkin_session(UUID, UUID, TEXT, NUMERIC, INTEGER, INTEGER, NUMERIC, NUMERIC, TIME, NUMERIC, TIME, NUMERIC, DATE) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.checkin_walkin_session(UUID, UUID, TEXT, NUMERIC, INTEGER, INTEGER, NUMERIC, NUMERIC, TIME, NUMERIC, TIME, NUMERIC, DATE) TO service_role;

-- PostgREST caches the signature it saw at boot; without this the new arguments
-- come back as PGRST202 until something else reloads it.
NOTIFY pgrst, 'reload schema';
CREATE OR REPLACE FUNCTION public.checkin_walkin_session_on_medium_station_v1(
  p_booking_id UUID,
  p_device_type_id UUID,
  p_device_type TEXT,
  p_hourly_rate NUMERIC,
  p_player_count INTEGER,
  p_included_players INTEGER,
  p_extra_player_charge NUMERIC,
  p_provisional_hours NUMERIC,
  p_started_clock TIME DEFAULT NULL,
  p_max_backdate_hours NUMERIC DEFAULT 6,
  p_planned_end TIME DEFAULT NULL,
  p_max_session_hours NUMERIC DEFAULT 12,
  p_device_id UUID DEFAULT NULL,
  p_started_date DATE DEFAULT NULL
)
RETURNS TABLE (
  started_at TIMESTAMPTZ,
  device_id UUID,
  station_number TEXT,
  held_until TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_started RECORD;
  v_slot RECORD;
  v_station RECORD;
  v_start_local TIMESTAMP WITHOUT TIME ZONE;
  v_end_local TIMESTAMP WITHOUT TIME ZONE;
BEGIN
  SELECT * INTO v_started
  FROM public.checkin_walkin_session(
    p_booking_id, p_device_type_id, p_device_type, p_hourly_rate,
    p_player_count, p_included_players, p_extra_player_charge,
    p_provisional_hours, p_started_clock, p_max_backdate_hours,
    p_planned_end, p_max_session_hours, p_started_date
  );
  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF p_device_id IS NULL THEN
    started_at := v_started.started_at;
    device_id := v_started.device_id;
    station_number := v_started.station_number;
    held_until := v_started.held_until;
    RETURN NEXT;
    RETURN;
  END IF;

  SELECT s.id AS slot_id, s.device_id AS current_device_id, s.slot_date,
         s.slot_start_time, s.slot_end_time, d.device_type_id
  INTO v_slot
  FROM public.booking_device_slots s
  JOIN public.devices d ON d.id = s.device_id
  WHERE s.booking_id = p_booking_id
  FOR UPDATE OF s;
  IF NOT FOUND OR v_slot.device_type_id <> p_device_type_id THEN
    RAISE EXCEPTION 'The walk-in device type changed before check-in';
  END IF;

  SELECT d.id, d.station_number, d.device_type_id
  INTO v_station
  FROM public.devices d
  WHERE d.id = p_device_id;
  IF NOT FOUND OR v_station.device_type_id <> p_device_type_id THEN
    RAISE EXCEPTION 'Select a table that belongs to this device type';
  END IF;

  v_start_local := v_slot.slot_date + v_slot.slot_start_time;
  v_end_local := v_slot.slot_date + v_slot.slot_end_time
    + CASE WHEN v_slot.slot_end_time <= v_slot.slot_start_time THEN INTERVAL '24 hours' ELSE INTERVAL '0' END;

  IF NOT public.device_station_free_for_window(p_device_id, v_start_local, v_end_local, p_booking_id) THEN
    RAISE EXCEPTION 'That Medium Snooker table is already in use';
  END IF;

  DELETE FROM public.booking_device_slots old_slot
  USING public.bookings old_booking
  WHERE old_slot.booking_id = old_booking.id
    AND old_slot.device_id = p_device_id
    AND old_slot.slot_date = v_slot.slot_date
    AND old_slot.slot_start_time = v_slot.slot_start_time
    AND old_slot.booking_id <> p_booking_id
    AND (
      old_booking.status IN ('cancelled', 'expired', 'completed')
      OR (old_booking.status = 'locked' AND old_booking.lock_expires_at <= NOW())
    );

  UPDATE public.booking_device_slots
  SET device_id = p_device_id,
      device_station_number = v_station.station_number
  WHERE id = v_slot.slot_id;

  started_at := v_started.started_at;
  device_id := v_station.id;
  station_number := v_station.station_number;
  held_until := v_started.held_until;
  RETURN NEXT;
END;
$function$;
REVOKE ALL ON FUNCTION public.checkin_walkin_session_on_medium_station_v1(UUID, UUID, TEXT, NUMERIC, INTEGER, INTEGER, NUMERIC, NUMERIC, TIME, NUMERIC, TIME, NUMERIC, UUID, DATE) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.checkin_walkin_session_on_medium_station_v1(UUID, UUID, TEXT, NUMERIC, INTEGER, INTEGER, NUMERIC, NUMERIC, TIME, NUMERIC, TIME, NUMERIC, UUID, DATE) TO service_role;
NOTIFY pgrst, 'reload schema';
