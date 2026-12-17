import { arenaClockTime, arenaDate, arenaDateOffset, arenaToday } from "@/lib/utils/dates";

export const BUSINESS_DAY_START_TIME = "08:00:00";

export type QuickFilterPreset =
  | "today"
  | "yesterday"
  | "future"
  | "7days"
  | "30days"
  | "month"
  | "90days"
  | "all";

export const RESTRICTED_QUICK_FILTER_PRESETS = ["today", "yesterday", "future"] as const;
export type RestrictedQuickFilterPreset = (typeof RESTRICTED_QUICK_FILTER_PRESETS)[number];

export function isAllowedQuickFilterPreset(
  preset: string,
  restricted: boolean
): preset is QuickFilterPreset {
  if (!restricted) return true;
  return (RESTRICTED_QUICK_FILTER_PRESETS as readonly string[]).includes(preset);
}

/**
 * Earliest `YYYY-MM-DD` visible when Staff quick-filter restriction is active:
 * yesterday relative to the active business date (or calendar midnight if `businessWindow` is false).
 */
export function getRestrictedMinArenaDate(
  businessWindow: boolean,
  now: Date = new Date()
): string {
  const anchor = businessWindow ? getActiveBusinessDate(now) : arenaToday(now);
  return addDaysToArenaDate(anchor, -1);
}

/**
 * Clamps `{ dateFrom, dateTo }` so neither bound precedes Yesterday when
 * `staffRestrictQuickFilters` is enforced.
 */
export function clampDateWindowToStaffQuickFilter(
  filters: { dateFrom?: string; dateTo?: string; businessWindow?: boolean },
  now: Date = new Date()
): { dateFrom: string; dateTo: string } {
  const minDate = getRestrictedMinArenaDate(filters.businessWindow === true, now);
  const rawFrom = (filters.dateFrom || "").trim();
  const rawTo = (filters.dateTo || "").trim();

  const dateFrom = !rawFrom || rawFrom < minDate ? minDate : rawFrom;
  const dateTo = rawTo && rawTo < minDate ? minDate : rawTo;

  return {
    dateFrom,
    dateTo: dateTo && dateTo < dateFrom ? dateFrom : dateTo,
  };
}

export interface BookingDateWindowFilter {
  dateFrom?: string;
  dateTo?: string;
  businessWindow?: boolean;
}

/** Shifts a `YYYY-MM-DD` calendar string by whole days without host-timezone drift. */
export function addDaysToArenaDate(dateString: string, days: number): string {
  const [year, month, day] = dateString.split("-").map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day + days));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`;
}

/**
 * The arena's active business day (`YYYY-MM-DD`): 08:00 IST to 08:00 IST next day.
 * Before 08:00 IST, the active business day began yesterday.
 */
export function getActiveBusinessDate(now: Date = new Date()): string {
  return arenaClockTime(now) < BUSINESS_DAY_START_TIME
    ? arenaDateOffset(-1, now)
    : arenaToday(now);
}

/** Returns UTC epoch ms for `08:00:00 IST` (`02:30:00 UTC`) on `YYYY-MM-DD`. */
export function businessWindowStartUtcMs(dateString: string): number {
  const [year, month, day] = dateString.split("-").map(Number);
  return Date.UTC(year, month - 1, day, 2, 30, 0, 0);
}

/** Returns UTC epoch ms for `00:00:00 IST` on `YYYY-MM-DD`. */
export function calendarDayStartUtcMs(dateString: string): number {
  return new Date(`${dateString}T00:00:00+05:30`).getTime();
}

/** Resolves inclusive start / exclusive end UTC timestamps and label for revenue stats. */
export function getRevenueWindowBounds(filters?: BookingDateWindowFilter): {
  startMs: number | null;
  endMs: number | null;
  label: string;
} {
  const dateFrom = filters?.dateFrom || undefined;
  const dateTo = filters?.dateTo || undefined;
  const useBusinessWindow = filters?.businessWindow === true;

  if (!dateFrom && !dateTo) {
    return { startMs: null, endMs: null, label: "All time" };
  }

  if (useBusinessWindow) {
    const startMs = dateFrom ? businessWindowStartUtcMs(dateFrom) : null;
    const endMs = dateTo ? businessWindowStartUtcMs(addDaysToArenaDate(dateTo, 1)) : null;
    return {
      startMs,
      endMs,
      label: formatBusinessWindowLabel(dateFrom, dateTo) || "8 AM – 8 AM IST",
    };
  }

  const startMs = dateFrom ? calendarDayStartUtcMs(dateFrom) : null;
  const endMs = dateTo ? calendarDayStartUtcMs(addDaysToArenaDate(dateTo, 1)) : null;
  const startLabel = dateFrom
    ? shortArenaDateFormatter.format(new Date(calendarDayStartUtcMs(dateFrom)))
    : "Start";
  const endLabel = dateTo
    ? shortArenaDateFormatter.format(new Date(calendarDayStartUtcMs(dateTo)))
    : "onwards";
  const label =
    dateFrom && dateTo && dateFrom === dateTo
      ? `${startLabel} (12 AM – 12 AM IST)`
      : dateTo
        ? `${startLabel} – ${endLabel}`
        : `${startLabel} onwards`;

  return { startMs, endMs, label };
}

export interface BookingSqlQueryBounds {
  bounded: boolean;
  slotDateFrom: string | null;
  slotDateTo: string | null;
  timestampStartIso: string | null;
  timestampEndIso: string | null;
}

/**
 * Translates a date/business-window filter into SQL query bounds so server
 * actions fetch only rows that can possibly fall inside the window.
 */
export function getBookingQueryBounds(filters?: BookingDateWindowFilter): BookingSqlQueryBounds {
  const dateFrom = filters?.dateFrom || undefined;
  const dateTo = filters?.dateTo || undefined;
  if (!dateFrom && !dateTo) {
    return {
      bounded: false,
      slotDateFrom: null,
      slotDateTo: null,
      timestampStartIso: null,
      timestampEndIso: null,
    };
  }

  const useBusinessWindow = filters?.businessWindow === true;
  const slotDateFrom = dateFrom || null;
  const slotDateTo = dateTo
    ? (useBusinessWindow ? addDaysToArenaDate(dateTo, 1) : dateTo)
    : null;
  const { startMs, endMs } = getRevenueWindowBounds({
    dateFrom,
    dateTo,
    businessWindow: useBusinessWindow,
  });

  return {
    bounded: true,
    slotDateFrom,
    slotDateTo,
    timestampStartIso: startMs !== null ? new Date(startMs).toISOString() : null,
    timestampEndIso: endMs !== null ? new Date(endMs).toISOString() : null,
  };
}

function normalizeSlotClock(clock?: string | null): string {
  if (!clock) return "00:00:00";
  const trimmed = String(clock).trim();
  if (trimmed.length === 5) return `${trimmed}:00`;
  return trimmed.slice(0, 8);
}

/**
 * Resolves quick-filter date bounds in arena dates (`YYYY-MM-DD`).
 * When `businessWindow` is enabled, `today` / `yesterday` / relative presets
 * anchor to `getActiveBusinessDate(now)` instead of calendar midnight.
 */
export function getQuickFilterDateRange(
  preset: QuickFilterPreset,
  businessWindow: boolean,
  now: Date = new Date()
): { dateFrom: string; dateTo: string } {
  const anchor = businessWindow ? getActiveBusinessDate(now) : arenaToday(now);

  switch (preset) {
    case "today":
      return { dateFrom: anchor, dateTo: anchor };
    case "yesterday": {
      const yesterday = addDaysToArenaDate(anchor, -1);
      return { dateFrom: yesterday, dateTo: yesterday };
    }
    case "future":
      return { dateFrom: addDaysToArenaDate(anchor, 1), dateTo: "" };
    case "7days":
      return { dateFrom: addDaysToArenaDate(anchor, -7), dateTo: anchor };
    case "30days":
      return { dateFrom: addDaysToArenaDate(anchor, -30), dateTo: anchor };
    case "month": {
      const [year, month] = anchor.split("-").map(Number);
      const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
      const pad = (n: number) => String(n).padStart(2, "0");
      return {
        dateFrom: `${year}-${pad(month)}-01`,
        dateTo: `${year}-${pad(month)}-${pad(lastDay)}`,
      };
    }
    case "90days":
      return { dateFrom: addDaysToArenaDate(anchor, -90), dateTo: anchor };
    case "all":
      return { dateFrom: "", dateTo: "" };
  }
}

/**
 * Calendar dates a booking belongs to when `businessWindow` is off.
 * Device slots use `slot_date`; slotless bookings fall back to `checked_in_at`
 * or `created_at` in `Asia/Kolkata`.
 */
export function getBookingCalendarDates(booking: any): string[] {
  const slotDates = (booking?.booking_device_slots || [])
    .map((slot: any) => slot?.slot_date)
    .filter(Boolean);

  if (slotDates.length > 0) return slotDates;

  if (booking?.checked_in_at) return [arenaDate(new Date(booking.checked_in_at))];
  return booking?.created_at ? [arenaDate(new Date(booking.created_at))] : [];
}

/**
 * Checks whether a booking belongs to the requested date window.
 * When `businessWindow` is true, each date `D` runs `[D 08:00 IST, (D+1) 08:00 IST)`.
 */
export function isBookingInDateWindow(
  booking: any,
  filters?: BookingDateWindowFilter
): boolean {
  const dateFrom = filters?.dateFrom || undefined;
  const dateTo = filters?.dateTo || undefined;
  if (!dateFrom && !dateTo) return true;

  if (!filters?.businessWindow) {
    return getBookingCalendarDates(booking).some((date) => {
      if (dateFrom && date < dateFrom) return false;
      if (dateTo && date > dateTo) return false;
      return true;
    });
  }

  const endExclusiveDate = dateTo ? addDaysToArenaDate(dateTo, 1) : undefined;
  const slots = (booking?.booking_device_slots || []).filter((slot: any) => Boolean(slot?.slot_date));

  if (slots.length > 0) {
    return slots.some((slot: any) => {
      const slotTime = normalizeSlotClock(slot.slot_start_time);
      const afterStart =
        !dateFrom ||
        slot.slot_date > dateFrom ||
        (slot.slot_date === dateFrom && slotTime >= BUSINESS_DAY_START_TIME);
      const beforeEnd =
        !endExclusiveDate ||
        slot.slot_date < endExclusiveDate ||
        (slot.slot_date === endExclusiveDate && slotTime < BUSINESS_DAY_START_TIME);
      return afterStart && beforeEnd;
    });
  }

  const timestamp = booking?.checked_in_at || booking?.created_at;
  if (!timestamp) return false;
  const instantMs = new Date(timestamp).getTime();
  if (Number.isNaN(instantMs)) return false;

  const startMs = dateFrom ? businessWindowStartUtcMs(dateFrom) : null;
  const endMs = endExclusiveDate ? businessWindowStartUtcMs(endExclusiveDate) : null;
  return (startMs === null || instantMs >= startMs) && (endMs === null || instantMs < endMs);
}

const shortArenaDateFormatter = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "numeric",
  month: "short",
});

/** Human-readable description of the active 8 AM – 8 AM IST window. */
export function formatBusinessWindowLabel(dateFrom?: string, dateTo?: string): string | null {
  if (!dateFrom && !dateTo) return null;
  const startLabel = dateFrom
    ? `${shortArenaDateFormatter.format(new Date(businessWindowStartUtcMs(dateFrom)))}, 8:00 AM`
    : "Start";
  const endLabel = dateTo
    ? `${shortArenaDateFormatter.format(new Date(businessWindowStartUtcMs(addDaysToArenaDate(dateTo, 1))))}, 8:00 AM`
    : "onwards";
  return `${startLabel} – ${endLabel} IST`;
}
