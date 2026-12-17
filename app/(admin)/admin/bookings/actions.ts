"use server";

import { revalidatePath } from "next/cache";
import { supabaseAdmin } from "@/lib/supabase/server";
import { getWalletBalance } from "@/lib/wallet/server";
import { annotateRemovableAccessoryItems, annotateRemovableFoodItems } from "@/lib/bookings/foodItems";
import { revenueSplit } from "@/lib/payments/revenueSplit";
import {
  foodItemsToCancel,
  stockToRestore,
  type CancellableFoodItem
} from "@/lib/bookings/cancellation";
import { decideCheckout, type CheckoutDecision } from "@/lib/bookings/checkoutGuard";
import { deviceCharge, extraPlayersCharge, hourlyRateForPlayerCount, perExtraPlayerCharge } from "@/lib/payments/money";
import { isBillableBooking, settlementStatus } from "@/lib/payments/paymentStatus";
import { roundToTwo } from "@/lib/currency";
import {
  calculateSharedPlayShares,
  computeSharedPlayPrepaidAllocation,
  computeSharedPlayPrepaidAvailable,
  formatSharedPlayWalletSurplusNote,
  getSharedPlayFrames,
  getSharedPlayParticipantChargeAmount,
  getSharedPlaySessions,
  getUnresolvedLoserPayFrames,
  resolveSharedPlayOwnerParticipantId,
  supportsSplitOrLoserPayMode,
} from "@/lib/bookings/sharedPlay";
import type { BookingPlayMode } from "@/lib/types/shared-play";
import {
  clampDateWindowToStaffQuickFilter,
  getActiveBusinessDate,
  getBookingQueryBounds,
  getRevenueWindowBounds,
  isBookingInDateWindow,
} from "@/lib/bookings/businessWindow";
import { mergeBookingRows } from "@/lib/reports/revenueWindow";
import { redeemHourPassesForBooking } from "@/lib/subscriptions/redeemHourPasses";
import { isHourPackEligibleForDevice } from "@/lib/subscriptions/hourPass";
import { resolveHappyHour } from "@/lib/payments/happyHour";
import { formatDbTime } from "@/lib/utils/timeSlots";
import {
  calculateMembershipDiscount,
  resolveActiveMembership
} from "@/lib/subscriptions/discount";
import {
  resolveCheckoutTime,
  MAX_BACKDATED_START_HOURS,
  MAX_PLANNED_SESSION_HOURS,
  PROVISIONAL_SESSION_HOURS,
  formatPlayedDuration,
  priceSession,
  resolveBackdatedStart,
  resolveBackdatedStartOnDate,
  resolveCheckInTime,
  resolvePlannedSession,
  resolvePlannedSessionOnDate,
  sessionClaimWindow,
  toClockTime,
  toSlotDate
} from "@/lib/bookings/walkInSession";
import { arenaClockTime, arenaDate, arenaToday, BOOKING_WINDOW_ERROR, isBookingDateStringWithinWindow } from "@/lib/utils/dates";
import { fetchDeviceTypeOccupancy } from "@/lib/bookings/deviceTypeOccupancy";
import { MINUTES_PER_DAY, occupiedRangeFor, type DeviceTypeOccupancy } from "@/lib/bookings/slotAvailability";
import {
  computeStationFreeWindows,
  computeTypeAnyStationFreeWindows,
  type BusyMinuteRange,
  type DeviceTypeFreeSummary,
  type StationFreeSummary,
} from "@/lib/bookings/freeSlots";
import { requiresIndividualStationSelection } from "@/lib/bookings/stationSelection";
import { insertBookingWithUniqueNumber } from "@/lib/bookings/insertBooking";
import { needsAttention } from "@/lib/bookings/attention";
import {
  CUSTOMER_NAME_MIN_CHARS,
  CUSTOMER_SUGGESTION_LIMIT,
  CUSTOMER_SUGGESTION_MIN_DIGITS,
  nameQuery,
  phoneDigits,
  type CustomerSuggestion
} from "@/lib/customers/suggestions";
import { requireAdmin, requireAdminOrStaffPermission, requireStaff } from "@/lib/auth/require-admin";
import {
  countAvailableDevicesForRange,
  shiftDate,
  timeToMinutes
} from "@/lib/payments/availability";
import { getOccupancyByDevice } from "@/lib/devices/occupancy";
import { CACHE_TAGS, createCachedQuery, invalidateCacheTag } from "@/lib/cache/tags";
import { getArenaSettings, getArenaSettingsForRole } from "@/lib/settings/server";

/** Rupee tolerance for float comparisons on money. */
const MONEY_EPSILON = 0.01

/**
 * Payment status derived from the figures actually being displayed.
 *
 * These reads already recompute `total_amount` and `balance_due` from the
 * component columns rather than trusting the stored total, but they used to hand
 * back the *stored* `payment_status` alongside them - so a booking that was paid
 * online and later had food added showed a positive balance next to a green
 * "Paid" badge, because nothing had rewritten the status column. Deriving it
 * from the same numbers keeps the badge and the balance telling one story.
 *
 * `refunded` and `failed` are passed through untouched: neither is recoverable
 * from amounts, and both are terminal.
 */
function derivePaymentStatus(
  correctTotal: number,
  amountPaid: number,
  storedStatus: string | null | undefined,
  /**
   * A walk-in session that has not been checked out yet. Its total is zero
   * because the bill has not been worked out, not because there is nothing to
   * pay - and "nothing to collect" below would otherwise stamp it Paid the moment
   * it was created, which is the one thing it certainly is not.
   */
  awaitingBill = false,
  /** A zero charge on an actual-time session still needs an explicit payment. */
  zeroTotalRequiresExplicitPayment = false
): string {
  if (storedStatus === "refunded" || storedStatus === "failed") {
    return storedStatus;
  }

  if (awaitingBill) return amountPaid > MONEY_EPSILON ? "partial" : "pending";

  // A free booking is settled, but a zero-cost walk-in is not a payment event.
  // Keep it pending until staff explicitly records settlement.
  if (correctTotal <= MONEY_EPSILON) {
    return zeroTotalRequiresExplicitPayment && storedStatus !== "paid" ? "pending" : "paid";
  }

  if (amountPaid >= correctTotal - MONEY_EPSILON) return "paid";
  if (amountPaid > MONEY_EPSILON) return "partial";

  return "pending";
}

export interface BookingFilters {
  status?: string;
  dateFrom?: string;
  dateTo?: string;
  businessWindow?: boolean;
  searchQuery?: string;
  deviceType?: string;
}

export interface TimelineBooking {
  id: string;
  booking_number: string;
  customer_name: string;
  customer_phone: string;
  device_type: string;
  device_station_number: string;
  device_id: string;
  slot_start_time: string;
  slot_end_time: string;
  slot_date: string;
  status: string;
  total_amount: number;
}

/**
 * The columns every booking list needs.
 *
 * Shared so the attention list and the main list return the same shape - the
 * badges and the detail panel read the same fields either way, and a column
 * added for one list cannot go missing from the other.
 */
const BOOKING_LIST_SELECT = `
        id,
        customer_id,
        customer:customers(photo_url),
        booking_number,
        booking_source,
        customer_name,
        customer_phone,
        customer_email,
        customer_dob,
        total_amount,
        amount_paid,
        cash_amount,
        card_amount,
        upi_amount,
        wallet_amount,
        online_amount,
        razorpay_payment_id,
        device_subtotal,
        food_subtotal,
        accessories_subtotal,
        subscription_discount,
        promo_discount,
        happy_hour_discount,
        hour_pass_discount,
        manual_discount,
        status,
        payment_status,
        created_at,
        checked_in_at,
        completed_at,
        lock_expires_at,
        billed_on_actual_time,
        shared_play_enabled,
        play_mode,
        shared_play_online_credit_participant_id,
        shared_play_prepaid_surplus_credited,
        walk_in_device_type_id,
        walk_in_preferred_device_id,
        walk_in_pending_start_time,
        walk_in_pending_end_time,
        walk_in_planned_end,
        walk_in_device_type_name,
        walk_in_player_count,
        booking_device_slots(
          id,
          slot_date,
          slot_start_time,
          slot_end_time,
          device_id,
          device_type,
          device_station_number,
          devices(device_type:device_types(id, name)),
          duration_hours,
          hourly_rate,
          slot_total,
          player_count,
          included_players,
          extra_player_charge,
          extra_players_total
        ),
        booking_food_items(
          id,
          participant_id,
          item_name,
          quantity,
          unit_price,
          line_total,
          status
        ),
        booking_accessory_items(
          id,
          accessory_id,
          participant_id,
          player_name,
          item_name,
          item_category,
          quantity,
          unit_price,
          line_total
        )
      `;

/**
 * Recomputes a booking's total and balance from its parts.
 *
 * The stored `total_amount` is not trusted: discounts and food are written by
 * several different paths, and a stale total shown next to a live balance is how
 * a customer gets asked for the wrong money. Shared so every list prices a
 * booking the same way - the attention list in particular decides whether
 * something is unpaid from this, and it must agree with the figure on screen.
 */
function withComputedTotals(booking: any) {
  const deviceSubtotal = Number(booking.device_subtotal || 0);
  const foodSubtotal = Number(booking.food_subtotal || 0);
  const accessoriesSubtotal = Number(booking.accessories_subtotal || 0);
  const subscriptionDiscount = Number(booking.subscription_discount || 0);
  const promoDiscount = Number(booking.promo_discount || 0);
  const happyHourDiscount = Number(booking.happy_hour_discount || 0);
  const hourPassDiscount = Number(booking.hour_pass_discount || 0);
  const manualDiscount = Number(booking.manual_discount || 0);
  const amountPaid = Number(booking.amount_paid || 0);

  const correctTotal = roundToTwo(
    deviceSubtotal + foodSubtotal + accessoriesSubtotal - subscriptionDiscount - promoDiscount - happyHourDiscount - hourPassDiscount - manualDiscount
  );
  const balanceDue = roundToTwo(correctTotal - amountPaid);

  return {
    ...booking,
    total_amount: correctTotal,
    balance_due: balanceDue,
    payment_status: derivePaymentStatus(
      correctTotal,
      amountPaid,
      booking.payment_status,
      booking.billed_on_actual_time === true && !booking.completed_at,
      booking.billed_on_actual_time === true
    )
  };
}

/** Fetches play periods only for the shared-play bookings in the current list. */
async function attachSharedPlayPeriods(bookings: any[]) {
  const sharedBookingIds = bookings
    .filter((booking) => booking.shared_play_enabled)
    .map((booking) => booking.id);
  if (sharedBookingIds.length === 0) return bookings;

  const { data: participants, error } = await supabaseAdmin
    .from("shared_play_participants")
    .select("id, booking_id, name, customer_id, prepaid_credit_applied, customer:customers(id, name, phone, email, photo_url), shared_play_periods(id, started_at, ended_at, hourly_rate, extra_player_rate, included_players, frame_result)")
    .in("booking_id", sharedBookingIds);
  if (error) throw error;

  const participantsByBooking = new Map<string, any[]>();
  for (const participant of participants || []) {
    const current = participantsByBooking.get(participant.booking_id) || [];
    current.push(participant);
    participantsByBooking.set(participant.booking_id, current);
  }

  return bookings.map((booking) => ({
    ...booking,
    shared_play_participants: participantsByBooking.get(booking.id) || []
  }));
}

function applyCommonBookingFilters(query: any, filters?: BookingFilters) {
  let next = query;
  if (filters?.status && filters.status !== "all") {
    next = next.eq("status", filters.status);
  } else {
    // A customer part-way through the slot picker holds a real `locked` booking
    // row with no name, no phone and no money on it, and an abandoned one lands
    // in `expired`. Neither is a booking any member of staff can act on, so they
    // stay out of the list unless somebody asks for that status by name.
    next = next.not("status", "in", "(locked,expired,draft)");
  }

  if (filters?.searchQuery) {
    next = next.or(
      `customer_name.ilike.%${filters.searchQuery}%,customer_phone.ilike.%${filters.searchQuery}%,booking_number.ilike.%${filters.searchQuery}%`
    );
  }

  return next;
}

async function fetchBookingsInWindow(selectClause: string, filters?: BookingFilters) {
  const bounds = getBookingQueryBounds(filters);

  if (!bounds.bounded) {
    const { data, error } = await applyCommonBookingFilters(
      supabaseAdmin
        .from("bookings")
        .select(selectClause)
        .order("created_at", { ascending: false }),
      filters
    );
    if (error) throw error;
    return data || [];
  }

  let slottedQuery = applyCommonBookingFilters(
    supabaseAdmin
      .from("bookings")
      .select(`filter_slots:booking_device_slots!inner(slot_date), ${selectClause}`),
    filters
  );
  if (bounds.slotDateFrom) {
    slottedQuery = slottedQuery.gte("filter_slots.slot_date", bounds.slotDateFrom);
  }
  if (bounds.slotDateTo) {
    slottedQuery = slottedQuery.lte("filter_slots.slot_date", bounds.slotDateTo);
  }

  let checkedInQuery = applyCommonBookingFilters(
    supabaseAdmin.from("bookings").select(selectClause),
    filters
  );
  if (bounds.timestampStartIso) {
    checkedInQuery = checkedInQuery.gte("checked_in_at", bounds.timestampStartIso);
  }
  if (bounds.timestampEndIso) {
    checkedInQuery = checkedInQuery.lt("checked_in_at", bounds.timestampEndIso);
  }

  let createdQuery = applyCommonBookingFilters(
    supabaseAdmin.from("bookings").select(selectClause).is("checked_in_at", null),
    filters
  );
  if (bounds.timestampStartIso) {
    createdQuery = createdQuery.gte("created_at", bounds.timestampStartIso);
  }
  if (bounds.timestampEndIso) {
    createdQuery = createdQuery.lt("created_at", bounds.timestampEndIso);
  }

  const [slottedRes, checkedInRes, createdRes] = await Promise.all([
    slottedQuery,
    checkedInQuery,
    createdQuery,
  ]);
  if (slottedRes.error) throw slottedRes.error;
  if (checkedInRes.error) throw checkedInRes.error;
  if (createdRes.error) throw createdRes.error;

  const slottedRows = (slottedRes.data || []).map((row: any) => {
    const { filter_slots: _filterSlots, ...rest } = row;
    return rest;
  });

  const merged = mergeBookingRows<any>(slottedRows, checkedInRes.data, createdRes.data).sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );

  return merged.filter((booking: any) => isBookingInDateWindow(booking, filters));
}

async function queryAttentionBookings() {
  const { data, error } = await supabaseAdmin
    .from("bookings")
    .select(BOOKING_LIST_SELECT)
    .eq("status", "completed")
    .or("payment_status.neq.paid,payment_status.is.null")
    .order("created_at", { ascending: false });

  if (error) throw error;

  // Totals first: whether a booking counts as unpaid is decided from the
  // recomputed balance, not the stored one.
  const bookingsWithPlayPeriods = await attachSharedPlayPeriods(data || []);
  const priced = bookingsWithPlayPeriods.map(withComputedTotals);
  return priced.filter((booking: any) => needsAttention(booking));
}

export async function getAllBookings(filters?: BookingFilters) {
  const actor = await requireStaff();

  try {
    const roleSettings = await getArenaSettingsForRole(actor.role);
    const effectiveFilters: BookingFilters | undefined =
      roleSettings.staffRestrictQuickFilters
        ? {
            ...filters,
            ...clampDateWindowToStaffQuickFilter({
              dateFrom: filters?.dateFrom,
              dateTo: filters?.dateTo,
              businessWindow: filters?.businessWindow,
            }),
          }
        : filters;

    const inRange = await fetchBookingsInWindow(BOOKING_LIST_SELECT, effectiveFilters);
    const bookingsWithPlayPeriods = await attachSharedPlayPeriods(inRange);
    const bookingsWithBalance = bookingsWithPlayPeriods.map(withComputedTotals);

    return { success: true, bookings: bookingsWithBalance };
  } catch (err: any) {
    console.error("Get bookings error:", err);
    return { success: false, error: err.message, bookings: [] };
  }
}

/**
 * Checked-out bookings that still need follow-up, such as an unpaid balance.
 *
 * Deliberately ignores the page's date range so outstanding checkouts remain
 * visible until settled, even when the session happened on an earlier day.
 */
export async function getAttentionBookings() {
  await requireStaff();

  try {
    const flagged = await queryAttentionBookings();
    return { success: true, bookings: flagged };
  } catch (err: any) {
    console.error("Get attention bookings error:", err);
    return { success: false, error: err.message, bookings: [] };
  }
}

/**
 * Single round-trip overview for the Bookings screen: bounded window rows,
 * status/revenue stats for that window, and outstanding attention items.
 */
export async function getBookingsOverview(
  filters?: Pick<BookingFilters, "dateFrom" | "dateTo" | "businessWindow" | "searchQuery">
) {
  const actor = await requireStaff();

  try {
    const roleSettings = await getArenaSettingsForRole(actor.role);
    const clampedRange = roleSettings.staffRestrictQuickFilters
      ? clampDateWindowToStaffQuickFilter({
          dateFrom: filters?.dateFrom,
          dateTo: filters?.dateTo,
          businessWindow: filters?.businessWindow,
        })
      : null;

    const windowFilters: BookingFilters = {
      dateFrom: clampedRange ? clampedRange.dateFrom : filters?.dateFrom,
      dateTo: clampedRange ? clampedRange.dateTo : filters?.dateTo,
      businessWindow: filters?.businessWindow,
      searchQuery: filters?.searchQuery,
      status: "all",
    };

    const [windowRows, stats, attentionBookings] = await Promise.all([
      fetchBookingsInWindow(BOOKING_LIST_SELECT, windowFilters).then(async (rows) => {
        const withPeriods = await attachSharedPlayPeriods(rows);
        return withPeriods.map(withComputedTotals);
      }),
      null as any,
      queryAttentionBookings(),
    ]);
    void stats;

    const computedStats = await computeBookingStatsFromRows(windowRows, windowFilters);
    return {
      success: true,
      bookings: windowRows,
      stats: computedStats,
      attentionBookings,
    };
  } catch (err: any) {
    console.error("Get bookings overview error:", err);
    return { success: false, error: err.message, bookings: [], stats: null, attentionBookings: [] };
  }
}

export async function getBookingDetails(bookingId: string) {
  await requireStaff();

  try {
    const { data, error } = await supabaseAdmin
      .from("bookings")
      .select(`
        *,
        customer:customers(id, name, phone, email, date_of_birth, photo_url),
        booking_device_slots(
          id,
          device_id,
          slot_date,
          slot_start_time,
          slot_end_time,
          device_type,
          device_station_number,
          duration_hours,
          hourly_rate,
          slot_total,
          player_count,
          included_players,
          extra_player_charge,
          extra_players_total,
          devices(
            id,
            station_number,
            status,
            specs,
            image_url,
            device_type:device_types(
              id,
              name,
              display_name
            )
          )
        ),
        booking_food_items(
          id,
          participant_id,
          menu_item_id,
          item_name,
          item_category,
          quantity,
          unit_price,
          line_total,
          status,
          created_at
        ),
        booking_accessory_items(
          id,
          accessory_id,
          participant_id,
          player_name,
          item_name,
          item_category,
          quantity,
          unit_price,
          line_total,
          created_at
        )
      `)
      .eq("id", bookingId)
      .single();

    if (error) throw error;

    let latestSharedPlayChange: { id: string; action_label: string; created_at: string } | null = null;
    let sharedPlayPrepaidAvailable = 0;
    if (data.shared_play_enabled || data.status === "checked_in") {
      const { data: participants, error: participantError } = await supabaseAdmin
        .from("shared_play_participants")
        .select("id, name, customer_id, customer:customers(id, name, phone, email, date_of_birth, photo_url), billed_amount, charge_amount, prepaid_credit_applied, checked_out_at, settled_amount, wallet_amount, manual_discount_amount, shared_play_periods(id, started_at, ended_at, amount, hourly_rate, extra_player_rate, included_players, frame_result)")
        .eq("booking_id", bookingId)
        .order("created_at", { ascending: true });
      if (participantError) throw participantError;
      data.shared_play_participants = participants || [];
      if (data.shared_play_enabled) {
        const { data: paymentEvents, error: paymentEventsError } = await supabaseAdmin
          .from("shared_play_payment_events")
          .select("paid_amount")
          .eq("booking_id", bookingId);
        if (paymentEventsError) throw paymentEventsError;
        const settledEventsTotal = (paymentEvents || []).reduce(
          (sum: number, row: any) => sum + Number(row.paid_amount || 0),
          0
        );
        const prepaidAllocatedTotal = (participants || []).reduce(
          (sum: number, row: any) => sum + Number(row.prepaid_credit_applied || 0),
          0
        );
        sharedPlayPrepaidAvailable = computeSharedPlayPrepaidAvailable({
          bookingAmountPaid: data.amount_paid,
          settledPaymentEventsTotal: settledEventsTotal,
          prepaidAllocatedTotal,
        });
      }
      if (data.status === "checked_in" && (data.billed_on_actual_time === true || data.shared_play_enabled === true)) {
        const { data: latestChange, error: historyError } = await supabaseAdmin
          .from("shared_play_change_history")
          .select("id, action_label, created_at")
          .eq("booking_id", bookingId)
          .is("undone_at", null)
          .not("after_periods", "is", null)
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (historyError) throw historyError;
        latestSharedPlayChange = latestChange;
        if (!latestSharedPlayChange) {
          const periods = (participants || []).flatMap((participant: any) => participant.shared_play_periods || []);
          const boundaries = new Map<number, { started: number; ended: number }>();
          for (const period of periods) {
            const startedAt = new Date(period.started_at).getTime();
            const started = boundaries.get(startedAt) || { started: 0, ended: 0 };
            started.started += 1;
            boundaries.set(startedAt, started);
            if (period.ended_at) {
              const endedAt = new Date(period.ended_at).getTime();
              const ended = boundaries.get(endedAt) || { started: 0, ended: 0 };
              ended.ended += 1;
              boundaries.set(endedAt, ended);
            }
          }
          const latestBoundary = [...boundaries.keys()].sort((a, b) => b - a)[0];
          const latest = latestBoundary == null ? null : boundaries.get(latestBoundary);
          if (latest && ((latest.started > 0) !== (latest.ended > 0))) {
            const isInitialPeriod = latest.started > 0 && latest.ended === 0 &&
              latestBoundary === new Date(data.checked_in_at).getTime() &&
              periods.every((period: any) => !period.ended_at);
            if (!isInitialPeriod) {
              latestSharedPlayChange = {
                id: "legacy-period-boundary",
                action_label: latest.started > 0 ? "Sit in" : "Sit out",
                created_at: new Date(latestBoundary).toISOString(),
              };
            }
          }
        }
      }
    } else {
      data.shared_play_participants = [];
    }

    // Also fetch line items to check what's unpaid
    const { data: lineItems, error: lineItemsError } = await supabaseAdmin
      .from("booking_line_items")
      .select("*")
      .eq("booking_id", bookingId)
      .order("display_order", { ascending: true });

    if (lineItemsError) {
      console.warn("Failed to fetch line items:", lineItemsError);
    }

    // Calculate unpaid items
    const unpaidItems = lineItems?.filter((item: any) => !item.is_paid) || [];

    // Calculate correct total_amount (don't trust stored value)
    const deviceSubtotal = Number(data.device_subtotal || 0);
    const foodSubtotal = Number(data.food_subtotal || 0);
    const accessoriesSubtotal = Number(data.accessories_subtotal || 0);
    const subscriptionDiscount = Number(data.subscription_discount || 0);
    const promoDiscount = Number(data.promo_discount || 0);
    const happyHourDiscount = Number(data.happy_hour_discount || 0);
    const hourPassDiscount = Number(data.hour_pass_discount || 0);
    const manualDiscount = Number(data.manual_discount || 0);
    const amountPaid = Number(data.amount_paid || 0);

    const correctTotal = roundToTwo(
      deviceSubtotal + foodSubtotal + accessoriesSubtotal - subscriptionDiscount - promoDiscount - happyHourDiscount - hourPassDiscount - manualDiscount
    );
    const balanceDue = roundToTwo(correctTotal - amountPaid);

    return {
      success: true,
      booking: {
        ...data,
        latest_shared_play_change: latestSharedPlayChange,
        shared_play_prepaid_available: sharedPlayPrepaidAvailable,
        total_amount: correctTotal, // Override with calculated value
        // Flags the food/accessories an admin added and nobody has paid for yet, which is
        // the only items the UI may offer to remove.
        booking_food_items: annotateRemovableFoodItems(data.booking_food_items, lineItems || []),
        booking_accessory_items: annotateRemovableAccessoryItems(data.booking_accessory_items, lineItems || []),
        line_items: lineItems || [],
        unpaid_items: unpaidItems,
        balance_due: balanceDue,
        payment_status: derivePaymentStatus(
          correctTotal,
          amountPaid,
          data.payment_status,
          data.billed_on_actual_time === true && !data.completed_at,
          data.billed_on_actual_time === true
        )
      }
    };
  } catch (err: any) {
    console.error("Get booking details error:", err);
    return { success: false, error: err.message, booking: null };
  }
}

export async function updateBookingStatus(bookingId: string, newStatus: string) {
  await requireStaff();

  try {
    const { data, error } = await supabaseAdmin
      .from("bookings")
      .update({
        status: newStatus,
        updated_at: new Date().toISOString()
      })
      .eq("id", bookingId)
      .select()
      .single();

    if (error) throw error;

    return { success: true, booking: data };
  } catch (err: any) {
    console.error("Update booking status error:", err);
    return { success: false, error: err.message };
  }
}

export async function checkInBooking(
  bookingId: string,
  startedAtInput?: { date: string; clock: string } | null
) {
  await requireStaff();

  try {
    const now = new Date().toISOString();
    let checkedInAt = now;
    if (startedAtInput?.clock) {
      const resolved = resolveCheckInTime({
        date: startedAtInput.date,
        clock: startedAtInput.clock,
        allowFuture: true,
      });
      if (!resolved.ok) return { success: false, error: resolved.error };
      checkedInAt = resolved.checkedInAt;
    }

    // A walk-in session has no station until check-in claims one, so it must go
    // through checkInWalkInSession. Flipping the status here would start a clock
    // on a customer sitting at no machine at all.
    const { data: subject, error: subjectError } = await supabaseAdmin
      .from("bookings")
      .select("status, billed_on_actual_time")
      .eq("id", bookingId)
      .maybeSingle();

    if (subjectError) throw subjectError;
    if (!subject) return { success: false, error: "Booking not found." };
    if (subject.billed_on_actual_time) {
      return {
        success: false,
        error: "This is an open-ended walk-in session. Use Check In on the session instead."
      };
    }
    if (subject.status === "checked_in") {
      return { success: false, error: "This customer is already checked in." };
    }
    if (subject.status !== "confirmed") {
      return {
        success: false,
        error: `A ${String(subject.status).replace(/_/g, " ")} booking cannot be checked in.`
      };
    }

    const { data, error } = await supabaseAdmin
      .from("bookings")
      .update({
        status: "checked_in",
        checked_in_at: checkedInAt,
        updated_at: now
      })
      .eq("id", bookingId)
      .eq("status", "confirmed")
      .select()
      .maybeSingle();

    if (error) throw error;
    if (!data) {
      return { success: false, error: "This booking changed while you were working on it. Refresh and try again." };
    }

    return { success: true, booking: data, checkedInAt };
  } catch (err: any) {
    console.error("Check-in booking error:", err);
    return { success: false, error: err.message };
  }
}

/** Medium Snooker is selected by type for customers; staff choose a table at check-in. */
export async function getBookingStationOptions(bookingId: string) {
  await requireStaff();

  try {
    const { data: booking, error: bookingError } = await supabaseAdmin
      .from("bookings")
      .select("billed_on_actual_time, walk_in_device_type_id, walk_in_preferred_device_id")
      .eq("id", bookingId)
      .maybeSingle();
    if (bookingError) throw bookingError;
    if (!booking) return { success: false as const, error: "Booking not found." };

    let deviceTypeId = booking.walk_in_device_type_id as string | null;
    let currentDeviceId: string | null = booking.walk_in_preferred_device_id ?? null;

    if (!booking.billed_on_actual_time) {
      const { data: slot, error: slotError } = await supabaseAdmin
        .from("booking_device_slots")
        .select("device_id")
        .eq("booking_id", bookingId)
        .order("created_at", { ascending: true })
        .limit(1)
        .maybeSingle();
      if (slotError) throw slotError;
      if (!slot) return { success: true as const, requiresStationSelection: false as const, stations: [], currentDeviceId: null };
      currentDeviceId = slot.device_id;

      const { data: device, error: deviceError } = await supabaseAdmin
        .from("devices")
        .select("device_type_id")
        .eq("id", slot.device_id)
        .maybeSingle();
      if (deviceError) throw deviceError;
      deviceTypeId = device?.device_type_id ?? null;
    }

    if (!deviceTypeId) return { success: true as const, requiresStationSelection: false as const, stations: [], currentDeviceId };

    const { data: deviceType, error: typeError } = await supabaseAdmin
      .from("device_types")
      .select("name")
      .eq("id", deviceTypeId)
      .maybeSingle();
    if (typeError) throw typeError;
    if (!requiresIndividualStationSelection(deviceType?.name)) {
      return { success: true as const, requiresStationSelection: false as const, deviceTypeName: deviceType?.name || null, stations: [], currentDeviceId };
    }

    const { data: stations, error: stationsError } = await supabaseAdmin
      .from("devices")
      .select("id, station_number")
      .eq("device_type_id", deviceTypeId)
      .eq("status", "available")
      .order("station_number", { ascending: true });
    if (stationsError) throw stationsError;

    return {
      success: true as const,
      requiresStationSelection: true as const,
      deviceTypeName: deviceType?.name || null,
      stations: stations || [],
      currentDeviceId,
      preferredDeviceId: booking.walk_in_preferred_device_id ?? null,
    };
  } catch (err: any) {
    console.error("Get booking station options error:", err);
    return { success: false as const, error: err.message || "Could not load stations." };
  }
}

/** Check in a fixed Medium Snooker or PS5 booking after atomically assigning its physical station. */
export async function checkInBookingOnStation(
  bookingId: string,
  deviceId: string,
  startedAtInput?: { date: string; clock: string } | null
) {
  await requireStaff();

  try {
    if (!deviceId) return { success: false as const, error: "Choose a station." };
    let checkedInAt: string | null = null;
    if (startedAtInput?.clock) {
      const resolved = resolveCheckInTime({
        date: startedAtInput.date,
        clock: startedAtInput.clock,
        allowFuture: true,
      });
      if (!resolved.ok) return { success: false as const, error: resolved.error };
      checkedInAt = resolved.checkedInAt;
    }

    const { data, error } = await supabaseAdmin.rpc("checkin_booking_on_medium_station_v1", {
      p_booking_id: bookingId,
      p_device_id: deviceId,
      p_checked_in_at: checkedInAt,
    });
    if (error) throw error;
    const result = Array.isArray(data) ? data[0] : data;
    if (!result) return { success: false as const, error: "This booking changed before check-in. Refresh and try again." };
    return {
      success: true as const,
      stationNumber: result.station_number as string,
      checkedInAt: checkedInAt || new Date().toISOString(),
    };
  } catch (err: any) {
    console.error("Check in station booking error:", err);
    const message = String(err?.message || "Could not check in this booking.");
    return {
      success: false as const,
      error: message.includes("already booked") || message.includes("already in use")
        ? "That station is already booked for this time. Choose another station."
        : message,
    };
  }
}

/** Stations staff may select on the admin booking space, grouped by device type. */
export async function getStationOptionsForTypes(deviceTypeIds: string[]) {
  await requireStaff();
  const uniqueIds = Array.from(new Set(deviceTypeIds.filter(Boolean)));
  if (uniqueIds.length === 0) {
    return { success: true as const, stationsByType: {} as Record<string, Array<{ id: string; station_number: string; isOccupied: boolean }>> };
  }

  try {
    const [{ data: stations, error }, occupancy] = await Promise.all([
      supabaseAdmin
        .from("devices")
        .select("id, device_type_id, station_number")
        .in("device_type_id", uniqueIds)
        .eq("status", "available")
        .order("station_number", { ascending: true }),
      getOccupancyByDevice()
    ]);
    if (error) throw error;

    const stationsByType: Record<string, Array<{ id: string; station_number: string; isOccupied: boolean }>> = {};
    for (const id of uniqueIds) stationsByType[id] = [];

    for (const station of (stations || []) as Array<{ id: string; device_type_id: string | null; station_number: string | null }>) {
      if (!station.device_type_id) continue;
      if (!stationsByType[station.device_type_id]) stationsByType[station.device_type_id] = [];
      stationsByType[station.device_type_id].push({
        id: station.id,
        station_number: station.station_number || "",
        isOccupied: occupancy.has(station.id)
      });
    }

    return { success: true as const, stationsByType };
  } catch (err: any) {
    console.error("Get station options for types error:", err);
    return {
      success: false as const,
      error: err.message || "Could not load device stations.",
      stationsByType: {} as Record<string, Array<{ id: string; station_number: string; isOccupied: boolean }>>
    };
  }
}

/** Slot occupancy for admin advance bookings, optionally scoped to one station. */
export async function getAdminSlotOccupancy(
  dateString: string,
  deviceTypeId: string,
  deviceId?: string | null
): Promise<
  | { success: true; occupancy: DeviceTypeOccupancy }
  | { success: false; error: string }
> {
  await requireStaff();

  try {
    if (!isBookingDateStringWithinWindow(dateString)) {
      return { success: false, error: BOOKING_WINDOW_ERROR };
    }
    return {
      success: true,
      occupancy: await fetchDeviceTypeOccupancy(deviceTypeId, dateString, null, deviceId || null)
    };
  } catch (err: any) {
    console.error("Admin slot occupancy error:", err);
    return { success: false, error: err?.message || "Could not load availability" };
  }
}

/**
 * Call off a booking nobody has turned up for.
 *
 * Deliberately the narrowest of the status changes: only a `confirmed` booking
 * with an empty `checked_in_at` can be cancelled. Once somebody is at a station
 * the session is a thing that happened - it has a start time, it may have food
 * on it, and it is owed for - so the way out of it is checkout, not cancellation.
 * A `completed` booking is the same story with the ending already written.
 *
 * The slot row is left where it is. Availability only counts
 * `locked`/`confirmed`/`checked_in` bookings, so the station is free the moment
 * the status flips, and `assign_device_slot` clears the leftover row itself
 * when the next booking claims that exact station and time.
 *
 * Food is the part that does not look after itself. Every path that adds food
 * to a booking takes the stock as it does so, so a booking called off before
 * anybody sat down is holding items nothing will be made from: the rows are
 * marked `cancelled` and the counts go back on the shelf.
 */
export async function cancelBooking(bookingId: string, reason?: string) {
  await requireStaff();

  try {
    const now = new Date().toISOString();

    const { data: subject, error: subjectError } = await supabaseAdmin
      .from("bookings")
      .select("status, checked_in_at, completed_at, booking_number, amount_paid, notes")
      .eq("id", bookingId)
      .maybeSingle();

    if (subjectError) throw subjectError;
    if (!subject) return { success: false, error: "Booking not found." };

    if (subject.status === "cancelled") {
      return { success: false, error: "This booking is already cancelled." };
    }
    // Checked in is tested on the timestamp as well as the status: a session
    // checked out into `completed` still carries the time somebody played.
    if (subject.status === "checked_in" || subject.checked_in_at) {
      return {
        success: false,
        error: "This customer has already checked in. Check them out instead of cancelling."
      };
    }
    if (subject.status === "completed" || subject.completed_at) {
      return { success: false, error: "A completed booking cannot be cancelled." };
    }
    if (subject.status !== "confirmed") {
      return {
        success: false,
        error: `A ${String(subject.status).replace(/_/g, " ")} booking cannot be cancelled.`
      };
    }

    // Why it was called off is the one thing the row cannot be asked later, so
    // it goes on the booking rather than nowhere.
    const trimmedReason = reason?.trim();
    const notes = trimmedReason
      ? [subject.notes, `Cancelled: ${trimmedReason}`].filter(Boolean).join("\n")
      : subject.notes;

    // The status is re-tested in the update so two people cancelling and
    // checking in at the same moment cannot both win.
    const { data, error } = await supabaseAdmin
      .from("bookings")
      .update({
        status: "cancelled",
        notes,
        updated_at: now
      })
      .eq("id", bookingId)
      .eq("status", "confirmed")
      .is("checked_in_at", null)
      .is("completed_at", null)
      .select("id, booking_number, amount_paid")
      .maybeSingle();

    if (error) throw error;
    if (!data) {
      return {
        success: false,
        error: "This booking changed while you were working on it. Refresh and try again."
      };
    }

    // Food comes back after the status has flipped, not before: if this fails
    // the booking is still cancelled and the stock is merely wrong, which is a
    // count somebody can correct - the other order round would leave a booking
    // live with its food already credited back.
    const { data: foodRows, error: foodError } = await supabaseAdmin
      .from("booking_food_items")
      .select("id, menu_item_id, quantity, status")
      .eq("booking_id", bookingId);

    if (foodError) {
      console.error("Could not read food items while cancelling:", foodError);
    }

    const foodItems = (foodRows || []) as CancellableFoodItem[];
    const idsToCancel = foodItemsToCancel(foodItems);
    let restoredItems = 0;

    if (idsToCancel.length > 0) {
      const { error: markError } = await supabaseAdmin
        .from("booking_food_items")
        .update({ status: "cancelled" })
        .in("id", idsToCancel);

      if (markError) {
        console.error("Could not mark food items cancelled:", markError);
      }

      for (const { menuItemId, quantity } of stockToRestore(foodItems)) {
        const { error: stockError } = await supabaseAdmin.rpc("increment_menu_item_quantity", {
          item_id: menuItemId,
          increment_by: quantity
        });

        // Logged rather than thrown, the same way removeFoodItemFromBooking
        // treats it: the cancellation has happened and cannot be undone here.
        if (stockError) {
          console.error("Failed to restore menu item stock on cancellation:", stockError);
        } else {
          restoredItems += quantity;
        }
      }
      invalidateCacheTag(CACHE_TAGS.menuItems);
    }

    return {
      success: true,
      booking: data,
      bookingNumber: data.booking_number as string,
      // Cancelled bookings are excluded from every revenue report, so anything
      // already collected has to be refunded by hand - the caller says so.
      amountPaid: Number(data.amount_paid || 0),
      /** Food portions put back on the shelf, for the message staff read. */
      restoredItems
    };
  } catch (err: any) {
    console.error("Cancel booking error:", err);
    return { success: false, error: err.message };
  }
}

/** Permanently remove a booking. Allowed for admins, or staff when enabled in settings. */
export async function deleteBooking(bookingId: string) {
  await requireAdminOrStaffPermission("staffDeleteBookings");

  try {
    const { data, error } = await supabaseAdmin
      .from("bookings")
      .delete()
      .eq("id", bookingId)
      .select("id, booking_number")
      .maybeSingle();

    if (error) throw error;
    if (!data) {
      const { data: existing, error: lookupError } = await supabaseAdmin
        .from("bookings")
        .select("id")
        .eq("id", bookingId)
        .maybeSingle();
      if (lookupError) throw lookupError;
      return existing
        ? { success: false, error: "Could not delete booking. Refresh and try again." }
        : { success: false, error: "Booking not found." };
    }

    revalidatePath("/admin/bookings");
    return { success: true, bookingNumber: data.booking_number as string };
  } catch (err: any) {
    console.error("Delete booking error:", err);
    return { success: false, error: err.message || "Could not delete booking." };
  }
}

/**
 * Record that the money taken on a cancelled booking has been handed back.
 *
 * The refund itself happens off-screen - cash out of the till, or a reversal
 * through the payment provider - so this does not move any money. It records
 * that somebody did, which is what clears the "Refund due" flag from the row
 * and stops the next person doing it again.
 *
 * `amount_paid` is deliberately left where it is. It is the record of what was
 * collected, and zeroing it would erase the only evidence that a refund was
 * ever owed.
 */
export async function markBookingRefunded(bookingId: string) {
  await requireStaff();

  try {
    const { data: subject, error: subjectError } = await supabaseAdmin
      .from("bookings")
      .select("status, payment_status, amount_paid, booking_number")
      .eq("id", bookingId)
      .maybeSingle();

    if (subjectError) throw subjectError;
    if (!subject) return { success: false, error: "Booking not found." };

    // Only a cancelled booking can be owed a refund here. Money back on a
    // booking that went ahead is a different thing entirely - a discount, or a
    // billing correction - and marking it refunded would take it out of the
    // takings while the session it paid for still stands.
    if (String(subject.status).toLowerCase() !== "cancelled") {
      return {
        success: false,
        error: "Only a cancelled booking can be marked refunded."
      };
    }

    if (subject.payment_status === "refunded") {
      return { success: false, error: "This booking is already marked refunded." };
    }

    const collected = Number(subject.amount_paid || 0);
    if (collected <= 0) {
      return { success: false, error: "Nothing was collected on this booking." };
    }

    const { data, error } = await supabaseAdmin
      .from("bookings")
      .update({
        payment_status: "refunded",
        updated_at: new Date().toISOString()
      })
      .eq("id", bookingId)
      .eq("status", "cancelled")
      .select("id, booking_number, amount_paid")
      .maybeSingle();

    if (error) throw error;
    if (!data) {
      return {
        success: false,
        error: "This booking changed while you were working on it. Refresh and try again."
      };
    }

    return {
      success: true,
      bookingNumber: data.booking_number as string,
      refundedAmount: Number(data.amount_paid || 0)
    };
  } catch (err: any) {
    console.error("Mark booking refunded error:", err);
    return { success: false, error: err.message };
  }
}

/** Look up what `decideCheckout` needs, then apply it. */
async function resolveCheckoutStatus(bookingId: string): Promise<CheckoutDecision> {
  const { data, error } = await supabaseAdmin
    .from("bookings")
    .select("status, billed_on_actual_time, booking_device_slots(id)")
    .eq("id", bookingId)
    .maybeSingle();

  if (error) throw error;
  if (!data) return { ok: false, error: "Booking not found." };

  return decideCheckout({
    status: data.status,
    hasDeviceSlots: (data.booking_device_slots || []).length > 0,
    billedOnActualTime: data.billed_on_actual_time === true
  });
}

async function ensureNoActiveSharedPlayPlayers(
  bookingId: string,
  options?: { allowOpenPlayers?: boolean }
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { data: booking, error: bookingError } = await supabaseAdmin
    .from("bookings")
    .select("shared_play_enabled, play_mode")
    .eq("id", bookingId)
    .maybeSingle();
  if (bookingError) throw bookingError;
  if (!booking?.shared_play_enabled) return { ok: true };

  const { data: participants, error: participantsError } = await supabaseAdmin
    .from("shared_play_participants")
    .select("id, shared_play_periods(id, participant_id, started_at, ended_at, hourly_rate, extra_player_rate, included_players, frame_result)")
    .eq("booking_id", bookingId);
  if (participantsError) throw participantsError;

  const periods = (participants || []).flatMap((participant: any) =>
    (participant.shared_play_periods || []).map((period: any) => ({
      ...period,
      participant_id: participant.id,
    }))
  );

  if (!options?.allowOpenPlayers && periods.some((period: any) => !period.ended_at)) {
    return { ok: false, error: "Sit out all active players before checking out." };
  }

  if (booking.play_mode === "loser_pays") {
    const frames = getSharedPlayFrames(periods, new Date());
    if (getUnresolvedLoserPayFrames(frames).length > 0) {
      return { ok: false, error: "Select winner(s) for every finished frame before checking out." };
    }
  }
  return { ok: true };
}

export async function checkOutBooking(bookingId: string) {
  await requireStaff();

  try {
    const activeCheck = await ensureNoActiveSharedPlayPlayers(bookingId);
    if (!activeCheck.ok) return { success: false, error: activeCheck.error };

    const allowed = await resolveCheckoutStatus(bookingId);
    if (!allowed.ok) return { success: false, error: allowed.error };

    const now = new Date().toISOString();
    await saveSharedPlayShares(bookingId, new Date(now));
    await creditRemainingSharedPlayPrepaidSurplus(bookingId, new Date(now));

    // Re-asserting the status in the WHERE clause closes the gap between the read
    // above and this write, so two staff checking the same booking out at once
    // cannot both stamp `completed_at`.
    const { data, error } = await supabaseAdmin
      .from("bookings")
      .update({
        status: "completed",
        completed_at: now,
        updated_at: now
      })
      .eq("id", bookingId)
      .eq("status", allowed.from)
      .select()
      .maybeSingle();

    if (error) throw error;
    if (!data) {
      return { success: false, error: "This booking changed while you were working on it. Refresh and try again." };
    }

    return { success: true, booking: data };
  } catch (err: any) {
    console.error("Check-out booking error:", err);
    return { success: false, error: err.message };
  }
}

/**
 * Close a checked-in Shared Play advance booking without immediate payment,
 * finalizing participant bills for later settlement.
 */
export async function checkOutAdvanceSharedPlayPayLater(
  bookingId: string,
  statedEnd?: { date: string; clock: string }
) {
  await requireStaff();

  try {
    const activeCheck = await ensureNoActiveSharedPlayPlayers(bookingId);
    if (!activeCheck.ok) return { success: false as const, error: activeCheck.error };

    const { data: booking, error: bookingError } = await supabaseAdmin
      .from("bookings")
      .select("id, status, billed_on_actual_time, shared_play_enabled, checked_in_at")
      .eq("id", bookingId)
      .maybeSingle();
    if (bookingError) throw bookingError;
    if (!booking || booking.status !== "checked_in" || booking.shared_play_enabled !== true || booking.billed_on_actual_time === true) {
      return { success: false as const, error: "This booking is not an active Shared Play advance session." };
    }

    let checkoutDate = new Date();
    if (statedEnd) {
      const resolved = resolveCheckoutTime({ ...statedEnd, checkedInAt: booking.checked_in_at, allowFuture: true });
      if (!resolved.ok) return { success: false as const, error: resolved.error };
      checkoutDate = new Date(`${resolved.date}T${resolved.clock}+05:30`);
    }

    const checkoutIso = checkoutDate.toISOString();
    await closeOpenSharedPlayParticipants(bookingId, checkoutDate);
    await saveSharedPlayShares(bookingId, checkoutDate);
    await creditRemainingSharedPlayPrepaidSurplus(bookingId, checkoutDate);

    const { data: updated, error: updateError } = await supabaseAdmin
      .from("bookings")
      .update({
        status: "completed",
        completed_at: checkoutIso,
        updated_at: new Date().toISOString(),
      })
      .eq("id", bookingId)
      .eq("status", "checked_in")
      .select("total_amount")
      .maybeSingle();
    if (updateError) throw updateError;
    if (!updated) {
      return { success: false as const, error: "This booking changed while you were working on it. Refresh and try again." };
    }

    const durationLabel = booking.checked_in_at
      ? formatPlayedDuration(Math.max(0, Math.ceil((checkoutDate.getTime() - new Date(booking.checked_in_at).getTime()) / 60_000)))
      : "";

    revalidatePath("/admin/bookings");
    return {
      success: true as const,
      totalAmount: Number(updated.total_amount || 0),
      durationLabel,
    };
  } catch (err: any) {
    console.error("Check out advance shared-play pay-later error:", err);
    return { success: false as const, error: err?.message || "Could not check out this Shared Play booking." };
  }
}

/** Close a fixed online booking at the checkout time staff selected. */
export async function checkOutOnlineBookingAtTime(
  bookingId: string,
  statedEnd?: { date: string; clock: string }
) {
  await requireStaff();
  try {
    let completedAt: string | null = null;
    let checkedInAt: string | null = null;
    if (statedEnd) {
      const { data: booking, error: bookingError } = await supabaseAdmin
        .from("bookings").select("checked_in_at").eq("id", bookingId).maybeSingle();
      if (bookingError) throw bookingError;
      checkedInAt = booking?.checked_in_at || null;
      const resolved = resolveCheckoutTime({ ...statedEnd, checkedInAt: booking?.checked_in_at, allowFuture: true });
      if (!resolved.ok) return { success: false, error: resolved.error };
      completedAt = new Date(`${resolved.date}T${resolved.clock}+05:30`).toISOString();
    }
    const { data, error } = await supabaseAdmin.rpc("checkout_online_booking_at_time", {
      p_booking_id: bookingId,
      p_completed_at: completedAt,
    });
    if (error) throw error;
    const row = (Array.isArray(data) ? data[0] : data) as {
      completed_at: string; total_amount: number; extension_amount: number;
    } | null;
    if (!row) return { success: false, error: "This booking is not checked in." };
    return {
      success: true,
      completedAt: row.completed_at,
      totalAmount: Number(row.total_amount || 0),
      extensionAmount: Number(row.extension_amount || 0),
      durationLabel: checkedInAt
        ? formatPlayedDuration(Math.max(0, Math.ceil((new Date(row.completed_at).getTime() - new Date(checkedInAt).getTime()) / 60000)))
        : "",
    };
  } catch (err: any) {
    console.error("Check out online booking error:", err);
    return { success: false, error: err.message };
  }
}

/** Save participant names and timestamp the people currently at the board. */
export async function setSharedPlayParticipants(
  bookingId: string,
  enabled: boolean,
  rosterNames: string[],
  activeNames: string[],
  rosterCustomers: Array<{ customerId: string; name: string }> = [],
  /** Optional arena-clock time for a participant who sat in earlier this shift. */
  sitInClock: string | null = null,
  /** Optional arena-clock time for a participant who sat out earlier this shift. */
  sitOutClock: string | null = null,
  /** Optional arena date for a participant who sat in on a previous day. */
  sitInDate: string | null = null,
  /** Optional arena date for a participant who sat out on a previous day. */
  sitOutDate: string | null = null,
  /** Remove the check-in seed when Shared Play is chosen before the first frame. */
  discardInitialPeriod = false,
  /** Explicit play mode ('shared' | 'loser_pays') when enabling or switching mode. */
  playMode?: BookingPlayMode | null
) {
  const actor = await requireStaff();
  try {
    let wasSharedPlayEnabled = false;
    let bookingCustomerName = "";
    const { data: booking, error: bookingError } = await supabaseAdmin
      .from("bookings")
      .select("status, shared_play_enabled, customer_id, customer_name, customer_phone, walk_in_device_type_id, booking_device_slots(devices(device_type:device_types(name)))")
      .eq("id", bookingId)
      .maybeSingle();
    if (bookingError) throw bookingError;
    if (!booking) return { success: false, error: "Booking not found." };
    wasSharedPlayEnabled = booking.shared_play_enabled;
    bookingCustomerName = String(booking.customer_name || "").trim();

    if (enabled) {
      const { data: walkInType, error: typeError } = booking.walk_in_device_type_id
        ? await supabaseAdmin.from("device_types").select("name").eq("id", booking.walk_in_device_type_id).maybeSingle()
        : { data: null, error: null };
      if (typeError) throw typeError;
      const supportedTypes = new Set(["standard_snooker", "medium_snooker", "american_pool"]);
      const slotTypes = (booking.booking_device_slots || []).map((slot: any) => slot.devices?.device_type?.name);
      const deviceTypeNames = [walkInType?.name, ...slotTypes].filter(Boolean);
      if (!booking.shared_play_enabled && !deviceTypeNames.some((name) => supportedTypes.has(name))) {
        return { success: false, error: "Shared play is available only for American, Medium, and Standard tables." };
      }
    }
    if (sitInClock) {
      const started = sitInDate
        ? resolveBackdatedStartOnDate(sitInDate, sitInClock)
        : resolveBackdatedStart(sitInClock, new Date(), null);
      if (!started.ok) return { success: false, error: started.error };
    }
    if (sitOutClock) {
      const ended = sitOutDate
        ? (() => {
            const instant = new Date(`${sitOutDate}T${sitOutClock}:00+05:30`);
            return /^\d{4}-\d{2}-\d{2}$/.test(sitOutDate) && /^([01]\d|2[0-3]):[0-5]\d$/.test(sitOutClock) &&
              Number.isFinite(instant.getTime()) && arenaDate(instant) === sitOutDate && arenaClockTime(instant).slice(0, 5) === sitOutClock
              ? { ok: true as const }
              : { ok: false as const, error: "Choose a valid sit-out date and time." };
          })()
        : resolveBackdatedStart(sitOutClock, new Date(), null);
      if (!ended.ok) return { success: false, error: ended.error };
    }

    const normalize = (names: string[]) => [...new Map(
      names.map((name) => [name.trim().toLocaleLowerCase(), name.trim()])
    ).values()].filter(Boolean);
    const roster = normalize(rosterNames);
    const active = normalize(activeNames);
    if (
      discardInitialPeriod &&
      (!enabled || wasSharedPlayEnabled || active.length > 0 || sitInClock !== null)
    ) {
      return { success: false, error: "The initial play period can only be cleared while setting up Shared Play." };
    }
    const customerLinks = [...new Map(
      rosterCustomers.map((customer) => [
        customer.name.trim().toLocaleLowerCase(),
        { customerId: customer.customerId, name: customer.name.trim() }
      ])
    ).values()];
    if (customerLinks.some((customer) =>
      !customer.customerId ||
      !roster.some((name) => name.toLocaleLowerCase() === customer.name.toLocaleLowerCase())
    )) {
      return { success: false, error: "Each selected customer must be on the participant list." };
    }

    if (customerLinks.length > 0) {
      const { data: customers, error: customersError } = await supabaseAdmin
        .from("customers")
        .select("id, name")
        .in("id", customerLinks.map((customer) => customer.customerId));
      if (customersError) throw customersError;
      const customersById = new Map<string, string>();
      for (const customer of (customers || []) as Array<{ id: string; name: string }>) {
        customersById.set(customer.id, customer.name);
      }
      if (customerLinks.some((link) =>
        customersById.get(link.customerId)?.trim().toLocaleLowerCase() !== link.name.toLocaleLowerCase()
      )) {
        return { success: false, error: "A selected customer profile could not be verified." };
      }
    }

    // Standard walk-ins can already have a seeded participant period for hour-pass support.
    const { data: existingParticipants, error: existingParticipantsError } = await supabaseAdmin
      .from("shared_play_participants")
      .select("id, name, checked_out_at, settled_amount")
      .eq("booking_id", bookingId);
    if (existingParticipantsError) throw existingParticipantsError;

    if (!enabled && wasSharedPlayEnabled && (existingParticipants || []).some((participant: any) =>
      participant.checked_out_at || Number(participant.settled_amount || 0) > 0
    )) {
      return {
        success: false,
        error: "Shared play cannot be changed after a participant has checked out or paid."
      };
    }

    const checkedOutNames = new Set((existingParticipants || [])
      .filter((row: any) => row.checked_out_at)
      .map((row: any) => String(row.name).trim().toLocaleLowerCase()));
    if (active.some((name) => checkedOutNames.has(name.toLocaleLowerCase()))) {
      return { success: false, error: "A checked-out participant cannot rejoin this session." };
    }

    const shouldTrackUndo = Boolean(sitInClock || sitOutClock || discardInitialPeriod);
    let historyId: string | null = null;
    if (shouldTrackUndo) {
      if (booking.status !== "checked_in") {
        return { success: false, error: "Undo history is available only for an active play session." };
      }

      const { data: participants, error: participantsError } = await supabaseAdmin
        .from("shared_play_participants")
        .select("id")
        .eq("booking_id", bookingId);
      if (participantsError) throw participantsError;
      const participantIds = (participants || []).map((participant: any) => participant.id);
      const { data: periods, error: periodsError } = participantIds.length
        ? await supabaseAdmin.from("shared_play_periods").select("*").in("participant_id", participantIds)
        : { data: [], error: null };
      if (periodsError) throw periodsError;

      const { data: history, error: historyError } = await supabaseAdmin
        .from("shared_play_change_history")
        .insert({
          booking_id: bookingId,
          action_label: sitInClock ? "Sit in" : "Sit out",
          before_shared_play_enabled: booking.shared_play_enabled,
          before_periods: periods || [],
          created_by: actor.userId,
        })
        .select("id")
        .single();
      if (historyError) throw historyError;
      historyId = history.id;
    }

    const { error } = await supabaseAdmin.rpc("set_shared_play_participants", {
      p_booking_id: bookingId,
      p_enabled: enabled,
      p_roster_names: roster,
      p_active_names: active,
      p_sit_in_clock: sitInClock,
      p_sit_in_date: sitInDate,
      p_sit_out_clock: sitOutClock,
      p_sit_out_date: sitOutDate,
      p_discard_initial_period: discardInitialPeriod
    });
    if (error) {
      if (historyId) await supabaseAdmin.from("shared_play_change_history").delete().eq("id", historyId);
      throw error;
    }

    // Food ordered before Shared Play was enabled belongs to the booking
    // customer. Attach those unassigned lines (and link the owner customer_id)
    // to their participant so their food and online-payment credit follow them.
    if (enabled && !wasSharedPlayEnabled && bookingCustomerName) {
      const { data: participants, error: participantsError } = await supabaseAdmin
        .from("shared_play_participants")
        .select("id, name, customer_id")
        .eq("booking_id", bookingId);
      if (participantsError) throw participantsError;
      const customerParticipant = (participants || []).find((participant: any) =>
        String(participant.name).trim().toLocaleLowerCase() === bookingCustomerName.toLocaleLowerCase()
      );
      if (customerParticipant) {
        const { error: foodAssignmentError } = await supabaseAdmin
          .from("booking_food_items")
          .update({ participant_id: customerParticipant.id })
          .eq("booking_id", bookingId)
          .is("participant_id", null);
        if (foodAssignmentError) throw foodAssignmentError;

        if (!customerParticipant.customer_id) {
          let ownerCustomerId = booking.customer_id as string | null;
          if (!ownerCustomerId && booking.customer_phone) {
            const normalizedPhone = String(booking.customer_phone).replace(/\D/g, "").slice(-10);
            if (normalizedPhone.length === 10) {
              const { data: matchedCustomer, error: customerLookupError } = await supabaseAdmin
                .from("customers")
                .select("id")
                .eq("phone", normalizedPhone)
                .maybeSingle();
              if (customerLookupError) throw customerLookupError;
              ownerCustomerId = matchedCustomer?.id || null;
            }
          }
          if (ownerCustomerId) {
            const { error: ownerLinkError } = await supabaseAdmin
              .from("shared_play_participants")
              .update({ customer_id: ownerCustomerId })
              .eq("id", customerParticipant.id)
              .eq("booking_id", bookingId);
            if (ownerLinkError) throw ownerLinkError;
          }
        }
      }
    }

    if (historyId) {
      const { data: updatedParticipants, error: updatedParticipantsError } = await supabaseAdmin
        .from("shared_play_participants")
        .select("id")
        .eq("booking_id", bookingId);
      if (updatedParticipantsError) throw updatedParticipantsError;
      const ids = (updatedParticipants || []).map((participant: any) => participant.id);
      const { data: updatedPeriods, error: updatedPeriodsError } = ids.length
        ? await supabaseAdmin.from("shared_play_periods").select("*").in("participant_id", ids)
        : { data: [], error: null };
      if (updatedPeriodsError) throw updatedPeriodsError;
      const { error: saveHistoryError } = await supabaseAdmin
        .from("shared_play_change_history")
        .update({ after_periods: updatedPeriods || [] })
        .eq("id", historyId);
      if (saveHistoryError) throw saveHistoryError;
    }

    for (const customer of customerLinks) {
      const { data: participant, error: participantError } = await supabaseAdmin
        .from("shared_play_participants")
        .select("id, customer_id")
        .eq("booking_id", bookingId)
        .eq("name", customer.name)
        .maybeSingle();
      if (participantError) throw participantError;
      if (!participant) throw new Error("Could not find the newly added customer participant.");
      if (participant.customer_id && participant.customer_id !== customer.customerId) {
        throw new Error(`${customer.name} is already linked to a different customer account.`);
      }
      if (!participant.customer_id) {
        const { error: linkError } = await supabaseAdmin
          .from("shared_play_participants")
          .update({ customer_id: customer.customerId })
          .eq("id", participant.id)
          .eq("booking_id", bookingId);
        if (linkError) throw linkError;
      }
    }

      if (playMode && enabled) {
        const { error: modeError } = await supabaseAdmin.rpc("set_booking_play_mode_v1", {
          p_booking_id: bookingId,
          p_play_mode: playMode,
        });
        if (modeError) throw modeError;
      }

      return { success: true };
  } catch (err: any) {
    console.error("Update shared play participants error:", err);
    return { success: false, error: err.message };
  }
}

export async function undoLatestSharedPlayChange(bookingId: string) {
  await requireStaff();
  try {
    const { data, error } = await supabaseAdmin.rpc("undo_latest_shared_play_change", {
      p_booking_id: bookingId,
    });
    if (error) throw error;
    return { success: true as const, action: data as string };
  } catch (error: any) {
    return { success: false as const, error: error.message || "Could not undo the last play change." };
  }
}

/** Record a frame's losing players, or clear the result to return to an even split. */
export async function setSharedPlayFrameLosers(
  bookingId: string,
  periodIds: string[],
  loserParticipantIds: string[]
) {
  await requireStaff();
  if (periodIds.length < 2 || new Set(periodIds).size !== periodIds.length) {
    return { success: false as const, error: "This frame needs at least two different players." };
  }
  if (loserParticipantIds.some((id) => !id) || new Set(loserParticipantIds).size !== loserParticipantIds.length) {
    return { success: false as const, error: "The loser selection is invalid." };
  }

  try {
    const { data, error } = await supabaseAdmin.rpc("set_shared_play_frame_losers", {
      p_booking_id: bookingId,
      p_period_ids: periodIds,
      p_loser_participant_ids: loserParticipantIds,
    });
    if (error) throw error;
    revalidatePath("/admin/bookings");
    return { success: true as const, message: String(data || "Frame result saved") };
  } catch (error: any) {
    return { success: false as const, error: error.message || "Could not save this frame result." };
  }
}

/**
 * In Loser Pays mode, end the active frame (if still running), record the
 * winner(s) / loser(s), and optionally start the next frame immediately.
 */
export async function finishAndRecordLoserPayFrame(input: {
  bookingId: string;
  winnerParticipantIds: string[];
  startNextFrame?: boolean;
}) {
  await requireStaff();
  try {
    if (!input.winnerParticipantIds.length) {
      return { success: false as const, error: "Select at least one winner for this frame." };
    }

    const { data: booking, error: bookingError } = await supabaseAdmin
      .from("bookings")
      .select("id, status, shared_play_enabled, play_mode")
      .eq("id", input.bookingId)
      .maybeSingle();
    if (bookingError) throw bookingError;
    if (!booking || booking.status !== "checked_in" || !booking.shared_play_enabled) {
      return { success: false as const, error: "This Loser Pays session is no longer active." };
    }

    const { data: participants, error: participantsError } = await supabaseAdmin
      .from("shared_play_participants")
      .select("id, name, shared_play_periods(id, participant_id, started_at, ended_at, hourly_rate, extra_player_rate, included_players, frame_result)")
      .eq("booking_id", input.bookingId)
      .order("created_at", { ascending: true });
    if (participantsError) throw participantsError;

    const allParticipants = (participants || []) as Array<{
      id: string;
      name: string;
      shared_play_periods: any[];
    }>;
    const activeParticipants = allParticipants.filter((p) =>
      (p.shared_play_periods || []).some((period) => !period.ended_at)
    );

    if (activeParticipants.length > 0) {
      if (activeParticipants.length < 2) {
        return { success: false as const, error: "At least two players must be in the frame." };
      }
      const sitOutResult = await setSharedPlayParticipants(
        input.bookingId,
        true,
        allParticipants.map((p) => p.name),
        [],
        [],
        null,
        null,
        null,
        null,
        false,
        (booking.play_mode as BookingPlayMode) || "loser_pays"
      );
      if (!sitOutResult.success) {
        return { success: false as const, error: sitOutResult.error || "Could not finish the active frame." };
      }
    }

    const { data: refreshedParticipants, error: refreshedError } = await supabaseAdmin
      .from("shared_play_participants")
      .select("id, name, shared_play_periods(id, participant_id, started_at, ended_at, hourly_rate, extra_player_rate, included_players, frame_result)")
      .eq("booking_id", input.bookingId);
    if (refreshedError) throw refreshedError;

    const periods = (refreshedParticipants || []).flatMap((participant: any) =>
      (participant.shared_play_periods || []).map((period: any) => ({
        ...period,
        participant_id: participant.id,
      }))
    );
    const finishedFrames = getSharedPlayFrames(periods, new Date()).filter(
      (frame) => !frame.active && frame.participantIds.length >= 2
    );
    const targetFrame = finishedFrames[finishedFrames.length - 1];
    if (!targetFrame) {
      return { success: false as const, error: "No finished multi-player frame found to record." };
    }

    const winnerSet = new Set(input.winnerParticipantIds);
    const loserIds = targetFrame.participantIds.filter((id) => !winnerSet.has(id));
    if (loserIds.length === 0 || loserIds.length === targetFrame.participantIds.length) {
      return { success: false as const, error: "Select at least one winner and leave at least one loser." };
    }

    const loserResult = await setSharedPlayFrameLosers(
      input.bookingId,
      targetFrame.periodIds,
      loserIds
    );
    if (!loserResult.success) {
      return { success: false as const, error: loserResult.error };
    }

    if (input.startNextFrame) {
      const lineupIds = new Set(targetFrame.participantIds);
      const lineupNames = (refreshedParticipants || [])
        .filter((p: any) => lineupIds.has(p.id))
        .map((p: any) => p.name);
      const nextResult = await setSharedPlayParticipants(
        input.bookingId,
        true,
        (refreshedParticipants || []).map((p: any) => p.name),
        lineupNames,
        [],
        null,
        null,
        null,
        null,
        false,
        (booking.play_mode as BookingPlayMode) || "loser_pays"
      );
      if (!nextResult.success) {
        return { success: false as const, error: nextResult.error || "Result saved, but next frame could not start." };
      }
    }

    revalidatePath("/admin/bookings");
    return { success: true as const, nextFrameStarted: Boolean(input.startNextFrame) };
  } catch (error: any) {
    console.error("Finish and record loser-pay frame error:", error);
    return { success: false as const, error: error?.message || "Could not record this frame result." };
  }
}

export async function deleteLatestSharedPlaySessionAndResumePrevious(bookingId: string) {
  const actor = await requireStaff();
  try {
    const { data: booking, error: bookingError } = await supabaseAdmin
      .from("bookings")
      .select("id, status, billed_on_actual_time, completed_at, shared_play_enabled")
      .eq("id", bookingId)
      .maybeSingle();
    if (bookingError) throw bookingError;
    if (!booking || booking.status !== "checked_in" || booking.completed_at || booking.shared_play_enabled !== true) {
      return { success: false as const, error: "This shared-play session is no longer active." };
    }

    const { data: participants, error: participantsError } = await supabaseAdmin
      .from("shared_play_participants")
      .select("id, checked_out_at, shared_play_periods(id, participant_id, started_at, ended_at, hourly_rate, extra_player_rate, included_players, frame_result)")
      .eq("booking_id", bookingId);
    if (participantsError) throw participantsError;
    if ((participants || []).some((participant: any) => participant.checked_out_at)) {
      return { success: false as const, error: "This session cannot be rewound after a participant has checked out." };
    }

    const periods = (participants || []).flatMap((participant: any) =>
      (participant.shared_play_periods || []).map((period: any) => ({ ...period, participant_id: participant.id }))
    );
    if (periods.some((period: any) => !period.ended_at)) {
      return { success: false as const, error: "Sit all players out before deleting the last play interval." };
    }
    const latestEnd = periods.reduce((latest: number, period: any) => Math.max(latest, new Date(period.ended_at).getTime()), 0);
    if (!latestEnd) return { success: false as const, error: "There is no completed play interval to delete." };
    const sessions = getSharedPlaySessions(periods, new Date(latestEnd));
    const latestSession = sessions[sessions.length - 1];
    const previousSession = sessions[sessions.length - 2];
    if (!latestSession || !previousSession) {
      return { success: false as const, error: "There is no previous play interval to resume." };
    }

    const { data, error } = await supabaseAdmin.rpc("delete_latest_shared_play_session_and_resume_previous", {
      p_booking_id: bookingId,
      p_latest_start: new Date(latestSession.startedAt).toISOString(),
      p_latest_end: new Date(latestSession.endedAt).toISOString(),
      p_latest_participant_ids: latestSession.participantIds,
      p_previous_start: new Date(previousSession.startedAt).toISOString(),
      p_previous_end: new Date(previousSession.endedAt).toISOString(),
      p_previous_participant_ids: previousSession.participantIds,
      p_created_by: actor.userId,
    });
    if (error) throw error;

    revalidatePath("/admin/bookings");
    return { success: true as const, message: data as string };
  } catch (error: any) {
    console.error("Delete latest shared-play session error:", error);
    return { success: false as const, error: error.message || "Could not resume the previous play interval." };
  }
}

async function creditRemainingSharedPlayPrepaidSurplus(
  bookingId: string,
  fallbackDate: Date = new Date()
): Promise<number> {
  const { data: booking, error: bookingError } = await supabaseAdmin
    .from("bookings")
    .select("shared_play_enabled, amount_paid, shared_play_prepaid_surplus_credited, booking_number, checked_in_at, created_at, booking_device_slots(slot_date)")
    .eq("id", bookingId)
    .maybeSingle();
  if (bookingError) throw bookingError;
  if (!booking || !booking.shared_play_enabled || Number(booking.shared_play_prepaid_surplus_credited || 0) > 0) {
    return 0;
  }

  const [{ data: participants, error: participantsError }, { data: paymentEvents, error: eventsError }] =
    await Promise.all([
      supabaseAdmin
        .from("shared_play_participants")
        .select("prepaid_credit_applied")
        .eq("booking_id", bookingId),
      supabaseAdmin
        .from("shared_play_payment_events")
        .select("paid_amount")
        .eq("booking_id", bookingId),
    ]);
  if (participantsError) throw participantsError;
  if (eventsError) throw eventsError;

  const settledEventsTotal = (paymentEvents || []).reduce(
    (sum: number, row: any) => sum + Number(row.paid_amount || 0),
    0
  );
  const prepaidAllocatedTotal = roundToTwo(
    (participants || []).reduce(
      (sum: number, row: any) => sum + Number(row.prepaid_credit_applied || 0),
      0
    )
  );
  const prepaidAvailable = computeSharedPlayPrepaidAvailable({
    bookingAmountPaid: booking.amount_paid,
    settledPaymentEventsTotal: settledEventsTotal,
    prepaidAllocatedTotal,
  });
  if (prepaidAvailable <= 0) return 0;

  const sessionDate =
    booking.booking_device_slots?.[0]?.slot_date ||
    booking.checked_in_at ||
    booking.created_at ||
    fallbackDate;
  const note = formatSharedPlayWalletSurplusNote({
    sessionDate,
    appliedAmount: prepaidAllocatedTotal,
    bookingNumber: booking.booking_number,
  });

  const { data: surplusData, error: surplusError } = await supabaseAdmin.rpc(
    "credit_shared_play_prepaid_surplus_to_owner_wallet",
    {
      p_booking_id: bookingId,
      p_description: note,
    }
  );
  if (surplusError) throw surplusError;
  return roundToTwo(Number((surplusData as any)?.credited_amount || 0));
}

async function sharedPlayParticipantCheckoutQuote(
  bookingId: string,
  participantId: string,
  checkoutAt = new Date()
) {
  const { data: booking, error: bookingError } = await supabaseAdmin
    .from("bookings")
    .select("id, status, shared_play_enabled, billed_on_actual_time, customer_id, customer_name, booking_number, amount_paid, checked_in_at, created_at, shared_play_online_credit_participant_id, shared_play_prepaid_surplus_credited, device_subtotal, subscription_discount, promo_discount, happy_hour_discount, booking_device_slots(slot_date, hourly_rate, included_players, extra_player_charge), shared_play_participants!shared_play_participants_booking_id_fkey(id, name, customer_id, prepaid_credit_applied, checked_out_at, shared_play_periods(id, participant_id, started_at, ended_at, hourly_rate, extra_player_rate, included_players, frame_result))")
    .eq("id", bookingId)
    .maybeSingle();
  if (bookingError) throw bookingError;
  if (!booking || booking.status !== "checked_in" || !booking.shared_play_enabled) {
    throw new Error("This shared-play booking is no longer active.");
  }

  const { data: paymentEvents, error: paymentEventsError } = await supabaseAdmin
    .from("shared_play_payment_events")
    .select("paid_amount")
    .eq("booking_id", bookingId);
  if (paymentEventsError) throw paymentEventsError;

  const participant = (booking.shared_play_participants || []).find((row: any) => row.id === participantId);
  if (!participant) throw new Error("Participant not found in this booking.");
  if (participant.checked_out_at) throw new Error("This participant has already checked out.");
  const slot = booking.booking_device_slots?.[0];
  if (!slot) throw new Error("The booking has no active board.");

  const now = checkoutAt;
  const periods = (booking.shared_play_participants || []).flatMap((row: any) =>
    (row.shared_play_periods || []).map((period: any) => ({
      ...period,
      participant_id: row.id,
      ended_at: period.participant_id === participantId && !period.ended_at
        ? now.toISOString()
        : period.ended_at
    }))
  );
  const calculation = calculateSharedPlayShares(
    periods,
    Number(slot.hourly_rate || 0),
    Number(slot.extra_player_charge || 0),
    Number(slot.included_players || 1),
    null,
    now
  );
  const rawDeviceShare = calculation.shares.find((share) => share.participantId === participantId)?.amount || 0;
  const participantPlayedMs = periods
    .filter((period: any) => period.participant_id === participantId)
    .reduce((total: number, period: any) => total + Math.max(
      0,
      new Date(period.ended_at || now).getTime() - new Date(period.started_at).getTime()
    ), 0);
  const grossDeviceTotal = roundToTwo(calculation.shares.reduce((sum, share) => sum + share.amount, 0));
  const totalDiscount = Math.min(
    grossDeviceTotal,
    Number(booking.subscription_discount || 0) + Number(booking.promo_discount || 0) + Number(booking.happy_hour_discount || 0)
  );
  const deviceRatio = grossDeviceTotal > 0 ? Math.max(0, grossDeviceTotal - totalDiscount) / grossDeviceTotal : 1;
  const deviceAmount = roundToTwo(rawDeviceShare * deviceRatio);

  const { data: foodItems, error: foodError } = await supabaseAdmin
    .from("booking_food_items")
    .select("id, item_name, quantity, line_total")
    .eq("participant_id", participantId)
    .order("created_at", { ascending: true });
  if (foodError) throw foodError;
  const foodAmount = roundToTwo((foodItems || []).reduce((sum: number, item: any) => sum + Number(item.line_total || 0), 0));

  const { data: accessoryItems, error: accessoryError } = await supabaseAdmin
    .from("booking_accessory_items")
    .select("id, item_name, quantity, line_total")
    .eq("participant_id", participantId)
    .order("created_at", { ascending: true });
  if (accessoryError) throw accessoryError;
  const accessoriesAmount = roundToTwo((accessoryItems || []).reduce((sum: number, item: any) => sum + Number(item.line_total || 0), 0));

  let walletBalance = 0;
  if (participant.customer_id) {
    const wallet = await getWalletBalance(participant.customer_id);
    walletBalance = Math.max(0, Number(wallet.balance || 0));
  }

  const allParticipants = (booking.shared_play_participants || []) as Array<{
    id: string;
    name: string;
    customer_id?: string | null;
    prepaid_credit_applied?: number | null;
  }>;
  const ownerParticipantId = resolveSharedPlayOwnerParticipantId(
    { customer_id: booking.customer_id, customer_name: booking.customer_name },
    allParticipants
  );
  const participantIds = new Set(allParticipants.map((row) => row.id));
  const selectedCreditParticipantId =
    booking.shared_play_online_credit_participant_id && participantIds.has(booking.shared_play_online_credit_participant_id)
      ? booking.shared_play_online_credit_participant_id
      : ownerParticipantId;

  const settledEventsTotal = (paymentEvents || []).reduce(
    (sum: number, event: any) => sum + Number(event.paid_amount || 0),
    0
  );
  const prepaidAllocatedTotal = allParticipants.reduce(
    (sum: number, row) => sum + Number(row.prepaid_credit_applied || 0),
    0
  );
  const prepaidAvailable = computeSharedPlayPrepaidAvailable({
    bookingAmountPaid: booking.amount_paid,
    settledPaymentEventsTotal: settledEventsTotal,
    prepaidAllocatedTotal,
  });
  const sessionDate = String(slot.slot_date || booking.checked_in_at || booking.created_at || now.toISOString());

  return {
    participantId,
    participantName: participant.name,
    customerId: participant.customer_id,
    checkoutAt: now.toISOString(),
    playedMinutes: Math.floor(participantPlayedMs / 60_000),
    deviceAmount,
    foodAmount,
    accessoriesAmount,
    totalAmount: roundToTwo(deviceAmount + foodAmount + accessoriesAmount),
    walletBalance,
    foodItems: foodItems || [],
    accessoryItems: accessoryItems || [],
    prepaidAvailable,
    ownerParticipantId,
    selectedCreditParticipantId,
    isOnlineCreditRecipient: selectedCreditParticipantId === participantId,
    sessionDate,
    bookingNumber: booking.booking_number || null,
  };
}

/** Choose which Shared Play participant receives the online/pre-paid booking credit. */
export async function setSharedPlayOnlineCreditParticipant(bookingId: string, participantId: string | null) {
  await requireStaff();
  try {
    if (participantId) {
      const { data: participant, error: participantError } = await supabaseAdmin
        .from("shared_play_participants")
        .select("id")
        .eq("id", participantId)
        .eq("booking_id", bookingId)
        .maybeSingle();
      if (participantError) throw participantError;
      if (!participant) {
        return { success: false as const, error: "Selected participant was not found in this session." };
      }
    }

    const { error } = await supabaseAdmin
      .from("bookings")
      .update({
        shared_play_online_credit_participant_id: participantId || null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", bookingId);
    if (error) throw error;

    revalidatePath("/admin/bookings");
    return { success: true as const };
  } catch (error: any) {
    console.error("Set shared-play online credit participant error:", error);
    return { success: false as const, error: error.message || "Could not update online credit recipient." };
  }
}

export async function getSharedPlayParticipantCheckoutQuote(bookingId: string, participantId: string) {
  await requireStaff();
  try {
    return { success: true as const, quote: await sharedPlayParticipantCheckoutQuote(bookingId, participantId) };
  } catch (error: any) {
    console.error("Shared-play participant checkout quote error:", error);
    return { success: false as const, error: error.message || "Could not calculate this participant's bill." };
  }
}

export async function getSharedPlayCheckoutAllQuotes(bookingId: string) {
  await requireStaff();
  try {
    const activeCheck = await ensureNoActiveSharedPlayPlayers(bookingId);
    if (!activeCheck.ok) throw new Error(activeCheck.error);

    const { data: participants, error } = await supabaseAdmin
      .from("shared_play_participants")
      .select("id, checked_out_at")
      .eq("booking_id", bookingId)
      .is("checked_out_at", null)
      .order("created_at", { ascending: true });
    if (error) throw error;
    if (!participants?.length) throw new Error("There are no participants left to check out.");

    const checkoutAt = new Date();
    const quotes = await Promise.all(participants.map((participant: { id: string }) =>
      sharedPlayParticipantCheckoutQuote(bookingId, participant.id, checkoutAt)
    ));
    return { success: true as const, quotes };
  } catch (error: any) {
    console.error("Shared-play checkout-all quote error:", error);
    return { success: false as const, error: error.message || "Could not calculate the participants' bills." };
  }
}

/** Refresh unpaid completed Shared Play balances from their saved frame results. */
export async function refreshUnpaidSharedPlayCharges(bookingId: string) {
  await requireStaff();
  try {
    const { data: booking, error: bookingError } = await supabaseAdmin
      .from("bookings")
      .select("id, status, billed_on_actual_time, shared_play_enabled, completed_at")
      .eq("id", bookingId)
      .maybeSingle();
    if (bookingError) throw bookingError;
    if (!booking || booking.status !== "completed" || booking.shared_play_enabled !== true || !booking.completed_at) {
      throw new Error("Only completed Shared Play sessions can be refreshed.");
    }

    const { data: participants, error: participantsError } = await supabaseAdmin
      .from("shared_play_participants")
      .select("id, settled_amount")
      .eq("booking_id", bookingId);
    if (participantsError) throw participantsError;
    if ((participants || []).some((participant: any) => Number(participant.settled_amount || 0) > 0)) {
      throw new Error("Charges cannot be refreshed after a participant has paid.");
    }

    await saveSharedPlayShares(bookingId, new Date(booking.completed_at));
    revalidatePath("/admin/bookings");
    return { success: true as const };
  } catch (error: any) {
    return { success: false as const, error: error.message || "Could not refresh Shared Play charges." };
  }
}

async function addSharedPlayManualDiscount(bookingId: string, amount: number, kind: "value" | "percentage", participantId?: string) {
  if (amount <= 0) return;
  if (participantId) {
    const { error: participantDiscountError } = await supabaseAdmin
      .from("shared_play_participants")
      .update({ manual_discount_amount: amount })
      .eq("id", participantId)
      .eq("booking_id", bookingId);
    if (participantDiscountError) throw participantDiscountError;
  }
  const { data: booking, error: readError } = await supabaseAdmin
    .from("bookings")
    .select("manual_discount")
    .eq("id", bookingId)
    .single();
  if (readError) throw readError;
  const totalDiscount = roundToTwo(Number(booking.manual_discount || 0) + amount);
  const { error: updateError } = await supabaseAdmin
    .from("bookings")
    .update({ manual_discount: totalDiscount, manual_discount_type: kind, updated_at: new Date().toISOString() })
    .eq("id", bookingId);
  if (updateError) throw updateError;

  const { data: existing, error: lineReadError } = await supabaseAdmin
    .from("booking_line_items")
    .select("id")
    .eq("booking_id", bookingId)
    .eq("item_type", "manual_discount")
    .maybeSingle();
  if (lineReadError) throw lineReadError;
  const lineItem = {
    description: "Manual shared-play discount",
    quantity: 1,
    unit_price: -totalDiscount,
    line_total: -totalDiscount,
    added_by: "admin",
    is_paid: true,
    display_order: 6
  };
  const { error: lineError } = existing
    ? await supabaseAdmin.from("booking_line_items").update(lineItem).eq("id", existing.id)
    : await supabaseAdmin.from("booking_line_items").insert({ booking_id: bookingId, item_type: "manual_discount", ...lineItem });
  if (lineError) throw lineError;
}

export async function checkOutAllSharedPlayParticipants(input: {
  bookingId: string;
  useWalletFor: string[];
  cashAmount: number;
  upiAmount: number;
  cardAmount: number;
  idempotencyKey: string;
  discountKind: "value" | "percentage";
  discountValue: number;
  onlineCreditParticipantId?: string | null;
}) {
  await requireStaff();
  const settledParticipants: string[] = [];
  try {
    if (!input.idempotencyKey || input.idempotencyKey.length < 12) {
      throw new Error("Checkout request expired. Reopen checkout all.");
    }
    if (!Array.isArray(input.useWalletFor)) {
      throw new Error("Choose a valid wallet selection.");
    }

    const activeCheck = await ensureNoActiveSharedPlayPlayers(input.bookingId);
    if (!activeCheck.ok) {
      throw new Error(activeCheck.error);
    }

    if (input.onlineCreditParticipantId !== undefined) {
      const assignResult = await setSharedPlayOnlineCreditParticipant(
        input.bookingId,
        input.onlineCreditParticipantId
      );
      if (!assignResult.success) {
        throw new Error(assignResult.error);
      }
    }

    const { data: participants, error } = await supabaseAdmin
      .from("shared_play_participants")
      .select("id, checked_out_at")
      .eq("booking_id", input.bookingId)
      .is("checked_out_at", null)
      .order("created_at", { ascending: true });
    if (error) throw error;
    if (!participants?.length) throw new Error("There are no participants left to check out.");

    // Calculate everyone against the same instant so nobody is charged for the
    // few seconds it takes to process the rest of the group.
    const checkoutAt = new Date();
    const quotes = await Promise.all(participants.map((participant: { id: string }) =>
      sharedPlayParticipantCheckoutQuote(input.bookingId, participant.id, checkoutAt)
    ));

    const grossTotal = roundToTwo(quotes.reduce((sum, quote) => sum + Number(quote.totalAmount || 0), 0));
    if ((input.discountKind !== "value" && input.discountKind !== "percentage") || !Number.isFinite(input.discountValue) || input.discountValue < 0 ||
        (input.discountKind === "percentage" && input.discountValue > 100)) {
      throw new Error("Enter a valid discount amount or a percentage from 0 to 100.");
    }
    const manualDiscount = roundToTwo(input.discountKind === "percentage"
      ? grossTotal * input.discountValue / 100
      : input.discountValue);
    if (manualDiscount > grossTotal) throw new Error("Discount cannot exceed the group bill.");
    let discountLeft = manualDiscount;
    let grossLeft = grossTotal;
    const discountedQuotes = quotes.map((quote, index) => {
      const gross = Number(quote.totalAmount || 0);
      const discount = index === quotes.length - 1
        ? Math.min(gross, discountLeft)
        : Math.min(gross, roundToTwo(grossLeft > 0 ? discountLeft * gross / grossLeft : 0));
      discountLeft = roundToTwo(discountLeft - discount);
      grossLeft = roundToTwo(grossLeft - gross);
      return { ...quote, totalAmount: roundToTwo(gross - discount), manualDiscount: discount };
    });

    const prepaidAvailable = roundToTwo(Number(quotes[0]?.prepaidAvailable || 0));
    const preferredCreditParticipantId =
      input.onlineCreditParticipantId !== undefined
        ? input.onlineCreditParticipantId
        : (quotes[0]?.selectedCreditParticipantId || quotes[0]?.ownerParticipantId || null);
    const activeCreditRecipientId =
      prepaidAvailable > 0 && preferredCreditParticipantId &&
      discountedQuotes.some((quote) => quote.participantId === preferredCreditParticipantId)
        ? preferredCreditParticipantId
        : (prepaidAvailable > 0 ? (discountedQuotes[0]?.participantId || null) : null);

    let cashRemaining = roundToTwo(Number(input.cashAmount));
    let upiRemaining = roundToTwo(Number(input.upiAmount));
    let cardRemaining = roundToTwo(Number(input.cardAmount));
    if (![cashRemaining, upiRemaining, cardRemaining].every(Number.isFinite) || cashRemaining < 0 || upiRemaining < 0 || cardRemaining < 0) {
      throw new Error("Enter valid cash, UPI, and card amounts.");
    }
    const totalExternalDue = roundToTwo(discountedQuotes.reduce((sum, quote) => {
      const applyPrepaid = quote.participantId === activeCreditRecipientId;
      const prepaid = computeSharedPlayPrepaidAllocation({
        prepaidAvailable,
        participantDue: quote.totalAmount,
        applyToParticipant: applyPrepaid,
      });
      const wallet = input.useWalletFor.includes(quote.participantId)
        ? Math.min(prepaid.remainingParticipantDue, quote.walletBalance)
        : 0;
      return sum + roundToTwo(prepaid.remainingParticipantDue - wallet);
    }, 0));
    if (roundToTwo(cashRemaining + upiRemaining + cardRemaining) !== totalExternalDue) {
      throw new Error(`Cash, UPI, and card must add up to the remaining amount of ₹${totalExternalDue.toFixed(2)}.`);
    }

    let prepaidCreditApplied = 0;
    let surplusCreditedToWallet = 0;
    for (const quote of discountedQuotes) {
      const applyPrepaid = quote.participantId === activeCreditRecipientId && prepaidAvailable > 0;
      const prepaid = computeSharedPlayPrepaidAllocation({
        prepaidAvailable,
        participantDue: quote.totalAmount,
        applyToParticipant: applyPrepaid,
      });
      const useWallet = input.useWalletFor.includes(quote.participantId);
      const walletAmount = useWallet ? Math.min(prepaid.remainingParticipantDue, quote.walletBalance) : 0;
      const externalAmount = roundToTwo(prepaid.remainingParticipantDue - walletAmount);
      const cashAmount = roundToTwo(Math.min(cashRemaining, externalAmount));
      cashRemaining = roundToTwo(cashRemaining - cashAmount);
      const upiAmount = roundToTwo(Math.min(upiRemaining, externalAmount - cashAmount));
      upiRemaining = roundToTwo(upiRemaining - upiAmount);
      const cardAmount = roundToTwo(externalAmount - cashAmount - upiAmount);
      if (cardAmount > cardRemaining + 0.005) throw new Error("The payment split could not be allocated.");
      cardRemaining = roundToTwo(cardRemaining - cardAmount);
      const surplusNote = applyPrepaid
        ? formatSharedPlayWalletSurplusNote({
            sessionDate: quote.sessionDate,
            appliedAmount: prepaid.applied,
            bookingNumber: quote.bookingNumber,
          })
        : null;
      const { data: settlement, error: settleError } = await supabaseAdmin.rpc("wallet_settle_shared_play_participant", {
        p_booking_id: input.bookingId,
        p_participant_id: quote.participantId,
        p_charge_amount: quote.totalAmount,
        p_cash_amount: cashAmount,
        p_card_amount: cardAmount,
        p_upi_amount: upiAmount,
        p_use_wallet: useWallet,
        p_checkout_at: checkoutAt.toISOString(),
        p_idempotency_key: `${input.idempotencyKey}:${quote.participantId}`,
        p_apply_prepaid_credit: applyPrepaid,
        p_credit_surplus_to_owner_wallet: applyPrepaid,
        p_surplus_description: surplusNote,
      });
      if (settleError) throw settleError;
      prepaidCreditApplied = roundToTwo(prepaidCreditApplied + Number((settlement as any)?.prepaid_credit_applied || 0));
      surplusCreditedToWallet = roundToTwo(surplusCreditedToWallet + Number((settlement as any)?.surplus_credited_to_wallet || 0));
      if (!settlement?.already_processed) {
        await addSharedPlayManualDiscount(input.bookingId, quote.manualDiscount, input.discountKind, quote.participantId);
      }
      settledParticipants.push(quote.participantName);
    }

    if (prepaidAvailable > 0 && !activeCreditRecipientId) {
      surplusCreditedToWallet = roundToTwo(
        surplusCreditedToWallet + (await creditRemainingSharedPlayPrepaidSurplus(input.bookingId, checkoutAt))
      );
    }

    return {
      success: true as const,
      settledParticipants,
      prepaidCreditApplied,
      surplusCreditedToWallet,
    };
  } catch (error: any) {
    console.error("Shared-play checkout-all error:", error);
    return {
      success: false as const,
      error: error.message || "Could not check out all participants.",
      settledParticipants
    };
  }
}

export async function linkSharedPlayParticipantToCustomer(bookingId: string, participantId: string, customerId: string) {
  await requireStaff();
  try {
    const { data: participant, error: participantError } = await supabaseAdmin
      .from("shared_play_participants")
      .select("id, customer_id, checked_out_at")
      .eq("id", participantId)
      .eq("booking_id", bookingId)
      .maybeSingle();
    if (participantError) throw participantError;
    if (!participant) throw new Error("Participant not found in this booking.");
    if (participant.checked_out_at && participant.customer_id) {
      throw new Error("A participant who has checked out cannot be relinked.");
    }

    const { data: customer, error: customerError } = await supabaseAdmin
      .from("customers")
      .select("id, name, phone")
      .eq("id", customerId)
      .maybeSingle();
    if (customerError) throw customerError;
    if (!customer) throw new Error("Customer account not found.");

    const { data: duplicate, error: duplicateError } = await supabaseAdmin
      .from("shared_play_participants")
      .select("id")
      .eq("booking_id", bookingId)
      .eq("customer_id", customerId)
      .neq("id", participantId)
      .maybeSingle();
    if (duplicateError) throw duplicateError;
    if (duplicate) throw new Error("That customer is already linked to another participant in this booking.");

    const { error: updateError } = await supabaseAdmin
      .from("shared_play_participants")
      .update({ customer_id: customerId })
      .eq("id", participantId)
      .eq("booking_id", bookingId);
    if (updateError) throw updateError;
    return {
      success: true as const,
      customerId: customer.id,
      customerName: customer.name,
      customerPhone: customer.phone,
    };
  } catch (error: any) {
    console.error("Link shared-play participant customer error:", error);
    return { success: false as const, error: error.message || "Could not link the customer account." };
  }
}

export async function checkOutSharedPlayParticipant(input: {
  bookingId: string;
  participantId: string;
  useWallet: boolean;
  cashAmount: number;
  upiAmount: number;
  cardAmount: number;
  idempotencyKey: string;
  discountKind: "value" | "percentage";
  discountValue: number;
  onlineCreditParticipantId?: string | null;
}) {
  await requireStaff();
  try {
    if (!input.idempotencyKey || input.idempotencyKey.length < 12) {
      throw new Error("Checkout request expired. Reopen the participant checkout.");
    }
    const frameCheck = await ensureNoActiveSharedPlayPlayers(input.bookingId, { allowOpenPlayers: true });
    if (!frameCheck.ok) {
      throw new Error(frameCheck.error);
    }
    if (input.onlineCreditParticipantId !== undefined) {
      const assignResult = await setSharedPlayOnlineCreditParticipant(
        input.bookingId,
        input.onlineCreditParticipantId
      );
      if (!assignResult.success) {
        throw new Error(assignResult.error);
      }
    }
    const quote = await sharedPlayParticipantCheckoutQuote(input.bookingId, input.participantId);
    if ((input.discountKind !== "value" && input.discountKind !== "percentage") || !Number.isFinite(input.discountValue) || input.discountValue < 0 ||
        (input.discountKind === "percentage" && input.discountValue > 100)) {
      throw new Error("Enter a valid discount amount or a percentage from 0 to 100.");
    }
    const manualDiscount = roundToTwo(input.discountKind === "percentage"
      ? quote.totalAmount * input.discountValue / 100
      : input.discountValue);
    if (manualDiscount > quote.totalAmount) throw new Error("Discount cannot exceed this participant's bill.");
    const discountedTotal = roundToTwo(quote.totalAmount - manualDiscount);
    const effectiveCreditParticipantId =
      input.onlineCreditParticipantId !== undefined
        ? input.onlineCreditParticipantId
        : quote.selectedCreditParticipantId;
    const applyPrepaidCredit =
      quote.prepaidAvailable > 0 && effectiveCreditParticipantId === input.participantId;
    const prepaid = computeSharedPlayPrepaidAllocation({
      prepaidAvailable: quote.prepaidAvailable,
      participantDue: discountedTotal,
      applyToParticipant: applyPrepaidCredit,
    });
    const walletAmount = input.useWallet ? Math.min(prepaid.remainingParticipantDue, quote.walletBalance) : 0;
    const externalAmount = roundToTwo(prepaid.remainingParticipantDue - walletAmount);
    const cashAmount = roundToTwo(Number(input.cashAmount));
    const upiAmount = roundToTwo(Number(input.upiAmount));
    const cardAmount = roundToTwo(Number(input.cardAmount));
    if (![cashAmount, upiAmount, cardAmount].every(Number.isFinite) || cashAmount < 0 || upiAmount < 0 || cardAmount < 0) {
      throw new Error("Enter valid cash, UPI, and card amounts.");
    }
    const externalPaid = roundToTwo(cashAmount + upiAmount + cardAmount);
    if (externalPaid > externalAmount + 0.01) {
      throw new Error(`Payment cannot exceed the remaining amount of ₹${externalAmount.toFixed(2)}.`);
    }
    if (externalPaid + walletAmount <= 0 && prepaid.remainingParticipantDue > 0) {
      throw new Error("Enter a payment greater than zero.");
    }
    const surplusNote = applyPrepaidCredit
      ? formatSharedPlayWalletSurplusNote({
          sessionDate: quote.sessionDate,
          appliedAmount: prepaid.applied,
          bookingNumber: quote.bookingNumber,
        })
      : null;
    const { data, error } = await supabaseAdmin.rpc("wallet_settle_shared_play_participant", {
      p_booking_id: input.bookingId,
      p_participant_id: input.participantId,
      p_charge_amount: discountedTotal,
      p_cash_amount: cashAmount,
      p_card_amount: cardAmount,
      p_upi_amount: upiAmount,
      p_use_wallet: input.useWallet,
      p_checkout_at: quote.checkoutAt,
      p_idempotency_key: input.idempotencyKey,
      p_apply_prepaid_credit: applyPrepaidCredit,
      p_credit_surplus_to_owner_wallet: applyPrepaidCredit,
      p_surplus_description: surplusNote,
    });
    if (error) throw error;
    if (!data?.already_processed) {
      await addSharedPlayManualDiscount(input.bookingId, manualDiscount, input.discountKind, input.participantId);
    }
    return {
      success: true as const,
      quote: { ...quote, totalAmount: discountedTotal, manualDiscount },
      payment: data,
      paidAmount: Number(data?.paid_amount || 0),
      prepaidCreditApplied: Number(data?.prepaid_credit_applied || 0),
      surplusCreditedToWallet: Number(data?.surplus_credited_to_wallet || 0),
      remainingDue: Number(data?.remaining_due || 0),
    };
  } catch (error: any) {
    console.error("Shared-play participant checkout error:", error);
    return { success: false as const, error: error.message || "Could not check out this participant." };
  }
}

export async function getCustomersForSharedPlay() {
  await requireStaff();
  try {
    const { data, error } = await supabaseAdmin
      .from("customers")
      .select("id, name, phone, email, photo_url")
      .order("name", { ascending: true });
    if (error) throw error;
    return { success: true as const, customers: data || [] };
  } catch (err: any) {
    console.error("Get shared-play customers error:", err);
    return {
      success: false as const,
      error: err.message || "Could not load customer profiles.",
      customers: [],
    };
  }
}

export async function linkSharedPlayParticipantToHourPack(
  bookingId: string,
  participantId: string,
  customerId: string
): Promise<
  | { success: true; customerName: string; hoursRemaining: number }
  | { success: false; error: string }
> {
  await requireStaff();
  try {
    if (!customerId) return { success: false, error: "Select a customer account." };

    const { data: booking, error: bookingError } = await supabaseAdmin
      .from("bookings")
      .select("walk_in_device_type_id")
      .eq("id", bookingId)
      .maybeSingle();
    if (bookingError) throw bookingError;
    if (!booking) return { success: false, error: "Booking not found." };

    let bookingDeviceTypeId = booking.walk_in_device_type_id as string | null;
    if (!bookingDeviceTypeId) {
      const { data: slot, error: slotError } = await supabaseAdmin
        .from("booking_device_slots")
        .select("device_id")
        .eq("booking_id", bookingId)
        .order("created_at", { ascending: true })
        .limit(1)
        .maybeSingle();
      if (slotError) throw slotError;
      if (slot?.device_id) {
        const { data: device, error: deviceError } = await supabaseAdmin
          .from("devices")
          .select("device_type_id")
          .eq("id", slot.device_id)
          .maybeSingle();
        if (deviceError) throw deviceError;
        bookingDeviceTypeId = device?.device_type_id ?? null;
      }
    }
    if (!bookingDeviceTypeId) {
      return { success: false, error: "Could not determine this booking's play category." };
    }

    const { data: participant, error: participantError } = await supabaseAdmin
      .from("shared_play_participants")
      .select("id")
      .eq("id", participantId)
      .eq("booking_id", bookingId)
      .maybeSingle();
    if (participantError) throw participantError;
    if (!participant) return { success: false, error: "That player is not on this booking." };

    const { data: customer, error: customerError } = await supabaseAdmin
      .from("customers")
      .select("id, name")
      .eq("id", customerId)
      .maybeSingle();
    if (customerError) throw customerError;
    if (!customer) return { success: false, error: "The selected customer account was not found." };

    const { data: pass, error: passError } = await supabaseAdmin
      .from("subscriptions")
      .select("hours_remaining_minutes, end_date, plan:subscription_plans!inner(name, plan_type, device_type_id)")
      .eq("customer_id", customer.id)
      .eq("status", "active")
      .lte("start_date", arenaToday())
      .gte("end_date", arenaToday())
      .gt("hours_remaining_minutes", 0)
      .order("end_date", { ascending: true })
      .order("created_at", { ascending: true });
    if (passError) throw passError;
    const eligiblePass = (pass || []).find((candidate: any) =>
      candidate.plan?.plan_type === "hour_pack" &&
      isHourPackEligibleForDevice(
        candidate.plan.device_type_id ?? null,
        bookingDeviceTypeId
      )
    );
    if (!eligiblePass) {
      return {
        success: false,
        error: "No active hour pack with time remaining matches this play category."
      };
    }

    const { error: linkError } = await supabaseAdmin
      .from("shared_play_participants")
      .update({ customer_id: customer.id })
      .eq("id", participantId)
      .eq("booking_id", bookingId);
    if (linkError) throw linkError;

    return {
      success: true,
      customerName: customer.name,
      hoursRemaining: Number(eligiblePass.hours_remaining_minutes || 0) / 60,
    };
  } catch (err: any) {
    console.error("Link shared-play player to hour pack error:", err);
    return { success: false, error: err.message || "Could not link this player's hour pack." };
  }
}

export async function getHourPackCustomersForSharedPlay(bookingId: string) {
  await requireStaff();
  try {
    const { data: booking, error: bookingError } = await supabaseAdmin
      .from("bookings")
      .select("walk_in_device_type_id")
      .eq("id", bookingId)
      .maybeSingle();
    if (bookingError) throw bookingError;
    if (!booking) return { success: false as const, error: "Booking not found.", customers: [] };

    let bookingDeviceTypeId = booking.walk_in_device_type_id as string | null;
    if (!bookingDeviceTypeId) {
      const { data: slot, error: slotError } = await supabaseAdmin
        .from("booking_device_slots")
        .select("device_id")
        .eq("booking_id", bookingId)
        .order("created_at", { ascending: true })
        .limit(1)
        .maybeSingle();
      if (slotError) throw slotError;
      if (slot?.device_id) {
        const { data: device, error: deviceError } = await supabaseAdmin
          .from("devices")
          .select("device_type_id")
          .eq("id", slot.device_id)
          .maybeSingle();
        if (deviceError) throw deviceError;
        bookingDeviceTypeId = device?.device_type_id ?? null;
      }
    }
    if (!bookingDeviceTypeId) {
      return {
        success: false as const,
        error: "Could not determine this booking's play category.",
        customers: [],
      };
    }

    type ActiveHourPackSubscription = {
      customer_id: string | null;
      subscription_plan_id: string | null;
      hours_remaining_minutes: number | null;
      end_date: string;
    };
    type HourPackPlan = {
      id: string;
      name: string;
      device_type_id: string | null;
      is_active: boolean;
      device_type: { display_name: string } | null;
    };
    type CustomerAccount = { id: string; name: string; phone: string; email: string | null };

    const { data: plans, error: plansError } = await supabaseAdmin
      .from("subscription_plans")
      .select("id, name, device_type_id, is_active, device_type:device_types(display_name)")
      .eq("plan_type", "hour_pack");
    if (plansError) throw plansError;
    if (!plans?.length) return { success: true as const, customers: [] };
    const hourPackPlans = (plans as HourPackPlan[]).filter((plan) =>
      plan.device_type_id === bookingDeviceTypeId ||
      (plan.device_type_id === null && !plan.is_active)
    );
    if (hourPackPlans.length === 0) return { success: true as const, customers: [] };
    const planById = new Map(hourPackPlans.map((plan) => [plan.id, plan]));
    const planIds = hourPackPlans.map((plan) => plan.id);

    const today = arenaToday();
    const { data: subscriptions, error: subscriptionsError } = await supabaseAdmin
      .from("subscriptions")
      .select("customer_id, subscription_plan_id, hours_remaining_minutes, end_date")
      .eq("status", "active")
      .lte("start_date", today)
      .gte("end_date", today)
      .gt("hours_remaining_minutes", 0)
      .in("subscription_plan_id", planIds);
    if (subscriptionsError) throw subscriptionsError;
    if (!subscriptions?.length) return { success: true as const, customers: [] };
    const activeSubscriptions = subscriptions as ActiveHourPackSubscription[];

    const eligibleSubscriptions = activeSubscriptions
      .filter((subscription) =>
        subscription.customer_id && planById.has(subscription.subscription_plan_id || "")
      )
      .sort((a, b) => a.end_date.localeCompare(b.end_date));
    const customerIds = [...new Set(
      eligibleSubscriptions.map((subscription) => subscription.customer_id!)
    )];
    if (customerIds.length === 0) return { success: true as const, customers: [] };

    const { data: customers, error: customersError } = await supabaseAdmin
      .from("customers")
      .select("id, name, phone, email")
      .in("id", customerIds)
      .order("name", { ascending: true });
    if (customersError) throw customersError;
    const customerAccounts = (customers || []) as CustomerAccount[];

    const subscriptionByCustomer = new Map<string, (typeof eligibleSubscriptions)[number]>();
    for (const subscription of eligibleSubscriptions) {
      if (subscription.customer_id && !subscriptionByCustomer.has(subscription.customer_id)) {
        subscriptionByCustomer.set(subscription.customer_id, subscription);
      }
    }

    return {
      success: true as const,
      customers: customerAccounts.flatMap((customer) => {
        const subscription = subscriptionByCustomer.get(customer.id);
        const plan = subscription ? planById.get(subscription.subscription_plan_id || "") : null;
        return subscription && plan ? [{
          id: customer.id,
          name: customer.name,
          phone: customer.phone,
          email: customer.email,
          remaining_minutes: Number(subscription.hours_remaining_minutes || 0),
          pack_name: plan.name,
          device_type_name: plan.device_type?.display_name ?? null,
          end_date: subscription.end_date,
        }] : [];
      }),
    };
  } catch (err: any) {
    console.error("Get shared-play hour-pack customers error:", err);
    return {
      success: false as const,
      error: err.message || "Could not load customers with active hour packs.",
      customers: [],
    };
  }
}

/** Apply interval extra-player charges and save the per-person split at checkout. */
async function saveSharedPlayShares(bookingId: string, endedAt: Date) {
  const { data: booking, error: bookingError } = await supabaseAdmin
    .from("bookings")
    .select("customer_phone, customer_name, checked_in_at, billed_on_actual_time, shared_play_enabled, device_subtotal, food_subtotal, accessories_subtotal, subscription_discount, promo_discount, happy_hour_discount, hour_pass_discount, manual_discount, total_amount, amount_paid, payment_status, booking_device_slots(id, hourly_rate, player_count, included_players, extra_player_charge, duration_hours, slot_total, extra_players_total)")
    .eq("id", bookingId)
    .maybeSingle();
  if (bookingError) throw bookingError;
  if (!booking) return;

  const slot = booking.booking_device_slots?.[0];
  if (!slot) return;
  const { data: participants, error: participantsError } = await supabaseAdmin
    .from("shared_play_participants")
    .select("id, name, customer_id, checked_out_at, settled_amount, manual_discount_amount")
    .eq("booking_id", bookingId);
  if (participantsError) throw participantsError;
  let playerRows = participants || [];
  if (
    playerRows.length === 0 &&
    !booking.shared_play_enabled &&
    Number(slot.player_count || 1) === 1 &&
    booking.checked_in_at
  ) {
    const { data: player, error: insertPlayerError } = await supabaseAdmin
      .from("shared_play_participants")
      .insert({
        booking_id: bookingId,
        name: String(booking.customer_name || "Player 1").trim() || "Player 1"
      })
      .select("id, name, customer_id")
      .single();
    if (insertPlayerError) throw insertPlayerError;
    playerRows = [player];
  }
  const participantIds = playerRows.map((row: any) => row.id);
  if (participantIds.length === 0) return;

  const { data: periodRows, error: periodsError } = await supabaseAdmin
    .from("shared_play_periods")
    .select("id, participant_id, started_at, ended_at, hourly_rate, extra_player_rate, included_players, frame_result")
    .in("participant_id", participantIds);
  if (periodsError) throw periodsError;
  let periods = periodRows || [];
  if (
    periods.length === 0 &&
    !booking.shared_play_enabled &&
    Number(slot.player_count || 1) === 1 &&
    booking.checked_in_at &&
    new Date(booking.checked_in_at) < endedAt
  ) {
    const { data: period, error: insertPeriodError } = await supabaseAdmin
      .from("shared_play_periods")
      .insert({
        participant_id: playerRows[0].id,
        started_at: booking.checked_in_at,
        ended_at: endedAt.toISOString()
      })
      .select("id, participant_id, started_at, ended_at, hourly_rate, extra_player_rate, included_players, frame_result")
      .single();
    if (insertPeriodError) throw insertPeriodError;
    periods = [period];
  }

  const bookedPlayer = playerRows.find(
    (row: any) => row.name.trim().toLowerCase() === String(booking.customer_name || "Player 1").trim().toLowerCase()
  );
  if (bookedPlayer && !bookedPlayer.customer_id && booking.customer_phone) {
    const normalizedPhone = String(booking.customer_phone).replace(/\D/g, "").slice(-10);
    const { data: customer, error: customerError } = await supabaseAdmin
      .from("customers")
      .select("id")
      .eq("phone", normalizedPhone)
      .maybeSingle();
    if (customerError) throw customerError;
    if (customer) {
      const { error: linkError } = await supabaseAdmin
        .from("shared_play_participants")
        .update({ customer_id: customer.id })
        .eq("id", bookedPlayer.id)
        .eq("booking_id", bookingId);
      if (linkError) throw linkError;
      bookedPlayer.customer_id = customer.id;
    }
  }

  const deviceSubtotal = Number(booking.device_subtotal || 0);
  const otherDiscounts = Math.min(
    deviceSubtotal,
    Number(booking.subscription_discount || 0) +
      Number(booking.promo_discount || 0) +
      Number(booking.happy_hour_discount || 0)
  );
  const shareableRatio = deviceSubtotal > 0
    ? Math.max(0, deviceSubtotal - otherDiscounts) / deviceSubtotal
    : 0;
  let hourPassDiscount = 0;

  if (!booking.shared_play_enabled) {
    if (Number(slot.player_count || 1) === 1 && bookedPlayer?.customer_id) {
      const playedMs = (periods || [])
        .filter((period: any) => period.participant_id === bookedPlayer.id)
        .reduce((total: number, period: any) => {
          const startedAt = new Date(period.started_at).getTime();
          const periodEnd = period.ended_at ? new Date(period.ended_at).getTime() : endedAt.getTime();
          return total + Math.max(0, periodEnd - startedAt);
        }, 0);
      const redeemed = await redeemHourPassesForBooking(bookingId, [{
        participantId: bookedPlayer.id,
        customerId: bookedPlayer.customer_id,
        playedMinutes: Math.ceil(playedMs / 60_000),
        playerShare: deviceSubtotal,
        shareableAmount: deviceSubtotal * shareableRatio,
      }]);
      hourPassDiscount = redeemed.get(bookedPlayer.id)?.amountCovered || 0;
      const totalAmount = Math.max(0, roundToTwo(
        deviceSubtotal + Number(booking.food_subtotal || 0) + Number(booking.accessories_subtotal || 0) -
          otherDiscounts - hourPassDiscount - Number(booking.manual_discount || 0)
      ));
      const { error: bookingUpdateError } = await supabaseAdmin
        .from("bookings")
        .update({
          hour_pass_discount: hourPassDiscount,
          total_amount: totalAmount,
          payment_status: booking.billed_on_actual_time === true && totalAmount <= MONEY_EPSILON && Number(booking.amount_paid || 0) <= MONEY_EPSILON
            ? "pending"
            : settlementStatus({
                amountPaid: Number(booking.amount_paid || 0),
                total: totalAmount
              }),
          updated_at: new Date().toISOString()
        })
        .eq("id", bookingId);
      if (bookingUpdateError) throw bookingUpdateError;
      const { error: playerUpdateError } = await supabaseAdmin
        .from("shared_play_participants")
        .update({ billed_amount: Math.max(0, deviceSubtotal - hourPassDiscount) })
        .eq("id", bookedPlayer.id);
      if (playerUpdateError) throw playerUpdateError;
    }
    return;
  }

  const calculation = calculateSharedPlayShares(
    periods || [],
    Number(slot.hourly_rate || 0),
    Number(slot.extra_player_charge || 0),
    Number(slot.included_players || 1),
    null,
    endedAt
  );

  const { error: slotUpdateError } = await supabaseAdmin
    .from("booking_device_slots")
    .update({
      slot_total: calculation.deviceCharges,
      extra_players_total: calculation.extraPlayersTotal,
      duration_hours: roundToTwo(calculation.trackedHours)
    })
    .eq("id", slot.id);
  if (slotUpdateError) throw slotUpdateError;

  const sharedDeviceSubtotal = roundToTwo(calculation.deviceCharges + calculation.extraPlayersTotal);
  const sharedShareableRatio = sharedDeviceSubtotal > 0
    ? Math.max(0, sharedDeviceSubtotal - Math.min(sharedDeviceSubtotal, otherDiscounts)) / sharedDeviceSubtotal
    : 0;
  const byParticipant = new Map(calculation.shares.map(share => [share.participantId, share.amount]));
  const passPlayers = playerRows.flatMap((participant: any) => {
    if (!participant.customer_id) return [];
    const playerPeriods = (periods || []).filter(
      (period: any) => period.participant_id === participant.id
    );
    const playedMs = playerPeriods.reduce((total: number, period: any) => {
      const startedAt = new Date(period.started_at).getTime();
      const periodEnd = period.ended_at ? new Date(period.ended_at).getTime() : endedAt.getTime();
      return total + Math.max(0, periodEnd - startedAt);
    }, 0);
    const share = byParticipant.get(participant.id) || 0;
    return [{
      participantId: participant.id,
      customerId: participant.customer_id,
      playedMinutes: Math.ceil(playedMs / 60_000),
      playerShare: share,
      shareableAmount: share * sharedShareableRatio,
    }];
  });
  const redeemed = await redeemHourPassesForBooking(bookingId, passPlayers);
  hourPassDiscount = roundToTwo(
    [...redeemed.values()].reduce((total, use) => total + use.amountCovered, 0)
  );
  const totalDiscount = otherDiscounts + hourPassDiscount;
  const totalAmount = Math.max(0, roundToTwo(
    sharedDeviceSubtotal + Number(booking.food_subtotal || 0) + Number(booking.accessories_subtotal || 0) - totalDiscount - Number(booking.manual_discount || 0)
  ));
  const { error: bookingUpdateError } = await supabaseAdmin
    .from("bookings")
    .update({
      device_subtotal: sharedDeviceSubtotal,
      hour_pass_discount: hourPassDiscount,
      total_amount: totalAmount,
      payment_status: booking.billed_on_actual_time === true && totalAmount <= MONEY_EPSILON && Number(booking.amount_paid || 0) <= MONEY_EPSILON
        ? "pending"
        : settlementStatus({
            amountPaid: Number(booking.amount_paid || 0),
            total: totalAmount
          }),
      updated_at: new Date().toISOString()
    })
    .eq("id", bookingId);
  if (bookingUpdateError) throw bookingUpdateError;

  const { data: extraLines, error: extraLinesError } = await supabaseAdmin
    .from("booking_line_items")
    .select("id, line_total, is_paid")
    .eq("booking_id", bookingId)
    .eq("item_type", "extra_players")
    .order("display_order", { ascending: true });
  if (extraLinesError) throw extraLinesError;
  if (calculation.extraPlayersTotal > 0) {
    const lineItem = {
      description: "Shared play extra-player charges",
      quantity: 1,
      unit_price: calculation.extraPlayersTotal,
      line_total: calculation.extraPlayersTotal,
      is_paid: false
    };
    if (extraLines?.length) {
      const originalLine = extraLines[0] as any;
      const { error } = await supabaseAdmin.from("booking_line_items").update({
        ...lineItem,
        is_paid: Number(originalLine.line_total) === calculation.extraPlayersTotal
          ? originalLine.is_paid
          : false
      }).eq("id", originalLine.id);
      if (error) throw error;
      if (extraLines.length > 1) {
        const { error: deleteError } = await supabaseAdmin
          .from("booking_line_items")
          .delete()
          .in("id", extraLines.slice(1).map((row: any) => row.id));
        if (deleteError) throw deleteError;
      }
    } else {
      const { error } = await supabaseAdmin.from("booking_line_items").insert({
        booking_id: bookingId,
        item_type: "extra_players",
        ...lineItem,
        added_by: "admin",
        display_order: 2
      });
      if (error) throw error;
    }
  } else if (extraLines?.length) {
    const { error } = await supabaseAdmin
      .from("booking_line_items")
      .delete()
      .in("id", extraLines.map((row: any) => row.id));
    if (error) throw error;
  }

  const participantIdsForFood = playerRows.map((participant: any) => participant.id);
  const [participantFoodRes, participantAccessoriesRes] = participantIdsForFood.length > 0
    ? await Promise.all([
        supabaseAdmin
          .from("booking_food_items")
          .select("participant_id, line_total")
          .in("participant_id", participantIdsForFood),
        supabaseAdmin
          .from("booking_accessory_items")
          .select("participant_id, line_total")
          .in("participant_id", participantIdsForFood),
      ])
    : [{ data: [], error: null }, { data: [], error: null }];
  if (participantFoodRes.error) throw participantFoodRes.error;
  if (participantAccessoriesRes.error) throw participantAccessoriesRes.error;
  const participantExtrasById = new Map<string, number>();
  for (const item of [...(participantFoodRes.data || []), ...(participantAccessoriesRes.data || [])]) {
    if (!item.participant_id) continue;
    participantExtrasById.set(item.participant_id, roundToTwo(
      (participantExtrasById.get(item.participant_id) || 0) + Number(item.line_total || 0)
    ));
  }

  // Include participants with no timed interval so their assigned food is still due.
  for (const player of playerRows) {
    const shareAmount = byParticipant.get(player.id) || 0;
    const billedAmount = Math.max(0, roundToTwo(
      shareAmount * sharedShareableRatio - (redeemed.get(player.id)?.amountCovered || 0)
    ));
    const participantUpdate: Record<string, number> = { billed_amount: billedAmount };
    if (player.checked_out_at) {
      participantUpdate.charge_amount = Math.max(0, roundToTwo(
        billedAmount + (participantExtrasById.get(player.id) || 0) - Number(player.manual_discount_amount || 0)
      ));
    }
    const { error } = await supabaseAdmin
      .from("shared_play_participants")
      .update(participantUpdate)
      .eq("id", player.id);
    if (error) throw error;
  }
}

async function computeBookingStatsFromRows(
  statusCounts: any[],
  effectiveFilters: Pick<BookingFilters, "dateFrom" | "dateTo" | "businessWindow">
) {
  const { startMs: revenueWindowStartMs, endMs: revenueWindowEndMs, label: businessWindowLabel } =
    getRevenueWindowBounds(effectiveFilters);

  let walletTopUpsQuery = supabaseAdmin
    .from("wallet_transactions")
    .select("paid_amount, created_at")
    .eq("kind", "top_up")
    .eq("direction", "credit")
    .gt("paid_amount", 0);
  if (revenueWindowStartMs !== null) {
    walletTopUpsQuery = walletTopUpsQuery.gte("created_at", new Date(revenueWindowStartMs).toISOString());
  }
  if (revenueWindowEndMs !== null) {
    walletTopUpsQuery = walletTopUpsQuery.lt("created_at", new Date(revenueWindowEndMs).toISOString());
  }

  let accessorySalesQuery = supabaseAdmin
    .from("accessory_sales")
    .select("id, sale_number, product_name, category, quantity, customer_name, paid_amount, payment_method, cash_amount, upi_amount, card_amount, other_amount, created_at")
    .gt("paid_amount", 0)
    .order("created_at", { ascending: false });
  if (revenueWindowStartMs !== null) {
    accessorySalesQuery = accessorySalesQuery.gte("created_at", new Date(revenueWindowStartMs).toISOString());
  }
  if (revenueWindowEndMs !== null) {
    accessorySalesQuery = accessorySalesQuery.lt("created_at", new Date(revenueWindowEndMs).toISOString());
  }

  const [
    { data: walletTopUps, error: walletTopUpsError },
    { data: accessorySales, error: accessorySalesError },
  ] = await Promise.all([walletTopUpsQuery, accessorySalesQuery]);

  if (walletTopUpsError) throw walletTopUpsError;
  if (accessorySalesError) throw accessorySalesError;

  let bookingRevenueInWindow = 0;
  let bookingAccessoryRevenueInWindow = 0;
  const bookingAccessorySalesList: any[] = [];
  for (const booking of statusCounts || []) {
    const paidNonWallet = Math.max(0, Number(booking.amount_paid || 0) - Number(booking.wallet_amount || 0));
    const split = revenueSplit({
      deviceSubtotal: booking.device_subtotal,
      foodSubtotal: booking.food_subtotal,
      accessoriesSubtotal: booking.accessories_subtotal,
      subscriptionDiscount: booking.subscription_discount,
      promoDiscount: booking.promo_discount,
      happyHourDiscount: booking.happy_hour_discount,
      hourPassDiscount: booking.hour_pass_discount,
      amountPaid: paidNonWallet,
    });
    bookingRevenueInWindow += split.deviceCollected + split.foodCollected;
    if (split.accessoriesCollected > 0) {
      bookingAccessoryRevenueInWindow += split.accessoriesCollected;
      const accItems = booking.booking_accessory_items || [];
      const label = accItems.length > 0
        ? accItems.map((item: any) => `${item.item_name}${Number(item.quantity || 1) > 1 ? ` ×${item.quantity}` : ""}`).join(", ")
        : `Booking Accessories (${booking.booking_number || "Booking"})`;
      bookingAccessorySalesList.push({
        id: `booking-acc-${booking.id}`,
        product_name: label,
        quantity: 1,
        customer_name: booking.customer_name || "Customer",
        created_at: booking.checked_in_at || booking.created_at,
        payment_method: null,
        paid_amount: split.accessoriesCollected,
      });
    }
  }
  const walletRevenueInWindow = (walletTopUps || []).reduce((sum: number, sale: any) => {
    return sum + Number(sale.paid_amount || 0);
  }, 0);
  const accessoryRevenueToday =
    bookingAccessoryRevenueInWindow +
    (accessorySales || []).reduce((sum: number, sale: any) => sum + Number(sale.paid_amount || 0), 0);
  const businessDayRevenue = bookingRevenueInWindow + walletRevenueInWindow;
  const directAccessorySales = (accessorySales || []).map((sale: any) => {
    const methods = [
      Number(sale.upi_amount || 0) > 0 ? "UPI" : null,
      Number(sale.cash_amount || 0) > 0 ? "CASH" : null,
      Number(sale.card_amount || 0) > 0 ? "CARD" : null,
      Number(sale.other_amount || 0) > 0 ? "OTHER" : null,
    ].filter(Boolean) as string[];
    return {
      ...sale,
      payment_method: methods.length > 0 ? methods.join(" + ") : sale.payment_method,
    };
  });
  const combinedAccessorySales = [...bookingAccessorySalesList, ...directAccessorySales];

  const grouped = (statusCounts || []).reduce((acc: any, item: any) => {
    acc[item.status] = (acc[item.status] || 0) + 1;
    return acc;
  }, {});

  return {
    total: statusCounts?.length || 0,
    confirmed: grouped.confirmed || 0,
    checked_in: grouped.checked_in || 0,
    completed: grouped.completed || 0,
    cancelled: grouped.cancelled || 0,
    locked: grouped.locked || 0,
    businessDayRevenue,
    accessoryRevenueToday,
    accessorySales: combinedAccessorySales,
    businessWindowLabel,
  };
}

export async function getBookingStats(
  filters?: Pick<BookingFilters, "dateFrom" | "dateTo" | "businessWindow">
) {
  await requireStaff();

  try {
    const effectiveFilters = filters ?? {
      dateFrom: getActiveBusinessDate(),
      dateTo: getActiveBusinessDate(),
      businessWindow: true,
    };

    const statusCounts = await fetchBookingsInWindow(
      "id, booking_number, customer_name, status, amount_paid, wallet_amount, device_subtotal, food_subtotal, accessories_subtotal, subscription_discount, promo_discount, happy_hour_discount, hour_pass_discount, created_at, checked_in_at, booking_device_slots(slot_date, slot_start_time), booking_accessory_items(item_name, quantity)",
      { ...effectiveFilters, status: "all" }
    );
    const stats = await computeBookingStatsFromRows(statusCounts, effectiveFilters);

    return { success: true, stats };
  } catch (err: any) {
    console.error("Get booking stats error:", err);
    return { success: false, error: err.message, stats: null };
  }
}

async function syncCheckedOutParticipantCharges(bookingId: string, participantIds: string[]) {
  const uniqueIds = [...new Set(participantIds.filter(Boolean))];
  if (uniqueIds.length === 0) return;

  const { data: participants, error: participantsError } = await supabaseAdmin
    .from("shared_play_participants")
    .select("id, billed_amount, manual_discount_amount, checked_out_at")
    .eq("booking_id", bookingId)
    .in("id", uniqueIds);
  if (participantsError) throw participantsError;

  const checkedOut = (participants || []).filter((row: any) => Boolean(row.checked_out_at));
  if (checkedOut.length === 0) return;

  const checkedOutIds = checkedOut.map((row: any) => row.id);
  const [foodRes, accessoriesRes] = await Promise.all([
    supabaseAdmin
      .from("booking_food_items")
      .select("participant_id, line_total")
      .in("participant_id", checkedOutIds)
      .eq("booking_id", bookingId),
    supabaseAdmin
      .from("booking_accessory_items")
      .select("participant_id, line_total")
      .in("participant_id", checkedOutIds)
      .eq("booking_id", bookingId),
  ]);
  if (foodRes.error) throw foodRes.error;
  if (accessoriesRes.error) throw accessoriesRes.error;

  const extrasByParticipant = new Map<string, number>();
  for (const row of [...(foodRes.data || []), ...(accessoriesRes.data || [])]) {
    if (!row.participant_id) continue;
    extrasByParticipant.set(
      row.participant_id,
      roundToTwo((extrasByParticipant.get(row.participant_id) || 0) + Number(row.line_total || 0))
    );
  }

  for (const participant of checkedOut) {
    const chargeAmount = Math.max(
      0,
      roundToTwo(
        Number(participant.billed_amount || 0) +
          (extrasByParticipant.get(participant.id) || 0) -
          Number(participant.manual_discount_amount || 0)
      )
    );
    const { error: updateError } = await supabaseAdmin
      .from("shared_play_participants")
      .update({ charge_amount: chargeAmount })
      .eq("id", participant.id)
      .eq("booking_id", bookingId);
    if (updateError) throw updateError;
  }
}

export async function addFoodToBooking(
  bookingId: string,
  items: Array<{
    menuItemId: string;
    itemName: string;
    itemCategory: string;
    quantity: number;
    unitPrice: number;
    participantId?: string | null;
  }>
) {
  await requireStaff();

  try {
    const arenaSettings = await getArenaSettings();
    if (!arenaSettings.foodEnabled) {
      return { success: false, error: "Food ordering is currently disabled in Arena Settings." };
    }

    // A fully prepaid booking may still receive add-ons while checked in or just
    // completed. Preserve its original payment as amount_paid; the new order then
    // opens a balance due for those add-ons. Cancelled/refunded bookings are closed.
    const { data: subject, error: subjectError } = await supabaseAdmin
      .from("bookings")
      .select("status, payment_status, amount_paid, total_amount, billed_on_actual_time, completed_at, shared_play_enabled")
      .eq("id", bookingId)
      .maybeSingle();

    if (subjectError) throw subjectError;
    if (!subject) return { success: false, error: "Booking not found." };
    const subjectPaymentStatus = derivePaymentStatus(
      Number(subject.total_amount || 0),
      Number(subject.amount_paid || 0),
      subject.payment_status,
      subject.billed_on_actual_time === true && !subject.completed_at,
      subject.billed_on_actual_time === true
    );
    if (
      subject.status === "cancelled" ||
      (subjectPaymentStatus === "paid" && !["checked_in", "completed"].includes(subject.status)) ||
      subjectPaymentStatus === "refunded"
    ) {
      return {
        success: false,
        error: subject.status === "cancelled"
          ? "This booking is cancelled. Food can no longer be added."
          : "This booking is fully settled. Food can no longer be added."
      };
    }

    const assignedParticipantIds = [...new Set(items.map((item) => item.participantId).filter(Boolean))] as string[];
    if (assignedParticipantIds.length > 0) {
      const { data: participants, error: participantsError } = await supabaseAdmin
        .from("shared_play_participants")
        .select("id, checked_out_at")
        .eq("booking_id", bookingId)
        .in("id", assignedParticipantIds);
      if (participantsError) throw participantsError;
      if (participants?.length !== assignedParticipantIds.length) throw new Error("Food must be assigned to someone in this booking.");
      if (subject.status !== "completed" && participants.some((participant: any) => participant.checked_out_at)) {
        throw new Error("Food cannot be added to a participant who has checked out.");
      }
    }
    if (items.some((item) => !item.participantId)) {
      const { data: bookingKind, error: bookingKindError } = await supabaseAdmin
        .from("bookings")
        .select("shared_play_enabled")
        .eq("id", bookingId)
        .single();
      if (bookingKindError) throw bookingKindError;
      if (bookingKind.shared_play_enabled) {
        return { success: false, error: "Assign each shared-play food item to a participant." };
      }
    }

    // VALIDATION: Check stock availability before adding
    const itemIds = items.map(item => item.menuItemId);
    const { data: menuItems, error: menuError } = await supabaseAdmin
      .from("menu_items")
      .select("id, name, quantity, status")
      .in("id", itemIds);

    if (menuError) throw menuError;

    // Validate each item
    const unavailableItems: string[] = [];
    const insufficientStock: string[] = [];

    for (const orderItem of items) {
      const menuItem = menuItems?.find((m: any) => m.id === orderItem.menuItemId);

      if (!menuItem) {
        unavailableItems.push(orderItem.itemName);
        continue;
      }

      if (menuItem.status !== "available") {
        unavailableItems.push(menuItem.name);
        continue;
      }

      if (menuItem.quantity < orderItem.quantity) {
        insufficientStock.push(
          `${menuItem.name} (Available: ${menuItem.quantity}, Requested: ${orderItem.quantity})`
        );
      }
    }

    // If validation fails, return error
    if (unavailableItems.length > 0 || insufficientStock.length > 0) {
      let errorMessage = "Cannot add food items:\n";
      if (unavailableItems.length > 0) {
        errorMessage += `Unavailable: ${unavailableItems.join(", ")}\n`;
      }
      if (insufficientStock.length > 0) {
        errorMessage += `Insufficient stock: ${insufficientStock.join(", ")}`;
      }
      return { success: false, error: errorMessage };
    }

    // Keep adding the same pending order for the same customer/participant as
    // one quantity line. Once kitchen work has started, a new order remains a
    // separate line so its preparation status stays clear.
    const itemsToInsert: typeof items = [];
    for (const item of items) {
      let existingQuery = supabaseAdmin
        .from("booking_food_items")
        .select("id, quantity, unit_price, line_total")
        .eq("booking_id", bookingId)
        .eq("menu_item_id", item.menuItemId)
        .eq("status", "pending")
        .order("created_at", { ascending: false })
        .limit(1);
      existingQuery = item.participantId
        ? existingQuery.eq("participant_id", item.participantId)
        : existingQuery.is("participant_id", null);
      const { data: existingRows, error: existingError } = await existingQuery;
      if (existingError) throw existingError;
      const existing = existingRows?.[0];

      if (!existing) {
        itemsToInsert.push(item);
        continue;
      }

      const { data: existingLines, error: existingLineError } = await supabaseAdmin
        .from("booking_line_items")
        .select("id")
        .eq("booking_id", bookingId)
        .eq("food_item_id", existing.id)
        .eq("item_type", "food")
        .eq("added_by", "admin")
        .eq("is_paid", false)
        .limit(1);
      if (existingLineError) throw existingLineError;
      const existingLine = existingLines?.[0];
      if (!existingLine) {
        itemsToInsert.push(item);
        continue;
      }

      const nextQuantity = Number(existing.quantity) + item.quantity;
      const nextLineTotal = roundToTwo(Number(existing.unit_price) * nextQuantity);
      const { error: foodUpdateError } = await supabaseAdmin
        .from("booking_food_items")
        .update({ quantity: nextQuantity, line_total: nextLineTotal })
        .eq("id", existing.id)
        .eq("booking_id", bookingId);
      if (foodUpdateError) throw foodUpdateError;

      const { error: lineUpdateError } = await supabaseAdmin
        .from("booking_line_items")
        .update({ quantity: nextQuantity, line_total: nextLineTotal })
        .eq("id", existingLine.id);
      if (lineUpdateError) throw lineUpdateError;
    }

    // Calculate new food subtotal. Existing-row updates above fire the same
    // subtotal trigger; inserts below do too.
    const foodLineItems = itemsToInsert.map((item) => ({
      booking_id: bookingId,
      menu_item_id: item.menuItemId,
      item_name: item.itemName,
      item_category: item.itemCategory,
      quantity: item.quantity,
      unit_price: item.unitPrice,
      line_total: item.unitPrice * item.quantity,
      participant_id: item.participantId || null,
      status: "pending"
    }));

    const { data: foodItems, error: foodError } = foodLineItems.length
      ? await supabaseAdmin.from("booking_food_items").insert(foodLineItems).select()
      : { data: [], error: null };

    if (foodError) throw foodError;

    /**
     * The insert above already fired `sync_booking_food_subtotal`, which sums the
     * booking's food rows and rewrites `food_subtotal` and `total_amount` as
     * `device + food - discounts`. So these figures already include what was just
     * added, and the job here is to read them, not to work them out again.
     *
     * Adding the new items on top of this read is exactly what went wrong: ₹100 of
     * food landed on the bill as ₹200, and a walk-in - whose device charge is zero
     * until checkout - showed a total made entirely of food counted twice.
     *
     * Note what is *not* in the sum: player count. Food is billed per item, at
     * menu price, however many people are at the table.
     */
    const { data: booking, error: bookingError } = await supabaseAdmin
      .from("bookings")
      .select("food_subtotal, total_amount, amount_paid")
      .eq("id", bookingId)
      .single();

    if (bookingError) throw bookingError;

    const newFoodSubtotal = Number(booking.food_subtotal || 0);
    const newTotal = Number(booking.total_amount || 0);
    const amountPaid = Number(booking.amount_paid || 0);

    // Get current display_order for line items
    const { data: existingLineItems } = await supabaseAdmin
      .from("booking_line_items")
      .select("display_order")
      .eq("booking_id", bookingId)
      .order("display_order", { ascending: false })
      .limit(1);

    const startingOrder = (existingLineItems?.[0]?.display_order || 0) + 1;

    // Create line items for the food (for audit trail)
    const bookingLineItems = itemsToInsert.map((item, index) => ({
      booking_id: bookingId,
      food_item_id: foodItems?.[index]?.id || null,
      item_type: 'food',
      description: item.itemName,
      quantity: item.quantity,
      unit_price: item.unitPrice,
      line_total: item.unitPrice * item.quantity,
      reference_id: item.menuItemId,
      reference_type: 'menu_item',
      added_by: 'admin',
      is_paid: false, // Food added by admin is unpaid
      display_order: startingOrder + index
    }));

    const { error: lineItemsError } = bookingLineItems.length
      ? await supabaseAdmin.from("booking_line_items").insert(bookingLineItems)
      : { error: null };

    if (lineItemsError) throw lineItemsError;

    // Device paid, food unpaid, is exactly what `partial` is for.
    const newPaymentStatus = settlementStatus({ amountPaid, total: newTotal });

    // Only the payment status is this function's to set - the money columns belong
    // to the trigger, and writing them here is what double-counted the food.
    const { error: updateError } = await supabaseAdmin
      .from("bookings")
      .update({
        payment_status: newPaymentStatus,
        updated_at: new Date().toISOString()
      })
      .eq("id", bookingId);

    if (updateError) throw updateError;

    await syncCheckedOutParticipantCharges(bookingId, assignedParticipantIds);

    // Decrement inventory for each item
    for (const item of items) {
      const { data: success, error: inventoryError } = await supabaseAdmin.rpc(
        "decrement_menu_item_quantity",
        {
          item_id: item.menuItemId,
          decrement_by: item.quantity,
        }
      );

      if (inventoryError || !success) {
        console.error("Inventory update error:", inventoryError || "Insufficient stock");
        // Log for monitoring but don't fail the order
        // (validation already happened above)
      }
    }

    invalidateCacheTag(CACHE_TAGS.menuItems);
    return { success: true, foodItems, newTotal };
  } catch (err: any) {
    console.error("Add food to booking error:", err);
    return { success: false, error: err.message };
  }
}

/** Increase an existing unpaid food line by one. */
export async function increaseFoodItemQuantity(bookingId: string, foodItemId: string) {
  await requireStaff();

  let reservedStockFor: string | null = null;
  let updatedLineItem: { id: string; quantity: number; line_total: number } | null = null;
  let updatedFoodItem: { id: string; quantity: number; line_total: number } | null = null;

  try {
    const arenaSettings = await getArenaSettings();
    if (!arenaSettings.foodEnabled) {
      return { success: false, error: "Food ordering is currently disabled in Arena Settings." };
    }

    const { data: foodItem, error: foodItemError } = await supabaseAdmin
      .from("booking_food_items")
      .select("id, booking_id, menu_item_id, item_name, quantity, unit_price, line_total, participant_id")
      .eq("id", foodItemId)
      .eq("booking_id", bookingId)
      .maybeSingle();

    if (foodItemError) throw foodItemError;
    if (!foodItem) return { success: false, error: "That food item is no longer on this booking." };
    if (!foodItem.menu_item_id) {
      return { success: false, error: "This menu item is no longer in inventory." };
    }

    const { data: booking, error: bookingError } = await supabaseAdmin
      .from("bookings")
      .select("status, payment_status, total_amount, amount_paid, billed_on_actual_time, completed_at")
      .eq("id", bookingId)
      .single();

    if (bookingError) throw bookingError;
    const paymentStatus = derivePaymentStatus(
      Number(booking.total_amount || 0),
      Number(booking.amount_paid || 0),
      booking.payment_status,
      booking.billed_on_actual_time === true && !booking.completed_at,
      booking.billed_on_actual_time === true
    );
    if (booking.status === "cancelled" || paymentStatus === "paid" || paymentStatus === "refunded") {
      return {
        success: false,
        error: booking.status === "cancelled"
          ? "This booking is cancelled. Food can no longer be changed."
          : "This booking is fully settled. Food can no longer be changed."
      };
    }

    let lineQuery = supabaseAdmin
      .from("booking_line_items")
      .select("id, quantity, line_total")
      .eq("booking_id", bookingId)
      .eq("item_type", "food")
      .eq("is_paid", false)
      .eq("quantity", foodItem.quantity)
      .order("display_order", { ascending: false })
      .limit(1);
    lineQuery = lineQuery.eq("reference_id", foodItem.menu_item_id);
    const { data: lineItems, error: lineError } = await lineQuery;
    if (lineError) throw lineError;
    const lineItem = lineItems?.[0];
    if (!lineItem) {
      return { success: false, error: "Only unpaid food items can be increased." };
    }

    const { data: menuItem, error: menuError } = await supabaseAdmin
      .from("menu_items")
      .select("id, name, quantity, status")
      .eq("id", foodItem.menu_item_id)
      .maybeSingle();
    if (menuError) throw menuError;
    if (!menuItem || menuItem.status !== "available") {
      return { success: false, error: `${foodItem.item_name} is no longer available.` };
    }
    if (Number(menuItem.quantity) < 1) {
      return { success: false, error: `No ${foodItem.item_name} stock is available.` };
    }

    const { error: stockError } = await supabaseAdmin.rpc("decrement_menu_item_quantity", {
      item_id: foodItem.menu_item_id,
      decrement_by: 1
    });
    if (stockError) throw stockError;
    reservedStockFor = foodItem.menu_item_id;

    const nextQuantity = Number(foodItem.quantity) + 1;
    const nextLineTotal = roundToTwo(Number(foodItem.line_total || 0) + Number(foodItem.unit_price));
    const { error: lineUpdateError } = await supabaseAdmin
      .from("booking_line_items")
      .update({ quantity: nextQuantity, line_total: nextLineTotal })
      .eq("id", lineItem.id);
    if (lineUpdateError) throw lineUpdateError;
    updatedLineItem = {
      id: lineItem.id,
      quantity: Number(lineItem.quantity),
      line_total: Number(lineItem.line_total)
    };

    const { error: foodUpdateError } = await supabaseAdmin
      .from("booking_food_items")
      .update({ quantity: nextQuantity, line_total: nextLineTotal })
      .eq("id", foodItem.id)
      .eq("booking_id", bookingId);
    if (foodUpdateError) throw foodUpdateError;
    updatedFoodItem = {
      id: foodItem.id,
      quantity: Number(foodItem.quantity),
      line_total: Number(foodItem.line_total)
    };

    const { data: updatedBooking, error: updatedBookingError } = await supabaseAdmin
      .from("bookings")
      .select("total_amount, amount_paid")
      .eq("id", bookingId)
      .single();
    if (updatedBookingError) throw updatedBookingError;

    const newPaymentStatus = settlementStatus({
      amountPaid: Number(updatedBooking.amount_paid || 0),
      total: Number(updatedBooking.total_amount || 0)
    });
    const { error: statusError } = await supabaseAdmin
      .from("bookings")
      .update({ payment_status: newPaymentStatus, updated_at: new Date().toISOString() })
      .eq("id", bookingId);
    if (statusError) throw statusError;

    if (foodItem.participant_id) {
      await syncCheckedOutParticipantCharges(bookingId, [foodItem.participant_id]);
    }

    invalidateCacheTag(CACHE_TAGS.menuItems);
    return { success: true, newTotal: Number(updatedBooking.total_amount || 0), quantity: nextQuantity };
  } catch (err: any) {
    if (updatedFoodItem) {
      const { error } = await supabaseAdmin
        .from("booking_food_items")
        .update({ quantity: updatedFoodItem.quantity, line_total: updatedFoodItem.line_total })
        .eq("id", updatedFoodItem.id)
        .eq("booking_id", bookingId);
      if (error) console.error("Could not roll back booking food item:", error);
    }
    if (updatedLineItem) {
      const { error } = await supabaseAdmin
        .from("booking_line_items")
        .update({ quantity: updatedLineItem.quantity, line_total: updatedLineItem.line_total })
        .eq("id", updatedLineItem.id);
      if (error) console.error("Could not roll back food billing line:", error);
    }
    if (reservedStockFor) {
      const { error } = await supabaseAdmin.rpc("increment_menu_item_quantity", {
        item_id: reservedStockFor,
        increment_by: 1
      });
      if (error) console.error("Could not restore food inventory:", error);
    }
    console.error("Increase food item quantity error:", err);
    return { success: false, error: err.message };
  }
}

/** Decrease an existing unpaid, admin-added food line by one. */
export async function decreaseFoodItemQuantity(bookingId: string, foodItemId: string) {
  await requireStaff();

  let restoredStockFor: string | null = null;
  let updatedLineItem: { id: string; quantity: number; line_total: number } | null = null;
  let updatedFoodItem: { id: string; quantity: number; line_total: number } | null = null;

  try {
    const arenaSettings = await getArenaSettings();
    if (!arenaSettings.foodEnabled) {
      return { success: false, error: "Food ordering is currently disabled in Arena Settings." };
    }

    const { data: foodItem, error: foodItemError } = await supabaseAdmin
      .from("booking_food_items")
      .select("id, booking_id, menu_item_id, item_name, quantity, unit_price, line_total, participant_id")
      .eq("id", foodItemId)
      .eq("booking_id", bookingId)
      .maybeSingle();

    if (foodItemError) throw foodItemError;
    if (!foodItem) return { success: false, error: "That food item is no longer on this booking." };
    if (Number(foodItem.quantity) <= 1) {
      return { success: false, error: "Use the remove button to remove the last item." };
    }
    if (!foodItem.menu_item_id) {
      return { success: false, error: "This menu item is no longer in inventory." };
    }

    const { data: booking, error: bookingError } = await supabaseAdmin
      .from("bookings")
      .select("status, payment_status, total_amount, amount_paid, billed_on_actual_time, completed_at")
      .eq("id", bookingId)
      .single();
    if (bookingError) throw bookingError;

    const paymentStatus = derivePaymentStatus(
      Number(booking.total_amount || 0),
      Number(booking.amount_paid || 0),
      booking.payment_status,
      booking.billed_on_actual_time === true && !booking.completed_at,
      booking.billed_on_actual_time === true
    );
    if (booking.status === "cancelled" || paymentStatus === "paid" || paymentStatus === "refunded") {
      return {
        success: false,
        error: booking.status === "cancelled"
          ? "This booking is cancelled. Food can no longer be changed."
          : "This booking is fully settled. Food can no longer be changed."
      };
    }

    const { data: lineItems, error: lineError } = await supabaseAdmin
      .from("booking_line_items")
      .select("id, quantity, line_total")
      .eq("booking_id", bookingId)
      .eq("item_type", "food")
      .eq("added_by", "admin")
      .eq("is_paid", false)
      .eq("quantity", foodItem.quantity)
      .eq("reference_id", foodItem.menu_item_id)
      .order("display_order", { ascending: false })
      .limit(1);
    if (lineError) throw lineError;
    const lineItem = lineItems?.[0];
    if (!lineItem) {
      return { success: false, error: "Only unpaid food items added by staff can be changed." };
    }

    const nextQuantity = Number(foodItem.quantity) - 1;
    const nextFoodTotal = Math.max(0, roundToTwo(Number(foodItem.line_total || 0) - Number(foodItem.unit_price)));
    const nextLineTotal = Math.max(0, roundToTwo(Number(lineItem.line_total || 0) - Number(foodItem.unit_price)));

    const { error: stockError } = await supabaseAdmin.rpc("increment_menu_item_quantity", {
      item_id: foodItem.menu_item_id,
      increment_by: 1
    });
    if (stockError) throw stockError;
    restoredStockFor = foodItem.menu_item_id;

    const { error: lineUpdateError } = await supabaseAdmin
      .from("booking_line_items")
      .update({ quantity: nextQuantity, line_total: nextLineTotal })
      .eq("id", lineItem.id);
    if (lineUpdateError) throw lineUpdateError;
    updatedLineItem = {
      id: lineItem.id,
      quantity: Number(lineItem.quantity),
      line_total: Number(lineItem.line_total)
    };

    const { error: foodUpdateError } = await supabaseAdmin
      .from("booking_food_items")
      .update({ quantity: nextQuantity, line_total: nextFoodTotal })
      .eq("id", foodItem.id)
      .eq("booking_id", bookingId);
    if (foodUpdateError) throw foodUpdateError;
    updatedFoodItem = {
      id: foodItem.id,
      quantity: Number(foodItem.quantity),
      line_total: Number(foodItem.line_total)
    };

    const { data: updatedBooking, error: updatedBookingError } = await supabaseAdmin
      .from("bookings")
      .select("total_amount, amount_paid")
      .eq("id", bookingId)
      .single();
    if (updatedBookingError) throw updatedBookingError;

    const newPaymentStatus = settlementStatus({
      amountPaid: Number(updatedBooking.amount_paid || 0),
      total: Number(updatedBooking.total_amount || 0)
    });
    const { error: statusError } = await supabaseAdmin
      .from("bookings")
      .update({ payment_status: newPaymentStatus, updated_at: new Date().toISOString() })
      .eq("id", bookingId);
    if (statusError) throw statusError;

    if (foodItem.participant_id) {
      await syncCheckedOutParticipantCharges(bookingId, [foodItem.participant_id]);
    }

    invalidateCacheTag(CACHE_TAGS.menuItems);
    return { success: true, newTotal: Number(updatedBooking.total_amount || 0), quantity: nextQuantity };
  } catch (err: any) {
    if (updatedFoodItem) {
      const { error } = await supabaseAdmin
        .from("booking_food_items")
        .update({ quantity: updatedFoodItem.quantity, line_total: updatedFoodItem.line_total })
        .eq("id", updatedFoodItem.id)
        .eq("booking_id", bookingId);
      if (error) console.error("Could not roll back booking food item:", error);
    }
    if (updatedLineItem) {
      const { error } = await supabaseAdmin
        .from("booking_line_items")
        .update({ quantity: updatedLineItem.quantity, line_total: updatedLineItem.line_total })
        .eq("id", updatedLineItem.id);
      if (error) console.error("Could not roll back food billing line:", error);
    }
    if (restoredStockFor) {
      const { error } = await supabaseAdmin.rpc("decrement_menu_item_quantity", {
        item_id: restoredStockFor,
        decrement_by: 1
      });
      if (error) console.error("Could not reverse the inventory increase:", error);
    }
    console.error("Decrease food item quantity error:", err);
    return { success: false, error: err.message };
  }
}

/**
 * Remove a food item an admin added to an existing booking - the undo for a
 * mistaken "Add Food". Reverses everything addFoodToBooking() did: the food
 * row, its billing line item, the booking totals and the stock it took.
 */
export async function removeFoodItemFromBooking(bookingId: string, foodItemId: string) {
  await requireStaff();

  try {
    // Scoped to the booking, so an id belonging to another booking cannot be removed
    const { data: foodItem, error: foodItemError } = await supabaseAdmin
      .from("booking_food_items")
      .select("id, booking_id, menu_item_id, item_name, quantity, line_total, participant_id")
      .eq("id", foodItemId)
      .eq("booking_id", bookingId)
      .maybeSingle();

    if (foodItemError) throw foodItemError;
    if (!foodItem) {
      return { success: false, error: "That food item is no longer on this booking." };
    }

    const { data: booking, error: bookingError } = await supabaseAdmin
      .from("bookings")
      .select(
        "status, payment_status, total_amount, device_subtotal, subscription_discount, promo_discount, happy_hour_discount, hour_pass_discount, manual_discount, amount_paid, billed_on_actual_time, completed_at"
      )
      .eq("id", bookingId)
      .single();

    if (bookingError) throw bookingError;

    const bookingPaymentStatus = derivePaymentStatus(
      Number(booking.total_amount || 0),
      Number(booking.amount_paid || 0),
      booking.payment_status,
      booking.billed_on_actual_time === true && !booking.completed_at,
      booking.billed_on_actual_time === true
    );
    if (
      booking.status === "cancelled" ||
      bookingPaymentStatus === "paid" ||
      bookingPaymentStatus === "refunded"
    ) {
      return {
        success: false,
        error: booking.status === "cancelled"
          ? "This booking is cancelled. Food can no longer be changed."
          : "This booking is fully settled. Food can no longer be changed."
      };
    }

    // Find the line item this food row was billed through. menu_item_id is
    // nullable (the menu item may have been deleted since), so fall back to the
    // stored name in that case.
    let lineItemQuery = supabaseAdmin
      .from("booking_line_items")
      .select("id, item_type, added_by, is_paid, quantity, reference_id, description")
      .eq("booking_id", bookingId)
      .eq("item_type", "food")
      .eq("added_by", "admin")
      .eq("is_paid", false)
      .eq("quantity", foodItem.quantity)
      .order("display_order", { ascending: false });

    lineItemQuery = foodItem.menu_item_id
      ? lineItemQuery.eq("reference_id", foodItem.menu_item_id)
      : lineItemQuery.is("reference_id", null).eq("description", foodItem.item_name);

    const { data: lineItems, error: lineItemError } = await lineItemQuery;

    if (lineItemError) throw lineItemError;

    const lineItem = (lineItems || [])[0];

    if (!lineItem) {
      return {
        success: false,
        error: `${foodItem.item_name} has already been paid for. Refund it instead of removing it.`
      };
    }

    // Delete the food row first: it is what the operator sees, and the totals
    // below are recomputed from what is actually left, so a failure after this
    // point still leaves the booking charging the right amount.
    const { error: deleteFoodError } = await supabaseAdmin
      .from("booking_food_items")
      .delete()
      .eq("id", foodItem.id)
      .eq("booking_id", bookingId);

    if (deleteFoodError) throw deleteFoodError;

    const { error: deleteLineItemError } = await supabaseAdmin
      .from("booking_line_items")
      .delete()
      .eq("id", lineItem.id);

    if (deleteLineItemError) {
      // The charge is already off the booking; a stale audit row is worth
      // logging but not worth failing the removal over.
      console.error("Failed to delete booking line item:", deleteLineItemError);
    }

    // Recompute from the rows that remain rather than subtracting from the
    // stored value, so the totals cannot drift.
    const { data: remainingFood, error: remainingError } = await supabaseAdmin
      .from("booking_food_items")
      .select("line_total")
      .eq("booking_id", bookingId);

    if (remainingError) throw remainingError;

    const newFoodSubtotal = (remainingFood || []).reduce(
      (sum: number, item: any) => sum + Number(item.line_total || 0),
      0
    );

    const deviceSubtotal = Number(booking.device_subtotal || 0);
    const subscriptionDiscount = Number(booking.subscription_discount || 0);
    const promoDiscount = Number(booking.promo_discount || 0);
    const happyHourDiscount = Number(booking.happy_hour_discount || 0);
    const hourPassDiscount = Number(booking.hour_pass_discount || 0);
    const amountPaid = Number(booking.amount_paid || 0);

    const newTotal =
      deviceSubtotal + newFoodSubtotal - subscriptionDiscount - promoDiscount - happyHourDiscount - hourPassDiscount;

    // Same rule as addFoodToBooking, so removing the last unpaid item settles
    // a booking that was only "partial" because of it.
    const newPaymentStatus = settlementStatus({ amountPaid, total: newTotal });

    const { error: updateError } = await supabaseAdmin
      .from("bookings")
      .update({
        food_subtotal: newFoodSubtotal,
        total_amount: newTotal,
        payment_status: newPaymentStatus,
        updated_at: new Date().toISOString()
      })
      .eq("id", bookingId);

    if (updateError) throw updateError;

    if (foodItem.participant_id) {
      await syncCheckedOutParticipantCharges(bookingId, [foodItem.participant_id]);
    }

    // Give the stock back. addFoodToBooking() is the only path that decremented
    // it, and the line item check above guarantees we came from there.
    if (foodItem.menu_item_id) {
      const { error: inventoryError } = await supabaseAdmin.rpc("increment_menu_item_quantity", {
        item_id: foodItem.menu_item_id,
        increment_by: foodItem.quantity
      });

      if (inventoryError) {
        console.error("Failed to restore menu item stock:", inventoryError);
      }
      invalidateCacheTag(CACHE_TAGS.menuItems);
    }

    return { success: true, newTotal, newFoodSubtotal, removedItemName: foodItem.item_name };
  } catch (err: any) {
    console.error("Remove food item from booking error:", err);
    return { success: false, error: err.message };
  }
}

const fetchCachedAvailableShopAccessories = createCachedQuery(
  async () => {
    const { data, error } = await supabaseAdmin
      .from("snooker_accessories")
      .select("id, name, category, description, price, stock_quantity, status")
      .eq("status", "available")
      .order("category")
      .order("name");

    if (error) throw error;
    return data || [];
  },
  ["available-shop-accessories"],
  { tags: [CACHE_TAGS.snookerAccessories], revalidate: 120 }
);

export async function getAvailableShopAccessories() {
  await requireStaff();

  try {
    const accessories = await fetchCachedAvailableShopAccessories();
    return { success: true as const, accessories };
  } catch (err: any) {
    console.error("Get available shop accessories error:", err);
    return { success: false as const, error: err.message, accessories: [] };
  }
}

export async function addAccessoryToBooking(
  bookingId: string,
  items: Array<{
    accessoryId: string;
    quantity: number;
    participantId?: string | null;
    playerName?: string | null;
  }>
) {
  await requireStaff();

  try {
    const arenaSettings = await getArenaSettings();
    if (!arenaSettings.accessoriesEnabled) {
      return { success: false, error: "Accessories are currently disabled in Arena Settings." };
    }

    if (!bookingId || !Array.isArray(items) || items.length === 0) {
      return { success: false, error: "Select at least one accessory." };
    }
    if (items.some((item) => !item.accessoryId || !Number.isInteger(item.quantity) || item.quantity < 1)) {
      return { success: false, error: "Each accessory quantity must be a whole number of at least 1." };
    }

    const { data: subject, error: subjectError } = await supabaseAdmin
      .from("bookings")
      .select("status, payment_status, amount_paid, total_amount, billed_on_actual_time, completed_at, shared_play_enabled")
      .eq("id", bookingId)
      .maybeSingle();

    if (subjectError) throw subjectError;
    if (!subject) return { success: false, error: "Booking not found." };

    const subjectPaymentStatus = derivePaymentStatus(
      Number(subject.total_amount || 0),
      Number(subject.amount_paid || 0),
      subject.payment_status,
      subject.billed_on_actual_time === true && !subject.completed_at,
      subject.billed_on_actual_time === true
    );
    if (
      subject.status === "cancelled" ||
      (subjectPaymentStatus === "paid" && !["checked_in", "completed"].includes(subject.status)) ||
      subjectPaymentStatus === "refunded"
    ) {
      return {
        success: false,
        error: subject.status === "cancelled"
          ? "This booking is cancelled. Accessories can no longer be added."
          : "This booking is fully settled. Accessories can no longer be added."
      };
    }

    const assignedParticipantIds = [...new Set(items.map((item) => item.participantId).filter(Boolean))] as string[];
    let participantNameById = new Map<string, string>();
    if (assignedParticipantIds.length > 0) {
      const { data: participants, error: participantsError } = await supabaseAdmin
        .from("shared_play_participants")
        .select("id, name, checked_out_at")
        .eq("booking_id", bookingId)
        .in("id", assignedParticipantIds);
      if (participantsError) throw participantsError;
      if (participants?.length !== assignedParticipantIds.length) {
        throw new Error("Accessories must be assigned to someone in this booking.");
      }
      if (subject.status !== "completed" && participants.some((participant: any) => participant.checked_out_at)) {
        throw new Error("Accessories cannot be added to a participant who has checked out.");
      }
      participantNameById = new Map(participants.map((p: any) => [p.id, p.name]));
    }
    if (subject.shared_play_enabled && items.some((item) => !item.participantId)) {
      return { success: false, error: "Assign each accessory to a playing participant." };
    }

    // Aggregate quantities per accessory id to validate & decrement stock atomically
    const qtyByAccessory = new Map<string, number>();
    for (const item of items) {
      qtyByAccessory.set(item.accessoryId, (qtyByAccessory.get(item.accessoryId) || 0) + item.quantity);
    }

    const accessoryIds = [...qtyByAccessory.keys()];
    const { data: shopItems, error: shopError } = await supabaseAdmin
      .from("snooker_accessories")
      .select("id, name, category, price, stock_quantity, status")
      .in("id", accessoryIds);
    if (shopError) throw shopError;

    const shopMap = new Map<string, any>((shopItems || []).map((row: any) => [row.id, row]));
    const errors: string[] = [];
    for (const [accessoryId, qty] of qtyByAccessory.entries()) {
      const product = shopMap.get(accessoryId);
      if (!product || product.status !== "available") {
        errors.push("One or more selected accessories are unavailable.");
      } else if (Number(product.stock_quantity || 0) < qty) {
        errors.push(`${product.name} (Available: ${product.stock_quantity}, Requested: ${qty})`);
      }
    }
    if (errors.length > 0) {
      return { success: false, error: `Cannot add accessories: ${errors.join(", ")}` };
    }

    // Reserve stock atomically first so concurrent edits cannot oversell
    const decremented: Array<{ accessoryId: string; quantity: number }> = [];
    for (const [accessoryId, qty] of qtyByAccessory.entries()) {
      const { data: reserved, error: decError } = await supabaseAdmin.rpc(
        "decrement_snooker_accessory_quantity",
        { item_id: accessoryId, decrement_by: qty }
      );
      if (decError || !reserved) {
        for (const prev of decremented) {
          await supabaseAdmin.rpc("increment_snooker_accessory_quantity", {
            item_id: prev.accessoryId,
            increment_by: prev.quantity,
          });
        }
        const productName = shopMap.get(accessoryId)?.name || "Accessory";
        return { success: false, error: `Insufficient stock for ${productName}.` };
      }
      decremented.push({ accessoryId, quantity: qty });
    }

    const accessoryRowsToInsert = items.map((item) => {
      const product = shopMap.get(item.accessoryId)!;
      const unitPrice = roundToTwo(Number(product.price || 0));
      const trimmedPlayerName = String(item.playerName || "").trim() ||
        (item.participantId ? participantNameById.get(item.participantId) || null : null);
      return {
        booking_id: bookingId,
        accessory_id: item.accessoryId,
        participant_id: item.participantId || null,
        player_name: trimmedPlayerName,
        item_name: product.name,
        item_category: product.category,
        quantity: item.quantity,
        unit_price: unitPrice,
        line_total: roundToTwo(unitPrice * item.quantity),
      };
    });

    const { data: insertedAccessories, error: insertError } = await supabaseAdmin
      .from("booking_accessory_items")
      .insert(accessoryRowsToInsert)
      .select();

    if (insertError) {
      for (const prev of decremented) {
        await supabaseAdmin.rpc("increment_snooker_accessory_quantity", {
          item_id: prev.accessoryId,
          increment_by: prev.quantity,
        });
      }
      throw insertError;
    }

    const { data: booking, error: bookingError } = await supabaseAdmin
      .from("bookings")
      .select("accessories_subtotal, total_amount, amount_paid")
      .eq("id", bookingId)
      .single();
    if (bookingError) throw bookingError;

    const { data: existingLineItems } = await supabaseAdmin
      .from("booking_line_items")
      .select("display_order")
      .eq("booking_id", bookingId)
      .order("display_order", { ascending: false })
      .limit(1);
    const startingOrder = (existingLineItems?.[0]?.display_order || 0) + 1;

    const bookingLineItems = (insertedAccessories || []).map((row: any, index: number) => ({
      booking_id: bookingId,
      accessory_item_id: row.id,
      item_type: "accessory",
      description: row.player_name ? `${row.item_name} (${row.player_name})` : row.item_name,
      quantity: row.quantity,
      unit_price: row.unit_price,
      line_total: row.line_total,
      reference_id: row.accessory_id,
      reference_type: "snooker_accessory",
      added_by: "admin",
      is_paid: false,
      display_order: startingOrder + index,
    }));

    if (bookingLineItems.length > 0) {
      const { error: lineItemsError } = await supabaseAdmin
        .from("booking_line_items")
        .insert(bookingLineItems);
      if (lineItemsError) throw lineItemsError;
    }

    const newTotal = Number(booking.total_amount || 0);
    const amountPaid = Number(booking.amount_paid || 0);
    const newPaymentStatus = settlementStatus({ amountPaid, total: newTotal });

    const { error: updateError } = await supabaseAdmin
      .from("bookings")
      .update({
        payment_status: newPaymentStatus,
        updated_at: new Date().toISOString(),
      })
      .eq("id", bookingId);
    if (updateError) throw updateError;

    await syncCheckedOutParticipantCharges(bookingId, assignedParticipantIds);
    invalidateCacheTag(CACHE_TAGS.snookerAccessories);

    return {
      success: true,
      accessoryItems: insertedAccessories || [],
      newTotal,
      newAccessoriesSubtotal: Number(booking.accessories_subtotal || 0),
    };
  } catch (err: any) {
    console.error("Add accessory to booking error:", err);
    return { success: false, error: err.message };
  }
}

export async function removeAccessoryItemFromBooking(bookingId: string, accessoryItemId: string) {
  await requireStaff();

  try {
    const { data: accessoryItem, error: itemError } = await supabaseAdmin
      .from("booking_accessory_items")
      .select("id, accessory_id, participant_id, item_name, quantity")
      .eq("id", accessoryItemId)
      .eq("booking_id", bookingId)
      .maybeSingle();

    if (itemError) throw itemError;
    if (!accessoryItem) {
      return { success: false, error: "That accessory item is no longer on this booking." };
    }

    const { data: booking, error: bookingError } = await supabaseAdmin
      .from("bookings")
      .select("status, payment_status, total_amount, amount_paid, billed_on_actual_time, completed_at")
      .eq("id", bookingId)
      .single();
    if (bookingError) throw bookingError;

    const bookingPaymentStatus = derivePaymentStatus(
      Number(booking.total_amount || 0),
      Number(booking.amount_paid || 0),
      booking.payment_status,
      booking.billed_on_actual_time === true && !booking.completed_at,
      booking.billed_on_actual_time === true
    );
    if (
      booking.status === "cancelled" ||
      bookingPaymentStatus === "paid" ||
      bookingPaymentStatus === "refunded"
    ) {
      return {
        success: false,
        error: booking.status === "cancelled"
          ? "This booking is cancelled. Accessories can no longer be changed."
          : "This booking is fully settled. Accessories can no longer be changed."
      };
    }

    const { data: lineItems, error: lineError } = await supabaseAdmin
      .from("booking_line_items")
      .select("id, item_type, added_by, is_paid")
      .eq("booking_id", bookingId)
      .eq("accessory_item_id", accessoryItem.id)
      .eq("item_type", "accessory")
      .eq("added_by", "admin")
      .eq("is_paid", false)
      .limit(1);
    if (lineError) throw lineError;

    const lineItem = lineItems?.[0];
    if (!lineItem) {
      return {
        success: false,
        error: `${accessoryItem.item_name} has already been paid for. Refund it instead of removing it.`
      };
    }

    const { error: deleteError } = await supabaseAdmin
      .from("booking_accessory_items")
      .delete()
      .eq("id", accessoryItem.id)
      .eq("booking_id", bookingId);
    if (deleteError) throw deleteError;

    const { error: deleteLineError } = await supabaseAdmin
      .from("booking_line_items")
      .delete()
      .eq("id", lineItem.id);
    if (deleteLineError) console.error("Failed to delete accessory line item:", deleteLineError);

    const { data: refreshedBooking, error: refreshError } = await supabaseAdmin
      .from("bookings")
      .select("accessories_subtotal, total_amount, amount_paid")
      .eq("id", bookingId)
      .single();
    if (refreshError) throw refreshError;

    const newTotal = Number(refreshedBooking.total_amount || 0);
    const newPaymentStatus = settlementStatus({
      amountPaid: Number(refreshedBooking.amount_paid || 0),
      total: newTotal,
    });

    const { error: updateError } = await supabaseAdmin
      .from("bookings")
      .update({
        payment_status: newPaymentStatus,
        updated_at: new Date().toISOString(),
      })
      .eq("id", bookingId);
    if (updateError) throw updateError;

    if (accessoryItem.participant_id) {
      await syncCheckedOutParticipantCharges(bookingId, [accessoryItem.participant_id]);
    }

    if (accessoryItem.accessory_id && Number(accessoryItem.quantity || 0) > 0) {
      const { error: stockError } = await supabaseAdmin.rpc("increment_snooker_accessory_quantity", {
        item_id: accessoryItem.accessory_id,
        increment_by: Number(accessoryItem.quantity),
      });
      if (stockError) console.error("Failed to restore accessory stock:", stockError);
      invalidateCacheTag(CACHE_TAGS.snookerAccessories);
    }

    return {
      success: true,
      newTotal,
      newAccessoriesSubtotal: Number(refreshedBooking.accessories_subtotal || 0),
      removedItemName: accessoryItem.item_name,
    };
  } catch (err: any) {
    console.error("Remove accessory item from booking error:", err);
    return { success: false, error: err.message };
  }
}

export async function createWalkInBooking(payload: {
  customerName: string;
  customerPhone: string;
  customerEmail: string | null;
  customerDob: string | null;
  deviceTypeId: string;
  deviceTypeName: string;
  selectedDate: string;
  selectedSlot: string;
  slotStartTime: string;
  slotEndTime: string;
  durationHours: number;
  hourlyRate: number;
  playerCount: number;
  includedPlayers: number;
  extraPlayerCharge: number;
  subtotal: number;
  total: number;
  subscriptionDiscount?: number;
  happyHourDiscount?: number;
  happyHourRuleId?: string | null;
  preferredDeviceId?: string | null;
}) {
  await requireStaff();

  try {
    // Convert time format from "10:00 AM" to "10:00:00"
    const formatTime = (timeStr: string) => {
      const match = timeStr.match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
      if (!match) return timeStr;

      let [, hours, minutes, period] = match;
      let hour = parseInt(hours);

      if (period.toUpperCase() === "PM" && hour !== 12) hour += 12;
      if (period.toUpperCase() === "AM" && hour === 12) hour = 0;

      return `${hour.toString().padStart(2, '0')}:${minutes}:00`;
    };

    const startTime = formatTime(payload.slotStartTime);
    const endTime = formatTime(payload.slotEndTime);

    // Step 1: Get or create customer
    const { data: customerId, error: customerError } = await supabaseAdmin
      .rpc("get_or_create_customer", {
        p_phone: payload.customerPhone,
        p_name: payload.customerName,
        p_email: payload.customerEmail || null,
        p_dob: payload.customerDob || null
      });

    if (customerError) throw customerError;

    // Step 2: Calculate pricing and create booking with a unique booking number.

    const { data: deviceType, error: deviceTypeError } = await supabaseAdmin
      .from("device_types")
      .select("name, regular_hourly_rate, single_player_hourly_rate, included_players, extra_player_charge")
      .eq("id", payload.deviceTypeId)
      .maybeSingle();
    if (deviceTypeError) throw deviceTypeError;
    if (!deviceType) return { success: false, error: "That device type no longer exists." };

    if (requiresIndividualStationSelection(deviceType.name) && !payload.preferredDeviceId) {
      return { success: false, error: "Choose a station for this device type." };
    }
    if (payload.preferredDeviceId) {
      const { data: preferredDevice, error: preferredDeviceError } = await supabaseAdmin
        .from("devices")
        .select("id")
        .eq("id", payload.preferredDeviceId)
        .eq("device_type_id", payload.deviceTypeId)
        .eq("status", "available")
        .maybeSingle();
      if (preferredDeviceError) throw preferredDeviceError;
      if (!preferredDevice) return { success: false, error: "Choose a valid station for this device type." };
    }

    const includedPlayers = Number(deviceType.included_players || payload.includedPlayers || 1);
    const hourlyRate = hourlyRateForPlayerCount(
      deviceType.name,
      Number(deviceType.regular_hourly_rate || 0),
      deviceType.single_player_hourly_rate,
      payload.playerCount
    );
    const extraPlayerCharge = Number(deviceType.extra_player_charge || 0);
    const extraPlayersCount = Math.max(0, payload.playerCount - includedPlayers);
    const extraPlayersTotal = extraPlayersCharge(
      extraPlayersCount,
      extraPlayerCharge,
      payload.durationHours
    );
    const deviceCharges = deviceCharge(hourlyRate, payload.durationHours);
    const deviceSubtotal = deviceCharges + extraPlayersTotal;
    const subscriptionDiscount = payload.subscriptionDiscount || 0;
    const happyHourDiscount = payload.happyHourDiscount || 0;
    const totalAmount = deviceSubtotal - subscriptionDiscount - happyHourDiscount;

    /**
     * An advance booking is for later, so it is never checked in on creation.
     *
     * This used to auto-check-in anything dated today, on the reasoning that a
     * walk-in is someone already standing at the counter. That reasoning belonged
     * to a form that only took walk-ins; a customer at the counter now goes
     * through `createWalkInSession`. What is left here is the advance path, where
     * "today" says nothing about whether the customer has arrived - a slot booked
     * at 10am for 8pm was being marked as playing from 10am, which put a session
     * nobody was at into the dashboard's active count, and left staff unable to
     * check the customer in when they actually turned up.
     */
    const now = new Date().toISOString();

    // Step 3: Create booking
    const booking = await insertBookingWithUniqueNumber<any>((bookingNumber) =>
      supabaseAdmin
        .from("bookings")
        .insert({
          booking_number: bookingNumber,
          customer_id: customerId,
          customer_name: payload.customerName,
          customer_phone: payload.customerPhone,
          customer_email: payload.customerEmail,
          customer_dob: payload.customerDob || null,
          device_subtotal: deviceSubtotal,
          food_subtotal: 0,
          subscription_discount: subscriptionDiscount,
          happy_hour_discount: happyHourDiscount,
          total_amount: totalAmount,
          status: "confirmed",
          checked_in_at: null,
          payment_status: "pending",
          booking_source: "walk-in",
          walk_in_preferred_device_id: payload.preferredDeviceId || null,
          lock_expires_at: null
        })
        .select()
        .single()
    );

    // Step 4: Claim a station and write the slot
    // Station selection and the insert happen inside one locked transaction,
    // the same path a customer booking takes. Picking the station here instead
    // meant an exact-start-time check, which cannot see a 10:00-12:00 booking
    // when asked about 11:00-12:00 and so hands out a station already in use.
    const { data: assignment, error: slotError } = await supabaseAdmin.rpc(
      payload.preferredDeviceId ? "assign_specific_device_slot" : "assign_device_slot",
      {
        p_booking_id: booking.id,
        p_device_type_id: payload.deviceTypeId,
        p_slot_date: payload.selectedDate,
        p_slot_start_time: startTime,
        p_slot_end_time: endTime,
        p_duration_hours: payload.durationHours,
        p_hourly_rate: hourlyRate,
        p_slot_total: deviceCharges,
        p_device_type: payload.deviceTypeName,
        p_player_count: payload.playerCount,
        p_included_players: includedPlayers,
        p_extra_player_charge: extraPlayerCharge,
        p_extra_players_total: extraPlayersTotal,
        ...(payload.preferredDeviceId ? { p_device_id: payload.preferredDeviceId } : {})
      }
    );

    if (slotError) {
      // Rollback booking if slot creation fails
      await supabaseAdmin.from("bookings").delete().eq("id", booking.id);
      throw slotError;
    }

    // Zero rows back means every station of this type is busy for the window
    if (!assignment || (assignment as any[]).length === 0) {
      await supabaseAdmin.from("bookings").delete().eq("id", booking.id);
      return {
        success: false,
        error: payload.preferredDeviceId
          ? "That station is no longer free for the selected time. Pick another time or station."
          : "No station of this type is free for the selected time. Pick another time or device."
      };
    }

    // Step 5: Create booking line items for audit trail & receipt presentation
    const lineItems: any[] = [];
    let displayOrder = 1;

    // 6.1: Device charge line item
    lineItems.push({
      booking_id: booking.id,
      item_type: 'device',
      description: `Device Booking (${payload.durationHours}h × ₹${hourlyRate})`,
      quantity: payload.durationHours,
      unit_price: hourlyRate,
      line_total: deviceCharges,
      added_by: 'admin',
      is_paid: false, // Walk-in starts as pending payment
      display_order: displayOrder++
    });

    // 6.2: Extra players line item (if applicable)
    if (extraPlayersCount > 0) {
      lineItems.push({
        booking_id: booking.id,
        item_type: 'extra_players',
        description: `Extra Players (${extraPlayersCount} × ₹${perExtraPlayerCharge(
          extraPlayerCharge,
          payload.durationHours
        )})`,
        quantity: extraPlayersCount,
        unit_price: perExtraPlayerCharge(extraPlayerCharge, payload.durationHours),
        line_total: extraPlayersTotal,
        added_by: 'admin',
        is_paid: false,
        display_order: displayOrder++
      });
    }

    // 6.3: Subscription discount line item (if applicable)
    if (subscriptionDiscount > 0) {
      lineItems.push({
        booking_id: booking.id,
        item_type: 'subscription_discount',
        description: 'Subscription Discount',
        quantity: 1,
        unit_price: -subscriptionDiscount,
        line_total: -subscriptionDiscount,
        added_by: 'admin',
        is_paid: false,
        display_order: displayOrder++
      });
    }

    // 6.4: Happy Hour discount line item (if applicable)
    if (happyHourDiscount > 0) {
      lineItems.push({
        booking_id: booking.id,
        item_type: 'happy_hour_discount',
        description: 'Happy Hour Discount',
        quantity: 1,
        unit_price: -happyHourDiscount,
        line_total: -happyHourDiscount,
        reference_type: payload.happyHourRuleId ? 'happy_hour' : null,
        reference_id: payload.happyHourRuleId || null,
        added_by: 'admin',
        is_paid: false,
        display_order: displayOrder++
      });
    }

    const { error: lineItemsError } = await supabaseAdmin
      .from("booking_line_items")
      .insert(lineItems);

    if (lineItemsError) {
      // Rollback booking and slots if line items insertion fails
      await supabaseAdmin.from("booking_device_slots").delete().eq("booking_id", booking.id);
      await supabaseAdmin.from("bookings").delete().eq("id", booking.id);
      throw lineItemsError;
    }

    return { success: true, bookingId: booking.id, bookingNumber: booking.booking_number, checkedIn: false };
  } catch (err: any) {
    console.error("Create walk-in booking error:", err);
    return { success: false, error: err.message };
  }
}

// ================================================
// WALK-IN SESSIONS (billed on actual playing time)
// ================================================

/**
 * The customer behind a phone number, for the walk-in desk.
 *
 * The desk used to call the customer-facing `checkCustomerExists`, which now
 * sits behind `requireVerifiedPhone` - proof that *this browser* owns the
 * number, established by an OTP the customer types on their own phone. Staff
 * have no such proof for somebody standing at the counter, so that call came
 * back `exists: false` for everyone and every returning customer was greeted as
 * new and asked to register again.
 *
 * The booking itself was never filed wrong: `get_or_create_customer` matches on
 * phone, so the row landed against the existing customer regardless. That is
 * exactly why this was easy to miss - the same customer kept accumulating
 * bookings correctly while being told, every visit, that they were new.
 *
 * Staff authorisation is the right gate for a counter lookup, so this asks for
 * that instead of for the customer's OTP.
 */
export async function lookupWalkInCustomer(phone: string) {
  await requireStaff();

  try {
    // Customers are stored as the bare ten digits, so a pasted "+91 " or spaced
    // number would otherwise miss somebody plainly standing there.
    const normalised = String(phone || "").replace(/\D/g, "").slice(-10);

    if (normalised.length !== 10) {
      return {
        success: false,
        error: "Enter a valid 10-digit mobile number.",
        exists: false,
        customer: null,
        subscription: null
      };
    }

    const { data: customer, error } = await supabaseAdmin
      .from("customers")
      .select("id, name, phone, email, date_of_birth, active_subscription_id")
      .eq("phone", normalised)
      .maybeSingle();

    if (error) throw error;

    if (!customer) {
      return { success: true, exists: false, customer: null, subscription: null };
    }

    // Same shape the walk-in screens already read off `checkCustomerExists`, so
    // they can swap to this without changing how they render a membership.
    let subscription = null;

    if (customer.active_subscription_id) {
      const { data: sub } = await supabaseAdmin
        .from("subscriptions")
        .select("id, end_date, subscription_plan:subscription_plans(id, name, discount_percentage)")
        .eq("id", customer.active_subscription_id)
        .eq("status", "active")
        .gte("end_date", arenaToday())
        .maybeSingle();

      const plan = (sub as any)?.subscription_plan;

      if (sub && plan) {
        subscription = {
          id: sub.id,
          plan_id: plan.id,
          plan_name: plan.name,
          discount_percentage: Number(plan.discount_percentage || 0),
          end_date: sub.end_date
        };
      }
    }

    return { success: true, exists: true, customer, subscription };
  } catch (err: any) {
    console.error("Walk-in customer lookup error:", err);
    return {
      success: false,
      error: err.message,
      exists: false,
      customer: null,
      subscription: null
    };
  }
}

/**
 * Customers whose number starts with what has been typed so far.
 *
 * The counterpart to `lookupWalkInCustomer`, which needs all ten digits and an
 * exact hit. This is what stops a returning customer being registered twice
 * because one digit was misheard: the desk sees the name against the number
 * before it commits to it, and picks the row rather than retyping it.
 *
 * Staff-gated like the exact lookup, and for the same reason - there is no OTP
 * for somebody standing at the counter. It returns a name and a number and
 * nothing else: enough to tell two matches apart, and no reason for a half-typed
 * prefix to hand back dates of birth and email addresses.
 */
/**
 * The same suggestions, found by name instead of by number.
 *
 * Staff know regulars by name long before they know their number, and the
 * customer standing at the counter will say "Sreejith" before they recite ten
 * digits. Without this the desk either asks for a number it does not need or
 * types a fresh profile for somebody already in the book - the duplicate the
 * phone suggestions exist to prevent, arriving through the other door.
 *
 * Matches anywhere in the name, not just the front. Half these rows are two
 * words ("Santu pramanik", "kumar export") and the half a person remembers is
 * as often the second as the first, so a prefix-only search would answer
 * "nobody" to a name that is plainly there.
 */
export async function searchWalkInCustomersByName(name: string) {
  await requireStaff();

  try {
    const query = nameQuery(name);

    // Same floor as the phone search, for the same reason: two letters match a
    // large arbitrary slice of the phone book, which is worse than no list at
    // all because the desk would read it.
    if (query.length < CUSTOMER_NAME_MIN_CHARS) {
      return { success: true, customers: [] as CustomerSuggestion[] };
    }

    // `nameQuery` has already taken the wildcards out, so the only thing these
    // per-cent signs can mean is "anywhere in the name".
    const { data, error } = await supabaseAdmin
      .from("customers")
      .select("id, name, phone")
      .ilike("name", `%${query}%`)
      .order("name", { ascending: true })
      .limit(CUSTOMER_SUGGESTION_LIMIT);

    if (error) throw error;

    return { success: true, customers: (data || []) as CustomerSuggestion[] };
  } catch (err: any) {
    console.error("Walk-in customer name suggestion error:", err);
    // A failed suggestion is not a failed booking, exactly as above: the desk
    // falls back to the number, which is the path that existed before this did.
    return { success: false, error: err.message, customers: [] as CustomerSuggestion[] };
  }
}

export async function searchWalkInCustomers(phone: string) {
  await requireStaff();

  try {
    const digits = phoneDigits(phone);

    // Below the floor this answers "nothing", not "everybody". A prefix that
    // short matches an arbitrary handful of a phone book thousands long, and a
    // list like that is worse than none because staff would read it.
    if (digits.length < CUSTOMER_SUGGESTION_MIN_DIGITS) {
      return { success: true, customers: [] as CustomerSuggestion[] };
    }

    // A prefix, because the number is being typed left to right. `digits` is
    // stripped to digits, so there is no wildcard left in it to escape.
    const { data, error } = await supabaseAdmin
      .from("customers")
      .select("id, name, phone")
      .like("phone", `${digits}%`)
      .order("phone", { ascending: true })
      .limit(CUSTOMER_SUGGESTION_LIMIT);

    if (error) throw error;

    return { success: true, customers: (data || []) as CustomerSuggestion[] };
  } catch (err: any) {
    console.error("Walk-in customer suggestion error:", err);
    // A failed suggestion is not a failed booking. The desk types the number and
    // presses Verify exactly as it did before this existed.
    return { success: false, error: err.message, customers: [] as CustomerSuggestion[] };
  }
}

export interface WalkInDeviceAvailability {
  /** Stations of this type on the floor and not in maintenance. */
  total: number;
  /** Free for a session starting now, by the same rule check-in will apply. */
  free: number;
  /** Who is sitting at the busy ones, so the warning can name them. */
  inUse: Array<{
    stationNumber: string | null;
    customerName: string | null;
    bookingNumber: string | null;
    since: string | null;
  }>;
}

/**
 * Whether this device type has a station free right now.
 *
 * Creating a walk-in deliberately does not reserve anything (see
 * `createWalkInSession`), so this cannot and does not block the booking - a
 * customer can perfectly well be booked in to wait for a station. What it does
 * is let the desk say so at the counter instead of discovering it at check-in,
 * with the customer already sitting there expecting to play.
 *
 * Counted by `countAvailableDevicesForRange`, which is the read-only mirror of
 * the `assign_device_slot` claim that check-in actually runs - so the warning
 * agrees with what will happen rather than approximating it. The window is the
 * same provisional block check-in would ask for, which means a station booked in
 * advance for later this evening is correctly counted as not free.
 */
export async function getWalkInDeviceAvailability(
  deviceTypeId: string,
  /**
   * The times the desk has entered, so this asks about the window the booking
   * will actually claim rather than about a five-hour block from now.
   *
   * Omitted - a device type picked before anybody has typed a time - falls back
   * to exactly that block, which is what check-in claims when nothing is said.
   */
  window?: { startedClock?: string | null; startedDate?: string | null; plannedEndClock?: string | null }
): Promise<{
  success: boolean;
  error?: string;
  availability: WalkInDeviceAvailability | null;
}> {
  await requireStaff();

  try {
    if (!deviceTypeId) {
      return { success: false, error: "No device type given.", availability: null };
    }

    // The same arithmetic `checkin_walkin_session` does, so a station this calls
    // busy is a station the claim would have refused. A planned end shortens the
    // block; a backdated start moves it earlier, and past midnight it moves the
    // date with it.
    const claim = sessionClaimWindow(window ?? {});

    const rangeFree = await countAvailableDevicesForRange(deviceTypeId, claim.slotDate, {
      start: claim.start,
      end: claim.end
    });

    const { data: devices, error: devicesError } = await supabaseAdmin
      .from("devices")
      .select("id, station_number")
      .eq("device_type_id", deviceTypeId)
      .eq("status", "available");

    if (devicesError) throw devicesError;

    const stations = (devices || []) as Array<{ id: string; station_number: string | null }>;
    const occupancy = await getOccupancyByDevice();
    const occupiedCount = stations.filter((station) => occupancy.has(station.id)).length;
    const free = Math.min(rangeFree, Math.max(0, stations.length - occupiedCount));

    const inUse: WalkInDeviceAvailability["inUse"] = [];

    for (const station of stations) {
      const live = occupancy.get(station.id);
      if (!live) continue;

      inUse.push({
        stationNumber: station.station_number ?? null,
        customerName: live.customerName,
        bookingNumber: live.bookingNumber,
        since: live.since
      });
    }

    return {
      success: true,
      availability: { total: stations.length, free, inUse }
    };
  } catch (err: any) {
    console.error("Walk-in availability error:", err);
    // The desk should not be blocked from booking because this read failed, so
    // the caller treats a failure as "unknown" and lets the booking through.
    return { success: false, error: err.message, availability: null };
  }
}

/**
 * Books a customer in at the counter without starting their clock.
 *
 * Nothing about the session is decided here: no start time, no duration, no
 * station and no money. The row exists to say somebody is waiting, which is why
 * it goes in as `confirmed` with `checked_in_at` null - the dashboard counts
 * `checked_in` as an active session, so a customer who has not sat down yet must
 * not be in that state.
 *
 * A station is deliberately not reserved. The machine is allocated when the
 * customer actually arrives, so a walk-in that is created and never turns up
 * costs the floor nothing. The trade-off is that creating the booking does not
 * guarantee a station: if the floor fills up before they arrive, check-in is what
 * fails, and it says so.
 */
export async function createWalkInSession(payload: {
  customerName: string;
  customerPhone: string;
  customerEmail: string | null;
  customerDob: string | null;
  deviceTypeId: string;
  deviceTypeName: string;
  playerCount: number;
  preferredDeviceId?: string | null;
  /**
   * 24-hour `HH:MM` the customer started playing, for a walk-in that was already
   * under way before the desk typed it in. Null - the ordinary case - creates the
   * booking waiting for check-in, with no time and no station, as before.
   */
  startedClock?: string | null;
  /** Arena calendar date for an explicitly dated manual start. */
  startedDate?: string | null;
  /**
   * 24-hour `HH:MM` the customer expects to finish, when they have said. The
   * station is held for that window instead of the five-hour placeholder, and
   * the session keeps running: nothing here is billed, because the bill is still
   * worked out at checkout from the time actually played.
   *
   * Only meaningful alongside `startedClock`, which is the only path on this
   * form that checks the customer in.
   */
  plannedEndClock?: string | null;
  /** Start shared-play or loser-pays tracking immediately after check-in. */
  sharedPlay?: boolean;
  playMode?: BookingPlayMode;
}) {
  await requireStaff();

  const resolvedPlayMode: BookingPlayMode =
    payload.playMode || (payload.sharedPlay ? "shared" : "classic");
  const isSplitOrLoserMode = resolvedPlayMode !== "classic";

  if (isSplitOrLoserMode && !payload.startedClock) {
    return {
      success: false,
      error: "Shared Play and Loser Pays can only be selected when this session checks in immediately."
    };
  }

  // Read before anything is written. A time the desk has to go back and correct
  // should not leave an empty booking behind for somebody to cancel.
  if (payload.startedClock && payload.startedDate) {
    const explicitStart = resolveBackdatedStartOnDate(payload.startedDate, payload.startedClock);
    if (!explicitStart.ok) return { success: false, error: explicitStart.error };
  }
  if (payload.plannedEndClock) {
    /**
     * A planned end with no start would be a promise about a session that has
     * not begun. The booking would sit waiting for check-in, and by the time
     * somebody pressed the button the time typed here could be hours past.
     */
    if (!payload.startedClock) {
      return {
        success: false,
        error: "A planned end needs a start time, so the session begins as it is saved."
      };
    }

    const planned = payload.startedDate
      ? resolvePlannedSessionOnDate(payload.startedDate, payload.startedClock, payload.plannedEndClock)
      : resolvePlannedSession(payload.startedClock, payload.plannedEndClock);
    if (!planned.ok) return { success: false, error: planned.error };
  } else if (payload.startedClock) {
    const resolved = payload.startedDate
      ? resolveBackdatedStartOnDate(payload.startedDate, payload.startedClock)
      : resolveBackdatedStart(payload.startedClock);
    if (!resolved.ok) return { success: false, error: resolved.error };
  }

  try {
    const { data: deviceType, error: deviceTypeError } = await supabaseAdmin
      .from("device_types")
      .select("id, name")
      .eq("id", payload.deviceTypeId)
      .maybeSingle();
    if (deviceTypeError) throw deviceTypeError;
    if (!deviceType) return { success: false, error: "That device type is no longer available." };
    if (
      isSplitOrLoserMode &&
      !supportsSplitOrLoserPayMode(deviceType.name)
    ) {
      return { success: false, error: "Shared Play and Loser Pays are only available for Snooker and Pool tables." };
    }
    if (requiresIndividualStationSelection(deviceType.name) && !payload.preferredDeviceId) {
      return { success: false, error: "Choose a station for this device type." };
    }
    if (payload.preferredDeviceId) {
      const { data: preferredDevice, error: preferredDeviceError } = await supabaseAdmin
        .from("devices")
        .select("id")
        .eq("id", payload.preferredDeviceId)
        .eq("device_type_id", payload.deviceTypeId)
        .eq("status", "available")
        .maybeSingle();
      if (preferredDeviceError) throw preferredDeviceError;
      if (!preferredDevice) return { success: false, error: "Choose a valid station for this device type." };
    }

    const { data: customerId, error: customerError } = await supabaseAdmin
      .rpc("get_or_create_customer", {
        p_phone: payload.customerPhone,
        p_name: payload.customerName,
        p_email: payload.customerEmail || null,
        p_dob: payload.customerDob || null
      });

    if (customerError) throw customerError;

    // Everything priced is left at zero: the bill is worked out at checkout from
    // the time actually played, and a number written here would only be a guess
    // that some screen might show as though it meant something.
    const booking = await insertBookingWithUniqueNumber<{ id: string; booking_number: string }>((bookingNumber) =>
      supabaseAdmin
        .from("bookings")
        .insert({
          booking_number: bookingNumber,
          customer_id: customerId,
          customer_name: payload.customerName,
          customer_phone: payload.customerPhone,
          customer_email: payload.customerEmail,
          customer_dob: payload.customerDob || null,
          device_subtotal: 0,
          food_subtotal: 0,
          subscription_discount: 0,
          happy_hour_discount: 0,
          total_amount: 0,
          status: "confirmed",
          checked_in_at: null,
          payment_status: "pending",
          booking_source: "walk-in",
          billed_on_actual_time: true,
          walk_in_device_type_id: payload.deviceTypeId,
          walk_in_device_type_name: payload.deviceTypeName,
          walk_in_player_count: payload.playerCount,
          walk_in_preferred_device_id: payload.preferredDeviceId || null,
          walk_in_pending_start_time: payload.startedClock || null,
          walk_in_pending_end_time: payload.startedClock ? payload.plannedEndClock || null : null,
          lock_expires_at: null
        })
        .select("id, booking_number")
        .single()
    );

    /**
     * A start time was given, so this customer is already playing - check them in
     * here rather than leaving a session that is running on the floor and waiting
     * on the screen.
     *
     * A refused check-in is not a refused booking. The row that exists is exactly
     * the waiting walk-in this form would have made anyway, so the desk is told
     * what went wrong - almost always that no station of that type is free - and
     * can press Check In from the list once one is. Throwing here would lose the
     * customer's details over a full floor.
     */
    let checkedIn = false;
    let checkInError: string | null = null;
    let stationNumber: string | null = null;
    let checkedInAt: string | null = null;
    let heldUntil: string | null = null;
    let sharedPlayError: string | null = null;

    if (payload.startedClock) {
      const checkIn = await checkInWalkInSession(
        booking.id,
        payload.startedClock,
        payload.plannedEndClock,
        payload.preferredDeviceId,
        payload.startedDate
      );
      if (checkIn.success) {
        checkedIn = true;
        stationNumber = checkIn.stationNumber ?? null;
        checkedInAt = checkIn.checkedInAt ?? null;
        heldUntil = checkIn.heldUntil ?? null;
        if (isSplitOrLoserMode) {
          const participantName = payload.customerName.trim() || "Player 1";
          const sharedPlayResult = await setSharedPlayParticipants(
            booking.id,
            true,
            [participantName],
            [],
            [],
            null,
            null,
            null,
            null,
            true,
            resolvedPlayMode
          );
          if (!sharedPlayResult.success) sharedPlayError = sharedPlayResult.error;
        }
      } else {
        checkInError = checkIn.error ?? null;
      }
    }

    return {
      success: true,
      bookingId: booking.id,
      bookingNumber: booking.booking_number,
      checkedIn,
      checkedInAt,
      stationNumber,
      checkInError,
      heldUntil,
      sharedPlayError
    };
  } catch (err: any) {
    console.error("Create walk-in session error:", err);
    return { success: false, error: err.message };
  }
}

/**
 * The customer has arrived: claim a station and start the clock.
 *
 * Both halves happen inside `checkin_walkin_session`, so the timestamp comes from
 * the database rather than from whichever machine the front desk is standing at,
 * and two people pressing the button at once cannot start two sessions. Zero rows
 * back means either the booking was not waiting or the floor is full; the two are
 * told apart afterwards so the message says which.
 *
 * `startedClock` is the exception to the database clock, and the only one: a
 * customer who has been playing since before the desk got round to typing them
 * in. Given, the session is billed from that reading instead of from now. The
 * reading is still resolved to an instant down in SQL - what is checked here is
 * only that it is a time of day within reach, so the desk gets a sentence back
 * rather than a Postgres exception.
 */
export async function checkInWalkInSession(
  bookingId: string,
  /** 24-hour `HH:MM` play actually started at. Omitted or null means now. */
  startedClock?: string | null,
  /**
   * 24-hour `HH:MM` the customer expects to finish. Omitted or null holds the
   * station for `PROVISIONAL_SESSION_HOURS`, which is what every existing caller
   * wants. It decides how long the station is claimed for and nothing else - the
   * bill still comes from checkout.
   */
  plannedEndClock?: string | null,
  preferredDeviceId?: string | null,
  startedDate?: string | null
) {
  await requireStaff();

  try {
    const { data: booking, error: readError } = await supabaseAdmin
      .from("bookings")
      .select(
        `status, checked_in_at, billed_on_actual_time,
         walk_in_device_type_id, walk_in_device_type_name, walk_in_player_count,
         walk_in_pending_start_time, walk_in_pending_end_time,
         walk_in_preferred_device_id`
      )
      .eq("id", bookingId)
      .maybeSingle();

    if (readError) throw readError;
    if (!booking) return { success: false, error: "Booking not found." };
    if (!booking.billed_on_actual_time) {
      return { success: false, error: "This booking is not an open-ended walk-in session." };
    }
    if (booking.status === "checked_in") {
      return { success: false, error: "This customer is already checked in." };
    }
    if (booking.status !== "confirmed") {
      return {
        success: false,
        error: `A ${String(booking.status).replace(/_/g, " ")} booking cannot be checked in.`
      };
    }

    // Postgres TIME values arrive from Supabase with seconds (HH:MM:SS),
    // while the arena time parsers intentionally accept the UI's HH:MM value.
    const asClock = (value: string | null | undefined) => value ? value.slice(0, 5) : null;
    const requestedStart = asClock(startedClock || booking.walk_in_pending_start_time || null);
    const requestedEnd = asClock(plannedEndClock || booking.walk_in_pending_end_time || null);
    if (requestedStart && startedDate) {
      const explicitStart = resolveBackdatedStartOnDate(startedDate, requestedStart);
      if (!explicitStart.ok) return { success: false, error: explicitStart.error };
    }
    let startedFrom: string | null = null;
    let plannedEnd: string | null = null;
    if (requestedEnd) {
      const planned = startedDate && requestedStart
        ? resolvePlannedSessionOnDate(startedDate, requestedStart, requestedEnd)
        : resolvePlannedSession(requestedStart, requestedEnd);
      if (!planned.ok) return { success: false, error: planned.error };
      if (requestedStart) startedFrom = planned.session.start.clock;
      plannedEnd = planned.session.end.clock;
    } else if (requestedStart) {
      const resolved = startedDate
        ? resolveBackdatedStartOnDate(startedDate, requestedStart)
        : resolveBackdatedStart(requestedStart);
      if (!resolved.ok) return { success: false, error: resolved.error };
      startedFrom = resolved.start.clock;
    }

    const { data: deviceType, error: deviceTypeError } = await supabaseAdmin
      .from("device_types")
      .select("id, display_name, name, regular_hourly_rate, single_player_hourly_rate, included_players, extra_player_charge")
      .eq("id", booking.walk_in_device_type_id)
      .maybeSingle();

    if (deviceTypeError) throw deviceTypeError;
    if (!deviceType) return { success: false, error: "That device type no longer exists." };

    const selectedDeviceId = preferredDeviceId || booking.walk_in_preferred_device_id || null;
    const rpcName = selectedDeviceId
      ? "checkin_walkin_session_on_medium_station_v1"
      : "checkin_walkin_session";
    const { data, error } = await supabaseAdmin.rpc(rpcName, {
      p_booking_id: bookingId,
      p_device_type_id: deviceType.id,
      p_device_type: booking.walk_in_device_type_name || deviceType.display_name,
      p_hourly_rate: hourlyRateForPlayerCount(
        deviceType.name,
        Number(deviceType.regular_hourly_rate || 0),
        deviceType.single_player_hourly_rate,
        Number(booking.walk_in_player_count || 1)
      ),
      p_player_count: booking.walk_in_player_count || 1,
      p_included_players: Number(deviceType.included_players || 1),
      p_extra_player_charge: Number(deviceType.extra_player_charge || 0),
      p_provisional_hours: PROVISIONAL_SESSION_HOURS,
      p_started_clock: startedFrom,
      p_max_backdate_hours: MAX_BACKDATED_START_HOURS,
      p_planned_end: plannedEnd,
      p_max_session_hours: MAX_PLANNED_SESSION_HOURS,
      p_started_date: startedDate,
      ...(selectedDeviceId ? { p_device_id: selectedDeviceId } : {}),
    });

    if (error) throw error;

    const started = (data as Array<{
      started_at: string;
      device_id: string;
      station_number: string;
      held_until: string;
    }>) || [];

    if (started.length === 0) {
      return {
        success: false,
        error:
          `Every ${booking.walk_in_device_type_name || "station"} is in use right now. ` +
          `Free one up or move this customer to another device type.`
      };
    }

    const { error: clearPendingTimeError } = await supabaseAdmin
      .from("bookings")
      .update({ walk_in_pending_start_time: null, walk_in_pending_end_time: null })
      .eq("id", bookingId)
      .eq("status", "checked_in");
    if (clearPendingTimeError) throw clearPendingTimeError;

    return {
      success: true,
      checkedInAt: started[0].started_at,
      stationNumber: started[0].station_number,
      heldUntil: started[0].held_until
    };
  } catch (err: any) {
    console.error("Check-in walk-in session error:", err);
    return { success: false, error: err.message };
  }
}

/** Move a confirmed or checked-in single-slot booking to another station of the same device type. */
export async function changeBookingStation(bookingId: string, deviceId: string) {
  await requireStaff();

  try {
    if (!deviceId) return { success: false, error: "Choose a station." };
    const { data, error } = await supabaseAdmin.rpc("change_booking_station_v1", {
      p_booking_id: bookingId,
      p_device_id: deviceId,
    });
    if (error) throw error;
    const result = Array.isArray(data) ? data[0] : data;
    if (!result) return { success: false, error: "Could not move the booking to that station." };

    return {
      success: true,
      stationNumber: result.station_number as string,
      deviceTypeName: result.device_type_name as string,
    };
  } catch (err: any) {
    console.error("Change booking station error:", err);
    return {
      success: false,
      error: err?.message || "Could not change the station.",
    };
  }
}

/** Move a confirmed advance booking to another date/time slot, keeping its duration. */
export async function rescheduleAdvanceBookingSlot(input: {
  bookingId: string;
  slotDate: string;
  startClock: string;
  deviceId?: string | null;
}) {
  await requireStaff();

  try {
    const slotDate = String(input.slotDate || "").trim();
    const startClock = String(input.startClock || "").trim().slice(0, 5);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(slotDate)) {
      return { success: false as const, error: "Choose a valid date." };
    }
    if (!/^([01]\d|2[0-3]):([0-5]\d)$/.test(startClock)) {
      return { success: false as const, error: "Choose a valid start time." };
    }

    const { data, error } = await supabaseAdmin.rpc("move_advance_booking_slot_v1", {
      p_booking_id: input.bookingId,
      p_slot_date: slotDate,
      p_slot_start_time: `${startClock}:00`,
      p_device_id: input.deviceId || null,
    });
    if (error) throw error;

    const result = (Array.isArray(data) ? data[0] : data) as {
      slot_date: string;
      slot_start_time: string;
      slot_end_time: string;
      device_id: string;
      station_number: string;
    } | null;
    if (!result) {
      return { success: false as const, error: "Could not move this booking slot." };
    }

    revalidatePath("/admin/bookings");
    return {
      success: true as const,
      slotDate: result.slot_date,
      slotStartTime: result.slot_start_time,
      slotEndTime: result.slot_end_time,
      deviceId: result.device_id,
      stationNumber: result.station_number,
    };
  } catch (err: any) {
    console.error("Reschedule advance booking slot error:", err);
    return {
      success: false as const,
      error: String(err?.message || "Could not move this booking slot."),
    };
  }
}

/** Correct the device on an active walk-in without ending its session. */
export async function changeCheckedInWalkInDevice(bookingId: string, deviceTypeId: string) {
  await requireStaff();

  try {
    const { data, error } = await supabaseAdmin.rpc("change_checked_in_walkin_device_v1", {
      p_booking_id: bookingId,
      p_device_type_id: deviceTypeId,
    });
    if (error) throw error;
    const result = Array.isArray(data) ? data[0] : data;
    if (!result) return { success: false, error: "Could not move the session to that device." };

    const { data: sessionSlot, error: sessionSlotError } = await supabaseAdmin
      .from("booking_device_slots")
      .select("id, player_count")
      .eq("booking_id", bookingId)
      .maybeSingle();
    if (sessionSlotError) throw sessionSlotError;
    const { data: nextType, error: nextTypeError } = await supabaseAdmin
      .from("device_types")
      .select("name, regular_hourly_rate, single_player_hourly_rate, extra_player_charge")
      .eq("id", deviceTypeId)
      .maybeSingle();
    if (nextTypeError) throw nextTypeError;
    if (sessionSlot && nextType) {
      const { error: rateError } = await supabaseAdmin
        .from("booking_device_slots")
        .update({
          hourly_rate: hourlyRateForPlayerCount(
            nextType.name,
            Number(nextType.regular_hourly_rate || 0),
            nextType.single_player_hourly_rate,
            Number(sessionSlot.player_count || 1)
          ),
          extra_player_charge: Number(nextType.extra_player_charge || 0)
        })
        .eq("id", sessionSlot.id);
      if (rateError) throw rateError;
    }

    return {
      success: true,
      stationNumber: result.station_number,
      deviceTypeName: result.device_type_name,
    };
  } catch (err: any) {
    console.error("Change checked-in walk-in device error:", err);
    const message = String(err?.message || "Could not change the session device.");
    return {
      success: false,
      error: message.includes("No station of this device type is free")
        ? "No station of that device type is free for this session. The current device was left unchanged."
        : message,
    };
  }
}

/** Move an active shared-play booking to a supported station and device rate. */
export async function changeCheckedInSharedPlayDevice(bookingId: string, deviceTypeId: string) {
  await requireStaff();

  try {
    const { data, error } = await supabaseAdmin.rpc("change_checked_in_shared_play_device_v1", {
      p_booking_id: bookingId,
      p_device_type_id: deviceTypeId,
    });
    if (error) throw error;
    const result = Array.isArray(data) ? data[0] : data;
    if (!result) return { success: false, error: "Could not move the session to that device." };

    return {
      success: true,
      stationNumber: result.station_number,
      deviceTypeName: result.device_type_name,
    };
  } catch (err: any) {
    console.error("Change checked-in shared-play device error:", err);
    const message = String(err?.message || "Could not change the session device.");
    return {
      success: false,
      error: message.includes("No station of this device type is free")
        ? "No station of that device type is free for this session. The current device and charges were left unchanged."
        : message,
    };
  }
}

/** Correct the recorded start date and time on an active walk-in session. */
export async function changeCheckedInWalkInStartTime(bookingId: string, startedClock: string, startedDate: string) {
  await requireStaff();

  const resolved = resolveBackdatedStartOnDate(startedDate, startedClock);
  if (!resolved.ok) return { success: false, error: resolved.error };

  try {
    const { data, error } = await supabaseAdmin.rpc("change_checked_in_walkin_start_v1", {
      p_booking_id: bookingId,
      p_started_clock: resolved.start.clock,
      p_started_date: startedDate,
    });
    if (error) throw error;
    const result = Array.isArray(data) ? data[0] : data;
    if (!result) return { success: false, error: "Could not update the session start time." };

    return { success: true, checkedInAt: result.checked_in_at };
  } catch (err: any) {
    console.error("Change checked-in walk-in start time error:", err);
    return {
      success: false,
      error: String(err?.message || "Could not update the session start time."),
    };
  }
}

/**
 * Change when a live walk-in is expected to finish, or take the plan off.
 *
 * Customers change their minds - they order food, they win a frame, they stay
 * another hour - and until this existed the only way to alter the hold was to
 * check them out. It matters because of what the planned end now does: the
 * station goes back on sale the moment the stated finish passes, so a customer
 * who said "nine" and meant "ten" would spend an hour looking free while sitting
 * at it.
 *
 * The check that makes this safe is in SQL, not here. Between the plan being set
 * and being extended, the hours it freed may already have been sold, so
 * `set_walkin_planned_end` re-tests the new window against the station under the
 * same advisory lock `assign_device_slot` takes. What is checked up here is only
 * the shape of the reading, so the desk gets a sentence rather than a Postgres
 * exception.
 */
export async function setWalkInPlannedEnd(
  bookingId: string,
  /** 24-hour `HH:MM` the customer now expects to finish, or null to remove it. */
  plannedEndClock: string | null
) {
  await requireStaff();

  if (plannedEndClock) {
    // Read against now rather than against the session's start, which this has
    // not loaded: a changed finish can only ever point forwards, so "now" is the
    // right floor for it. SQL applies the stricter test - within
    // MAX_PLANNED_SESSION_HOURS of the *start* - once it has the row.
    const planned = resolvePlannedSession(null, plannedEndClock);
    if (!planned.ok) return { success: false, error: planned.error };
  }

  try {
    const { data, error } = await supabaseAdmin.rpc("set_walkin_planned_end", {
      p_booking_id: bookingId,
      p_planned_end: plannedEndClock,
      p_max_session_hours: MAX_PLANNED_SESSION_HOURS,
      p_provisional_hours: PROVISIONAL_SESSION_HOURS
    });

    if (error) throw error;

    const changed = (data as Array<{ held_until: string; station_number: string }>) || [];

    if (changed.length === 0) {
      return {
        success: false,
        error: "That booking is not a session in progress, so it has nothing to hold."
      };
    }

    return {
      success: true,
      heldUntil: changed[0].held_until,
      stationNumber: changed[0].station_number
    };
  } catch (err: any) {
    console.error("Set walk-in planned end error:", err);
    return { success: false, error: err.message };
  }
}

/** Extend the expected finish of a checked-in, fixed online booking. */
export async function setOnlineBookingExpectedFinish(
  bookingId: string,
  plannedEndClock: string
) {
  await requireStaff();
  const planned = resolvePlannedSession(null, plannedEndClock);
  if (!planned.ok) return { success: false, error: planned.error };

  try {
    const { data, error } = await supabaseAdmin.rpc("set_online_booking_expected_finish", {
      p_booking_id: bookingId,
      p_expected_end: plannedEndClock,
    });
    if (error) throw error;
    const changed = (data as Array<{ expected_end: string; station_number: string }>) || [];
    if (!changed.length) {
      return { success: false, error: "This is not a checked-in fixed booking." };
    }
    return { success: true, heldUntil: changed[0].expected_end, stationNumber: changed[0].station_number };
  } catch (err: any) {
    console.error("Set online booking expected finish error:", err);
    return { success: false, error: err.message };
  }
}

/**
 * Stop every participant's timer when a shared-play walk-in is checked out.
 * This records no payment; it only finalizes the play window and leaves its
 * charge available for later settlement.
 */
async function closeOpenSharedPlayParticipants(bookingId: string, endedAt: Date) {
  const { data: participants, error: participantsError } = await supabaseAdmin
    .from("shared_play_participants")
    .select("id")
    .eq("booking_id", bookingId);
  if (participantsError) throw participantsError;

  const participantIds = (participants || []).map((participant: { id: string }) => participant.id);
  if (participantIds.length === 0) return;

  const checkoutAt = endedAt.toISOString();
  const { error: periodsError } = await supabaseAdmin
    .from("shared_play_periods")
    .update({ ended_at: checkoutAt })
    .in("participant_id", participantIds)
    .is("ended_at", null)
    .lt("started_at", checkoutAt);
  if (periodsError) throw periodsError;

  const { error: participantsUpdateError } = await supabaseAdmin
    .from("shared_play_participants")
    .update({ checked_out_at: checkoutAt })
    .in("id", participantIds)
    .is("checked_out_at", null);
  if (participantsUpdateError) throw participantsUpdateError;
}

/**
 * The customer is leaving: stop the clock and work out what they owe.
 *
 * The two timestamps come back from `checkout_walkin_session`, which is also what
 * refuses a session that never started or has already ended. Everything after
 * that is bookkeeping against those two numbers: the slot row is rewritten from
 * the placeholder window claimed at check-in to the window actually played, and
 * the price is computed with the same helpers the customer flow uses, so an hour
 * costs the same whoever booked it.
 *
 * A planned end on the booking changes nothing here. It was a statement of when
 * the customer expected to leave, written onto the slot row so the floor knew
 * what to expect; what they are billed for is the time between these two
 * timestamps, whether they left early or sat on past it.
 */
export async function checkOutWalkInSession(
  bookingId: string,
  /**
   * When the customer actually left, on the arena's clock.
   *
   * Omitted, the database clock decides exactly as it always did - so the
   * ordinary checkout is unchanged and this argument is only ever the answer to
   * "they left earlier than this".
   *
   * Sent as a date and a clock rather than an instant on purpose: the browser
   * would otherwise be converting to UTC with its own idea of the offset, and a
   * desk on a laptop whose zone is wrong would silently bill the wrong window.
   * The conversion happens in SQL, against a named zone.
   */
  statedEnd?: { date: string; clock: string }
) {
  await requireStaff();

  try {
    const activeCheck = await ensureNoActiveSharedPlayPlayers(bookingId);
    if (!activeCheck.ok) return { success: false, error: activeCheck.error };

    if (statedEnd) {
      // Checked here as well as in the database, because this is a public
      // endpoint and `statedEnd` is whatever the caller sent. The database
      // repeats it; neither copy is the only one.
      const { data: session } = await supabaseAdmin
        .from("bookings")
        .select("checked_in_at")
        .eq("id", bookingId)
        .maybeSingle();

      const resolved = resolveCheckoutTime(
        { date: statedEnd.date, clock: statedEnd.clock, checkedInAt: session?.checked_in_at }
      );
      if (!resolved.ok) return { success: false, error: resolved.error };
    }

    const { data, error } = await supabaseAdmin.rpc("checkout_walkin_session", {
      p_booking_id: bookingId,
      p_completed_date: statedEnd?.date ?? null,
      p_completed_clock: statedEnd?.clock ?? null
    });

    if (error) throw error;

    const ended = (data as Array<{
      started_at: string;
      ended_at: string;
      played_minutes: number;
    }>) || [];

    if (ended.length === 0) {
      // The RPC refuses anything that is not a session in progress; say which.
      const { data: booking } = await supabaseAdmin
        .from("bookings")
        .select("status, billed_on_actual_time, completed_at, shared_play_enabled")
        .eq("id", bookingId)
        .maybeSingle();

      if (!booking) return { success: false, error: "Booking not found." };
      if (!booking.billed_on_actual_time) {
        return { success: false, error: "This booking is not an open-ended walk-in session." };
      }
      if (booking.status === "confirmed") {
        return {
          success: false,
          error: "This customer has not checked in yet, so there is no session to close."
        };
      }
      if (booking.status === "completed") {
        if (booking.billed_on_actual_time && booking.completed_at) {
          if (booking.shared_play_enabled) {
            await closeOpenSharedPlayParticipants(bookingId, new Date(booking.completed_at));
          }
          await saveSharedPlayShares(bookingId, new Date(booking.completed_at));
          const { data: completedBooking, error: completedError } = await supabaseAdmin
            .from("bookings")
            .select("device_subtotal, total_amount, hour_pass_discount")
            .eq("id", bookingId)
            .single();
          if (completedError) throw completedError;
          return {
            success: true,
            deviceSubtotal: Number(completedBooking.device_subtotal || 0),
            totalAmount: Number(completedBooking.total_amount || 0),
            hourPassDiscount: Number(completedBooking.hour_pass_discount || 0),
          };
        }
        return { success: false, error: "This session has already been checked out." };
      }
      return {
        success: false,
        error: `A ${String(booking.status).replace(/_/g, " ")} booking cannot be checked out.`
      };
    }

    const session = ended[0];
    const startedAt = new Date(session.started_at);
    const endedAt = new Date(session.ended_at);

    const { data: slot, error: slotError } = await supabaseAdmin
      .from("booking_device_slots")
      .select("id, hourly_rate, player_count, included_players, extra_player_charge")
      .eq("booking_id", bookingId)
      .maybeSingle();

    if (slotError) throw slotError;
    if (!slot) {
      return {
        success: false,
        error: "This session has no station on it, so it cannot be priced. Contact support."
      };
    }

    const pricing = priceSession({
      playedMinutes: session.played_minutes,
      hourlyRate: Number(slot.hourly_rate || 0),
      playerCount: Number(slot.player_count || 1),
      includedPlayers: Number(slot.included_players || 1),
      extraPlayerCharge: Number(slot.extra_player_charge || 0)
    });
    let extraPlayersTotal = pricing.extraPlayersTotal;
    let deviceSubtotal = pricing.deviceSubtotal;

    // Food already on the booking stays; only the device side is priced here.
    const { data: current, error: currentError } = await supabaseAdmin
      .from("bookings")
      .select(
        "customer_phone, food_subtotal, accessories_subtotal, promo_discount, walk_in_device_type_id, walk_in_device_type_name, shared_play_enabled"
      )
      .eq("id", bookingId)
      .single();

    if (currentError) throw currentError;

    if (current.shared_play_enabled) {
      // Ending a shared-play session closes each participant's timer and leaves
      // the resulting bill due. Checkout itself does not record payment.
      await closeOpenSharedPlayParticipants(bookingId, endedAt);
    }

    let sharedPlayCalculation: ReturnType<typeof calculateSharedPlayShares> | null = null;
    let billedPricing = pricing;
    if (current.shared_play_enabled) {
      const { data: participants, error: participantsError } = await supabaseAdmin
        .from("shared_play_participants")
        .select("id")
        .eq("booking_id", bookingId);
      if (participantsError) throw participantsError;
      const participantIds = (participants || []).map((participant: { id: string }) => participant.id);
      if (participantIds.length === 0) {
        throw new Error("Shared play is enabled but the booking has no participants.");
      }

      const { data: periods, error: periodsError } = await supabaseAdmin
        .from("shared_play_periods")
        .select("id, participant_id, started_at, ended_at, hourly_rate, extra_player_rate, included_players, frame_result")
        .in("participant_id", participantIds);
      if (periodsError) throw periodsError;

      sharedPlayCalculation = calculateSharedPlayShares(
        periods || [],
        Number(slot.hourly_rate || 0),
        Number(slot.extra_player_charge || 0),
        Number(slot.included_players || 1),
        null,
        endedAt
      );
      extraPlayersTotal = sharedPlayCalculation.extraPlayersTotal;
      const sharedPlayDeviceCharges = sharedPlayCalculation.deviceCharges;
      deviceSubtotal = roundToTwo(sharedPlayDeviceCharges + extraPlayersTotal);
      billedPricing = {
        ...pricing,
        playedMinutes: Math.ceil(sharedPlayCalculation.trackedHours * 60),
        durationHours: sharedPlayCalculation.trackedHours,
        deviceCharges: sharedPlayDeviceCharges,
        extraPlayersTotal,
        deviceSubtotal
      };

      for (const share of sharedPlayCalculation.shares) {
        const { error: shareError } = await supabaseAdmin
          .from("shared_play_participants")
          .update({ billed_amount: share.amount })
          .eq("id", share.participantId);
        if (shareError) throw shareError;
      }
    }

    // The window actually played replaces the placeholder claimed at check-in, so
    // availability, the timeline and the utilisation reports all describe the
    // session that happened rather than the one that was provisionally held.
    const { error: slotUpdateError } = await supabaseAdmin
      .from("booking_device_slots")
      .update({
        slot_date: toSlotDate(startedAt),
        slot_start_time: toClockTime(startedAt),
        slot_end_time: toClockTime(endedAt),
        duration_hours: pricing.durationHours,
        slot_total: billedPricing.deviceCharges,
        extra_players_total: extraPlayersTotal
      })
      .eq("id", slot.id);

    if (slotUpdateError) throw slotUpdateError;

    // Happy hour rules name devices either way round, so the matcher is given the
    // display name and the internal one - the same pair the online quote passes.
    const { data: sessionDeviceType } = await supabaseAdmin
      .from("device_types")
      .select("name, display_name")
      .eq("id", current.walk_in_device_type_id)
      .maybeSingle();

    // Both discounts are resolved now, against the hours actually played, using
    // the same helpers the online quote uses. Neither could be worked out when the
    // walk-in was created: there was no amount to take a percentage of, and no
    // window to test against a happy hour.
    const discountable = deviceSubtotal;

    const membership = await resolveActiveMembership(current.customer_phone || "");
    const subscriptionDiscount = calculateMembershipDiscount(
      discountable,
      membership.discountPercentage
    );

    // Matched on the real window. `isSlotWithinTimeRange` is strict - the whole
    // session has to sit inside the rule's hours - so a customer who plays past
    // the end of a happy hour loses it, exactly as an online booking of those same
    // hours would have.
    const happyHour = await resolveHappyHour(
      sessionDeviceType?.display_name || current.walk_in_device_type_name || "",
      sessionDeviceType?.name || current.walk_in_device_type_name || "",
      startedAt,
      formatDbTime(toClockTime(startedAt)),
      formatDbTime(toClockTime(endedAt)),
      discountable
    );

    const foodSubtotal = Number(current.food_subtotal || 0);
    const accessoriesSubtotal = Number(current.accessories_subtotal || 0);
    const promoDiscount = Number(current.promo_discount || 0);

    // Discounts can never exceed the charges they apply to - the same cap the
    // online quote applies, and the reason a stacked pair cannot make play free.
    const totalDiscount = Math.min(
      roundToTwo(subscriptionDiscount + happyHour.discount + promoDiscount),
      discountable
    );

    const totalAmount = Math.max(
      0,
      roundToTwo(deviceSubtotal + foodSubtotal + accessoriesSubtotal - totalDiscount)
    );

    const { error: bookingUpdateError } = await supabaseAdmin
      .from("bookings")
      .update({
        device_subtotal: deviceSubtotal,
        subscription_discount: subscriptionDiscount,
        happy_hour_discount: happyHour.discount,
        hour_pass_discount: 0,
        total_amount: totalAmount,
        updated_at: new Date().toISOString()
      })
      .eq("id", bookingId);

    if (bookingUpdateError) throw bookingUpdateError;

    await rewriteSessionLineItems(
      bookingId,
      billedPricing,
      Number(slot.hourly_rate || 0),
      {
        subscriptionDiscount,
        subscriptionPercentage: membership.discountPercentage,
        happyHour
      },
      sharedPlayCalculation !== null
    );
    await saveSharedPlayShares(bookingId, endedAt);

    const { data: finalBooking, error: finalBookingError } = await supabaseAdmin
      .from("bookings")
      .select("hour_pass_discount, total_amount")
      .eq("id", bookingId)
      .single();
    if (finalBookingError) throw finalBookingError;

    return {
      success: true,
      startedAt: session.started_at,
      endedAt: session.ended_at,
      playedMinutes: pricing.playedMinutes,
      durationLabel: formatPlayedDuration(pricing.playedMinutes),
      deviceSubtotal,
      subscriptionDiscount,
      happyHourDiscount: happyHour.discount,
      happyHourRuleName: happyHour.ruleName,
      totalAmount: Number(finalBooking.total_amount || totalAmount),
      hourPassDiscount: Number(finalBooking.hour_pass_discount || 0)
    };
  } catch (err: any) {
    console.error("Check-out walk-in session error:", err);
    return { success: false, error: err.message };
  }
}

/** Correct a completed, unpaid standard walk-in checkout and reprice it. */
export async function editWalkInCheckoutTime(
  bookingId: string,
  statedEnd: { date: string; clock: string }
) {
  await requireAdmin();

  try {
    const { data: booking, error: bookingError } = await supabaseAdmin
      .from("bookings")
      .select("status, billed_on_actual_time, checked_in_at, completed_at, shared_play_enabled, customer_phone, food_subtotal, accessories_subtotal, promo_discount, walk_in_device_type_id, walk_in_device_type_name, amount_paid, payment_status, hour_pass_discount, manual_discount")
      .eq("id", bookingId)
      .maybeSingle();
    if (bookingError) throw bookingError;
    if (!booking) return { success: false, error: "Booking not found." };
    if (booking.status !== "completed" || !booking.billed_on_actual_time || !booking.completed_at) {
      return { success: false, error: "Only a completed walk-in session can have its checkout time edited." };
    }
    if (booking.shared_play_enabled) {
      return { success: false, error: "Checkout time editing is not available for shared-play sessions yet." };
    }
    if (Number(booking.amount_paid || 0) > 0 || booking.payment_status === "paid" || booking.payment_status === "refunded") {
      return { success: false, error: "Checkout time can only be edited before any payment is recorded." };
    }
    if (Number(booking.hour_pass_discount || 0) > 0 || Number(booking.manual_discount || 0) > 0) {
      return { success: false, error: "Checkout time cannot be edited after an hour-pass or manual discount was applied." };
    }

    const resolved = resolveCheckoutTime({
      date: statedEnd.date,
      clock: statedEnd.clock,
      checkedInAt: booking.checked_in_at
    });
    if (!resolved.ok) return { success: false, error: resolved.error };

    const startedAt = new Date(booking.checked_in_at);
    const endedAt = new Date(`${resolved.date}T${resolved.clock}+05:30`);
    if (!Number.isFinite(endedAt.getTime())) {
      return { success: false, error: "Choose a valid checkout date and time." };
    }
    const played = Math.max(1, Math.ceil((endedAt.getTime() - startedAt.getTime()) / 60_000));

    const { data: slot, error: slotError } = await supabaseAdmin
      .from("booking_device_slots")
      .select("id, hourly_rate, player_count, included_players, extra_player_charge")
      .eq("booking_id", bookingId)
      .maybeSingle();
    if (slotError) throw slotError;
    if (!slot) return { success: false, error: "This session has no station on it, so it cannot be repriced." };

    const pricing = priceSession({
      playedMinutes: played,
      hourlyRate: Number(slot.hourly_rate || 0),
      playerCount: Number(slot.player_count || 1),
      includedPlayers: Number(slot.included_players || 1),
      extraPlayerCharge: Number(slot.extra_player_charge || 0)
    });
    const deviceSubtotal = pricing.deviceSubtotal;
    const { data: deviceType, error: deviceTypeError } = await supabaseAdmin
      .from("device_types")
      .select("name, display_name")
      .eq("id", booking.walk_in_device_type_id)
      .maybeSingle();
    if (deviceTypeError) throw deviceTypeError;

    const membership = await resolveActiveMembership(booking.customer_phone || "");
    const subscriptionDiscount = calculateMembershipDiscount(deviceSubtotal, membership.discountPercentage);
    const happyHour = await resolveHappyHour(
      deviceType?.display_name || booking.walk_in_device_type_name || "",
      deviceType?.name || booking.walk_in_device_type_name || "",
      startedAt,
      formatDbTime(toClockTime(startedAt)),
      formatDbTime(toClockTime(endedAt)),
      deviceSubtotal
    );
    const promoDiscount = Number(booking.promo_discount || 0);
    const totalDiscount = Math.min(
      roundToTwo(subscriptionDiscount + happyHour.discount + promoDiscount),
      deviceSubtotal
    );
    const totalAmount = Math.max(0, roundToTwo(
      deviceSubtotal + Number(booking.food_subtotal || 0) + Number(booking.accessories_subtotal || 0) - totalDiscount
    ));
    const updatedAt = new Date().toISOString();

    const { data: updatedBooking, error: updateBookingError } = await supabaseAdmin
      .from("bookings")
      .update({
        completed_at: endedAt.toISOString(),
        completed_at_is_stated: true,
        device_subtotal: deviceSubtotal,
        subscription_discount: subscriptionDiscount,
        happy_hour_discount: happyHour.discount,
        total_amount: totalAmount,
        payment_status: settlementStatus({ amountPaid: Number(booking.amount_paid || 0), total: totalAmount }),
        updated_at: updatedAt
      })
      .eq("id", bookingId)
      .eq("status", "completed")
      .eq("completed_at", booking.completed_at)
      .select("id")
      .maybeSingle();
    if (updateBookingError) throw updateBookingError;
    if (!updatedBooking) {
      return { success: false, error: "This booking changed while you were editing it. Refresh and try again." };
    }

    const { error: slotUpdateError } = await supabaseAdmin
      .from("booking_device_slots")
      .update({
        slot_date: toSlotDate(startedAt),
        slot_start_time: toClockTime(startedAt),
        slot_end_time: toClockTime(endedAt),
        duration_hours: pricing.durationHours,
        slot_total: pricing.deviceCharges,
        extra_players_total: pricing.extraPlayersTotal
      })
      .eq("id", slot.id);
    if (slotUpdateError) throw slotUpdateError;

    const { data: participants, error: participantsError } = await supabaseAdmin
      .from("shared_play_participants")
      .select("id")
      .eq("booking_id", bookingId);
    if (participantsError) throw participantsError;
    const participantIds = (participants || []).map((participant: { id: string }) => participant.id);
    if (participantIds.length > 0) {
      const { error: periodsUpdateError } = await supabaseAdmin
        .from("shared_play_periods")
        .update({ ended_at: endedAt.toISOString() })
        .in("participant_id", participantIds)
        .eq("ended_at", booking.completed_at);
      if (periodsUpdateError) throw periodsUpdateError;
    }

    await rewriteSessionLineItems(
      bookingId,
      pricing,
      Number(slot.hourly_rate || 0),
      { subscriptionDiscount, subscriptionPercentage: membership.discountPercentage, happyHour }
    );
    revalidatePath("/admin/bookings");

    return {
      success: true,
      completedAt: endedAt.toISOString(),
      durationLabel: formatPlayedDuration(pricing.playedMinutes),
      totalAmount
    };
  } catch (err: any) {
    console.error("Edit walk-in checkout time error:", err);
    return { success: false, error: err.message || "Could not update the checkout time." };
  }
}

/**
 * Replaces the device and discount lines on a session with ones describing what
 * was actually played and what it earned.
 *
 * Food added during the session is left alone: it is billed at menu price and has
 * nothing to do with how long the customer sat at the machine.
 */
async function rewriteSessionLineItems(
  bookingId: string,
  pricing: ReturnType<typeof priceSession>,
  hourlyRate: number,
  discounts: {
    subscriptionDiscount: number;
    subscriptionPercentage: number;
    happyHour: { ruleId: string | null; ruleName: string | null; discount: number };
  },
  sharedPlay = false
) {
  await supabaseAdmin
    .from("booking_line_items")
    .delete()
    .eq("booking_id", bookingId)
    .in("item_type", ["device", "extra_players", "subscription_discount", "happy_hour_discount", "hour_pass_discount"]);

  const lineItems: any[] = [
    {
      booking_id: bookingId,
      item_type: "device",
      description: `Actual Play (${formatPlayedDuration(pricing.playedMinutes)} × ₹${hourlyRate}/hr)`,
      quantity: pricing.durationHours,
      unit_price: hourlyRate,
      line_total: pricing.deviceCharges,
      added_by: "admin",
      is_paid: false,
      display_order: 1
    }
  ];

  if (sharedPlay && pricing.extraPlayersTotal > 0) {
    lineItems.push({
      booking_id: bookingId,
      item_type: "extra_players",
      description: "Shared play extra-player charges",
      quantity: 1,
      unit_price: pricing.extraPlayersTotal,
      line_total: pricing.extraPlayersTotal,
      added_by: "admin",
      is_paid: false,
      display_order: 2
    });
  } else if (!sharedPlay && pricing.extraPlayersCount > 0) {
    lineItems.push({
      booking_id: bookingId,
      item_type: "extra_players",
      description: `Extra Players (${pricing.extraPlayersCount} × ₹${pricing.perExtraPlayer})`,
      quantity: pricing.extraPlayersCount,
      unit_price: pricing.perExtraPlayer,
      line_total: pricing.extraPlayersTotal,
      added_by: "admin",
      is_paid: false,
      display_order: 2
    });
  }

  if (discounts.subscriptionDiscount > 0) {
    lineItems.push({
      booking_id: bookingId,
      item_type: "subscription_discount",
      description: `Subscription Discount (${discounts.subscriptionPercentage}%)`,
      quantity: 1,
      unit_price: -discounts.subscriptionDiscount,
      line_total: -discounts.subscriptionDiscount,
      added_by: "admin",
      is_paid: false,
      display_order: 3
    });
  }

  if (discounts.happyHour.discount > 0) {
    lineItems.push({
      booking_id: bookingId,
      item_type: "happy_hour_discount",
      description: discounts.happyHour.ruleName
        ? `Happy Hour Discount (${discounts.happyHour.ruleName})`
        : "Happy Hour Discount",
      quantity: 1,
      unit_price: -discounts.happyHour.discount,
      line_total: -discounts.happyHour.discount,
      reference_type: discounts.happyHour.ruleId ? "happy_hour" : null,
      reference_id: discounts.happyHour.ruleId,
      added_by: "admin",
      is_paid: false,
      display_order: 4
    });
  }

  const { error } = await supabaseAdmin.from("booking_line_items").insert(lineItems);
  if (error) console.error("Failed to rewrite session line items:", error);
}

/**
 * Update player count for a booking slot
 */
export async function updatePlayerCount(slotId: string, newPlayerCount: number, maxPlayers: number) {
  await requireStaff();

  try {
    // Validate player count
    if (newPlayerCount < 1) {
      return { success: false, error: "Player count must be at least 1" };
    }

    if (newPlayerCount > maxPlayers) {
      return { success: false, error: `Player count cannot exceed ${maxPlayers}` };
    }

    // Get current slot details and booking info
    const { data: slot, error: slotError } = await supabaseAdmin
      .from("booking_device_slots")
      .select("*, devices(device_type:device_types(name, regular_hourly_rate, single_player_hourly_rate)), bookings!inner(id, status, payment_status, total_amount, amount_paid, device_subtotal, food_subtotal, accessories_subtotal, subscription_discount, promo_discount, happy_hour_discount, hour_pass_discount, billed_on_actual_time, completed_at)")
      .eq("id", slotId)
      .single();

    if (slotError || !slot) throw slotError || new Error("Slot not found");

    const bookingPaymentStatus = derivePaymentStatus(
      Number(slot.bookings.total_amount || 0),
      Number(slot.bookings.amount_paid || 0),
      slot.bookings.payment_status,
      slot.bookings.billed_on_actual_time === true && !slot.bookings.completed_at,
      slot.bookings.billed_on_actual_time === true
    );
    if (
      slot.bookings.status === "cancelled" ||
      bookingPaymentStatus === "paid" ||
      bookingPaymentStatus === "refunded"
    ) {
      return {
        success: false,
        error: slot.bookings.status === "cancelled"
          ? "This booking is cancelled. Player count can no longer be changed."
          : "This booking is fully settled. Player count can no longer be changed."
      };
    }

    /**
     * A session in progress has no bill to adjust.
     *
     * Its `duration_hours` is the provisional block claimed at check-in, not
     * anything the customer has played, so pricing extra players against it would
     * write a total nobody owes - and checkout recomputes the whole bill from the
     * real duration anyway. Record who is playing and leave the money alone.
     */
    const isLiveSession =
      slot.bookings.billed_on_actual_time === true && !slot.bookings.completed_at;
    const deviceType = slot.devices?.device_type;
    const newHourlyRate = deviceType
      ? hourlyRateForPlayerCount(
          deviceType.name,
          Number(deviceType.regular_hourly_rate || 0),
          deviceType.single_player_hourly_rate,
          newPlayerCount
        )
      : Number(slot.hourly_rate || 0);

    if (isLiveSession) {
      const { error: playerCountError } = await supabaseAdmin
        .from("booking_device_slots")
        .update({ player_count: newPlayerCount, hourly_rate: newHourlyRate })
        .eq("id", slotId);

      if (playerCountError) throw playerCountError;

      return {
        success: true,
        message: `Player count updated to ${newPlayerCount}. The bill is calculated at checkout.`,
        newPlayerCount,
        difference: 0
      };
    }

    const includedPlayers = slot.included_players || 1;
    const extraPlayerCharge = slot.extra_player_charge || 0;
    const durationHours = slot.duration_hours || 1;
    const oldPlayerCount = slot.player_count || includedPlayers;

    // Each player's share is rounded before they are added up, so adding a player
    // at the counter costs the same as the one before it.
    const newExtraPlayers = Math.max(0, newPlayerCount - includedPlayers);
    const newExtraPlayersTotal = extraPlayersCharge(newExtraPlayers, extraPlayerCharge, durationHours);
    const newDeviceCharge = deviceCharge(newHourlyRate, durationHours);

    const oldExtraPlayers = Math.max(0, oldPlayerCount - includedPlayers);
    const oldExtraPlayersTotal = extraPlayersCharge(oldExtraPlayers, extraPlayerCharge, durationHours);
    const oldDeviceCharge = deviceCharge(Number(slot.hourly_rate || 0), durationHours);

    // Calculate difference in total
    const difference = newDeviceCharge + newExtraPlayersTotal - oldDeviceCharge - oldExtraPlayersTotal;

    // Update slot
    const { error: updateSlotError } = await supabaseAdmin
      .from("booking_device_slots")
      .update({
        player_count: newPlayerCount,
        hourly_rate: newHourlyRate,
        extra_players_total: newExtraPlayersTotal
      })
      .eq("id", slotId);

    if (updateSlotError) throw updateSlotError;

    // Recalculate booking amounts properly
    const newDeviceSubtotal = Number(slot.bookings.device_subtotal) + difference;
    const foodSubtotal = Number(slot.bookings.food_subtotal || 0);
    const accessoriesSubtotal = Number(slot.bookings.accessories_subtotal || 0);
    const subscriptionDiscount = Number(slot.bookings.subscription_discount || 0);
    const promoDiscount = Number(slot.bookings.promo_discount || 0);
    const happyHourDiscount = Number(slot.bookings.happy_hour_discount || 0);
    const hourPassDiscount = Number(slot.bookings.hour_pass_discount || 0);

    // Recalculate total: (device + food + accessories) - all discounts
    const newTotalAmount = newDeviceSubtotal + foodSubtotal + accessoriesSubtotal - subscriptionDiscount - promoDiscount - happyHourDiscount - hourPassDiscount;

    const { error: updateBookingError } = await supabaseAdmin
      .from("bookings")
      .update({
        device_subtotal: newDeviceSubtotal,
        total_amount: newTotalAmount,
        payment_status: settlementStatus({
          amountPaid: Number(slot.bookings.amount_paid || 0),
          total: newTotalAmount
        }),
        updated_at: new Date().toISOString()
      })
      .eq("id", slot.bookings.id);

    if (updateBookingError) throw updateBookingError;

    return {
      success: true,
      message: `Player count updated to ${newPlayerCount}`,
      newTotal: newTotalAmount
    };
  } catch (err: any) {
    console.error("Update player count error:", err);
    return { success: false, error: err.message };
  }
}

/**
 * Get bookings for timeline view - specific date
 */
export async function getTimelineBookings(date: string): Promise<{ success: boolean; bookings: TimelineBooking[]; error?: string }> {
  await requireStaff();

  try {
    const { data, error } = await supabaseAdmin
      .from("booking_device_slots")
      .select(`
        id,
        device_id,
        slot_date,
        slot_start_time,
        slot_end_time,
        device_type,
        device_station_number,
        bookings!inner(
          id,
          booking_number,
          customer_name,
          customer_phone,
          status,
          total_amount
        )
      `)
      .eq("slot_date", date)
      .in("bookings.status", ["confirmed", "checked_in", "completed", "locked"])
      .order("slot_start_time", { ascending: true });

    if (error) throw error;

    const timelineBookings: TimelineBooking[] = (data || []).map((slot: any) => ({
      id: slot.bookings.id,
      booking_number: slot.bookings.booking_number,
      customer_name: slot.bookings.customer_name,
      customer_phone: slot.bookings.customer_phone,
      device_type: slot.device_type,
      device_station_number: slot.device_station_number,
      device_id: slot.device_id,
      slot_start_time: slot.slot_start_time,
      slot_end_time: slot.slot_end_time,
      slot_date: slot.slot_date,
      status: slot.bookings.status,
      total_amount: slot.bookings.total_amount
    }));

    return { success: true, bookings: timelineBookings };
  } catch (err: any) {
    console.error("Get timeline bookings error:", err);
    return { success: false, error: err.message, bookings: [] };
  }
}

/** The billing dialog's checkout. Same completion, so the same rules apply. */
export async function closeBooking(bookingId: string) {
  await requireStaff();

  try {
    const activeCheck = await ensureNoActiveSharedPlayPlayers(bookingId);
    if (!activeCheck.ok) return { success: false, error: activeCheck.error };

    const allowed = await resolveCheckoutStatus(bookingId);
    if (!allowed.ok) return { success: false, error: allowed.error };

    const now = new Date().toISOString();
    await saveSharedPlayShares(bookingId, new Date(now));
    await creditRemainingSharedPlayPrepaidSurplus(bookingId, new Date(now));

    const { data, error } = await supabaseAdmin
      .from("bookings")
      .update({
        status: "completed",
        completed_at: now,
        updated_at: now
      })
      .eq("id", bookingId)
      .eq("status", allowed.from)
      .select("id")
      .maybeSingle();

    if (error) throw error;
    if (!data) {
      return { success: false, error: "This booking changed while you were working on it. Refresh and try again." };
    }

    return { success: true };
  } catch (err: any) {
    console.error("Close booking error:", err);
    return { success: false, error: err.message };
  }
}

export async function getBookingBillingDetails(bookingId: string) {
  await requireStaff();

  try {
    const { data, error } = await supabaseAdmin
      .from("bookings")
      .select(`
        id,
        customer_id,
        booking_number,
        customer_name,
        customer_phone,
        total_amount,
        amount_paid,
        device_subtotal,
        food_subtotal,
        accessories_subtotal,
        subscription_discount,
        promo_discount,
        happy_hour_discount,
        hour_pass_discount,
        manual_discount,
        payment_status,
        status,
        shared_play_enabled,
        play_mode,
        completed_at,
        billed_on_actual_time,
        shared_play_participants!shared_play_participants_booking_id_fkey(id, checked_out_at, charge_amount, settled_amount),
        booking_device_slots(
          id,
          duration_hours,
          hourly_rate,
          player_count,
          included_players,
          extra_player_charge,
          extra_players_total
        ),
        booking_food_items(
          id,
          item_name,
          quantity,
          unit_price,
          line_total
        ),
        booking_accessory_items(
          id,
          item_name,
          player_name,
          quantity,
          unit_price,
          line_total
        )
      `)
      .eq("id", bookingId)
      .single();

    if (error) throw error;

    // Fetch line items to check what's unpaid
    const { data: lineItems, error: lineItemsError } = await supabaseAdmin
      .from("booking_line_items")
      .select("*")
      .eq("booking_id", bookingId)
      .order("display_order", { ascending: true });

    if (lineItemsError) throw lineItemsError;

    let walletBalance = 0;
    if (data.customer_id) {
      const { data: wallet, error: walletError } = await supabaseAdmin
        .from("customer_wallet_balances")
        .select("balance,reserved_balance")
        .eq("customer_id", data.customer_id)
        .maybeSingle();
      if (walletError) throw walletError;
      walletBalance = Math.max(0, Number(wallet?.balance || 0) - Number(wallet?.reserved_balance || 0));
    }

    // Calculate correct total_amount (don't trust stored value)
    const deviceSubtotal = Number(data.device_subtotal || 0);
    const foodSubtotal = Number(data.food_subtotal || 0);
    const accessoriesSubtotal = Number(data.accessories_subtotal || 0);
    const subscriptionDiscount = Number(data.subscription_discount || 0);
    const promoDiscount = Number(data.promo_discount || 0);
    const happyHourDiscount = Number(data.happy_hour_discount || 0);
    const hourPassDiscount = Number(data.hour_pass_discount || 0);
    const manualDiscount = Number(data.manual_discount || 0);
    const amountPaid = Number(data.amount_paid || 0);

    const componentTotal = Math.max(
      0,
      roundToTwo(
        deviceSubtotal + foodSubtotal + accessoriesSubtotal - subscriptionDiscount - promoDiscount - happyHourDiscount - hourPassDiscount - manualDiscount
      )
    );
    const sharedParticipants = Array.isArray((data as any).shared_play_participants)
      ? (data as any).shared_play_participants as Array<{ checked_out_at: string | null; charge_amount: number | null }>
      : [];
    const sharedParticipantTotal = roundToTwo(sharedParticipants.reduce(
      (sum, participant) => sum + Number(participant.charge_amount || 0),
      0
    ));
    // Individual shared-play checkout stores the discounted amount on each
    // participant. The booking-level discount can make the legacy component
    // total smaller than what was actually charged, so include those saved
    // participant charges in the booking summary.
    const correctTotal = data.shared_play_enabled && sharedParticipants.length > 0
      ? Math.max(componentTotal, sharedParticipantTotal)
      : componentTotal;

    // Calculate unpaid amount
    const unpaidItems = lineItems?.filter((item: any) => !item.is_paid) || [];
    const unpaidAmount = roundToTwo(
      unpaidItems.reduce((sum: number, item: any) => sum + Number(item.line_total), 0)
    );
    const balanceDue = Math.max(0, roundToTwo(correctTotal - amountPaid));

    return {
      success: true,
      booking: {
        ...data,
        wallet_balance: walletBalance,
        total_amount: correctTotal, // Override with calculated value
        line_items: lineItems,
        unpaid_items: unpaidItems,
        unpaid_amount: unpaidAmount,
        balance_due: balanceDue,
        payment_status: derivePaymentStatus(
          correctTotal,
          amountPaid,
          data.payment_status,
          data.billed_on_actual_time === true && !data.completed_at,
          data.billed_on_actual_time === true
        )
      }
    };
  } catch (err: any) {
    console.error("Get billing details error:", err);
    return { success: false, error: err.message, booking: null };
  }
}

export async function getOutstandingPayments() {
  await requireStaff();
  try {
    const { data, error } = await supabaseAdmin
      .from("bookings")
      .select("id, booking_number, customer_id, customer_name, customer_phone, total_amount, amount_paid, device_subtotal, food_subtotal, accessories_subtotal, subscription_discount, promo_discount, happy_hour_discount, hour_pass_discount, manual_discount, payment_status, status, shared_play_enabled, play_mode, created_at, updated_at, shared_play_participants!shared_play_participants_booking_id_fkey(id, name, customer_id, checked_out_at, charge_amount, settled_amount, customer:customers(name, phone))")
      .neq("payment_status", "refunded")
      .order("updated_at", { ascending: false });
    if (error) throw error;

    const payments: any[] = [];
    for (const booking of (data || []) as any[]) {
      if (booking.status === "cancelled") continue;
      const totalAmount = Math.max(0, roundToTwo(
        Number(booking.device_subtotal || 0) + Number(booking.food_subtotal || 0) + Number(booking.accessories_subtotal || 0)
        - Number(booking.subscription_discount || 0) - Number(booking.promo_discount || 0)
        - Number(booking.happy_hour_discount || 0) - Number(booking.hour_pass_discount || 0)
        - Number(booking.manual_discount || 0)
      ));
      const amountPaid = Number(booking.amount_paid || 0);
      const balanceDue = roundToTwo(Math.max(0, totalAmount - amountPaid));

      if (booking.shared_play_enabled) {
        let participantBalanceDue = 0;
        for (const participant of booking.shared_play_participants || []) {
          if (!participant.checked_out_at) continue;
          const participantTotal = Math.max(0, Number(participant.charge_amount || 0));
          const participantPaid = Math.max(0, Number(participant.settled_amount || 0));
          const participantDue = roundToTwo(Math.max(0, participantTotal - participantPaid));
          // This is the partial-payments list, not a queue of every bill that
          // has not been paid yet. A balance appears after a payment is recorded.
          if (participantPaid < 0.01 || participantDue < 0.01) continue;
          participantBalanceDue = roundToTwo(participantBalanceDue + participantDue);
          payments.push({
            ...booking,
            payment_target: "participant",
            participant_id: participant.id,
            participant_name: participant.name,
            customer_name: participant.customer?.name || participant.name,
            customer_phone: participant.customer?.phone || null,
            total_amount: participantTotal,
            amount_paid: participantPaid,
            balance_due: participantDue,
          });
        }

        const unallocatedDue = roundToTwo(Math.max(0, balanceDue - participantBalanceDue));
        if (
          amountPaid >= 0.01 && unallocatedDue >= 0.01 && booking.status === "completed" &&
          isBillableBooking({ status: booking.status, total: totalAmount })
        ) {
          payments.push({
            ...booking,
            payment_target: "booking",
            participant_id: null,
            participant_name: null,
            total_amount: totalAmount,
            amount_paid: amountPaid,
            balance_due: unallocatedDue,
          });
        }
        continue;
      }

      if (
        amountPaid < 0.01 || balanceDue < 0.01 ||
        !isBillableBooking({ status: booking.status, total: totalAmount })
      ) continue;
      payments.push({
        ...booking,
        payment_target: "booking",
        participant_id: null,
        participant_name: null,
        total_amount: totalAmount,
        amount_paid: amountPaid,
        balance_due: balanceDue,
      });
    }

    const { data: unpaidAccessories, error: accessoryError } = await (supabaseAdmin as any)
      .from("accessory_sales")
      .select("id, sale_number, customer_id, customer_name, customer_phone, product_name, quantity, total_amount, paid_amount, payment_status, created_at, sale_date")
      .in("payment_status", ["unpaid", "partial"])
      .order("created_at", { ascending: false })
      .limit(200);

    if (accessoryError) throw accessoryError;

    for (const sale of unpaidAccessories || []) {
      const totalAmount = roundToTwo(Number(sale.total_amount) || 0);
      const amountPaid = roundToTwo(Number(sale.paid_amount) || 0);
      const balanceDue = roundToTwo(Math.max(0, totalAmount - amountPaid));
      if (balanceDue < 0.01) continue;

      payments.push({
        id: sale.id,
        payment_target: "accessory_sale",
        participant_id: null,
        participant_name: null,
        booking_number: sale.sale_number,
        customer_id: sale.customer_id,
        customer_name: sale.customer_name,
        customer_phone: sale.customer_phone,
        accessory_name: sale.product_name,
        accessory_quantity: Math.max(1, Math.round(Number(sale.quantity) || 1)),
        payment_status: sale.payment_status,
        total_amount: totalAmount,
        amount_paid: amountPaid,
        balance_due: balanceDue,
        created_at: sale.created_at,
        updated_at: sale.created_at,
      });
    }

    payments.sort(
      (a, b) =>
        new Date(b.updated_at || b.created_at || 0).getTime() -
        new Date(a.updated_at || a.created_at || 0).getTime()
    );

    return { success: true as const, payments };
  } catch (error: any) {
    return { success: false as const, error: error.message || "Could not load outstanding payments.", payments: [] };
  }
}

export async function markSharedPlayParticipantBalanceAsPaid(
  bookingId: string,
  participantId: string,
  paymentSplit: { cashAmount: number; cardAmount: number; upiAmount: number; idempotencyKey: string }
) {
  await requireStaff();
  try {
    if (!paymentSplit.idempotencyKey || paymentSplit.idempotencyKey.length < 12) {
      throw new Error("Payment request expired. Reopen the payment dialog.");
    }
    const amounts = [paymentSplit.cashAmount, paymentSplit.cardAmount, paymentSplit.upiAmount].map(Number);
    if (amounts.some((amount) => !Number.isFinite(amount) || amount < 0)) {
      throw new Error("Enter valid non-negative payment amounts.");
    }
    const { data: participant, error: participantError } = await supabaseAdmin
      .from("shared_play_participants")
      .select("id, checked_out_at, charge_amount, settled_amount, billed_amount, manual_discount_amount")
      .eq("id", participantId)
      .eq("booking_id", bookingId)
      .maybeSingle();
    if (participantError) throw participantError;
    if (!participant || !participant.checked_out_at) {
      throw new Error("This participant has not checked out yet.");
    }

    const [foodResult, accessoryResult] = await Promise.all([
      supabaseAdmin
        .from("booking_food_items")
        .select("line_total")
        .eq("participant_id", participantId),
      supabaseAdmin
        .from("booking_accessory_items")
        .select("line_total")
        .eq("participant_id", participantId),
    ]);
    if (foodResult.error) throw foodResult.error;
    if (accessoryResult.error) throw accessoryResult.error;

    const foodAmount = roundToTwo((foodResult.data || []).reduce(
      (total: number, item: { line_total: number | null }) => total + Number(item.line_total || 0),
      0
    ));
    const accessoriesAmount = roundToTwo((accessoryResult.data || []).reduce(
      (total: number, item: { line_total: number | null }) => total + Number(item.line_total || 0),
      0
    ));
    const chargeAmount = getSharedPlayParticipantChargeAmount({
      chargeAmount: participant.charge_amount,
      billedAmount: participant.billed_amount,
      foodAmount,
      accessoriesAmount,
      manualDiscountAmount: participant.manual_discount_amount,
      settledAmount: participant.settled_amount,
    });
    const balanceDue = roundToTwo(Math.max(0, chargeAmount - Number(participant.settled_amount || 0)));
    const paymentAmount = roundToTwo(amounts.reduce((sum, amount) => sum + amount, 0));
    if (paymentAmount <= 0 || paymentAmount > balanceDue + 0.01) {
      throw new Error(`Payment must be greater than zero and no more than ₹${balanceDue.toFixed(2)}.`);
    }

    const { data, error } = await supabaseAdmin.rpc("wallet_settle_shared_play_participant", {
      p_booking_id: bookingId,
      p_participant_id: participantId,
      p_charge_amount: chargeAmount,
      p_cash_amount: amounts[0],
      p_card_amount: amounts[1],
      p_upi_amount: amounts[2],
      p_use_wallet: false,
      p_checkout_at: new Date().toISOString(),
      p_idempotency_key: paymentSplit.idempotencyKey,
    });
    if (error) throw error;
    return {
      success: true as const,
      paidAmount: Number(data?.paid_amount || 0),
      remainingDue: Number(data?.remaining_due || 0),
    };
  } catch (error: any) {
    console.error("Error recording shared-play participant balance:", error);
    return { success: false as const, error: error.message || "Could not record this participant payment." };
  }
}

export async function setBookingManualDiscount(bookingId: string, kind: "value" | "percentage", value: number) {
  await requireStaff();
  if (!Number.isFinite(value) || value < 0 || (kind === "percentage" && value > 100)) {
    return { success: false, error: "Enter a valid non-negative discount." };
  }
  try {
    const { error } = await supabaseAdmin.rpc("set_booking_manual_discount", {
      p_booking_id: bookingId,
      p_kind: kind,
      p_value: value
    });
    if (error) throw error;
    return { success: true };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}

// ============================================
// MARK PAYMENT AS PAID
// ============================================

export async function markBookingAsPaid(
  bookingId: string,
  paymentSplit: {
    cashAmount: number;
    cardAmount: number;
    upiAmount: number;
    walletAmount?: number;
    idempotencyKey?: string;
  }
) {
  await requireStaff();

  try {
    const walletAmount = Number(paymentSplit.walletAmount || 0);
    const totalSplit = paymentSplit.cashAmount + paymentSplit.cardAmount + paymentSplit.upiAmount + walletAmount;
    if ([paymentSplit.cashAmount, paymentSplit.cardAmount, paymentSplit.upiAmount, walletAmount].some((amount) => !Number.isFinite(amount) || amount < 0)) {
      throw new Error("Payment amounts must be non-negative numbers");
    }
    if (walletAmount > 0 && !paymentSplit.idempotencyKey) throw new Error("Wallet payment request expired. Reopen the payment dialog.");

    const { error } = await supabaseAdmin.rpc("wallet_apply_booking_payment", {
      p_booking_id: bookingId,
      p_cash_amount: paymentSplit.cashAmount,
      p_card_amount: paymentSplit.cardAmount,
      p_upi_amount: paymentSplit.upiAmount,
      p_wallet_amount: walletAmount,
      p_idempotency_key: paymentSplit.idempotencyKey || crypto.randomUUID()
    });
    if (error) throw error;

    return {
      success: true,
      message: "Booking marked as paid",
    };
  } catch (error: any) {
    console.error("Error marking booking as paid:", error);
    return { success: false, error: error.message };
  }
}

// ============================================
// FOOD-ONLY WALK-IN BOOKING
// ============================================

export async function createFoodOnlyWalkInBooking(payload: {
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  customerDob: string | null;
  customerId: string | null;
  foodItems: { menuItemId: string; quantity: number; notes: string }[];
  totalAmount: number;
}) {
  await requireStaff();

  try {
    const arenaSettings = await getArenaSettings();
    if (!arenaSettings.foodEnabled) {
      return { success: false, error: "Food ordering is currently disabled in Arena Settings." };
    }

    // Step 1: Get or create customer
    let customerId = payload.customerId;

    if (!customerId) {
      const { data: newCustomerId, error: customerError } = await supabaseAdmin
        .rpc("get_or_create_customer", {
          p_phone: payload.customerPhone,
          p_name: payload.customerName,
          p_email: payload.customerEmail || null,
          p_dob: payload.customerDob
        });

      if (customerError) throw customerError;
      customerId = newCustomerId;
    }

    // Step 2 & 3: Create booking record (food-only, no device) with a unique booking number
    const booking = await insertBookingWithUniqueNumber<any>((bookingNumber) =>
      supabaseAdmin
        .from("bookings")
        .insert({
          booking_number: bookingNumber,
          customer_id: customerId,
          customer_name: payload.customerName,
          customer_phone: payload.customerPhone,
          customer_email: payload.customerEmail,
          booking_source: "walk-in",
          device_subtotal: 0, // No device booking
          food_subtotal: payload.totalAmount,
          subscription_discount: 0,
          promo_discount: 0,
          happy_hour_discount: 0,
          hour_pass_discount: 0,
          total_amount: payload.totalAmount,
          /**
           * Raised unpaid, like every other order.
           *
           * This used to assume a walk-in "pays immediately" and stamp the whole
           * total as cash received the instant the order was typed in. Nothing had
           * been collected at that point - the counter takes the money when the
           * food is handed over - so the order showed as settled before anyone paid,
           * the desk had no outstanding balance to work from, and the revenue
           * report's cash figure counted takings the till had never seen.
           *
           * Staff settle it through the same payment flow as any booking, which is
           * also what records how it was actually paid rather than guessing cash.
           */
          amount_paid: 0,
          cash_amount: 0,
          card_amount: 0,
          upi_amount: 0,
          payment_status: "pending",
          status: "confirmed"
        })
        .select()
        .single()
    );

    // Step 4: Get menu item details and create food items
    const { data: menuItems, error: menuError } = await supabaseAdmin
      .from("menu_items")
      .select("*")
      .in("id", payload.foodItems.map(item => item.menuItemId));

    if (menuError) throw menuError;

    const foodItemsToInsert = payload.foodItems.map(item => {
      const menuItem = menuItems?.find((mi: any) => mi.id === item.menuItemId);
      return {
        booking_id: booking.id,
        menu_item_id: item.menuItemId,
        item_name: menuItem?.name || "Unknown",
        item_category: menuItem?.category || "Other",
        quantity: item.quantity,
        unit_price: menuItem?.price || 0,
        line_total: (menuItem?.price || 0) * item.quantity,
        special_instructions: item.notes || null,
        status: "preparing" // Start preparing immediately for walk-in
      };
    });

    const { error: foodInsertError } = await supabaseAdmin
      .from("booking_food_items")
      .insert(foodItemsToInsert);

    if (foodInsertError) throw foodInsertError;

    // Step 5: Create line items for billing
    const lineItems: any[] = [];
    let displayOrder = 1;

    // Add food line items
    foodItemsToInsert.forEach(item => {
      lineItems.push({
        booking_id: booking.id,
        item_type: "food",
        description: item.item_name,
        quantity: item.quantity,
        unit_price: item.unit_price,
        line_total: item.line_total,
        reference_type: "menu_item",
        reference_id: item.menu_item_id,
        added_by: "customer",
        is_paid: true,
        display_order: displayOrder++
      });
    });

    const { error: lineItemsError } = await supabaseAdmin
      .from("booking_line_items")
      .insert(lineItems);

    if (lineItemsError) throw lineItemsError;

    return {
      success: true,
      bookingId: booking.id,
      bookingNumber: booking.booking_number
    };
  } catch (error: any) {
    console.error("Error creating food-only walk-in booking:", error);
    return { success: false, error: error.message };
  }
}

export async function getUpcomingFreeSlots(dateString?: string): Promise<{
  success: boolean;
  error?: string;
  date: string;
  isToday: boolean;
  currentTimeClock: string;
  deviceTypes: DeviceTypeFreeSummary[];
}> {
  await requireStaff();

  const now = new Date();
  const todayStr = arenaToday(now);
  const currentTimeClock = arenaClockTime(now);
  const targetDate = dateString && /^\d{4}-\d{2}-\d{2}$/.test(dateString) ? dateString : todayStr;
  const isToday = targetDate === todayStr;

  try {
    if (targetDate < todayStr) {
      return {
        success: true,
        date: targetDate,
        isToday: false,
        currentTimeClock,
        deviceTypes: [],
      };
    }

    const dayBefore = shiftDate(targetDate, -1);
    const dayAfter = shiftDate(targetDate, 1);

    const [
      { data: deviceTypesData, error: typesError },
      { data: devicesData, error: devicesError },
      { data: slotRows, error: slotsError },
      occupancyMap,
    ] = await Promise.all([
      supabaseAdmin
        .from("device_types")
        .select("id, name, display_name, regular_hourly_rate, display_order")
        .eq("is_active", true)
        .order("display_order", { ascending: true }),
      supabaseAdmin
        .from("devices")
        .select("id, device_type_id, station_number")
        .eq("status", "available")
        .order("station_number", { ascending: true }),
      supabaseAdmin
        .from("booking_device_slots")
        .select(`
          device_id,
          slot_date,
          slot_start_time,
          slot_end_time,
          bookings!inner(
            status,
            lock_expires_at,
            billed_on_actual_time,
            checked_in_at,
            walk_in_planned_end
          )
        `)
        .not("device_id", "is", null)
        .in("slot_date", [dayBefore, targetDate, dayAfter])
        .in("bookings.status", ["locked", "confirmed", "checked_in"]),
      getOccupancyByDevice(),
    ]);

    if (typesError) throw typesError;
    if (devicesError) throw devicesError;
    if (slotsError) throw slotsError;

    const nowMinutes = isToday ? timeToMinutes(currentTimeClock) : 0;
    const windowStart = Math.max(0, Math.min(MINUTES_PER_DAY, nowMinutes));

    const busyByDevice = new Map<string, BusyMinuteRange[]>();
    for (const row of (slotRows || []) as any[]) {
      const booking = Array.isArray(row.bookings) ? row.bookings[0] : row.bookings;
      if (!row.device_id || !booking) continue;
      const range = occupiedRangeFor(
        {
          slotDate: row.slot_date,
          startTime: row.slot_start_time,
          endTime: row.slot_end_time,
          status: booking.status,
          lockExpiresAt: booking.lock_expires_at,
          billedOnActualTime: booking.billed_on_actual_time,
          checkedInAt: booking.checked_in_at,
          plannedEnd: booking.walk_in_planned_end,
        },
        targetDate,
        now
      );
      if (!range) continue;
      const list = busyByDevice.get(row.device_id) || [];
      list.push(range);
      busyByDevice.set(row.device_id, list);
    }

    const devicesByType = new Map<string, Array<{ id: string; station_number: string }>>();
    for (const dev of (devicesData || []) as any[]) {
      const list = devicesByType.get(dev.device_type_id) || [];
      list.push({ id: dev.id, station_number: String(dev.station_number || "") });
      devicesByType.set(dev.device_type_id, list);
    }

    const summaries: DeviceTypeFreeSummary[] = [];

    for (const dt of (deviceTypesData || []) as any[]) {
      const stations = devicesByType.get(dt.id) || [];
      if (stations.length === 0) continue;

      const sortedStations = [...stations].sort((a, b) =>
        a.station_number.localeCompare(b.station_number, undefined, { numeric: true })
      );

      const stationBusyLists: BusyMinuteRange[][] = [];
      const stationSummaries: StationFreeSummary[] = sortedStations.map((station) => {
        const ranges = [...(busyByDevice.get(station.id) || [])];
        const live = isToday ? occupancyMap.get(station.id) : undefined;
        const alreadyBlockedNow = ranges.some(
          (r) => r.start <= windowStart && windowStart < r.end
        );

        if (live && isToday && !alreadyBlockedNow && windowStart < MINUTES_PER_DAY) {
          ranges.push({
            start: windowStart,
            end: Math.min(MINUTES_PER_DAY, windowStart + 30),
          });
        }

        stationBusyLists.push(ranges);
        const freeWindows = computeStationFreeWindows(
          ranges,
          windowStart,
          MINUTES_PER_DAY,
          1,
          isToday
        );
        const isOccupiedNow = isToday && (Boolean(live) || alreadyBlockedNow);

        return {
          deviceId: station.id,
          stationNumber: station.station_number,
          isOccupiedNow,
          occupiedBy: live?.customerName || null,
          occupiedSince: live?.since || null,
          freeWindows,
          nextFreeAtMinutes: freeWindows[0]?.startMinutes ?? null,
        };
      });

      const anyStationFreeWindows = computeTypeAnyStationFreeWindows(
        stationBusyLists,
        windowStart,
        MINUTES_PER_DAY,
        1,
        isToday
      );

      const freeNowCount = stationSummaries.filter((s) => !s.isOccupiedNow).length;
      const nextFreeAtMinutes = anyStationFreeWindows[0]?.startMinutes ?? null;

      summaries.push({
        deviceTypeId: dt.id,
        name: dt.display_name || dt.name || "Device",
        hourlyRate: Number(dt.regular_hourly_rate || 0),
        totalStations: stationSummaries.length,
        freeNowCount,
        stations: stationSummaries,
        anyStationFreeWindows,
        nextFreeAtMinutes,
      });
    }

    return {
      success: true,
      date: targetDate,
      isToday,
      currentTimeClock,
      deviceTypes: summaries,
    };
  } catch (err: any) {
    console.error("Get upcoming free slots error:", err);
    return {
      success: false,
      error: err.message || "Could not load upcoming free slots.",
      date: targetDate,
      isToday,
      currentTimeClock,
      deviceTypes: [],
    };
  }
}
