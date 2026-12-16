export type PackageTier = 'starter' | 'medium' | 'full' | 'custom'

export interface PackageModules {
  reportsEnabled: boolean
  foodEnabled: boolean
  accessoriesEnabled: boolean
  expensesEnabled: boolean
  duePaymentsEnabled: boolean
  walletEnabled: boolean
  promoCodesEnabled: boolean
  happyHoursEnabled: boolean
  subscriptionEnabled: boolean
  eventsEnabled: boolean
}

export type PackageModuleKey = keyof PackageModules

export const ALL_PACKAGE_MODULES_ENABLED: PackageModules = {
  reportsEnabled: true,
  foodEnabled: true,
  accessoriesEnabled: true,
  expensesEnabled: true,
  duePaymentsEnabled: true,
  walletEnabled: true,
  promoCodesEnabled: true,
  happyHoursEnabled: true,
  subscriptionEnabled: true,
  eventsEnabled: true,
}

export const PACKAGE_PRESETS: Record<
  Exclude<PackageTier, 'custom'>,
  {
    label: string
    summary: string
    modules: PackageModules
  }
> = {
  starter: {
    label: 'Starter',
    summary: 'Core booking system + reports (Pay OFF)',
    modules: {
      reportsEnabled: true,
      foodEnabled: false,
      accessoriesEnabled: false,
      expensesEnabled: false,
      duePaymentsEnabled: false,
      walletEnabled: false,
      promoCodesEnabled: false,
      happyHoursEnabled: false,
      subscriptionEnabled: false,
      eventsEnabled: false,
    },
  },
  medium: {
    label: 'Medium',
    summary: 'Booking + reports + food + accessories',
    modules: {
      reportsEnabled: true,
      foodEnabled: true,
      accessoriesEnabled: true,
      expensesEnabled: false,
      duePaymentsEnabled: false,
      walletEnabled: false,
      promoCodesEnabled: false,
      happyHoursEnabled: false,
      subscriptionEnabled: false,
      eventsEnabled: false,
    },
  },
  full: {
    label: 'Full',
    summary: 'All modules unlocked (credits, due payments, expenses, promos & events)',
    modules: { ...ALL_PACKAGE_MODULES_ENABLED },
  },
}

export const PACKAGE_MODULES_META: Array<{
  key: PackageModuleKey
  label: string
  dbColumn: string
  adminPathPrefix: string
}> = [
  { key: 'reportsEnabled', label: 'Reports', dbColumn: 'reports_enabled', adminPathPrefix: '/admin/reports' },
  { key: 'foodEnabled', label: 'Food Menu', dbColumn: 'food_enabled', adminPathPrefix: '/admin/food' },
  { key: 'accessoriesEnabled', label: 'Accessories', dbColumn: 'accessories_enabled', adminPathPrefix: '/admin/snooker-shop' },
  { key: 'expensesEnabled', label: 'Expenses', dbColumn: 'expenses_enabled', adminPathPrefix: '/admin/expenses' },
  { key: 'duePaymentsEnabled', label: 'Due Payments', dbColumn: 'due_payments_enabled', adminPathPrefix: '/admin/due-payments' },
  { key: 'walletEnabled', label: 'Wallet Credits', dbColumn: 'wallet_enabled', adminPathPrefix: '/admin/wallet-credits' },
  { key: 'promoCodesEnabled', label: 'Promo Codes', dbColumn: 'promo_codes_enabled', adminPathPrefix: '/admin/promo-code' },
  { key: 'happyHoursEnabled', label: 'Happy Hours', dbColumn: 'happy_hours_enabled', adminPathPrefix: '/admin/happy-hours' },
  { key: 'subscriptionEnabled', label: 'Subscriptions', dbColumn: 'subscription_enabled', adminPathPrefix: '/admin/subscription' },
  { key: 'eventsEnabled', label: 'Events', dbColumn: 'events_enabled', adminPathPrefix: '/admin/events' },
]

export function normalizePackageModules(
  raw: unknown,
  fallback: PackageModules = ALL_PACKAGE_MODULES_ENABLED
): PackageModules {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  return {
    reportsEnabled: typeof src.reportsEnabled === 'boolean' ? src.reportsEnabled : fallback.reportsEnabled,
    foodEnabled: typeof src.foodEnabled === 'boolean' ? src.foodEnabled : fallback.foodEnabled,
    accessoriesEnabled: typeof src.accessoriesEnabled === 'boolean' ? src.accessoriesEnabled : fallback.accessoriesEnabled,
    expensesEnabled: typeof src.expensesEnabled === 'boolean' ? src.expensesEnabled : fallback.expensesEnabled,
    duePaymentsEnabled: typeof src.duePaymentsEnabled === 'boolean' ? src.duePaymentsEnabled : fallback.duePaymentsEnabled,
    walletEnabled: typeof src.walletEnabled === 'boolean' ? src.walletEnabled : fallback.walletEnabled,
    promoCodesEnabled: typeof src.promoCodesEnabled === 'boolean' ? src.promoCodesEnabled : fallback.promoCodesEnabled,
    happyHoursEnabled: typeof src.happyHoursEnabled === 'boolean' ? src.happyHoursEnabled : fallback.happyHoursEnabled,
    subscriptionEnabled: typeof src.subscriptionEnabled === 'boolean' ? src.subscriptionEnabled : fallback.subscriptionEnabled,
    eventsEnabled: typeof src.eventsEnabled === 'boolean' ? src.eventsEnabled : fallback.eventsEnabled,
  }
}

export function normalizePackageTier(raw: unknown): PackageTier {
  if (raw === 'starter' || raw === 'medium' || raw === 'full' || raw === 'custom') {
    return raw
  }
  return 'full'
}

export function inferPackageTier(modules: PackageModules): PackageTier {
  const keys = Object.keys(ALL_PACKAGE_MODULES_ENABLED) as PackageModuleKey[]
  for (const tier of ['starter', 'medium', 'full'] as const) {
    const preset = PACKAGE_PRESETS[tier].modules
    if (keys.every((k) => modules[k] === preset[k])) {
      return tier
    }
  }
  return 'custom'
}

export function countEnabledModules(modules: PackageModules): number {
  return (Object.keys(ALL_PACKAGE_MODULES_ENABLED) as PackageModuleKey[]).filter((k) => modules[k]).length
}

export function getModuleRequiredForAdminPath(pathname: string): PackageModuleKey | null {
  for (const meta of PACKAGE_MODULES_META) {
    if (pathname === meta.adminPathPrefix || pathname.startsWith(`${meta.adminPathPrefix}/`)) {
      return meta.key
    }
  }
  return null
}
