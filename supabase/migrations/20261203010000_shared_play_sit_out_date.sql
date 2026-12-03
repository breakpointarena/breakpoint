-- Let staff record a sit-out on the calendar date the participant actually stopped.
-- Without an explicit date the clock-only entry was always anchored to today,
-- even when the open play period began yesterday.
DO $migration$
DECLARE
  v_old_oid OID :=
    'public.set_shared_play_participants(uuid, boolean, text[], text[], time without time zone, time without time zone, date)'::regprocedure::oid;
  v_definition TEXT;
  v_updated_definition TEXT;
BEGIN
  v_definition := pg_get_functiondef(v_old_oid);
  v_updated_definition := replace(
    v_definition,
    'p_sit_in_date date DEFAULT NULL',
    'p_sit_in_date date DEFAULT NULL, p_sit_out_date date DEFAULT NULL'
  );
  v_updated_definition := replace(
    v_updated_definition,
    'v_manual_ended_at := (((v_now AT TIME ZONE v_zone)::DATE + p_sit_out_clock) AT TIME ZONE v_zone);',
    'v_manual_ended_at := ((COALESCE(p_sit_out_date, (v_now AT TIME ZONE v_zone)::DATE) + p_sit_out_clock) AT TIME ZONE v_zone);'
  );
  v_updated_definition := regexp_replace(
    v_updated_definition,
    $pattern$IF v_manual_ended_at > v_now THEN[[:space:]]*v_manual_ended_at := v_manual_ended_at - INTERVAL '1 day';[[:space:]]*END IF;$pattern$,
    $replacement$IF p_sit_out_date IS NULL AND v_manual_ended_at > v_now THEN
      v_manual_ended_at := v_manual_ended_at - INTERVAL '1 day';
    END IF;
    IF p_sit_out_date IS NOT NULL AND v_manual_ended_at > v_now THEN
      RAISE EXCEPTION 'Sit-out time cannot be in the future';
    END IF;$replacement$,
    'g'
  );

  IF position('p_sit_out_date date DEFAULT NULL' IN v_updated_definition) = 0
     OR position('COALESCE(p_sit_out_date' IN v_updated_definition) = 0
     OR position('IF p_sit_out_date IS NULL AND v_manual_ended_at > v_now THEN' IN v_updated_definition) = 0
     OR position('IF p_sit_out_date IS NOT NULL AND v_manual_ended_at > v_now THEN' IN v_updated_definition) = 0 THEN
    RAISE EXCEPTION 'Could not add the Shared Play sit-out date argument';
  END IF;

  EXECUTE 'DROP FUNCTION public.set_shared_play_participants(uuid, boolean, text[], text[], time without time zone, time without time zone, date)';
  EXECUTE v_updated_definition;
END;
$migration$;

REVOKE ALL ON FUNCTION public.set_shared_play_participants(UUID, BOOLEAN, TEXT[], TEXT[], TIME, TIME, DATE, DATE) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_shared_play_participants(UUID, BOOLEAN, TEXT[], TEXT[], TIME, TIME, DATE, DATE) TO service_role;

NOTIFY pgrst, 'reload schema';
