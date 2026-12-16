import { revalidateTag, unstable_cache } from 'next/cache'
import { resolveActiveAccountId, runWithAccountId } from '@/lib/supabase/server'

export const CACHE_TAGS = {
  subscriptionPlans: 'subscription-plans',
  walletOffers: 'wallet-offers',
  devicesCatalog: 'devices-catalog',
  happyHours: 'happy-hours',
  menuItems: 'menu-items',
  events: 'events',
  snookerAccessories: 'snooker-accessories',
  arenaSettings: 'arena-settings',
} as const

export type CacheTag = (typeof CACHE_TAGS)[keyof typeof CACHE_TAGS]

/**
 * Wrap a DB query in Next.js Server Data Cache (`unstable_cache`) inside the
 * Next.js runtime, falling back to direct execution in standalone CLI scripts
 * (`tsx scripts/verify-*.ts`) where Next's incrementalCache store is absent.
 */
export function createCachedQuery<TArgs extends any[], TResult>(
  fn: (...args: TArgs) => Promise<TResult>,
  keyParts: string[],
  options: { tags: CacheTag[]; revalidate: number }
): (...args: TArgs) => Promise<TResult> {
  const cached = unstable_cache(
    async (accountId: string, ...args: any[]) =>
      runWithAccountId(accountId, () => fn(...(args as TArgs))),
    keyParts,
    options
  )
  return async (...args: TArgs) => {
    const accountId = await resolveActiveAccountId()
    try {
      return await cached(accountId, ...args)
    } catch (error) {
      if (
        error instanceof Error &&
        (error.message.includes('incrementalCache') ||
          error.message.includes('staticGenerationAsyncStorage'))
      ) {
        return await runWithAccountId(accountId, () => fn(...args))
      }
      throw error
    }
  }
}

/**
 * Immediately invalidate one or more Next.js Server Data Cache tags (`{ expire: 0 }`)
 * from Server Actions or Route Handlers, safely no-oping outside Next's runtime.
 */
export function invalidateCacheTag(...tags: CacheTag[]): void {
  for (const tag of tags) {
    try {
      revalidateTag(tag, { expire: 0 })
    } catch {
      // No-op when executed in standalone CLI verification scripts.
    }
  }
}
