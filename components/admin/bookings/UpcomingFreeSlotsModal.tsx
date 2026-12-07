"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Calendar as CalendarPicker } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  CalendarDays,
  Check,
  Clock,
  Copy,
  Gamepad2,
  Loader2,
  PlusCircle,
  RefreshCw,
} from "lucide-react";
import { toast } from "sonner";
import { getUpcomingFreeSlots } from "@/app/(admin)/admin/bookings/actions";
import {
  formatFreeDuration,
  formatFreeWindowRange,
  formatMinutesAsClock12h,
  type DeviceTypeFreeSummary,
  type FreeWindow,
} from "@/lib/bookings/freeSlots";
import { arenaDate, arenaDateOffset } from "@/lib/utils/dates";
import { formatDbTime } from "@/lib/utils/timeSlots";

interface UpcomingFreeSlotsModalProps {
  open: boolean;
  onClose: () => void;
  onBookWalkIn?: () => void;
}

const DURATION_FILTERS = [
  { label: "All gaps", minutes: 1 },
  { label: "30m+", minutes: 30 },
  { label: "1h+", minutes: 60 },
  { label: "2h+", minutes: 120 },
] as const;

export function UpcomingFreeSlotsModal({
  open,
  onClose,
  onBookWalkIn,
}: UpcomingFreeSlotsModalProps) {
  const todayStr = useMemo(() => arenaDate(new Date()), [open]);
  const tomorrowStr = useMemo(() => arenaDateOffset(1), [open]);

  const [selectedDate, setSelectedDate] = useState<string>(todayStr);
  const [minDuration, setMinDuration] = useState<number>(1);
  const [selectedTypeId, setSelectedTypeId] = useState<string>("all");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isToday, setIsToday] = useState(true);
  const [currentTimeClock, setCurrentTimeClock] = useState<string>("");
  const [deviceTypes, setDeviceTypes] = useState<DeviceTypeFreeSummary[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const loadSlots = async (targetDate: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await getUpcomingFreeSlots(targetDate);
      if (res.success) {
        setDeviceTypes(res.deviceTypes);
        setIsToday(res.isToday);
        setCurrentTimeClock(res.currentTimeClock);
      } else {
        setError(res.error || "Could not load free slots.");
      }
    } catch (err: any) {
      setError(err?.message || "Could not load free slots.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    setSelectedDate(todayStr);
    setSelectedTypeId("all");
    void loadSlots(todayStr);
  }, [open, todayStr]);

  const handleDateChange = (nextDate: string) => {
    setSelectedDate(nextDate);
    void loadSlots(nextDate);
  };

  const visibleTypes = useMemo(() => {
    if (selectedTypeId === "all") return deviceTypes;
    return deviceTypes.filter((dt) => dt.deviceTypeId === selectedTypeId);
  }, [deviceTypes, selectedTypeId]);

  const filterWindows = (windows: FreeWindow[]) =>
    windows.filter((w) => w.durationMinutes >= minDuration);

  const copyTypeSummary = async (dt: DeviceTypeFreeSummary) => {
    const windows = filterWindows(dt.anyStationFreeWindows);
    const dateLabel =
      selectedDate === todayStr
        ? "Today"
        : selectedDate === tomorrowStr
          ? "Tomorrow"
          : new Date(`${selectedDate}T00:00:00`).toLocaleDateString("en-IN", {
              weekday: "short",
              day: "numeric",
              month: "short",
            });
    const text =
      windows.length === 0
        ? `${dt.name} (${dateLabel}): Fully booked`
        : `${dt.name} (${dateLabel}): Free ${windows
            .map((w) => `${formatFreeWindowRange(w)} (${formatFreeDuration(w.durationMinutes)})`)
            .join(", ")}`;

    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(dt.deviceTypeId);
      toast.success("Copied free slots", { description: dt.name });
      setTimeout(() => setCopiedId((prev) => (prev === dt.deviceTypeId ? null : prev)), 1800);
    } catch {
      toast.error("Could not copy to clipboard");
    }
  };

  const selectedDateObj = useMemo(
    () => new Date(`${selectedDate}T12:00:00`),
    [selectedDate]
  );
  const todayDateObj = useMemo(() => new Date(`${todayStr}T00:00:00`), [todayStr]);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="bg-[var(--surface)] border-[#27272a] text-white max-w-3xl max-h-[88vh] p-0 overflow-hidden flex flex-col">
        <DialogHeader className="px-6 pt-6 pb-4 border-b border-[#27272a] flex-shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-3 pr-6">
            <div>
              <DialogTitle className="text-xl font-black uppercase tracking-tight flex items-center gap-2">
                <Clock className="h-5 w-5 text-primary" />
                Upcoming Free Slots
              </DialogTitle>
              <DialogDescription className="text-xs text-secondary-content mt-1">
                Live station availability &amp; open time windows to share with customers
                {currentTimeClock
                  ? ` · As of ${formatDbTime(currentTimeClock)} IST`
                  : ""}
              </DialogDescription>
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={loading}
                onClick={() => void loadSlots(selectedDate)}
                className="border-[#3f3f46] text-white hover:bg-zinc-800 h-8 text-xs font-bold"
              >
                <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${loading ? "animate-spin" : ""}`} />
                Refresh
              </Button>
              {onBookWalkIn && (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => {
                    onClose();
                    onBookWalkIn();
                  }}
                  className="bg-primary hover:bg-primary-hover text-black h-8 text-xs font-black uppercase"
                >
                  <PlusCircle className="h-3.5 w-3.5 mr-1.5" />
                  Walk-In
                </Button>
              )}
            </div>
          </div>

          {/* Date + Min duration + Device filter bar */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => handleDateChange(todayStr)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                  selectedDate === todayStr
                    ? "bg-primary text-black border-primary"
                    : "bg-[var(--background)] text-secondary-content border-[#3f3f46] hover:text-white"
                }`}
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => handleDateChange(tomorrowStr)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                  selectedDate === tomorrowStr
                    ? "bg-primary text-black border-primary"
                    : "bg-[var(--background)] text-secondary-content border-[#3f3f46] hover:text-white"
                }`}
              >
                Tomorrow
              </button>
              <Popover>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold border inline-flex items-center gap-1.5 transition-colors ${
                      selectedDate !== todayStr && selectedDate !== tomorrowStr
                        ? "bg-primary text-black border-primary"
                        : "bg-[var(--background)] text-secondary-content border-[#3f3f46] hover:text-white"
                    }`}
                  >
                    <CalendarDays className="h-3.5 w-3.5" />
                    {selectedDate !== todayStr && selectedDate !== tomorrowStr
                      ? selectedDateObj.toLocaleDateString("en-IN", {
                          day: "numeric",
                          month: "short",
                        })
                      : "Pick Date"}
                  </button>
                </PopoverTrigger>
                <PopoverContent
                  className="w-auto p-3 bg-[var(--background)] border border-zinc-800 rounded-xl shadow-2xl"
                  align="start"
                >
                  <CalendarPicker
                    mode="single"
                    selected={selectedDateObj}
                    onSelect={(day) => {
                      if (day) handleDateChange(arenaDate(day));
                    }}
                    disabled={(day) => day < todayDateObj}
                    className="text-white"
                  />
                </PopoverContent>
              </Popover>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {DURATION_FILTERS.map((f) => (
                <button
                  key={f.minutes}
                  type="button"
                  onClick={() => setMinDuration(f.minutes)}
                  className={`px-2.5 py-1 rounded-md text-xs font-bold border transition-colors ${
                    minDuration === f.minutes
                      ? "bg-white text-black border-white"
                      : "bg-[var(--background)] text-secondary-content border-[#3f3f46] hover:text-white"
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {deviceTypes.length > 1 && (
            <div className="mt-2.5 flex gap-1.5 overflow-x-auto scrollbar-none pb-0.5">
              <button
                type="button"
                onClick={() => setSelectedTypeId("all")}
                className={`px-2.5 py-1 rounded-md text-xs font-bold border whitespace-nowrap transition-colors ${
                  selectedTypeId === "all"
                    ? "bg-blue-500/20 text-blue-300 border-blue-500/40"
                    : "bg-[var(--background)] text-secondary-content border-[#27272a] hover:text-white"
                }`}
              >
                All Devices
              </button>
              {deviceTypes.map((dt) => (
                <button
                  key={dt.deviceTypeId}
                  type="button"
                  onClick={() => setSelectedTypeId(dt.deviceTypeId)}
                  className={`px-2.5 py-1 rounded-md text-xs font-bold border whitespace-nowrap transition-colors ${
                    selectedTypeId === dt.deviceTypeId
                      ? "bg-blue-500/20 text-blue-300 border-blue-500/40"
                      : "bg-[var(--background)] text-secondary-content border-[#27272a] hover:text-white"
                  }`}
                >
                  {dt.name}
                </button>
              ))}
            </div>
          )}
        </DialogHeader>

        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {loading && deviceTypes.length === 0 ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2 text-secondary-content">
              <Loader2 className="h-6 w-6 animate-spin text-primary" />
              <p className="text-sm">Checking upcoming free slots…</p>
            </div>
          ) : error ? (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-300">
              {error}
            </div>
          ) : visibleTypes.length === 0 ? (
            <div className="py-10 text-center text-sm text-secondary-content">
              No active devices found for this date.
            </div>
          ) : (
            visibleTypes.map((dt) => {
              const typeWindows = filterWindows(dt.anyStationFreeWindows);
              const firstFilteredWindow = typeWindows[0] || null;

              let headlineBadge: { text: string; className: string };
              if (isToday && dt.freeNowCount > 0 && typeWindows.some((w) => w.isNow)) {
                headlineBadge = {
                  text: `${dt.freeNowCount}/${dt.totalStations} free right now`,
                  className: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
                };
              } else if (firstFilteredWindow) {
                headlineBadge = {
                  text: firstFilteredWindow.isNow
                    ? `Free now (${formatFreeDuration(firstFilteredWindow.durationMinutes)})`
                    : `Next free ${formatMinutesAsClock12h(firstFilteredWindow.startMinutes)}`,
                  className: "bg-amber-500/15 text-amber-300 border-amber-500/30",
                };
              } else {
                headlineBadge = {
                  text: minDuration > 1 ? `No ${formatFreeDuration(minDuration)}+ gaps` : "Booked full",
                  className: "bg-red-500/15 text-red-300 border-red-500/30",
                };
              }

              return (
                <div
                  key={dt.deviceTypeId}
                  className="rounded-xl border border-[#27272a] bg-[var(--background)] p-4 space-y-3"
                >
                  {/* Device Type Header */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div className="p-2 rounded-lg bg-blue-500/10 text-blue-400">
                        <Gamepad2 className="h-4 w-4" />
                      </div>
                      <div>
                        <h3 className="text-sm font-black text-white">{dt.name}</h3>
                        <p className="text-xs text-secondary-content">
                          ₹{dt.hourlyRate}/hr · {dt.totalStations} station{dt.totalStations === 1 ? "" : "s"}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <span
                        className={`rounded-md border px-2.5 py-1 text-xs font-bold ${headlineBadge.className}`}
                      >
                        {headlineBadge.text}
                      </span>
                      <button
                        type="button"
                        onClick={() => void copyTypeSummary(dt)}
                        title="Copy summary for customer"
                        className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#3f3f46] text-secondary-content hover:text-white hover:border-zinc-500 transition-colors"
                      >
                        {copiedId === dt.deviceTypeId ? (
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Any-station free windows */}
                  <div className="rounded-lg border border-[#27272a]/80 bg-[var(--surface)]/60 p-2.5">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-secondary-content mb-1.5">
                      Any station free ({minDuration > 1 ? `${formatFreeDuration(minDuration)}+` : "continuous"})
                    </p>
                    {typeWindows.length === 0 ? (
                      <p className="text-xs text-zinc-500">
                        No open window matching this duration{isToday ? " for the rest of today" : ""}.
                      </p>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {typeWindows.map((win, idx) => (
                          <span
                            key={`${win.startMinutes}-${win.endMinutes}-${idx}`}
                            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-bold ${
                              win.isNow
                                ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-200"
                                : "border-blue-500/30 bg-blue-500/10 text-blue-200"
                            }`}
                          >
                            <span>{formatFreeWindowRange(win)}</span>
                            <span className="opacity-70 font-medium">
                              ({formatFreeDuration(win.durationMinutes)})
                            </span>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Per-station breakdown */}
                  <div className="space-y-1.5">
                    {dt.stations.map((station) => {
                      const stationWindows = filterWindows(station.freeWindows);
                      return (
                        <div
                          key={station.deviceId}
                          className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg border border-[#27272a]/60 px-3 py-2 text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`h-2 w-2 rounded-full flex-shrink-0 ${
                                station.isOccupiedNow ? "bg-amber-400" : "bg-emerald-400"
                              }`}
                            />
                            <span className="font-bold text-white whitespace-nowrap">
                              {station.stationNumber || "Station"}
                            </span>
                            {station.isOccupiedNow && (
                              <span className="text-[11px] text-amber-300/90 truncate">
                                {station.occupiedBy ? `In use (${station.occupiedBy})` : "In use now"}
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap gap-1 sm:justify-end">
                            {stationWindows.length === 0 ? (
                              <span className="text-[11px] text-zinc-500">
                                {station.isOccupiedNow ? "Busy until midnight" : "No matching gaps"}
                              </span>
                            ) : (
                              stationWindows.map((win, idx) => (
                                <span
                                  key={`${win.startMinutes}-${win.endMinutes}-${idx}`}
                                  className="rounded border border-[#3f3f46] bg-[var(--surface)] px-2 py-0.5 text-[11px] font-semibold text-zinc-200"
                                >
                                  {formatFreeWindowRange(win)} ({formatFreeDuration(win.durationMinutes)})
                                </span>
                              ))
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
