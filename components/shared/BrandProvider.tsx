'use client'

import { createContext, useContext, type ReactNode } from 'react'
import { ALL_PACKAGE_MODULES_ENABLED } from '@/lib/tenant/packages'
import type { ResolvedTenantContext } from '@/lib/tenant/types'

const DEFAULT_BRAND_CONTEXT: ResolvedTenantContext = {
  tenantId: '00000000-0000-4000-8000-000000000001',
  accountId: '00000000-0000-4000-8000-000000000002',
  tenantSlug: 'breakpoint',
  accountSlug: 'breakpoint',
  customDomain: null,
  isDefaultTenant: true,
  name: 'Break Point Arena',
  shortName: 'BreakPoint',
  tagline: 'Gaming Café',
  description: 'Book your gaming slot at Break Point Arena',
  footerAbout:
    'Break Point Arena is the ultimate premium gaming destination, offering state-of-the-art gaming stations, console hubs, competitive tournaments, custom memberships, and a curated menu to fuel your sessions. Book your slot now and level up your gaming experience.',
  logoUrl: '/bp_logo.png',
  faviconUrl: null,
  adminEmailPlaceholder: 'admin@breakpointarena.com',
  showPoweredBy: true,
  timezone: 'Asia/Kolkata',
  onlinePaymentsEnabled: false,
  razorpayKeyId: null,
  tenantStatus: 'active',
  accountStatus: 'active',
  isLocked: false,
  lockReason: null,
  trialEndsAt: '',
  daysRemaining: 0,
  supportName: 'Platform Admin',
  supportPhone: '',
  supportEmail: '',
  packageTier: 'full',
  allowedModules: ALL_PACKAGE_MODULES_ENABLED,
}

const BrandContext = createContext<ResolvedTenantContext>(DEFAULT_BRAND_CONTEXT)

export function BrandProvider({
  brand,
  children,
}: {
  brand: ResolvedTenantContext
  children: ReactNode
}) {
  return <BrandContext.Provider value={brand}>{children}</BrandContext.Provider>
}

export function useBrand(): ResolvedTenantContext {
  return useContext(BrandContext)
}
