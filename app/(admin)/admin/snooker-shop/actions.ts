'use server'

import { revalidatePath } from 'next/cache'
import { requireStaff } from '@/lib/auth/require-admin'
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
  await requireStaff()
  const { data, error } = await supabaseAdmin.from('snooker_accessories').select('*').order('category').order('name')
  if (error) return { success: false as const, error: 'Could not load accessory stock.', products: [] }
  return { success: true as const, products: data || [] }
}

export async function saveShopAccessory(formData: FormData) {
  await requireStaff()
  const id = String(formData.get('id') || '')
  const name = String(formData.get('name') || '').trim()
  const category = String(formData.get('category') || '')
  const price = Number(formData.get('price'))
  const stock = Number(formData.get('stock_quantity'))
  const description = String(formData.get('description') || '').trim()
  const image_url = String(formData.get('image_url') || '').trim() || null
  if (name.length < 2 || name.length > 120 || !categories.includes(category) || !Number.isFinite(price) || price <= 0 || !Number.isInteger(stock) || stock < 0) {
    return { success: false as const, error: 'Check the name, category, price, and whole-number stock quantity.' }
  }
  if (image_url) {
    try { if (!['http:', 'https:'].includes(new URL(image_url).protocol)) throw new Error() }
    catch { return { success: false as const, error: 'Image URL must start with https:// or http://.' } }
  }
  const values = { name, category, price, stock_quantity: stock, description: description.slice(0, 1000), image_url, status: 'available', updated_at: new Date().toISOString() }
  const query = id ? await supabaseAdmin.from('snooker_accessories').update(values).eq('id', id) : await supabaseAdmin.from('snooker_accessories').insert(values)
  if (query.error) return { success: false as const, error: 'Could not save this accessory.' }
  revalidatePath('/admin/snooker-shop')
  return { success: true as const }
}

export async function setShopAccessoryStatus(id: string, status: 'available' | 'hidden') {
  await requireStaff()
  if (!/^[0-9a-f-]{36}$/i.test(id) || !['available', 'hidden'].includes(status)) return { success: false as const, error: 'Invalid accessory update.' }
  const { data, error } = await supabaseAdmin.from('snooker_accessories').update({ status }).eq('id', id).select('id').maybeSingle()
  if (error) return { success: false as const, error: 'Could not update this accessory.' }
  if (!data) return { success: false as const, error: 'This accessory no longer exists.' }
  revalidatePath('/admin/snooker-shop')
  return { success: true as const }
}

export async function lookupAccessoryCustomer(phone: string) {
  await requireStaff()
  const normalizedPhone = normalisePhone(phone)
  if (!/^\d{10}$/.test(normalizedPhone)) return { success: false as const, error: 'Enter a valid 10-digit phone number.' }
  const { data, error } = await supabaseAdmin.from('customers')
    .select('name,email').eq('phone', normalizedPhone).maybeSingle()
  if (error) return { success: false as const, error: 'Could not look up this customer.' }
  return { success: true as const, customer: data || null }
}

export type AccessorySaleInput = {
  requestId: string
  accessoryId: string
  customerName: string
  customerPhone: string
  customerEmail?: string
  discountType: 'value' | 'percentage'
  discountValue: number
  serialNumber?: string
  paidAmount: number
  paymentMethod: 'cash' | 'upi' | 'card' | 'other' | null
  notes?: string
}

export async function createAccessorySale(input: AccessorySaleInput) {
  const actor = await requireStaff()
  const phone = normalisePhone(input.customerPhone)
  const name = String(input.customerName || '').trim()
  if (!/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(input.requestId) || !/^[0-9a-f-]{36}$/i.test(input.accessoryId)) {
    return { success: false as const, error: 'This sale form expired. Close it and try again.' }
  }
  if (name.length < 2 || name.length > 100 || !/^\d{10}$/.test(phone)) {
    return { success: false as const, error: 'Enter the customer name and a valid 10-digit phone number.' }
  }
  if (!['value', 'percentage'].includes(input.discountType) || !Number.isFinite(input.discountValue) || input.discountValue < 0 ||
      (input.discountType === 'percentage' && input.discountValue > 100) || !Number.isFinite(input.paidAmount) || input.paidAmount < 0) {
    return { success: false as const, error: 'Check the discount and payment amounts.' }
  }
  if (input.paymentMethod !== null && !['cash', 'upi', 'card', 'other'].includes(input.paymentMethod)) {
    return { success: false as const, error: 'Choose a valid payment method.' }
  }

  try {
    const { data: staff } = await supabaseAdmin.auth.admin.getUserById(actor.userId)
    const { data, error } = await supabaseAdmin.rpc('record_snooker_accessory_sale', {
      p_request_id: input.requestId,
      p_customer_name: name,
      p_customer_phone: phone,
      p_customer_email: String(input.customerEmail || '').trim() || null,
      p_accessory_id: input.accessoryId,
      p_discount_type: input.discountType,
      p_discount_value: input.discountValue,
      p_serial_number: String(input.serialNumber || '').trim() || null,
      p_paid_amount: input.paidAmount,
      p_payment_method: input.paymentMethod,
      p_notes: String(input.notes || '').trim().slice(0, 500),
      p_sold_by_user_id: actor.userId,
      p_sold_by_email: staff.user?.email || null,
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
  await requireStaff()
  const { data, error } = await supabaseAdmin.from('accessory_sales')
    .select('id,sale_number,customer_name,customer_phone,product_name,category,serial_number,unit_price,discount_amount,total_amount,paid_amount,payment_method,payment_status,sold_by_email,created_at')
    .order('created_at', { ascending: false }).limit(100)
  if (error) return { success: false as const, error: 'Could not load accessory sales.', sales: [] }
  return { success: true as const, sales: data || [] }
}
