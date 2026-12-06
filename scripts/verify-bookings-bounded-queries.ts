/**
 * Verifies SQL query bounds and live DB parity for bounded booking queries.
 *
 *   npm run test:bounded-bookings
 *   npm run test:bounded-bookings -- --live   (also compares against Supabase)
 */

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import {
  getBookingQueryBounds,
  getQuickFilterDateRange,
  isBookingInDateWindow,
  type BookingDateWindowFilter,
  type BookingSqlQueryBounds,
} from "../lib/bookings/businessWindow";
import { needsAttention } from "../lib/bookings/attention";
import { mergeBookingRows } from "../lib/reports/revenueWindow";

let failures = 0;

async function check(name: string, run: () => void | Promise<void>) {
  try {
    await run();
    console.log(`  PASS  ${name}`);
  } catch (err: any) {
    failures++;
    console.error(`  FAIL  ${name}\n        ${err.message}`);
  }
}

/**
 * Mirrors the three SQL legs in `fetchBookingsInWindow`:
 *   1. Inner join on `booking_device_slots.slot_date` within `[slotDateFrom, slotDateTo]`
 *   2. `checked_in_at` within `[timestampStartIso, timestampEndIso)`
 *   3. `checked_in_at IS NULL` and `created_at` within `[timestampStartIso, timestampEndIso)`
 */
function matchesBoundedSqlLegs(booking: any, bounds: BookingSqlQueryBounds): boolean {
  if (!bounds.bounded) return true;

  const slots = (booking?.booking_device_slots || []).filter((slot: any) =>
    Boolean(slot?.slot_date)
  );
  const slottedHit = slots.some((slot: any) => {
    if (bounds.slotDateFrom && slot.slot_date < bounds.slotDateFrom) return false;
    if (bounds.slotDateTo && slot.slot_date > bounds.slotDateTo) return false;
    return true;
  });

  const startMs = bounds.timestampStartIso ? new Date(bounds.timestampStartIso).getTime() : null;
  const endMs = bounds.timestampEndIso ? new Date(bounds.timestampEndIso).getTime() : null;

  const checkedInMs = booking?.checked_in_at ? new Date(booking.checked_in_at).getTime() : null;
  const checkedInHit =
    checkedInMs !== null &&
    (startMs === null || checkedInMs >= startMs) &&
    (endMs === null || checkedInMs < endMs);

  const createdMs = booking?.created_at ? new Date(booking.created_at).getTime() : null;
  const createdHit =
    booking?.checked_in_at == null &&
    createdMs !== null &&
    (startMs === null || createdMs >= startMs) &&
    (endMs === null || createdMs < endMs);

  return slottedHit || checkedInHit || createdHit;
}

console.log("\nBounded booking SQL bounds");

async function runUnitChecks() {
  await check("All-Time (empty dateFrom and dateTo) returns unbounded SQL spec", () => {
    const bounds = getBookingQueryBounds({ dateFrom: "", dateTo: "", businessWindow: true });
    assert.deepEqual(bounds, {
      bounded: false,
      slotDateFrom: null,
      slotDateTo: null,
      timestampStartIso: null,
      timestampEndIso: null,
    });
  });

  await check("Today with Business Window ON extends slotDateTo by +1 day for 12 AM - 8 AM spillover", () => {
    const bounds = getBookingQueryBounds({
      dateFrom: "2026-12-06",
      dateTo: "2026-12-06",
      businessWindow: true,
    });
    assert.equal(bounds.bounded, true);
    assert.equal(bounds.slotDateFrom, "2026-12-06");
    assert.equal(bounds.slotDateTo, "2026-12-07");
    assert.equal(bounds.timestampStartIso, "2026-12-06T02:30:00.000Z"); // 08:00 IST
    assert.equal(bounds.timestampEndIso, "2026-12-07T02:30:00.000Z"); // next day 08:00 IST
  });

  await check("Today with Business Window OFF uses exact calendar day and 00:00-24:00 IST bounds", () => {
    const bounds = getBookingQueryBounds({
      dateFrom: "2026-12-06",
      dateTo: "2026-12-06",
      businessWindow: false,
    });
    assert.equal(bounds.bounded, true);
    assert.equal(bounds.slotDateFrom, "2026-12-06");
    assert.equal(bounds.slotDateTo, "2026-12-06");
    assert.equal(bounds.timestampStartIso, "2026-12-05T18:30:00.000Z"); // 00:00 IST
    assert.equal(bounds.timestampEndIso, "2026-12-06T18:30:00.000Z"); // next day 00:00 IST
  });

  await check("Future open-ended filter leaves upper SQL bounds null", () => {
    const bounds = getBookingQueryBounds({
      dateFrom: "2026-12-07",
      dateTo: "",
      businessWindow: true,
    });
    assert.equal(bounds.bounded, true);
    assert.equal(bounds.slotDateFrom, "2026-12-07");
    assert.equal(bounds.slotDateTo, null);
    assert.equal(bounds.timestampStartIso, "2026-12-07T02:30:00.000Z");
    assert.equal(bounds.timestampEndIso, null);
  });

  await check("SQL bounds capture every fabricated edge-case row accepted by isBookingInDateWindow", () => {
    const filters: BookingDateWindowFilter = {
      dateFrom: "2026-12-06",
      dateTo: "2026-12-06",
      businessWindow: true,
    };
    const bounds = getBookingQueryBounds(filters);

    const rows = [
      // Midnight spillover slot (Dec 7 02:00 IST) -> belongs to Dec 6 business window
      {
        id: "spillover-slot",
        created_at: "2026-12-01T10:00:00Z",
        checked_in_at: null,
        booking_device_slots: [{ slot_date: "2026-12-07", slot_start_time: "02:00:00" }],
      },
      // Dec 7 07:59:59 slot -> belongs to Dec 6 business window
      {
        id: "pre-8am-slot",
        created_at: "2026-12-01T10:00:00Z",
        checked_in_at: null,
        booking_device_slots: [{ slot_date: "2026-12-07", slot_start_time: "07:59:59" }],
      },
      // Dec 7 08:00:00 slot -> excluded by isBookingInDateWindow (belongs to Dec 7)
      {
        id: "next-day-8am-slot",
        created_at: "2026-12-01T10:00:00Z",
        checked_in_at: null,
        booking_device_slots: [{ slot_date: "2026-12-07", slot_start_time: "08:00:00" }],
      },
      // Slotted booking created earlier, checked in today, with slot from last week -> excluded
      {
        id: "stale-slot-checked-in-today",
        created_at: "2026-11-28T10:00:00Z",
        checked_in_at: "2026-12-06T12:00:00Z",
        booking_device_slots: [{ slot_date: "2026-11-28", slot_start_time: "18:00:00" }],
      },
      // Slotless food-only walk-in created yesterday, checked in today at 01:00 IST Dec 7
      {
        id: "slotless-checked-in-spillover",
        created_at: "2026-12-05T10:00:00Z",
        checked_in_at: "2026-12-06T19:30:00Z", // 01:00 IST Dec 7
        booking_device_slots: [],
      },
      // Slotless waiting booking created today with null checked_in_at
      {
        id: "slotless-created-only",
        created_at: "2026-12-06T10:00:00Z",
        checked_in_at: null,
        booking_device_slots: [],
      },
    ];

    for (const row of rows) {
      if (isBookingInDateWindow(row, filters)) {
        assert.equal(
          matchesBoundedSqlLegs(row, bounds),
          true,
          `Row ${row.id} accepted by isBookingInDateWindow must be returned by bounded SQL legs`
        );
      }
    }

    assert.equal(isBookingInDateWindow(rows[0], filters), true);
    assert.equal(isBookingInDateWindow(rows[1], filters), true);
    assert.equal(isBookingInDateWindow(rows[2], filters), false);
    assert.equal(isBookingInDateWindow(rows[3], filters), false);
    assert.equal(isBookingInDateWindow(rows[4], filters), true);
    assert.equal(isBookingInDateWindow(rows[5], filters), true);
  });

  await check("Property check: 500 randomized bookings across ON/OFF windows never miss an included row", () => {
    const windowCases: BookingDateWindowFilter[] = [
      { dateFrom: "2026-12-06", dateTo: "2026-12-06", businessWindow: true },
      { dateFrom: "2026-12-06", dateTo: "2026-12-06", businessWindow: false },
      { dateFrom: "2026-12-01", dateTo: "2026-12-07", businessWindow: true },
      { dateFrom: "2026-12-07", dateTo: "", businessWindow: true },
      { dateFrom: "2026-12-07", dateTo: "", businessWindow: false },
    ];

    const slotTimes = ["00:00:00", "02:15:00", "07:59:00", "08:00:00", "14:30:00", "23:45:00"];
    const baseMs = new Date("2026-12-04T00:00:00Z").getTime();

    for (let i = 0; i < 500; i++) {
      const hasSlots = i % 2 === 0;
      const dayOffset = (i * 7) % 6; // Dec 4 .. Dec 9
      const createdOffsetMs = ((i * 937_123) % (6 * 86_400_000));
      const checkedInOffsetMs = i % 3 === 0 ? null : ((i * 517_439) % (6 * 86_400_000));

      const slotDate = `2026-12-0${4 + dayOffset}`;
      const booking = {
        id: `rand-${i}`,
        created_at: new Date(baseMs + createdOffsetMs).toISOString(),
        checked_in_at:
          checkedInOffsetMs === null ? null : new Date(baseMs + checkedInOffsetMs).toISOString(),
        booking_device_slots: hasSlots
          ? [{ slot_date: slotDate, slot_start_time: slotTimes[i % slotTimes.length] }]
          : [],
      };

      for (const filters of windowCases) {
        const bounds = getBookingQueryBounds(filters);
        if (isBookingInDateWindow(booking, filters)) {
          assert.equal(
            matchesBoundedSqlLegs(booking, bounds),
            true,
            `Bounded legs missed booking ${booking.id} for ${JSON.stringify(filters)}`
          );
        }
      }
    }
  });
}

async function runLiveParityChecks() {
  if (!existsSync(".env.local")) {
    throw new Error(".env.local is missing for --live check");
  }
  for (const line of readFileSync(".env.local", "utf8").split("\n")) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (match && process.env[match[1]] === undefined) {
      process.env[match[1]] = match[2].trim().replace(/^["']|["']$/g, "");
    }
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    throw new Error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set");
  }

  const supabase = createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const SELECT =
    "id, status, payment_status, total_amount, amount_paid, created_at, checked_in_at, lock_expires_at, billed_on_actual_time, booking_device_slots(slot_date, slot_start_time)";

  const { data: allBookings, error: allErr } = await supabase
    .from("bookings")
    .select(SELECT)
    .not("status", "in", "(locked,expired,draft)")
    .order("created_at", { ascending: false });
  if (allErr) throw allErr;

  const filterPresets: Array<{ label: string; filters: BookingDateWindowFilter }> = [
    { label: "Today (BW ON)", filters: { ...getQuickFilterDateRange("today", true), businessWindow: true } },
    { label: "Today (BW OFF)", filters: { ...getQuickFilterDateRange("today", false), businessWindow: false } },
    { label: "Yesterday (BW ON)", filters: { ...getQuickFilterDateRange("yesterday", true), businessWindow: true } },
    { label: "Last 7 days (BW ON)", filters: { ...getQuickFilterDateRange("7days", true), businessWindow: true } },
    { label: "Future (BW ON)", filters: { ...getQuickFilterDateRange("future", true), businessWindow: true } },
  ];

  for (const { label, filters } of filterPresets) {
    await check(`Live Supabase parity: ${label}`, async () => {
      const expectedIds = (allBookings || [])
        .filter((b: any) => isBookingInDateWindow(b, filters))
        .map((b: any) => b.id)
        .sort();

      const bounds = getBookingQueryBounds(filters);
      let q1 = supabase
        .from("bookings")
        .select(`filter_slots:booking_device_slots!inner(slot_date), ${SELECT}`)
        .not("status", "in", "(locked,expired,draft)");
      if (bounds.slotDateFrom) q1 = q1.gte("filter_slots.slot_date", bounds.slotDateFrom);
      if (bounds.slotDateTo) q1 = q1.lte("filter_slots.slot_date", bounds.slotDateTo);

      let q2 = supabase
        .from("bookings")
        .select(SELECT)
        .not("status", "in", "(locked,expired,draft)");
      if (bounds.timestampStartIso) q2 = q2.gte("checked_in_at", bounds.timestampStartIso);
      if (bounds.timestampEndIso) q2 = q2.lt("checked_in_at", bounds.timestampEndIso);

      let q3 = supabase
        .from("bookings")
        .select(SELECT)
        .not("status", "in", "(locked,expired,draft)")
        .is("checked_in_at", null);
      if (bounds.timestampStartIso) q3 = q3.gte("created_at", bounds.timestampStartIso);
      if (bounds.timestampEndIso) q3 = q3.lt("created_at", bounds.timestampEndIso);

      const [r1, r2, r3] = await Promise.all([q1, q2, q3]);
      if (r1.error) throw r1.error;
      if (r2.error) throw r2.error;
      if (r3.error) throw r3.error;

      const r1Clean = (r1.data || []).map((row: any) => {
        const { filter_slots: _fs, ...rest } = row;
        return rest;
      });
      const boundedIds = mergeBookingRows<any>(r1Clean, r2.data, r3.data)
        .filter((b: any) => isBookingInDateWindow(b, filters))
        .map((b: any) => b.id)
        .sort();

      assert.deepEqual(boundedIds, expectedIds);
    });
  }

  await check("Live Supabase parity: attention query matches completed-booking scan", async () => {
    const expectedIds = (allBookings || [])
      .filter((b: any) => b.status === "completed" && needsAttention(b))
      .map((b: any) => b.id)
      .sort();

    const { data, error } = await supabase
      .from("bookings")
      .select(SELECT)
      .eq("status", "completed")
      .or("payment_status.neq.paid,payment_status.is.null");
    if (error) throw error;

    const sqlIds = (data || [])
      .filter((b: any) => needsAttention(b))
      .map((b: any) => b.id)
      .sort();

    assert.deepEqual(sqlIds, expectedIds);
  });
}

async function main() {
  await runUnitChecks();

  if (process.argv.includes("--live")) {
    console.log("\nLive Supabase parity");
    await runLiveParityChecks();
  }

  console.log();
  if (failures > 0) {
    console.error(`  ${failures} check(s) failed.`);
    process.exit(1);
  }
  console.log("  All checks passed.");
}

main().catch((err) => {
  console.error("\n  Unexpected error:", err.message);
  process.exit(1);
});
