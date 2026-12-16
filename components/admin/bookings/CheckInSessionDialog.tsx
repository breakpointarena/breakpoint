"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { TimeOfDayField } from "@/components/ui/time-of-day-field";
import { AlertTriangle, Clock, Loader2, LogIn } from "lucide-react";
import { toast } from "sonner";
import {
  checkInBooking,
  checkInBookingOnStation,
  checkInWalkInSession,
  getBookingStationOptions,
  setSharedPlayParticipants,
} from "@/app/(admin)/admin/bookings/actions";
import { stationShortLabel } from "@/lib/bookings/stationSelection";
import {
  formatPlayedDuration,
  resolveCheckInTime,
  resolvePlannedSession,
  resolvePlannedSessionOnDate,
} from "@/lib/bookings/walkInSession";
import {
  arenaClockTime,
  arenaDateOffset,
  arenaToday,
  formatClockTime12h,
} from "@/lib/utils/dates";
import { formatDbTime, formatDbTimeRange } from "@/lib/utils/timeSlots";
import { supportsSplitOrLoserPayMode } from "@/lib/bookings/sharedPlay";

export interface CheckInTargetBooking {
  id: string;
  booking_number?: string | null;
  customer_name?: string | null;
  billed_on_actual_time?: boolean | null;
  walk_in_device_type_name?: string | null;
  walk_in_pending_start_time?: string | null;
  booking_device_slots?: Array<{
    device_type?: string | null;
    device_station_number?: string | null;
    slot_date?: string | null;
    slot_start_time?: string | null;
    slot_end_time?: string | null;
  }> | null;
}

interface CheckInSessionDialogProps {
  target: CheckInTargetBooking | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCheckedIn: () => void | Promise<void>;
}

export function CheckInSessionDialog({
  target,
  open,
  onOpenChange,
  onCheckedIn,
}: CheckInSessionDialogProps) {
  const [startDate, setStartDate] = useState("");
  const [startClock, setStartClock] = useState("");
  const [startTouched, setStartTouched] = useState(false);

  const [plannedEndClock, setPlannedEndClock] = useState("");

  const [loadingStations, setLoadingStations] = useState(false);
  const [requiresStation, setRequiresStation] = useState(false);
  const [deviceTypeName, setDeviceTypeName] = useState<string | null>(null);
  const [stations, setStations] = useState<Array<{ id: string; station_number: string }>>([]);
  const [selectedStationId, setSelectedStationId] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [playMode, setPlayMode] = useState<"standard" | "shared" | "loser_pays">("standard");

  const isSession = target?.billed_on_actual_time === true;
  const firstSlot = target?.booking_device_slots?.[0] || null;
  const canChooseSharedPlay = [
    target?.walk_in_device_type_name,
    firstSlot?.device_type,
    deviceTypeName,
  ].some((typeName) => supportsSplitOrLoserPayMode(typeName));
  const todayStr = useMemo(() => arenaToday(new Date()), [open]);
  const yesterdayStr = useMemo(() => arenaDateOffset(-1), [open]);

  useEffect(() => {
    if (!open || !target?.id) return;

    const now = new Date();
    const pendingStart = target.walk_in_pending_start_time
      ? String(target.walk_in_pending_start_time).slice(0, 5)
      : null;

    setStartDate(arenaToday(now));
    setStartClock(pendingStart || arenaClockTime(now).slice(0, 5));
    setStartTouched(Boolean(pendingStart));
    setPlannedEndClock("");
    setPlayMode("standard");
    setStations([]);
    setSelectedStationId("");
    setRequiresStation(false);
    setDeviceTypeName(null);
    setLoadingStations(true);

    let active = true;
    void getBookingStationOptions(target.id)
      .then((res) => {
        if (!active) return;
        if (!res.success) {
          toast.error("Could not load station assignment", { description: res.error });
          return;
        }
        if (res.requiresStationSelection) {
          setRequiresStation(true);
          setStations(res.stations);
          setDeviceTypeName(res.deviceTypeName || null);
          setSelectedStationId(
            res.preferredDeviceId || res.currentDeviceId || res.stations[0]?.id || ""
          );
        }
      })
      .finally(() => {
        if (active) setLoadingStations(false);
      });

    return () => {
      active = false;
    };
  }, [open, target?.id, target?.walk_in_pending_start_time]);

  const startTimeCheck = useMemo(() => {
    if (!startClock) return null;
    return resolveCheckInTime({
      date: startDate,
      clock: startClock,
      allowFuture: !isSession,
    });
  }, [startDate, startClock, isSession]);

  const plannedEndCheck = useMemo(() => {
    if (!isSession || !plannedEndClock) return null;
    const effectiveStart = startTouched ? startClock : null;
    if (effectiveStart && startDate) {
      return resolvePlannedSessionOnDate(startDate, effectiveStart, plannedEndClock);
    }
    return resolvePlannedSession(effectiveStart, plannedEndClock);
  }, [isSession, plannedEndClock, startTouched, startClock, startDate]);

  const earlyCheckInMinutes = useMemo(() => {
    if (isSession || !firstSlot?.slot_date || !firstSlot?.slot_start_time) return null;
    const slotStart = new Date(`${firstSlot.slot_date}T${firstSlot.slot_start_time}+05:30`);
    if (!Number.isFinite(slotStart.getTime())) return null;
    const diff = (slotStart.getTime() - Date.now()) / 60_000;
    return diff > 10 ? Math.round(diff) : null;
  }, [isSession, firstSlot?.slot_date, firstSlot?.slot_start_time]);

  const handleConfirm = async () => {
    if (!target?.id) return;
    if (requiresStation && !selectedStationId) {
      toast.error("Choose a station first.");
      return;
    }
    if (startTouched && (!startTimeCheck || !startTimeCheck.ok)) {
      toast.error(startTimeCheck?.error || "Enter a valid check-in time.");
      return;
    }
    if (isSession && plannedEndClock && !plannedEndCheck?.ok) {
      toast.error(plannedEndCheck?.error || "Enter a valid expected finish time.");
      return;
    }

    setSubmitting(true);
    try {
      const enableSharedPlayAfterCheckIn = async (stationDetail?: string) => {
        const participantName = target.customer_name?.trim() || "Player 1";
        const targetMode = playMode === "loser_pays" ? "loser_pays" : "shared";
        const modeLabel = targetMode === "loser_pays" ? "Loser Pays" : "Shared Play";
        const sharedPlayResult = await setSharedPlayParticipants(
          target.id,
          true,
          [participantName],
          [],
          [],
          null,
          null,
          null,
          null,
          true,
          targetMode
        );
        if (!sharedPlayResult.success) {
          toast.error(`Checked in, but ${modeLabel} could not be enabled`, {
            description: sharedPlayResult.error
          });
        } else {
          toast.success(`Checked in — ${modeLabel} ready`, {
            description:
              `${stationDetail ? `${stationDetail} · ` : ""}` +
              (targetMode === "loser_pays"
                ? "add players and start Frame 1"
                : "select players and tap Sit in when the frame starts")
          });
        }
      };

      if (isSession) {
        const result = await checkInWalkInSession(
          target.id,
          startTouched && startTimeCheck?.ok ? startTimeCheck.clock : null,
          plannedEndCheck?.ok ? plannedEndCheck.session.end.clock : null,
          requiresStation ? selectedStationId : null,
          startTouched && startTimeCheck?.ok ? startTimeCheck.date : null
        );
        if (!result.success) {
          toast.error("Check-in failed", { description: result.error });
          return;
        }
        if (playMode !== "standard") {
          await enableSharedPlayAfterCheckIn(`Station ${result.stationNumber}`);
        } else {
          toast.success("Checked in — playing now", {
            description:
              `Station ${result.stationNumber} · play time starts ` +
              `${formatClockTime12h(result.checkedInAt!)}` +
              (plannedEndClock && result.heldUntil
                ? ` · held until ${formatClockTime12h(result.heldUntil)}`
                : ""),
          });
        }
      } else {
        const startedAtInput =
          startTouched && startTimeCheck?.ok
            ? { date: startTimeCheck.date, clock: startTimeCheck.clock }
            : null;
        if (requiresStation) {
          const result = await checkInBookingOnStation(
            target.id,
            selectedStationId,
            startedAtInput
          );
          if (!result.success) {
            toast.error("Check-in failed", { description: result.error });
            return;
          }
          if (playMode !== "standard") {
            await enableSharedPlayAfterCheckIn(`Station ${result.stationNumber}`);
          } else {
            toast.success("Customer checked in", {
              description:
                `Booking ${target.booking_number || ""} · Station ${result.stationNumber}` +
                (result.checkedInAt ? ` · starts ${formatClockTime12h(result.checkedInAt)}` : ""),
            });
          }
        } else {
          const result = await checkInBooking(target.id, startedAtInput);
          if (!result.success) {
            toast.error("Check-in failed", { description: result.error });
            return;
          }
          if (playMode !== "standard") {
            await enableSharedPlayAfterCheckIn(target.booking_number ? `Booking ${target.booking_number}` : undefined);
          } else {
            toast.success("Customer checked in", {
              description:
                `Booking ${target.booking_number || ""}` +
                (result.checkedInAt ? ` · play time starts ${formatClockTime12h(result.checkedInAt)}` : ""),
            });
          }
        }
      }

      onOpenChange(false);
      await onCheckedIn();
    } finally {
      setSubmitting(false);
    }
  };

  const canConfirm =
    !submitting &&
    !loadingStations &&
    (!requiresStation || Boolean(selectedStationId)) &&
    (!startTouched || Boolean(startTimeCheck?.ok)) &&
    (!isSession || !plannedEndClock || Boolean(plannedEndCheck?.ok));

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!submitting) onOpenChange(next); }}>
      <DialogContent className="bg-[var(--background)] border-green-500/30 w-[calc(100vw-1.5rem)] max-w-lg max-h-[88dvh] flex flex-col gap-0 p-0 overflow-hidden text-white">
        <DialogHeader className="px-5 pt-5 pb-3.5 pr-11 border-b border-zinc-800/80 shrink-0 text-left">
          <DialogTitle className="text-lg font-black uppercase text-white flex items-center gap-2">
            <LogIn className="h-5 w-5 text-green-400" />
            Check In
          </DialogTitle>
          <DialogDescription className="text-xs sm:text-sm text-secondary-content">
            Confirm or set the check-in time. Play time is calculated from this time onward.
          </DialogDescription>
        </DialogHeader>

        {target && (
          <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-3.5">
            {/* Booking summary */}
            <div className="bg-[var(--surface)] border border-[#27272a] rounded-lg p-3 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-black text-primary font-mono">
                  {target.booking_number}
                </p>
                {firstSlot?.slot_start_time && firstSlot?.slot_end_time && !isSession && (
                  <span className="text-xs font-bold text-secondary-content">
                    Slot: {formatDbTimeRange(firstSlot.slot_start_time, firstSlot.slot_end_time)}
                  </span>
                )}
              </div>
              <p className="text-sm font-semibold text-white">{target.customer_name}</p>
              <p className="text-xs text-muted-content">
                {target.walk_in_device_type_name || firstSlot?.device_type || "Walk-in session"}
                {firstSlot?.device_station_number ? ` · Station #${firstSlot.device_station_number}` : ""}
              </p>
            </div>

            {canChooseSharedPlay && (
              <div className="space-y-2 rounded-lg border border-[#27272a] bg-[var(--surface)] p-3">
                <div>
                  <Label className="text-label text-muted-content">Choose play mode</Label>
                  <p className="mt-0.5 text-[11px] text-secondary-content">
                    Choose how this session will be tracked and billed.
                  </p>
                </div>
                <div className="grid gap-2 sm:grid-cols-3" role="group" aria-label="Play mode">
                  {[
                    {
                      value: "standard" as const,
                      title: "Classic Play",
                      description: "One bill based on player count."
                    },
                    {
                      value: "shared" as const,
                      title: "Shared Play",
                      description: "Individual player time & charges."
                    },
                    {
                      value: "loser_pays" as const,
                      title: "Loser Pays",
                      description: "Losers pay the frame charge."
                    }
                  ].map((mode) => {
                    const selected = playMode === mode.value;
                    return (
                      <button
                        key={mode.value}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => setPlayMode(mode.value)}
                        className={`rounded-xl border p-2.5 text-left transition-colors ${
                          selected
                            ? "border-primary bg-primary/10"
                            : "border-zinc-800 bg-[var(--background)] hover:border-primary/60"
                        }`}
                      >
                        <span className={`block text-xs font-black ${selected ? "text-primary" : "text-white"}`}>
                          {mode.title}
                        </span>
                        <span className="mt-1 block text-[11px] leading-snug text-secondary-content">{mode.description}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {earlyCheckInMinutes !== null && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 flex items-start gap-2.5">
                <AlertTriangle className="h-4 w-4 text-amber-400 flex-shrink-0 mt-0.5" />
                <p className="text-xs text-amber-200 leading-relaxed">
                  Checking in <span className="font-bold">{earlyCheckInMinutes} min</span> before
                  the scheduled slot ({formatDbTime(firstSlot?.slot_start_time)}). Play time and
                  overtime will run from the check-in time below.
                </p>
              </div>
            )}

            {/* Check-in start date + time */}
            <div className="space-y-2 rounded-lg border border-[#27272a] bg-[var(--surface)] p-3.5">
              <div className="flex items-center justify-between gap-2">
                <Label className="text-label text-muted-content flex items-center gap-1.5">
                  <Clock className="h-3.5 w-3.5 text-green-400" />
                  Check-in time
                </Label>
                <div className="flex items-center gap-1">
                  {[
                    { label: "Yesterday", value: yesterdayStr },
                    { label: "Today", value: todayStr },
                  ].map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        setStartDate(opt.value);
                        setStartTouched(true);
                      }}
                      className={`px-2 py-0.5 rounded text-[11px] font-bold border transition-colors ${
                        startDate === opt.value
                          ? "bg-primary text-black border-primary"
                          : "border-zinc-700 text-secondary-content hover:text-white"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <TimeOfDayField
                key={open ? target.id : "closed"}
                name="checkInStartClock"
                label="Check-in time"
                defaultValue={startClock}
                onChange={(val) => {
                  setStartClock(val);
                  setStartTouched(true);
                }}
              />

              {!startTouched ? (
                <p className="text-[11px] text-secondary-content">
                  Starts now when you confirm Check In. Adjust above if they started earlier.
                </p>
              ) : startTimeCheck?.ok ? (
                <p className="text-[11px] font-bold text-emerald-400">
                  Play time starts from {formatDbTime(startTimeCheck.clock)}
                  {startTimeCheck.date === yesterdayStr ? " (Yesterday)" : ""}
                </p>
              ) : (
                <p className="text-[11px] font-bold text-amber-400">
                  {startTimeCheck?.error || "Choose a valid check-in time."}
                </p>
              )}
            </div>

            {loadingStations && (
              <div className="flex items-center gap-2 text-xs text-secondary-content">
                <Loader2 className="h-4 w-4 animate-spin text-primary" />
                Loading station assignment...
              </div>
            )}

            {requiresStation && (
              <div className="space-y-2">
                <Label className="text-label text-muted-content">
                  {deviceTypeName === "ps5"
                    ? "Assign PS5 Station"
                    : deviceTypeName === "medium_snooker"
                      ? "Assign Medium Snooker Table"
                      : "Assign Station"}
                </Label>
                {stations.length > 0 ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {stations.map((station, index) => {
                      const isSelected = selectedStationId === station.id;
                      return (
                        <button
                          key={station.id}
                          type="button"
                          onClick={() => setSelectedStationId(station.id)}
                          aria-pressed={isSelected}
                          className={`rounded-xl border-2 p-3 text-left transition-colors ${
                            isSelected
                              ? "border-primary bg-primary/10"
                              : "border-zinc-800 bg-[var(--surface)] hover:border-zinc-600"
                          }`}
                        >
                          <span
                            className={`block text-sm font-black uppercase ${
                              isSelected ? "text-primary" : "text-white"
                            }`}
                          >
                            {stationShortLabel(deviceTypeName, index)}
                          </span>
                          <span className="mt-0.5 block text-xs text-muted-content">
                            {station.station_number}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <p className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-xs text-amber-300">
                    No stations are available to assign.
                  </p>
                )}
              </div>
            )}

            {isSession && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <Label className="text-label text-muted-content">
                    Planned end <span className="text-muted-content/60">(optional)</span>
                  </Label>
                  {plannedEndClock && (
                    <button
                      type="button"
                      onClick={() => setPlannedEndClock("")}
                      className="text-[11px] font-black uppercase tracking-wide text-zinc-500 transition-colors hover:text-white"
                    >
                      Clear
                    </button>
                  )}
                </div>

                <TimeOfDayField
                  name="checkInPlannedEnd"
                  label="Planned end"
                  defaultValue={plannedEndClock}
                  onChange={setPlannedEndClock}
                />

                {!plannedEndClock ? (
                  <p className="text-[11px] leading-relaxed text-muted-content">
                    With no planned finish, the station is held for 90 minutes. Add a planned finish to hold longer.
                  </p>
                ) : plannedEndCheck?.ok ? (
                  <p className="text-[11px] font-bold text-emerald-400">
                    Held until {formatDbTime(plannedEndCheck.session.end.clock)} ·{" "}
                    {formatPlayedDuration(plannedEndCheck.session.plannedMinutes)}
                  </p>
                ) : (
                  <p className="text-[11px] font-bold text-amber-500">
                    {plannedEndCheck?.error}
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        <DialogFooter className="flex flex-row gap-2 px-5 py-3.5 border-t border-zinc-800/80 bg-[var(--background)] shrink-0">
          <Button
            type="button"
            onClick={() => onOpenChange(false)}
            disabled={submitting}
            variant="ghost"
            className="flex-1 border border-zinc-800 text-muted-content hover:text-white font-bold uppercase text-xs h-10 rounded-lg"
          >
            Cancel
          </Button>
          <Button
            type="button"
            onClick={() => void handleConfirm()}
            disabled={!canConfirm}
            className="flex-1 bg-gradient-primary hover:bg-gradient-primary-hover text-[var(--button-text)] font-black uppercase text-xs h-10 rounded-lg disabled:opacity-50"
          >
            {submitting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : isSession ? (
              "Start Session"
            ) : (
              "Confirm Check In"
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
