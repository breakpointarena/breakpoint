-- Frame winner/loser edits do not alter who played or when. They must not make
-- the most recent Sit In/Sit Out history entry impossible to undo.
DO $migration$
DECLARE
  v_function_oid OID := 'public.undo_latest_shared_play_change(uuid)'::regprocedure::oid;
  v_definition TEXT;
  v_updated_definition TEXT;
  v_old_check TEXT := $old$
  IF v_current_periods IS DISTINCT FROM v_expected_periods THEN
    RAISE EXCEPTION 'The play session changed after this action. Refresh before undoing';
  END IF;
$old$;
  v_new_check TEXT := $new$
  IF (
    SELECT COALESCE(jsonb_agg(actual.period - 'frame_result' ORDER BY actual.position), '[]'::JSONB)
    FROM jsonb_array_elements(v_current_periods) WITH ORDINALITY AS actual(period, position)
  ) IS DISTINCT FROM (
    SELECT COALESCE(jsonb_agg(expected.period - 'frame_result' ORDER BY expected.position), '[]'::JSONB)
    FROM jsonb_array_elements(v_expected_periods) WITH ORDINALITY AS expected(period, position)
  ) THEN
    RAISE EXCEPTION 'The play session changed after this action. Refresh before undoing';
  END IF;
$new$;
BEGIN
  v_definition := pg_get_functiondef(v_function_oid);
  v_updated_definition := replace(v_definition, v_old_check, v_new_check);
  IF v_updated_definition = v_definition THEN
    RAISE EXCEPTION 'Could not update the Shared Play undo comparison';
  END IF;

  EXECUTE v_updated_definition;
END;
$migration$;

NOTIFY pgrst, 'reload schema';
