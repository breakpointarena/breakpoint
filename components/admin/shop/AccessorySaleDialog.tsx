'use client'

import { useMemo, useState, useTransition } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { createAccessorySale, lookupAccessoryCustomer } from '@/app/(admin)/admin/snooker-shop/actions'

type Product = { id: string; name: string; category: string; price: number; stock_quantity: number }
const cueCategories = new Set(['Snooker Cues', 'Pool Cues', 'Cues', 'Cue & Case Sets'])
const normalisePhone = (value: string) => {
  const digits = value.replace(/\D/g, '')
  return digits.length === 12 && digits.startsWith('91') ? digits.slice(-10) : digits
}
const inputClass = 'mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-white'
const money = (value: number) => `₹${value.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export function AccessorySaleDialog({ product, onSaleRecorded }: { product: Product; onSaleRecorded: () => void }) {
  const [open, setOpen] = useState(false)
  const [pending, startTransition] = useTransition()
  const [customerName, setCustomerName] = useState('')
  const [customerPhone, setCustomerPhone] = useState('')
  const [customerEmail, setCustomerEmail] = useState('')
  const [customerState, setCustomerState] = useState<'unchecked' | 'existing' | 'new'>('unchecked')
  const [checkingCustomer, setCheckingCustomer] = useState(false)
  const [discountType, setDiscountType] = useState<'value' | 'percentage'>('value')
  const [discountValue, setDiscountValue] = useState('0')
  const [paidAmount, setPaidAmount] = useState('')
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'upi' | 'card' | 'other'>('cash')
  const [serialNumber, setSerialNumber] = useState('')
  const [notes, setNotes] = useState('')
  const [requestId, setRequestId] = useState<string | null>(null)
  const price = Number(product.price)
  const discountNumber = Number(discountValue || 0)
  const discountAmount = useMemo(() => {
    if (!Number.isFinite(discountNumber) || discountNumber < 0) return 0
    return Math.round((discountType === 'percentage' ? price * discountNumber / 100 : discountNumber) * 100) / 100
  }, [discountNumber, discountType, price])
  const total = Math.max(0, Math.round((price - discountAmount) * 100) / 100)
  const needsSerial = cueCategories.has(product.category)

  const reset = () => {
    setCustomerName(''); setCustomerPhone(''); setCustomerEmail(''); setCustomerState('unchecked')
    setDiscountType('value'); setDiscountValue('0'); setPaidAmount(''); setPaymentMethod('cash')
    setSerialNumber(''); setNotes(''); setRequestId(null)
  }

  const checkCustomer = async () => {
    const phone = normalisePhone(customerPhone)
    if (phone.length !== 10) {
      setCustomerState('unchecked')
      return
    }
    setCheckingCustomer(true)
    const result = await lookupAccessoryCustomer(phone)
    setCheckingCustomer(false)
    if (!result.success) {
      toast.error(result.error)
      return
    }
    if (result.customer) {
      setCustomerName(result.customer.name || '')
      setCustomerEmail(result.customer.email || '')
      setCustomerState('existing')
    } else {
      setCustomerState('new')
    }
  }

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (needsSerial && !serialNumber.trim()) {
      toast.error('Enter the cue serial number to register it to the customer.')
      return
    }
    const amountPaid = Number(paidAmount === '' ? total : paidAmount)
    const key = requestId || crypto.randomUUID()
    setRequestId(key)
    startTransition(async () => {
      const result = await createAccessorySale({
        requestId: key,
        accessoryId: product.id,
        customerName,
        customerPhone,
        customerEmail,
        discountType,
        discountValue: discountNumber,
        serialNumber,
        paidAmount: amountPaid,
        paymentMethod: amountPaid > 0 ? paymentMethod : null,
        notes,
      })
      if (!result.success) {
        toast.error('Could not record sale', { description: result.error })
        return
      }
      toast.success(`Sale ${result.sale.sale_number} registered to ${customerName}`, {
        description: `${money(Number(result.sale.total_amount))} after ${money(Number(result.sale.discount_amount))} discount`,
      })
      reset()
      setOpen(false)
      onSaleRecorded()
    })
  }

  return <Dialog open={open} onOpenChange={(nextOpen) => { if (!nextOpen) reset(); setOpen(nextOpen) }}>
    <DialogTrigger asChild>
      <Button size="sm" className="bg-primary font-bold text-black" disabled={product.stock_quantity < 1}>Sell</Button>
    </DialogTrigger>
    <DialogContent className="max-h-[90dvh] overflow-y-auto border-zinc-800 bg-zinc-950 text-white sm:max-w-xl">
      <DialogHeader>
        <DialogTitle>Register accessory sale</DialogTitle>
        <DialogDescription className="text-zinc-400">Record the customer, discount, payment, and cue serial number. Stock updates when the sale is saved.</DialogDescription>
      </DialogHeader>
      <form onSubmit={submit} className="space-y-4">
        <div className="rounded-lg border border-zinc-800 bg-zinc-900/70 p-3 text-sm">
          <div className="font-bold">{product.name}</div>
          <div className="mt-1 text-zinc-400">{product.category} · {money(price)} · {product.stock_quantity} in stock</div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm text-zinc-300">Customer phone
            <Input required inputMode="tel" maxLength={14} value={customerPhone} onChange={(event) => { setCustomerPhone(event.target.value); setCustomerState('unchecked') }} onBlur={checkCustomer} className={inputClass} placeholder="10-digit phone" />
            <span className="mt-1 block text-xs text-zinc-500">{checkingCustomer ? 'Looking up customer…' : customerState === 'existing' ? 'Existing customer found' : customerState === 'new' ? 'New customer; profile will be created' : 'We’ll find or create their customer profile.'}</span>
          </label>
          <label className="text-sm text-zinc-300">Customer name
            <Input required minLength={2} maxLength={100} value={customerName} onChange={(event) => setCustomerName(event.target.value)} className={inputClass} />
          </label>
          <label className="text-sm text-zinc-300 sm:col-span-2">Email (optional)
            <Input type="email" value={customerEmail} onChange={(event) => setCustomerEmail(event.target.value)} className={inputClass} />
          </label>
        </div>

        {needsSerial && <label className="block text-sm text-zinc-300">Cue serial number <span className="text-red-400">*</span>
          <Input required maxLength={100} value={serialNumber} onChange={(event) => setSerialNumber(event.target.value)} className={inputClass} placeholder="Enter the serial printed on the cue" />
        </label>}

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm text-zinc-300">Discount type
            <select value={discountType} onChange={(event) => { setDiscountType(event.target.value as 'value' | 'percentage'); setPaidAmount('') }} className={inputClass}>
              <option value="value">Fixed amount (₹)</option><option value="percentage">Percentage (%)</option>
            </select>
          </label>
          <label className="text-sm text-zinc-300">Discount value
            <Input type="number" min="0" max={discountType === 'percentage' ? '100' : undefined} step="0.01" value={discountValue} onChange={(event) => { setDiscountValue(event.target.value); setPaidAmount('') }} className={inputClass} />
          </label>
        </div>

        <div className="space-y-1 rounded-lg border border-primary/20 bg-primary/5 p-3 text-sm">
          <div className="flex justify-between text-zinc-300"><span>Price</span><span>{money(price)}</span></div>
          <div className="flex justify-between text-emerald-300"><span>Discount</span><span>−{money(discountAmount)}</span></div>
          <div className="flex justify-between border-t border-zinc-700 pt-2 font-black"><span>Customer pays</span><span>{money(total)}</span></div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm text-zinc-300">Amount received (₹)
            <Input type="number" min="0" max={total} step="0.01" value={paidAmount || total.toFixed(2)} onChange={(event) => setPaidAmount(event.target.value)} className={inputClass} />
          </label>
          <label className="text-sm text-zinc-300">Payment method
            <select value={paymentMethod} onChange={(event) => setPaymentMethod(event.target.value as typeof paymentMethod)} className={inputClass}>
              <option value="cash">Cash</option><option value="upi">UPI</option><option value="card">Card</option><option value="other">Other</option>
            </select>
          </label>
        </div>
        <label className="block text-sm text-zinc-300">Sale note (optional)
          <Input maxLength={500} value={notes} onChange={(event) => setNotes(event.target.value)} className={inputClass} placeholder="Warranty, delivery, or discount note" />
        </label>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => setOpen(false)} disabled={pending}>Cancel</Button>
          <Button type="submit" disabled={pending || checkingCustomer} className="bg-primary font-bold text-black">{pending ? 'Saving sale…' : 'Register sale'}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
}
