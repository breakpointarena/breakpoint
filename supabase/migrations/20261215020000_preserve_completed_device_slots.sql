-- Stop deleting booking_device_slots rows of completed bookings when another
-- session later uses the same (device_id, slot_date, slot_start_time).
-- Replace the unconditional UNIQUE(device_id, slot_date, slot_start_time)
-- constraint with a partial unique index scoped only to active bookings
-- (locked, confirmed, checked_in), and exclude 'completed' from all slot
-- cleanup DELETE statements.

DO $migration$
DECLARE
  v_constraint RECORD;
BEGIN
  FOR v_constraint IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.booking_device_slots'::regclass
      AND contype = 'u'
  LOOP
    EXECUTE format(
      'ALTER TABLE public.booking_device_slots DROP CONSTRAINT %I',
      v_constraint.conname
    );
  END LOOP;
END;
$migration$;

ALTER TABLE public.booking_device_slots
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true;

UPDATE public.booking_device_slots s
   SET is_active = (b.status IN ('locked', 'confirmed', 'checked_in'))
  FROM public.bookings b
 WHERE b.id = s.booking_id;

CREATE UNIQUE INDEX IF NOT EXISTS booking_device_slots_active_slot_idx
  ON public.booking_device_slots (device_id, slot_date, slot_start_time)
  WHERE is_active;

CREATE OR REPLACE FUNCTION public.sync_slot_is_active_from_booking()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF TG_TABLE_NAME = 'booking_device_slots' THEN
    SELECT (b.status IN ('locked', 'confirmed', 'checked_in'))
      INTO NEW.is_active
      FROM public.bookings b
     WHERE b.id = NEW.booking_id;
    NEW.is_active := COALESCE(NEW.is_active, false);
    RETURN NEW;
  END IF;

  UPDATE public.booking_device_slots
     SET is_active = (NEW.status IN ('locked', 'confirmed', 'checked_in'))
   WHERE booking_id = NEW.id
     AND is_active IS DISTINCT FROM (NEW.status IN ('locked', 'confirmed', 'checked_in'));
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS sync_booking_device_slot_is_active_bi ON public.booking_device_slots;
CREATE TRIGGER sync_booking_device_slot_is_active_bi
  BEFORE INSERT ON public.booking_device_slots
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_slot_is_active_from_booking();

DROP TRIGGER IF EXISTS sync_booking_device_slot_is_active_au ON public.bookings;
CREATE TRIGGER sync_booking_device_slot_is_active_au
  AFTER UPDATE OF status ON public.bookings
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_slot_is_active_from_booking();

-- Patch every slot-assignment / check-in / reschedule RPC that previously
-- deleted completed bookings' booking_device_slots rows on clock collision.
DO $migration$
DECLARE
  v_proc RECORD;
  v_def TEXT;
  v_updated TEXT;
BEGIN
  FOR v_proc IN
    SELECT p.oid
    FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.prokind = 'f'
      AND p.prosrc ~* 'booking_device_slots'
  LOOP
    v_def := pg_get_functiondef(v_proc.oid);
    IF v_def ~* 'DELETE\s+FROM\s+(?:public\.)?booking_device_slots' THEN
      v_updated := regexp_replace(
        v_def,
        $pat$((?:b|old_booking)\.status\s+IN\s*\(\s*'cancelled'\s*,\s*'expired')\s*,\s*'completed'(\s*\))$pat$,
        $rep$\1\2$rep$,
        'gi'
      );
      IF v_updated <> v_def THEN
        EXECUTE v_updated;
      END IF;
    END IF;
  END LOOP;
END;
$migration$;

NOTIFY pgrst, 'reload schema';
