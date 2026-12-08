'use client'

import { useEffect, useMemo, useState, useTransition } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { createCustomerAction } from '@/app/(admin)/admin/customers/actions'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { ChevronDown, IndianRupee, Minus, Percent, Plus, Search, ShoppingCart, UserPlus } from 'lucide-react'
import { createAccessorySale, searchAccessoryCustomers } from '@/app/(admin)/admin/snooker-shop/actions'
import { SplitPaymentSection } from '@/components/admin/bookings/SplitPaymentSection'
import { createDefaultPaymentSplit, getPaymentSplitTotal, type PaymentSplit } from '@/lib/bookings/paymentSplit'
import { arenaDate } from '@/lib/utils/dates'

type Product = { id: string; name: string; category: string; price: number; stock_quantity: number }
type Customer = { id: string; name: string; phone: string }
const inputClass = 'mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-white'
const money = (value: number) => `₹${value.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export function AccessorySaleDialog({ product, onSaleRecorded }: { product: Product; onSaleRecorded: () => void }) {
  const [open, setOpen] = useState(false)
  const [pending, startTransition] = useTransition()
  const [customerQuery, setCustomerQuery] = useState('')
  const [customers, setCustomers] = useState<Customer[]>([])
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null)
  const [searchingCustomers, setSearchingCustomers] = useState(false)
  const [customerPickerOpen, setCustomerPickerOpen] = useState(false)
  const [addCustomerOpen, setAddCustomerOpen] = useState(false)
  const [quantity, setQuantity] = useState('1')
  const [discountType, setDiscountType] = useState<'value' | 'percentage'>('value')
  const [discountValue, setDiscountValue] = useState('0')
  const [saleDate, setSaleDate] = useState(() => arenaDate(new Date()))
  const [notes, setNotes] = useState('')
  const [requestId, setRequestId] = useState<string | null>(null)
  const price = Number(product.price)
  const quantityNumber = Number(quantity)
  const grossTotal = Math.round(price * quantityNumber * 100) / 100
  const discountNumber = Number(discountValue || 0)
  const discountAmount = useMemo(() => {
    if (!Number.isFinite(discountNumber) || discountNumber < 0) return 0
    return Math.round((discountType === 'percentage' ? grossTotal * discountNumber / 100 : discountNumber) * 100) / 100
  }, [discountNumber, discountType, grossTotal])
  const total = Math.max(0, Math.round((grossTotal - discountAmount) * 100) / 100)
  const [paymentSplit, setPaymentSplit] = useState<PaymentSplit>(() => ({
    ...createDefaultPaymentSplit(total),
    otherAmount: 0,
  }))
  const [splitDirty, setSplitDirty] = useState(false)

  useEffect(() => {
    if (!splitDirty) {
      setPaymentSplit({ ...createDefaultPaymentSplit(total), otherAmount: 0 })
    }
  }, [total, splitDirty])

  const reset = () => {
    setCustomerQuery(''); setCustomers([]); setSelectedCustomer(null)
    setCustomerPickerOpen(false); setAddCustomerOpen(false)
    setQuantity('1')
    setDiscountType('value'); setDiscountValue('0')
    setSplitDirty(false)
    setPaymentSplit({ ...createDefaultPaymentSplit(price), otherAmount: 0 })
    setSaleDate(arenaDate(new Date()))
    setNotes(''); setRequestId(null)
  }

  useEffect(() => {
    if (customerQuery.trim().length < 2 || selectedCustomer) { setCustomers([]); setSearchingCustomers(false); return }
    let active = true
    const timer = setTimeout(async () => {
      setSearchingCustomers(true)
      const result = await searchAccessoryCustomers(customerQuery)
      if (!active) return
      setSearchingCustomers(false)
      if (!result.success) { toast.error(result.error); return }
      setCustomers(result.customers as Customer[])
    }, 250)
    return () => { active = false; clearTimeout(timer) }
  }, [customerQuery, selectedCustomer])

  const addCustomer = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const result = await createCustomerAction({ name: String(form.get('name') || ''), phone: String(form.get('phone') || ''), email: '' })
    if (!result.success) { toast.error('Could not add customer', { description: result.error }); return }
    const customer = result.customer as Customer
    setSelectedCustomer(customer)
    setCustomerPickerOpen(false)
    setAddCustomerOpen(false)
    toast.success('Customer added and selected')
  }

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!selectedCustomer) {
      toast.error('Select a customer from the customer database.')
      return
    }
    if (!Number.isInteger(quantityNumber) || quantityNumber < 1 || quantityNumber > product.stock_quantity) {
      toast.error('Quantity must be between 1 and the available stock.')
      return
    }
    const amountPaid = getPaymentSplitTotal(paymentSplit)
    if (amountPaid > total + 0.01) {
      toast.error(`Split payment (₹${amountPaid.toFixed(2)}) cannot exceed ₹${total.toFixed(2)}.`)
      return
    }
    const activeMethods = [
      paymentSplit.cashAmount > 0 ? 'cash' : null,
      paymentSplit.upiAmount > 0 ? 'upi' : null,
      paymentSplit.cardAmount > 0 ? 'card' : null,
      (paymentSplit.otherAmount || 0) > 0 ? 'other' : null,
    ].filter(Boolean) as Array<'cash' | 'upi' | 'card' | 'other'>
    const resolvedMethod =
      activeMethods.length === 0 ? null : activeMethods.length > 1 ? 'split' : activeMethods[0]
    const key = requestId || crypto.randomUUID()
    setRequestId(key)
    startTransition(async () => {
      const result = await createAccessorySale({
        requestId: key,
        accessoryId: product.id,
        customerId: selectedCustomer.id,
        saleDate,
        quantity: quantityNumber,
        discountType,
        discountValue: discountNumber,
        paidAmount: amountPaid,
        paymentMethod: resolvedMethod,
        cashAmount: paymentSplit.cashAmount,
        upiAmount: paymentSplit.upiAmount,
        cardAmount: paymentSplit.cardAmount,
        otherAmount: paymentSplit.otherAmount || 0,
        notes,
      })
      if (!result.success) {
        toast.error('Could not record sale', { description: result.error })
        return
      }
      toast.success(`${quantityNumber} × ${product.name} sold to ${selectedCustomer.name}`, {
        description: `${money(Number(result.sale.total_amount))} after ${money(Number(result.sale.discount_amount))} discount`,
      })
      reset()
      setOpen(false)
      onSaleRecorded()
    })
  }

  return <Dialog open={open} onOpenChange={(nextOpen) => { if (!nextOpen) reset(); setOpen(nextOpen) }}>
    <DialogTrigger asChild>
      <Button size="icon" aria-label={`Sell ${product.name}`} title="Sell" className="h-8 w-8 bg-transparent text-emerald-400 shadow-none transition-colors hover:bg-emerald-500/10 hover:text-emerald-300 disabled:bg-transparent disabled:text-zinc-600 disabled:shadow-none" disabled={product.stock_quantity < 1}><ShoppingCart className="h-4 w-4" /></Button>
    </DialogTrigger>
    <DialogContent className="max-h-[90dvh] overflow-y-auto border-zinc-800 bg-zinc-950 text-white sm:max-w-xl">
      <DialogHeader>
        <DialogTitle>Register accessory sale</DialogTitle>
      </DialogHeader>
      <form onSubmit={submit} className="space-y-3">
        <div className="rounded-lg border border-zinc-800 bg-zinc-900/70 p-3 text-sm">
          <div className="font-bold">{product.name}</div>
          <div className="mt-1 text-zinc-400">{product.category} · {money(price)} · {product.stock_quantity} in stock</div>
        </div>

        <label className="block text-sm text-zinc-300">Sale date
          <Input type="date" required max={arenaDate(new Date())} value={saleDate} onChange={event => setSaleDate(event.target.value)} className={inputClass} />
        </label>

        <div className="space-y-2">
          <Label className="text-sm text-zinc-300">Customer</Label>
          <div className="flex gap-2">
            <Popover open={customerPickerOpen} onOpenChange={(value) => { setCustomerPickerOpen(value); if (!value) setCustomerQuery('') }}>
              <PopoverTrigger asChild><Button type="button" variant="outline" className="min-w-0 flex-1 justify-between border-zinc-700 bg-zinc-900 text-left text-white"><span className="truncate">{selectedCustomer ? `${selectedCustomer.name} · ${selectedCustomer.phone}` : 'Select customer'}</span><ChevronDown className="ml-2 h-4 w-4 shrink-0" /></Button></PopoverTrigger>
              <PopoverContent side="bottom" align="start" sideOffset={4} className="z-[80] w-[var(--radix-popover-trigger-width)] min-w-[var(--radix-popover-trigger-width)] border-zinc-700 bg-zinc-950 p-2 text-white">
                <div className="relative"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" /><Input autoFocus value={customerQuery} onChange={event => setCustomerQuery(event.target.value)} placeholder="Search name or phone..." className="h-9 w-full border-zinc-700 bg-zinc-900 pl-9 text-white" /></div>
                <div className="mt-2 max-h-[40vh] min-h-0 overflow-y-auto">
                  {searchingCustomers ? <p className="p-3 text-center text-sm text-zinc-400">Searching customers…</p> : customers.length ? customers.map(customer => <button key={customer.id} type="button" onClick={() => { setSelectedCustomer(customer); setCustomerPickerOpen(false); setCustomerQuery('') }} className="flex w-full flex-col rounded px-3 py-2 text-left hover:bg-zinc-800"><span className="text-sm font-semibold">{customer.name}</span><span className="text-xs text-zinc-400">{customer.phone}</span></button>) : <p className="p-3 text-center text-xs text-zinc-400">{customerQuery.trim().length < 2 ? 'Type at least 2 characters to search.' : 'No matching customer. Use + to create a profile.'}</p>}
                </div>
              </PopoverContent>
            </Popover>
            {selectedCustomer && <Button type="button" variant="outline" onClick={() => setSelectedCustomer(null)} className="border-zinc-700">Change</Button>}
            <Button type="button" variant="outline" size="icon" aria-label="Create customer" title="Create customer" onClick={() => setAddCustomerOpen(true)} className="border-primary/40 text-primary"><UserPlus className="h-4 w-4" /></Button>
          </div>
          <Dialog open={addCustomerOpen} onOpenChange={setAddCustomerOpen}><DialogContent className="border-zinc-800 bg-zinc-950 text-white sm:max-w-md"><DialogHeader><DialogTitle>Add customer</DialogTitle><DialogDescription className="text-zinc-400">Create a customer profile and select it for this sale.</DialogDescription></DialogHeader><form onSubmit={addCustomer} className="space-y-4"><label className="block text-sm text-zinc-300">Name<Input name="name" required maxLength={100} className={inputClass} /></label><label className="block text-sm text-zinc-300">Mobile number<Input name="phone" required type="tel" inputMode="numeric" maxLength={15} className={inputClass} /></label><DialogFooter><Button type="submit" className="bg-primary font-bold text-black"><UserPlus className="mr-2 h-4 w-4" />Create customer</Button></DialogFooter></form></DialogContent></Dialog>
        </div>

        <div className="space-y-2">
          <Label className="text-sm text-zinc-300">Discount</Label>
          <div className="flex gap-3">
            <Input aria-label={discountType === 'value' ? 'Discount in rupees' : 'Discount percentage'} type="number" min="0" max={discountType === 'percentage' ? '100' : grossTotal} step="0.01" value={discountValue} onChange={(event) => { setDiscountValue(event.target.value); setSplitDirty(false) }} className="w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-white" />
            <Button type="button" variant="outline" aria-pressed={discountType === 'value'} onClick={() => { setDiscountType('value'); setSplitDirty(false) }} className={`h-10 shrink-0 gap-1.5 px-3 ${discountType === 'value' ? 'border-primary bg-primary/15 text-primary' : 'border-zinc-700 bg-zinc-900 text-zinc-300'}`}><IndianRupee className="h-4 w-4" /><span>Amount</span></Button>
            <Button type="button" variant="outline" aria-pressed={discountType === 'percentage'} onClick={() => { setDiscountType('percentage'); setSplitDirty(false) }} className={`h-10 shrink-0 gap-1.5 px-3 ${discountType === 'percentage' ? 'border-primary bg-primary/15 text-primary' : 'border-zinc-700 bg-zinc-900 text-zinc-300'}`}><Percent className="h-4 w-4" /><span>Percent</span></Button>
          </div>
        </div>

        <div className="space-y-1 rounded-lg border border-primary/20 bg-primary/5 p-3 text-sm">
          <div className="flex items-center justify-between gap-3 text-zinc-300">
            <div className="flex items-center gap-2">
              <Button type="button" variant="outline" size="icon" aria-label="Decrease quantity" title="Decrease quantity" disabled={quantityNumber <= 1} onClick={() => { setQuantity(String(Math.max(1, quantityNumber - 1))); setSplitDirty(false) }} className="h-7 w-7 border-zinc-700 bg-zinc-900 text-white disabled:opacity-40"><Minus className="h-3.5 w-3.5" /></Button>
              <span aria-live="polite" className="min-w-4 text-center font-semibold">{quantityNumber}</span>
              <Button type="button" variant="outline" size="icon" aria-label="Increase quantity" title="Increase quantity" disabled={quantityNumber >= product.stock_quantity} onClick={() => { setQuantity(String(Math.min(product.stock_quantity, quantityNumber + 1))); setSplitDirty(false) }} className="h-7 w-7 border-zinc-700 bg-zinc-900 text-white disabled:opacity-40"><Plus className="h-3.5 w-3.5" /></Button>
              <span>× {money(price)}</span>
            </div>
            <span className="shrink-0">{money(grossTotal)}</span>
          </div>
          <div className="flex justify-between text-emerald-300"><span>Discount</span><span>−{money(discountAmount)}</span></div>
          <div className="flex justify-between border-t border-zinc-700 pt-2 font-black"><span>Customer pays</span><span>{money(total)}</span></div>
        </div>

        <SplitPaymentSection
          value={paymentSplit}
          onChange={(next) => {
            setSplitDirty(true)
            setPaymentSplit(next)
          }}
          balanceDue={total}
          walletBalance={0}
          hideWallet
          showOther
          allowZeroPayment
          disabled={pending}
        />
        <label className="block text-sm text-zinc-300">Sale note (optional)
          <Input maxLength={500} value={notes} onChange={(event) => setNotes(event.target.value)} className={inputClass} placeholder="Warranty, delivery, or discount note" />
        </label>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => setOpen(false)} disabled={pending}>Cancel</Button>
          <Button type="submit" disabled={pending || !selectedCustomer} className="bg-primary font-bold text-black">{pending ? 'Saving sale…' : 'Register sale'}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
}
