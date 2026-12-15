-- Introduce standalone `loser_pays` play mode on bookings while keeping
-- Shared Play (and its optional frame winner/loser overrides) intact.

ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS play_mode TEXT NOT NULL DEFAULT 'classic'
  CHECK (play_mode IN ('classic', 'shared', 'loser_pays'));

UPDATE public.bookings
   SET play_mode = 'shared'
 WHERE shared_play_enabled = true
   AND play_mode = 'classic';

-- Keep `play_mode` and `shared_play_enabled` synchronized across legacy and
-- new RPCs (including undo history restores).
CREATE OR REPLACE FUNCTION public.sync_booking_play_mode()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.play_mode IN ('shared', 'loser_pays') THEN
      NEW.shared_play_enabled := true;
    ELSIF NEW.shared_play_enabled IS TRUE THEN
      NEW.play_mode := 'shared';
    ELSE
      NEW.play_mode := 'classic';
      NEW.shared_play_enabled := false;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.play_mode IS DISTINCT FROM OLD.play_mode THEN
    NEW.shared_play_enabled := (NEW.play_mode IN ('shared', 'loser_pays'));
  ELSIF NEW.shared_play_enabled IS DISTINCT FROM OLD.shared_play_enabled THEN
    IF NEW.shared_play_enabled IS TRUE THEN
      IF NEW.play_mode = 'classic' THEN
        NEW.play_mode := 'shared';
      END IF;
    ELSE
      NEW.play_mode := 'classic';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS sync_booking_play_mode_biu ON public.bookings;
CREATE TRIGGER sync_booking_play_mode_biu
  BEFORE INSERT OR UPDATE OF play_mode, shared_play_enabled ON public.bookings
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_booking_play_mode();

-- Explicitly assign play_mode ('classic' | 'shared' | 'loser_pays') when
-- enabling Shared Play or Loser Pays for Snooker & Pool bookings.
CREATE OR REPLACE FUNCTION public.set_booking_play_mode_v1(
  p_booking_id UUID,
  p_play_mode TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_booking public.bookings%ROWTYPE;
BEGIN
  IF p_play_mode NOT IN ('classic', 'shared', 'loser_pays') THEN
    RAISE EXCEPTION 'Invalid play mode';
  END IF;

  SELECT * INTO v_booking
  FROM public.bookings
  WHERE id = p_booking_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Booking not found';
  END IF;

  IF p_play_mode <> 'classic' AND v_booking.status NOT IN ('confirmed', 'checked_in') THEN
    RAISE EXCEPTION 'Play mode can only be updated on active bookings';
  END IF;

  UPDATE public.bookings
     SET play_mode = p_play_mode,
         shared_play_enabled = (p_play_mode IN ('shared', 'loser_pays')),
         updated_at = NOW()
   WHERE id = p_booking_id;

  RETURN p_play_mode;
END;
$function$;

REVOKE ALL ON FUNCTION public.set_booking_play_mode_v1(UUID, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_booking_play_mode_v1(UUID, TEXT)
  TO service_role;

-- Enforce that every finished multi-player frame in `loser_pays` mode has a
-- winner/loser recorded before settling any participant payment.
DO $migration$
DECLARE
  v_fn_oid OID :=
    'public.wallet_settle_shared_play_participant(uuid, uuid, numeric, numeric, numeric, numeric, boolean, timestamp with time zone, text, boolean, boolean, text)'::regprocedure::oid;
  v_def TEXT;
  v_updated TEXT;
BEGIN
  v_def := pg_get_functiondef(v_fn_oid);
  v_updated := regexp_replace(
    v_def,
    $pat$IF\s+NOT\s+FOUND\s+OR\s+v_booking\.status\s+NOT\s+IN\s*\(\s*'checked_in'\s*,\s*'completed'\s*\)\s+OR\s+NOT\s+v_booking\.shared_play_enabled\s+THEN\s+RAISE\s+EXCEPTION\s+'This shared-play booking is no longer active';\s+END\s+IF;$pat$,
    $rep$IF NOT FOUND OR v_booking.status NOT IN ('checked_in', 'completed') OR NOT v_booking.shared_play_enabled THEN
    RAISE EXCEPTION 'This shared-play booking is no longer active';
  END IF;

  IF v_booking.play_mode = 'loser_pays' AND EXISTS (
    SELECT 1
    FROM public.shared_play_periods p1
    JOIN public.shared_play_participants sp1 ON sp1.id = p1.participant_id
    WHERE sp1.booking_id = p_booking_id
      AND p1.ended_at IS NOT NULL
      AND p1.frame_result IS NULL
      AND EXISTS (
        SELECT 1
        FROM public.shared_play_periods p2
        JOIN public.shared_play_participants sp2 ON sp2.id = p2.participant_id
        WHERE sp2.booking_id = p_booking_id
          AND p2.participant_id <> p1.participant_id
          AND p2.ended_at IS NOT NULL
          AND p2.started_at < p1.ended_at
          AND p2.ended_at > p1.started_at
      )
  ) THEN
    RAISE EXCEPTION 'Select winner(s) for every finished frame before checkout';
  END IF;$rep$,
    'i'
  );
  IF v_updated = v_def THEN
    RAISE EXCEPTION 'Could not patch wallet_settle_shared_play_participant for loser_pays guard';
  END IF;
  EXECUTE v_updated;
END;
$migration$;

NOTIFY pgrst, 'reload schema';
