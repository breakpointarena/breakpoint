-- Allow staff to correct an active walk-in's calendar start date as well as its
-- clock time. Clock-only callers retain their existing six-hour behavior.
DO $migration$
DECLARE
  v_old_oid OID :=
    'public.change_checked_in_walkin_start_v1(uuid, time without time zone)'::regprocedure::oid;
  v_definition TEXT;
  v_updated_definition TEXT;
BEGIN
  v_definition := pg_get_functiondef(v_old_oid);
  v_updated_definition := regexp_replace(
    v_definition,
    'p_started_clock[[:space:]]+time without time zone',
    'p_started_clock time without time zone, p_started_date date DEFAULT NULL',
    'i'
  );
  v_updated_definition := regexp_replace(
    v_updated_definition,
    $pattern$v_started := \(\(v_now AT TIME ZONE v_zone\)::DATE \+ p_started_clock\) AT TIME ZONE v_zone;[[:space:]]*IF v_started > v_now THEN[[:space:]]*v_started := v_started - INTERVAL '1 day';[[:space:]]*END IF;[[:space:]]*IF v_started < v_now - INTERVAL '6 hours' THEN[[:space:]]*RAISE EXCEPTION 'A start time has to be within the last 6 hours';[[:space:]]*END IF;$pattern$,
    $replacement$
  IF p_started_date IS NOT NULL THEN
    IF p_started_date NOT IN (
      (v_now AT TIME ZONE v_zone)::DATE,
      (v_now AT TIME ZONE v_zone)::DATE - 1
    ) THEN
      RAISE EXCEPTION 'A walk-in start date must be today or yesterday';
    END IF;
    v_started := (p_started_date + p_started_clock) AT TIME ZONE v_zone;
    IF v_started > v_now THEN
      RAISE EXCEPTION 'A walk-in start cannot be in the future';
    END IF;
  ELSE
    v_started := ((v_now AT TIME ZONE v_zone)::DATE + p_started_clock) AT TIME ZONE v_zone;
    IF v_started > v_now THEN
      v_started := v_started - INTERVAL '1 day';
    END IF;
    IF v_started < v_now - INTERVAL '6 hours' THEN
      RAISE EXCEPTION 'A start time has to be within the last 6 hours';
    END IF;
  END IF;
$replacement$,
    'g'
  );

  IF position('p_started_date date DEFAULT NULL' IN v_updated_definition) = 0
     OR position('IF p_started_date IS NOT NULL THEN' IN v_updated_definition) = 0
     OR position('v_started := (p_started_date + p_started_clock) AT TIME ZONE v_zone;' IN v_updated_definition) = 0 THEN
    RAISE EXCEPTION 'Could not add explicit dates to active walk-in start corrections';
  END IF;

  EXECUTE 'DROP FUNCTION public.change_checked_in_walkin_start_v1(uuid, time without time zone)';
  EXECUTE v_updated_definition;
END;
$migration$;

REVOKE ALL ON FUNCTION public.change_checked_in_walkin_start_v1(UUID, TIME, DATE) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.change_checked_in_walkin_start_v1(UUID, TIME, DATE) TO service_role;

NOTIFY pgrst, 'reload schema';
