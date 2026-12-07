"use client";

import { useMemo, useState } from "react";
import { Loader2, Pencil } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { TimeOfDayField } from "@/components/ui/time-of-day-field";
import {
  setOnlineBookingExpectedFinish,
  setWalkInPlannedEnd,
} from "@/app/(admin)/admin/bookings/actions";
import { resolvePlannedSession } from "@/lib/bookings/walkInSession";
import { arenaClockTime, formatClockTime12h } from "@/lib/utils/dates";
import { formatDbTime } from "@/lib/utils/timeSlots";

interface EditPlannedEndPopoverProps {
  bookingId: string;
  plannedEndAt?: string | null;
  slotEndTime?: string | null;
  billedOnActualTime?: boolean | null;
  onSaved: () => void | Promise<void>;
}

export function EditPlannedEndPopover({
  bookingId,
  plannedEndAt,
  slotEndTime,
  billedOnActualTime = true,
  onSaved,
}: EditPlannedEndPopoverProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);

  const isSession = billedOnActualTime === true;
  const initialClock = useMemo(() => {
    if (plannedEndAt) {
      return arenaClockTime(new Date(plannedEndAt)).slice(0, 5);
    }
    return !isSession && slotEndTime ? slotEndTime.slice(0, 5) : "";
  }, [plannedEndAt, isSession, slotEndTime]);

  const draftCheck = useMemo(
    () => (draft ? resolvePlannedSession(null, draft) : null),
    [draft]
  );

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (nextOpen) {
      setDraft(initialClock);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const result = isSession
        ? await setWalkInPlannedEnd(
            bookingId,
            draftCheck?.ok ? draftCheck.session.end.clock : null
          )
        : await setOnlineBookingExpectedFinish(
            bookingId,
            draftCheck?.ok ? draftCheck.session.end.clock : draft
          );

      if (!result.success) {
        toast.error("Could not update expected end time", { description: result.error });
        return;
      }

      toast.success(
        draft
          ? `Held until ${formatClockTime12h(result.heldUntil!)}`
          : "Finish time removed - held until checkout"
      );
      setOpen(false);
      await onSaved();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          onClick={(e) => e.stopPropagation()}
          title={plannedEndAt ? "Edit expected end time" : "Set expected end time"}
          className="inline-flex items-center gap-1 text-left text-blue-300/80 hover:text-blue-200 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary rounded"
        >
          {plannedEndAt ? (
            <>
              <span>Till: {formatClockTime12h(plannedEndAt)}</span>
              <Pencil className="h-3 w-3 opacity-75" />
            </>
          ) : (
            <>
              <span className="text-blue-300/60">+ Set Till</span>
              <Pencil className="h-2.5 w-2.5 opacity-60" />
            </>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        onClick={(e) => e.stopPropagation()}
        className="w-72 bg-[var(--surface)] border-[#3f3f46] text-white p-4 shadow-2xl space-y-3"
      >
        <div className="flex items-center justify-between">
          <p className="text-xs font-black uppercase tracking-wider text-blue-300">
            Expected finish
          </p>
          {plannedEndAt && (
            <span className="text-[11px] text-secondary-content">
              Now: {formatClockTime12h(plannedEndAt)}
            </span>
          )}
        </div>

        <TimeOfDayField
          key={open ? initialClock || "blank" : "closed"}
          name="inlinePlannedEnd"
          label="Expected finish"
          defaultValue={draft}
          onChange={setDraft}
        />

        {!draft && isSession ? (
          <p className="text-[11px] leading-relaxed text-secondary-content">
            Save blank to remove the expected end time and hold until checkout.
          </p>
        ) : draftCheck?.ok ? (
          <p className="text-[11px] font-bold text-emerald-400">
            Held until {formatDbTime(draftCheck.session.end.clock)}
          </p>
        ) : (
          <p className="text-[11px] font-bold text-amber-400">
            {draftCheck?.error || "Choose a valid finish time."}
          </p>
        )}

        <div className="flex gap-2 pt-1">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => setOpen(false)}
            disabled={saving}
            className="flex-1 border border-[#3f3f46] text-xs font-bold text-secondary-content hover:text-white h-8"
          >
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => void handleSave()}
            disabled={
              saving ||
              (!draft && !isSession) ||
              (!!draft && !draftCheck?.ok)
            }
            className="flex-1 bg-primary hover:bg-primary-hover text-black text-xs font-black uppercase h-8 disabled:opacity-50"
          >
            {saving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : draft ? (
              "Save"
            ) : (
              "Clear"
            )}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
