import 'server-only'

import { cache } from 'react'
import { cookies, headers } from 'next/headers'
import { rawSupabaseAdmin as supabaseAdmin } from '@/lib/supabase/raw'
import { isRazorpayConfigured } from '@/lib/razorpay/client'
import {
  ALL_PACKAGE_MODULES_ENABLED,
  normalizePackageModules,
  normalizePackageTier,
  type PackageModules,
  type PackageTier,
} from './packages'
import {
  TENANT_DEV_COOKIE,
  type AccountStatus,
  type ResolvedTenantContext,
  type TenantStatus,
} from './types'

interface TenantRow {
  id: string
  slug: string
  name: string
  short_name: string
  tagline: string
  logo_url: string
  favicon_url: string | null
  status: TenantStatus
  trial_ends_at: string
  support_name: string
  support_phone: string
  support_email: string
  package_tier?: PackageTier | null
  allowed_modules?: Partial<PackageModules> | null
}

interface AccountRow {
  id: string
  tenant_id: string
  slug: string
  custom_domain: string | null
  name: string
  short_name: string | null
  tagline: string | null
  logo_url: string | null
  favicon_url: string | null
  timezone: string
  status: AccountStatus
  online_payments_enabled: boolean
  razorpay_key_id: string | null
  is_default: boolean
  tenants: TenantRow | TenantRow[] | null
}

function normalizeHost(rawHost: string | null): string {
  if (!rawHost) return ''
  return rawHost.split(',')[0].trim().toLowerCase().replace(/:\d+$/, '')
}

function extractSubdomainSlug(hostname: string): string | null {
  if (!hostname) return null
  if (hostname === 'localhost' || /^\d+\.\d+\.\d+\.\d+$/.test(hostname)) return null
  // Support local dev subdomain like `2kclub.localhost`
  if (hostname.endsWith('.localhost')) {
    const sub = hostname.slice(0, -'.localhost'.length)
    return sub && sub !== 'www' ? sub : null
  }
  const parts = hostname.split('.')
  // Require at least 3 labels (e.g. `2kclub.arenadesk.in`), ignoring `www` and Vercel preview hosts
  if (parts.length < 3) return null
  if (hostname.endsWith('.vercel.app')) return null
  const first = parts[0]
  if (!first || first === 'www' || first === 'app') return null
  return first
}

function mapAccountToContext(account: AccountRow): ResolvedTenantContext {
  const tenant = Array.isArray(account.tenants) ? account.tenants[0] : account.tenants
  if (!tenant) {
    throw new Error(`Account ${account.id} is missing parent tenant record.`)
  }

  const name = (account.name || tenant.name || 'Break Point Arena').trim()
  const shortName = (account.short_name || tenant.short_name || name).trim()
  const tagline = (account.tagline || tenant.tagline || 'Gaming Café').trim()
  const logoUrl = (account.logo_url || tenant.logo_url || '/bp_logo.png').trim()
  const isDefaultTenant = tenant.slug === 'breakpoint' && account.is_default
  const hasCustomLogo = logoUrl !== '/bp_logo.png'
  const faviconUrl =
    account.favicon_url?.trim() ||
    tenant.favicon_url?.trim() ||
    (hasCustomLogo ? logoUrl : null)

  const trialEndsMs = Date.parse(tenant.trial_ends_at)
  const nowMs = Date.now()
  const isSuspended = tenant.status === 'suspended' || account.status === 'suspended'
  const isTrialExpired =
    tenant.status === 'trial' && Number.isFinite(trialEndsMs) && nowMs > trialEndsMs
  const lockReason: 'trial_expired' | 'suspended' | null = isSuspended
    ? 'suspended'
    : isTrialExpired
      ? 'trial_expired'
      : null

  const daysRemaining = Number.isFinite(trialEndsMs)
    ? Math.max(0, Math.ceil((trialEndsMs - nowMs) / 86_400_000))
    : 0

  const onlinePaymentsEnabled =
    Boolean(account.online_payments_enabled) &&
    process.env.NEXT_PUBLIC_ONLINE_PAYMENTS_ENABLED?.trim().toLowerCase() !== 'false' &&
    isRazorpayConfigured()

  return {
    tenantId: tenant.id,
    accountId: account.id,
    tenantSlug: tenant.slug,
    accountSlug: account.slug,
    customDomain: account.custom_domain,
    isDefaultTenant,
    name,
    shortName,
    tagline,
    description: `Book your gaming slot at ${name}`,
    footerAbout: `${name} is the ultimate premium gaming destination, offering state-of-the-art gaming stations, console hubs, competitive tournaments, custom memberships, and a curated menu to fuel your sessions. Book your slot now and level up your gaming experience.`,
    logoUrl,
    faviconUrl,
    adminEmailPlaceholder: isDefaultTenant
      ? 'admin@breakpointarena.com'
      : `admin@${account.slug}.com`,
    showPoweredBy: isDefaultTenant,
    timezone: account.timezone || 'Asia/Kolkata',
    onlinePaymentsEnabled,
    razorpayKeyId: account.razorpay_key_id || null,
    tenantStatus: tenant.status,
    accountStatus: account.status,
    isLocked: lockReason !== null,
    lockReason,
    trialEndsAt: tenant.trial_ends_at,
    daysRemaining,
    supportName: tenant.support_name || 'Platform Admin',
    supportPhone: tenant.support_phone || '',
    supportEmail: tenant.support_email || '',
    packageTier: normalizePackageTier(tenant.package_tier),
    allowedModules: normalizePackageModules(tenant.allowed_modules, ALL_PACKAGE_MODULES_ENABLED),
  }
}

const ACCOUNT_SELECT = `
  id, tenant_id, slug, custom_domain, name, short_name, tagline, logo_url, favicon_url,
  timezone, status, online_payments_enabled, razorpay_key_id, is_default,
  tenants!inner(id, slug, name, short_name, tagline, logo_url, favicon_url, status, trial_ends_at, support_name, support_phone, support_email, package_tier, allowed_modules)
`

export async function getAccountById(accountId: string): Promise<ResolvedTenantContext | null> {
  const { data } = await supabaseAdmin
    .from('accounts')
    .select(ACCOUNT_SELECT)
    .eq('id', accountId)
    .maybeSingle()

  if (!data) return null
  return mapAccountToContext(data as unknown as AccountRow)
}

export async function getAccountBySlug(slug: string): Promise<ResolvedTenantContext | null> {
  const clean = slug.trim().toLowerCase()
  if (!clean) return null
  const { data } = await supabaseAdmin
    .from('accounts')
    .select(ACCOUNT_SELECT)
    .eq('slug', clean)
    .maybeSingle()

  if (!data) return null
  return mapAccountToContext(data as unknown as AccountRow)
}

export async function getDefaultAccount(): Promise<ResolvedTenantContext> {
  const { data, error } = await supabaseAdmin
    .from('accounts')
    .select(ACCOUNT_SELECT)
    .eq('is_default', true)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle()

  if (error || !data) {
    throw new Error(
      `Failed to resolve default tenant account: ${error?.message || 'no default account found'}`
    )
  }

  return mapAccountToContext(data as unknown as AccountRow)
}

/**
 * Resolves the active branch Account (and parent Tenant) for the current HTTP request.
 * Memoised per request via React cache().
 */
export const resolveCurrentTenantAccount = cache(
  async function resolveCurrentTenantAccount(): Promise<ResolvedTenantContext> {
    const headerStore = await headers()
    const cookieStore = await cookies()

    const host = normalizeHost(
      headerStore.get('x-forwarded-host') || headerStore.get('host')
    )

    // 1. Custom domain exact match (e.g. app.2kclub.com)
    if (host && host !== 'localhost' && !host.endsWith('.vercel.app')) {
      const { data: byDomain } = await supabaseAdmin
        .from('accounts')
        .select(ACCOUNT_SELECT)
        .ilike('custom_domain', host)
        .maybeSingle()

      if (byDomain) {
        return mapAccountToContext(byDomain as unknown as AccountRow)
      }
    }

    // 2. Subdomain slug match (e.g. 2kclub.arenadesk.in or 2kclub.localhost)
    const subSlug = extractSubdomainSlug(host)
    if (subSlug) {
      const bySub = await getAccountBySlug(subSlug)
      if (bySub) return bySub
    }

    // 3. Explicit slug cookie (for branch switching & localhost testing)
    const cookieSlug = cookieStore.get(TENANT_DEV_COOKIE)?.value?.trim().toLowerCase()
    if (cookieSlug) {
      const byCookie = await getAccountBySlug(cookieSlug)
      if (byCookie) return byCookie
    }

    // 4. Default Break Point Arena account
    return getDefaultAccount()
  }
)

export async function getCurrentAccountId(): Promise<string> {
  const ctx = await resolveCurrentTenantAccount()
  return ctx.accountId
}

export async function isOnlinePaymentAllowedForCurrentAccount(): Promise<boolean> {
  if (!isRazorpayConfigured()) return false
  const ctx = await resolveCurrentTenantAccount()
  return ctx.onlinePaymentsEnabled
}
