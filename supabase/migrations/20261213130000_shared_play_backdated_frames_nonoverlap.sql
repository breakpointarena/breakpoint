-- A backdated Sit In may fall before the previously recorded Sit Out time.
-- Trim any prior intervals that cross the new frame start so the frames remain
-- chronological and board time is not billed twice.
DO $migration$
DECLARE
  v_function_oid OID :=
    'public.set_shared_play_participants(uuid, boolean, text[], text[], time without time zone, time without time zone, date, date, boolean)'::regprocedure::oid;
  v_definition TEXT;
  v_updated_definition TEXT;
  v_old_fragment TEXT := $old$
    IF v_manual_started_at > v_now THEN
      RAISE EXCEPTION 'Sit-in time cannot be in the future';
    END IF;
$old$;
  v_new_fragment TEXT := $new$
    IF v_manual_started_at > v_now THEN
      RAISE EXCEPTION 'Sit-in time cannot be in the future';
    END IF;

    UPDATE public.shared_play_periods period
    SET ended_at = v_manual_started_at
    FROM public.shared_play_participants participant
    WHERE participant.id = period.participant_id
      AND participant.booking_id = p_booking_id
      AND participant.checked_out_at IS NULL
      AND period.started_at < v_manual_started_at
      AND period.ended_at > v_manual_started_at;
$new$;
BEGIN
  v_definition := pg_get_functiondef(v_function_oid);
  v_updated_definition := replace(v_definition, v_old_fragment, v_new_fragment);
  IF v_updated_definition = v_definition THEN
    RAISE EXCEPTION 'Could not add the backdated frame boundary adjustment';
  END IF;

  EXECUTE v_updated_definition;
END;
$migration$;

NOTIFY pgrst, 'reload schema';
