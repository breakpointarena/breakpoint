import { round2 } from '@/lib/payments/money'

export type AccessorySalePaymentRecord = {
  total_amount: number | string | null
  paid_amount: number | string | null
  cash_amount?: number | string | null
  upi_amount?: number | string | null
  card_amount?: number | string | null
  other_amount?: number | string | null
  payment_method?: string | null
  payment_status?: string | null
}

export type AccessoryDuePaymentInput = {
  cashAmount?: number
  upiAmount?: number
  cardAmount?: number
  otherAmount?: number
}

export type ComputedAccessoryDuePayment =
  | {
      ok: true
      cash_amount: number
      upi_amount: number
      card_amount: number
      other_amount: number
      paid_amount: number
      payment_method: 'cash' | 'upi' | 'card' | 'other' | 'split'
      payment_status: 'partial' | 'paid'
    }
  | {
      ok: false
      error: string
    }

/**
 * Compute updated payment split, status, and primary method when collecting a due payment
 * against an unpaid or partially paid snooker accessory sale.
 */
export function computeAccessoryDuePayment(
  sale: AccessorySalePaymentRecord,
  payment: AccessoryDuePaymentInput
): ComputedAccessoryDuePayment {
  if (sale.payment_status === 'paid') {
    return { ok: false, error: 'This accessory sale is already paid in full.' }
  }

  const totalAmount = round2(Math.max(0, Number(sale.total_amount || 0)))
  const prevPaid = round2(Math.max(0, Number(sale.paid_amount || 0)))
  const balanceDue = round2(Math.max(0, totalAmount - prevPaid))

  if (balanceDue < 0.01) {
    return { ok: false, error: 'No outstanding balance remains for this sale.' }
  }

  const cashAdded = round2(Math.max(0, Number(payment.cashAmount || 0)))
  const upiAdded = round2(Math.max(0, Number(payment.upiAmount || 0)))
  const cardAdded = round2(Math.max(0, Number(payment.cardAmount || 0)))
  const otherAdded = round2(Math.max(0, Number(payment.otherAmount || 0)))

  if (
    !Number.isFinite(cashAdded) ||
    !Number.isFinite(upiAdded) ||
    !Number.isFinite(cardAdded) ||
    !Number.isFinite(otherAdded)
  ) {
    return { ok: false, error: 'Invalid payment amount.' }
  }

  const paymentAdded = round2(cashAdded + upiAdded + cardAdded + otherAdded)
  if (paymentAdded < 0.01) {
    return { ok: false, error: 'Enter a payment amount greater than zero.' }
  }
  if (paymentAdded > balanceDue + 0.01) {
    return { ok: false, error: `Payment exceeds balance due (₹${balanceDue.toFixed(2)}).` }
  }

  const effectiveAdded = Math.min(balanceDue, paymentAdded)
  const settled = round2(prevPaid + effectiveAdded) >= totalAmount - 0.01
  const newPaid = settled ? totalAmount : round2(prevPaid + effectiveAdded)

  const newCash = round2(Math.max(0, Number(sale.cash_amount || 0)) + cashAdded)
  const newUpi = round2(Math.max(0, Number(sale.upi_amount || 0)) + upiAdded)
  const newCard = round2(Math.max(0, Number(sale.card_amount || 0)) + cardAdded)
  const newOther = round2(Math.max(0, Number(sale.other_amount || 0)) + otherAdded)

  const activeMethods: Array<'cash' | 'upi' | 'card' | 'other'> = []
  if (newCash > 0) activeMethods.push('cash')
  if (newUpi > 0) activeMethods.push('upi')
  if (newCard > 0) activeMethods.push('card')
  if (newOther > 0) activeMethods.push('other')

  const fallbackMethod =
    sale.payment_method === 'cash' ||
    sale.payment_method === 'upi' ||
    sale.payment_method === 'card' ||
    sale.payment_method === 'other' ||
    sale.payment_method === 'split'
      ? sale.payment_method
      : 'cash'

  const paymentMethod =
    activeMethods.length > 1 ? 'split' : activeMethods[0] || fallbackMethod

  return {
    ok: true,
    cash_amount: newCash,
    upi_amount: newUpi,
    card_amount: newCard,
    other_amount: newOther,
    paid_amount: newPaid,
    payment_method: paymentMethod,
    payment_status: settled ? 'paid' : 'partial',
  }
}
