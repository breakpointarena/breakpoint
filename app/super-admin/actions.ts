'use server'

import { createHash } from 'node:crypto'
import { cookies } from 'next/headers'
import { revalidatePath } from 'next/cache'
import { requireSuperAdmin } from '@/lib/auth/require-admin'
import { CACHE_TAGS, invalidateCacheTag } from '@/lib/cache/tags'
import { rawSupabaseAdmin as supabaseAdmin } from '@/lib/supabase/raw'
import { runWithAccountId } from '@/lib/supabase/server'
import {
  ALL_PACKAGE_MODULES_ENABLED,
  inferPackageTier,
  normalizePackageModules,
  normalizePackageTier,
  PACKAGE_MODULES_META,
  PACKAGE_PRESETS,
  type PackageModules,
  type PackageTier,
} from '@/lib/tenant/packages'
import { TENANT_DEV_COOKIE, type AccountStatus, type TenantStatus } from '@/lib/tenant/types'

const TENANT_LOGO_BUCKET = 'tenant-logos'
const MAX_LOGO_BYTES = 2 * 1024 * 1024
const LOGO_EXTENSION_BY_TYPE: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'image/svg+xml': 'svg',
}

export interface SuperAdminBranchItem {
  id: string
  tenant_id: string
  slug: string
  custom_domain: string | null
  name: string
  short_name: string | null
  tagline: string | null
  logo_url: string | null
  status: AccountStatus
  online_payments_enabled: boolean
  is_default: boolean
  created_at: string
}

export interface SuperAdminTenantUserItem {
  id: string
  email: string
  name: string
  role: 'admin' | 'staff'
  accountIds: string[]
  isAllBranches: boolean
  createdAt: string
}

export interface SuperAdminTenantItem {
  id: string
  slug: string
  name: string
  short_name: string
  tagline: string
  logo_url: string
  status: TenantStatus
  trial_ends_at: string
  support_name: string
  support_phone: string
  support_email: string
  package_tier: PackageTier
  allowed_modules: PackageModules
  created_at: string
  accounts: SuperAdminBranchItem[]
  users: SuperAdminTenantUserItem[]
}

function arenaSettingsModuleColumns(modules: PackageModules): Record<string, boolean> {
  const row: Record<string, boolean> = {}
  for (const meta of PACKAGE_MODULES_META) {
    row[meta.dbColumn] = Boolean(modules[meta.key])
  }
  return row
}

function sanitizeSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

function sanitizeDomain(raw: string | null | undefined): string | null {
  const clean = (raw || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/:\d+$/, '')
  return clean || null
}

export async function uploadTenantLogoAction(formData: FormData) {
  await requireSuperAdmin()

  const file = formData.get('file')
  if (!(file instanceof File)) {
    return { success: false as const, error: 'Please select an image file to upload.' }
  }
  if (file.size <= 0) {
    return { success: false as const, error: 'Selected image file is empty.' }
  }
  if (file.size > MAX_LOGO_BYTES) {
    return { success: false as const, error: 'Logo image must be 2 MB or smaller.' }
  }

  const ext = LOGO_EXTENSION_BY_TYPE[file.type]
  if (!ext) {
    return {
      success: false as const,
      error: 'Unsupported format. Please upload PNG, JPG, WebP, GIF, AVIF, or SVG.',
    }
  }

  const bytes = Buffer.from(await file.arrayBuffer())
  const hash = createHash('sha256').update(bytes).digest('hex')
  const path = `${hash}.${ext}`

  const { data: existingBucket } = await supabaseAdmin.storage.getBucket(TENANT_LOGO_BUCKET)
  if (!existingBucket) {
    const { error: bucketErr } = await supabaseAdmin.storage.createBucket(TENANT_LOGO_BUCKET, {
      public: true,
      fileSizeLimit: MAX_LOGO_BYTES,
      allowedMimeTypes: Object.keys(LOGO_EXTENSION_BY_TYPE),
    })
    if (bucketErr && !/already exists|duplicate/i.test(bucketErr.message)) {
      return { success: false as const, error: bucketErr.message }
    }
  }

  const { error: uploadErr } = await supabaseAdmin.storage
    .from(TENANT_LOGO_BUCKET)
    .upload(path, bytes, {
      contentType: file.type,
      upsert: false,
    })

  const isDuplicate =
    uploadErr &&
    ((uploadErr as { statusCode?: string }).statusCode === '409' ||
      /already exists|duplicate/i.test(uploadErr.message))

  if (uploadErr && !isDuplicate) {
    return { success: false as const, error: uploadErr.message }
  }

  const { data: urlData } = supabaseAdmin.storage.from(TENANT_LOGO_BUCKET).getPublicUrl(path)
  return { success: true as const, url: urlData.publicUrl }
}

async function syncBranchLogoForTenant(
  tenantId: string,
  previousLogoUrl: string | null | undefined,
  cleanUrl: string,
  nowIso: string
) {
  const branchUpdates = {
    logo_url: cleanUrl,
    favicon_url: cleanUrl === '/bp_logo.png' ? null : cleanUrl,
    updated_at: nowIso,
  }
  await supabaseAdmin
    .from('accounts')
    .update(branchUpdates)
    .eq('tenant_id', tenantId)
    .is('logo_url', null)
  if (previousLogoUrl) {
    await supabaseAdmin
      .from('accounts')
      .update(branchUpdates)
      .eq('tenant_id', tenantId)
      .eq('logo_url', previousLogoUrl)
  }
}

export async function updateTenantLogoAction(input: {
  tenantId: string
  logoUrl: string
}) {
  await requireSuperAdmin()
  const cleanUrl = input.logoUrl.trim()
  if (!cleanUrl) {
    return { success: false as const, error: 'Logo URL is required.' }
  }

  const { data: current, error: fetchErr } = await supabaseAdmin
    .from('tenants')
    .select('id, logo_url')
    .eq('id', input.tenantId)
    .single()

  if (fetchErr || !current) {
    return { success: false as const, error: 'Tenant not found.' }
  }

  const nowIso = new Date().toISOString()
  const { error: updateErr } = await supabaseAdmin
    .from('tenants')
    .update({
      logo_url: cleanUrl,
      favicon_url: cleanUrl === '/bp_logo.png' ? null : cleanUrl,
      updated_at: nowIso,
    })
    .eq('id', input.tenantId)

  if (updateErr) {
    return { success: false as const, error: updateErr.message }
  }

  await syncBranchLogoForTenant(input.tenantId, current.logo_url, cleanUrl, nowIso)

  revalidatePath('/super-admin')
  return { success: true as const }
}

export async function getSuperAdminOverviewAction() {
  await requireSuperAdmin()

  const [{ data: tenants, error }, { data: memberships }, { data: authList }] = await Promise.all([
    supabaseAdmin
      .from('tenants')
      .select(
        'id, slug, name, short_name, tagline, logo_url, status, trial_ends_at, support_name, support_phone, support_email, package_tier, allowed_modules, created_at, accounts(id, tenant_id, slug, custom_domain, name, short_name, tagline, logo_url, status, online_payments_enabled, is_default, created_at)'
      )
      .order('created_at', { ascending: true }),
    supabaseAdmin.from('account_memberships').select('user_id, tenant_id, account_id, role'),
    supabaseAdmin.auth.admin.listUsers({ perPage: 1000 }),
  ])

  if (error) {
    return { success: false as const, error: error.message }
  }

  const membershipsByTenantAndUser = new Map<string, Map<string, Set<string>>>()
  for (const row of memberships || []) {
    if (!row.tenant_id || !row.user_id || !row.account_id) continue
    let userMap = membershipsByTenantAndUser.get(row.tenant_id)
    if (!userMap) {
      userMap = new Map()
      membershipsByTenantAndUser.set(row.tenant_id, userMap)
    }
    let accSet = userMap.get(row.user_id)
    if (!accSet) {
      accSet = new Set()
      userMap.set(row.user_id, accSet)
    }
    accSet.add(row.account_id)
  }

  const usersByTenant = new Map<string, SuperAdminTenantUserItem[]>()
  for (const user of authList?.users || []) {
    const role = user.app_metadata?.role
    if (role !== 'admin' && role !== 'staff') continue
    const metaTenantId = user.app_metadata?.tenant_id as string | undefined
    const metaAccountId = user.app_metadata?.account_id as string | undefined
    const displayName =
      String(user.user_metadata?.name || '').trim() ||
      user.email?.split('@')[0] ||
      'Staff User'

    const matchedTenants = new Set<string>()
    if (metaTenantId) matchedTenants.add(metaTenantId)
    for (const [tId, uMap] of membershipsByTenantAndUser.entries()) {
      if (uMap.has(user.id)) matchedTenants.add(tId)
    }

    for (const tId of matchedTenants) {
      const membershipSet = membershipsByTenantAndUser.get(tId)?.get(user.id)
      const accountIds = Array.from(
        new Set([
          ...(membershipSet ? Array.from(membershipSet) : []),
          ...(metaTenantId === tId && metaAccountId ? [metaAccountId] : []),
        ])
      )
      const list = usersByTenant.get(tId) || []
      list.push({
        id: user.id,
        email: user.email || '',
        name: displayName,
        role,
        accountIds,
        isAllBranches: metaTenantId === tId && !metaAccountId,
        createdAt: user.created_at || '',
      })
      usersByTenant.set(tId, list)
    }
  }

  const normalized = ((tenants || []) as any[]).map((tenant) => ({
    ...tenant,
    package_tier: normalizePackageTier(tenant.package_tier),
    allowed_modules: normalizePackageModules(tenant.allowed_modules, ALL_PACKAGE_MODULES_ENABLED),
    users: (usersByTenant.get(tenant.id) || []).sort((a, b) =>
      a.role === b.role ? a.email.localeCompare(b.email) : a.role === 'admin' ? -1 : 1
    ),
  })) as SuperAdminTenantItem[]

  return {
    success: true as const,
    tenants: normalized,
  }
}

export async function createTenantWithBranchAction(input: {
  name: string
  slug: string
  branchName?: string
  branchSlug?: string
  customDomain?: string
  tagline?: string
  logoUrl?: string
  trialDays?: number
  status?: TenantStatus
  onlinePaymentsEnabled?: boolean
  packageTier?: PackageTier
  allowedModules?: Partial<PackageModules>
  supportName?: string
  supportPhone?: string
  supportEmail?: string
  adminEmail: string
  adminPassword: string
  multiBranchOwner?: boolean
}) {
  await requireSuperAdmin()

  const name = input.name.trim()
  const slug = sanitizeSlug(input.slug || name)
  const branchSlug = sanitizeSlug(input.branchSlug || slug)
  const branchName = (input.branchName || name).trim()
  const customDomain = sanitizeDomain(input.customDomain)
  const adminEmail = input.adminEmail.trim().toLowerCase()
  const adminPassword = input.adminPassword.trim()

  if (!name || !slug || !branchSlug) {
    return { success: false as const, error: 'Club name and URL slug are required.' }
  }
  if (!adminEmail || adminPassword.length < 6) {
    return {
      success: false as const,
      error: 'Valid admin email and password (min 6 chars) are required.',
    }
  }

  const trialDays = Number.isFinite(input.trialDays) && (input.trialDays ?? 0) > 0
    ? Number(input.trialDays)
    : 90
  const trialEndsAt = new Date(Date.now() + trialDays * 86_400_000).toISOString()

  const baseModules =
    input.packageTier && input.packageTier !== 'custom'
      ? PACKAGE_PRESETS[input.packageTier].modules
      : PACKAGE_PRESETS.starter.modules
  const allowedModules = normalizePackageModules(input.allowedModules, baseModules)
  const packageTier = inferPackageTier(allowedModules)

  const { data: tenant, error: tenantErr } = await supabaseAdmin
    .from('tenants')
    .insert({
      slug,
      name,
      short_name: name,
      tagline: input.tagline?.trim() || 'Gaming Café',
      logo_url: input.logoUrl?.trim() || '/bp_logo.png',
      status: input.status || 'trial',
      trial_ends_at: trialEndsAt,
      support_name: input.supportName?.trim() || 'Platform Admin',
      support_phone: input.supportPhone?.trim() || '',
      support_email: input.supportEmail?.trim() || '',
      package_tier: packageTier,
      allowed_modules: allowedModules,
    })
    .select('id')
    .single()

  if (tenantErr || !tenant) {
    if (tenantErr?.code === '23505') {
      return {
        success: false as const,
        error: `Subdomain slug "${slug}" is already in use. Pick a different slug or click "Add Branch" on that club.`,
      }
    }
    return { success: false as const, error: tenantErr?.message || 'Failed to create tenant.' }
  }

  const { data: account, error: accErr } = await supabaseAdmin
    .from('accounts')
    .insert({
      tenant_id: tenant.id,
      slug: branchSlug,
      custom_domain: customDomain,
      name: branchName,
      short_name: name,
      tagline: input.tagline?.trim() || 'Gaming Café',
      logo_url: input.logoUrl?.trim() || '/bp_logo.png',
      status: 'active',
      online_payments_enabled: Boolean(input.onlinePaymentsEnabled),
      is_default: false,
    })
    .select('id')
    .single()

  if (accErr || !account) {
    await supabaseAdmin.from('tenants').delete().eq('id', tenant.id)
    return { success: false as const, error: accErr?.message || 'Failed to create branch account.' }
  }

  // Create default arena_settings row + starter device_types catalog for this branch account
  await supabaseAdmin.from('arena_settings').insert({
    account_id: account.id,
    ...arenaSettingsModuleColumns(allowedModules),
  })
  await seedStarterDeviceTypesForAccount(account.id)

  // Create or attach the club's Admin user in Supabase Auth
  const appMeta: Record<string, unknown> = {
    role: 'admin',
    tenant_id: tenant.id,
  }
  if (!input.multiBranchOwner) {
    appMeta.account_id = account.id
  }

  const userResult = await createOrAttachTenantUser({
    email: adminEmail,
    password: adminPassword,
    displayName: `${name} Admin`,
    role: 'admin',
    appMeta,
    tenantId: tenant.id,
  })

  if (!userResult.success) {
    await cleanupEmptyBranchData(account.id)
    await supabaseAdmin.from('accounts').delete().eq('id', account.id)
    await supabaseAdmin.from('tenants').delete().eq('id', tenant.id)
    return { success: false as const, error: userResult.error }
  }

  await supabaseAdmin.from('account_memberships').upsert(
    {
      user_id: userResult.userId,
      tenant_id: tenant.id,
      account_id: account.id,
      role: 'admin',
    },
    { onConflict: 'user_id,account_id' }
  )

  revalidatePath('/super-admin')
  return { success: true as const, tenantId: tenant.id, accountId: account.id }
}

async function createOrAttachTenantUser(params: {
  email: string
  password: string
  displayName: string
  role?: 'admin' | 'staff'
  appMeta: Record<string, unknown>
  tenantId: string
}): Promise<{ success: true; userId: string } | { success: false; error: string }> {
  const userRole = params.role || 'admin'
  const { data: listData } = await supabaseAdmin.auth.admin.listUsers({ perPage: 1000 })
  const existing = listData?.users?.find(
    (u) => u.email?.toLowerCase() === params.email.toLowerCase()
  )

  if (existing) {
    const existingRole = existing.app_metadata?.role
    if (existingRole === 'super_admin') {
      return { success: false, error: `${params.email} belongs to Platform Super Admin.` }
    }

    // Check if this user is still attached to an existing tenant in DB
    const oldTenantId = existing.app_metadata?.tenant_id as string | undefined
    if (oldTenantId && oldTenantId !== params.tenantId) {
      const { data: oldTenant } = await supabaseAdmin
        .from('tenants')
        .select('id')
        .eq('id', oldTenantId)
        .maybeSingle()
      if (oldTenant) {
        return {
          success: false,
          error: `${params.email} is already registered to another active club.`,
        }
      }
    }

    const { error: updErr } = await supabaseAdmin.auth.admin.updateUserById(existing.id, {
      password: params.password,
      email_confirm: true,
      app_metadata: params.appMeta,
      user_metadata: { role: userRole, name: params.displayName },
    })
    if (updErr) return { success: false, error: updErr.message }
    return { success: true, userId: existing.id }
  }

  const { data: createdUser, error: userErr } = await supabaseAdmin.auth.admin.createUser({
    email: params.email,
    password: params.password,
    email_confirm: true,
    app_metadata: params.appMeta,
    user_metadata: { role: userRole, name: params.displayName },
  })

  if (userErr || !createdUser.user) {
    return { success: false, error: userErr?.message || 'Could not create user login.' }
  }
  return { success: true, userId: createdUser.user.id }
}

export async function addBranchAccountAction(input: {
  tenantId: string
  branchName: string
  branchSlug: string
  customDomain?: string
  logoUrl?: string
  onlinePaymentsEnabled?: boolean
  adminEmail?: string
  adminPassword?: string
}) {
  await requireSuperAdmin()

  const branchName = input.branchName.trim()
  const branchSlug = sanitizeSlug(input.branchSlug)
  const customDomain = sanitizeDomain(input.customDomain)

  if (!input.tenantId || !branchName || !branchSlug) {
    return { success: false as const, error: 'Branch name and URL slug are required.' }
  }

  const { data: account, error: accErr } = await supabaseAdmin
    .from('accounts')
    .insert({
      tenant_id: input.tenantId,
      slug: branchSlug,
      custom_domain: customDomain,
      name: branchName,
      logo_url: input.logoUrl?.trim() || null,
      status: 'active',
      online_payments_enabled: Boolean(input.onlinePaymentsEnabled),
      is_default: false,
    })
    .select('id')
    .single()

  if (accErr || !account) {
    return { success: false as const, error: accErr?.message || 'Failed to add branch.' }
  }

  const { data: parentTenant } = await supabaseAdmin
    .from('tenants')
    .select('allowed_modules')
    .eq('id', input.tenantId)
    .maybeSingle()

  const parentModules = normalizePackageModules(
    parentTenant?.allowed_modules,
    ALL_PACKAGE_MODULES_ENABLED
  )

  await supabaseAdmin.from('arena_settings').insert({
    account_id: account.id,
    ...arenaSettingsModuleColumns(parentModules),
  })
  await seedStarterDeviceTypesForAccount(account.id)

  if (input.adminEmail?.trim() && input.adminPassword?.trim()) {
    const email = input.adminEmail.trim().toLowerCase()
    const userResult = await createOrAttachTenantUser({
      email,
      password: input.adminPassword.trim(),
      displayName: `${branchName} Admin`,
      role: 'admin',
      appMeta: {
        role: 'admin',
        tenant_id: input.tenantId,
        account_id: account.id,
      },
      tenantId: input.tenantId,
    })
    if (!userResult.success) {
      await cleanupEmptyBranchData(account.id)
      await supabaseAdmin.from('accounts').delete().eq('id', account.id)
      return { success: false as const, error: userResult.error }
    }
    await supabaseAdmin.from('account_memberships').upsert(
      {
        user_id: userResult.userId,
        tenant_id: input.tenantId,
        account_id: account.id,
        role: 'admin',
      },
      { onConflict: 'user_id,account_id' }
    )
  }

  revalidatePath('/super-admin')
  return { success: true as const, accountId: account.id }
}

export async function createTenantUserAction(input: {
  tenantId: string
  accountId: string // branch UUID or 'all'
  role: 'staff' | 'admin'
  name: string
  email: string
  password: string
}) {
  await requireSuperAdmin()

  const email = input.email.trim().toLowerCase()
  const password = input.password.trim()
  const displayName = input.name.trim() || email.split('@')[0] || 'Staff'
  const role: 'admin' | 'staff' = input.role === 'admin' ? 'admin' : 'staff'

  if (!input.tenantId || !email || password.length < 6) {
    return {
      success: false as const,
      error: 'Valid email and password (min 6 characters) are required.',
    }
  }

  const { data: branches, error: branchErr } = await supabaseAdmin
    .from('accounts')
    .select('id')
    .eq('tenant_id', input.tenantId)
    .order('created_at', { ascending: true })

  if (branchErr || !branches?.length) {
    return { success: false as const, error: 'Tenant has no active branch accounts.' }
  }

  const assignAllBranches = input.accountId === 'all'
  const targetBranches = assignAllBranches
    ? branches
    : branches.filter((b: { id: string }) => b.id === input.accountId)

  if (targetBranches.length === 0) {
    return { success: false as const, error: 'Selected branch does not belong to this tenant.' }
  }

  const appMeta: Record<string, unknown> = {
    role,
    tenant_id: input.tenantId,
  }
  if (!assignAllBranches) {
    appMeta.account_id = targetBranches[0].id
  }

  const userResult = await createOrAttachTenantUser({
    email,
    password,
    displayName,
    role,
    appMeta,
    tenantId: input.tenantId,
  })

  if (!userResult.success) {
    return { success: false as const, error: userResult.error }
  }

  // Replace previous memberships for this tenant in case branch scope changed.
  await supabaseAdmin
    .from('account_memberships')
    .delete()
    .eq('user_id', userResult.userId)
    .eq('tenant_id', input.tenantId)

  const membershipRows = targetBranches.map((branch: { id: string }) => ({
    user_id: userResult.userId,
    tenant_id: input.tenantId,
    account_id: branch.id,
    role,
  }))

  const { error: memberErr } = await supabaseAdmin
    .from('account_memberships')
    .upsert(membershipRows, { onConflict: 'user_id,account_id' })

  if (memberErr) {
    return { success: false as const, error: memberErr.message }
  }

  revalidatePath('/super-admin')
  return { success: true as const, userId: userResult.userId }
}

export async function deleteTenantUserAction(input: {
  tenantId: string
  userId: string
}) {
  await requireSuperAdmin()

  if (!input.tenantId || !input.userId) {
    return { success: false as const, error: 'Missing tenant or user ID.' }
  }

  const { data: target, error: userErr } = await supabaseAdmin.auth.admin.getUserById(input.userId)
  if (userErr || !target?.user) {
    return { success: false as const, error: 'User not found.' }
  }
  if (target.user.app_metadata?.role === 'super_admin') {
    return { success: false as const, error: 'Super Admin login cannot be deleted here.' }
  }

  await supabaseAdmin
    .from('account_memberships')
    .delete()
    .eq('user_id', input.userId)
    .eq('tenant_id', input.tenantId)

  const { count: remaining } = await supabaseAdmin
    .from('account_memberships')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', input.userId)

  if ((remaining ?? 0) === 0) {
    await supabaseAdmin.auth.admin.deleteUser(input.userId)
  }

  revalidatePath('/super-admin')
  return { success: true as const }
}

export async function updateTenantStatusAction(input: {
  tenantId: string
  status?: TenantStatus
  extendDays?: number
}) {
  await requireSuperAdmin()

  const { data: current, error: fetchErr } = await supabaseAdmin
    .from('tenants')
    .select('id, status, trial_ends_at')
    .eq('id', input.tenantId)
    .single()

  if (fetchErr || !current) {
    return { success: false as const, error: 'Tenant not found.' }
  }

  const updates: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  }

  if (input.status) {
    updates.status = input.status
  }

  if (input.extendDays && input.extendDays > 0) {
    const currentEndMs = Date.parse(current.trial_ends_at)
    const baseMs = Number.isFinite(currentEndMs) && currentEndMs > Date.now() ? currentEndMs : Date.now()
    updates.trial_ends_at = new Date(baseMs + input.extendDays * 86_400_000).toISOString()
    if (!input.status && current.status === 'suspended') {
      updates.status = 'trial'
    }
  }

  const { error } = await supabaseAdmin
    .from('tenants')
    .update(updates)
    .eq('id', input.tenantId)

  if (error) return { success: false as const, error: error.message }

  revalidatePath('/super-admin')
  return { success: true as const }
}

export async function updateTenantPackageAction(input: {
  tenantId: string
  allowedModules: Partial<PackageModules>
  name?: string
  tagline?: string
  logoUrl?: string
  supportPhone?: string
  supportEmail?: string
}) {
  await requireSuperAdmin()

  const allowedModules = normalizePackageModules(input.allowedModules, ALL_PACKAGE_MODULES_ENABLED)
  const packageTier = inferPackageTier(allowedModules)
  const nowIso = new Date().toISOString()

  const tenantUpdates: Record<string, unknown> = {
    package_tier: packageTier,
    allowed_modules: allowedModules,
    updated_at: nowIso,
  }
  const cleanName = input.name?.trim()
  if (cleanName) {
    tenantUpdates.name = cleanName
    tenantUpdates.short_name = cleanName
  }
  if (input.tagline !== undefined) {
    tenantUpdates.tagline = input.tagline.trim() || 'Gaming Café'
  }
  const cleanLogoUrl = input.logoUrl?.trim()
  if (cleanLogoUrl) {
    tenantUpdates.logo_url = cleanLogoUrl
    tenantUpdates.favicon_url = cleanLogoUrl === '/bp_logo.png' ? null : cleanLogoUrl
  }
  if (input.supportPhone !== undefined) {
    tenantUpdates.support_phone = input.supportPhone.trim()
  }
  if (input.supportEmail !== undefined) {
    tenantUpdates.support_email = input.supportEmail.trim()
  }

  const { data: currentTenant } = await supabaseAdmin
    .from('tenants')
    .select('name, tagline, logo_url')
    .eq('id', input.tenantId)
    .maybeSingle()

  const { error } = await supabaseAdmin
    .from('tenants')
    .update(tenantUpdates)
    .eq('id', input.tenantId)

  if (error) {
    return { success: false as const, error: error.message }
  }

  if (cleanLogoUrl && cleanLogoUrl !== currentTenant?.logo_url) {
    await syncBranchLogoForTenant(input.tenantId, currentTenant?.logo_url, cleanLogoUrl, nowIso)
  }

  if (cleanName && currentTenant?.name && cleanName !== currentTenant.name) {
    await supabaseAdmin
      .from('accounts')
      .update({ name: cleanName, short_name: cleanName, updated_at: nowIso })
      .eq('tenant_id', input.tenantId)
      .eq('name', currentTenant.name)
  }
  if (input.tagline !== undefined) {
    const cleanTagline = input.tagline.trim() || 'Gaming Café'
    await supabaseAdmin
      .from('accounts')
      .update({ tagline: cleanTagline, updated_at: nowIso })
      .eq('tenant_id', input.tenantId)
      .eq('tagline', currentTenant?.tagline || 'Gaming Café')
  }

  const { data: branches } = await supabaseAdmin
    .from('accounts')
    .select('id')
    .eq('tenant_id', input.tenantId)

  const moduleColumns = arenaSettingsModuleColumns(allowedModules)
  for (const branch of branches || []) {
    await supabaseAdmin
      .from('arena_settings')
      .upsert(
        {
          account_id: branch.id,
          ...moduleColumns,
          updated_at: nowIso,
        },
        { onConflict: 'account_id' }
      )
    await runWithAccountId(branch.id, async () => {
      invalidateCacheTag(CACHE_TAGS.arenaSettings)
    })
  }

  revalidatePath('/super-admin')
  revalidatePath('/admin/settings')
  revalidatePath('/admin/dashboard')
  return { success: true as const, packageTier, allowedModules }
}

export async function updateBranchAccountAction(input: {
  accountId: string
  customDomain?: string | null
  onlinePaymentsEnabled?: boolean
  status?: AccountStatus
}) {
  await requireSuperAdmin()

  const updates: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  }

  if (input.customDomain !== undefined) {
    updates.custom_domain = sanitizeDomain(input.customDomain)
  }
  if (input.onlinePaymentsEnabled !== undefined) {
    updates.online_payments_enabled = input.onlinePaymentsEnabled
  }
  if (input.status !== undefined) {
    updates.status = input.status
  }

  const { error } = await supabaseAdmin
    .from('accounts')
    .update(updates)
    .eq('id', input.accountId)

  if (error) return { success: false as const, error: error.message }

  revalidatePath('/super-admin')
  return { success: true as const }
}

export async function switchActiveBranchAction(accountSlug: string) {
  await requireSuperAdmin()
  const cookieStore = await cookies()
  cookieStore.set(TENANT_DEV_COOKIE, accountSlug.trim().toLowerCase(), {
    path: '/',
    sameSite: 'lax',
  })
  return { success: true as const }
}

async function seedStarterDeviceTypesForAccount(targetAccountId: string) {
  const { data: defaultAccount } = await supabaseAdmin
    .from('accounts')
    .select('id')
    .eq('is_default', true)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle()

  if (!defaultAccount?.id || defaultAccount.id === targetAccountId) return

  const { data: templates } = await supabaseAdmin
    .from('device_types')
    .select(
      'name, display_name, description, regular_hourly_rate, single_player_hourly_rate, included_players, max_players, extra_player_charge, display_order, is_active'
    )
    .eq('account_id', defaultAccount.id)
    .order('display_order', { ascending: true })

  if (!templates?.length) return

  await supabaseAdmin.from('device_types').upsert(
    templates.map((t: any) => ({
      account_id: targetAccountId,
      name: t.name,
      display_name: t.display_name,
      description: t.description,
      regular_hourly_rate: t.regular_hourly_rate,
      single_player_hourly_rate: t.single_player_hourly_rate,
      included_players: t.included_players,
      max_players: t.max_players,
      extra_player_charge: t.extra_player_charge,
      display_order: t.display_order,
      is_active: t.is_active,
    })),
    { onConflict: 'account_id,name' }
  )
}

async function purgeBranchDataFromDb(accountId: string) {
  // Delete in dependency-safe leaf -> parent order so RESTRICT FKs never block cleanup.
  const orderedTables = [
    'wallet_spend_allocations',
    'wallet_reservations',
    'wallet_credit_lots',
    'wallet_transactions',
    'customer_wallets',
    'wallet_offers',
    'hour_pass_uses',
    'customer_subscriptions',
    'subscriptions',
    'subscription_plans',
    'shared_play_payment_events',
    'shared_play_change_history',
    'shared_play_periods',
    'shared_play_participants',
    'booking_payment_events',
    'booking_accessory_items',
    'booking_line_items',
    'booking_food_items',
    'booking_device_slots',
    'payment_orders',
    'bookings',
    'payment_groups',
    'accessory_sales',
    'snooker_accessories',
    'menu_items',
    'event_registration_payments',
    'event_registrations',
    'events',
    'devices',
    'device_types',
    'promo_codes',
    'happy_hour_rules',
    'expenses',
    'customers',
    'otp_sessions',
    'booking_number_counters',
    'arena_settings',
    'account_memberships',
  ]

  for (const tbl of orderedTables) {
    const { error } = await supabaseAdmin.from(tbl).delete().eq('account_id', accountId)
    const isMissingTable =
      error &&
      (error.code === '42P01' ||
        error.code === 'PGRST205' ||
        /Could not find the table|does not exist/i.test(error.message || ''))
    if (error && !isMissingTable) {
      throw new Error(`Failed clearing ${tbl}: ${error.message}`)
    }
  }
}

async function cleanupEmptyBranchData(accountId: string) {
  await purgeBranchDataFromDb(accountId)
}

async function deleteScopedAuthUsers(opts: { accountId?: string; tenantId?: string }) {
  const { data: listData } = await supabaseAdmin.auth.admin.listUsers({ perPage: 1000 })
  for (const user of listData?.users || []) {
    const role = user.app_metadata?.role
    if (role === 'super_admin') continue

    const userAccountId = user.app_metadata?.account_id as string | undefined
    const userTenantId = user.app_metadata?.tenant_id as string | undefined
    const matchesTarget =
      (opts.tenantId && userTenantId === opts.tenantId) ||
      (opts.accountId && userAccountId === opts.accountId)

    if (!matchesTarget) continue

    // Only delete the auth user if they have no remaining memberships in any other branch.
    const { count: remaining } = await supabaseAdmin
      .from('account_memberships')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', user.id)

    if ((remaining ?? 0) === 0) {
      await supabaseAdmin.auth.admin.deleteUser(user.id)
    }
  }
}

export async function deleteBranchAccountAction(accountId: string) {
  await requireSuperAdmin()

  const { data: acc, error: fetchErr } = await supabaseAdmin
    .from('accounts')
    .select('id, tenant_id, slug, is_default')
    .eq('id', accountId)
    .single()

  if (fetchErr || !acc) {
    return { success: false as const, error: 'Branch account not found.' }
  }
  if (acc.is_default) {
    return { success: false as const, error: 'Default Break Point Arena branch cannot be deleted.' }
  }

  const { count: siblingCount } = await supabaseAdmin
    .from('accounts')
    .select('id', { count: 'exact', head: true })
    .eq('tenant_id', acc.tenant_id)
  if ((siblingCount ?? 0) <= 1) {
    return {
      success: false as const,
      error: 'A tenant must keep at least 1 branch. Use Delete Tenant if removing the whole club.',
    }
  }

  try {
    await purgeBranchDataFromDb(accountId)
    const { error: delErr } = await supabaseAdmin.from('accounts').delete().eq('id', accountId)
    if (delErr) {
      return { success: false as const, error: delErr.message }
    }
    await deleteScopedAuthUsers({ accountId })
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : 'Failed to delete branch from database.',
    }
  }

  const cookieStore = await cookies()
  if (cookieStore.get(TENANT_DEV_COOKIE)?.value === acc.slug) {
    cookieStore.delete(TENANT_DEV_COOKIE)
  }

  revalidatePath('/super-admin')
  return { success: true as const }
}

export async function deleteTenantAction(tenantId: string) {
  await requireSuperAdmin()

  const { data: tenant, error: fetchErr } = await supabaseAdmin
    .from('tenants')
    .select('id, slug, accounts(id, slug, is_default)')
    .eq('id', tenantId)
    .single()

  if (fetchErr || !tenant) {
    return { success: false as const, error: 'Tenant not found.' }
  }
  if (tenant.slug === 'breakpoint' || (tenant.accounts || []).some((a: any) => a.is_default)) {
    return { success: false as const, error: 'Default Break Point Arena tenant cannot be deleted.' }
  }

  const branches = (tenant.accounts || []) as Array<{ id: string; slug: string }>

  try {
    for (const branch of branches) {
      await purgeBranchDataFromDb(branch.id)
      const { error: accDelErr } = await supabaseAdmin.from('accounts').delete().eq('id', branch.id)
      if (accDelErr) {
        return { success: false as const, error: accDelErr.message }
      }
    }

    const { error: delErr } = await supabaseAdmin.from('tenants').delete().eq('id', tenantId)
    if (delErr) {
      return { success: false as const, error: delErr.message }
    }

    await deleteScopedAuthUsers({ tenantId })

    const cookieStore = await cookies()
    const activeSlug = cookieStore.get(TENANT_DEV_COOKIE)?.value
    if (activeSlug && branches.some((b) => b.slug === activeSlug)) {
      cookieStore.delete(TENANT_DEV_COOKIE)
    }
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : 'Failed to delete tenant from database.',
    }
  }

  revalidatePath('/super-admin')
  return { success: true as const }
}
