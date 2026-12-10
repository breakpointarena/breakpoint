"use client";

import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { BookingStatusBadge } from "./BookingStatusBadge";
import { PaymentStatusBadge } from "./PaymentStatusBadge";
import { CalendarDays, Clock3, MapPin, IndianRupee, Phone, UserRound, Eye, UserCheck, LogOut, UtensilsCrossed, ShoppingBag, CreditCard, Ban, Undo2, Loader2, Gamepad2, Play, MessageCircle } from "lucide-react";
import { formatCurrency } from "@/lib/currency";
import { arenaDate, formatClockTime12h } from "@/lib/utils/dates";
import { formatDbTime } from "@/lib/utils/timeSlots";
import { liveSessionEstimate } from "@/lib/bookings/liveSessionAmount";
import { canOpenCheckoutBilling } from "@/lib/bookings/checkoutGuard";
import { QuickExtendTill } from "./SessionTimeline";

interface BookingsGridProps {
  customerGroups: Array<{
    phone: string;
    customerName: string;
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
  onCheckoutBilling: (bookingId: string) => void;
  /** Opens the cancel confirmation. Omitted where cancelling is not offered. */
  onCancel?: (booking: any) => void;
  canCancel?: (booking: any) => boolean;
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
  onCheckoutBilling,
  onCancel,
  canCancel,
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
          const isFoodOnly = !deviceSlot && foodItems.length > 0;
          const hasDevice = !!deviceSlot;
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
          const canEditBilling =
            booking.status !== "cancelled" &&
            booking.payment_status !== "paid" &&
            booking.payment_status !== "refunded";

          const stationLabel = deviceSlot?.device_station_number
            ? /^\d+$/.test(String(deviceSlot.device_station_number).trim())
              ? `Station #${deviceSlot.device_station_number}`
              : String(deviceSlot.device_station_number).trim()
            : null;
          const showTotalSplit = foodAmount > 0 || accessoriesAmount > 0;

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
          const endLabel = isSession
            ? (booking.completed_at
              ? formatClockTime12h(booking.completed_at)
              : booking.walk_in_planned_end
                ? formatClockTime12h(booking.walk_in_planned_end)
                : defaultEndAt ? formatClockTime12h(defaultEndAt) : "Playing")
            : (booking.completed_at
              ? formatClockTime12h(booking.completed_at)
              : booking.status === "checked_in" && defaultEndAt
                ? formatClockTime12h(defaultEndAt)
                : formatDbTime(deviceSlot?.slot_end_time));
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
          const deviceLabel = deviceSlot?.device_type || booking.walk_in_device_type_name || (isFoodOnly ? "Food order" : "N/A");
          const playType = booking.shared_play_enabled ? "Shared" : "Classic Play";

          return (
            <Card
              key={booking.id}
              className="flex flex-col h-full overflow-hidden rounded-2xl border border-[#303136] bg-[#1a1a1d] shadow-[0_18px_45px_rgba(0,0,0,0.32)]"
            >
              <div className="px-5 pt-4 pb-3">
                <div className="flex items-start justify-between gap-3">
                  <Link
                    href={`/admin/bookings/${booking.id}`}
                    className="text-[15px] font-black tracking-tight text-[#ffc400] hover:text-[#ffdc66] hover:underline"
                    aria-label={`View booking ${booking.booking_number} details`}
                  >
                    {booking.booking_number}
                  </Link>
                  <BookingStatusBadge status={booking.status} size="sm" />
                </div>

                <div className="mt-3 flex items-center gap-3 rounded-xl border border-[#303136] bg-[#202023] px-4 py-3.5">
                  <div className="grid h-12 w-12 shrink-0 place-items-center rounded-lg bg-[#343438] text-[#e5e5e7]">
                    {isFoodOnly ? <UtensilsCrossed className="h-6 w-6" /> : <UserRound className="h-7 w-7" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <h3 className="truncate text-[18px] font-black text-white">{group.customerName}</h3>
                    <p className="mt-0.5 text-sm font-medium text-[#a1a1aa]">{group.phone}</p>
                  </div>
                  <div className="flex shrink-0 gap-2">
                    <a href={`tel:${group.phone}`} className="grid h-10 w-10 place-items-center rounded-xl border border-[#3a3a40] bg-[#29292d] text-[#d4d4d8] transition-colors hover:border-[#5a5a62] hover:text-white" aria-label={`Call ${group.customerName}`}>
                      <Phone className="h-5 w-5" />
                    </a>
                    <a href={`https://wa.me/${group.phone.replace(/\D/g, "")}`} target="_blank" rel="noreferrer" className="grid h-10 w-10 place-items-center rounded-xl border border-[#245a48] bg-[#173b36] text-[#20c77a] transition-colors hover:bg-[#1e4b43]" aria-label={`WhatsApp ${group.customerName}`}>
                      <MessageCircle className="h-5 w-5" />
                    </a>
                  </div>
                </div>
              </div>

              <div className="mx-5 space-y-2.5 flex-1">
                {!isFoodOnly && (
                  <div className="flex items-center gap-3 rounded-xl border border-[#303136] bg-[#202023] px-4 py-3">
                    <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#3a321f] text-[#ffc400]">
                      <MapPin className="h-5 w-5" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs text-[#a1a1aa]">Device</p>
                      <p className="truncate text-[15px] font-black text-white">{deviceLabel}</p>
                      {stationLabel && <p className="truncate text-xs text-[#a1a1aa]">{stationLabel}</p>}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2.5">
                  <div className="flex items-center gap-3 rounded-xl border border-[#303136] bg-[#202023] px-4 py-3">
                    <CalendarDays className="h-6 w-6 shrink-0 text-[#b8860b]" />
                    <div className="min-w-0">
                      <p className="text-xs text-[#a1a1aa]">Date</p>
                      <p className="text-[15px] font-black text-white">{dateLabel}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3 rounded-xl border border-[#303136] bg-[#202023] px-4 py-3">
                    <Clock3 className="h-6 w-6 shrink-0 text-[#b8860b]" />
                    <div className="min-w-0">
                      <p className="text-xs text-[#a1a1aa]">Play Duration</p>
                      <p className="text-[15px] font-black text-white">{durationLabel}</p>
                    </div>
                  </div>
                </div>

                {!isFoodOnly && (
                  <div className="grid grid-cols-1 gap-2.5">
                    <div className="flex items-center gap-3 rounded-xl border border-[#303136] bg-[#202023] px-4 py-3">
                      <Gamepad2 className="h-6 w-6 shrink-0 text-[#b8860b]" />
                      <div className="min-w-0">
                        <p className="text-xs text-[#a1a1aa]">Play Type</p>
                        <p className="truncate text-[15px] font-black text-white">{playType}</p>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2.5">
                      <div className="flex min-w-0 items-center gap-2 rounded-xl border border-[#303136] bg-[#202023] px-3 py-3">
                        <Play className="h-4 w-4 shrink-0 fill-[#20c77a] text-[#20c77a]" />
                        <div className="min-w-0">
                          <p className="text-[11px] text-[#a1a1aa]">Start</p>
                          <p className="whitespace-nowrap text-[12px] font-black text-[#20c77a]">{startLabel}</p>
                        </div>
                      </div>
                      <div className="flex min-w-0 items-center gap-2 rounded-xl border border-[#303136] bg-[#202023] px-3 py-3">
                        <LogOut className="h-4 w-4 shrink-0 text-[#ff8a8a]" />
                        <div className="min-w-0">
                          <p className="text-[11px] text-[#a1a1aa]">Finish</p>
                        {booking.status === "checked_in" && !booking.completed_at && booking.id && booking.checked_in_at && onPlannedEndSaved ? (
                          <div className="mt-1">
                            <QuickExtendTill
                              bookingId={booking.id}
                              checkedInAt={booking.checked_in_at}
                              plannedEndAt={booking.walk_in_planned_end || null}
                              billedOnActualTime={booking.billed_on_actual_time === true}
                              onSaved={onPlannedEndSaved}
                              layout="stacked"
                            />
                          </div>
                        ) : (
                          <p className="whitespace-nowrap text-[12px] font-black text-[#ff5252]">{endLabel}</p>
                        )}
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                <div className="mt-1 overflow-hidden rounded-xl border border-[#5a4824] bg-[#40351f]">
                  <div className="flex items-center gap-3 px-4 py-3">
                    <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#5a4824] text-[#ffc400]">
                      <IndianRupee className="h-6 w-6" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs text-[#bfb49a]">Total Amount</p>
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
                  <div className="grid grid-cols-3 border-t border-[#624f26] bg-[#3a321f]/80 py-2.5 text-sm">
                    <div className="flex items-center justify-center gap-2 border-r border-[#68572d] text-white">
                      <Gamepad2 className="h-4 w-4 text-[#d4d4d8]" />
                      <span>₹{formatCurrency(netDeviceAmount)}</span>
                    </div>
                    <div className="flex items-center justify-center gap-2 border-r border-[#68572d] text-white">
                      <UtensilsCrossed className="h-4 w-4 text-[#ffc400]" />
                      <span>₹{formatCurrency(foodAmount)}</span>
                    </div>
                    <div className="flex items-center justify-center gap-2 text-white">
                      <ShoppingBag className="h-4 w-4 text-violet-400" />
                      <span>₹{formatCurrency(accessoriesAmount)}</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Actions */}
              <div className="p-3 bg-[var(--background)]/50 border-t border-[#27272a]/50 flex items-center justify-between gap-2">
                <div className="flex gap-1">
                  {/* Only show check-in/check-out for bookings with device slots */}
                  {(awaitingCheckIn || (!isFoodOnly && !isSession && booking.status === "confirmed")) && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => onCheckIn(booking.id, booking.booking_number, booking)}
                      disabled={isPending || busyBookingAction?.bookingId === booking.id}
                      className="h-8 w-8 p-0 text-green-400 hover:text-green-300 hover:bg-green-500/10 rounded-lg"
                      title="Check In"
                    >
                      {busyBookingAction?.bookingId === booking.id && busyBookingAction?.action === "check_in"
                        ? <Loader2 className="h-4 w-4 animate-spin" />
                        : <UserCheck className="h-4 w-4" />}
                    </Button>
                  )}
                  {onMarkRefunded && needsRefund?.(booking) && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => onMarkRefunded(booking)}
                      disabled={isPending || busyBookingAction?.bookingId === booking.id}
                      className="h-8 w-8 p-0 text-amber-400 hover:text-amber-300 hover:bg-amber-500/10 rounded-lg"
                      title="Mark as refunded"
                    >
                      <Undo2 className="h-4 w-4" />
                    </Button>
                  )}
                  {onCancel && canCancel?.(booking) && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => onCancel(booking)}
                      disabled={isPending || busyBookingAction?.bookingId === booking.id}
                      className="h-8 w-8 p-0 text-red-400 hover:text-red-300 hover:bg-red-500/10 rounded-lg"
                      title="Cancel Booking"
                    >
                      <Ban className="h-4 w-4" />
                    </Button>
                  )}
                  {(isPlaying || (!isFoodOnly && !isSession && booking.status === "checked_in")) && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => onCheckOut(booking.id, booking.booking_number, booking)}
                      disabled={isPending || busyBookingAction?.bookingId === booking.id}
                      className="h-8 w-8 p-0 text-blue-400 hover:text-blue-300 hover:bg-blue-500/10 rounded-lg"
                      title="Check Out"
                    >
                      {busyBookingAction?.bookingId === booking.id && busyBookingAction?.action === "check_out"
                        ? <Loader2 className="h-4 w-4 animate-spin" />
                        : <LogOut className="h-4 w-4" />}
                    </Button>
                  )}
                  {/* Keep billing edits available after checkout while money is
                      still owed. Cancelled and fully settled bookings are closed. */}
                  {canEditBilling &&
                    (foodEnabled || accessoriesEnabled) &&
                    (isFoodOnly || booking.status === "confirmed" || booking.status === "checked_in" || booking.status === "completed") && (
                    <>
                      {accessoriesEnabled && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => onAddAccessory(booking)}
                          className="h-8 w-8 p-0 text-violet-400 hover:text-violet-300 hover:bg-violet-500/10 rounded-lg"
                          title="Add Accessories"
                        >
                          <ShoppingBag className="h-4 w-4" />
                        </Button>
                      )}
                      {foodEnabled && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => onAddFood(booking)}
                          className="h-8 w-8 p-0 text-primary hover:text-primary-hover hover:bg-primary/10 rounded-lg"
                          title="Add Food"
                        >
                          <UtensilsCrossed className="h-4 w-4" />
                        </Button>
                      )}
                    </>
                  )}
                  {/* Billing stays reachable while money is owed, whatever the status.
                      A walk-in session is only priced at checkout, which moves it to
                      `completed` - so gating this on the live statuses alone hid the
                      one button that could collect the bill just calculated. */}
                  {(isFoodOnly ||
                    booking.status === "confirmed" ||
                    booking.status === "checked_in" ||
                    Number(booking.balance_due || 0) > 0.01) && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={!canOpenCheckoutBilling(booking) || busyBookingAction?.bookingId === booking.id}
                      onClick={() => onCheckoutBilling(booking.id)}
                      className="h-8 w-8 p-0 text-amber-400 hover:text-amber-300 hover:bg-amber-500/10 rounded-lg disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-amber-400"
                      title={canOpenCheckoutBilling(booking) ? "Checkout & Billing" : "Check out first before billing"}
                    >
                      {busyBookingAction?.bookingId === booking.id && busyBookingAction?.action === "billing"
                        ? <Loader2 className="h-4 w-4 animate-spin" />
                        : <CreditCard className="h-4 w-4" />}
                    </Button>
                  )}
                </div>
                <Button
                  size="sm"
                  onClick={() => onBookingClick(booking)}
                  className="h-8 px-3 bg-[var(--surface)] hover:bg-primary/10 border border-[#27272a] hover:border-primary/50 text-white hover:text-primary text-xs font-black uppercase rounded-lg transition-all"
                >
                  <Eye className="h-3.5 w-3.5 mr-1" />
                  View
                </Button>
              </div>
            </Card>
          );
        });
      })}
    </div>
  );
}
