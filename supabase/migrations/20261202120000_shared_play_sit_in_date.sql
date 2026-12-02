-- Let staff choose the calendar date for a shared-play sit-in. Keep the old
-- clock-only behavior for callers that omit the new optional date argument.
DO $migration$
DECLARE
  v_old_oid OID :=
    'public.set_shared_play_participants(uuid, boolean, text[], text[], time without time zone, time without time zone)'::regprocedure::oid;
  v_definition TEXT;
  v_updated_definition TEXT;
BEGIN
  v_definition := pg_get_functiondef(v_old_oid);
  v_updated_definition := regexp_replace(
    v_definition,
    'p_sit_out_clock[[:space:]]+time without time zone[[:space:]]+DEFAULT[[:space:]]+NULL(::time without time zone)?',
    'p_sit_out_clock time without time zone DEFAULT NULL, p_sit_in_date date DEFAULT NULL',
    'i'
  );
  v_updated_definition := regexp_replace(
    v_updated_definition,
    $pattern$v_manual_started_at := \(\(\(v_booking.checked_in_at AT TIME ZONE v_zone\)::DATE \+ p_sit_in_clock\) AT TIME ZONE v_zone\);$pattern$,
    'v_manual_started_at := ((COALESCE(p_sit_in_date, (v_booking.checked_in_at AT TIME ZONE v_zone)::DATE) + p_sit_in_clock) AT TIME ZONE v_zone);',
    'g'
  );
  v_updated_definition := regexp_replace(
    v_updated_definition,
    $pattern$IF v_manual_started_at < v_booking.checked_in_at THEN[[:space:]]*v_manual_started_at := v_manual_started_at \+ INTERVAL '1 day';[[:space:]]*END IF;$pattern$,
    $replacement$
    IF p_sit_in_date IS NULL AND v_manual_started_at < v_booking.checked_in_at THEN
      v_manual_started_at := v_manual_started_at + INTERVAL '1 day';
    END IF;
    IF v_manual_started_at < v_booking.checked_in_at THEN
      RAISE EXCEPTION 'Sit-in time cannot be before booking check-in';
    END IF;
    IF v_manual_started_at > v_now THEN
      RAISE EXCEPTION 'Sit-in time cannot be in the future';
    END IF;
$replacement$,
    'g'
  );

  IF position('p_sit_in_date date DEFAULT NULL' IN v_updated_definition) = 0
     OR position('COALESCE(p_sit_in_date' IN v_updated_definition) = 0
     OR position('IF p_sit_in_date IS NULL AND v_manual_started_at < v_booking.checked_in_at THEN' IN v_updated_definition) = 0
     OR position('IF v_manual_started_at > v_now THEN' IN v_updated_definition) = 0 THEN
    RAISE EXCEPTION 'Could not add the Shared Play sit-in date argument';
  END IF;

  EXECUTE 'DROP FUNCTION public.set_shared_play_participants(uuid, boolean, text[], text[], time without time zone, time without time zone)';
  EXECUTE v_updated_definition;
END;
$migration$;

REVOKE ALL ON FUNCTION public.set_shared_play_participants(UUID, BOOLEAN, TEXT[], TEXT[], TIME, TIME, DATE) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_shared_play_participants(UUID, BOOLEAN, TEXT[], TEXT[], TIME, TIME, DATE) TO service_role;

NOTIFY pgrst, 'reload schema';
