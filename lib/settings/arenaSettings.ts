import type { PackageModules } from '@/lib/tenant/packages'

export const MINUTES_PER_DAY = 24 * 60

export type DayOfWeekKey = '0' | '1' | '2' | '3' | '4' | '5' | '6'

export interface DayBookingSchedule {
  enabled: boolean
  /** 24h "HH:MM" in arena local clock (e.g. "14:00" = 2:00 PM) */
  openTime: string
  /** 24h "HH:MM" in arena local clock; if <= openTime (and unequal) it wraps past midnight (e.g. "02:00" = 2:00 AM) */
  closeTime: string
}

export type DailyBookingHours = Record<DayOfWeekKey, DayBookingSchedule>

export const ORDERED_DAY_KEYS: DayOfWeekKey[] = ['1', '2', '3', '4', '5', '6', '0']

export const DAY_NAMES: Record<DayOfWeekKey, { full: string; short: string }> = {
  '0': { full: 'Sunday', short: 'Sun' },
  '1': { full: 'Monday', short: 'Mon' },
  '2': { full: 'Tuesday', short: 'Tue' },
  '3': { full: 'Wednesday', short: 'Wed' },
  '4': { full: 'Thursday', short: 'Thu' },
  '5': { full: 'Friday', short: 'Fri' },
  '6': { full: 'Saturday', short: 'Sat' },
}

export interface ArenaSettings {
  bookingHoursRestricted: boolean
  /** Default/fallback 24h "HH:MM" open time */
  shopOpenTime: string
  /** Default/fallback 24h "HH:MM" close time */
  shopCloseTime: string
  /** Per-day schedule indexed by JS weekday ('0'=Sun .. '6'=Sat) */
  dailyBookingHours: DailyBookingHours
  reportsEnabled: boolean
  foodEnabled: boolean
  accessoriesEnabled: boolean
  walletEnabled: boolean
  duePaymentsEnabled: boolean
  expensesEnabled: boolean
  promoCodesEnabled: boolean
  happyHoursEnabled: boolean
  subscriptionEnabled: boolean
  eventsEnabled: boolean
  staffDashboardVisible: boolean
  staffRevenueVisible: boolean
  staffDeleteBookings: boolean
  staffManageAccessories: boolean
  staffAdjustWallet: boolean
  staffManageEvents: boolean
  staffRestrictQuickFilters: boolean
}

export function buildUniformDailyHours(
  openTime = '14:00',
  closeTime = '02:00',
  enabled = true
): DailyBookingHours {
  return {
    '0': { enabled, openTime, closeTime },
    '1': { enabled, openTime, closeTime },
    '2': { enabled, openTime, closeTime },
    '3': { enabled, openTime, closeTime },
    '4': { enabled, openTime, closeTime },
    '5': { enabled, openTime, closeTime },
    '6': { enabled, openTime, closeTime },
  }
}

export const DEFAULT_ARENA_SETTINGS: ArenaSettings = {
  bookingHoursRestricted: false,
  shopOpenTime: '14:00',
  shopCloseTime: '02:00',
  dailyBookingHours: buildUniformDailyHours('14:00', '02:00', true),
  reportsEnabled: true,
  foodEnabled: true,
  accessoriesEnabled: true,
  walletEnabled: true,
  duePaymentsEnabled: true,
  expensesEnabled: true,
  promoCodesEnabled: true,
  happyHoursEnabled: true,
  subscriptionEnabled: true,
  eventsEnabled: true,
  staffDashboardVisible: true,
  staffRevenueVisible: true,
  staffDeleteBookings: false,
  staffManageAccessories: false,
  staffAdjustWallet: false,
  staffManageEvents: false,
  staffRestrictQuickFilters: false,
}

export function isValidHalfHourClock(value: string): boolean {
  return /^([01]\d|2[0-3]):(00|30)$/.test(String(value || '').trim())
}

/** Clamps branch-level module switches to the tenant package's allowed ceiling. */
export function clampArenaSettingsToPackage(
  settings: ArenaSettings,
  allowedModules: PackageModules
): ArenaSettings {
  return {
    ...settings,
    reportsEnabled: Boolean(settings.reportsEnabled && allowedModules.reportsEnabled),
    foodEnabled: Boolean(settings.foodEnabled && allowedModules.foodEnabled),
    accessoriesEnabled: Boolean(settings.accessoriesEnabled && allowedModules.accessoriesEnabled),
    walletEnabled: Boolean(settings.walletEnabled && allowedModules.walletEnabled),
    duePaymentsEnabled: Boolean(settings.duePaymentsEnabled && allowedModules.duePaymentsEnabled),
    expensesEnabled: Boolean(settings.expensesEnabled && allowedModules.expensesEnabled),
    promoCodesEnabled: Boolean(settings.promoCodesEnabled && allowedModules.promoCodesEnabled),
    happyHoursEnabled: Boolean(settings.happyHoursEnabled && allowedModules.happyHoursEnabled),
    subscriptionEnabled: Boolean(settings.subscriptionEnabled && allowedModules.subscriptionEnabled),
    eventsEnabled: Boolean(settings.eventsEnabled && allowedModules.eventsEnabled),
    staffManageAccessories: Boolean(settings.staffManageAccessories && allowedModules.accessoriesEnabled),
    staffAdjustWallet: Boolean(settings.staffAdjustWallet && allowedModules.walletEnabled),
    staffManageEvents: Boolean(settings.staffManageEvents && allowedModules.eventsEnabled),
    staffRestrictQuickFilters: Boolean(settings.staffRestrictQuickFilters),
  }
}

/**
 * Resolves effective feature visibility for a signed-in operator:
 * - Admin / Super Admin ALWAYS see every module & action enabled by their Super Admin package.
 * - Staff only see modules, grids, and actions enabled for staff in `/admin/settings` (within the package).
 */
export function getEffectiveSettingsForRole(
  settings: ArenaSettings,
  allowedModules: PackageModules,
  role: string | null | undefined
): ArenaSettings {
  const clamped = clampArenaSettingsToPackage(settings, allowedModules)
  if (role === 'admin' || role === 'super_admin') {
    return {
      ...clamped,
      reportsEnabled: allowedModules.reportsEnabled,
      foodEnabled: allowedModules.foodEnabled,
      accessoriesEnabled: allowedModules.accessoriesEnabled,
      walletEnabled: allowedModules.walletEnabled,
      duePaymentsEnabled: allowedModules.duePaymentsEnabled,
      expensesEnabled: allowedModules.expensesEnabled,
      promoCodesEnabled: allowedModules.promoCodesEnabled,
      happyHoursEnabled: allowedModules.happyHoursEnabled,
      subscriptionEnabled: allowedModules.subscriptionEnabled,
      eventsEnabled: allowedModules.eventsEnabled,
      staffDashboardVisible: true,
      staffRevenueVisible: true,
      staffDeleteBookings: true,
      staffManageAccessories: allowedModules.accessoriesEnabled,
      staffAdjustWallet: allowedModules.walletEnabled,
      staffManageEvents: allowedModules.eventsEnabled,
      staffRestrictQuickFilters: false,
    }
  }
  return clamped
}

export function isValidClockTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(String(value || '').trim())
}

export function normalizeDailyBookingHours(
  raw: unknown,
  fallbackOpen = DEFAULT_ARENA_SETTINGS.shopOpenTime,
  fallbackClose = DEFAULT_ARENA_SETTINGS.shopCloseTime
): DailyBookingHours {
  const safeOpen = isValidClockTime(fallbackOpen) ? fallbackOpen : DEFAULT_ARENA_SETTINGS.shopOpenTime
  const safeClose = isValidClockTime(fallbackClose) ? fallbackClose : DEFAULT_ARENA_SETTINGS.shopCloseTime
  const source = raw && typeof raw === 'object' ? (raw as Record<string, any>) : {}
  const result = buildUniformDailyHours(safeOpen, safeClose, true)

  for (const key of ORDERED_DAY_KEYS) {
    const entry = source[key]
    if (!entry || typeof entry !== 'object') continue
    const openCandidate = String(entry.openTime ?? '').trim()
    const closeCandidate = String(entry.closeTime ?? '').trim()
    result[key] = {
      enabled: entry.enabled !== false,
      openTime: isValidClockTime(openCandidate) ? openCandidate : safeOpen,
      closeTime: isValidClockTime(closeCandidate) ? closeCandidate : safeClose,
    }
  }

  return result
}

export function clockToMinutes(clock24: string): number {
  const match = /^([01]\d|2[0-3]):([0-5]\d)/.exec(String(clock24 || '').trim())
  if (!match) return 0
  return Number(match[1]) * 60 + Number(match[2])
}

export function formatClock24To12(clock24: string): string {
  const total = clockToMinutes(clock24)
  const hours = Math.floor(total / 60)
  const mins = total % 60
  const period = hours >= 12 ? 'PM' : 'AM'
  const hour12 = hours === 0 ? 12 : hours > 12 ? hours - 12 : hours
  return `${hour12}:${String(mins).padStart(2, '0')} ${period}`
}

export function getDayOfWeekKeyFromDate(dateOrIso?: Date | string | null): DayOfWeekKey | null {
  if (!dateOrIso) return null
  if (typeof dateOrIso === 'string') {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateOrIso.trim())
    if (!match) return null
    const dayIndex = new Date(
      Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
    ).getUTCDay()
    return String(dayIndex) as DayOfWeekKey
  }
  if (dateOrIso instanceof Date && !Number.isNaN(dateOrIso.getTime())) {
    return String(dateOrIso.getDay()) as DayOfWeekKey
  }
  return null
}

function getSchedulePairForDate(
  settings: Pick<ArenaSettings, 'shopOpenTime' | 'shopCloseTime'> & {
    dailyBookingHours?: DailyBookingHours
  },
  dateOrIso?: Date | string | null
): { dayKey: DayOfWeekKey | null; today: DayBookingSchedule; prevDay: DayBookingSchedule } {
  const dayKey = getDayOfWeekKeyFromDate(dateOrIso)
  if (!dayKey || !settings.dailyBookingHours) {
    const fallback: DayBookingSchedule = {
      enabled: true,
      openTime: settings.shopOpenTime,
      closeTime: settings.shopCloseTime,
    }
    return { dayKey: null, today: fallback, prevDay: fallback }
  }
  const prevKey = String((Number(dayKey) + 6) % 7) as DayOfWeekKey
  return {
    dayKey,
    today: settings.dailyBookingHours[dayKey],
    prevDay: settings.dailyBookingHours[prevKey],
  }
}

export function formatDayHoursLabel(schedule: DayBookingSchedule): string {
  if (!schedule.enabled) return 'Closed'
  if (schedule.openTime === schedule.closeTime) return '24 Hours'
  return `${formatClock24To12(schedule.openTime)} – ${formatClock24To12(schedule.closeTime)}`
}

export function formatShopHoursLabel(
  settings: Pick<ArenaSettings, 'bookingHoursRestricted' | 'shopOpenTime' | 'shopCloseTime'> & {
    dailyBookingHours?: DailyBookingHours
  },
  dateOrIso?: Date | string | null
): string {
  if (!settings.bookingHoursRestricted) return '24 Hours'
  const { today } = getSchedulePairForDate(settings, dateOrIso)
  return formatDayHoursLabel(today)
}

export function getClosedSlotLabel(
  settings: Pick<ArenaSettings, 'bookingHoursRestricted' | 'shopOpenTime' | 'shopCloseTime'> & {
    dailyBookingHours?: DailyBookingHours
  },
  dateOrIso?: Date | string | null
): string {
  if (!settings.bookingHoursRestricted) return 'Open'
  const { dayKey, today } = getSchedulePairForDate(settings, dateOrIso)
  if (today.enabled) {
    return `Shop Closed · Opens ${formatClock24To12(today.openTime)}`
  }
  if (dayKey && settings.dailyBookingHours) {
    for (let offset = 1; offset <= 6; offset += 1) {
      const nextKey = String((Number(dayKey) + offset) % 7) as DayOfWeekKey
      const nextSchedule = settings.dailyBookingHours[nextKey]
      if (nextSchedule?.enabled) {
        return `Closed Today · Opens ${DAY_NAMES[nextKey].short} ${formatClock24To12(nextSchedule.openTime)}`
      }
    }
  }
  return 'Shop Closed'
}

/**
 * Checks whether a slot starting at `startMinutes` (minutes from midnight on the
 * selected calendar date, 0..1439) for `durationMinutes` fits completely inside
 * the configured shop opening window for that weekday (including any overnight
 * shift tail carried over from the previous weekday).
 */
export function isRangeWithinShopHours(
  startMinutes: number,
  durationMinutes: number,
  settings:
    | (Pick<ArenaSettings, 'bookingHoursRestricted' | 'shopOpenTime' | 'shopCloseTime'> & {
        dailyBookingHours?: DailyBookingHours
      })
    | null
    | undefined,
  dateOrIso?: Date | string | null
): boolean {
  if (!settings || !settings.bookingHoursRestricted) return true
  if (durationMinutes <= 0 || startMinutes < 0 || startMinutes >= MINUTES_PER_DAY) return false

  const { today, prevDay } = getSchedulePairForDate(settings, dateOrIso)
  const endMinutes = startMinutes + durationMinutes

  // 1) Early morning continuation from previous day's overnight shift (e.g. 00:00..02:00)
  if (prevDay.enabled) {
    const prevOpen = clockToMinutes(prevDay.openTime)
    const prevClose = clockToMinutes(prevDay.closeTime)
    if (prevClose > 0 && prevClose < prevOpen && endMinutes <= prevClose) {
      return true
    }
  }

  // 2) Current weekday's shift (same-day or crossing midnight into tomorrow morning)
  if (!today.enabled) return false

  const openMin = clockToMinutes(today.openTime)
  const closeMin = clockToMinutes(today.closeTime)
  if (openMin === closeMin) return true

  if (openMin < closeMin) {
    return startMinutes >= openMin && endMinutes <= closeMin
  }

  // Overnight or midnight-closing window (e.g. 14:00 -> 02:00 or 14:00 -> 00:00)
  return startMinutes >= openMin && endMinutes <= MINUTES_PER_DAY + closeMin
}
