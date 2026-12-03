'use client'

import { useEffect, useState, useTransition } from 'react'
import { toast } from 'sonner'
import { deleteShopAccessory, getShopInventory, saveShopAccessory } from './actions'

type Product = { id: string; name: string; category: string; price: number; stock_quantity: number; description: string; image_url: string | null }
const inputClass = 'mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-white'

export default function SnookerShopAdminPage() {
  const [products, setProducts] = useState<Product[]>([])
  const [editing, setEditing] = useState<Product | null>(null)
  const [pending, startTransition] = useTransition()
  const refresh = async () => { const result = await getShopInventory(); if (result.success) setProducts(result.products as Product[]) }
  useEffect(() => { void refresh() }, [])
  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault(); const form = new FormData(event.currentTarget)
    if (editing) form.set('id', editing.id)
    startTransition(async () => { const result = await saveShopAccessory(form); if (result.success) { toast.success('Accessory saved'); setEditing(null); (event.target as HTMLFormElement).reset(); await refresh() } else toast.error(result.error) })
  }
  return <section className="min-h-full space-y-6 bg-[var(--background)] p-6 text-white md:p-8">
    <div><p className="text-xs font-bold uppercase tracking-[.2em] text-primary">Retail Inventory</p><h1 className="mt-2 text-2xl font-black">Snooker Accessories</h1><p className="mt-1 text-sm text-zinc-400">Manage cues and accessories sold at the arena.</p></div>
    <form key={editing?.id || 'new'} onSubmit={submit} className="grid gap-4 rounded-xl border border-zinc-800 bg-zinc-950 p-5 md:grid-cols-2">
      <h2 className="md:col-span-2 font-bold">{editing ? 'Edit accessory' : 'Add accessory'}</h2>
      <label className="text-sm text-zinc-300">Name<input name="name" required defaultValue={editing?.name} className={inputClass} /></label>
      <label className="text-sm text-zinc-300">Category<select name="category" defaultValue={editing?.category || 'Snooker Cues'} className={inputClass}>{['Snooker Cues','Pool Cues','Cues','Cue & Case Sets','Cue Cases','Chalks','Cue Extensions','Cue Tips','Player Accessories','Shaft Care','Spare Shafts','Tip Maintenance','Ball Accessories','Balls','American Pool','Table Accessories','Chalk','Gloves','Tips','Other'].map(x => <option key={x}>{x}</option>)}</select></label>
      <label className="text-sm text-zinc-300">Price (₹)<input name="price" type="number" min="0.01" step="0.01" required defaultValue={editing?.price} className={inputClass} /></label>
      <label className="text-sm text-zinc-300">Stock<input name="stock_quantity" type="number" min="0" step="1" required defaultValue={editing?.stock_quantity ?? 0} className={inputClass} /></label>
      <label className="text-sm text-zinc-300">Image URL<input name="image_url" type="url" defaultValue={editing?.image_url || ''} className={inputClass} /></label>
      <label className="text-sm text-zinc-300">Description<input name="description" defaultValue={editing?.description} className={inputClass} /></label>
      <div className="flex gap-3 md:col-span-2"><button disabled={pending} className="rounded-lg bg-primary px-5 py-2 font-bold text-black">{pending ? 'Saving…' : editing ? 'Save changes' : 'Add accessory'}</button>{editing && <button type="button" onClick={() => setEditing(null)} className="rounded-lg border border-zinc-700 px-4">Cancel</button>}</div>
    </form>
    <div className="overflow-x-auto rounded-xl border border-zinc-800"><table className="w-full text-left text-sm"><thead className="bg-zinc-900 text-zinc-400"><tr>{['Product','Category','Price','Stock',''].map((x,i)=><th key={i} className="px-4 py-3">{x}</th>)}</tr></thead><tbody>{products.map(item=><tr key={item.id} className="border-t border-zinc-800"><td className="px-4 py-3 font-semibold">{item.name}</td><td className="px-4 py-3">{item.category}</td><td className="px-4 py-3">₹{item.price}</td><td className="px-4 py-3">{item.stock_quantity}</td><td className="flex gap-3 px-4 py-3"><button onClick={()=>setEditing(item)} className="text-primary">Edit</button><button onClick={()=>startTransition(async()=>{const r=await deleteShopAccessory(item.id);if(r.success)await refresh();else toast.error(r.error)})} className="text-red-400">Remove</button></td></tr>)}</tbody></table></div>
  </section>
}
