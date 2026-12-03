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
  revalidatePath('/admin/snooker-shop'); revalidatePath('/snooker-shop')
  return { success: true as const }
}

export async function deleteShopAccessory(id: string) {
  await requireStaff()
  const { error } = await supabaseAdmin.from('snooker_accessories').delete().eq('id', id)
  if (error) return { success: false as const, error: 'Could not remove this accessory.' }
  revalidatePath('/admin/snooker-shop'); revalidatePath('/snooker-shop')
  return { success: true as const }
}
