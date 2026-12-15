'use server'

import { getArenaSettings } from '@/lib/settings/server'
import type { ArenaSettings } from '@/lib/settings/arenaSettings'

export async function getPublicArenaSettings(): Promise<ArenaSettings> {
  return getArenaSettings()
}
