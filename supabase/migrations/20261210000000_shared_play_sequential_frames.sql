-- A new shared-play frame may only start after every currently open player
-- period has ended. The booking row lock serializes concurrent Sit In requests.
-- Initial Shared Play setup also removes the auto-seeded check-in period.
DO $migration$
DECLARE
  v_old_oid OID :=
    'public.set_shared_play_participants(uuid, boolean, text[], text[], time without time zone, time without time zone, date, date)'::regprocedure::oid;
  v_definition TEXT;
  v_updated_definition TEXT;
BEGIN
  v_definition := pg_get_functiondef(v_old_oid);
  v_updated_definition := regexp_replace(
    v_definition,
    'p_sit_out_date[[:space:]]+date[[:space:]]+DEFAULT[[:space:]]+NULL(::date)?',
    'p_sit_out_date date DEFAULT NULL, p_discard_initial_period boolean DEFAULT false',
    'i'
  );
  v_updated_definition := replace(
    v_updated_definition,
    $before$  IF NOT FOUND THEN
    RAISE EXCEPTION 'Booking not found';
  END IF;$before$,
    $after$  IF NOT FOUND THEN
    RAISE EXCEPTION 'Booking not found';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.shared_play_periods pp
    JOIN public.shared_play_participants p ON p.id = pp.participant_id
    WHERE p.booking_id = p_booking_id
      AND pp.ended_at IS NULL
  ) AND (
    p_sit_in_clock IS NOT NULL
    OR EXISTS (
      SELECT 1
      FROM unnest(COALESCE(p_active_names, ARRAY[]::TEXT[])) AS requested(name)
      JOIN public.shared_play_participants p
        ON p.booking_id = p_booking_id
       AND lower(p.name) = lower(btrim(requested.name))
      WHERE NOT EXISTS (
        SELECT 1
        FROM public.shared_play_periods pp
        WHERE pp.participant_id = p.id
          AND pp.ended_at IS NULL
      )
    )
  ) THEN
    RAISE EXCEPTION 'Sit out all active players before starting the next frame';
  END IF;$after$
  );
  v_updated_definition := replace(
    v_updated_definition,
    '  UPDATE public.bookings SET shared_play_enabled = p_enabled WHERE id = p_booking_id;',
    $clear$  IF p_discard_initial_period THEN
    IF NOT p_enabled
       OR v_booking.shared_play_enabled IS TRUE
       OR cardinality(COALESCE(p_active_names, ARRAY[]::TEXT[])) > 0
       OR p_sit_in_clock IS NOT NULL
       OR v_booking.checked_in_at IS NULL THEN
      RAISE EXCEPTION 'The initial play period can only be cleared while setting up Shared Play';
    END IF;

    DELETE FROM public.shared_play_periods pp
    USING public.shared_play_participants p
    WHERE p.id = pp.participant_id
      AND p.booking_id = p_booking_id
      AND lower(p.name) = lower(COALESCE(NULLIF(btrim(v_booking.customer_name), ''), 'Player 1'))
      AND pp.started_at = v_booking.checked_in_at
      AND pp.ended_at IS NULL;
  END IF;

  UPDATE public.bookings SET shared_play_enabled = p_enabled WHERE id = p_booking_id;$clear$
  );

  IF v_updated_definition = v_definition
     OR position('p_discard_initial_period boolean DEFAULT false' IN v_updated_definition) = 0
     OR position('Sit out all active players before starting the next frame' IN v_updated_definition) = 0
     OR position('DELETE FROM public.shared_play_periods pp' IN v_updated_definition) = 0 THEN
    RAISE EXCEPTION 'Could not add the sequential Shared Play frame guard';
  END IF;

  EXECUTE 'DROP FUNCTION public.set_shared_play_participants(uuid, boolean, text[], text[], time without time zone, time without time zone, date, date)';
  EXECUTE v_updated_definition;
END;
$migration$;

REVOKE ALL ON FUNCTION public.set_shared_play_participants(UUID, BOOLEAN, TEXT[], TEXT[], TIME, TIME, DATE, DATE, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_shared_play_participants(UUID, BOOLEAN, TEXT[], TEXT[], TIME, TIME, DATE, DATE, BOOLEAN) TO service_role;

NOTIFY pgrst, 'reload schema';
