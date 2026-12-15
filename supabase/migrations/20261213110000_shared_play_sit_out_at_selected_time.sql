-- Sit Out All is recorded immediately at the time staff select. Remove the
-- scheduled processor and allow an explicitly selected sit-out timestamp even
-- when the selected instant is ahead of the database clock.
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
    $guard$IF p_sit_out_date IS NOT NULL AND v_manual_ended_at > v_now THEN[[:space:]]*RAISE EXCEPTION 'Sit-out time cannot be in the future';[[:space:]]*END IF;$guard$,
    '',
    'g'
  );

  IF v_updated_definition = v_definition THEN
    RAISE EXCEPTION 'Could not remove the future sit-out time validation';
  END IF;

  EXECUTE v_updated_definition;
END;
$migration$;

DO $migration$
DECLARE
  v_job_id BIGINT;
BEGIN
  IF to_regclass('cron.job') IS NOT NULL THEN
    SELECT jobid INTO v_job_id
    FROM cron.job
    WHERE jobname = 'process-shared-play-sit-outs';
    IF v_job_id IS NOT NULL THEN
      PERFORM cron.unschedule(v_job_id);
    END IF;
  END IF;
END;
$migration$;

DROP TRIGGER IF EXISTS clear_shared_play_sit_out_schedule_after_checkout ON public.bookings;
DROP FUNCTION IF EXISTS public.clear_shared_play_sit_out_schedule_on_checkout();
DROP FUNCTION IF EXISTS public.process_due_shared_play_sit_outs();
DROP FUNCTION IF EXISTS public.cancel_shared_play_sit_out_all_v1(UUID);
DROP FUNCTION IF EXISTS public.schedule_shared_play_sit_out_all_v1(UUID, TIMESTAMPTZ, UUID);
DROP TABLE IF EXISTS public.shared_play_sit_out_schedules;

NOTIFY pgrst, 'reload schema';
