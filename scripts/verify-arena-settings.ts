import assert from "node:assert/strict";
import {
  DEFAULT_ARENA_SETTINGS,
  buildUniformDailyHours,
  clockToMinutes,
  formatShopHoursLabel,
  getClosedSlotLabel,
  isRangeWithinShopHours,
  isValidHalfHourClock,
} from "../lib/settings/arenaSettings";
import { availableStartMinutes, type DeviceTypeOccupancy } from "../lib/bookings/slotAvailability";

const emptyOccupancy: DeviceTypeOccupancy = {
  totalDevices: 2,
  occupied: [],
};

// 1. Validation & label helpers
assert.equal(isValidHalfHourClock("14:00"), true);
assert.equal(isValidHalfHourClock("02:30"), true);
assert.equal(isValidHalfHourClock("14:15"), false);
assert.equal(isValidHalfHourClock("24:00"), false);

assert.equal(clockToMinutes("14:00"), 14 * 60);
assert.equal(clockToMinutes("02:00"), 2 * 60);

assert.equal(
  formatShopHoursLabel({ ...DEFAULT_ARENA_SETTINGS, bookingHoursRestricted: false }),
  "24 Hours"
);
assert.equal(
  formatShopHoursLabel({ bookingHoursRestricted: true, shopOpenTime: "14:00", shopCloseTime: "02:00" }),
  "2:00 PM – 2:00 AM"
);

// 2. Unrestricted allows all 48 half-hour slots
const unrestricted = availableStartMinutes(emptyOccupancy, 60, {
  bookingHoursRestricted: false,
  shopOpenTime: "14:00",
  shopCloseTime: "02:00",
});
assert.equal(unrestricted.length, 48);

// 3. Same-day window (10:00 -> 22:00)
const sameDay = { bookingHoursRestricted: true, shopOpenTime: "10:00", shopCloseTime: "22:00" };
assert.equal(isRangeWithinShopHours(9 * 60 + 30, 60, sameDay), false);
assert.equal(isRangeWithinShopHours(10 * 60, 60, sameDay), true);
assert.equal(isRangeWithinShopHours(21 * 60, 60, sameDay), true);
assert.equal(isRangeWithinShopHours(21 * 60 + 30, 60, sameDay), false);
assert.equal(isRangeWithinShopHours(21 * 60 + 30, 30, sameDay), true);

const sameDayStarts = availableStartMinutes(emptyOccupancy, 60, sameDay);
assert.equal(sameDayStarts[0], 10 * 60);
assert.equal(sameDayStarts[sameDayStarts.length - 1], 21 * 60);
assert.equal(sameDayStarts.length, 23);

// 4. Overnight window (14:00 -> 02:00 next morning)
const overnight = { bookingHoursRestricted: true, shopOpenTime: "14:00", shopCloseTime: "02:00" };
assert.equal(isRangeWithinShopHours(0, 60, overnight), true);
assert.equal(isRangeWithinShopHours(60, 60, overnight), true);
assert.equal(isRangeWithinShopHours(90, 60, overnight), false);
assert.equal(isRangeWithinShopHours(90, 30, overnight), true);

assert.equal(isRangeWithinShopHours(2 * 60, 30, overnight), false);
assert.equal(isRangeWithinShopHours(10 * 60, 60, overnight), false);
assert.equal(isRangeWithinShopHours(13 * 60 + 30, 60, overnight), false);

assert.equal(isRangeWithinShopHours(14 * 60, 60, overnight), true);
assert.equal(isRangeWithinShopHours(23 * 60 + 30, 150, overnight), true);
assert.equal(isRangeWithinShopHours(23 * 60 + 30, 180, overnight), false);

const overnight30Starts = availableStartMinutes(emptyOccupancy, 30, overnight);
assert.equal(overnight30Starts.length, 24);
assert.equal(overnight30Starts.includes(90), true);
assert.equal(overnight30Starts.includes(120), false);
assert.equal(overnight30Starts.includes(13 * 60 + 30), false);
assert.equal(overnight30Starts.includes(14 * 60), true);

// 5. Per-day-of-week schedule:
// 2026-12-11 is Friday, 2026-12-12 is Saturday, 2026-12-15 is Tuesday
const daily = buildUniformDailyHours("14:00", "02:00", true);
daily["5"] = { enabled: true, openTime: "14:00", closeTime: "02:00" }; // Fri
daily["6"] = { enabled: true, openTime: "11:00", closeTime: "03:00" }; // Sat
daily["2"] = { enabled: false, openTime: "14:00", closeTime: "02:00" }; // Tue closed

const perDaySettings = {
  ...DEFAULT_ARENA_SETTINGS,
  bookingHoursRestricted: true,
  dailyBookingHours: daily,
};

// Saturday 2026-12-12: 00:00..02:00 from Friday overnight, 02:00..10:30 closed, 11:00..03:00 Sun open
assert.equal(isRangeWithinShopHours(60, 60, perDaySettings, "2026-12-12"), true); // 01:00..02:00 AM
assert.equal(isRangeWithinShopHours(120, 30, perDaySettings, "2026-12-12"), false); // 02:00 AM closed
assert.equal(isRangeWithinShopHours(11 * 60, 60, perDaySettings, "2026-12-12"), true); // 11:00 AM Sat open
assert.equal(formatShopHoursLabel(perDaySettings, "2026-12-12"), "11:00 AM – 3:00 AM");
assert.equal(getClosedSlotLabel(perDaySettings, "2026-12-12"), "Shop Closed · Opens 11:00 AM");

// Tuesday 2026-12-15: Monday's 00:00..02:00 overnight tail still allowed, daytime/evening closed
assert.equal(isRangeWithinShopHours(30, 60, perDaySettings, "2026-12-15"), true); // 12:30..1:30 AM from Mon
assert.equal(isRangeWithinShopHours(15 * 60, 60, perDaySettings, "2026-12-15"), false); // 3:00 PM Tue closed
assert.equal(formatShopHoursLabel(perDaySettings, "2026-12-15"), "Closed");
assert.equal(getClosedSlotLabel(perDaySettings, "2026-12-15"), "Closed Today · Opens Wed 2:00 PM");

const satStarts = availableStartMinutes(emptyOccupancy, 30, perDaySettings, "2026-12-12");
assert.equal(satStarts.includes(90), true); // 1:30 AM
assert.equal(satStarts.includes(120), false); // 2:00 AM
assert.equal(satStarts.includes(10 * 60 + 30), false); // 10:30 AM
assert.equal(satStarts.includes(11 * 60), true); // 11:00 AM

console.log("All arena settings and shop hours checks passed!");
