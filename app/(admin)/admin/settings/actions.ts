'use server'

import { revalidatePath } from 'next/cache'
import { requireAdmin, requireStaff } from '@/lib/auth/require-admin'
import { CACHE_TAGS, invalidateCacheTag } from '@/lib/cache/tags'
import {
  clampArenaSettingsToPackage,
  DAY_NAMES,
  getEffectiveSettingsForRole,
  ORDERED_DAY_KEYS,
  isValidClockTime,
  normalizeDailyBookingHours,
  type ArenaSettings,
} from '@/lib/settings/arenaSettings'
import { getRawBranchArenaSettings } from '@/lib/settings/server'
import { supabaseAdmin } from '@/lib/supabase/server'
import { resolveCurrentTenantAccount } from '@/lib/tenant/resolve'

export async function getArenaSettingsAction() {
  const [actor, settings, tenant] = await Promise.all([
    requireStaff(),
    getRawBranchArenaSettings(),
    resolveCurrentTenantAccount(),
  ])
  return {
    success: true as const,
    settings,
    effectiveSettings: getEffectiveSettingsForRole(settings, tenant.allowedModules, actor.role),
    role: actor.role,
    canEdit: actor.role === 'admin' || actor.role === 'super_admin',
  }
}

export async function updateArenaSettingsAction(input: ArenaSettings) {
  const actor = await requireAdmin()
  const tenant = await resolveCurrentTenantAccount()

  const fallbackOpen = String(input?.shopOpenTime || '14:00').trim()
  const fallbackClose = String(input?.shopCloseTime || '02:00').trim()
  const bookingHoursRestricted = Boolean(input?.bookingHoursRestricted)
  const rawSettings: ArenaSettings = {
    bookingHoursRestricted,
    shopOpenTime: fallbackOpen,
    shopCloseTime: fallbackClose,
    dailyBookingHours: normalizeDailyBookingHours(
      input?.dailyBookingHours,
      fallbackOpen,
      fallbackClose
    ),
    reportsEnabled: input?.reportsEnabled !== false,
    foodEnabled: Boolean(input?.foodEnabled),
    accessoriesEnabled: Boolean(input?.accessoriesEnabled),
    walletEnabled: input?.walletEnabled !== false,
    duePaymentsEnabled: input?.duePaymentsEnabled !== false,
    expensesEnabled: input?.expensesEnabled !== false,
    promoCodesEnabled: input?.promoCodesEnabled !== false,
    happyHoursEnabled: input?.happyHoursEnabled !== false,
    subscriptionEnabled: input?.subscriptionEnabled !== false,
    eventsEnabled: input?.eventsEnabled !== false,
    staffDashboardVisible: input?.staffDashboardVisible !== false,
    staffRevenueVisible: input?.staffRevenueVisible !== false,
    staffDeleteBookings: Boolean(input?.staffDeleteBookings),
    staffManageAccessories: Boolean(input?.staffManageAccessories),
    staffAdjustWallet: Boolean(input?.staffAdjustWallet),
    staffManageEvents: Boolean(input?.staffManageEvents),
    staffRestrictQuickFilters: Boolean(input?.staffRestrictQuickFilters),
  }
  const clamped = clampArenaSettingsToPackage(rawSettings, tenant.allowedModules)
  const dailyBookingHours = clamped.dailyBookingHours

  for (const key of ORDERED_DAY_KEYS) {
    const day = dailyBookingHours[key]
    if (!isValidClockTime(day.openTime) || !isValidClockTime(day.closeTime)) {
      return {
        success: false as const,
        error: `Choose valid opening and closing times for ${DAY_NAMES[key].full}.`,
      }
    }
    if (bookingHoursRestricted && day.enabled && day.openTime === day.closeTime) {
      return {
        success: false as const,
        error: `${DAY_NAMES[key].full} open and close times cannot be the same.`,
      }
    }
  }

  const firstEnabledDay =
    ORDERED_DAY_KEYS.map((key) => dailyBookingHours[key]).find((day) => day.enabled) ??
    dailyBookingHours['1']
  const shopOpenTime = firstEnabledDay.openTime
  const shopCloseTime = firstEnabledDay.closeTime

  const { error } = await (supabaseAdmin as any)
    .from('arena_settings')
    .upsert(
      {
        account_id: actor.accountId,
        booking_hours_restricted: bookingHoursRestricted,
        shop_open_time: shopOpenTime,
        shop_close_time: shopCloseTime,
        daily_booking_hours: dailyBookingHours,
        reports_enabled: clamped.reportsEnabled,
        food_enabled: clamped.foodEnabled,
        accessories_enabled: clamped.accessoriesEnabled,
        wallet_enabled: clamped.walletEnabled,
        due_payments_enabled: clamped.duePaymentsEnabled,
        expenses_enabled: clamped.expensesEnabled,
        promo_codes_enabled: clamped.promoCodesEnabled,
        happy_hours_enabled: clamped.happyHoursEnabled,
        subscription_enabled: clamped.subscriptionEnabled,
        events_enabled: clamped.eventsEnabled,
        staff_dashboard_visible: clamped.staffDashboardVisible,
        staff_revenue_visible: clamped.staffRevenueVisible,
        staff_delete_bookings: clamped.staffDeleteBookings,
        staff_manage_accessories: clamped.staffManageAccessories,
        staff_adjust_wallet: clamped.staffAdjustWallet,
        staff_manage_events: clamped.staffManageEvents,
        staff_restrict_quick_filters: clamped.staffRestrictQuickFilters,
        updated_at: new Date().toISOString(),
        updated_by: actor.userId,
      },
      { onConflict: 'account_id' }
    )

  if (error) {
    console.error('Could not save arena settings:', error)
    return { success: false as const, error: error.message || 'Could not save settings.' }
  }

  invalidateCacheTag(CACHE_TAGS.arenaSettings)
  revalidatePath('/')
  revalidatePath('/food')
  revalidatePath('/events')
  revalidatePath('/wallet')
  revalidatePath('/subscription')
  revalidatePath('/my-subscription')
  revalidatePath('/booking/slots-v2')
  revalidatePath('/booking/auth')
  revalidatePath('/admin/settings')
  revalidatePath('/admin/dashboard')
  revalidatePath('/admin/bookings')
  revalidatePath('/admin/due-payments')
  revalidatePath('/admin/food')
  revalidatePath('/admin/snooker-shop')
  revalidatePath('/admin/wallet-credits')
  revalidatePath('/admin/promo-code')
  revalidatePath('/admin/happy-hours')
  revalidatePath('/admin/subscription')
  revalidatePath('/admin/events')
  revalidatePath('/admin/expenses/add')
  revalidatePath('/admin/reports')

  const persistedSettings: ArenaSettings = {
    ...clamped,
    shopOpenTime,
    shopCloseTime,
  }

  return {
    success: true as const,
    settings: persistedSettings,
  }
}
