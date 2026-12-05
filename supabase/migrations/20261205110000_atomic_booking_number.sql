-- Make booking number allocation atomic across concurrent bookings and remove
-- the 3-digit LPAD truncation ceiling at 999.
CREATE TABLE IF NOT EXISTS public.booking_number_counters (
  booking_date DATE PRIMARY KEY,
  last_seq BIGINT NOT NULL DEFAULT 0
);

REVOKE ALL ON TABLE public.booking_number_counters FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.generate_booking_number()
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_date DATE := (NOW() AT TIME ZONE 'Asia/Kolkata')::DATE;
  v_today TEXT := TO_CHAR(v_date, 'YYYYMMDD');
  v_max_existing BIGINT;
  v_seq BIGINT;
  v_suffix TEXT;
BEGIN
  SELECT COALESCE(MAX((SUBSTRING(booking_number FROM '^BP-' || v_today || '-([0-9]{1,9})$'))::BIGINT), 0)
  INTO v_max_existing
  FROM public.bookings
  WHERE booking_number ~ ('^BP-' || v_today || '-[0-9]{1,9}$');

  INSERT INTO public.booking_number_counters (booking_date, last_seq)
  VALUES (v_date, v_max_existing + 1)
  ON CONFLICT (booking_date) DO UPDATE
  SET last_seq = GREATEST(public.booking_number_counters.last_seq, v_max_existing) + 1
  RETURNING last_seq INTO v_seq;

  v_suffix := CASE
    WHEN v_seq < 1000 THEN LPAD(v_seq::TEXT, 3, '0')
    ELSE v_seq::TEXT
  END;

  RETURN 'BP-' || v_today || '-' || v_suffix;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.generate_booking_number() TO service_role;
NOTIFY pgrst, 'reload schema';
