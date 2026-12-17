import 'server-only'

import { supabaseAdmin } from '@/lib/supabase/server'
import { CACHE_TAGS, createCachedQuery } from '@/lib/cache/tags'
import { resolveCurrentTenantAccount } from '@/lib/tenant/resolve'
import {
  clampArenaSettingsToPackage,
  DEFAULT_ARENA_SETTINGS,
  getEffectiveSettingsForRole,
  isValidClockTime,
  normalizeDailyBookingHours,
  type ArenaSettings,
} from '@/lib/settings/arenaSettings'

const fetchCachedArenaSettings = createCachedQuery(
  async (): Promise<ArenaSettings> => {
    const { data, error } = await (supabaseAdmin as any)
      .from('arena_settings')
      .select(
        'booking_hours_restricted, shop_open_time, shop_close_time, daily_booking_hours, reports_enabled, food_enabled, accessories_enabled, wallet_enabled, due_payments_enabled, expenses_enabled, promo_codes_enabled, happy_hours_enabled, subscription_enabled, events_enabled, staff_dashboard_visible, staff_revenue_visible, staff_delete_bookings, staff_manage_accessories, staff_adjust_wallet, staff_manage_events, staff_restrict_quick_filters'
      )
      .maybeSingle()

    if (error || !data) {
      if (error && !String(error.message || '').includes('arena_settings')) {
        console.error('Could not load arena_settings:', error.message)
      }
      return DEFAULT_ARENA_SETTINGS
    }

    const shopOpenTime = isValidClockTime(data.shop_open_time)
      ? data.shop_open_time
      : DEFAULT_ARENA_SETTINGS.shopOpenTime
    const shopCloseTime = isValidClockTime(data.shop_close_time)
      ? data.shop_close_time
      : DEFAULT_ARENA_SETTINGS.shopCloseTime

    return {
      bookingHoursRestricted: Boolean(data.booking_hours_restricted),
      shopOpenTime,
      shopCloseTime,
      dailyBookingHours: normalizeDailyBookingHours(
        data.daily_booking_hours,
        shopOpenTime,
        shopCloseTime
      ),
      reportsEnabled: data.reports_enabled !== false,
      foodEnabled: data.food_enabled !== false,
      accessoriesEnabled: data.accessories_enabled !== false,
      walletEnabled: data.wallet_enabled !== false,
      duePaymentsEnabled: data.due_payments_enabled !== false,
      expensesEnabled: data.expenses_enabled !== false,
      promoCodesEnabled: data.promo_codes_enabled !== false,
      happyHoursEnabled: data.happy_hours_enabled !== false,
      subscriptionEnabled: data.subscription_enabled !== false,
      eventsEnabled: data.events_enabled !== false,
      staffDashboardVisible: data.staff_dashboard_visible !== false,
      staffRevenueVisible: data.staff_revenue_visible !== false,
      staffDeleteBookings: Boolean(data.staff_delete_bookings),
      staffManageAccessories: Boolean(data.staff_manage_accessories),
      staffAdjustWallet: Boolean(data.staff_adjust_wallet),
      staffManageEvents: Boolean(data.staff_manage_events),
      staffRestrictQuickFilters: Boolean(data.staff_restrict_quick_filters),
    }
  },
  ['arena-settings'],
  { tags: [CACHE_TAGS.arenaSettings], revalidate: 3600 }
)

/** Raw branch settings (used by `/admin/settings` editor, clamped to Super Admin package). */
export async function getRawBranchArenaSettings(): Promise<ArenaSettings> {
  const [settings, tenant] = await Promise.all([
    fetchCachedArenaSettings().catch(() => DEFAULT_ARENA_SETTINGS),
    resolveCurrentTenantAccount().catch(() => null),
  ])
  return tenant ? clampArenaSettingsToPackage(settings, tenant.allowedModules) : settings
}

/**
 * Customer / Club-Admin level settings: obeys Super Admin's tenant package
 * ceiling so hiding a tab from Staff never hides it from the Admin or customers.
 */
export async function getArenaSettings(): Promise<ArenaSettings> {
  const [settings, tenant] = await Promise.all([
    fetchCachedArenaSettings().catch(() => DEFAULT_ARENA_SETTINGS),
    resolveCurrentTenantAccount().catch(() => null),
  ])
  return tenant ? getEffectiveSettingsForRole(settings, tenant.allowedModules, 'admin') : settings
}

/** Role-aware branch settings: Admin gets full package; Staff obeys `/admin/settings`. */
export async function getArenaSettingsForRole(
  role: string | null | undefined
): Promise<ArenaSettings> {
  const [settings, tenant] = await Promise.all([
    fetchCachedArenaSettings().catch(() => DEFAULT_ARENA_SETTINGS),
    resolveCurrentTenantAccount().catch(() => null),
  ])
  return tenant ? getEffectiveSettingsForRole(settings, tenant.allowedModules, role) : settings
}
