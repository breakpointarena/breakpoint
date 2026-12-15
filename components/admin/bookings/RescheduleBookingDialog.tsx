"use client";

import { useEffect, useState } from "react";
import { CalendarClock, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { TimeOfDayField } from "@/components/ui/time-of-day-field";
import {
  getStationOptionsForTypes,
  rescheduleAdvanceBookingSlot,
} from "@/app/(admin)/admin/bookings/actions";
import { stationShortLabel } from "@/lib/bookings/stationSelection";
import { arenaDate } from "@/lib/utils/dates";
import {
  computeRescheduledEndClock,
  formatDbTimeRange,
  getSlotDurationMinutes,
} from "@/lib/utils/timeSlots";

/** True when a booking is a confirmed single-slot advance booking eligible to move time. */
export function canRescheduleAdvanceBooking(booking: any): boolean {
  return (
    booking?.billed_on_actual_time !== true &&
    booking?.status === "confirmed" &&
    !booking?.completed_at &&
    booking?.booking_device_slots?.length === 1
  );
}

interface RescheduleBookingDialogProps {
  booking: any | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRescheduled: () => void | Promise<void>;
}

/** Dialog for moving an upcoming confirmed advance booking to a new time/date (and optional station). */
export function RescheduleBookingDialog({
  booking,
  open,
  onOpenChange,
  onRescheduled,
}: RescheduleBookingDialogProps) {
  const slot = booking?.booking_device_slots?.[0] || null;
  const [slotDate, setSlotDate] = useState("");
  const [startClock, setStartClock] = useState("");
  const [selectedDeviceId, setSelectedDeviceId] = useState("");
  const [stationOptions, setStationOptions] = useState<
    Array<{ id: string; station_number: string; isOccupied: boolean }>
  >([]);
  const [loadingStations, setLoadingStations] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open || !booking || !slot) return;
    setSlotDate(slot.slot_date || arenaDate(new Date()));
    setStartClock(String(slot.slot_start_time || "").slice(0, 5));
    setSelectedDeviceId("");

    const deviceTypeId = slot.devices?.device_type?.id;
    if (!deviceTypeId) {
      setStationOptions([]);
      return;
    }

    let cancelled = false;
    setLoadingStations(true);
    getStationOptionsForTypes([deviceTypeId])
      .then((result) => {
        if (cancelled) return;
        setStationOptions(
          result.success ? result.stationsByType?.[deviceTypeId] || [] : []
        );
      })
      .finally(() => {
        if (!cancelled) setLoadingStations(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, booking, slot]);

  const durationMinutes = getSlotDurationMinutes(
    slot?.slot_start_time,
    slot?.slot_end_time,
    Number(slot?.duration_hours || 1)
  );
  const previewEndClock = computeRescheduledEndClock(startClock, durationMinutes);

  const handleSave = async () => {
    if (!booking?.id || !slotDate || !startClock || saving) return;
    setSaving(true);
    try {
      const result = await rescheduleAdvanceBookingSlot({
        bookingId: booking.id,
        slotDate,
        startClock,
        deviceId: selectedDeviceId || null,
      });
      if (!result.success) {
        toast.error("Could not move booking time", { description: result.error });
        return;
      }
      toast.success("Booking moved", {
        description: `${formatDbTimeRange(result.slotStartTime, result.slotEndTime)}${result.stationNumber ? ` · #${result.stationNumber}` : ""}`,
      });
      onOpenChange(false);
      await onRescheduled();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent className="max-w-md border-[#27272a] bg-[#09090b] text-white">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg font-black uppercase">
            <CalendarClock className="h-5 w-5 text-primary" />
            Reschedule Booking
          </DialogTitle>
          <DialogDescription className="text-secondary-content">
            Move this confirmed advance booking to another time or date, keeping its {Math.round(durationMinutes)} min duration.
          </DialogDescription>
        </DialogHeader>

        {booking && slot && (
          <div className="space-y-4">
            <div className="rounded-lg border border-[#27272a] bg-[var(--surface)] p-3.5 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs font-black text-primary">
                  {booking.booking_number}
                </span>
                <span className="text-xs text-secondary-content">
                  {slot.device_type} #{slot.device_station_number}
                </span>
              </div>
              <p className="mt-1 font-semibold text-white">{booking.customer_name}</p>
              <p className="mt-0.5 text-xs text-secondary-content">
                Current: {slot.slot_date} ·{" "}
                {formatDbTimeRange(slot.slot_start_time, slot.slot_end_time)}
              </p>
            </div>

            <div>
              <Label htmlFor="reschedule-dialog-date" className="mb-1.5 block text-xs font-bold uppercase text-secondary-content">
                Date
              </Label>
              <input
                id="reschedule-dialog-date"
                type="date"
                value={slotDate}
                disabled={saving}
                onChange={(event) => setSlotDate(event.target.value)}
                className="h-10 w-full rounded-md border border-[#3f3f46] bg-[var(--surface)] px-3 text-sm text-white"
              />
            </div>

            <div className="space-y-1.5">
              <Label className="block text-xs font-bold uppercase text-secondary-content">
                Start time
              </Label>
              <TimeOfDayField
                key={`${booking.id}-${slot.slot_start_time}`}
                name="rescheduleDialogStart"
                label="Start time"
                defaultValue={startClock}
                onChange={setStartClock}
              />
            </div>

            {stationOptions.length > 1 && (
              <div>
                <Label htmlFor="reschedule-dialog-station" className="mb-1.5 block text-xs font-bold uppercase text-secondary-content">
                  Station
                </Label>
                <select
                  id="reschedule-dialog-station"
                  value={selectedDeviceId}
                  disabled={saving || loadingStations}
                  onChange={(event) => setSelectedDeviceId(event.target.value)}
                  className="h-10 w-full rounded-md border border-[#3f3f46] bg-[var(--surface)] px-3 text-xs text-white"
                >
                  <option value="">
                    Auto (keep #{slot.device_station_number} if free, else next free)
                  </option>
                  {stationOptions.map((station, index) => (
                    <option key={station.id} value={station.id}>
                      {stationShortLabel(slot.devices?.device_type?.name, index)} · #{station.station_number}
                      {station.id === slot.device_id ? " (Current)" : ""}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {previewEndClock && (
              <p className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-300">
                New slot: {slotDate} · {formatDbTimeRange(startClock, previewEndClock)}
              </p>
            )}
          </div>
        )}

        <DialogFooter className="flex gap-2 pt-2">
          <Button
            type="button"
            variant="ghost"
            disabled={saving}
            onClick={() => onOpenChange(false)}
            className="flex-1 border border-zinc-800 text-secondary-content hover:text-white"
          >
            Cancel
          </Button>
          <Button
            type="button"
            disabled={saving || !slotDate || !previewEndClock}
            onClick={() => void handleSave()}
            className="flex-1 bg-primary font-black text-black hover:bg-primary-hover"
          >
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Move Booking
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
