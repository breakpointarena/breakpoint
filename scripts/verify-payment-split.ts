/**
 * Split-payment validation and formatting checks.
 *
 * Run with:
 *   npm run test:payment-split
 */

import assert from "node:assert/strict";
import {
  EMPTY_PAYMENT_SPLIT,
  createDefaultPaymentSplit,
  formatPaymentSplitSummary,
  getPaymentSplitTotal,
  isPartialPaymentSplit,
  isPaymentSplitValid,
  normalizePaymentSplit,
  rebalancePaymentSplit,
} from "../lib/bookings/paymentSplit";
import { computeAccessoryDuePayment } from "../lib/payments/accessoryDuePayment";

let failures = 0;

function check(name: string, run: () => void) {
  try {
    run();
    console.log(`  PASS  ${name}`);
  } catch (err: any) {
    failures++;
    console.error(`  FAIL  ${name}\n        ${err.message}`);
  }
}

console.log("\nSplit payment defaults & totals");

check("default split prefills full balance into UPI", () => {
  assert.deepEqual(createDefaultPaymentSplit(700), {
    cashAmount: 0,
    cardAmount: 0,
    upiAmount: 700,
    walletAmount: 0,
  });
});

check("700 split as 200 Cash + 500 UPI is valid and non-partial", () => {
  const split = { cashAmount: 200, cardAmount: 0, upiAmount: 500, walletAmount: 0 };
  assert.equal(getPaymentSplitTotal(split), 700);
  assert.equal(isPaymentSplitValid(split, 700), true);
  assert.equal(isPartialPaymentSplit(split, 700), false);
  assert.equal(formatPaymentSplitSummary(split), "UPI: ₹500, Cash: ₹200");
});

check("partial split is valid and flagged as partial", () => {
  const split = { cashAmount: 200, cardAmount: 0, upiAmount: 300, walletAmount: 0 };
  assert.equal(getPaymentSplitTotal(split), 500);
  assert.equal(isPaymentSplitValid(split, 700), true);
  assert.equal(isPartialPaymentSplit(split, 700), true);
});

check("split across all four methods validates wallet limit", () => {
  const split = { cashAmount: 100, cardAmount: 150, upiAmount: 350, walletAmount: 100 };
  assert.equal(isPaymentSplitValid(split, 700, 100), true);
  assert.equal(isPaymentSplitValid(split, 700, 50), false);
});

check("zero, negative, or over-balance splits are rejected", () => {
  assert.equal(isPaymentSplitValid(EMPTY_PAYMENT_SPLIT, 700), false);
  assert.equal(
    isPaymentSplitValid({ cashAmount: -10, cardAmount: 0, upiAmount: 710, walletAmount: 0 }, 700),
    false
  );
  assert.equal(
    isPaymentSplitValid({ cashAmount: 200, cardAmount: 0, upiAmount: 505, walletAmount: 0 }, 700),
    false
  );
});

check("normalizePaymentSplit rounds floating point values to 2 decimals", () => {
  const split = normalizePaymentSplit({
    cashAmount: 199.999,
    cardAmount: -5,
    upiAmount: 500.004,
    walletAmount: 0,
  });
  assert.deepEqual(split, {
    cashAmount: 200,
    cardAmount: 0,
    upiAmount: 500,
    walletAmount: 0,
  });
});

check("entering cash reduces UPI and vice versa while preserving partial edits", () => {
  // Default ₹50 in UPI -> typing 10 in Cash drops UPI to 40
  const afterCash = rebalancePaymentSplit(
    { upiAmount: 50, cashAmount: 0, cardAmount: 0, walletAmount: 0 },
    "cashAmount",
    10,
    50
  );
  assert.deepEqual(afterCash, { upiAmount: 40, cashAmount: 10, cardAmount: 0, walletAmount: 0 });

  // All ₹50 in Cash -> typing 10 in UPI drops Cash to 40
  const afterUpi = rebalancePaymentSplit(
    { upiAmount: 0, cashAmount: 50, cardAmount: 0, walletAmount: 0 },
    "upiAmount",
    10,
    50
  );
  assert.deepEqual(afterUpi, { upiAmount: 10, cashAmount: 40, cardAmount: 0, walletAmount: 0 });

  // Adjusting Cash from 15 down to 10 returns 5 to companion UPI
  const afterBackspace = rebalancePaymentSplit(
    { upiAmount: 35, cashAmount: 15, cardAmount: 0, walletAmount: 0 },
    "cashAmount",
    10,
    50
  );
  assert.deepEqual(afterBackspace, { upiAmount: 40, cashAmount: 10, cardAmount: 0, walletAmount: 0 });

  // Partial payment (all other methods 0): lowering UPI stays partial without adding Cash
  const partial = rebalancePaymentSplit(
    { upiAmount: 50, cashAmount: 0, cardAmount: 0, walletAmount: 0 },
    "upiAmount",
    30,
    50
  );
  assert.deepEqual(partial, { upiAmount: 30, cashAmount: 0, cardAmount: 0, walletAmount: 0 });

  // Accessory sale split including otherAmount across multiple methods
  const accessorySplit = rebalancePaymentSplit(
    { upiAmount: 3000, cashAmount: 0, cardAmount: 0, walletAmount: 0, otherAmount: 0 },
    "cashAmount",
    1000,
    3000
  );
  assert.deepEqual(accessorySplit, {
    upiAmount: 2000,
    cashAmount: 1000,
    cardAmount: 0,
    walletAmount: 0,
    otherAmount: 0,
  });
  const accessoryWithOther = rebalancePaymentSplit(accessorySplit, "otherAmount", 500, 3000);
  assert.deepEqual(accessoryWithOther, {
    upiAmount: 1500,
    cashAmount: 1000,
    cardAmount: 0,
    walletAmount: 0,
    otherAmount: 500,
  });
});

check("computeAccessoryDuePayment settles unpaid and partial accessory sales", () => {
  const partialFromUnpaid = computeAccessoryDuePayment(
    { total_amount: 1200, paid_amount: 0, cash_amount: 0, upi_amount: 0, card_amount: 0, other_amount: 0, payment_status: "unpaid" },
    { cashAmount: 500 }
  );
  assert.deepEqual(partialFromUnpaid, {
    ok: true,
    cash_amount: 500,
    upi_amount: 0,
    card_amount: 0,
    other_amount: 0,
    paid_amount: 500,
    payment_method: "cash",
    payment_status: "partial",
  });

  const settledWithSplit = computeAccessoryDuePayment(
    { total_amount: 1200, paid_amount: 500, cash_amount: 500, upi_amount: 0, card_amount: 0, other_amount: 0, payment_status: "partial" },
    { upiAmount: 700 }
  );
  assert.deepEqual(settledWithSplit, {
    ok: true,
    cash_amount: 500,
    upi_amount: 700,
    card_amount: 0,
    other_amount: 0,
    paid_amount: 1200,
    payment_method: "split",
    payment_status: "paid",
  });

  const overpay = computeAccessoryDuePayment(
    { total_amount: 1200, paid_amount: 500, payment_status: "partial" },
    { upiAmount: 800 }
  );
  assert.equal(overpay.ok, false);

  const alreadyPaid = computeAccessoryDuePayment(
    { total_amount: 1200, paid_amount: 1200, payment_status: "paid" },
    { cashAmount: 100 }
  );
  assert.equal(alreadyPaid.ok, false);
});

console.log();
if (failures > 0) {
  console.error(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("All payment split checks passed.");
