import { roundToTwo } from "@/lib/currency";

export interface PaymentSplit {
  cashAmount: number;
  cardAmount: number;
  upiAmount: number;
  walletAmount: number;
  otherAmount?: number;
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
    ...(split.otherAmount !== undefined
      ? { otherAmount: Math.max(0, roundToTwo(Number(split.otherAmount) || 0)) }
      : {}),
  };
}

export function getPaymentSplitTotal(split: PaymentSplit): number {
  return roundToTwo(
    (Number(split.cashAmount) || 0) +
      (Number(split.cardAmount) || 0) +
      (Number(split.upiAmount) || 0) +
      (Number(split.walletAmount) || 0) +
      (Number(split.otherAmount) || 0)
  );
}

export function isPaymentSplitValid(
  split: PaymentSplit,
  balanceDue: number,
  walletBalance = Number.POSITIVE_INFINITY
): boolean {
  const fields = [
    split.cashAmount,
    split.cardAmount,
    split.upiAmount,
    split.walletAmount,
    split.otherAmount ?? 0,
  ];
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
  if ((split.otherAmount || 0) > 0) methods.push(`Other: ₹${split.otherAmount}`);
  return methods.join(", ");
}

const OTHER_PRIORITY: Array<keyof PaymentSplit> = [
  "upiAmount",
  "cashAmount",
  "cardAmount",
  "otherAmount",
  "walletAmount",
];

/**
 * Updates one payment method and automatically reduces other non-zero methods
 * when the total exceeds `balanceDue` (and restores into active companion
 * methods if adjusting down from an already full split).
 */
export function rebalancePaymentSplit(
  prev: PaymentSplit,
  field: keyof PaymentSplit,
  nextAmount: number,
  balanceDue: number,
  walletBalance = Number.POSITIVE_INFINITY
): PaymentSplit {
  const normalizedBalance = Math.max(0, roundToTwo(Number(balanceDue) || 0));
  const maxWalletAllowed = roundToTwo(Math.min(Math.max(0, Number(walletBalance) || 0), normalizedBalance));
  const clampedValue =
    field === "walletAmount"
      ? Math.min(Math.max(0, roundToTwo(nextAmount)), maxWalletAllowed)
      : Math.max(0, roundToTwo(nextAmount));

  const next: PaymentSplit = { ...prev, [field]: clampedValue };
  const prevTotal = getPaymentSplitTotal(prev);
  const newTotal = getPaymentSplitTotal(next);
  const otherKeys = OTHER_PRIORITY.filter((k) => k !== field);
  const otherSum = roundToTwo(otherKeys.reduce((sum, k) => sum + (Number(prev[k]) || 0), 0));

  if (newTotal > normalizedBalance + 0.001) {
    let toTrim = roundToTwo(newTotal - normalizedBalance);
    for (const k of otherKeys) {
      if (toTrim <= 0) break;
      const available = Number(next[k]) || 0;
      if (available <= 0) continue;
      const take = Math.min(available, toTrim);
      next[k] = roundToTwo(available - take);
      toTrim = roundToTwo(toTrim - take);
    }
    return next;
  }

  // If the split already summed to the full balance and companion method(s) were
  // holding part of it, lowering this field returns the freed amount to an
  // active non-wallet companion rather than leaving an accidental shortfall.
  if (
    Math.abs(prevTotal - normalizedBalance) <= 0.01 &&
    otherSum > 0 &&
    newTotal < normalizedBalance - 0.001
  ) {
    const shortfall = roundToTwo(normalizedBalance - newTotal);
    const companion = otherKeys.find((k) => k !== "walletAmount" && (Number(next[k]) || 0) > 0);
    if (companion) {
      next[companion] = roundToTwo((Number(next[companion]) || 0) + shortfall);
    }
  }

  return next;
}
