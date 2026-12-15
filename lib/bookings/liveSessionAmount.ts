import { priceSession, playedMinutes } from "@/lib/bookings/walkInSession";
import { round2 } from "@/lib/payments/money";
import { calculateSharedPlayShares, type SharedPlayPeriod } from "@/lib/bookings/sharedPlay";

interface LiveSessionSlot {
  slot_date?: string | null;
  slot_start_time?: string | null;
  slot_end_time?: string | null;
  duration_hours?: number | string | null;
  slot_total?: number | string | null;
  extra_players_total?: number | string | null;
  booked_slot_end_time?: string | null;
  booked_duration_hours?: number | string | null;
  booked_slot_total?: number | string | null;
  booked_extra_players_total?: number | string | null;
  hourly_rate?: number | string | null;
  player_count?: number | null;
  included_players?: number | null;
  extra_player_charge?: number | string | null;
}

export interface LiveSessionBooking {
  booking_source?: string | null;
  billed_on_actual_time?: boolean | null;
  shared_play_enabled?: boolean | null;
  status?: string | null;
  checked_in_at?: string | null;
  completed_at?: string | null;
  walk_in_player_count?: number | null;
  device_subtotal?: number | string | null;
  food_subtotal?: number | string | null;
  accessories_subtotal?: number | string | null;
  amount_paid?: number | string | null;
  subscription_discount?: number | string | null;
  promo_discount?: number | string | null;
  happy_hour_discount?: number | string | null;
  booking_device_slots?: LiveSessionSlot[] | null;
  shared_play_participants?: Array<{
    id: string;
    shared_play_periods?: SharedPlayPeriod[];
  }> | null;
}

export interface LiveSessionEstimate {
  playedMinutes: number;
  deviceSubtotal: number;
  totalAmount: number;
  extensionAmount?: number;
}

function padClockSeconds(clock: string): string {
  return clock.length === 5 ? `${clock}:00` : clock;
}

/**
 * Estimates the final device bill for a single-slot fixed online booking at a
 * chosen checkout instant, including any overtime past its booked finish.
 */
export function fixedBookingCheckoutEstimate(
  booking: LiveSessionBooking,
  checkoutAt: Date
): LiveSessionEstimate | null {
  if (booking.billed_on_actual_time || booking.shared_play_enabled) return null;
  const slots = booking.booking_device_slots || [];
  if (slots.length !== 1) return null;
  const slot = slots[0];
  if (!slot.slot_date || !slot.slot_start_time || !(slot.booked_slot_end_time || slot.slot_end_time)) {
    return null;
  }

  const baseStart = new Date(`${slot.slot_date}T${padClockSeconds(slot.slot_start_time)}+05:30`);
  const bookedEndClock = slot.booked_slot_end_time || slot.slot_end_time!;
  const baseEnd = new Date(`${slot.slot_date}T${padClockSeconds(bookedEndClock)}+05:30`);
  if (!Number.isFinite(baseStart.getTime()) || !Number.isFinite(baseEnd.getTime())) return null;
  if (bookedEndClock.slice(0, 5) <= slot.slot_start_time.slice(0, 5)) {
    baseEnd.setUTCDate(baseEnd.getUTCDate() + 1);
  }

  const startedAt = booking.checked_in_at ? new Date(booking.checked_in_at) : baseStart;
  const effectiveStart = Number.isFinite(startedAt.getTime()) ? startedAt : baseStart;
  const baseHours = Number(slot.booked_duration_hours ?? slot.duration_hours ?? ((baseEnd.getTime() - baseStart.getTime()) / 3_600_000));
  const actualHours = Math.max(1 / 60, (checkoutAt.getTime() - effectiveStart.getTime()) / 3_600_000);
  const hourlyRate = Number(slot.hourly_rate || 0);
  const extraPlayers = Math.max(0, Number(slot.player_count || 1) - Number(slot.included_players || 1));
  const extraPlayerRate = Number(slot.extra_player_charge || 0);

  const baseDevice = Number(slot.booked_slot_total ?? slot.slot_total ?? 0);
  const baseExtraPlayers = Number(slot.booked_extra_players_total ?? slot.extra_players_total ?? 0);
  const baseDeviceTotal = round2(baseDevice + baseExtraPlayers);

  // Paid-online / advance-paid bookings never reduce below what was booked & paid.
  const preserveBookedFloor =
    Number(booking.amount_paid || 0) > 0 || booking.booking_source === "online";

  let deviceSubtotal: number;
  let extensionAmount: number;

  if (preserveBookedFloor) {
    const extensionHours = Math.max(0, actualHours - baseHours);
    const extDevice = Math.round(hourlyRate * extensionHours);
    const extPlayers = extraPlayers * Math.round(extraPlayerRate * extensionHours);
    extensionAmount = extDevice + extPlayers;
    deviceSubtotal = Math.max(0, round2(baseDeviceTotal + extensionAmount));
  } else {
    const actualDevice = Math.round(hourlyRate * actualHours);
    const actualExtra = extraPlayers * Math.round(extraPlayerRate * actualHours);
    deviceSubtotal = Math.max(0, round2(actualDevice + actualExtra));
    extensionAmount = Math.max(0, round2(deviceSubtotal - baseDeviceTotal));
  }

  const foodSubtotal = Number(booking.food_subtotal || 0);
  const accessoriesSubtotal = Number(booking.accessories_subtotal || 0);
  const discounts =
    Number(booking.subscription_discount || 0) +
    Number(booking.promo_discount || 0) +
    Number(booking.happy_hour_discount || 0);

  return {
    playedMinutes: playedMinutes({ startedAt: effectiveStart, endedAt: checkoutAt }),
    deviceSubtotal,
    extensionAmount,
    totalAmount: Math.max(0, round2(deviceSubtotal + foodSubtotal + accessoriesSubtotal - discounts)),
  };
}

/** Estimates the current bill for an active walk-in without persisting it. */
export function liveSessionEstimate(
  booking: LiveSessionBooking,
  now: Date = new Date()
): LiveSessionEstimate | null {
  if (
    (!booking.billed_on_actual_time && !booking.shared_play_enabled) ||
    booking.status !== "checked_in" ||
    booking.completed_at ||
    !booking.checked_in_at
  ) {
    return null;
  }

  const startedAt = new Date(booking.checked_in_at);
  if (!Number.isFinite(startedAt.getTime())) return null;

  const slot = booking.booking_device_slots?.[0];
  if (!slot) return null;

  const includedPlayers = Math.max(1, Number(slot.included_players || 1));
  const hourlyRate = Number(slot.hourly_rate || 0);
  const extraPlayerCharge = Number(slot.extra_player_charge || 0);
  let deviceSubtotal: number;
  let playedMinutesForEstimate: number;

  if (booking.shared_play_enabled) {
    const periods = (booking.shared_play_participants || []).flatMap((participant) =>
      (participant.shared_play_periods || []).map((period) => ({
        ...period,
        participant_id: participant.id
      }))
    );
    const calculation = calculateSharedPlayShares(
      periods,
      hourlyRate,
      extraPlayerCharge,
      includedPlayers,
      null,
      now
    );
    deviceSubtotal = round2(calculation.deviceCharges + calculation.extraPlayersTotal);
    playedMinutesForEstimate = Math.ceil(calculation.trackedHours * 60);
  } else {
    const pricing = priceSession({
      playedMinutes: playedMinutes({ startedAt, endedAt: now }),
      hourlyRate,
      playerCount: Number(slot.player_count || booking.walk_in_player_count || includedPlayers),
      includedPlayers,
      extraPlayerCharge,
    });
    deviceSubtotal = pricing.deviceSubtotal;
    playedMinutesForEstimate = pricing.playedMinutes;
  }

  const foodSubtotal = Number(booking.food_subtotal || 0);
  const accessoriesSubtotal = Number(booking.accessories_subtotal || 0);
  const discounts =
    Number(booking.subscription_discount || 0) +
    Number(booking.promo_discount || 0) +
    Number(booking.happy_hour_discount || 0);

  return {
    playedMinutes: playedMinutesForEstimate,
    deviceSubtotal,
    totalAmount: Math.max(0, round2(deviceSubtotal + foodSubtotal + accessoriesSubtotal - discounts)),
  };
}
