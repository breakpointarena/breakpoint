CREATE TABLE IF NOT EXISTS public.shared_play_sit_out_schedules (
  booking_id UUID PRIMARY KEY REFERENCES public.bookings(id) ON DELETE CASCADE,
  participant_ids UUID[] NOT NULL CHECK (cardinality(participant_ids) > 0),
  scheduled_at TIMESTAMPTZ NOT NULL,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.shared_play_sit_out_schedules ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Service role manages shared-play sit-out schedules" ON public.shared_play_sit_out_schedules;
CREATE POLICY "Service role manages shared-play sit-out schedules"
  ON public.shared_play_sit_out_schedules FOR ALL TO service_role USING (true) WITH CHECK (true);
REVOKE ALL ON public.shared_play_sit_out_schedules FROM anon, authenticated;
GRANT ALL ON public.shared_play_sit_out_schedules TO service_role;

CREATE OR REPLACE FUNCTION public.schedule_shared_play_sit_out_all_v1(
  p_booking_id UUID,
  p_scheduled_at TIMESTAMPTZ,
  p_created_by UUID
)
RETURNS TABLE (scheduled_at TIMESTAMPTZ, participant_count INTEGER)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_booking public.bookings%ROWTYPE;
  v_participant_ids UUID[];
  v_now TIMESTAMPTZ := clock_timestamp();
BEGIN
  SELECT * INTO v_booking
  FROM public.bookings
  WHERE id = p_booking_id
  FOR UPDATE;

  IF NOT FOUND OR v_booking.status <> 'checked_in' OR v_booking.shared_play_enabled IS NOT TRUE THEN
    RAISE EXCEPTION 'Sit Out All can only be scheduled for an active Shared Play booking';
  END IF;
  IF p_scheduled_at IS NULL OR p_scheduled_at <= v_now THEN
    RAISE EXCEPTION 'Choose a future sit-out date and time';
  END IF;

  SELECT array_agg(DISTINCT period.participant_id ORDER BY period.participant_id)
  INTO v_participant_ids
  FROM public.shared_play_periods period
  JOIN public.shared_play_participants participant ON participant.id = period.participant_id
  WHERE participant.booking_id = p_booking_id
    AND period.ended_at IS NULL
    AND period.started_at < p_scheduled_at;

  IF COALESCE(cardinality(v_participant_ids), 0) = 0 THEN
    RAISE EXCEPTION 'There are no active participants to schedule';
  END IF;

  INSERT INTO public.shared_play_sit_out_schedules (
    booking_id, participant_ids, scheduled_at, created_by, updated_at
  ) VALUES (
    p_booking_id, v_participant_ids, p_scheduled_at, p_created_by, v_now
  )
  ON CONFLICT (booking_id) DO UPDATE
  SET participant_ids = EXCLUDED.participant_ids,
      scheduled_at = EXCLUDED.scheduled_at,
      created_by = EXCLUDED.created_by,
      updated_at = EXCLUDED.updated_at;

  scheduled_at := p_scheduled_at;
  participant_count := cardinality(v_participant_ids);
  RETURN NEXT;
END;
$function$;

CREATE OR REPLACE FUNCTION public.cancel_shared_play_sit_out_all_v1(p_booking_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_booking public.bookings%ROWTYPE;
BEGIN
  SELECT * INTO v_booking FROM public.bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND OR v_booking.status <> 'checked_in' OR v_booking.shared_play_enabled IS NOT TRUE THEN
    RAISE EXCEPTION 'This Shared Play booking is no longer active';
  END IF;
  DELETE FROM public.shared_play_sit_out_schedules WHERE booking_id = p_booking_id;
  RETURN FOUND;
END;
$function$;

CREATE OR REPLACE FUNCTION public.process_due_shared_play_sit_outs()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_schedule RECORD;
  v_processed INTEGER := 0;
BEGIN
  FOR v_schedule IN
    SELECT schedule.booking_id, schedule.participant_ids, schedule.scheduled_at
    FROM public.shared_play_sit_out_schedules schedule
    WHERE schedule.scheduled_at <= clock_timestamp()
    ORDER BY schedule.scheduled_at
    FOR UPDATE SKIP LOCKED
  LOOP
    PERFORM 1 FROM public.bookings
    WHERE id = v_schedule.booking_id AND status = 'checked_in' AND shared_play_enabled IS TRUE
    FOR UPDATE;

    UPDATE public.shared_play_periods period
    SET ended_at = v_schedule.scheduled_at
    FROM public.shared_play_participants participant
    WHERE participant.id = period.participant_id
      AND participant.booking_id = v_schedule.booking_id
      AND participant.id = ANY(v_schedule.participant_ids)
      AND period.ended_at IS NULL
      AND period.started_at < v_schedule.scheduled_at;

    DELETE FROM public.shared_play_sit_out_schedules
    WHERE booking_id = v_schedule.booking_id;
    v_processed := v_processed + 1;
  END LOOP;
  RETURN v_processed;
END;
$function$;

REVOKE ALL ON FUNCTION public.schedule_shared_play_sit_out_all_v1(UUID, TIMESTAMPTZ, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.schedule_shared_play_sit_out_all_v1(UUID, TIMESTAMPTZ, UUID) TO service_role;
REVOKE ALL ON FUNCTION public.cancel_shared_play_sit_out_all_v1(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_shared_play_sit_out_all_v1(UUID) TO service_role;
REVOKE ALL ON FUNCTION public.process_due_shared_play_sit_outs() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_due_shared_play_sit_outs() TO service_role;

CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
DO $migration$
DECLARE
  v_job_id BIGINT;
BEGIN
  SELECT jobid INTO v_job_id FROM cron.job WHERE jobname = 'process-shared-play-sit-outs';
  IF v_job_id IS NOT NULL THEN PERFORM cron.unschedule(v_job_id); END IF;
  PERFORM cron.schedule(
    'process-shared-play-sit-outs',
    '* * * * *',
    'SELECT public.process_due_shared_play_sit_outs();'
  );
END;
$migration$;

CREATE OR REPLACE FUNCTION public.clear_shared_play_sit_out_schedule_on_checkout()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $function$
BEGIN
  IF OLD.status = 'checked_in' AND NEW.status = 'completed' THEN
    DELETE FROM public.shared_play_sit_out_schedules WHERE booking_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS clear_shared_play_sit_out_schedule_after_checkout ON public.bookings;
CREATE TRIGGER clear_shared_play_sit_out_schedule_after_checkout
AFTER UPDATE OF status ON public.bookings
FOR EACH ROW EXECUTE FUNCTION public.clear_shared_play_sit_out_schedule_on_checkout();

NOTIFY pgrst, 'reload schema';
