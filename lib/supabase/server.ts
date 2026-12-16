import { AsyncLocalStorage } from 'node:async_hooks'
import { rawSupabaseAdmin } from './raw'

export { rawSupabaseAdmin }

const accountContextStorage = new AsyncLocalStorage<string>()

/**
 * Explicitly binds all `supabaseAdmin` queries inside `fn` to `accountId`.
 * Useful in tests, background workers, and webhooks.
 */
export function runWithAccountId<T>(accountId: string, fn: () => Promise<T>): Promise<T> {
  return accountContextStorage.run(accountId, fn)
}

export const TENANT_SCOPED_TABLES = new Set<string>([
  'device_types',
  'devices',
  'device_type_offers',
  'menu_items',
  'snooker_accessories',
  'accessory_sales',
  'promo_codes',
  'happy_hour_rules',
  'expenses',
  'subscription_plans',
  'subscriptions',
  'customer_subscriptions',
  'hour_pass_uses',
  'customers',
  'customer_wallets',
  'wallet_offers',
  'wallet_transactions',
  'wallet_credit_lots',
  'wallet_reservations',
  'wallet_spend_allocations',
  'payment_groups',
  'payment_orders',
  'bookings',
  'booking_device_slots',
  'booking_food_items',
  'booking_line_items',
  'booking_accessory_items',
  'booking_payment_events',
  'shared_play_participants',
  'shared_play_periods',
  'shared_play_payment_events',
  'shared_play_change_history',
  'shared_play_sit_out_schedules',
  'events',
  'event_registrations',
  'event_registration_payments',
  'otp_sessions',
  'booking_number_counters',
  'arena_settings',
  'admin_users',
])

const TENANT_SCOPED_RPCS = new Set<string>([
  'generate_booking_number',
  'get_or_create_customer',
  'begin_otp_session',
  'consume_otp_attempt',
  'check_otp_rate_limit',
  'validate_session_token',
])

let cachedDefaultAccountId: string | null = null

async function getDefaultAccountIdFallback(): Promise<string> {
  if (cachedDefaultAccountId) return cachedDefaultAccountId
  const { data } = await rawSupabaseAdmin
    .from('accounts')
    .select('id')
    .eq('is_default', true)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle()

  if (!data?.id) {
    throw new Error('No default account found in public.accounts.')
  }
  cachedDefaultAccountId = data.id
  return data.id
}

export async function resolveActiveAccountId(): Promise<string> {
  const fromAsyncStore = accountContextStorage.getStore()
  if (fromAsyncStore) return fromAsyncStore

  try {
    const { resolveCurrentTenantAccount } = await import('@/lib/tenant/resolve')
    const ctx = await resolveCurrentTenantAccount()
    return ctx.accountId
  } catch {
    // Outside a Next.js HTTP request scope (e.g. CLI scripts/tests)
    return getDefaultAccountIdFallback()
  }
}

function injectAccountIdIntoRows(values: unknown, accountId: string): unknown {
  if (Array.isArray(values)) {
    return values.map((row) =>
      row && typeof row === 'object'
        ? { ...(row as Record<string, unknown>), account_id: (row as Record<string, unknown>).account_id ?? accountId }
        : row
    )
  }
  if (values && typeof values === 'object') {
    const obj = values as Record<string, unknown>
    return { ...obj, account_id: obj.account_id ?? accountId }
  }
  return values
}

type ChainedStep = { prop: string; args: unknown[] }

function createDeferredQueryProxy(table: string) {
  const steps: ChainedStep[] = []

  const execute = async () => {
    const accountId = await resolveActiveAccountId()
    let query: any = rawSupabaseAdmin.from(table)

    if (steps.length === 0) {
      return query
    }

    const first = steps[0]
    if (first.prop === 'insert' || first.prop === 'upsert') {
      const nextArgs = [...first.args]
      nextArgs[0] = injectAccountIdIntoRows(nextArgs[0], accountId)
      query = query[first.prop](...nextArgs)
      for (let i = 1; i < steps.length; i++) {
        query = query[steps[i].prop](...steps[i].args)
      }
    } else if (first.prop === 'select' || first.prop === 'update' || first.prop === 'delete') {
      query = query[first.prop](...first.args)
      query = query.eq('account_id', accountId)
      for (let i = 1; i < steps.length; i++) {
        query = query[steps[i].prop](...steps[i].args)
      }
    } else {
      for (const step of steps) {
        query = query[step.prop](...step.args)
      }
    }

    return await query
  }

  const proxy: any = new Proxy(
    {},
    {
      get(_target, prop) {
        if (prop === Symbol.toStringTag) return 'Promise'
        if (prop === 'then') {
          return (onfulfilled?: any, onrejected?: any) =>
            execute().then(onfulfilled, onrejected)
        }
        if (prop === 'catch') {
          return (onrejected?: any) => execute().catch(onrejected)
        }
        if (prop === 'finally') {
          return (onfinally?: any) => execute().finally(onfinally)
        }
        return (...args: unknown[]) => {
          steps.push({ prop: String(prop), args })
          return proxy
        }
      },
    }
  )

  return proxy
}

function createDeferredRpcProxy(
  fn: string,
  args?: Record<string, unknown>,
  options?: Record<string, unknown>
) {
  const steps: ChainedStep[] = []

  const execute = async () => {
    const accountId = await resolveActiveAccountId()
    const nextArgs: Record<string, unknown> = { ...(args || {}) }
    if (nextArgs.p_account_id === undefined) {
      nextArgs.p_account_id = accountId
    }
    let query: any = rawSupabaseAdmin.rpc(fn, nextArgs, options as any)
    for (const step of steps) {
      query = query[step.prop](...step.args)
    }
    return await query
  }

  const proxy: any = new Proxy(
    {},
    {
      get(_target, prop) {
        if (prop === Symbol.toStringTag) return 'Promise'
        if (prop === 'then') {
          return (onfulfilled?: any, onrejected?: any) =>
            execute().then(onfulfilled, onrejected)
        }
        if (prop === 'catch') {
          return (onrejected?: any) => execute().catch(onrejected)
        }
        if (prop === 'finally') {
          return (onfinally?: any) => execute().finally(onfinally)
        }
        return (...stepArgs: unknown[]) => {
          steps.push({ prop: String(prop), args: stepArgs })
          return proxy
        }
      },
    }
  )

  return proxy
}

/**
 * Tenant-scoped admin client.
 * Every `.from(table)` on an operational table automatically filters/stamps `account_id`
 * for the active branch account resolved from the request (or `runWithAccountId`).
 */
export const supabaseAdmin: typeof rawSupabaseAdmin = new Proxy(rawSupabaseAdmin, {
  get(target, prop, receiver) {
    if (prop === 'from') {
      return (table: string) => {
        if (!TENANT_SCOPED_TABLES.has(table)) {
          return target.from(table as any)
        }
        return createDeferredQueryProxy(table)
      }
    }
    if (prop === 'rpc') {
      return (fn: string, args?: Record<string, unknown>, options?: Record<string, unknown>) => {
        if (!TENANT_SCOPED_RPCS.has(fn)) {
          return target.rpc(fn as any, args as any, options as any)
        }
        return createDeferredRpcProxy(fn, args, options)
      }
    }
    const value = Reflect.get(target, prop, receiver)
    return typeof value === 'function' ? value.bind(target) : value
  },
})
