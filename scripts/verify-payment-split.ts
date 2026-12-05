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
} from "../lib/bookings/paymentSplit";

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

console.log();
if (failures > 0) {
  console.error(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("All payment split checks passed.");
