ALTER TABLE public.shared_play_periods
  ADD COLUMN IF NOT EXISTS frame_result TEXT
  CHECK (frame_result IN ('winner', 'loser'));

CREATE OR REPLACE FUNCTION public.set_shared_play_frame_losers(
  p_booking_id UUID,
  p_period_ids UUID[],
  p_loser_participant_ids UUID[]
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_booking public.bookings%ROWTYPE;
  v_period_count INTEGER;
  v_participant_count INTEGER;
  v_all_ended BOOLEAN;
  v_has_settlement BOOLEAN;
  v_participant_ids UUID[];
  v_loser_count INTEGER := cardinality(COALESCE(p_loser_participant_ids, ARRAY[]::UUID[]));
BEGIN
  SELECT * INTO v_booking
  FROM public.bookings
  WHERE id = p_booking_id
  FOR UPDATE;

  IF NOT FOUND THEN RAISE EXCEPTION 'Booking not found'; END IF;
  IF v_booking.shared_play_enabled IS NOT TRUE THEN
    RAISE EXCEPTION 'Loser pay is only available for Shared play';
  END IF;
  IF v_booking.status NOT IN ('checked_in', 'completed') THEN
    RAISE EXCEPTION 'This booking is no longer available for frame results';
  END IF;
  IF p_period_ids IS NULL OR cardinality(p_period_ids) < 2 THEN
    RAISE EXCEPTION 'A frame needs at least two players';
  END IF;
  IF cardinality(p_period_ids) <> cardinality(ARRAY(
    SELECT DISTINCT supplied.period_id FROM unnest(p_period_ids) AS supplied(period_id)
  )) THEN
    RAISE EXCEPTION 'Frame periods contain duplicates';
  END IF;
  IF v_loser_count <> cardinality(ARRAY(
    SELECT DISTINCT supplied.participant_id
    FROM unnest(COALESCE(p_loser_participant_ids, ARRAY[]::UUID[])) AS supplied(participant_id)
  )) THEN
    RAISE EXCEPTION 'Loser selection contains duplicates';
  END IF;

  SELECT
    count(*),
    count(DISTINCT period.participant_id),
    bool_and(period.ended_at IS NOT NULL),
    bool_or(participant.checked_out_at IS NOT NULL OR COALESCE(participant.settled_amount, 0) > 0),
    array_agg(DISTINCT period.participant_id)
  INTO v_period_count, v_participant_count, v_all_ended, v_has_settlement, v_participant_ids
  FROM public.shared_play_periods period
  JOIN public.shared_play_participants participant ON participant.id = period.participant_id
  WHERE period.id = ANY(p_period_ids)
    AND participant.booking_id = p_booking_id;

  IF v_period_count <> cardinality(p_period_ids) OR v_period_count <> v_participant_count THEN
    RAISE EXCEPTION 'Choose exactly one frame period for each player in this booking';
  END IF;
  IF v_all_ended IS NOT TRUE THEN
    RAISE EXCEPTION 'Finish the frame before recording its result';
  END IF;
  IF v_has_settlement IS TRUE THEN
    RAISE EXCEPTION 'Frame results cannot change after a player has checked out or paid';
  END IF;
  IF v_loser_count > 0 AND (
    v_loser_count >= v_participant_count OR
    NOT (COALESCE(p_loser_participant_ids, ARRAY[]::UUID[]) <@ v_participant_ids)
  ) THEN
    RAISE EXCEPTION 'Select at least one loser and leave at least one winner';
  END IF;

  UPDATE public.shared_play_periods
  SET frame_result = CASE
    WHEN v_loser_count = 0 THEN NULL
    WHEN participant_id = ANY(p_loser_participant_ids) THEN 'loser'
    ELSE 'winner'
  END
  WHERE id = ANY(p_period_ids);

  RETURN CASE WHEN v_loser_count = 0 THEN 'Frame returned to Shared split' ELSE 'Loser-pay result saved' END;
END;
$function$;

REVOKE ALL ON FUNCTION public.set_shared_play_frame_losers(UUID, UUID[], UUID[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_shared_play_frame_losers(UUID, UUID[], UUID[])
  TO service_role;

-- Preserve frame results when an earlier Sit In/Sit Out change is undone.
DO $migration$
DECLARE
  v_old_definition TEXT;
  v_new_definition TEXT;
  v_old_fragment TEXT := $before$
    id, participant_id, started_at, ended_at, amount,
    hourly_rate, extra_player_rate, included_players
  )
  SELECT restored.id, restored.participant_id, restored.started_at, restored.ended_at,
         restored.amount, restored.hourly_rate, restored.extra_player_rate, restored.included_players$before$;
  v_new_fragment TEXT := $after$
    id, participant_id, started_at, ended_at, amount,
    hourly_rate, extra_player_rate, included_players, frame_result
  )
  SELECT restored.id, restored.participant_id, restored.started_at, restored.ended_at,
         restored.amount, restored.hourly_rate, restored.extra_player_rate, restored.included_players,
         restored.frame_result$after$;
BEGIN
  v_old_definition := pg_get_functiondef('public.undo_latest_shared_play_change(uuid)'::regprocedure);
  v_new_definition := replace(v_old_definition, v_old_fragment, v_new_fragment);

  IF v_new_definition = v_old_definition THEN
    RAISE EXCEPTION 'Could not update undo_latest_shared_play_change to preserve frame results';
  END IF;

  EXECUTE v_new_definition;
END;
$migration$;

NOTIFY pgrst, 'reload schema';
