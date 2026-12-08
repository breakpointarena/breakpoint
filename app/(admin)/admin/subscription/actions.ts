'use server'

import { revalidatePath } from 'next/cache'
import { supabaseAdmin } from '@/lib/supabase/server'
import { requireStaff } from "@/lib/auth/require-admin";
import { CACHE_TAGS, createCachedQuery, invalidateCacheTag } from '@/lib/cache/tags'

const fetchCachedAdminPlansCatalog = createCachedQuery(
  async () => {
    const [
      { data, error },
      { data: deviceTypes, error: deviceTypesError },
    ] = await Promise.all([
      supabaseAdmin
        .from('subscription_plans')
        .select('*')
        .eq('plan_type', 'membership')
        .order('created_at', { ascending: false }),
      supabaseAdmin
        .from('device_types')
        .select('id, name, display_name, regular_hourly_rate, is_active')
        .order('display_order', { ascending: true }),
    ])

    if (error) throw new Error(error.message)
    if (deviceTypesError) throw new Error(deviceTypesError.message)
    return { plans: data || [], deviceTypes: deviceTypes || [] }
  },
  ['admin-subscription-plans-catalog'],
  { tags: [CACHE_TAGS.subscriptionPlans, CACHE_TAGS.devicesCatalog], revalidate: 3600 }
)

export async function getSubscriptionPlans() {
  await requireStaff();

  try {
    const { plans: data, deviceTypes } = await fetchCachedAdminPlansCatalog()

    const deviceTypeNameById = new Map(
      (deviceTypes || []).map((deviceType: {
        id: string
        display_name: string
      }) => [deviceType.id, deviceType.display_name])
    )

    return {
      success: true,
      data: (data || []).map((plan: {
        device_type_id: string | null
        [key: string]: unknown
      }) => ({
        ...plan,
        device_type_name: plan.device_type_id
          ? deviceTypeNameById.get(plan.device_type_id) || null
          : null,
      })),
      deviceTypes: deviceTypes || [],
      mesaage: 'Subscription Plan fetch successfully',
    }
  } catch (error: any) {
    return {
      success: false,
      data: null,
      deviceTypes: [],
      error: error.message || 'Failed to fetch plans',
    }
  }
}

export async function createSubscriptionPlan(formData: FormData) {
  await requireStaff();

  // Parse boolean correctly depending on if it comes from a hidden input ("true") or a checkbox ("on")
  const isActiveRaw = formData.get('is_active')
  const isActive = isActiveRaw === 'true' || isActiveRaw === 'on'

  // Validate inputs
  const name = formData.get('name') as string
  const description = formData.get('description') as string
  const price = Number(formData.get('price') || 0)
  const durationMonths = parseInt((formData.get('duration_months') as string) || '1', 10)

  if (!name || name.trim().length === 0) {
    return { success: false, error: 'Plan name is required' }
  }

  if (!description || description.trim().length < 10) {
    return { success: false, error: 'Description must be at least 10 characters' }
  }

  if (!Number.isFinite(price) || price <= 0) {
    return { success: false, error: 'Price must be greater than 0' }
  }

  if (durationMonths < 1 || durationMonths > 60) {
    return { success: false, error: 'Duration must be between 1 and 60 months' }
  }

  const { error } = await supabaseAdmin.from('subscription_plans').insert([
    {
      name: name.trim(),
      description: description.trim(),
      // Ensure duration is at least 1 month and max 60 months
      duration_months: Math.max(1, Math.min(60, durationMonths)),
      // Ensure price is formatted as a number and greater than 0
      price: Math.max(1, price),
      // Ensure discount is between 0 and 100
      discount_percentage: Math.max(
        0,
        Math.min(100, parseInt((formData.get('discount_percentage') as string) || '20', 10))
      ),
      plan_type: 'membership',
      device_type_id: null,
      hours_included: null,
      standard_value: null,
      is_active: isActive,
    },
  ])

  if (error) return { success: false, error: error.message }

  invalidateCacheTag(CACHE_TAGS.subscriptionPlans)
  revalidatePath('/admin/subscription')
  revalidatePath('/subscription')
  return { success: true }
}

export async function updateSubscriptionPlan(formData: FormData) {
  await requireStaff();

  const id = formData.get('id') as string

  const isActiveRaw = formData.get('is_active')
  const isActive = isActiveRaw === 'true' || isActiveRaw === 'on'

  // Validate inputs
  const name = formData.get('name') as string
  const description = formData.get('description') as string
  const price = Number(formData.get('price') || 0)
  const durationMonths = parseInt((formData.get('duration_months') as string) || '1', 10)

  if (!name || name.trim().length === 0) {
    return { success: false, error: 'Plan name is required' }
  }

  if (!description || description.trim().length < 10) {
    return { success: false, error: 'Description must be at least 10 characters' }
  }

  if (!Number.isFinite(price) || price <= 0) {
    return { success: false, error: 'Price must be greater than 0' }
  }

  if (durationMonths < 1 || durationMonths > 60) {
    return { success: false, error: 'Duration must be between 1 and 60 months' }
  }

  const { data: existingPlan, error: planError } = await supabaseAdmin
    .from('subscription_plans')
    .select('plan_type')
    .eq('id', id)
    .single()
  if (planError) return { success: false, error: planError.message }

  const { count, error: countError } = await supabaseAdmin
    .from('subscriptions')
    .select('id', { count: 'exact', head: true })
    .eq('subscription_plan_id', id)
  if (countError) return { success: false, error: countError.message }
  if ((count || 0) > 0) {
    if (existingPlan.plan_type !== 'membership') {
      return { success: false, error: 'A plan type cannot be changed after it has been purchased.' }
    }
  }

  const { error } = await supabaseAdmin
    .from('subscription_plans')
    .update({
      name: name.trim(),
      description: description.trim(),
      duration_months: Math.max(1, Math.min(60, durationMonths)),
      price: Math.max(1, price),
      discount_percentage: Math.max(
        0,
        Math.min(100, parseInt((formData.get('discount_percentage') as string) || '20', 10))
      ),
      plan_type: 'membership',
      device_type_id: null,
      hours_included: null,
      standard_value: null,
      is_active: isActive,
    })
    .eq('id', id)

  if (error) return { success: false, error: error.message }

  invalidateCacheTag(CACHE_TAGS.subscriptionPlans)
  revalidatePath('/admin/subscription')
  revalidatePath('/subscription')
  return { success: true }
}

export async function deleteSubscriptionPlan(id: string) {
  await requireStaff();

  // Keep the plan row when subscriptions reference it so purchase history and
  // the foreign-key relationship remain valid. In that case, removing a plan
  // from sale means deactivating it rather than deleting it.
  const { count, error: countError } = await supabaseAdmin
    .from('subscriptions')
    .select('id', { count: 'exact', head: true })
    .eq('subscription_plan_id', id)

  if (countError) return { success: false, error: countError.message }

  if ((count || 0) > 0) {
    const { error } = await supabaseAdmin
      .from('subscription_plans')
      .update({ is_active: false })
      .eq('id', id)

    if (error) return { success: false, error: error.message }

    invalidateCacheTag(CACHE_TAGS.subscriptionPlans)
    revalidatePath('/admin/subscription')
    revalidatePath('/subscription')
    return { success: true, deactivated: true }
  }

  const { error } = await supabaseAdmin.from('subscription_plans').delete().eq('id', id)

  if (error) return { success: false, error: error.message }

  invalidateCacheTag(CACHE_TAGS.subscriptionPlans)
  revalidatePath('/admin/subscription')
  revalidatePath('/subscription')
  return { success: true, deactivated: false }
}

export async function getSubscriptionPlanDetails(id: string) {
  await requireStaff();

  try {
    const { data, error } = await supabaseAdmin
      .from('subscription_plans')
      .select('*')
      .eq('id', id)
      .single()

    const currentDate = new Date()
    const validityDate = new Date(currentDate)

    if (data.duration_months) {
      validityDate.setMonth(validityDate.getMonth() + data.duration_months)
    }

    const responseData = {
      ...data,
      validity: validityDate.toISOString(),
    }
    if (error) throw new Error(error.message)

    revalidatePath('/admin/subscription')

    return {
      success: true,
      data: responseData,
      message: 'Plan details fetch successfully',
    }
  } catch (error: any) {
    return {
      success: false,
      data: null,
      message: error.message || 'Failed to fetch plans details',
    }
  }
}
