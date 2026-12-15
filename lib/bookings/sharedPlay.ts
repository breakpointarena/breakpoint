import { extraPlayersCharge, round2 } from "@/lib/payments/money";

export interface SharedPlayPeriod {
  id: string;
  participant_id: string;
  started_at: string;
  ended_at: string | null;
  hourly_rate?: number | string | null;
  extra_player_rate?: number | string | null;
  included_players?: number | string | null;
  frame_result?: "winner" | "loser" | null;
}

export interface SharedPlayParticipantShare {
  participantId: string;
  amount: number;
}

export function getSharedPlayParticipantChargeAmount(input: {
  chargeAmount?: number | string | null;
  billedAmount?: number | string | null;
  foodAmount: number;
  accessoriesAmount: number;
  manualDiscountAmount?: number | string | null;
  settledAmount?: number | string | null;
}): number {
  const storedCharge = Number(input.chargeAmount || 0);
  const fallbackCharge = Math.max(0, round2(
    Number(input.billedAmount || 0) +
    Number(input.foodAmount || 0) +
    Number(input.accessoriesAmount || 0) -
    Number(input.manualDiscountAmount || 0)
  ));
  const paidAmount = Number(input.settledAmount || 0);

  // A zero can be the column default when a checked-out participant had no timed interval.
  if (input.chargeAmount == null || (storedCharge === 0 && fallbackCharge > 0)) {
    return Math.max(fallbackCharge, paidAmount);
  }
  return storedCharge;
}

export interface SharedPlayCalculation {
  shares: SharedPlayParticipantShare[];
  sessions: SharedPlayFrameAmount[];
  deviceCharges: number;
  extraPlayersTotal: number;
  trackedHours: number;
}

export interface SharedPlaySession {
  participantIds: string[];
  startedAt: number;
  endedAt: number;
}

export interface SharedPlayFrame extends SharedPlaySession {
  periodIds: string[];
  winnerIds?: string[];
  loserIds?: string[];
  active: boolean;
}

export interface SharedPlayFrameAmount extends SharedPlayFrame {
  amount: number;
}

/** Builds chronological intervals showing exactly who was playing together. */
export function getSharedPlayFrames(
  periods: SharedPlayPeriod[],
  endedAt: Date
): SharedPlayFrame[] {
  const valid = periods.flatMap((period) => {
    const start = new Date(period.started_at).getTime();
    const end = period.ended_at ? new Date(period.ended_at).getTime() : endedAt.getTime();
    return Number.isFinite(start) && Number.isFinite(end) && end > start
      ? [{ ...period, participantId: period.participant_id, start, end }]
      : [];
  });
  const edges = [...new Set(valid.flatMap((period) => [period.start, period.end]))].sort((a, b) => a - b);
  const sessions: SharedPlayFrame[] = [];

  for (let index = 0; index < edges.length - 1; index += 1) {
    const start = edges[index];
    const end = edges[index + 1];
    const midpoint = start + (end - start) / 2;
    const activePeriods = valid.filter((period) => period.start <= midpoint && period.end > midpoint);
    const participantIds = [...new Set(activePeriods.map((period) => period.participantId))].sort();
    if (participantIds.length === 0) continue;
    const periodIds = [...new Set(activePeriods.map((period) => period.id))].sort();
    const hasResult = activePeriods.every((period) => period.frame_result === "winner" || period.frame_result === "loser");
    const winnerIds = hasResult
      ? [...new Set(activePeriods.filter((period) => period.frame_result === "winner").map((period) => period.participantId))].sort()
      : undefined;
    const loserIds = hasResult
      ? [...new Set(activePeriods.filter((period) => period.frame_result === "loser").map((period) => period.participantId))].sort()
      : undefined;
    const active = activePeriods.some((period) => !period.ended_at);

    const previous = sessions[sessions.length - 1];
    const samePlayers = previous?.participantIds.length === participantIds.length &&
      previous.participantIds.every((id, playerIndex) => id === participantIds[playerIndex]) &&
      previous.periodIds.length === periodIds.length &&
      previous.periodIds.every((id, periodIndex) => id === periodIds[periodIndex]) &&
      JSON.stringify(previous.winnerIds || []) === JSON.stringify(winnerIds || []) &&
      JSON.stringify(previous.loserIds || []) === JSON.stringify(loserIds || []) &&
      previous.active === active;
    if (previous && previous.endedAt === start && samePlayers) {
      previous.endedAt = end;
    } else {
      sessions.push({ participantIds, periodIds, winnerIds, loserIds, startedAt: start, endedAt: end, active });
    }
  }

  return sessions;
}

/** Backward-compatible summary used by timers and existing callers. */
export function getSharedPlaySessions(
  periods: SharedPlayPeriod[],
  endedAt: Date
): SharedPlaySession[] {
  return getSharedPlayFrames(periods, endedAt).map(({ participantIds, startedAt, endedAt }) => ({
    participantIds,
    startedAt,
    endedAt,
  }));
}

/**
 * Splits each board-time interval between the people playing then. A recorded
 * frame result assigns the entire interval to its losing players. Device rates
 * are read from each period so a device change affects only time after it;
 * older periods fall back to the booking's current rates.
 */
export function calculateSharedPlayShares(
  periods: SharedPlayPeriod[],
  hourlyRate: number,
  extraPlayerRate: number,
  includedPlayers: number,
  reservedBaseAmount: number | null,
  endedAt: Date
): SharedPlayCalculation {
  const valid = periods.flatMap((period) => {
    const start = new Date(period.started_at).getTime();
    const end = period.ended_at ? new Date(period.ended_at).getTime() : endedAt.getTime();
    return Number.isFinite(start) && Number.isFinite(end) && end > start
      ? [{ ...period, start, end }]
      : [];
  });
  const edges = [...new Set(valid.flatMap((period) => [period.start, period.end]))].sort((a, b) => a - b);
  const centsByParticipant = new Map<string, number>();
  const segments: Array<{
    start: number;
    end: number;
    hours: number;
    activeIds: string[];
    periodIds: string[];
    loserIds: string[] | null;
    winnerIds: string[] | null;
    baseCents: number;
    extraCents: number;
  }> = [];
  const sessions: Array<SharedPlayFrame & { amountCents: number }> = [];
  let trackedHours = 0;
  let extraPlayersTotal = 0;

  for (let index = 0; index < edges.length - 1; index += 1) {
    const start = edges[index];
    const end = edges[index + 1];
    const midpoint = start + (end - start) / 2;
    const activePeriods = valid.filter((period) => period.start <= midpoint && period.end > midpoint);
    const activeIds = [...new Set(activePeriods.map((period) => period.participant_id))].sort();
    if (activeIds.length === 0) continue;

    const hours = (end - start) / 3_600_000;
    const pricingPeriod = activePeriods.find((period) => period.hourly_rate != null);
    const segmentHourlyRate = Number(pricingPeriod?.hourly_rate ?? hourlyRate);
    const segmentExtraPlayerRate = Number(pricingPeriod?.extra_player_rate ?? extraPlayerRate);
    const segmentIncludedPlayers = Number(pricingPeriod?.included_players ?? includedPlayers);
    const baseCents = Math.round(segmentHourlyRate * hours * 100);
    const extraCount = Math.max(0, activeIds.length - Math.max(1, segmentIncludedPlayers));
    const extraAmount = extraPlayersCharge(extraCount, segmentExtraPlayerRate, hours);
    const extraCents = Math.round(extraAmount * 100);
    const hasFrameResult = activePeriods.every((period) => period.frame_result === "winner" || period.frame_result === "loser");
    const loserIds = hasFrameResult
      ? [...new Set(activePeriods.filter((period) => period.frame_result === "loser").map((period) => period.participant_id))].sort()
      : null;
    const winnerIds = hasFrameResult
      ? [...new Set(activePeriods.filter((period) => period.frame_result === "winner").map((period) => period.participant_id))].sort()
      : null;
    trackedHours += hours;
    extraPlayersTotal = round2(extraPlayersTotal + extraAmount);
    segments.push({
      start, end, hours, activeIds,
      periodIds: [...new Set(activePeriods.map((period) => period.id))].sort(),
      loserIds, winnerIds, baseCents, extraCents
    });
  }

  let allocatedBaseCents = 0;
  const calculatedBaseCents = segments.reduce((total, segment) => total + segment.baseCents, 0);
  const totalBaseCents = reservedBaseAmount == null
    ? calculatedBaseCents
    : Math.round(reservedBaseAmount * 100);
  segments.forEach((segment, index) => {
    const baseCents = reservedBaseAmount == null
      ? segment.baseCents
      : index === segments.length - 1
        ? totalBaseCents - allocatedBaseCents
        : calculatedBaseCents > 0
          ? Math.round(totalBaseCents * segment.baseCents / calculatedBaseCents)
          : 0;
    allocatedBaseCents += baseCents;
    const chargeIds = segment.loserIds || segment.activeIds;
    const extraBaseShare = Math.floor(segment.extraCents / chargeIds.length);
    const extraRemainder = segment.extraCents - extraBaseShare * chargeIds.length;
    const baseShare = Math.floor(baseCents / chargeIds.length);
    const baseRemainder = baseCents - baseShare * chargeIds.length;
    const previousSession = sessions[sessions.length - 1];
    const continuesSameSession = previousSession?.endedAt === segment.start &&
      previousSession.participantIds.length === segment.activeIds.length &&
      previousSession.participantIds.every((id, playerIndex) => id === segment.activeIds[playerIndex]) &&
      previousSession.periodIds.length === segment.periodIds.length &&
      previousSession.periodIds.every((id, periodIndex) => id === segment.periodIds[periodIndex]) &&
      JSON.stringify(previousSession.loserIds || []) === JSON.stringify(segment.loserIds || []) &&
      JSON.stringify(previousSession.winnerIds || []) === JSON.stringify(segment.winnerIds || []);
    if (continuesSameSession) {
      previousSession.endedAt = segment.end;
      previousSession.amountCents += baseCents + segment.extraCents;
    } else {
      sessions.push({
        participantIds: segment.activeIds,
        periodIds: segment.periodIds,
        winnerIds: segment.winnerIds || undefined,
        loserIds: segment.loserIds || undefined,
        startedAt: segment.start,
        endedAt: segment.end,
        amountCents: baseCents + segment.extraCents,
        active: false,
      });
    }
    chargeIds.forEach((participantId, participantIndex) => {
      centsByParticipant.set(
        participantId,
        (centsByParticipant.get(participantId) || 0) + baseShare +
          (participantIndex < baseRemainder ? 1 : 0) + extraBaseShare +
          (participantIndex < extraRemainder ? 1 : 0)
      );
    });
  });

  return {
    shares: [...centsByParticipant.entries()].map(([participantId, cents]) => ({
      participantId,
      amount: cents / 100,
    })),
  sessions: sessions.map(({ amountCents, ...session }) => ({
      ...session,
      amount: amountCents / 100,
    })),
    deviceCharges: totalBaseCents / 100,
    extraPlayersTotal,
    trackedHours,
  };
}

/**
 * Unlinked shared-play participants can be tagged with a customer profile both
 * during play and after checkout. Once checked out with a linked customer,
 * relinking is blocked so wallet and pass history cannot drift.
 */
export function canLinkSharedPlayParticipantCustomer(input: {
  bookingStatus?: string | null;
  customerId?: string | null;
}): boolean {
  if (input.bookingStatus !== "checked_in" && input.bookingStatus !== "completed") {
    return false;
  }
  return !input.customerId;
}

/**
 * Participants eligible to receive food orders on a shared-play booking.
 * During play (`checked_in`), participants who already left are excluded;
 * once the booking is checked out (`completed`) and still unpaid, any
 * participant on the booking can be assigned post-checkout food.
 */
export function getFoodAssignableParticipants<
  T extends { id: string; checked_out_at?: string | null }
>(bookingStatus: string | null | undefined, participants: T[] | null | undefined): T[] {
  const list = participants || [];
  if (bookingStatus === "completed") {
    return list;
  }
  return list.filter((participant) => !participant.checked_out_at);
}

/**
 * Resolves the participant representing the person who booked the session
 * (preferring an explicit customer_id match, then case-insensitive name match).
 */
export function resolveSharedPlayOwnerParticipantId<
  T extends { id: string; name: string; customer_id?: string | null }
>(
  booking: { customer_id?: string | null; customer_name?: string | null } | null | undefined,
  participants: T[] | null | undefined
): string | null {
  const list = participants || [];
  if (list.length === 0) return null;

  if (booking?.customer_id) {
    const byCustomer = list.find((p) => p.customer_id === booking.customer_id);
    if (byCustomer) return byCustomer.id;
  }

  const ownerName = String(booking?.customer_name || "").trim().toLowerCase();
  if (ownerName) {
    const byName = list.find((p) => p.name.trim().toLowerCase() === ownerName);
    if (byName) return byName.id;
  }

  return list[0]?.id ?? null;
}

/**
 * Unallocated pre-paid online/advance booking credit remaining before
 * participant settlements.
 */
export function computeSharedPlayPrepaidAvailable(input: {
  bookingAmountPaid?: number | string | null;
  settledPaymentEventsTotal?: number | string | null;
  prepaidAllocatedTotal?: number | string | null;
}): number {
  const paid = Number(input.bookingAmountPaid || 0);
  const events = Number(input.settledPaymentEventsTotal || 0);
  const allocated = Number(input.prepaidAllocatedTotal || 0);
  return Math.max(0, round2(paid - events - allocated));
}

/**
 * Splits available pre-paid credit against a participant's net bill and
 * returns any leftover surplus to credit to the booking owner's wallet.
 */
export function computeSharedPlayPrepaidAllocation(input: {
  prepaidAvailable: number;
  participantDue: number;
  applyToParticipant: boolean;
}): {
  applied: number;
  remainingParticipantDue: number;
  surplusToOwnerWallet: number;
} {
  const available = Math.max(0, round2(input.prepaidAvailable));
  const due = Math.max(0, round2(input.participantDue));
  if (!input.applyToParticipant || available <= 0) {
    return {
      applied: 0,
      remainingParticipantDue: due,
      surplusToOwnerWallet: 0,
    };
  }
  const applied = Math.min(due, available);
  return {
    applied: round2(applied),
    remainingParticipantDue: round2(Math.max(0, due - applied)),
    surplusToOwnerWallet: round2(Math.max(0, available - applied)),
  };
}

/**
 * Wallet transaction note for any unused online/advance pre-payment credited
 * back to the booking owner's wallet after Shared Play settlement.
 */
export function formatSharedPlayWalletSurplusNote(input: {
  sessionDate?: string | Date | null;
  appliedAmount: number;
  bookingNumber?: string | null;
}): string {
  const dateObj = input.sessionDate ? new Date(input.sessionDate) : new Date();
  const safeDate = Number.isFinite(dateObj.getTime()) ? dateObj : new Date();
  const dayLabel = safeDate.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
  const appliedText = round2(Math.max(0, input.appliedAmount)).toFixed(2);
  const ref = input.bookingNumber ? ` (${input.bookingNumber})` : "";
  return `Remaining from ${dayLabel} after ₹${appliedText}${ref}`;
}

export const SNK_POOL_PLAY_MODE_DEVICE_NAMES = new Set([
  "standard_snooker",
  "medium_snooker",
  "american_pool",
  "standard snooker",
  "medium snooker",
  "american pool",
  "american snooker",
  "standard snooker table",
  "medium snooker table",
  "american pool table",
]);

/** True when a device type supports Shared Play and Loser Pays (Snooker & Pool tables). */
export function supportsSplitOrLoserPayMode(value: unknown): boolean {
  return SNK_POOL_PLAY_MODE_DEVICE_NAMES.has(String(value || "").trim().toLowerCase());
}

/** Normalized play mode for a booking row, preserving legacy `shared_play_enabled`. */
export function resolveBookingPlayMode(booking: {
  play_mode?: string | null;
  shared_play_enabled?: boolean | null;
} | null | undefined): "classic" | "shared" | "loser_pays" {
  if (booking?.play_mode === "loser_pays") return "loser_pays";
  if (booking?.play_mode === "shared") return "shared";
  if (booking?.shared_play_enabled) return "shared";
  return "classic";
}

/** Finished frames with 2+ players that still need a winner/loser selected. */
export function getUnresolvedLoserPayFrames(frames: SharedPlayFrame[]): SharedPlayFrame[] {
  return frames.filter(
    (frame) =>
      !frame.active &&
      frame.participantIds.length >= 2 &&
      !(frame.winnerIds && frame.winnerIds.length > 0 && frame.loserIds && frame.loserIds.length > 0)
  );
}

/** Per-participant won/lost/played frame counts across completed frames. */
export function getParticipantFrameStats(
  frames: SharedPlayFrame[]
): Map<string, { won: number; lost: number; played: number }> {
  const stats = new Map<string, { won: number; lost: number; played: number }>();
  const ensure = (id: string) => {
    const existing = stats.get(id);
    if (existing) return existing;
    const created = { won: 0, lost: 0, played: 0 };
    stats.set(id, created);
    return created;
  };
  for (const frame of frames) {
    if (frame.active) continue;
    for (const participantId of frame.participantIds) {
      ensure(participantId).played += 1;
    }
    for (const winnerId of frame.winnerIds || []) {
      ensure(winnerId).won += 1;
    }
    for (const loserId of frame.loserIds || []) {
      ensure(loserId).lost += 1;
    }
  }
  return stats;
}
