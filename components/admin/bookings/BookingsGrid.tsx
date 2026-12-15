"use client";

import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import Link from "next/link";
import { BookingStatusBadge } from "./BookingStatusBadge";
import { PaymentStatusBadge } from "./PaymentStatusBadge";
import { CalendarClock, CalendarDays, Clock3, Gamepad2, IndianRupee, Loader2, LogOut, MoreVertical, Phone, ShoppingBag, UtensilsCrossed, UserCheck, Eye, CreditCard, Ban, Undo2, Trash2 } from "lucide-react";
import { canRescheduleAdvanceBooking } from "./RescheduleBookingDialog";
import { formatCurrency } from "@/lib/currency";
import { arenaDate, formatClockTime12h } from "@/lib/utils/dates";
import { formatDbTime } from "@/lib/utils/timeSlots";
import { liveSessionEstimate } from "@/lib/bookings/liveSessionAmount";
import { canOpenCheckoutBilling } from "@/lib/bookings/checkoutGuard";
import { QuickExtendTill } from "./SessionTimeline";
import { resolveBookingPlayMode } from "@/lib/bookings/sharedPlay";

function WhatsAppIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="h-5 w-5">
      <path
        d="M20.2 11.7a8.2 8.2 0 0 1-12 7.1L3.5 20l1.2-4.5a8.2 8.2 0 1 1 15.5-3.8Z"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
      <path
        d="M8.1 7.8c-.3.2-.7.8-.7 1.3 0 .6.4 1.3.7 1.8.9 1.3 2.1 2.5 3.5 3.3.5.3 1.2.6 1.8.6.5 0 1.1-.5 1.3-.8l.5-.8-1.9-1-.7.7c-.6-.3-1.1-.7-1.6-1.1-.5-.5-.9-1-1.2-1.6l.7-.7-.9-1.9-.8.2Z"
        fill="currentColor"
      />
    </svg>
  );
}

interface BookingsGridProps {
  customerGroups: Array<{
    phone: string;
    customerName: string;
    customerPhotoUrl?: string | null;
    bookings: any[];
    count: number;
    totalAmount: number;
    totalDevice: number;
    totalFood: number;
    totalAccessories: number;
    hasBackToBack: boolean;
    earliestBooking: any;
  }>;
  onBookingClick: (booking: any) => void;
  onCheckIn: (bookingId: string, bookingNumber: string, booking: any) => void;
  onCheckOut: (bookingId: string, bookingNumber: string, booking: any) => void;
  onAddFood: (booking: any) => void;
  onAddAccessory: (booking: any) => void;
  foodEnabled?: boolean;
  accessoriesEnabled?: boolean;
  onPlannedEndSaved?: () => void | Promise<void>;
  onReschedule?: (booking: any) => void;
  onCheckoutBilling: (bookingId: string) => void;
  /** Opens the cancel confirmation. Omitted where cancelling is not offered. */
  onCancel?: (booking: any) => void;
  canCancel?: (booking: any) => boolean;
  /** Opens the admin delete confirmation. */
  onDelete?: (booking: any) => void;
  canDelete?: (booking: any) => boolean;
  /** Records that a cancelled booking's money has been handed back. */
  onMarkRefunded?: (booking: any) => void;
  needsRefund?: (booking: any) => boolean;
  isPending: boolean;
  busyBookingAction?: { bookingId: string; action: "check_in" | "check_out" | "billing" } | null;
  liveNow: number;
}

export function BookingsGrid({
  customerGroups,
  onBookingClick,
  onCheckIn,
  onCheckOut,
  onAddFood,
  onAddAccessory,
  foodEnabled = true,
  accessoriesEnabled = true,
  onPlannedEndSaved,
  onReschedule,
  onCheckoutBilling,
  onCancel,
  canCancel,
  onDelete,
  canDelete,
  onMarkRefunded,
  needsRefund,
  isPending,
  busyBookingAction,
  liveNow
}: BookingsGridProps) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-4">
      {customerGroups.flatMap((group) => {
        return group.bookings.map((booking) => {
          const deviceSlot = booking.booking_device_slots?.[0];
          const foodItems = booking.booking_food_items || [];
          const hasDeviceSubtotal = Number(booking.device_subtotal || 0) > 0;
          const isFoodOnly = !deviceSlot && !hasDeviceSubtotal && !booking.walk_in_device_type_name && foodItems.length > 0;
          const hasDevice = !!deviceSlot || hasDeviceSubtotal;
          // An open-ended walk-in: no station until check-in, no price until checkout.
          const isSession = booking.billed_on_actual_time === true;
          const awaitingCheckIn = isSession && booking.status === "confirmed";
          const isPlaying = isSession && booking.status === "checked_in";
          const liveEstimate = liveSessionEstimate(booking, new Date(liveNow));
          const displayedAmount = liveEstimate?.totalAmount ?? Number(booking.total_amount || 0);
          const gameDiscounts =
            Number(booking.subscription_discount || 0) +
            Number(booking.promo_discount || 0) +
            Number(booking.happy_hour_discount || 0) +
            Number(booking.hour_pass_discount || 0);
          const netDeviceAmount = Math.max(
            0,
            (liveEstimate?.deviceSubtotal ?? Number(booking.device_subtotal || 0)) - gameDiscounts
          );
          const foodAmount = Number(booking.food_subtotal || 0);
          const accessoriesAmount = Number(booking.accessories_subtotal || 0);
          const canAddItems =
            booking.status !== "cancelled" &&
            (booking.payment_status !== "paid" || ["checked_in", "completed"].includes(booking.status)) &&
            booking.payment_status !== "refunded";

          const stationLabel = deviceSlot?.device_station_number
            ? /^\d+$/.test(String(deviceSlot.device_station_number).trim())
              ? `Station #${deviceSlot.device_station_number}`
              : String(deviceSlot.device_station_number).trim()
            : null;
          const stationNumberMatch = String(deviceSlot?.device_station_number || "").match(/(?:^|\D)(\d+)\s*$/);
          const stationNumber = stationNumberMatch ? Number(stationNumberMatch[1]) : null;
          const stationBadgeLabel = stationNumber !== null ? `#${stationNumber}` : null;
          const dateLabel = booking.checked_in_at
            ? new Date(`${arenaDate(new Date(booking.checked_in_at))}T12:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" })
            : deviceSlot?.slot_date
              ? new Date(`${deviceSlot.slot_date}T12:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" })
              : new Date(booking.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
          const startLabel = isSession
            ? (booking.checked_in_at ? formatClockTime12h(booking.checked_in_at) : "Not started")
            : (booking.checked_in_at
              ? formatClockTime12h(booking.checked_in_at)
              : formatDbTime(deviceSlot?.slot_start_time));
          const defaultEndAt = booking.checked_in_at
            ? new Date(new Date(booking.checked_in_at).getTime() + 60 * 60 * 1000)
            : null;
          const endLabel = booking.completed_at
            ? formatClockTime12h(booking.completed_at)
            : booking.walk_in_planned_end
              ? formatClockTime12h(booking.walk_in_planned_end)
              : isSession
                ? (defaultEndAt ? formatClockTime12h(defaultEndAt) : "Playing")
                : deviceSlot?.slot_end_time
                  ? formatDbTime(deviceSlot.slot_end_time)
                  : defaultEndAt
                    ? formatClockTime12h(defaultEndAt)
                    : "Playing";
          const durationLabel = isSession && booking.checked_in_at
            ? (() => {
                const end = booking.completed_at ? new Date(booking.completed_at).getTime() : liveNow;
                const minutes = Math.max(1, Math.ceil((end - new Date(booking.checked_in_at).getTime()) / 60000));
                const hours = Math.floor(minutes / 60);
                const mins = minutes % 60;
                return hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
              })()
            : !isSession && booking.checked_in_at
              ? (() => {
                  const end = booking.completed_at
                    ? new Date(booking.completed_at).getTime()
                    : liveNow;
                  const minutes = Math.max(1, Math.ceil((end - new Date(booking.checked_in_at).getTime()) / 60000));
                  const hours = Math.floor(minutes / 60);
                  const mins = minutes % 60;
                  return hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
                })()
            : deviceSlot?.duration_hours
              ? `${Number(deviceSlot.duration_hours)}h`
              : "N/A";
          const deviceLabel = deviceSlot?.device_type || booking.walk_in_device_type_name || (isFoodOnly ? "Food order" : "Table session");
          const resolvedPlayMode = resolveBookingPlayMode(booking);
          const playType =
            resolvedPlayMode === "loser_pays"
              ? "Loser Pays"
              : resolvedPlayMode === "shared"
                ? "Shared"
                : "Classic Play";
          const playerCount = Number(deviceSlot?.player_count || booking.walk_in_player_count || 1);
          const showCheckIn = awaitingCheckIn || (!isFoodOnly && !isSession && booking.status === "confirmed");
          const showCheckOut = isPlaying || (!isFoodOnly && !isSession && booking.status === "checked_in");
          const showReschedule = Boolean(onReschedule && canRescheduleAdvanceBooking(booking));
          const showRefund = Boolean(onMarkRefunded && needsRefund?.(booking));
          const showCancel = Boolean(onCancel && canCancel?.(booking));
          const showDelete = Boolean(onDelete && canDelete?.(booking));
          const showAddOns = canAddItems &&
            (foodEnabled || accessoriesEnabled) &&
            (isFoodOnly || booking.status === "confirmed" || booking.status === "checked_in" || booking.status === "completed");
          const showBilling = isFoodOnly || booking.status === "confirmed" || booking.status === "checked_in" || Number(booking.balance_due || 0) > 0.01;
          const showDirectBilling = showBilling && canOpenCheckoutBilling(booking) && Number(booking.balance_due || 0) > 0.01;
          const hasMoreActions = true;

          return (
            <Card
              key={booking.id}
              onClick={(event) => {
                const target = event.target;
                if (target instanceof Element && target.closest("a, button, input, select, textarea, [role='menu'], [role='menuitem']")) return;
                onBookingClick(booking);
              }}
              className="flex h-full cursor-pointer select-none flex-col overflow-hidden rounded-2xl border border-[#303136] bg-[#191a1f] shadow-[0_14px_34px_rgba(0,0,0,0.28)] transition-colors hover:border-[#555862]"
            >
              <div className="space-y-3.5 p-4">
                <div className="flex items-center justify-between gap-3">
                  <Link
                    href={`/admin/bookings/${booking.id}`}
                    className="truncate cursor-pointer select-none text-sm font-black tracking-tight text-slate-100 hover:text-[#ffdc66] hover:underline"
                    aria-label={`View booking ${booking.booking_number} details`}
                  >
                    {booking.booking_number}
                  </Link>
                  <BookingStatusBadge status={booking.status} size="sm" />
                </div>

                <div className="flex items-center gap-3">
                  <div className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-full bg-sky-600 text-lg font-bold text-white">
                    {isFoodOnly ? (
                      <UtensilsCrossed className="h-5 w-5" />
                    ) : (booking.customer?.photo_url || group.customerPhotoUrl) ? (
                      <img
                        src={booking.customer?.photo_url || group.customerPhotoUrl}
                        alt={group.customerName || "Customer"}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      (group.customerName || "C").charAt(0).toUpperCase()
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <h3 className="truncate text-sm font-bold leading-tight text-white">{group.customerName}</h3>
                    <p className="mt-0.5 truncate text-xs text-slate-400">{group.phone}</p>
                  </div>
                  <div className="flex shrink-0 gap-1.5">
                    <a href={`tel:${group.phone}`} className="grid h-9 w-9 place-items-center rounded-lg border border-[#44464f] bg-[#1d1e24] text-slate-300 transition-colors hover:border-slate-500 hover:text-white" aria-label={`Call ${group.customerName}`}>
                      <Phone className="h-4 w-4" />
                    </a>
                    <a href={`https://wa.me/${group.phone.replace(/\D/g, "")}`} target="_blank" rel="noreferrer" className="grid h-9 w-9 place-items-center rounded-lg border border-[#245a48] bg-[#102b28] text-[#20c77a] transition-colors hover:bg-[#143a33]" aria-label={`WhatsApp ${group.customerName}`}>
                      <WhatsAppIcon />
                    </a>
                  </div>
                </div>
              </div>

              <div className="mx-4 flex-1 space-y-3">
                {!isFoodOnly && (
                  <div className="flex items-start gap-2.5">
                    <Gamepad2 className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                    <div className="min-w-0">
                      <div className="flex min-w-0 items-center gap-2">
                        <p className="truncate text-sm font-semibold text-slate-100">{deviceLabel}</p>
                        {stationBadgeLabel && (
                          <span className="shrink-0 text-base font-black leading-none text-amber-400">
                            {stationBadgeLabel}
                          </span>
                        )}
                      </div>
                      <p className="truncate text-xs text-slate-400">
                        {[stationNumber ? null : stationLabel, playType, `${playerCount} ${playerCount === 1 ? "player" : "players"}`].filter(Boolean).join(" · ")}
                      </p>
                    </div>
                  </div>
                )}

                {!isFoodOnly && (
                  <div className="flex items-start gap-2.5">
                    <Clock3 className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-slate-200">{dateLabel} · {startLabel} – {endLabel}</p>
                      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
                        <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${booking.status === "checked_in" ? "bg-amber-500/15 text-amber-300" : "bg-slate-700/60 text-slate-300"}`}>
                          {booking.status === "checked_in" && !booking.completed_at ? `${durationLabel} elapsed` : `${durationLabel}${booking.status === "confirmed" ? " booked" : ""}`}
                        </span>
                        {booking.status === "checked_in" && !booking.completed_at && booking.id && booking.checked_in_at && onPlannedEndSaved && (
                          <QuickExtendTill
                            bookingId={booking.id}
                            checkedInAt={booking.checked_in_at}
                            plannedEndAt={booking.walk_in_planned_end || null}
                            billedOnActualTime={booking.billed_on_actual_time === true}
                            onSaved={onPlannedEndSaved}
                            showFinishTime={false}
                            layout="stacked"
                          />
                        )}
                      </div>
                    </div>
                  </div>
                )}
                {isFoodOnly && (
                  <div className="flex items-center gap-2.5 text-sm text-slate-300">
                    <CalendarDays className="h-4 w-4 shrink-0 text-slate-400" />
                    <span>{dateLabel} · {durationLabel}</span>
                  </div>
                )}

                <div className="mb-3 overflow-hidden rounded-xl border border-[#4e442f] bg-[#30291e] shadow-[inset_0_1px_0_rgba(255,255,255,0.025)]">
                  <div className="flex items-center justify-between gap-3 px-3 py-2.5">
                    <div className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[#46391e] text-[#ffc400]">
                      <IndianRupee className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-amber-100/80">Total</p>
                      <p className="text-[22px] font-black leading-tight text-[#ffc400]">₹{formatCurrency(displayedAmount)}</p>
                    </div>
                    <PaymentStatusBadge
                      status={booking.payment_status || "pending"}
                      bookingStatus={booking.status}
                      size="sm"
                      amountPaid={booking.amount_paid}
                      balanceDue={liveEstimate
                        ? Math.max(0, displayedAmount - Number(booking.amount_paid || 0))
                        : booking.balance_due}
                    />
                  </div>
                  <div className="grid grid-cols-3 border-t border-[#6b542a]/70 bg-[#2b2419] py-2.5 text-xs">
                    <div className="flex flex-col items-center justify-center gap-1 border-r border-[#574820] px-1 text-white">
                      <span className="text-[10px] font-medium text-amber-50/75">Table</span>
                      <Gamepad2 className="h-4 w-4 text-[#d4d4d8]" />
                      <span className="text-xs font-semibold">₹{formatCurrency(netDeviceAmount)}</span>
                    </div>
                    <div className="flex flex-col items-center justify-center gap-1 border-r border-[#574820] px-1 text-white">
                      <span className="text-[10px] font-medium text-amber-50/75">Food</span>
                      <UtensilsCrossed className="h-4 w-4 text-[#ffc400]" />
                      <span className="text-xs font-semibold">₹{formatCurrency(foodAmount)}</span>
                    </div>
                    <div className="flex flex-col items-center justify-center gap-1 px-1 text-white">
                      <span className="text-[10px] font-medium text-amber-50/75">Accessories</span>
                      <ShoppingBag className="h-4 w-4 text-violet-400" />
                      <span className="text-xs font-semibold">₹{formatCurrency(accessoriesAmount)}</span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="mt-auto flex items-center gap-2 border-t border-[#303136] px-4 py-3">
                {showAddOns && foodEnabled && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => onAddFood(booking)}
                    className="h-9 flex-1 rounded-full border-[#555862] bg-transparent text-xs font-semibold text-slate-200 hover:border-slate-300 hover:bg-white/5 hover:text-white"
                  >
                    <UtensilsCrossed className="mr-1.5 h-4 w-4 text-primary" />
                    Add food
                  </Button>
                )}
                {showCheckOut && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => onCheckOut(booking.id, booking.booking_number, booking)}
                    disabled={isPending || busyBookingAction?.bookingId === booking.id}
                    className="h-9 flex-1 rounded-full border-[#555862] bg-transparent text-xs font-semibold text-slate-200 hover:border-blue-400 hover:bg-blue-500/10 hover:text-white"
                  >
                    {busyBookingAction?.bookingId === booking.id && busyBookingAction?.action === "check_out"
                      ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                      : <LogOut className="mr-1.5 h-4 w-4" />}
                    Check out
                  </Button>
                )}
                {showCheckIn && (
                  <Button
                    size="sm"
                    onClick={() => onCheckIn(booking.id, booking.booking_number, booking)}
                    disabled={isPending || busyBookingAction?.bookingId === booking.id}
                    className="h-9 flex-1 rounded-full bg-emerald-600 text-xs font-semibold text-white hover:bg-emerald-500"
                  >
                    {busyBookingAction?.bookingId === booking.id && busyBookingAction?.action === "check_in"
                      ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                      : <UserCheck className="mr-1.5 h-4 w-4" />}
                    Check in
                  </Button>
                )}
                {showDirectBilling && (
                  <Button
                    size="sm"
                    onClick={() => onCheckoutBilling(booking.id)}
                    disabled={busyBookingAction?.bookingId === booking.id}
                    className="h-9 flex-1 rounded-full border border-emerald-500/40 bg-emerald-500/10 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20 hover:text-emerald-200"
                  >
                    {busyBookingAction?.bookingId === booking.id && busyBookingAction?.action === "billing"
                      ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                      : <CreditCard className="mr-1.5 h-4 w-4" />}
                    Collect payment
                  </Button>
                )}
                {hasMoreActions && (
                  <DropdownMenu modal={false}>
                    <DropdownMenuTrigger asChild>
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label={`More actions for ${booking.booking_number}`}
                        className="h-9 w-9 shrink-0 rounded-full text-slate-300 hover:bg-white/10 hover:text-white"
                      >
                        <MoreVertical className="h-4 w-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                      align="end"
                      onClick={(event) => event.stopPropagation()}
                      className="w-52 border-[#363840] bg-[#202126] text-slate-100"
                    >
                      <DropdownMenuItem onSelect={() => onBookingClick(booking)}>
                        <Eye className="mr-2 h-4 w-4" /> View details
                      </DropdownMenuItem>
                      {showReschedule && (
                        <DropdownMenuItem onSelect={() => onReschedule?.(booking)}>
                          <CalendarClock className="mr-2 h-4 w-4 text-primary" /> Reschedule time
                        </DropdownMenuItem>
                      )}
                      {(showAddOns && (accessoriesEnabled || foodEnabled) || showBilling && !showDirectBilling) && (
                        <DropdownMenuSeparator className="bg-[#363840]" />
                      )}
                      {showAddOns && accessoriesEnabled && (
                        <DropdownMenuItem onSelect={() => onAddAccessory(booking)}>
                          <ShoppingBag className="mr-2 h-4 w-4 text-violet-400" /> Add accessories
                        </DropdownMenuItem>
                      )}
                      {showAddOns && showBilling && !showDirectBilling && <DropdownMenuSeparator className="bg-[#363840]" />}
                      {showBilling && !showDirectBilling && (
                        <DropdownMenuItem
                          disabled={!canOpenCheckoutBilling(booking) || busyBookingAction?.bookingId === booking.id}
                          onSelect={() => onCheckoutBilling(booking.id)}
                        >
                          <CreditCard className="mr-2 h-4 w-4 text-amber-400" /> Checkout &amp; billing
                        </DropdownMenuItem>
                      )}
                      {(showRefund || showCancel || showDelete) && (showAddOns || showBilling) && <DropdownMenuSeparator className="bg-[#363840]" />}
                      {showRefund && (
                        <DropdownMenuItem onSelect={() => onMarkRefunded?.(booking)}>
                          <Undo2 className="mr-2 h-4 w-4 text-amber-400" /> Mark as refunded
                        </DropdownMenuItem>
                      )}
                      {showCancel && (
                        <DropdownMenuItem onSelect={() => onCancel?.(booking)}>
                          <Ban className="mr-2 h-4 w-4 text-red-400" /> Cancel booking
                        </DropdownMenuItem>
                      )}
                      {showDelete && (
                        <DropdownMenuItem
                          onSelect={() => onDelete?.(booking)}
                          className="text-red-400 focus:bg-red-500/10 focus:text-red-300"
                        >
                          <Trash2 className="mr-2 h-4 w-4" /> Delete booking
                        </DropdownMenuItem>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </div>
            </Card>
          );
        });
      })}
    </div>
  );
}
