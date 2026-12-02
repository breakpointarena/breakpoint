-- Allow staff to correct shared-play sit-in and sit-out times without a
-- six-hour backdate ceiling. Keep the existing ordering validation for sit-out.
DO $migration$
DECLARE
  v_function_oid OID :=
    'public.set_shared_play_participants(uuid, boolean, text[], text[], time without time zone, time without time zone)'::regprocedure::oid;
  v_definition TEXT;
  v_updated_definition TEXT;
BEGIN
  v_definition := pg_get_functiondef(v_function_oid);
  v_updated_definition := regexp_replace(
    v_definition,
    $pattern$v_manual_started_at := \(\(\(v_now AT TIME ZONE v_zone\)::DATE \+ p_sit_in_clock\) AT TIME ZONE v_zone\);$pattern$,
    'v_manual_started_at := (((v_booking.checked_in_at AT TIME ZONE v_zone)::DATE + p_sit_in_clock) AT TIME ZONE v_zone);',
    'g'
  );
  v_updated_definition := regexp_replace(
    v_updated_definition,
    $pattern$IF v_manual_started_at > v_now THEN[[:space:]]*v_manual_started_at := v_manual_started_at - INTERVAL '1 day';[[:space:]]*END IF;$pattern$,
    $rollover$
    IF v_manual_started_at < v_booking.checked_in_at THEN
      v_manual_started_at := v_manual_started_at + INTERVAL '1 day';
    END IF;
    $rollover$,
    'g'
  );
  v_updated_definition := regexp_replace(
    v_updated_definition,
    $pattern$IF v_now - v_manual_started_at > INTERVAL '6 hours' THEN[[:space:]]*RAISE EXCEPTION 'A sit-in time must be within the last 6 hours\. Check the AM/PM\.';[[:space:]]*END IF;$pattern$,
    '',
    'g'
  );
  v_updated_definition := regexp_replace(
    v_updated_definition,
    $pattern$IF v_now - v_manual_ended_at > INTERVAL '6 hours' THEN[[:space:]]*RAISE EXCEPTION 'A sit-out time must be within the last 6 hours\. Check the AM/PM\.';[[:space:]]*END IF;$pattern$,
    '',
    'g'
  );

  IF v_updated_definition = v_definition
     OR position('within the last 6 hours' IN v_updated_definition) > 0
     OR position('v_booking.checked_in_at AT TIME ZONE v_zone)::DATE + p_sit_in_clock' IN v_updated_definition) = 0
     OR position('IF v_manual_started_at < v_booking.checked_in_at THEN' IN v_updated_definition) = 0 THEN
    RAISE EXCEPTION 'Could not update Shared Play manual time handling';
  END IF;

  EXECUTE v_updated_definition;
END;
$migration$;

NOTIFY pgrst, 'reload schema';
