# White-Label Customer Deployment Guide (Vercel + Supabase)

Step-by-step instructions to launch a brand-new club (e.g. `2KClub`) from `feat/white-label-branding` with their own branding, custom domain, clean database, and online payments disabled.

---

## Step 1: Add the Customer's Logo
1. Save the customer's square PNG logo inside `public/` (e.g. `public/2kclub-logo.png`).
2. Commit and push to your deployment branch (`feat/white-label-branding` or `main`).

## Step 2: Create a Clean Supabase Project
1. Go to [Supabase Dashboard](https://supabase.com/dashboard) → **New Project** (e.g. `2kclub-prod`).
2. In **Project Settings → API**, copy:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY`
3. Push all database migrations from the repository root:
   ```powershell
   npx supabase link --project-ref <NEW_PROJECT_REF>
   npx supabase db push
   ```

## Step 3: Create the Club's Admin Login
1. In the new Supabase project, go to **Authentication → Users → Add user** (e.g. `admin@2kclub.in`, check **Auto Confirm User**).
2. In Supabase **SQL Editor**, assign the admin role:
   ```sql
   UPDATE auth.users
   SET raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"role": "admin"}'::jsonb
   WHERE email = 'admin@2kclub.in';
   ```

## Step 4: Create a Vercel Project & Set Environment Variables
1. Go to [Vercel Dashboard](https://vercel.com) → **Add New → Project** → import `breakpointarena/breakpoint`.
2. In **Project Settings → Git**, ensure the Production Branch matches your branch (`feat/white-label-branding` or `main`).
3. Add these **Environment Variables**:
   - **Supabase:** `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
   - **White-Label Branding:**
     - `NEXT_PUBLIC_BRAND_NAME=2KClub`
     - `NEXT_PUBLIC_BRAND_SHORT_NAME=2KClub`
     - `NEXT_PUBLIC_BRAND_TAGLINE=Snooker & Gaming Lounge`
     - `NEXT_PUBLIC_BRAND_LOGO_URL=/2kclub-logo.png`
     - `NEXT_PUBLIC_BRAND_ADMIN_EMAIL_PLACEHOLDER=admin@2kclub.in`
     - `NEXT_PUBLIC_APP_URL=https://app.2kclub.in`
   - **Disable Online Payments (do NOT set any Razorpay keys):**
     - `NEXT_PUBLIC_ONLINE_PAYMENTS_ENABLED=false`
   - **Secrets & OTP:**
     - `SESSION_SECRET=<random-32+-char-string>`
     - `OTP_HASH_SECRET=<random-32+-char-string>`
     - `MSG91_TEST_MODE=true`
4. Click **Deploy**.

## Step 5: Connect Their Domain
1. In **Vercel → Settings → Domains**, add their domain (e.g. `app.2kclub.in`).
2. Add the **CNAME** DNS record shown by Vercel (`cname.vercel-dns.com`) in their domain provider.

## Step 6: Configure the Club & Verify
1. Log into `https://app.2kclub.in/admin/login` with `admin@2kclub.in`.
2. Set opening hours & feature toggles in **Settings**, add tables/stations in **Devices**, and test a walk-in booking + desk checkout.
3. Verify `/booking`, `/food/checkout` (non-tab), `/subscription`, and `/wallet` show the **Online payment disabled** notice and no "Break Point Arena" branding appears.
