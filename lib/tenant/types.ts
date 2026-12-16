import type { PackageModules, PackageTier } from './packages'

export type TenantStatus = 'trial' | 'active' | 'suspended'
export type AccountStatus = 'active' | 'suspended'

export interface ResolvedTenantContext {
  tenantId: string
  accountId: string
  tenantSlug: string
  accountSlug: string
  customDomain: string | null
  isDefaultTenant: boolean

  // Effective branch + tenant branding
  name: string
  shortName: string
  tagline: string
  description: string
  footerAbout: string
  logoUrl: string
  faviconUrl: string | null
  adminEmailPlaceholder: string
  showPoweredBy: boolean
  timezone: string

  // Feature / access state
  onlinePaymentsEnabled: boolean
  razorpayKeyId: string | null
  tenantStatus: TenantStatus
  accountStatus: AccountStatus
  isLocked: boolean
  lockReason: 'trial_expired' | 'suspended' | null
  trialEndsAt: string
  daysRemaining: number
  supportName: string
  supportPhone: string
  supportEmail: string
  packageTier: PackageTier
  allowedModules: PackageModules
}

export const TENANT_DEV_COOKIE = 'bpa_account_slug'
export const ONLINE_PAYMENTS_DISABLED_MESSAGE =
  'Online payments are temporarily disabled. Please book or pay directly at the desk.'
