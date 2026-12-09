import { extraPlayersCharge, round2 } from "@/lib/payments/money";

export interface SharedPlayPeriod {
  id: string;
  participant_id: string;
  started_at: string;
  ended_at: string | null;
  hourly_rate?: number | string | null;
  extra_player_rate?: number | string | null;
  included_players?: number | string | null;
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
  sessions: SharedPlaySessionAmount[];
  deviceCharges: number;
  extraPlayersTotal: number;
  trackedHours: number;
}

export interface SharedPlaySession {
  participantIds: string[];
  startedAt: number;
  endedAt: number;
}

export interface SharedPlaySessionAmount extends SharedPlaySession {
  amount: number;
}

/** Builds chronological intervals showing exactly who was playing together. */
export function getSharedPlaySessions(
  periods: SharedPlayPeriod[],
  endedAt: Date
): SharedPlaySession[] {
  const valid = periods.flatMap((period) => {
    const start = new Date(period.started_at).getTime();
    const end = period.ended_at ? new Date(period.ended_at).getTime() : endedAt.getTime();
    return Number.isFinite(start) && Number.isFinite(end) && end > start
      ? [{ participantId: period.participant_id, start, end }]
      : [];
  });
  const edges = [...new Set(valid.flatMap((period) => [period.start, period.end]))].sort((a, b) => a - b);
  const sessions: SharedPlaySession[] = [];

  for (let index = 0; index < edges.length - 1; index += 1) {
    const start = edges[index];
    const end = edges[index + 1];
    const midpoint = start + (end - start) / 2;
    const participantIds = [...new Set(
      valid.filter((period) => period.start <= midpoint && period.end > midpoint)
        .map((period) => period.participantId)
    )].sort();
    if (participantIds.length === 0) continue;

    const previous = sessions[sessions.length - 1];
    const samePlayers = previous?.participantIds.length === participantIds.length &&
      previous.participantIds.every((id, playerIndex) => id === participantIds[playerIndex]);
    if (previous && previous.endedAt === start && samePlayers) {
      previous.endedAt = end;
    } else {
      sessions.push({ participantIds, startedAt: start, endedAt: end });
    }
  }

  return sessions;
}

/**
 * Splits each board-time interval equally between the people playing then.
 * Device rates are read from each period so a device change affects only time
 * after the change. Older periods fall back to the booking's current rates.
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
    baseCents: number;
    extraCents: number;
  }> = [];
  const sessions: Array<SharedPlaySession & { amountCents: number }> = [];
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
    trackedHours += hours;
    extraPlayersTotal = round2(extraPlayersTotal + extraAmount);
    segments.push({ start, end, hours, activeIds, baseCents, extraCents });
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
    const extraBaseShare = Math.floor(segment.extraCents / segment.activeIds.length);
    const extraRemainder = segment.extraCents - extraBaseShare * segment.activeIds.length;
    const baseShare = Math.floor(baseCents / segment.activeIds.length);
    const baseRemainder = baseCents - baseShare * segment.activeIds.length;
    const previousSession = sessions[sessions.length - 1];
    const continuesSameSession = previousSession?.endedAt === segment.start &&
      previousSession.participantIds.length === segment.activeIds.length &&
      previousSession.participantIds.every((id, playerIndex) => id === segment.activeIds[playerIndex]);
    if (continuesSameSession) {
      previousSession.endedAt = segment.end;
      previousSession.amountCents += baseCents + segment.extraCents;
    } else {
      sessions.push({
        participantIds: segment.activeIds,
        startedAt: segment.start,
        endedAt: segment.end,
        amountCents: baseCents + segment.extraCents,
      });
    }
    segment.activeIds.forEach((participantId, participantIndex) => {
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
