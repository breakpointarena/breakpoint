import { createClient } from '@supabase/supabase-js'

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!

const KEY_SHAPES = [
  { prefix: 'sb_secret_', label: 'secret key' },
  { prefix: 'eyJ', label: 'service_role JWT' },
] as const

const keyShape = KEY_SHAPES.find((shape) => supabaseServiceKey?.startsWith(shape.prefix))

if (!supabaseServiceKey) {
  console.error('❌ SUPABASE_SERVICE_ROLE_KEY is not set.')
} else if (supabaseServiceKey.startsWith('sb_publishable_')) {
  console.error(
    '❌ SUPABASE_SERVICE_ROLE_KEY holds the PUBLISHABLE key. ' +
      'Server code needs the secret key (Settings > API Keys > Secret keys).'
  )
} else if (!keyShape) {
  console.error(
    '❌ SUPABASE_SERVICE_ROLE_KEY does not look like a Supabase key ' +
      '(expected sb_secret_... or a service_role JWT beginning eyJ).'
  )
} else {
  console.log(`✅ SUPABASE_SERVICE_ROLE_KEY loaded (${keyShape.label})`)
}

/**
 * Unscoped service-role client.
 * Reserved for tenant resolution (`tenants`, `accounts`, `account_memberships`),
 * middleware auth checks, and `/super-admin` platform management.
 * All operational business queries must go through `supabaseAdmin` in `server.ts`.
 */
export const rawSupabaseAdmin = createClient(supabaseUrl, supabaseServiceKey, {
  auth: {
    autoRefreshToken: false,
    persistSession: false,
  },
})
