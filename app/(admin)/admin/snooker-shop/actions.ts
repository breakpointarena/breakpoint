'use server'

import { revalidatePath } from 'next/cache'
import { requireAdminOrStaffPermission, requireStaff } from '@/lib/auth/require-admin'
import { round2 } from '@/lib/payments/money'
import { computeAccessoryDuePayment, type AccessoryDuePaymentInput } from '@/lib/payments/accessoryDuePayment'
import { revenueSplit } from '@/lib/payments/revenueSplit'
import { supabaseAdmin } from '@/lib/supabase/server'
import { getArenaSettings, getArenaSettingsForRole } from '@/lib/settings/server'
import { CACHE_TAGS, createCachedQuery, invalidateCacheTag } from '@/lib/cache/tags'

const categories = [
  'Snooker Cues', 'Pool Cues', 'Cues', 'Cue & Case Sets', 'Cue Cases', 'Chalks',
  'Cue Extensions', 'Cue Tips', 'Player Accessories', 'Shaft Care', 'Spare Shafts',
  'Tip Maintenance', 'Ball Accessories', 'Balls', 'American Pool', 'Table Accessories',
  // Keep earlier labels editable for products already in the inventory.
  'Chalk', 'Gloves', 'Tips', 'Other',
]
const normalisePhone = (value: string) => {
  const digits = String(value || '').replace(/\D/g, '')
  return digits.length === 12 && digits.startsWith('91') ? digits.slice(-10) : digits
}

const fetchCachedShopInventory = createCachedQuery(
  async (isAdmin: boolean) => {
    const query = isAdmin
      ? supabaseAdmin.from('snooker_accessories').select('*')
      : supabaseAdmin.from('snooker_accessories').select('id,name,category,description,price,stock_quantity,image_url,status').eq('status', 'available')
    const { data, error } = await query.order('category').order('name')
    if (error) throw error
    return data || []
  },
  ['snooker-shop-inventory'],
  { tags: [CACHE_TAGS.snookerAccessories], revalidate: 120 }
)

export async function getShopInventory() {
  const actor = await requireStaff()
  const roleSettings = await getArenaSettingsForRole(actor.role)
  const isAdmin = roleSettings.staffManageAccessories
  try {
    const products = await fetchCachedShopInventory(isAdmin)
    return { success: true as const, products, isAdmin }
  } catch {
    return { success: false as const, error: 'Could not load accessory stock.', products: [], isAdmin }
  }
}

export async function saveShopAccessory(formData: FormData) {
  await requireAdminOrStaffPermission('staffManageAccessories')
  const id = String(formData.get('id') || '')
  const name = String(formData.get('name') || '').trim()
  const category = String(formData.get('category') || '')
  const price = Number(formData.get('price'))
  const inventory_rate = Number(formData.get('inventory_rate'))
  const stock = Number(formData.get('stock_quantity'))
  const description = String(formData.get('description') || '').trim()
  const image_url = String(formData.get('image_url') || '').trim() || null
  if (name.length < 2 || name.length > 120 || !categories.includes(category) || !Number.isFinite(price) || price <= 0 || !Number.isFinite(inventory_rate) || inventory_rate < 0 || !Number.isInteger(stock) || stock < 0) {
    return { success: false as const, error: 'Check the name, category, inventory rate, market selling price, and whole-number stock quantity.' }
  }
  if (image_url) {
    try { if (!['http:', 'https:'].includes(new URL(image_url).protocol)) throw new Error() }
    catch { return { success: false as const, error: 'Image URL must start with https:// or http://.' } }
  }
  const values = { name, category, price, inventory_rate, stock_quantity: stock, description: description.slice(0, 1000), image_url, status: 'available', updated_at: new Date().toISOString() }
  const query = id ? await supabaseAdmin.from('snooker_accessories').update(values).eq('id', id) : await supabaseAdmin.from('snooker_accessories').insert(values)
  if (query.error) return { success: false as const, error: 'Could not save this accessory.' }
  invalidateCacheTag(CACHE_TAGS.snookerAccessories)
  revalidatePath('/admin/snooker-shop')
  return { success: true as const }
}

export async function setShopAccessoryStatus(id: string, status: 'available' | 'hidden') {
  await requireAdminOrStaffPermission('staffManageAccessories')
  if (!/^[0-9a-f-]{36}$/i.test(id) || !['available', 'hidden'].includes(status)) return { success: false as const, error: 'Invalid accessory update.' }
  const { data, error } = await supabaseAdmin.from('snooker_accessories').update({ status }).eq('id', id).select('id').maybeSingle()
  if (error) return { success: false as const, error: 'Could not update this accessory.' }
  if (!data) return { success: false as const, error: 'This accessory no longer exists.' }
  invalidateCacheTag(CACHE_TAGS.snookerAccessories)
  revalidatePath('/admin/snooker-shop')
  return { success: true as const }
}

export async function deleteShopAccessory(id: string) {
  await requireAdminOrStaffPermission('staffManageAccessories')
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { success: false as const, error: 'Invalid accessory.' }
  const [{ data: sale, error: saleError }, { data: bookingSale, error: bookingSaleError }] = await Promise.all([
    supabaseAdmin.from('accessory_sales').select('id').eq('accessory_id', id).limit(1).maybeSingle(),
    supabaseAdmin.from('booking_accessory_items').select('id').eq('accessory_id', id).limit(1).maybeSingle(),
  ])
  if (saleError || bookingSaleError) return { success: false as const, error: 'Could not check this accessory’s sales history.' }
  if (sale || bookingSale) return { success: false as const, error: 'This accessory has recorded sales and cannot be deleted. Hide it instead.' }
  const { data, error } = await supabaseAdmin.from('snooker_accessories').delete().eq('id', id).select('id').maybeSingle()
  if (error) return { success: false as const, error: 'Could not delete this accessory.' }
  if (!data) return { success: false as const, error: 'This accessory no longer exists.' }
  invalidateCacheTag(CACHE_TAGS.snookerAccessories)
  revalidatePath('/admin/snooker-shop')
  return { success: true as const }
}

export async function searchAccessoryCustomers(query: string) {
  await requireStaff()
  const term = String(query || '').trim().slice(0, 80)
  if (term.length < 2) return { success: true as const, customers: [] }
  const phoneTerm = normalisePhone(term)
  const byName = supabaseAdmin.from('customers').select('id,name,phone').ilike('name', `%${term}%`).order('name').limit(10)
  const byPhone = phoneTerm.length >= 2
    ? supabaseAdmin.from('customers').select('id,name,phone').ilike('phone', `${phoneTerm}%`).order('name').limit(10)
    : Promise.resolve({ data: [], error: null })
  const [names, phones] = await Promise.all([byName, byPhone])
  if (names.error || phones.error) return { success: false as const, error: 'Could not search customers.' }
  const unique = new Map([...(names.data || []), ...(phones.data || [])].map(customer => [customer.id, customer]))
  return { success: true as const, customers: [...unique.values()].slice(0, 10) }
}

export type AccessorySaleInput = {
  requestId: string
  accessoryId: string
  customerId: string
  saleDate: string
  quantity: number
  discountType: 'value' | 'percentage'
  discountValue: number
  paidAmount: number
  paymentMethod: 'cash' | 'upi' | 'card' | 'other' | 'split' | null
  cashAmount?: number
  upiAmount?: number
  cardAmount?: number
  otherAmount?: number
  notes?: string
}

export async function createAccessorySale(input: AccessorySaleInput) {
  const actor = await requireStaff()
  const arenaSettings = await getArenaSettingsForRole(actor.role)
  if (!arenaSettings.accessoriesEnabled) {
    return { success: false as const, error: 'Accessories are currently disabled in Arena Settings.' }
  }
  if (!/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(input.requestId) || !/^[0-9a-f-]{36}$/i.test(input.accessoryId)) {
    return { success: false as const, error: 'This sale form expired. Close it and try again.' }
  }
  if (!/^[0-9a-f-]{36}$/i.test(input.customerId)) {
    return { success: false as const, error: 'Select a customer from the database.' }
  }
  if (!Number.isInteger(input.quantity) || input.quantity < 1) {
    return { success: false as const, error: 'Enter a whole-number sale quantity of at least 1.' }
  }
  const parsedSaleDate = new Date(`${input.saleDate}T00:00:00.000Z`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.saleDate) || Number.isNaN(parsedSaleDate.getTime()) || parsedSaleDate.toISOString().slice(0, 10) !== input.saleDate) {
    return { success: false as const, error: 'Choose a valid sale date.' }
  }
  const hasSplit =
    input.cashAmount !== undefined ||
    input.upiAmount !== undefined ||
    input.cardAmount !== undefined ||
    input.otherAmount !== undefined
  const cashAmount = round2(Math.max(0, Number(input.cashAmount || 0)))
  const upiAmount = round2(Math.max(0, Number(input.upiAmount || 0)))
  const cardAmount = round2(Math.max(0, Number(input.cardAmount || 0)))
  const otherAmount = round2(Math.max(0, Number(input.otherAmount || 0)))
  if (
    hasSplit &&
    [input.cashAmount ?? 0, input.upiAmount ?? 0, input.cardAmount ?? 0, input.otherAmount ?? 0].some(
      (amt) => !Number.isFinite(amt) || amt < 0
    )
  ) {
    return { success: false as const, error: 'Split payment amounts cannot be negative.' }
  }
  const resolvedPaidAmount = hasSplit
    ? round2(cashAmount + upiAmount + cardAmount + otherAmount)
    : round2(Number(input.paidAmount || 0))
  const activeSplitMethods = [
    cashAmount > 0 ? 'cash' : null,
    upiAmount > 0 ? 'upi' : null,
    cardAmount > 0 ? 'card' : null,
    otherAmount > 0 ? 'other' : null,
  ].filter(Boolean) as Array<'cash' | 'upi' | 'card' | 'other'>
  const resolvedMethod = hasSplit
    ? activeSplitMethods.length === 0
      ? null
      : activeSplitMethods.length > 1
        ? 'split'
        : activeSplitMethods[0]
    : input.paymentMethod

  if (!['value', 'percentage'].includes(input.discountType) || !Number.isFinite(input.discountValue) || input.discountValue < 0 ||
      (input.discountType === 'percentage' && input.discountValue > 100) || !Number.isFinite(resolvedPaidAmount) || resolvedPaidAmount < 0) {
    return { success: false as const, error: 'Check the discount and payment amounts.' }
  }
  if (resolvedMethod !== null && !['cash', 'upi', 'card', 'other', 'split'].includes(resolvedMethod)) {
    return { success: false as const, error: 'Choose a valid payment method.' }
  }

  try {
    const { data, error } = await supabaseAdmin.rpc('record_snooker_accessory_sale', {
      p_request_id: input.requestId,
      p_sale_date: input.saleDate,
      p_customer_id: input.customerId,
      p_accessory_id: input.accessoryId,
      p_quantity: input.quantity,
      p_discount_type: input.discountType,
      p_discount_value: input.discountValue,
      p_paid_amount: resolvedPaidAmount,
      p_payment_method: resolvedMethod,
      p_cash_amount: hasSplit ? cashAmount : null,
      p_upi_amount: hasSplit ? upiAmount : null,
      p_card_amount: hasSplit ? cardAmount : null,
      p_other_amount: hasSplit ? otherAmount : null,
      p_notes: String(input.notes || '').trim().slice(0, 500),
      p_sold_by_user_id: actor.userId,
      p_sold_by_email: actor.role === 'admin' ? 'Admin' : 'Staff',
    })
    if (error) throw error
    const sale = Array.isArray(data) ? data[0] : data
    invalidateCacheTag(CACHE_TAGS.snookerAccessories)
    revalidatePath('/admin/snooker-shop')
    revalidatePath('/admin/due-payments')
    return { success: true as const, sale }
  } catch (error: any) {
    console.error('Could not record snooker accessory sale:', error)
    return { success: false as const, error: error.message || 'Could not record this sale.' }
  }
}

export async function getRecentAccessorySales() {
  const actor = await requireStaff()
  const [directResult, bookingItemsResult] = await Promise.all([
    supabaseAdmin.from('accessory_sales')
      .select('id,sale_number,customer_name,customer_phone,product_name,category,quantity,unit_price,discount_amount,total_amount,paid_amount,payment_method,cash_amount,upi_amount,card_amount,other_amount,payment_status,sold_by_email,sold_by_user_id,sale_date,created_at')
      .order('created_at', { ascending: false }).limit(500),
    supabaseAdmin.from('booking_accessory_items')
      .select(`
        id,
        booking_id,
        player_name,
        item_name,
        item_category,
        quantity,
        unit_price,
        line_total,
        created_at,
        bookings!inner (
          id,
          booking_number,
          customer_name,
          customer_phone,
          status,
          device_subtotal,
          food_subtotal,
          accessories_subtotal,
          subscription_discount,
          promo_discount,
          happy_hour_discount,
          hour_pass_discount,
          manual_discount,
          amount_paid,
          cash_amount,
          card_amount,
          upi_amount,
          wallet_amount
        )
      `)
      .neq('bookings.status', 'cancelled')
      .order('created_at', { ascending: false })
      .limit(500),
  ])
  if (directResult.error) {
    console.error('Could not load direct accessory sales:', directResult.error)
  }
  if (bookingItemsResult.error) {
    console.error('Could not load booking accessory sales:', bookingItemsResult.error)
  }
  const roleSettings = await getArenaSettingsForRole(actor.role)
  const canManageSales = roleSettings.staffManageAccessories
  if (directResult.error && bookingItemsResult.error) {
    return { success: false as const, error: 'Could not load accessory sales.', sales: [], canDeleteSales: canManageSales }
  }
  const sales: any[] = directResult.data || []
  const userIds = [...new Set<string>(sales
    .filter((sale: any) => !['Admin', 'Staff'].includes(sale.sold_by_email || '') && sale.sold_by_user_id)
    .map((sale: any) => String(sale.sold_by_user_id)))]
  const roles = new Map<string, string>()
  await Promise.all(userIds.map(async (userId: string) => {
    const { data: result } = await supabaseAdmin.auth.admin.getUserById(userId)
    roles.set(userId, result.user?.app_metadata?.role === 'admin' ? 'Admin' : 'Staff')
  }))

  const directRows = sales.map(({ sold_by_user_id, sold_by_email, ...sale }: any) => ({
    ...sale,
    source: 'shop' as const,
    booking_id: null as string | null,
    sold_by_label: ['Admin', 'Staff'].includes(sold_by_email || '')
      ? sold_by_email
      : roles.get(sold_by_user_id || '') || 'Staff',
  }))

  const bookingRows = (bookingItemsResult.data || []).map((row: any) => {
    const booking = Array.isArray(row.bookings) ? row.bookings[0] : row.bookings
    const lineTotal = round2(Number(row.line_total || 0))
    const bookingAccSubtotal = round2(Number(booking?.accessories_subtotal || 0))
    const accDenominator = bookingAccSubtotal > 0 ? bookingAccSubtotal : lineTotal
    const split = revenueSplit({
      deviceSubtotal: booking?.device_subtotal,
      foodSubtotal: booking?.food_subtotal,
      accessoriesSubtotal: accDenominator,
      subscriptionDiscount: booking?.subscription_discount,
      promoDiscount: Number(booking?.promo_discount || 0) + Number(booking?.manual_discount || 0),
      happyHourDiscount: booking?.happy_hour_discount,
      hourPassDiscount: booking?.hour_pass_discount,
      amountPaid: booking?.amount_paid,
    })
    const share = accDenominator > 0 ? lineTotal / accDenominator : 0
    const discountAmount = round2(Math.max(0, accDenominator - split.accessoriesCharged) * share)
    const netTotal = Math.max(0, round2(lineTotal - discountAmount))
    const paidAmount = Math.min(netTotal, round2(split.accessoriesCollected * share))
    const paymentStatus = netTotal <= 0 || paidAmount >= netTotal - 0.01
      ? 'paid'
      : paidAmount > 0
        ? 'partial'
        : 'pending'

    const methods = [
      Number(booking?.cash_amount || 0) > 0 ? 'cash' : null,
      Number(booking?.upi_amount || 0) > 0 ? 'upi' : null,
      Number(booking?.card_amount || 0) > 0 ? 'card' : null,
      Number(booking?.wallet_amount || 0) > 0 ? 'wallet' : null,
    ].filter(Boolean) as string[]
    const paymentMethod = paidAmount <= 0
      ? null
      : methods.length > 1
        ? 'mixed'
        : (methods[0] || null)

    const playerName = String(row.player_name || '').trim()
    const bookingCustomer = String(booking?.customer_name || '').trim()
    const customerName = playerName && bookingCustomer && playerName.toLowerCase() !== bookingCustomer.toLowerCase()
      ? `${playerName} (${bookingCustomer})`
      : (playerName || bookingCustomer || 'Walk-in')

    const istDate = row.created_at
      ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(row.created_at))
      : ''

    return {
      id: row.id,
      source: 'booking' as const,
      booking_id: row.booking_id as string,
      sale_number: booking?.booking_number || 'Booking',
      customer_name: customerName,
      customer_phone: booking?.customer_phone || '',
      product_name: row.item_name,
      category: row.item_category,
      quantity: Number(row.quantity || 1),
      unit_price: Number(row.unit_price || 0),
      discount_amount: discountAmount,
      total_amount: netTotal,
      paid_amount: paidAmount,
      payment_method: paymentMethod,
      payment_status: paymentStatus,
      sold_by_label: 'Booking',
      sale_date: istDate,
      created_at: row.created_at,
    }
  })

  const merged = [...directRows, ...bookingRows]
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
    .slice(0, 500)

  return {
    success: true as const,
    canDeleteSales: canManageSales,
    sales: merged,
  }
}

export async function deleteAccessorySale(id: string) {
  await requireAdminOrStaffPermission('staffManageAccessories')
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { success: false as const, error: 'Invalid sale.' }
  const { error } = await supabaseAdmin.rpc('delete_snooker_accessory_sale', { p_sale_id: id })
  if (error) return { success: false as const, error: error.message || 'Could not delete this sale.' }
  invalidateCacheTag(CACHE_TAGS.snookerAccessories)
  revalidatePath('/admin/snooker-shop')
  revalidatePath('/admin/due-payments')
  revalidatePath('/admin/reports')
  return { success: true as const }
}

/**
 * Record a cash/UPI/card/other due payment against an unpaid or partial accessory sale.
 */
export async function recordAccessorySaleDuePayment(saleId: string, payment: AccessoryDuePaymentInput) {
  await requireStaff()
  if (!/^[0-9a-f-]{36}$/i.test(saleId)) {
    return { success: false as const, error: 'Invalid accessory sale.' }
  }

  const { data: sale, error: fetchError } = await (supabaseAdmin as any)
    .from('accessory_sales')
    .select('id, total_amount, paid_amount, cash_amount, upi_amount, card_amount, other_amount, payment_method, payment_status')
    .eq('id', saleId)
    .maybeSingle()

  if (fetchError || !sale) {
    return { success: false as const, error: fetchError?.message || 'Accessory sale not found.' }
  }

  const computed = computeAccessoryDuePayment(sale, payment)
  if (!computed.ok) {
    return { success: false as const, error: computed.error }
  }

  const { data: updated, error: updateError } = await (supabaseAdmin as any)
    .from('accessory_sales')
    .update({
      cash_amount: computed.cash_amount,
      upi_amount: computed.upi_amount,
      card_amount: computed.card_amount,
      other_amount: computed.other_amount,
      paid_amount: computed.paid_amount,
      payment_method: computed.payment_method,
      payment_status: computed.payment_status,
    })
    .eq('id', saleId)
    .eq('paid_amount', sale.paid_amount)
    .select('id')
    .maybeSingle()

  if (updateError) {
    return { success: false as const, error: updateError.message || 'Could not record accessory payment.' }
  }
  if (!updated) {
    return { success: false as const, error: 'Payment was updated concurrently. Please refresh and try again.' }
  }

  revalidatePath('/admin/snooker-shop')
  revalidatePath('/admin/due-payments')
  revalidatePath('/admin/reports')
  return { success: true as const }
}
