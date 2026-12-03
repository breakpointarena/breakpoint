-- Record booking collections as individual events. `bookings.amount_paid` is a
-- running balance, so its `updated_at` cannot accurately date partial payments.
CREATE TABLE IF NOT EXISTS public.booking_payment_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID NOT NULL REFERENCES public.bookings(id) ON DELETE CASCADE,
  amount_paid NUMERIC(10, 2) NOT NULL CHECK (amount_paid > 0),
  cash_amount NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (cash_amount >= 0),
  card_amount NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (card_amount >= 0),
  upi_amount NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (upi_amount >= 0),
  online_amount NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (online_amount >= 0),
  wallet_amount NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (wallet_amount >= 0),
  source TEXT NOT NULL DEFAULT 'payment_update',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_booking_payment_events_created_at
  ON public.booking_payment_events (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_booking_payment_events_booking_id
  ON public.booking_payment_events (booking_id);

ALTER TABLE public.booking_payment_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Service role manages booking payment events" ON public.booking_payment_events;
CREATE POLICY "Service role manages booking payment events"
  ON public.booking_payment_events FOR ALL TO service_role
  USING (true) WITH CHECK (true);
REVOKE ALL ON public.booking_payment_events FROM anon, authenticated;
GRANT SELECT, INSERT ON public.booking_payment_events TO service_role;

-- Preserve historical totals as best the old schema allows. Before this
-- ledger, partial payments had no individual timestamps, so updated_at is the
-- only available timestamp for each booking's existing balance.
INSERT INTO public.booking_payment_events (
  booking_id, amount_paid, cash_amount, card_amount, upi_amount,
  online_amount, wallet_amount, source, created_at
)
SELECT
  id,
  amount_paid,
  GREATEST(0, COALESCE(cash_amount, 0)),
  GREATEST(0, COALESCE(card_amount, 0)),
  GREATEST(0, COALESCE(upi_amount, 0)),
  GREATEST(0, COALESCE(online_amount, 0)),
  GREATEST(0, COALESCE(wallet_amount, 0)),
  'legacy_snapshot',
  COALESCE(updated_at, created_at, now())
FROM public.bookings
WHERE amount_paid > 0;

CREATE OR REPLACE FUNCTION public.record_booking_payment_event()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_amount_delta NUMERIC(10, 2);
  v_cash_delta NUMERIC(10, 2);
  v_card_delta NUMERIC(10, 2);
  v_upi_delta NUMERIC(10, 2);
  v_online_delta NUMERIC(10, 2);
  v_wallet_delta NUMERIC(10, 2);
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_amount_delta := COALESCE(NEW.amount_paid, 0);
    v_cash_delta := COALESCE(NEW.cash_amount, 0);
    v_card_delta := COALESCE(NEW.card_amount, 0);
    v_upi_delta := COALESCE(NEW.upi_amount, 0);
    v_online_delta := COALESCE(NEW.online_amount, 0);
    v_wallet_delta := COALESCE(NEW.wallet_amount, 0);
  ELSE
    v_amount_delta := GREATEST(0, COALESCE(NEW.amount_paid, 0) - COALESCE(OLD.amount_paid, 0));
    v_cash_delta := GREATEST(0, COALESCE(NEW.cash_amount, 0) - COALESCE(OLD.cash_amount, 0));
    v_card_delta := GREATEST(0, COALESCE(NEW.card_amount, 0) - COALESCE(OLD.card_amount, 0));
    v_upi_delta := GREATEST(0, COALESCE(NEW.upi_amount, 0) - COALESCE(OLD.upi_amount, 0));
    v_online_delta := GREATEST(0, COALESCE(NEW.online_amount, 0) - COALESCE(OLD.online_amount, 0));
    v_wallet_delta := GREATEST(0, COALESCE(NEW.wallet_amount, 0) - COALESCE(OLD.wallet_amount, 0));
  END IF;

  IF v_amount_delta > 0 THEN
    INSERT INTO public.booking_payment_events (
      booking_id, amount_paid, cash_amount, card_amount, upi_amount,
      online_amount, wallet_amount, source
    ) VALUES (
      NEW.id, v_amount_delta, v_cash_delta, v_card_delta, v_upi_delta,
      v_online_delta, v_wallet_delta, 'payment_update'
    );
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_record_booking_payment_event ON public.bookings;
CREATE TRIGGER trg_record_booking_payment_event
  AFTER INSERT OR UPDATE OF amount_paid ON public.bookings
  FOR EACH ROW
  EXECUTE FUNCTION public.record_booking_payment_event();

REVOKE ALL ON FUNCTION public.record_booking_payment_event() FROM PUBLIC, anon, authenticated;
