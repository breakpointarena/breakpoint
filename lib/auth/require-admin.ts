/**
 * Server-side authorization for admin server actions.
 *
 * Server actions are ordinary HTTP endpoints. Middleware guards *page*
 * navigations, but it is not a substitute for checking the caller inside the
 * action itself: any bug or gap in the matcher, and every admin operation is
 * exposed. These guards are the layer that actually decides.
 *
 * Roles come from `app_metadata`, never `user_metadata` - see resolveRole().
 */

import 'server-only';

import { cache } from 'react';
import { cookies } from 'next/headers';
import { createServerClient } from '@supabase/ssr';
import type { ArenaSettings } from '@/lib/settings/arenaSettings';
import { getArenaSettingsForRole } from '@/lib/settings/server';
import { resolveCurrentTenantAccount } from '@/lib/tenant/resolve';
import { rawSupabaseAdmin as supabaseAdmin } from '@/lib/supabase/raw';

export type StaffRole = 'super_admin' | 'admin' | 'staff';

export interface StaffActor {
  userId: string;
  role: StaffRole;
  tenantId: string;
  accountId: string;
}

export class AuthorizationError extends Error {
  constructor(message = 'Not authorised to perform this action.') {
    super(message);
    this.name = 'AuthorizationError';
  }
}

/**
 * Reads the caller's role from a verified Supabase session.
 *
 * getUser() rather than getSession(): getSession() decodes whatever is in the
 * cookie without guaranteeing it is revalidated against the auth server, so it
 * must not be the basis of an access decision.
 *
 * The role is read from `app_metadata` only. `user_metadata` is writable by the
 * user themselves via supabase.auth.updateUser(), so trusting it would let any
 * signed-in staff member promote themselves to admin.
 *
 * Memoised per request: getUser() is a network call to the auth server, so an
 * action that checks more than once - directly or through a helper - should not
 * pay for it twice.
 */
const resolveRole = cache(async function resolveRole(): Promise<StaffActor | null> {
  const cookieStore = await cookies();

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        /**
         * Server actions can write cookies, so a token refreshed here is kept.
         */
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {
            // Called from a Server Component, where cookies are read-only.
          }
        },
      },
    }
  );

  const [authResult, tenantCtx] = await Promise.all([
    supabase.auth.getUser(),
    resolveCurrentTenantAccount(),
  ]);

  const {
    data: { user },
    error,
  } = authResult;

  if (error || !user) return null;

  const role = user.app_metadata?.role;
  if (role === 'super_admin') {
    return {
      userId: user.id,
      role: 'super_admin',
      tenantId: tenantCtx.tenantId,
      accountId: tenantCtx.accountId,
    };
  }

  if (role !== 'admin' && role !== 'staff') return null;

  // Verify this user belongs to the currently resolved branch account.
  const metaAccountId = user.app_metadata?.account_id;
  if (metaAccountId && metaAccountId === tenantCtx.accountId) {
    return {
      userId: user.id,
      role,
      tenantId: tenantCtx.tenantId,
      accountId: tenantCtx.accountId,
    };
  }

  const { data: membership } = await supabaseAdmin
    .from('account_memberships')
    .select('role')
    .eq('user_id', user.id)
    .eq('account_id', tenantCtx.accountId)
    .maybeSingle();

  if (membership) {
    return {
      userId: user.id,
      role: (membership.role === 'admin' ? 'admin' : 'staff') as StaffRole,
      tenantId: tenantCtx.tenantId,
      accountId: tenantCtx.accountId,
    };
  }

  // Tenant-level admin (multi-branch owner) can manage branches in their tenant.
  const metaTenantId = user.app_metadata?.tenant_id;
  if (role === 'admin' && metaTenantId && metaTenantId === tenantCtx.tenantId && !metaAccountId) {
    return {
      userId: user.id,
      role: 'admin',
      tenantId: tenantCtx.tenantId,
      accountId: tenantCtx.accountId,
    };
  }

  return null;
});

/** Any staff member (super_admin, admin, or staff) for the active branch account. */
export async function requireStaff(): Promise<StaffActor> {
  const actor = await resolveRole();

  if (!actor) {
    throw new AuthorizationError('You must be signed in as staff to do that.');
  }

  return actor;
}

/** Branch administrators (and super_admin) only - used for revenue and owner-level actions. */
export async function requireAdmin(): Promise<StaffActor> {
  const actor = await resolveRole();

  if (!actor) {
    throw new AuthorizationError('You must be signed in as staff to do that.');
  }

  if (actor.role !== 'admin' && actor.role !== 'super_admin') {
    throw new AuthorizationError('This action is restricted to administrators.');
  }

  return actor;
}

export type StaffPermissionFlag =
  | 'reportsEnabled'
  | 'staffDeleteBookings'
  | 'staffManageAccessories'
  | 'staffAdjustWallet'
  | 'staffManageEvents';

/**
 * Allows Admin / Super Admin (within package), OR Staff when the club admin
 * explicitly enabled that staff permission flag in `/admin/settings`.
 */
export async function requireAdminOrStaffPermission(
  permission: StaffPermissionFlag
): Promise<StaffActor> {
  const actor = await requireStaff();
  if (actor.role === 'admin' || actor.role === 'super_admin') {
    const tenant = await resolveCurrentTenantAccount();
    if (permission === 'reportsEnabled' && !tenant.allowedModules.reportsEnabled) {
      throw new AuthorizationError('Reports are not included in this club package.');
    }
    if (permission === 'staffManageAccessories' && !tenant.allowedModules.accessoriesEnabled) {
      throw new AuthorizationError('Accessories are not included in this club package.');
    }
    if (permission === 'staffAdjustWallet' && !tenant.allowedModules.walletEnabled) {
      throw new AuthorizationError('Wallet Credits are not included in this club package.');
    }
    if (permission === 'staffManageEvents' && !tenant.allowedModules.eventsEnabled) {
      throw new AuthorizationError('Events are not included in this club package.');
    }
    return actor;
  }

  const settings: ArenaSettings = await getArenaSettingsForRole(actor.role);
  if (!settings[permission]) {
    throw new AuthorizationError('This action requires administrator permission.');
  }
  return actor;
}

/** Platform super-administrator only (manages tenants, trials, and branches). */
export async function requireSuperAdmin(): Promise<{ userId: string }> {
  const cookieStore = await cookies();
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {
            // Read-only inside Server Component render
          }
        },
      },
    }
  );

  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user || user.app_metadata?.role !== 'super_admin') {
    throw new AuthorizationError('Platform super-admin access required.');
  }

  return { userId: user.id };
}
