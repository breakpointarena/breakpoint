"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Clock, LogIn, LogOut, PlayCircle, ReceiptIndianRupee, UsersRound } from "lucide-react";
import { toast } from "sonner";
import { formatPlayedDuration, sessionTimes } from "@/lib/bookings/walkInSession";
import { arenaClockTime, formatClockTime12h } from "@/lib/utils/dates";
import { formatDbTimeRange } from "@/lib/utils/timeSlots";
import { getSharedPlaySessions, resolveBookingPlayMode, type SharedPlayPeriod } from "@/lib/bookings/sharedPlay";
import type { BookingPlayMode } from "@/lib/types/shared-play";
import { setOnlineBookingExpectedFinish, setWalkInPlannedEnd } from "@/app/(admin)/admin/bookings/actions";

export function QuickExtendTill({
  bookingId,
  checkedInAt,
  plannedEndAt,
  billedOnActualTime,
  onSaved,
  showFinishTime = true,
  layout = "inline",
  showCheckoutIcon = false,
}: {
  bookingId: string;
  checkedInAt: string;
  plannedEndAt?: string | null;
  billedOnActualTime: boolean;
  onSaved: () => void | Promise<void>;
  showFinishTime?: boolean;
  layout?: "inline" | "stacked";
  showCheckoutIcon?: boolean;
}) {
  const [saving, setSaving] = useState(false);
  const plannedDate = plannedEndAt ? new Date(plannedEndAt) : null;
  const checkedInDate = new Date(checkedInAt);
  const defaultEndAt = Number.isNaN(checkedInDate.getTime())
    ? null
    : new Date(checkedInDate.getTime() + 60 * 60 * 1000);
  const displayedEndAt = plannedDate && !Number.isNaN(plannedDate.getTime()) ? plannedDate : defaultEndAt;

  const extend = async (minutes: number) => {
    if (!displayedEndAt || saving) return;
    setSaving(true);
    try {
      // If the shown finish has passed, extend from now instead of treating
      // today's clock reading as a finish tomorrow.
      const base = new Date(Math.max(displayedEndAt.getTime(), Date.now()));
      const nextClock = arenaClockTime(new Date(base.getTime() + minutes * 60_000)).slice(0, 5);
      const result = billedOnActualTime
        ? await setWalkInPlannedEnd(bookingId, nextClock)
        : await setOnlineBookingExpectedFinish(bookingId, nextClock);
      if (!result.success) {
        toast.error("Could not extend the finish time", { description: result.error });
        return;
      }
      toast.success(`Till ${formatClockTime12h(result.heldUntil!)} (+${minutes} min)`);
      await onSaved();
    } finally {
      setSaving(false);
    }
  };

  if (!displayedEndAt) return null;

  return (
    <span className={`inline-flex ${layout === "stacked" ? "flex-col items-start gap-2" : "w-full min-w-0 flex-nowrap items-center justify-between gap-1"}`}>
      {showFinishTime && (
        <span className="inline-flex min-w-0 shrink-0 items-center gap-1">
          {showCheckoutIcon && <LogOut className="h-3 w-3 shrink-0 text-[#ff5252]" />}
          <span className={layout === "stacked" ? "text-sm font-black text-[#ff5252]" : "whitespace-nowrap text-[12px] font-black text-[#ff5252]"}>
            {formatClockTime12h(displayedEndAt)}
          </span>
        </span>
      )}
      <span className="inline-flex shrink-0 items-center gap-1">
        {[15, 30].map((minutes) => (
          <button
            key={minutes}
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              void extend(minutes);
            }}
            disabled={saving}
            className="h-7 min-w-8 rounded-md border border-[#20c77a]/40 bg-[#20c77a]/10 px-2 text-[10px] font-black text-[#20c77a] transition-colors hover:border-[#20c77a] hover:bg-[#20c77a]/20 hover:text-white disabled:opacity-50"
            title={`Extend by ${minutes} minutes`}
          >
            +{minutes}
          </button>
        ))}
      </span>
    </span>
  );
}

/**
 * The three times a walk-in has, told apart.
 *
 * Staff confusing the moment a booking was typed in with the moment the customer
 * started playing is the whole reason this exists: a walk-in created at 8:55 for
 * somebody who sat down at 9:00 must never read as 1h50m of play at 10:45. Every
 * screen that shows one of these times shows it labelled.
 */

export interface SessionTimes {
  createdAt: string | null;
  checkedInAt: string | null;
  completedAt: string | null;
  /**
   * When the customer said they would finish, if they said - not when they did.
   *
   * Labelled "Till" everywhere rather than "Out", because it has not happened:
   * "Out" is a timestamp the database wrote at checkout and half the screens
   * price against it, and a time somebody promised at the counter must never be
   * read as one of those.
   */
  plannedEndAt?: string | null;
}

const timeOnly = (value: string) => formatClockTime12h(value);

/**
 * Minutes of play, from check-in to checkout or to right now.
 *
 * Rounds up, and never returns zero, because that is exactly what
 * `checkout_walkin_session` does when it decides what to charge
 * (`GREATEST(1, CEIL(...))`). This used to floor, so a session of six minutes
 * and forty-seven seconds was billed as seven minutes and displayed as "6m" -
 * two numbers for one session, on the same screen, with the smaller one next to
 * the larger bill.
 */
export function sessionMinutes(checkedInAt: string, completedAt?: string | null): number {
  const start = new Date(checkedInAt).getTime();
  const end = completedAt ? new Date(completedAt).getTime() : Date.now();
  return Math.max(1, Math.ceil((end - start) / 60000));
}

/**
 * Counts up while the customer is playing.
 *
 * Ticks every ten seconds rather than every second: the figure is shown to the
 * minute, so a faster clock would only cost renders.
 */
export function SessionTimer({ checkedInAt }: { checkedInAt: string }) {
  const [minutes, setMinutes] = useState(() => sessionMinutes(checkedInAt));

  useEffect(() => {
    setMinutes(sessionMinutes(checkedInAt));
    const ticker = setInterval(() => setMinutes(sessionMinutes(checkedInAt)), 10_000);
    return () => clearInterval(ticker);
  }, [checkedInAt]);

  return <>{formatPlayedDuration(minutes)}</>;
}

function SharedPlayTimer({
  participants,
  completedAt,
  showStatus = false
}: {
  participants: Array<{ id: string; shared_play_periods?: SharedPlayPeriod[] }>;
  completedAt?: string | null;
  showStatus?: boolean;
}) {
  const [now, setNow] = useState(() => new Date());
  const hasOpenPeriod = participants.some((participant) =>
    (participant.shared_play_periods || []).some((period) => !period.ended_at)
  );
  useEffect(() => {
    if (completedAt || !hasOpenPeriod) return;
    const ticker = setInterval(() => setNow(new Date()), 10_000);
    return () => clearInterval(ticker);
  }, [completedAt, hasOpenPeriod]);

  const periods = useMemo(
    () => participants.flatMap((participant) =>
      (participant.shared_play_periods || []).map((period) => ({
        ...period,
        participant_id: participant.id
      }))
    ),
    [participants]
  );
  const endedAt = completedAt ? new Date(completedAt) : now;
  const activeMilliseconds = getSharedPlaySessions(periods, endedAt)
    .reduce((total, session) => total + session.endedAt - session.startedAt, 0);
  const duration = formatPlayedDuration(Math.ceil(activeMilliseconds / 60_000));

  if (!showStatus || completedAt) return <>{duration}</>;
  if (hasOpenPeriod) return <>Playing {duration}</>;
  return activeMilliseconds > 0
    ? <>Paused · {duration} played</>
    : <>Waiting for players to sit in</>;
}

/**
 * The two ends of a session, each in its own colour.
 *
 * Mirrors how the payment badge already stacks "Paid:" and "Due:" in different
 * colours, and reuses the colours the timeline and the detail panel already give
 * these two events - green for the clock starting, blue for it stopping - so a
 * glance at the list tells staff which time they are reading without them having
 * to parse the label.
 *
 * Renders nothing for a fixed booking; the caller falls back to its slot range.
 */
export function SessionTimesCell({
  booking
}: {
  booking: {
    billed_on_actual_time?: boolean | null;
    status?: string | null;
    checked_in_at?: string | null;
    completed_at?: string | null;
    walk_in_planned_end?: string | null;
    shared_play_enabled?: boolean | null;
    play_mode?: BookingPlayMode | null;
    shared_play_participants?: Array<{ id: string; shared_play_periods?: SharedPlayPeriod[] }>;
  };
}) {
  const times = sessionTimes(booking);
  if (!times) return null;

  if (!times.checkedInAt) {
    return <span className="text-amber-400 font-semibold">Not checked in</span>;
  }

  return (
    <span className="flex flex-col gap-0.5">
      <span className="flex items-center gap-1.5 text-green-400 font-semibold" title="Checked in">
        <LogIn className="h-3 w-3 flex-shrink-0" />
        <span>{times.checkedInAt}</span>
      </span>
      {times.completedAt ? (
        <span className="flex items-center gap-1.5 text-blue-400 font-semibold" title="Checked out">
          <LogOut className="h-3 w-3 flex-shrink-0" />
          <span>{times.completedAt}</span>
        </span>
      ) : (
        times.plannedEndAt && (
          <span className="text-blue-300/70 font-semibold">Till: {times.plannedEndAt}</span>
        )
      )}
    </span>
  );
}

/**
 * Where a session has got to, for the booking list and the grid card.
 *
 * Two lines while it runs - how long, then when it started - and three once it
 * has stopped. The duration carries its own colour and the clock times carry
 * theirs (green in, blue out), so a glance separates "2h 15m of play" from
 * "9:00 PM" without either being read as the other.
 */
export function SessionSummaryLine({
  status,
  createdAt,
  checkedInAt,
  completedAt,
  plannedEndAt,
  sharedPlayEnabled,
  playMode,
  sharedPlayParticipants = [],
  bookingId,
  billedOnActualTime = true,
  onPlannedEndSaved,
}: SessionTimes & {
  status: string;
  sharedPlayEnabled?: boolean | null;
  playMode?: BookingPlayMode | null;
  sharedPlayParticipants?: Array<{ id: string; shared_play_periods?: SharedPlayPeriod[] }>;
  bookingId?: string;
  billedOnActualTime?: boolean | null;
  onPlannedEndSaved?: () => void | Promise<void>;
}) {
  const effectivePlayMode = resolveBookingPlayMode({
    play_mode: playMode,
    shared_play_enabled: sharedPlayEnabled,
  });
  const playModeLabel =
    effectivePlayMode === "loser_pays"
      ? "Loser Pays"
      : effectivePlayMode === "shared"
        ? "Shared"
        : "Classic Play";
  const isSplitOrLoserMode = effectivePlayMode !== "classic";
  if (status === "confirmed") {
    return (
      <span className="flex items-center gap-1.5 text-amber-400">
        <Clock className="h-3 w-3" />
        Not checked in{createdAt ? ` · booked ${timeOnly(createdAt)}` : ""}
      </span>
    );
  }

  if (status === "checked_in" && checkedInAt) {
    return (
      <span className="flex flex-col gap-0.5">
        <span className="flex items-center gap-1.5 text-white font-semibold">
          <UsersRound className="h-3 w-3 text-green-400" />
          {playModeLabel} ·{" "}
          {isSplitOrLoserMode ? (
            <SharedPlayTimer participants={sharedPlayParticipants} showStatus />
          ) : (
            <>Playing <SessionTimer checkedInAt={checkedInAt} /></>
          )}
        </span>
        <span className="flex items-center gap-1.5 text-green-400 font-semibold" title="Checked in">
          <LogIn className="h-3 w-3 flex-shrink-0" />
          <span>{timeOnly(checkedInAt)}</span>
        </span>
        {/* Only when the customer named one. "Till" and the paler blue keep it
            apart from the "Out:" below, which is a checkout that happened. */}
        {bookingId && onPlannedEndSaved ? (
          <QuickExtendTill
            bookingId={bookingId}
            checkedInAt={checkedInAt}
            plannedEndAt={plannedEndAt}
            billedOnActualTime={billedOnActualTime === true}
            onSaved={onPlannedEndSaved}
            showCheckoutIcon
          />
        ) : (
          plannedEndAt && (
            <span className="text-blue-300/70 font-semibold">Till: {timeOnly(plannedEndAt)}</span>
          )
        )}
      </span>
    );
  }

  if (checkedInAt && completedAt) {
    return (
      <span className="flex flex-col gap-0.5">
        <span className="flex items-center gap-1.5 text-secondary-content">
          <UsersRound className="h-3 w-3" />
          {playModeLabel} · Played{" "}
          {isSplitOrLoserMode ? (
            <SharedPlayTimer participants={sharedPlayParticipants} completedAt={completedAt} />
          ) : (
            formatPlayedDuration(sessionMinutes(checkedInAt, completedAt))
          )}
        </span>
        <span className="flex items-center gap-1.5 text-green-400 font-semibold" title="Checked in">
          <LogIn className="h-3 w-3 flex-shrink-0" />
          <span>{timeOnly(checkedInAt)}</span>
        </span>
        <span className="flex items-center gap-1.5 text-blue-400 font-semibold" title="Checked out">
          <LogOut className="h-3 w-3 flex-shrink-0" />
          <span>{timeOnly(completedAt)}</span>
        </span>
      </span>
    );
  }

  // Checked in but in some other state - cancelled, no-show, anything the
  // three cases above do not name. The time is still the useful fact, so it
  // is shown labelled rather than dropped.
  if (checkedInAt) {
    return (
      <span className="flex items-center gap-1.5 text-green-400" title="Checked in">
        <LogIn className="h-3 w-3" />
        {timeOnly(checkedInAt)}
      </span>
    );
  }

  return null;
}

/**
 * What the bookings list shows in its date/time column.
 *
 * A walk-in has two different times and staff need the one that actually
 * happened: the grid has shown "Playing 2h 15m · since 9:00 AM" since walk-in
 * sessions were added, while the list showed only the slot the booking was
 * filed against - so the same session read differently depending on which view
 * was open. Both views now answer with the same line.
 *
 * For a fixed booking the agreed slot is still the headline, because that is
 * what was sold; the actual check-in and checkout go underneath it, labelled,
 * once they exist.
 */
export function BookingTimingCell({
  booking,
  slot,
  onPlannedEndSaved,
}: {
  booking: {
    id?: string;
    billed_on_actual_time?: boolean | null;
    status?: string | null;
    created_at?: string | null;
    checked_in_at?: string | null;
    completed_at?: string | null;
    walk_in_planned_end?: string | null;
    shared_play_enabled?: boolean | null;
    play_mode?: BookingPlayMode | null;
    shared_play_participants?: Array<{ id: string; shared_play_periods?: SharedPlayPeriod[] }>;
  };
  slot?: { slot_start_time?: string | null; slot_end_time?: string | null } | null;
  onPlannedEndSaved?: () => void | Promise<void>;
}) {
  if (booking.billed_on_actual_time) {
    return (
      <SessionSummaryLine
        status={booking.status || ""}
        createdAt={booking.created_at || null}
        checkedInAt={booking.checked_in_at || null}
        completedAt={booking.completed_at || null}
        plannedEndAt={booking.walk_in_planned_end || null}
        sharedPlayEnabled={booking.shared_play_enabled}
        playMode={booking.play_mode}
        sharedPlayParticipants={booking.shared_play_participants || []}
        bookingId={booking.id}
        billedOnActualTime={booking.billed_on_actual_time}
        onPlannedEndSaved={onPlannedEndSaved}
      />
    );
  }

  return (
    <span className="flex flex-col gap-0.5">
      <span className="flex items-center gap-1.5">
        <Clock className="h-3 w-3 flex-shrink-0 text-blue-400" />
        <span>
          {slot
            ? formatDbTimeRange(slot.slot_start_time, slot.slot_end_time)
            : booking.created_at
              ? timeOnly(booking.created_at)
              : "N/A"}
        </span>
      </span>
      {booking.checked_in_at && (
        <span className="flex items-center gap-1.5 text-green-400 font-semibold" title="Checked in">
          <LogIn className="h-3 w-3 flex-shrink-0" />
          <span>
            {timeOnly(booking.checked_in_at)}
            {booking.status === "checked_in" && !booking.completed_at ? (
              <> · Playing <SessionTimer checkedInAt={booking.checked_in_at} /></>
            ) : null}
          </span>
        </span>
      )}
      {booking.status === "checked_in" && !booking.completed_at && booking.id && booking.checked_in_at && onPlannedEndSaved ? (
        <span className="flex items-center gap-1.5 text-blue-300/70 font-semibold">
          <Clock className="h-3 w-3 flex-shrink-0" />
          <QuickExtendTill
            bookingId={booking.id}
            checkedInAt={booking.checked_in_at}
            plannedEndAt={booking.walk_in_planned_end || null}
            billedOnActualTime={false}
            onSaved={onPlannedEndSaved}
            showCheckoutIcon
          />
        </span>
      ) : (
        !booking.completed_at && booking.walk_in_planned_end && (
          <span className="flex items-center gap-1.5 text-blue-300/70 font-semibold">
            <Clock className="h-3 w-3 flex-shrink-0" />
            <span>Till: {timeOnly(booking.walk_in_planned_end)}</span>
          </span>
        )
      )}
      {booking.completed_at && (
        <span className="flex items-center gap-1.5 text-blue-400 font-semibold" title="Checked out">
          <LogOut className="h-3 w-3 flex-shrink-0" />
          <span>
            {timeOnly(booking.completed_at)}
            {booking.checked_in_at ? ` · Played ${formatPlayedDuration(sessionMinutes(booking.checked_in_at, booking.completed_at))}` : ""}
          </span>
        </span>
      )}
    </span>
  );
}

/** The full timeline, for the booking details screen. */
export function SessionTimeline({
  status,
  createdAt,
  checkedInAt,
  completedAt,
  plannedEndAt,
  totalAmount,
  sharedPlayEnabled = false,
  playMode,
  sharedPlayParticipants = [],
  compact = false,
  expectedFinish
}: SessionTimes & {
  status: string;
  totalAmount?: number | null;
  sharedPlayEnabled?: boolean | null;
  playMode?: BookingPlayMode | null;
  sharedPlayParticipants?: Array<{ id: string; shared_play_periods?: SharedPlayPeriod[] }>;
  compact?: boolean;
  expectedFinish?: ReactNode;
}) {
  const effectivePlayMode = resolveBookingPlayMode({
    play_mode: playMode,
    shared_play_enabled: sharedPlayEnabled,
  });
  const sharedPlayPeriods = sharedPlayParticipants.flatMap((participant) =>
    (participant.shared_play_periods || []).map((period) => ({
      ...period,
      participant_id: participant.id
    }))
  );
  const sharedPlayHasOpenPeriod = sharedPlayPeriods.some((period) => !period.ended_at);
  const sharedPlayBillingEnd = sharedPlayEnabled
    ? sharedPlayPeriods.reduce<string | null>((latest, period) => {
        const periodEnd = period.ended_at || (sharedPlayHasOpenPeriod ? completedAt : null);
        if (!periodEnd) return latest;
        return !latest || new Date(periodEnd).getTime() > new Date(latest).getTime()
          ? periodEnd
          : latest;
      }, null) || completedAt
    : completedAt;
  const steps: Array<{
    icon: React.ReactNode;
    label: string;
    value: string;
    note?: string;
    tone: string;
  }> = [];

  if (createdAt) {
    steps.push({
      icon: <ReceiptIndianRupee className="h-3.5 w-3.5" />,
      label: "Walk-in created",
      value: timeOnly(createdAt),
      note: "Not billable",
      tone: "text-muted-content"
    });
  }

  if (checkedInAt) {
    steps.push({
      icon: <LogIn className="h-3.5 w-3.5" />,
      label: "Checked in",
      value: timeOnly(checkedInAt),
      note: "Billing starts here",
      tone: "text-green-400"
    });
  } else {
    steps.push({
      icon: <Clock className="h-3.5 w-3.5" />,
      label: "Waiting for check-in",
      value: "—",
      note: "Customer has not started playing",
      tone: "text-amber-400"
    });
  }

  if (status === "checked_in" && checkedInAt) {
    steps.push({
      icon: <PlayCircle className="h-3.5 w-3.5" />,
      label: compact ? "Session Started" : "Playing",
      value: compact ? timeOnly(checkedInAt) : `${timeOnly(checkedInAt)} – now`,
      note: compact ? undefined : "Bill is calculated at checkout",
      tone: "text-green-400"
    });

    // What the customer said at the counter, which is why it is a step of its
    // own and not folded into the line above: the station is held to it, and
    // nothing about the bill is.
    if (plannedEndAt && !compact) {
      steps.push({
        icon: <Clock className="h-3.5 w-3.5" />,
        label: "Expected to finish",
        value: timeOnly(plannedEndAt),
        note: "Station held until then; billing still runs to checkout",
        tone: "text-blue-300"
      });
    }
  }

  if (completedAt) {
    steps.push({
      icon: <LogOut className="h-3.5 w-3.5" />,
      label: "Checked out",
      value: timeOnly(completedAt),
      note: effectivePlayMode === "loser_pays"
        ? "Session closed; billing follows completed frame winners/losers"
        : sharedPlayEnabled
          ? "Session closed; shared billing follows player sit-out times"
          : "Billing stops here",
      tone: "text-blue-400"
    });
  }

  const played = Boolean(checkedInAt && (completedAt || status === "checked_in"));

  return (
    <div className={compact
      ? "space-y-3 rounded-2xl border border-zinc-800 bg-gradient-to-br from-[var(--background)] to-zinc-950 p-4 shadow-lg shadow-black/10"
      : "space-y-3 rounded-xl border border-zinc-900 bg-[var(--background)]/40 p-4"}>
      <h4 className={compact
        ? "flex items-center gap-2 text-base font-bold text-white"
        : "text-xs font-black uppercase tracking-wider text-muted-content"}>
        {compact && <Clock className="h-4 w-4 text-primary" />}
        {compact ? "Session Timeline" : "Session timeline"}
      </h4>

      <div className={compact ? "relative space-y-3" : "space-y-2"}>
        {compact && <div className="absolute bottom-3 left-[5px] top-2 w-px bg-zinc-700" />}
        {steps.map((step, idx) => (
          <div key={idx} className="relative flex items-start gap-3">
            {compact ? (
              <span className={`mt-1 h-3 w-3 shrink-0 rounded-full border-2 ${
                step.tone.includes("green")
                  ? "border-emerald-500 bg-emerald-500"
                  : step.tone.includes("amber")
                    ? "border-amber-500 bg-amber-500"
                    : "border-zinc-500 bg-zinc-500"
              }`} />
            ) : (
              <div className={`mt-0.5 ${step.tone}`}>{step.icon}</div>
            )}
            <div className="flex-1 min-w-0">
              <div className="flex items-baseline justify-between gap-3">
                <span className={compact
                  ? "text-sm font-semibold text-white"
                  : `text-xs font-black uppercase tracking-wide ${step.tone}`}>
                  {step.label}
                </span>
                <span className={compact
                  ? "text-xs font-semibold text-secondary-content"
                  : "font-mono text-sm font-bold text-white"}>{step.value}</span>
              </div>
              {compact && step.label === "Session Started" && checkedInAt ? (
                <p className="mt-0.5 text-xs text-secondary-content">
                  {sharedPlayEnabled
                    ? <SharedPlayTimer participants={sharedPlayParticipants} showStatus />
                    : <>Playing – <SessionTimer checkedInAt={checkedInAt} /> elapsed</>}
                </p>
              ) : !compact && step.note ? (
                <p className="mt-0.5 text-[11px] text-muted-content">{step.note}</p>
              ) : null}
            </div>
          </div>
        ))}
        {compact && expectedFinish && (
          <div className="relative flex items-start gap-3">
            <span className="mt-1 h-3 w-3 shrink-0 rounded-full border-2 border-zinc-500 bg-[var(--background)]" />
            <div className="min-w-0 flex-1">{expectedFinish}</div>
          </div>
        )}
      </div>

      {played && checkedInAt && !compact && (
        <div className="border-t border-zinc-900 pt-3 space-y-1">
          <div className="flex items-baseline justify-between">
            <span className="text-xs font-black uppercase tracking-wider text-white">
              {sharedPlayBillingEnd || completedAt ? "Billed on" : "Billing on"}
            </span>
            <span className="text-sm font-bold text-primary font-mono">
              {timeOnly(checkedInAt)} – {sharedPlayBillingEnd ? timeOnly(sharedPlayBillingEnd) : "now"}
            </span>
          </div>
          <div className="flex items-baseline justify-between">
            <span className="text-xs text-secondary-content">Actual usage</span>
            <span className="text-sm font-black text-white">
              {sharedPlayEnabled ? (
                <SharedPlayTimer participants={sharedPlayParticipants} completedAt={completedAt} />
              ) : status === "checked_in" && !completedAt ? (
                <SessionTimer checkedInAt={checkedInAt} />
              ) : (
                formatPlayedDuration(sessionMinutes(checkedInAt, completedAt))
              )}
            </span>
          </div>
          {completedAt && typeof totalAmount === "number" && (
            <div className="flex items-baseline justify-between pt-1">
              <span className="text-xs text-secondary-content">Amount charged</span>
              <span className="text-lg font-black text-primary font-mono">
                ₹{Number(totalAmount).toFixed(2)}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
