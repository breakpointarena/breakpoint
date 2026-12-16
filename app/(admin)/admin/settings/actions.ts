'use server'

import { revalidatePath } from 'next/cache'
import { requireAdmin, requireStaff } from '@/lib/auth/require-admin'
import { CACHE_TAGS, invalidateCacheTag } from '@/lib/cache/tags'
import {
  DAY_NAMES,
  ORDERED_DAY_KEYS,
  isValidClockTime,
  normalizeDailyBookingHours,
  type ArenaSettings,
} from '@/lib/settings/arenaSettings'
import { getArenaSettings } from '@/lib/settings/server'
import { supabaseAdmin } from '@/lib/supabase/server'

export async function getArenaSettingsAction() {
  const actor = await requireStaff()
  const settings = await getArenaSettings()
  return {
    success: true as const,
    settings,
    canEdit: actor.role === 'admin',
  }
}

export async function updateArenaSettingsAction(input: ArenaSettings) {
  const actor = await requireAdmin()

  const fallbackOpen = String(input?.shopOpenTime || '14:00').trim()
  const fallbackClose = String(input?.shopCloseTime || '02:00').trim()
  const bookingHoursRestricted = Boolean(input?.bookingHoursRestricted)
  const foodEnabled = Boolean(input?.foodEnabled)
  const accessoriesEnabled = Boolean(input?.accessoriesEnabled)
  const walletEnabled = input?.walletEnabled !== false
  const duePaymentsEnabled = input?.duePaymentsEnabled !== false
  const expensesEnabled = input?.expensesEnabled !== false
  const promoCodesEnabled = input?.promoCodesEnabled !== false
  const happyHoursEnabled = input?.happyHoursEnabled !== false
  const subscriptionEnabled = input?.subscriptionEnabled !== false
  const eventsEnabled = input?.eventsEnabled !== false

  const dailyBookingHours = normalizeDailyBookingHours(
    input?.dailyBookingHours,
    fallbackOpen,
    fallbackClose
  )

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
        food_enabled: foodEnabled,
        accessories_enabled: accessoriesEnabled,
        wallet_enabled: walletEnabled,
        due_payments_enabled: duePaymentsEnabled,
        expenses_enabled: expensesEnabled,
        promo_codes_enabled: promoCodesEnabled,
        happy_hours_enabled: happyHoursEnabled,
        subscription_enabled: subscriptionEnabled,
        events_enabled: eventsEnabled,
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

  return {
    success: true as const,
    settings: {
      bookingHoursRestricted,
      shopOpenTime,
      shopCloseTime,
      dailyBookingHours,
      foodEnabled,
      accessoriesEnabled,
      walletEnabled,
      duePaymentsEnabled,
      expensesEnabled,
      promoCodesEnabled,
      happyHoursEnabled,
      subscriptionEnabled,
      eventsEnabled,
    } satisfies ArenaSettings,
  }
}
