/**
 * Business-window (8 AM – 8 AM IST) quick filter & booking date inclusion checks.
 *
 * Run with:
 *   npm run test:business-window
 */

import assert from "node:assert/strict";
import {
  formatBusinessWindowLabel,
  getActiveBusinessDate,
  getQuickFilterDateRange,
  getRevenueWindowBounds,
  isBookingInDateWindow,
} from "../lib/bookings/businessWindow";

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

const at230AmDec6 = new Date("2026-12-06T02:30:00+05:30");
const at200PmDec6 = new Date("2026-12-06T14:00:00+05:30");

console.log("\nActive business date & presets");

check("before 8 AM IST anchors Today to yesterday and Yesterday to two days back", () => {
  assert.equal(getActiveBusinessDate(at230AmDec6), "2026-12-05");
  assert.deepEqual(getQuickFilterDateRange("today", true, at230AmDec6), {
    dateFrom: "2026-12-05",
    dateTo: "2026-12-05",
  });
  assert.deepEqual(getQuickFilterDateRange("yesterday", true, at230AmDec6), {
    dateFrom: "2026-12-04",
    dateTo: "2026-12-04",
  });
});

check("before 8 AM IST with Business Window OFF uses calendar dates", () => {
  assert.deepEqual(getQuickFilterDateRange("today", false, at230AmDec6), {
    dateFrom: "2026-12-06",
    dateTo: "2026-12-06",
  });
  assert.deepEqual(getQuickFilterDateRange("yesterday", false, at230AmDec6), {
    dateFrom: "2026-12-05",
    dateTo: "2026-12-05",
  });
});

check("at 2 PM IST anchors Today to Dec 6 and Yesterday to Dec 5", () => {
  assert.equal(getActiveBusinessDate(at200PmDec6), "2026-12-06");
  assert.deepEqual(getQuickFilterDateRange("today", true, at200PmDec6), {
    dateFrom: "2026-12-06",
    dateTo: "2026-12-06",
  });
  assert.deepEqual(getQuickFilterDateRange("yesterday", true, at200PmDec6), {
    dateFrom: "2026-12-05",
    dateTo: "2026-12-05",
  });
});

console.log("\n8 AM – 8 AM IST slot & food-only filtering");

check("device slot boundaries follow [D 08:00, (D+1) 08:00)", () => {
  const before8Am = {
    booking_device_slots: [{ slot_date: "2026-12-05", slot_start_time: "07:59:00" }],
  };
  const at8Am = {
    booking_device_slots: [{ slot_date: "2026-12-05", slot_start_time: "08:00:00" }],
  };
  const pastMidnight = {
    booking_device_slots: [{ slot_date: "2026-12-06", slot_start_time: "02:30:00" }],
  };
  const next8Am = {
    booking_device_slots: [{ slot_date: "2026-12-06", slot_start_time: "08:00:00" }],
  };

  const dec5Window = { dateFrom: "2026-12-05", dateTo: "2026-12-05", businessWindow: true };
  const dec4Window = { dateFrom: "2026-12-04", dateTo: "2026-12-04", businessWindow: true };

  assert.equal(isBookingInDateWindow(before8Am, dec5Window), false);
  assert.equal(isBookingInDateWindow(before8Am, dec4Window), true);
  assert.equal(isBookingInDateWindow(at8Am, dec5Window), true);
  assert.equal(isBookingInDateWindow(at8Am, dec4Window), false);
  assert.equal(isBookingInDateWindow(pastMidnight, dec5Window), true);
  assert.equal(isBookingInDateWindow(next8Am, dec5Window), false);
});

check("Business Window OFF uses plain calendar slot_date", () => {
  const pastMidnight = {
    booking_device_slots: [{ slot_date: "2026-12-06", slot_start_time: "02:30:00" }],
  };
  assert.equal(
    isBookingInDateWindow(pastMidnight, { dateFrom: "2026-12-05", dateTo: "2026-12-05", businessWindow: false }),
    false
  );
  assert.equal(
    isBookingInDateWindow(pastMidnight, { dateFrom: "2026-12-06", dateTo: "2026-12-06", businessWindow: false }),
    true
  );
});

check("slotless / food-only order after midnight stays in previous 8 AM business day", () => {
  const lateFoodOrder = {
    booking_device_slots: [],
    checked_in_at: null,
    created_at: "2026-12-06T02:15:00+05:30",
  };
  assert.equal(
    isBookingInDateWindow(lateFoodOrder, { dateFrom: "2026-12-05", dateTo: "2026-12-05", businessWindow: true }),
    true
  );
  assert.equal(
    isBookingInDateWindow(lateFoodOrder, { dateFrom: "2026-12-06", dateTo: "2026-12-06", businessWindow: true }),
    false
  );
});

check("formatBusinessWindowLabel shows 8:00 AM to next day 8:00 AM IST", () => {
  const label = formatBusinessWindowLabel("2026-12-05", "2026-12-05");
  assert.match(label || "", /5 Dec.*8:00 AM.*6 Dec.*8:00 AM IST/i);
});

check("getRevenueWindowBounds tracks Business Window, Calendar Window, Future, and All Time", () => {
  const biz = getRevenueWindowBounds({ dateFrom: "2026-12-04", dateTo: "2026-12-04", businessWindow: true });
  assert.equal(new Date(biz.startMs!).toISOString(), "2026-12-04T02:30:00.000Z");
  assert.equal(new Date(biz.endMs!).toISOString(), "2026-12-05T02:30:00.000Z");
  assert.match(biz.label, /4 Dec.*8:00 AM.*5 Dec.*8:00 AM IST/i);

  const cal = getRevenueWindowBounds({ dateFrom: "2026-12-05", dateTo: "2026-12-05", businessWindow: false });
  assert.equal(new Date(cal.startMs!).toISOString(), "2026-12-04T18:30:00.000Z");
  assert.equal(new Date(cal.endMs!).toISOString(), "2026-12-05T18:30:00.000Z");
  assert.match(cal.label, /5 Dec.*12 AM – 12 AM IST/i);

  const future = getRevenueWindowBounds({ dateFrom: "2026-12-06", businessWindow: true });
  assert.equal(new Date(future.startMs!).toISOString(), "2026-12-06T02:30:00.000Z");
  assert.equal(future.endMs, null);

  const allTime = getRevenueWindowBounds({ businessWindow: true });
  assert.deepEqual(allTime, { startMs: null, endMs: null, label: "All time" });
});

console.log();
if (failures > 0) {
  console.error(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("All business window checks passed.");
