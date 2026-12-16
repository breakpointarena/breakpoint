-- ============================================================================
-- Multi-Tenant + Multi-Branch SaaS Foundation
--
-- Hierarchy:
--   tenants  (the business / customer owner, owns trial/subscription & default brand)
--     └── accounts  (each branch / club location, owns isolated operational data)
--           └── booking/customer/device/menu/wallet/... tables via `account_id`
-- ============================================================================

-- 1. Tenants (Customer / Organization Level)
CREATE TABLE IF NOT EXISTS public.tenants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  short_name TEXT NOT NULL,
  tagline TEXT NOT NULL DEFAULT 'Gaming Café',
  logo_url TEXT NOT NULL DEFAULT '/bp_logo.png',
  favicon_url TEXT,
  status TEXT NOT NULL DEFAULT 'trial' CHECK (status IN ('trial', 'active', 'suspended')),
  trial_ends_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '90 days'),
  support_name TEXT NOT NULL DEFAULT 'Platform Admin',
  support_phone TEXT NOT NULL DEFAULT '',
  support_email TEXT NOT NULL DEFAULT '',
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Accounts (Branch / Club Location Level — every data table references accounts.id via account_id)
CREATE TABLE IF NOT EXISTS public.accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  slug TEXT NOT NULL UNIQUE,
  custom_domain TEXT,
  name TEXT NOT NULL,
  short_name TEXT,
  tagline TEXT,
  logo_url TEXT,
  favicon_url TEXT,
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  online_payments_enabled BOOLEAN NOT NULL DEFAULT false,
  razorpay_key_id TEXT,
  is_default BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_accounts_tenant_id ON public.accounts(tenant_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_custom_domain_lower
  ON public.accounts (LOWER(custom_domain))
  WHERE custom_domain IS NOT NULL AND BTRIM(custom_domain) <> '';
CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_single_default
  ON public.accounts (is_default)
  WHERE is_default = true;

-- 3. Staff / Admin Memberships per Branch Account
CREATE TABLE IF NOT EXISTS public.account_memberships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('admin', 'staff')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, account_id)
);

CREATE INDEX IF NOT EXISTS idx_account_memberships_user ON public.account_memberships(user_id);
CREATE INDEX IF NOT EXISTS idx_account_memberships_account ON public.account_memberships(account_id);

-- 4. Seed Tenant #1 & Default Account #1 (Break Point Arena)
INSERT INTO public.tenants (
  id, slug, name, short_name, tagline, logo_url, status, trial_ends_at, support_name
) VALUES (
  '00000000-0000-4000-8000-000000000001'::UUID,
  'breakpoint',
  'Break Point Arena',
  'BreakPoint',
  'Gaming Café',
  '/bp_logo.png',
  'active',
  NOW() + INTERVAL '3650 days',
  'Break Point Arena Admin'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.accounts (
  id, tenant_id, slug, name, short_name, tagline, logo_url, timezone, status, online_payments_enabled, is_default
) VALUES (
  '00000000-0000-4000-8000-000000000002'::UUID,
  '00000000-0000-4000-8000-000000000001'::UUID,
  'breakpoint',
  'Break Point Arena',
  'BreakPoint',
  'Gaming Café',
  '/bp_logo.png',
  'Asia/Kolkata',
  'active',
  true,
  true
)
ON CONFLICT (id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.default_account_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT id
  FROM public.accounts
  WHERE is_default = true
  ORDER BY created_at ASC
  LIMIT 1;
$$;

-- 5. Add account_id column to all operational tables, backfill existing rows, and index
DO $$
DECLARE
  v_default_account UUID := public.default_account_id();
  v_tbl TEXT;
  v_tables TEXT[] := ARRAY[
    'device_types',
    'devices',
    'device_type_offers',
    'menu_items',
    'snooker_accessories',
    'accessory_sales',
    'promo_codes',
    'happy_hour_rules',
    'expenses',
    'subscription_plans',
    'subscriptions',
    'customer_subscriptions',
    'hour_pass_uses',
    'customers',
    'customer_wallets',
    'wallet_offers',
    'wallet_transactions',
    'wallet_credit_lots',
    'wallet_reservations',
    'wallet_spend_allocations',
    'payment_groups',
    'payment_orders',
    'bookings',
    'booking_device_slots',
    'booking_food_items',
    'booking_line_items',
    'booking_accessory_items',
    'booking_payment_events',
    'shared_play_participants',
    'shared_play_periods',
    'shared_play_payment_events',
    'shared_play_change_history',
    'shared_play_sit_out_schedules',
    'events',
    'event_registrations',
    'event_registration_payments',
    'otp_sessions',
    'booking_number_counters',
    'arena_settings',
    'admin_users',
    'subscription_plans_legacy',
    'subscription_purchases_legacy'
  ];
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
    IF to_regclass('public.' || v_tbl) IS NOT NULL THEN
      EXECUTE format(
        'ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS account_id UUID REFERENCES public.accounts(id) ON DELETE RESTRICT',
        v_tbl
      );
      EXECUTE format(
        'UPDATE public.%I SET account_id = $1 WHERE account_id IS NULL',
        v_tbl
      ) USING v_default_account;
      EXECUTE format(
        'ALTER TABLE public.%I ALTER COLUMN account_id SET DEFAULT public.default_account_id()',
        v_tbl
      );
      EXECUTE format(
        'ALTER TABLE public.%I ALTER COLUMN account_id SET NOT NULL',
        v_tbl
      );
      EXECUTE format(
        'CREATE INDEX IF NOT EXISTS %I ON public.%I(account_id)',
        'idx_' || v_tbl || '_account_id',
        v_tbl
      );
    END IF;
  END LOOP;
END $$;

-- 6. Special Primary Key conversions for singleton/counter tables
-- 6a. arena_settings: one row per branch account_id instead of single-row `id = true`
DO $$
BEGIN
  IF to_regclass('public.arena_settings') IS NOT NULL THEN
    ALTER TABLE public.arena_settings DROP CONSTRAINT IF EXISTS arena_settings_pkey;
    ALTER TABLE public.arena_settings DROP CONSTRAINT IF EXISTS arena_settings_id_check;
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'arena_settings' AND column_name = 'id'
    ) THEN
      ALTER TABLE public.arena_settings ALTER COLUMN id DROP DEFAULT;
      ALTER TABLE public.arena_settings ALTER COLUMN id DROP NOT NULL;
    END IF;
    ALTER TABLE public.arena_settings ADD CONSTRAINT arena_settings_pkey PRIMARY KEY (account_id);
  END IF;
END $$;

-- 6b. booking_number_counters: counter per (account_id, booking_date)
DO $$
BEGIN
  IF to_regclass('public.booking_number_counters') IS NOT NULL THEN
    ALTER TABLE public.booking_number_counters DROP CONSTRAINT IF EXISTS booking_number_counters_pkey;
    ALTER TABLE public.booking_number_counters ADD CONSTRAINT booking_number_counters_pkey PRIMARY KEY (account_id, booking_date);
  END IF;
END $$;

-- 7. Convert global UNIQUE constraints/indexes to per-account (account_id, ...) uniqueness
DO $$
DECLARE
  v_con RECORD;
BEGIN
  -- Helper cleanup: drop any single-column unique constraints on the columns listed below
  FOR v_con IN
    SELECT c.conrelid::regclass AS tbl, c.conname
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
    WHERE c.contype = 'u'
      AND array_length(c.conkey, 1) = 1
      AND c.conrelid IN (
        'public.devices'::regclass,
        'public.device_types'::regclass,
        'public.promo_codes'::regclass,
        'public.bookings'::regclass,
        'public.customers'::regclass,
        'public.payment_groups'::regclass,
        'public.wallet_offers'::regclass,
        'public.events'::regclass,
        'public.event_registrations'::regclass,
        'public.accessory_sales'::regclass
      )
      AND a.attname IN (
        'station_number', 'name', 'code', 'booking_number', 'phone',
        'group_number', 'slug', 'registration_code', 'sale_number'
      )
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT IF EXISTS %I', v_con.tbl, v_con.conname);
  END LOOP;
END $$;

DROP INDEX IF EXISTS public.idx_promo_code;
DROP INDEX IF EXISTS public.idx_booking_number;
DROP INDEX IF EXISTS public.idx_customers_phone;

ALTER TABLE public.devices
  ADD CONSTRAINT devices_account_station_number_key UNIQUE (account_id, station_number);
ALTER TABLE public.device_types
  ADD CONSTRAINT device_types_account_name_key UNIQUE (account_id, name);
ALTER TABLE public.promo_codes
  ADD CONSTRAINT promo_codes_account_code_key UNIQUE (account_id, code);
CREATE UNIQUE INDEX IF NOT EXISTS idx_promo_code_account
  ON public.promo_codes (account_id, UPPER(code));
ALTER TABLE public.bookings
  ADD CONSTRAINT bookings_account_booking_number_key UNIQUE (account_id, booking_number);
CREATE UNIQUE INDEX IF NOT EXISTS idx_booking_number_account
  ON public.bookings (account_id, booking_number);
ALTER TABLE public.customers
  ADD CONSTRAINT customers_account_phone_key UNIQUE (account_id, phone);
ALTER TABLE public.payment_groups
  ADD CONSTRAINT payment_groups_account_group_number_key UNIQUE (account_id, group_number);
ALTER TABLE public.wallet_offers
  ADD CONSTRAINT wallet_offers_account_name_key UNIQUE (account_id, name);
ALTER TABLE public.events
  ADD CONSTRAINT events_account_slug_key UNIQUE (account_id, slug);
ALTER TABLE public.event_registrations
  ADD CONSTRAINT event_registrations_account_code_key UNIQUE (account_id, registration_code);
ALTER TABLE public.accessory_sales
  ADD CONSTRAINT accessory_sales_account_sale_number_key UNIQUE (account_id, sale_number);

-- 8. Parent-inheritance BEFORE INSERT triggers so child rows automatically match parent's account_id
CREATE OR REPLACE FUNCTION public.inherit_account_id_from_parent()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_parent_account_id UUID;
BEGIN
  IF TG_TABLE_NAME IN (
    'booking_device_slots', 'booking_food_items', 'booking_line_items',
    'booking_accessory_items', 'booking_payment_events', 'shared_play_participants',
    'shared_play_change_history', 'shared_play_sit_out_schedules', 'hour_pass_uses'
  ) THEN
    SELECT b.account_id INTO v_parent_account_id FROM public.bookings b WHERE b.id = NEW.booking_id;
  ELSIF TG_TABLE_NAME IN ('shared_play_periods', 'shared_play_payment_events') THEN
    SELECT sp.account_id INTO v_parent_account_id FROM public.shared_play_participants sp WHERE sp.id = NEW.participant_id;
  ELSIF TG_TABLE_NAME IN (
    'customer_wallets', 'wallet_transactions', 'wallet_credit_lots',
    'wallet_reservations', 'customer_subscriptions', 'subscriptions'
  ) THEN
    SELECT c.account_id INTO v_parent_account_id FROM public.customers c WHERE c.id = NEW.customer_id;
  ELSIF TG_TABLE_NAME = 'wallet_spend_allocations' THEN
    SELECT wt.account_id INTO v_parent_account_id FROM public.wallet_transactions wt WHERE wt.id = NEW.transaction_id;
  ELSIF TG_TABLE_NAME = 'event_registrations' THEN
    SELECT e.account_id INTO v_parent_account_id FROM public.events e WHERE e.id = NEW.event_id;
  ELSIF TG_TABLE_NAME = 'event_registration_payments' THEN
    SELECT er.account_id INTO v_parent_account_id FROM public.event_registrations er WHERE er.id = NEW.registration_id;
  ELSIF TG_TABLE_NAME IN ('devices', 'device_type_offers') THEN
    SELECT dt.account_id INTO v_parent_account_id FROM public.device_types dt WHERE dt.id = NEW.device_type_id;
  ELSIF TG_TABLE_NAME = 'accessory_sales' THEN
    SELECT sa.account_id INTO v_parent_account_id FROM public.snooker_accessories sa WHERE sa.id = NEW.accessory_id;
  END IF;

  IF v_parent_account_id IS NOT NULL THEN
    NEW.account_id := v_parent_account_id;
  ELSIF NEW.account_id IS NULL THEN
    NEW.account_id := public.default_account_id();
  END IF;

  RETURN NEW;
END;
$$;

DO $$
DECLARE
  v_child TEXT;
  v_children TEXT[] := ARRAY[
    'booking_device_slots', 'booking_food_items', 'booking_line_items',
    'booking_accessory_items', 'booking_payment_events', 'shared_play_participants',
    'shared_play_periods', 'shared_play_payment_events', 'shared_play_change_history',
    'shared_play_sit_out_schedules', 'customer_wallets', 'wallet_transactions',
    'wallet_credit_lots', 'wallet_reservations', 'wallet_spend_allocations',
    'customer_subscriptions', 'subscriptions', 'hour_pass_uses',
    'event_registrations', 'event_registration_payments', 'devices',
    'device_type_offers', 'accessory_sales'
  ];
BEGIN
  FOREACH v_child IN ARRAY v_children LOOP
    IF to_regclass('public.' || v_child) IS NOT NULL THEN
      EXECUTE format('DROP TRIGGER IF EXISTS trg_inherit_account_id ON public.%I', v_child);
      EXECUTE format(
        'CREATE TRIGGER trg_inherit_account_id BEFORE INSERT ON public.%I FOR EACH ROW EXECUTE FUNCTION public.inherit_account_id_from_parent()',
        v_child
      );
    END IF;
  END LOOP;
END $$;

-- 9. Update core SQL RPCs for account_id isolation

-- 9a. Atomic booking number generator per account_id
DROP FUNCTION IF EXISTS public.generate_booking_number();
CREATE OR REPLACE FUNCTION public.generate_booking_number(
  p_account_id UUID DEFAULT public.default_account_id()
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_account_id UUID := COALESCE(p_account_id, public.default_account_id());
  v_date DATE := (NOW() AT TIME ZONE 'Asia/Kolkata')::DATE;
  v_today TEXT := TO_CHAR(v_date, 'YYYYMMDD');
  v_max_existing BIGINT;
  v_seq BIGINT;
  v_suffix TEXT;
BEGIN
  SELECT COALESCE(MAX((SUBSTRING(booking_number FROM '^BP-' || v_today || '-([0-9]{1,9})$'))::BIGINT), 0)
  INTO v_max_existing
  FROM public.bookings
  WHERE account_id = v_account_id
    AND booking_number ~ ('^BP-' || v_today || '-[0-9]{1,9}$');

  INSERT INTO public.booking_number_counters (account_id, booking_date, last_seq)
  VALUES (v_account_id, v_date, v_max_existing + 1)
  ON CONFLICT (account_id, booking_date) DO UPDATE
  SET last_seq = GREATEST(public.booking_number_counters.last_seq, v_max_existing) + 1
  RETURNING last_seq INTO v_seq;

  v_suffix := CASE
    WHEN v_seq < 1000 THEN LPAD(v_seq::TEXT, 3, '0')
    ELSE v_seq::TEXT
  END;

  RETURN 'BP-' || v_today || '-' || v_suffix;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.generate_booking_number(UUID) TO service_role;

-- 9b. Per-account customer lookup/creation
DROP FUNCTION IF EXISTS public.get_or_create_customer(VARCHAR, VARCHAR, VARCHAR, DATE);
CREATE OR REPLACE FUNCTION public.get_or_create_customer(
  p_phone VARCHAR(15),
  p_name VARCHAR(100) DEFAULT NULL,
  p_email VARCHAR(100) DEFAULT NULL,
  p_dob DATE DEFAULT NULL,
  p_account_id UUID DEFAULT public.default_account_id()
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_account_id UUID := COALESCE(p_account_id, public.default_account_id());
  v_customer_id UUID;
BEGIN
  SELECT id INTO v_customer_id
  FROM public.customers
  WHERE account_id = v_account_id
    AND phone = p_phone;

  IF v_customer_id IS NULL THEN
    INSERT INTO public.customers (account_id, phone, name, email, date_of_birth)
    VALUES (v_account_id, p_phone, COALESCE(p_name, 'Customer'), p_email, p_dob)
    RETURNING id INTO v_customer_id;
  ELSE
    IF p_name IS NOT NULL OR p_email IS NOT NULL OR p_dob IS NOT NULL THEN
      UPDATE public.customers
      SET
        name = COALESCE(p_name, name),
        email = COALESCE(p_email, email),
        date_of_birth = COALESCE(p_dob, date_of_birth),
        updated_at = NOW()
      WHERE id = v_customer_id;
    END IF;
  END IF;

  RETURN v_customer_id;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.get_or_create_customer(VARCHAR, VARCHAR, VARCHAR, DATE, UUID) TO service_role;

-- 9c. Per-account OTP session functions (so phone session on Branch A cannot authenticate on Branch B)
DROP FUNCTION IF EXISTS public.begin_otp_session(VARCHAR, VARCHAR, TIMESTAMPTZ, INT, INT, INT, BOOLEAN, VARCHAR, TEXT);
CREATE OR REPLACE FUNCTION public.begin_otp_session(
  p_phone VARCHAR(15),
  p_otp_hash VARCHAR(255),
  p_otp_expires_at TIMESTAMPTZ,
  p_max_per_hour INT,
  p_cooldown_seconds INT,
  p_max_resends INT,
  p_is_resend BOOLEAN DEFAULT false,
  p_ip_address VARCHAR(45) DEFAULT NULL,
  p_user_agent TEXT DEFAULT NULL,
  p_account_id UUID DEFAULT public.default_account_id()
)
RETURNS TABLE (
  outcome TEXT,
  session_id UUID,
  expires_at TIMESTAMPTZ,
  next_allowed_at TIMESTAMPTZ,
  seconds_remaining INT,
  resends_used INT
)
LANGUAGE plpgsql
AS $$
DECLARE
  v_account_id UUID := COALESCE(p_account_id, public.default_account_id());
  v_prev RECORD;
  v_resends INT := 0;
  v_count INT;
  v_oldest TIMESTAMPTZ;
  v_last_sent TIMESTAMPTZ;
  v_elapsed INT;
  v_new_id UUID;
  v_max_per_hour INT := COALESCE(p_max_per_hour, 3);
  v_cooldown INT := COALESCE(p_cooldown_seconds, 60);
  v_max_resends INT := COALESCE(p_max_resends, 3);
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('otp_send:' || v_account_id::TEXT || ':' || COALESCE(p_phone, '')));

  SELECT s.id, s.resend_count
  INTO v_prev
  FROM public.otp_sessions s
  WHERE s.account_id = v_account_id
    AND s.phone = p_phone
    AND s.send_status <> 'failed'
    AND s.created_at > NOW() - INTERVAL '1 hour'
  ORDER BY s.created_at DESC
  LIMIT 1;

  IF FOUND THEN
    v_resends := v_prev.resend_count;
  END IF;

  IF p_is_resend AND v_resends >= v_max_resends THEN
    RETURN QUERY SELECT 'resend_limit'::TEXT, NULL::UUID, NULL::TIMESTAMPTZ, NULL::TIMESTAMPTZ, 0, v_resends;
    RETURN;
  END IF;

  SELECT COUNT(*), MIN(s.created_at)
  INTO v_count, v_oldest
  FROM public.otp_sessions s
  WHERE s.account_id = v_account_id
    AND s.phone = p_phone
    AND s.created_at > NOW() - INTERVAL '1 hour'
    AND s.send_status <> 'failed';

  IF v_count >= v_max_per_hour THEN
    RETURN QUERY SELECT
      'rate_limited'::TEXT,
      NULL::UUID,
      NULL::TIMESTAMPTZ,
      v_oldest + INTERVAL '1 hour',
      0,
      v_resends;
    RETURN;
  END IF;

  SELECT MAX(s.otp_sent_at)
  INTO v_last_sent
  FROM public.otp_sessions s
  WHERE s.account_id = v_account_id
    AND s.phone = p_phone
    AND s.send_status <> 'failed';

  IF v_last_sent IS NOT NULL THEN
    v_elapsed := FLOOR(EXTRACT(EPOCH FROM (NOW() - v_last_sent)))::INT;
    IF v_elapsed < v_cooldown THEN
      RETURN QUERY SELECT
        'cooldown'::TEXT,
        NULL::UUID,
        NULL::TIMESTAMPTZ,
        v_last_sent + make_interval(secs => v_cooldown),
        v_cooldown - v_elapsed,
        v_resends;
      RETURN;
    END IF;
  END IF;

  UPDATE public.otp_sessions
  SET is_active = false, updated_at = NOW()
  WHERE account_id = v_account_id
    AND phone = p_phone
    AND is_active = true;

  IF p_is_resend THEN
    v_resends := v_resends + 1;
  END IF;

  INSERT INTO public.otp_sessions (
    account_id, phone, otp_hash, otp_sent_at, otp_expires_at, otp_attempts,
    is_active, is_verified, resend_count, last_resend_at,
    send_status, ip_address, user_agent
  ) VALUES (
    v_account_id, p_phone, p_otp_hash, NOW(), p_otp_expires_at, 0,
    true, false, v_resends,
    CASE WHEN p_is_resend THEN NOW() ELSE NULL END,
    'pending', p_ip_address, p_user_agent
  )
  RETURNING id INTO v_new_id;

  RETURN QUERY SELECT 'ok'::TEXT, v_new_id, p_otp_expires_at, NULL::TIMESTAMPTZ, 0, v_resends;
END;
$$;

DROP FUNCTION IF EXISTS public.consume_otp_attempt(VARCHAR, VARCHAR, INT);
CREATE OR REPLACE FUNCTION public.consume_otp_attempt(
  p_phone VARCHAR(15),
  p_otp_hash VARCHAR(255),
  p_max_attempts INT,
  p_account_id UUID DEFAULT public.default_account_id()
)
RETURNS TABLE (
  outcome TEXT,
  session_id UUID,
  attempts_remaining INT
)
LANGUAGE plpgsql
AS $$
DECLARE
  v_account_id UUID := COALESCE(p_account_id, public.default_account_id());
  v_session RECORD;
  v_attempts INT;
  v_max_attempts INT := COALESCE(p_max_attempts, 3);
BEGIN
  SELECT s.id, s.otp_hash, s.otp_attempts
  INTO v_session
  FROM public.otp_sessions s
  WHERE s.account_id = v_account_id
    AND s.phone = p_phone
    AND s.is_active = true
    AND s.is_verified = false
    AND s.send_status <> 'failed'
    AND s.otp_expires_at > NOW()
  ORDER BY s.created_at DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT 'no_session'::TEXT, NULL::UUID, 0;
    RETURN;
  END IF;

  IF v_session.otp_attempts >= v_max_attempts THEN
    UPDATE public.otp_sessions SET is_active = false, updated_at = NOW()
    WHERE id = v_session.id;
    RETURN QUERY SELECT 'too_many_attempts'::TEXT, v_session.id, 0;
    RETURN;
  END IF;

  v_attempts := v_session.otp_attempts + 1;

  UPDATE public.otp_sessions
  SET otp_attempts = v_attempts, updated_at = NOW()
  WHERE id = v_session.id;

  IF v_session.otp_hash = p_otp_hash THEN
    RETURN QUERY SELECT 'verified'::TEXT, v_session.id, v_max_attempts - v_attempts;
  ELSE
    IF v_attempts >= v_max_attempts THEN
      UPDATE public.otp_sessions SET is_active = false, updated_at = NOW()
      WHERE id = v_session.id;
    END IF;
    RETURN QUERY SELECT 'invalid'::TEXT, v_session.id, v_max_attempts - v_attempts;
  END IF;
END;
$$;

DROP FUNCTION IF EXISTS public.check_otp_rate_limit(VARCHAR);
CREATE OR REPLACE FUNCTION public.check_otp_rate_limit(
  p_phone VARCHAR(15),
  p_account_id UUID DEFAULT public.default_account_id()
)
RETURNS TABLE (
  is_allowed BOOLEAN,
  requests_count INT,
  next_allowed_at TIMESTAMPTZ
)
LANGUAGE plpgsql
AS $$
DECLARE
  v_account_id UUID := COALESCE(p_account_id, public.default_account_id());
  v_count INT;
  v_oldest_request TIMESTAMPTZ;
BEGIN
  SELECT COUNT(*), MIN(created_at)
  INTO v_count, v_oldest_request
  FROM public.otp_sessions
  WHERE account_id = v_account_id
    AND phone = p_phone
    AND created_at > NOW() - INTERVAL '1 hour'
    AND send_status <> 'failed';

  RETURN QUERY
  SELECT
    (v_count < 3) AS is_allowed,
    v_count AS requests_count,
    CASE WHEN v_count >= 3 THEN v_oldest_request + INTERVAL '1 hour' ELSE NULL END AS next_allowed_at;
END;
$$;

DROP FUNCTION IF EXISTS public.validate_session_token(VARCHAR);
CREATE OR REPLACE FUNCTION public.validate_session_token(
  p_session_token_hash VARCHAR(255),
  p_account_id UUID DEFAULT NULL
)
RETURNS TABLE (
  is_valid BOOLEAN,
  phone VARCHAR(15),
  session_expires_at TIMESTAMPTZ,
  account_id UUID
)
LANGUAGE plpgsql
AS $$
DECLARE
  v_session RECORD;
BEGIN
  IF p_session_token_hash IS NULL OR p_session_token_hash = '' THEN
    RETURN QUERY SELECT false, NULL::VARCHAR(15), NULL::TIMESTAMPTZ, NULL::UUID;
    RETURN;
  END IF;

  SELECT s.id, s.phone, s.session_expires_at, s.account_id
  INTO v_session
  FROM public.otp_sessions s
  WHERE s.session_token_hash = p_session_token_hash
    AND (p_account_id IS NULL OR s.account_id = p_account_id)
    AND s.is_active = true
    AND s.is_verified = true
    AND s.session_expires_at > NOW()
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN QUERY SELECT false, NULL::VARCHAR(15), NULL::TIMESTAMPTZ, NULL::UUID;
    RETURN;
  END IF;

  UPDATE public.otp_sessions
  SET session_last_activity = NOW(),
      updated_at = NOW()
  WHERE id = v_session.id;

  RETURN QUERY SELECT true, v_session.phone, v_session.session_expires_at, v_session.account_id;
END;
$$;

REVOKE ALL ON FUNCTION public.begin_otp_session(VARCHAR, VARCHAR, TIMESTAMPTZ, INT, INT, INT, BOOLEAN, VARCHAR, TEXT, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.consume_otp_attempt(VARCHAR, VARCHAR, INT, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.check_otp_rate_limit(VARCHAR, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.validate_session_token(VARCHAR, UUID) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.begin_otp_session(VARCHAR, VARCHAR, TIMESTAMPTZ, INT, INT, INT, BOOLEAN, VARCHAR, TEXT, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.consume_otp_attempt(VARCHAR, VARCHAR, INT, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.check_otp_rate_limit(VARCHAR, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.validate_session_token(VARCHAR, UUID) TO service_role;

-- 9d. Enforce same-account invariant on bookings -> devices in assign_device_slot & assign_specific_device_slot
CREATE OR REPLACE FUNCTION public.enforce_booking_slot_same_account()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_booking_account UUID;
  v_device_account UUID;
BEGIN
  SELECT b.account_id INTO v_booking_account FROM public.bookings b WHERE b.id = NEW.booking_id;
  SELECT d.account_id INTO v_device_account FROM public.devices d WHERE d.id = NEW.device_id;

  IF v_booking_account IS NOT NULL AND v_device_account IS NOT NULL AND v_booking_account <> v_device_account THEN
    RAISE EXCEPTION 'Cross-account device slot assignment is not permitted.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_booking_slot_same_account ON public.booking_device_slots;
CREATE TRIGGER trg_enforce_booking_slot_same_account
  BEFORE INSERT OR UPDATE OF device_id, booking_id ON public.booking_device_slots
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_booking_slot_same_account();

-- 10. Lock down tenants / accounts / account_memberships RLS
ALTER TABLE public.tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.account_memberships ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.tenants FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.accounts FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.account_memberships FROM PUBLIC, anon, authenticated;

GRANT ALL ON TABLE public.tenants TO service_role;
GRANT ALL ON TABLE public.accounts TO service_role;
GRANT ALL ON TABLE public.account_memberships TO service_role;

-- 11. Backfill existing admin/staff auth users to default Break Point Arena account + memberships
DO $$
DECLARE
  v_default_tenant UUID := '00000000-0000-4000-8000-000000000001'::UUID;
  v_default_account UUID := public.default_account_id();
  v_user RECORD;
BEGIN
  FOR v_user IN
    SELECT id, raw_app_meta_data->>'role' AS role
    FROM auth.users
    WHERE raw_app_meta_data->>'role' IN ('admin', 'staff')
  LOOP
    UPDATE auth.users
    SET raw_app_meta_data = raw_app_meta_data
      || jsonb_build_object(
           'tenant_id', COALESCE(raw_app_meta_data->>'tenant_id', v_default_tenant::TEXT),
           'account_id', COALESCE(raw_app_meta_data->>'account_id', v_default_account::TEXT)
         )
    WHERE id = v_user.id;

    INSERT INTO public.account_memberships (user_id, tenant_id, account_id, role)
    VALUES (v_user.id, v_default_tenant, v_default_account, v_user.role)
    ON CONFLICT (user_id, account_id) DO NOTHING;
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
