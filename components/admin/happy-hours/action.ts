'use server'

import { supabaseAdmin } from "@/lib/supabase/server"
import { revalidatePath } from "next/cache"
import { CACHE_TAGS, createCachedQuery, invalidateCacheTag } from "@/lib/cache/tags"

export interface HappyHourInput {
  name: string
  discount: number
  devices: string
  schedule: string
  time_range: string
  status: 'LIVE' | 'PAUSED' | 'SCHEDULED'
}

/**
 * Device types, not individual stations.
 *
 * Happy hour eligibility (`isDeviceEligible` in `lib/happy-hours.ts`) only ever
 * matches a booking's device *type* name against this rule's `devices` string -
 * there is no station-level check anywhere in the pricing pipeline, because a
 * customer's physical station is not assigned until they take a hold, well
 * after any happy hour discount has already been shown and applied. Offering a
 * single-station option here previously stored a label like "Station 5 (PS5)",
 * which the type-only matcher still matched against every PS5 by substring -
 * so picking one station silently discounted the whole fleet instead of just
 * that unit.
 */
const fetchCachedHappyHourDeviceTypes = createCachedQuery(
  async () => {
    const { data, error } = await supabaseAdmin
      .from('device_types')
      .select('id, name, display_name')
      .eq('is_active', true)
      .order('display_order', { ascending: true })

    if (error) throw error
    return data || []
  },
  ['happy-hours-device-types'],
  { tags: [CACHE_TAGS.devicesCatalog], revalidate: 3600 }
)

const fetchCachedHappyHours = createCachedQuery(
  async () => {
    const { data, error } = await supabaseAdmin
      .from('happy_hour_rules')
      .select('*')
      .order('created_at', { ascending: false })

    if (error) throw error
    return data || []
  },
  ['admin-happy-hours-list'],
  { tags: [CACHE_TAGS.happyHours], revalidate: 300 }
)

export async function getDeviceTypes() {
  try {
    return await fetchCachedHappyHourDeviceTypes()
  } catch (error: any) {
    console.error('Error fetching device types:', error?.message || error)
    return []
  }
}

export async function getHappyHours() {
  try {
    const data = await fetchCachedHappyHours()
    return { success: true, data }
  } catch (error: any) {
    console.error('Error fetching happy hours:', error.message)
    return { success: false, error: error.message, data: [] }
  }
}

export async function addHappyHour(ruleData: HappyHourInput) {
  try {
    const { data, error } = await supabaseAdmin
      .from('happy_hour_rules')
      .insert([ruleData])
      .select()
      .single()

    if (error) throw error

    // Clear the cache for the page where your table lives
    invalidateCacheTag(CACHE_TAGS.happyHours)
    revalidatePath('/admin/happy-hours') 
    
    return { success: true, data }
  } catch (error: any) {
    console.error('Error adding happy hour:', error.message)
    return { success: false, error: error.message }
  }
}

export async function updateHappyHour(id: string, updates: Partial<HappyHourInput>) {
  try {
    const { data, error } = await supabaseAdmin
      .from('happy_hour_rules')
      .update(updates)
      .eq('id', id)
      .select()
      .single()

    if (error) throw error

    invalidateCacheTag(CACHE_TAGS.happyHours)
    revalidatePath('/admin/happy-hours')
    
    return { success: true, data }
  } catch (error: any) {
    console.error('Error updating happy hour:', error.message)
    return { success: false, error: error.message }
  }
}

export async function deleteHappyHour(id: string) {
  try {
    const { error } = await supabaseAdmin
      .from('happy_hour_rules')
      .delete()
      .eq('id', id)

    if (error) throw error

    invalidateCacheTag(CACHE_TAGS.happyHours)
    revalidatePath('/admin/happy-hours')
    
    return { success: true }
  } catch (error: any) {
    console.error('Error deleting happy hour:', error.message)
    return { success: false, error: error.message }
  }
}