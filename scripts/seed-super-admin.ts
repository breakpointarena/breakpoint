/**
 * Promotes or creates the Platform Super-Admin user in Supabase Auth.
 *
 * Usage:
 *   $env:SUPER_ADMIN_EMAIL = "owner@yourdomain.in"
 *   $env:SUPER_ADMIN_PASSWORD = "ChooseAStrongPassword"
 *   npx tsx scripts/seed-super-admin.ts
 */

import { loadEnvConfig } from '@next/env'
import { createClient } from '@supabase/supabase-js'

loadEnvConfig(process.cwd())

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY

if (!supabaseUrl || !serviceKey) {
  console.error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set.')
  process.exit(1)
}

const email = (process.env.SUPER_ADMIN_EMAIL || 'superadmin@breakpointarena.com').trim().toLowerCase()
const password = process.env.SUPER_ADMIN_PASSWORD?.trim()

const adminClient = createClient(supabaseUrl, serviceKey, {
  auth: { autoRefreshToken: false, persistSession: false },
})

async function run() {
  const { data: listData, error: listErr } = await adminClient.auth.admin.listUsers({
    perPage: 1000,
  })
  if (listErr) throw listErr

  const existing = listData.users.find((u) => u.email?.toLowerCase() === email)

  if (existing) {
    const nextAppMeta = {
      ...(existing.app_metadata || {}),
      role: 'super_admin',
    }
    const { error } = await adminClient.auth.admin.updateUserById(existing.id, {
      app_metadata: nextAppMeta,
      ...(password ? { password } : {}),
    })
    if (error) throw error
    console.log(`Promoted existing user ${email} (${existing.id}) to super_admin.`)
    return
  }

  if (!password) {
    console.error(`User ${email} not found. Set SUPER_ADMIN_PASSWORD to create a new super_admin user.`)
    process.exit(1)
  }

  const { data: created, error: createErr } = await adminClient.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    app_metadata: { role: 'super_admin' },
    user_metadata: { role: 'super_admin', name: 'Platform Super Admin' },
  })
  if (createErr) throw createErr

  console.log(`Created super_admin user ${email} (${created.user.id}).`)
}

run().catch((err) => {
  console.error('Failed to seed super_admin:', err)
  process.exit(1)
})
