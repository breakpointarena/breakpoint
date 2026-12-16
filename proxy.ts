import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { createServerClient } from '@supabase/ssr'
import { rawSupabaseAdmin as supabaseAdmin } from '@/lib/supabase/raw'
import {
  ALL_PACKAGE_MODULES_ENABLED,
  getModuleRequiredForAdminPath,
  normalizePackageModules,
  PACKAGE_MODULES_META,
  type PackageModules,
} from '@/lib/tenant/packages'
import { TENANT_DEV_COOKIE } from '@/lib/tenant/types'

function normalizeHost(rawHost: string | null): string {
  if (!rawHost) return ''
  return rawHost.split(',')[0].trim().toLowerCase().replace(/:\d+$/, '')
}

function extractSubdomainSlug(hostname: string): string | null {
  if (!hostname) return null
  if (hostname === 'localhost' || /^\d+\.\d+\.\d+\.\d+$/.test(hostname)) return null
  if (hostname.endsWith('.localhost')) {
    const sub = hostname.slice(0, -'.localhost'.length)
    return sub && sub !== 'www' ? sub : null
  }
  const parts = hostname.split('.')
  if (parts.length < 3 || hostname.endsWith('.vercel.app')) return null
  const first = parts[0]
  if (!first || first === 'www' || first === 'app') return null
  return first
}

async function resolveAccountForMiddleware(
  request: NextRequest,
  overrideSlug?: string | null
): Promise<{ id: string; tenant_id: string; allowedModules: PackageModules } | null> {
  const host = normalizeHost(
    request.headers.get('x-forwarded-host') || request.headers.get('host')
  )
  const ACCOUNT_COLS = 'id, tenant_id, tenants!inner(allowed_modules)'

  const mapRow = (row: any) => {
    if (!row) return null
    const tenantRec = Array.isArray(row.tenants) ? row.tenants[0] : row.tenants
    return {
      id: row.id as string,
      tenant_id: row.tenant_id as string,
      allowedModules: normalizePackageModules(tenantRec?.allowed_modules, ALL_PACKAGE_MODULES_ENABLED),
    }
  }

  if (host && host !== 'localhost' && !host.endsWith('.vercel.app')) {
    const { data: byDomain } = await supabaseAdmin
      .from('accounts')
      .select(ACCOUNT_COLS)
      .ilike('custom_domain', host)
      .maybeSingle()
    if (byDomain) return mapRow(byDomain)
  }

  const subSlug = extractSubdomainSlug(host)
  if (subSlug) {
    const { data: bySub } = await supabaseAdmin
      .from('accounts')
      .select(ACCOUNT_COLS)
      .eq('slug', subSlug)
      .maybeSingle()
    if (bySub) return mapRow(bySub)
  }

  const slugFromCookie =
    overrideSlug?.trim().toLowerCase() ||
    request.cookies.get(TENANT_DEV_COOKIE)?.value?.trim().toLowerCase()
  if (slugFromCookie) {
    const { data: byCookie } = await supabaseAdmin
      .from('accounts')
      .select(ACCOUNT_COLS)
      .eq('slug', slugFromCookie)
      .maybeSingle()
    if (byCookie) return mapRow(byCookie)
  }

  const { data: defaultAcc } = await supabaseAdmin
    .from('accounts')
    .select(ACCOUNT_COLS)
    .eq('is_default', true)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle()
  return mapRow(defaultAcc)
}

export async function proxy(request: NextRequest) {
  const requestHeaders = new Headers(request.headers)
  requestHeaders.set('x-pathname', request.nextUrl.pathname)

  const response = NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  })

  if (request.method === 'POST' && request.headers.has('next-action')) {
    return response
  }

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  const {
    data: { user },
  } = await supabase.auth.getUser()

  const role = user?.app_metadata?.role
  const isSuperAdmin = role === 'super_admin'
  const isStaff = isSuperAdmin || role === 'admin' || role === 'staff'

  const host = normalizeHost(
    request.headers.get('x-forwarded-host') || request.headers.get('host')
  )
  const isLocalHost = host === 'localhost' || host === '127.0.0.1' || host.endsWith('.localhost')
  const requestedTenantSlug = request.nextUrl.searchParams.get('tenant')?.trim().toLowerCase() || null

  if (requestedTenantSlug && (isLocalHost || isSuperAdmin)) {
    if (requestedTenantSlug === 'default') {
      request.cookies.delete(TENANT_DEV_COOKIE)
      response.cookies.delete(TENANT_DEV_COOKIE)
    } else {
      request.cookies.set(TENANT_DEV_COOKIE, requestedTenantSlug)
      response.cookies.set(TENANT_DEV_COOKIE, requestedTenantSlug, {
        path: '/',
        sameSite: 'lax',
      })
    }
  }

  const pathname = request.nextUrl.pathname
  const isSuperAdminRoute = pathname.startsWith('/super-admin')
  const isAdminRoute = pathname.startsWith('/admin')
  const isLoginPage = pathname === '/admin/login'

  if (isSuperAdminRoute && !isSuperAdmin) {
    const loginUrl = new URL('/admin/login', request.url)
    loginUrl.searchParams.set('redirectTo', pathname)
    if (user) loginUrl.searchParams.set('error', 'not-super-admin')
    return NextResponse.redirect(loginUrl)
  }

  if (isAdminRoute && !isLoginPage) {
    if (!isStaff) {
      const loginUrl = new URL('/admin/login', request.url)
      loginUrl.searchParams.set('redirectTo', pathname)
      if (user) loginUrl.searchParams.set('error', 'not-staff')
      return NextResponse.redirect(loginUrl)
    }

    const activeAccount = await resolveAccountForMiddleware(
      request,
      requestedTenantSlug && requestedTenantSlug !== 'default' ? requestedTenantSlug : null
    )

    if (!isSuperAdmin && user && activeAccount) {
      const metaAccountId = user.app_metadata?.account_id
      const metaTenantId = user.app_metadata?.tenant_id
      let allowed =
        metaAccountId === activeAccount.id ||
        (role === 'admin' && !metaAccountId && metaTenantId === activeAccount.tenant_id)

      if (!allowed) {
        const { data: membership } = await supabaseAdmin
          .from('account_memberships')
          .select('id')
          .eq('user_id', user.id)
          .eq('account_id', activeAccount.id)
          .maybeSingle()
        allowed = Boolean(membership)
      }

      if (!allowed) {
        const loginUrl = new URL('/admin/login', request.url)
        loginUrl.searchParams.set('redirectTo', pathname)
        loginUrl.searchParams.set('error', 'wrong-tenant')
        return NextResponse.redirect(loginUrl)
      }
    }

    const requiredModule = getModuleRequiredForAdminPath(pathname)
    if (requiredModule && activeAccount && !activeAccount.allowedModules[requiredModule]) {
      return NextResponse.redirect(new URL('/admin/dashboard', request.url))
    }

    if (role === 'staff' && activeAccount) {
      if (pathname === '/admin/settings') {
        return NextResponse.redirect(new URL('/admin/bookings', request.url))
      }
      const { data: branchSettings } = await supabaseAdmin
        .from('arena_settings')
        .select(
          'staff_dashboard_visible, reports_enabled, food_enabled, accessories_enabled, wallet_enabled, due_payments_enabled, expenses_enabled, promo_codes_enabled, happy_hours_enabled, subscription_enabled, events_enabled'
        )
        .eq('account_id', activeAccount.id)
        .maybeSingle()

      const dashboardAllowed = branchSettings ? branchSettings.staff_dashboard_visible !== false : true
      const fallbackUrl = new URL(dashboardAllowed ? '/admin/dashboard' : '/admin/bookings', request.url)

      if (pathname === '/admin/dashboard' && !dashboardAllowed) {
        return NextResponse.redirect(fallbackUrl)
      }
      if (requiredModule && branchSettings) {
        const meta = PACKAGE_MODULES_META.find((m) => m.key === requiredModule)
        const colVal = meta ? (branchSettings as Record<string, unknown>)[meta.dbColumn] : true
        if (colVal === false) {
          return NextResponse.redirect(fallbackUrl)
        }
      }
    }
  }

  if (isLoginPage && isStaff) {
    const target = request.nextUrl.searchParams.get('redirectTo')
    if (target && isSuperAdmin && target.startsWith('/super-admin')) {
      return NextResponse.redirect(new URL(target, request.url))
    }
    if (!isSuperAdmin && request.nextUrl.searchParams.get('error') === 'wrong-tenant') {
      return response
    }
    return NextResponse.redirect(new URL('/admin/dashboard', request.url))
  }

  return response
}

export const config = {
  matcher: [
    '/admin/:path*',
    '/super-admin/:path*',
    '/((?!_next/static|_next/image|favicon.ico|manifest.json|.*\\.(?:svg|png|jpg|jpeg|gif|webp|avif|ico|mp4|webm|mp3|wav|woff|woff2|ttf|otf)$).*)',
  ],
}
