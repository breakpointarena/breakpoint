'use client'

import { useEffect, useState, useTransition } from 'react'
import { toast } from 'sonner'
import { deleteAccessorySale, deleteShopAccessory, getRecentAccessorySales, getShopInventory, saveShopAccessory, setShopAccessoryStatus } from './actions'
import { AccessorySaleDialog } from '@/components/admin/shop/AccessorySaleDialog'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { AlertTriangle, Eye, EyeOff, Pencil, Plus, Trash2 } from 'lucide-react'

type Product = { id: string; name: string; category: string; price: number; inventory_rate?: number; stock_quantity: number; description: string; image_url: string | null; status: 'available' | 'hidden' }
type Sale = {
  id: string; source?: 'shop' | 'booking'; booking_id?: string | null; sale_number: string; customer_name: string; customer_phone: string; product_name: string
  category: string; quantity: number; unit_price: number; discount_amount: number
  total_amount: number; paid_amount: number; payment_method: string | null
  payment_status: string; sold_by_label: string; sale_date: string; created_at: string
}
const inputClass = 'mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-white'
const money = (value: number) => `₹${Number(value).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export default function SnookerShopAdminPage() {
  const [products, setProducts] = useState<Product[]>([])
  const [sales, setSales] = useState<Sale[]>([])
  const [isAdmin, setIsAdmin] = useState(false)
  const [canDeleteSales, setCanDeleteSales] = useState(false)
  const [editing, setEditing] = useState<Product | null>(null)
  const [accessoryDialogOpen, setAccessoryDialogOpen] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<Product | null>(null)
  const [saleDeleteTarget, setSaleDeleteTarget] = useState<Sale | null>(null)
  const [pending, startTransition] = useTransition()

  const refresh = async () => {
    const [inventory, recentSales] = await Promise.all([getShopInventory(), getRecentAccessorySales()])
    setIsAdmin(inventory.isAdmin)
    if (inventory.success) setProducts(inventory.products as Product[])
    if (recentSales.success) {
      setSales(recentSales.sales as Sale[])
      setCanDeleteSales(recentSales.canDeleteSales)
    }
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

  const confirmDeleteAccessory = () => {
    if (!deleteTarget) return
    const target = deleteTarget
    startTransition(async () => {
      const result = await deleteShopAccessory(target.id)
      if (!result.success) { toast.error('Could not delete accessory', { description: result.error }); return }
      toast.success('Accessory deleted')
      setDeleteTarget(null)
      await refresh()
    })
  }

  const confirmDeleteSale = () => {
    if (!saleDeleteTarget) return
    const target = saleDeleteTarget
    startTransition(async () => {
      const result = await deleteAccessorySale(target.id)
      if (!result.success) { toast.error('Could not delete sale', { description: result.error }); return }
      toast.success('Sale deleted and stock restored')
      setSaleDeleteTarget(null)
      await refresh()
    })
  }

  return <section className="min-h-full space-y-7 bg-[var(--background)] p-6 text-white md:p-8">
    <div>
      <p className="text-xs font-bold uppercase tracking-[.2em] text-primary">{isAdmin ? 'Admin catalog management' : 'Staff sales'} · Retail inventory</p>
      <h1 className="mt-2 text-2xl font-black">Accessories</h1>
    </div>

    {isAdmin && <Dialog open={accessoryDialogOpen} onOpenChange={(open) => { setAccessoryDialogOpen(open); if (!open) setEditing(null) }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto border-zinc-800 bg-zinc-950 text-white sm:max-w-2xl">
        <DialogHeader><DialogTitle>{editing ? 'Edit accessory' : 'Add accessory'}</DialogTitle><DialogDescription className="text-zinc-400">Update the internal snooker accessories inventory.</DialogDescription></DialogHeader>
        <form key={editing?.id || 'new'} onSubmit={submit} className="grid gap-4 md:grid-cols-2">
      <label className="text-sm text-zinc-300">Name<input name="name" required defaultValue={editing?.name} className={inputClass} /></label>
      <label className="text-sm text-zinc-300">Category<select name="category" defaultValue={editing?.category || 'Snooker Cues'} className={inputClass}>{['Snooker Cues','Pool Cues','Cues','Cue & Case Sets','Cue Cases','Chalks','Cue Extensions','Cue Tips','Player Accessories','Shaft Care','Spare Shafts','Tip Maintenance','Ball Accessories','Balls','American Pool','Table Accessories','Chalk','Gloves','Tips','Other'].map(x => <option key={x}>{x}</option>)}</select></label>
      <label className="text-sm text-zinc-300">Inventory Rate (INR)<input name="inventory_rate" type="number" min="0" step="0.01" required defaultValue={editing?.inventory_rate ?? 0} className={inputClass} /></label>
      <label className="text-sm text-zinc-300">Market Selling Price (INR)<input name="price" type="number" min="0.01" step="0.01" required defaultValue={editing?.price} className={inputClass} /></label>
      <label className="text-sm text-zinc-300">Stock<input name="stock_quantity" type="number" min="0" step="1" required defaultValue={editing?.stock_quantity ?? 0} className={inputClass} /></label>
      <label className="text-sm text-zinc-300">Image URL<input name="image_url" type="url" defaultValue={editing?.image_url || ''} className={inputClass} /></label>
      <label className="text-sm text-zinc-300">Description<input name="description" defaultValue={editing?.description} className={inputClass} /></label>
      <div className="flex gap-3 md:col-span-2">
        <button disabled={pending} className="rounded-lg bg-primary px-5 py-2 font-bold text-black">{pending ? 'Saving…' : editing ? 'Save changes' : 'Add accessory'}</button>
        <button type="button" onClick={() => { setEditing(null); setAccessoryDialogOpen(false) }} className="rounded-lg border border-zinc-700 px-4">Cancel</button>
      </div>
        </form>
      </DialogContent>
    </Dialog>}

    <section className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-black">Inventory</h2>
        {isAdmin && <Button onClick={() => { setEditing(null); setAccessoryDialogOpen(true) }} className="bg-primary font-bold text-black"><Plus className="mr-2 h-4 w-4" />Add accessory</Button>}
      </div>
      <div className="overflow-x-auto rounded-xl border border-zinc-800">
        <table className="w-full text-left text-sm">
          <thead className="bg-zinc-900 text-zinc-400">
            <tr>
              <th className="px-4 py-3">Product</th>
              <th className="px-4 py-3">Category</th>
              <th className="px-4 py-3">Market Selling Price</th>
              <th className="px-4 py-3">Stock</th>
              {isAdmin && <th className="px-4 py-3">Status</th>}
              <th className="px-4 py-3">Actions</th>
            </tr>
          </thead>
          <tbody>
            {products.map(item => (
              <tr key={item.id} className="border-t border-zinc-800">
                <td className="px-4 py-3 font-semibold">{item.name}</td>
                <td className="px-4 py-3">{item.category}</td>
                <td className="px-4 py-3">{money(Number(item.price))}</td>
                <td className="px-4 py-3">{item.stock_quantity}</td>
                {isAdmin && <td className="px-4 py-3 capitalize">{item.status}</td>}
                <td className="flex items-center gap-2 px-4 py-3">
                  {item.status === 'available' && <AccessorySaleDialog product={item} onSaleRecorded={refresh} />}
                  {isAdmin && <>
                    <button type="button" onClick={() => { setEditing(item); setAccessoryDialogOpen(true) }} aria-label={'Edit ' + item.name} title="Edit" className="inline-flex h-8 w-8 items-center justify-center rounded-md text-primary transition-colors hover:bg-primary/10"><Pencil className="h-4 w-4" /></button>
                    <button type="button" onClick={() => toggleProductStatus(item)} aria-label={'Toggle availability ' + item.name} title={item.status === 'available' ? 'Hide' : 'Show'} className={'inline-flex h-8 w-8 items-center justify-center rounded-md transition-colors hover:bg-white/5 ' + (item.status === 'available' ? 'text-red-400' : 'text-emerald-400')}>
                      {item.status === 'available' ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                    <button type="button" onClick={() => setDeleteTarget(item)} aria-label={'Delete ' + item.name} title="Delete" className="inline-flex h-8 w-8 items-center justify-center rounded-md text-red-400 transition-colors hover:bg-red-500/10"><Trash2 className="h-4 w-4" /></button>
                  </>}
                </td>
              </tr>
            ))}
            {products.length === 0 && <tr><td colSpan={isAdmin ? 6 : 5} className="px-4 py-8 text-center text-zinc-500">No accessories in inventory yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>

    <section className="space-y-3">
      <h2 className="text-lg font-black">Recent sales</h2>
      <div className="overflow-x-auto rounded-xl border border-zinc-800">
        <table className="w-full text-left text-sm">
          <thead className="bg-zinc-900 text-zinc-400"><tr>{['Sale / date','Customer','Product','Qty','Unit price','Discount','Sale total','Paid','Status','Sold by', ...(canDeleteSales ? ['Actions'] : [])].map(x => <th key={x} className="whitespace-nowrap px-4 py-3">{x}</th>)}</tr></thead>
          <tbody>{sales.map(sale => <tr key={`${sale.source || 'shop'}-${sale.id}`} className="border-t border-zinc-800">
            <td className="whitespace-nowrap px-4 py-3">
              <div className="flex items-center gap-2">
                <span className="font-semibold">{sale.sale_number}</span>
                {sale.source === 'booking' && (
                  <span className="rounded border border-violet-500/30 bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-violet-300">
                    Booking
                  </span>
                )}
              </div>
              <span className="mt-1 block text-xs text-zinc-500">Sold {sale.sale_date ? new Date(`${sale.sale_date}T00:00:00`).toLocaleDateString('en-IN') : '—'}</span>
            </td>
            <td className="px-4 py-3">{sale.customer_name}<span className="mt-1 block text-xs text-zinc-500">{sale.customer_phone}</span></td>
            <td className="px-4 py-3">{sale.product_name}<span className="mt-1 block text-xs text-zinc-500">{sale.category}</span></td>
            <td className="whitespace-nowrap px-4 py-3">{sale.quantity}</td>
            <td className="whitespace-nowrap px-4 py-3">{money(Number(sale.unit_price))}</td>
            <td className="whitespace-nowrap px-4 py-3 text-emerald-300">−{money(Number(sale.discount_amount))}</td>
            <td className="whitespace-nowrap px-4 py-3 font-bold">{money(Number(sale.total_amount))}</td>
            <td className="whitespace-nowrap px-4 py-3">{money(Number(sale.paid_amount))}</td>
            <td className="whitespace-nowrap px-4 py-3 capitalize">{sale.payment_status}</td>
            <td className="px-4 py-3 text-zinc-400">{sale.sold_by_label}</td>
            {canDeleteSales && (
              <td className="px-4 py-3">
                {sale.source === 'booking' ? (
                  <span className="text-xs text-zinc-500" title="Manage or remove in Bookings">—</span>
                ) : (
                  <button type="button" onClick={() => setSaleDeleteTarget(sale)} aria-label={`Delete sale ${sale.sale_number}`} title="Delete sale" className="inline-flex h-8 w-8 items-center justify-center rounded-md text-red-400 transition-colors hover:bg-red-500/10"><Trash2 className="h-4 w-4" /></button>
                )}
              </td>
            )}
          </tr>)}{sales.length === 0 && <tr><td colSpan={canDeleteSales ? 11 : 10} className="px-4 py-8 text-center text-zinc-500">No accessory sales recorded yet.</td></tr>}</tbody>
        </table>
      </div>
    </section>

    {isAdmin && <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(open) => { if (!open && !pending) setDeleteTarget(null) }}>
      <AlertDialogContent className="border-zinc-800 bg-zinc-950 text-white">
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2"><AlertTriangle className="h-5 w-5 text-red-400" />Delete accessory?</AlertDialogTitle>
          <AlertDialogDescription className="text-zinc-400">Delete {deleteTarget?.name ? `“${deleteTarget.name}”` : 'this accessory'} from inventory? Accessories with recorded sales cannot be deleted.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending} className="border-zinc-700 bg-transparent text-white">Cancel</AlertDialogCancel>
          <AlertDialogAction disabled={pending} onClick={(event) => { event.preventDefault(); confirmDeleteAccessory() }} className="bg-red-500 font-bold text-white hover:bg-red-400">{pending ? 'Deleting…' : 'Delete accessory'}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>}

    <AlertDialog open={Boolean(saleDeleteTarget)} onOpenChange={(open) => { if (!open && !pending) setSaleDeleteTarget(null) }}>
      <AlertDialogContent className="border-zinc-800 bg-zinc-950 text-white">
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2"><AlertTriangle className="h-5 w-5 text-red-400" />Delete sale?</AlertDialogTitle>
          <AlertDialogDescription className="text-zinc-400">Delete sale {saleDeleteTarget?.sale_number}? The sale will be removed from reports and the accessory will be returned to inventory.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending} className="border-zinc-700 bg-transparent text-white">Cancel</AlertDialogCancel>
          <AlertDialogAction disabled={pending} onClick={(event) => { event.preventDefault(); confirmDeleteSale() }} className="bg-red-500 font-bold text-white hover:bg-red-400">{pending ? 'Deleting…' : 'Delete sale'}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </section>
}
