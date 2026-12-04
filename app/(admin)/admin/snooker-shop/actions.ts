'use server'

import { revalidatePath } from 'next/cache'
import { requireAdmin, requireStaff } from '@/lib/auth/require-admin'
import { supabaseAdmin } from '@/lib/supabase/server'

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

export async function getShopInventory() {
  const actor = await requireStaff()
  const isAdmin = actor.role === 'admin'
  const query = isAdmin
    ? supabaseAdmin.from('snooker_accessories').select('*')
    : supabaseAdmin.from('snooker_accessories').select('id,name,category,description,price,stock_quantity,image_url,status').eq('status', 'available')
  const { data, error } = await query.order('category').order('name')
  if (error) return { success: false as const, error: 'Could not load accessory stock.', products: [], isAdmin }
  return { success: true as const, products: data || [], isAdmin }
}

export async function saveShopAccessory(formData: FormData) {
  await requireAdmin()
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
  revalidatePath('/admin/snooker-shop')
  return { success: true as const }
}

export async function setShopAccessoryStatus(id: string, status: 'available' | 'hidden') {
  await requireAdmin()
  if (!/^[0-9a-f-]{36}$/i.test(id) || !['available', 'hidden'].includes(status)) return { success: false as const, error: 'Invalid accessory update.' }
  const { data, error } = await supabaseAdmin.from('snooker_accessories').update({ status }).eq('id', id).select('id').maybeSingle()
  if (error) return { success: false as const, error: 'Could not update this accessory.' }
  if (!data) return { success: false as const, error: 'This accessory no longer exists.' }
  revalidatePath('/admin/snooker-shop')
  return { success: true as const }
}

export async function deleteShopAccessory(id: string) {
  await requireAdmin()
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { success: false as const, error: 'Invalid accessory.' }
  const { data: sale, error: saleError } = await supabaseAdmin.from('accessory_sales')
    .select('id').eq('accessory_id', id).limit(1).maybeSingle()
  if (saleError) return { success: false as const, error: 'Could not check this accessory’s sales history.' }
  if (sale) return { success: false as const, error: 'This accessory has recorded sales and cannot be deleted. Hide it instead.' }
  const { data, error } = await supabaseAdmin.from('snooker_accessories').delete().eq('id', id).select('id').maybeSingle()
  if (error) return { success: false as const, error: 'Could not delete this accessory.' }
  if (!data) return { success: false as const, error: 'This accessory no longer exists.' }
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
  paymentMethod: 'cash' | 'upi' | 'card' | 'other' | null
  notes?: string
}

export async function createAccessorySale(input: AccessorySaleInput) {
  const actor = await requireStaff()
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
  if (!['value', 'percentage'].includes(input.discountType) || !Number.isFinite(input.discountValue) || input.discountValue < 0 ||
      (input.discountType === 'percentage' && input.discountValue > 100) || !Number.isFinite(input.paidAmount) || input.paidAmount < 0) {
    return { success: false as const, error: 'Check the discount and payment amounts.' }
  }
  if (input.paymentMethod !== null && !['cash', 'upi', 'card', 'other'].includes(input.paymentMethod)) {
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
      p_paid_amount: input.paidAmount,
      p_payment_method: input.paymentMethod,
      p_notes: String(input.notes || '').trim().slice(0, 500),
      p_sold_by_user_id: actor.userId,
      p_sold_by_email: actor.role === 'admin' ? 'Admin' : 'Staff',
    })
    if (error) throw error
    const sale = Array.isArray(data) ? data[0] : data
    revalidatePath('/admin/snooker-shop')
    return { success: true as const, sale }
  } catch (error: any) {
    console.error('Could not record snooker accessory sale:', error)
    return { success: false as const, error: error.message || 'Could not record this sale.' }
  }
}

export async function getRecentAccessorySales() {
  const actor = await requireStaff()
  const { data, error } = await supabaseAdmin.from('accessory_sales')
    .select('id,sale_number,customer_name,customer_phone,product_name,category,quantity,unit_price,discount_amount,total_amount,paid_amount,payment_method,payment_status,sold_by_email,sold_by_user_id,sale_date,created_at')
    .order('created_at', { ascending: false }).limit(100)
  if (error) return { success: false as const, error: 'Could not load accessory sales.', sales: [] }
  const sales: any[] = data || []
  const userIds = [...new Set<string>(sales
    .filter((sale: any) => !['Admin', 'Staff'].includes(sale.sold_by_email || '') && sale.sold_by_user_id)
    .map((sale: any) => String(sale.sold_by_user_id)))]
  const roles = new Map<string, string>()
  await Promise.all(userIds.map(async (userId: string) => {
    const { data: result } = await supabaseAdmin.auth.admin.getUserById(userId)
    roles.set(userId, result.user?.app_metadata?.role === 'admin' ? 'Admin' : 'Staff')
  }))
  return {
    success: true as const,
    canDeleteSales: actor.role === 'admin',
    sales: sales.map(({ sold_by_user_id, sold_by_email, ...sale }: any) => ({
      ...sale,
      sold_by_label: ['Admin', 'Staff'].includes(sold_by_email || '')
        ? sold_by_email
        : roles.get(sold_by_user_id || '') || 'Staff',
    })),
  }
}

export async function deleteAccessorySale(id: string) {
  await requireAdmin()
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { success: false as const, error: 'Invalid sale.' }
  const { error } = await supabaseAdmin.rpc('delete_snooker_accessory_sale', { p_sale_id: id })
  if (error) return { success: false as const, error: error.message || 'Could not delete this sale.' }
  revalidatePath('/admin/snooker-shop')
  revalidatePath('/admin/reports')
  return { success: true as const }
}
