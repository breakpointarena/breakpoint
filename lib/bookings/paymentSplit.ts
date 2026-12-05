import { roundToTwo } from "@/lib/currency";

export interface PaymentSplit {
  cashAmount: number;
  cardAmount: number;
  upiAmount: number;
  walletAmount: number;
}

export const EMPTY_PAYMENT_SPLIT: PaymentSplit = {
  cashAmount: 0,
  cardAmount: 0,
  upiAmount: 0,
  walletAmount: 0,
};

/**
 * Prefills the full balance in UPI because most counter payments arrive via UPI.
 */
export function createDefaultPaymentSplit(balanceDue: number): PaymentSplit {
  const normalizedBalance = Math.max(0, roundToTwo(Number(balanceDue) || 0));
  return {
    cashAmount: 0,
    cardAmount: 0,
    upiAmount: normalizedBalance,
    walletAmount: 0,
  };
}

export function normalizePaymentSplit(split: PaymentSplit): PaymentSplit {
  return {
    cashAmount: Math.max(0, roundToTwo(Number(split.cashAmount) || 0)),
    cardAmount: Math.max(0, roundToTwo(Number(split.cardAmount) || 0)),
    upiAmount: Math.max(0, roundToTwo(Number(split.upiAmount) || 0)),
    walletAmount: Math.max(0, roundToTwo(Number(split.walletAmount) || 0)),
  };
}

export function getPaymentSplitTotal(split: PaymentSplit): number {
  return roundToTwo(
    (Number(split.cashAmount) || 0) +
      (Number(split.cardAmount) || 0) +
      (Number(split.upiAmount) || 0) +
      (Number(split.walletAmount) || 0)
  );
}

export function isPaymentSplitValid(
  split: PaymentSplit,
  balanceDue: number,
  walletBalance = Number.POSITIVE_INFINITY
): boolean {
  const fields = [split.cashAmount, split.cardAmount, split.upiAmount, split.walletAmount];
  if (fields.some((amount) => !Number.isFinite(amount) || amount < 0)) {
    return false;
  }
  if (split.walletAmount > walletBalance + 0.01) {
    return false;
  }
  const normalizedBalance = Math.max(0, roundToTwo(Number(balanceDue) || 0));
  const total = getPaymentSplitTotal(split);
  return total > 0 && total <= normalizedBalance + 0.01;
}

export function isPartialPaymentSplit(split: PaymentSplit, balanceDue: number): boolean {
  const normalizedBalance = Math.max(0, roundToTwo(Number(balanceDue) || 0));
  return getPaymentSplitTotal(split) + 0.01 < normalizedBalance;
}

export function formatPaymentSplitSummary(split: PaymentSplit): string {
  const methods: string[] = [];
  if (split.upiAmount > 0) methods.push(`UPI: ₹${split.upiAmount}`);
  if (split.cashAmount > 0) methods.push(`Cash: ₹${split.cashAmount}`);
  if (split.cardAmount > 0) methods.push(`Card: ₹${split.cardAmount}`);
  if (split.walletAmount > 0) methods.push(`Wallet: ₹${split.walletAmount}`);
  return methods.join(", ");
}
