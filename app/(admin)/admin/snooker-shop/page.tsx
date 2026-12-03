'use client'

import { useEffect, useState, useTransition } from 'react'
import { toast } from 'sonner'
import { getRecentAccessorySales, getShopInventory, saveShopAccessory, setShopAccessoryStatus } from './actions'
import { AccessorySaleDialog } from '@/components/admin/shop/AccessorySaleDialog'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Plus } from 'lucide-react'

type Product = { id: string; name: string; category: string; price: number; stock_quantity: number; description: string; image_url: string | null; status: 'available' | 'hidden' }
type Sale = {
  id: string; sale_number: string; customer_name: string; customer_phone: string; product_name: string
  category: string; unit_price: number; discount_amount: number
  total_amount: number; paid_amount: number; payment_method: string | null
  payment_status: string; sold_by_email: string | null; created_at: string
}
const inputClass = 'mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-white'
const money = (value: number) => `₹${Number(value).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export default function SnookerShopAdminPage() {
  const [products, setProducts] = useState<Product[]>([])
  const [sales, setSales] = useState<Sale[]>([])
  const [editing, setEditing] = useState<Product | null>(null)
  const [accessoryDialogOpen, setAccessoryDialogOpen] = useState(false)
  const [pending, startTransition] = useTransition()

  const refresh = async () => {
    const [inventory, recentSales] = await Promise.all([getShopInventory(), getRecentAccessorySales()])
    if (inventory.success) setProducts(inventory.products as Product[])
    if (recentSales.success) setSales(recentSales.sales as Sale[])
  }

  useEffect(() => { void refresh() }, [])

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    if (editing) form.set('id', editing.id)
    startTransition(async () => {
      const result = await saveShopAccessory(form)
      if (!result.success) { toast.error(result.error); return }
      toast.success('Accessory saved')
      setEditing(null)
      setAccessoryDialogOpen(false)
      await refresh()
    })
  }

  const toggleProductStatus = (product: Product) => startTransition(async () => {
    const status = product.status === 'available' ? 'hidden' : 'available'
    const result = await setShopAccessoryStatus(product.id, status)
    if (!result.success) { toast.error(result.error); return }
    toast.success(status === 'available' ? 'Accessory made available' : 'Accessory hidden')
    await refresh()
  })

  return <section className="min-h-full space-y-7 bg-[var(--background)] p-6 text-white md:p-8">
    <div>
      <p className="text-xs font-bold uppercase tracking-[.2em] text-primary">Staff only · Retail inventory</p>
      <h1 className="mt-2 text-2xl font-black">Snooker Accessories</h1>
    </div>

    <Dialog open={accessoryDialogOpen} onOpenChange={(open) => { setAccessoryDialogOpen(open); if (!open) setEditing(null) }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto border-zinc-800 bg-zinc-950 text-white sm:max-w-2xl">
        <DialogHeader><DialogTitle>{editing ? 'Edit accessory' : 'Add accessory'}</DialogTitle><DialogDescription className="text-zinc-400">Update the internal snooker accessories inventory.</DialogDescription></DialogHeader>
        <form key={editing?.id || 'new'} onSubmit={submit} className="grid gap-4 md:grid-cols-2">
      <label className="text-sm text-zinc-300">Name<input name="name" required defaultValue={editing?.name} className={inputClass} /></label>
      <label className="text-sm text-zinc-300">Category<select name="category" defaultValue={editing?.category || 'Snooker Cues'} className={inputClass}>{['Snooker Cues','Pool Cues','Cues','Cue & Case Sets','Cue Cases','Chalks','Cue Extensions','Cue Tips','Player Accessories','Shaft Care','Spare Shafts','Tip Maintenance','Ball Accessories','Balls','American Pool','Table Accessories','Chalk','Gloves','Tips','Other'].map(x => <option key={x}>{x}</option>)}</select></label>
      <label className="text-sm text-zinc-300">Price (₹)<input name="price" type="number" min="0.01" step="0.01" required defaultValue={editing?.price} className={inputClass} /></label>
      <label className="text-sm text-zinc-300">Stock<input name="stock_quantity" type="number" min="0" step="1" required defaultValue={editing?.stock_quantity ?? 0} className={inputClass} /></label>
      <label className="text-sm text-zinc-300">Image URL<input name="image_url" type="url" defaultValue={editing?.image_url || ''} className={inputClass} /></label>
      <label className="text-sm text-zinc-300">Description<input name="description" defaultValue={editing?.description} className={inputClass} /></label>
      <div className="flex gap-3 md:col-span-2">
        <button disabled={pending} className="rounded-lg bg-primary px-5 py-2 font-bold text-black">{pending ? 'Saving…' : editing ? 'Save changes' : 'Add accessory'}</button>
        <button type="button" onClick={() => { setEditing(null); setAccessoryDialogOpen(false) }} className="rounded-lg border border-zinc-700 px-4">Cancel</button>
      </div>
        </form>
      </DialogContent>
    </Dialog>

    <section className="space-y-3">
      <div className="flex items-center justify-between gap-3"><h2 className="text-lg font-black">Inventory</h2><Button onClick={() => { setEditing(null); setAccessoryDialogOpen(true) }} className="bg-primary font-bold text-black"><Plus className="mr-2 h-4 w-4" />Add accessory</Button></div>
      <div className="overflow-x-auto rounded-xl border border-zinc-800">
        <table className="w-full text-left text-sm">
          <thead className="bg-zinc-900 text-zinc-400"><tr>{['Product','Category','Price','Stock','Status','Actions'].map(x => <th key={x} className="px-4 py-3">{x}</th>)}</tr></thead>
          <tbody>{products.map(item => <tr key={item.id} className="border-t border-zinc-800">
            <td className="px-4 py-3 font-semibold">{item.name}</td><td className="px-4 py-3">{item.category}</td><td className="px-4 py-3">{money(Number(item.price))}</td>
            <td className="px-4 py-3">{item.stock_quantity}</td><td className="px-4 py-3 capitalize">{item.status}</td>
            <td className="flex items-center gap-3 px-4 py-3">{item.status === 'available' && <AccessorySaleDialog product={item} onSaleRecorded={refresh} />}<button onClick={() => { setEditing(item); setAccessoryDialogOpen(true) }} className="text-primary">Edit</button><button onClick={() => toggleProductStatus(item)} className={item.status === 'available' ? 'text-red-400' : 'text-emerald-400'}>{item.status === 'available' ? 'Hide' : 'Show'}</button></td>
          </tr>)}{products.length === 0 && <tr><td colSpan={6} className="px-4 py-8 text-center text-zinc-500">No accessories in inventory yet.</td></tr>}</tbody>
        </table>
      </div>
    </section>

    <section className="space-y-3">
      <h2 className="text-lg font-black">Recent sales</h2>
      <div className="overflow-x-auto rounded-xl border border-zinc-800">
        <table className="w-full text-left text-sm">
          <thead className="bg-zinc-900 text-zinc-400"><tr>{['Sale / date','Customer','Product','Price','Discount','Final','Paid','Method / status','Staff'].map(x => <th key={x} className="whitespace-nowrap px-4 py-3">{x}</th>)}</tr></thead>
          <tbody>{sales.map(sale => <tr key={sale.id} className="border-t border-zinc-800">
            <td className="whitespace-nowrap px-4 py-3"><span className="font-semibold">{sale.sale_number}</span><span className="mt-1 block text-xs text-zinc-500">{new Date(sale.created_at).toLocaleString('en-IN')}</span></td>
            <td className="px-4 py-3">{sale.customer_name}<span className="mt-1 block text-xs text-zinc-500">{sale.customer_phone}</span></td>
            <td className="px-4 py-3">{sale.product_name}<span className="mt-1 block text-xs text-zinc-500">{sale.category}</span></td>
            <td className="whitespace-nowrap px-4 py-3">{money(Number(sale.unit_price))}</td>
            <td className="whitespace-nowrap px-4 py-3 text-emerald-300">−{money(Number(sale.discount_amount))}</td>
            <td className="whitespace-nowrap px-4 py-3 font-bold">{money(Number(sale.total_amount))}</td>
            <td className="whitespace-nowrap px-4 py-3">{money(Number(sale.paid_amount))}</td>
            <td className="whitespace-nowrap px-4 py-3">{sale.payment_method || '—'}<span className="mt-1 block text-xs uppercase text-zinc-500">{sale.payment_status}</span></td>
            <td className="px-4 py-3 text-zinc-400">{sale.sold_by_email || 'Staff'}</td>
          </tr>)}{sales.length === 0 && <tr><td colSpan={9} className="px-4 py-8 text-center text-zinc-500">No accessory sales recorded yet.</td></tr>}</tbody>
        </table>
      </div>
    </section>
  </section>
}
