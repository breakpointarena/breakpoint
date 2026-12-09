"use client";

import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { BookingTimingCell, SessionSummaryLine } from "./SessionTimeline";
import { BookingStatusBadge } from "./BookingStatusBadge";
import { AttentionBadges } from "./AttentionBadges";
import { BookingTotalSplit } from "./BookingTotalSplit";
import { PaymentStatusBadge } from "./PaymentStatusBadge";
import { Calendar, Clock, MapPin, IndianRupee, Phone, User, Eye, UserCheck, LogOut, UtensilsCrossed, ShoppingBag, CreditCard, Link2, Ban, Undo2, Loader2 } from "lucide-react";
import { formatCurrency } from "@/lib/currency";
import { arenaDate, formatClockTime12h } from "@/lib/utils/dates";
import { liveSessionEstimate } from "@/lib/bookings/liveSessionAmount";
import { canOpenCheckoutBilling } from "@/lib/bookings/checkoutGuard";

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
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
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
          const showTopSessionBanner = awaitingCheckIn || isPlaying;

          return (
            <Card
              key={booking.id}
              className="flex flex-col h-full bg-[var(--surface)] border-[#27272a] hover:border-primary/40 transition-all overflow-hidden group hover:shadow-[0_0_20px_rgba(255,193,7,0.1)]"
            >
              {/* Header - Booking ID & Status */}
              <div className="p-4 bg-gradient-to-br from-[var(--background)] to-[var(--surface)] border-b border-[#27272a]/50">
                <div className="flex items-center justify-between mb-2.5">
                  <Link
                    href={`/admin/bookings/${booking.id}`}
                    className="text-xs font-mono text-primary/70 hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
                    aria-label={`View booking ${booking.booking_number} details`}
                  >
                    {booking.booking_number}
                  </Link>
                  <BookingStatusBadge status={booking.status} size="sm" />
                </div>

                {/* Customer Name - Big */}
                <h3 className="text-lg font-black text-white mb-0.5 truncate group-hover:text-primary transition-colors">
                  {group.customerName}
                </h3>
                <p className="text-xs text-muted-content font-mono">{group.phone}</p>

                <AttentionBadges booking={booking} compact className="mt-2" />
              </div>

              {/* Content */}
              <div className="p-4 space-y-2.5 flex-1 flex flex-col">
                {/* Active / awaiting walk-in status callout */}
                {showTopSessionBanner && (
                  <div className={`p-2.5 rounded-lg border text-xs font-bold ${awaitingCheckIn
                    ? "bg-amber-500/10 border-amber-500/30"
                    : "bg-green-500/10 border-green-500/30"
                    }`}>
                    <SessionSummaryLine
                      status={booking.status}
                      createdAt={booking.created_at}
                      checkedInAt={booking.checked_in_at}
                      completedAt={booking.completed_at}
                      plannedEndAt={booking.walk_in_planned_end || null}
                      sharedPlayEnabled={booking.shared_play_enabled}
                      sharedPlayParticipants={booking.shared_play_participants || []}
                      bookingId={booking.id}
                      billedOnActualTime={booking.billed_on_actual_time}
                      slotEndTime={deviceSlot?.slot_end_time || null}
                      onPlannedEndSaved={onPlannedEndSaved}
                    />
                    {awaitingCheckIn && (
                      <p className="text-[11px] text-amber-300/70 font-medium mt-1">
                        {booking.walk_in_device_type_name || "Device"} · station assigned on check-in
                      </p>
                    )}
                  </div>
                )}

                {/* Food Only Booking */}
                {isFoodOnly && !isSession ? (
                  <>
                    {/* Food Order Badge */}
                    <div className="flex items-center gap-2 p-2 bg-amber-500/10 rounded-lg border border-amber-500/30">
                      <div className="p-1.5 bg-amber-500/20 rounded">
                        <UtensilsCrossed className="h-4 w-4 text-amber-400" />
                      </div>
                      <div className="flex-1">
                        <p className="text-xs text-amber-400">Food Order Only</p>
                        <p className="text-sm font-bold text-white">{foodItems.length} item(s)</p>
                      </div>
                    </div>

                    {/* Order Date */}
                    <div className="flex items-center gap-2 p-2 bg-[var(--background)] rounded-lg border border-[#27272a]/50">
                      <div className="p-1.5 bg-blue-500/10 rounded">
                        <Calendar className="h-4 w-4 text-blue-400" />
                      </div>
                      <div className="flex-1">
                        <p className="text-xs text-muted-content">Order Date</p>
                        <p className="text-sm font-bold text-white">
                          {new Date(booking.created_at).toLocaleDateString('en-IN', { month: 'short', day: 'numeric', year: 'numeric' })}
                        </p>
                        <p className="text-xs text-muted-content flex items-center gap-1">
                          <Clock className="h-3 w-3" />
                          {formatClockTime12h(booking.created_at)}
                        </p>
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    {/* Device Type Only */}
                    <div className="flex items-center gap-2 p-2 bg-[var(--background)] rounded-lg border border-[#27272a]/50">
                      <div className="p-1.5 bg-primary/10 rounded">
                        <MapPin className="h-4 w-4 text-primary" />
                      </div>
                      <div className="flex-1">
                        <p className="text-xs text-muted-content">Device</p>
                        {/* Before check-in there is no station, only the type the
                            customer is waiting for - "N/A" would read as an error. */}
                        <p className="text-sm font-bold text-white truncate">
                          {deviceSlot?.device_type || booking.walk_in_device_type_name || "N/A"}
                        </p>
                        {stationLabel && (
                          <p className="text-xs text-muted-content truncate">
                            {stationLabel}
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Date & Time */}
                    <div className="flex items-start gap-2 p-2.5 bg-[var(--background)] rounded-lg border border-[#27272a]/50">
                      <div className="p-1.5 bg-blue-500/10 rounded mt-0.5">
                        <Calendar className="h-4 w-4 text-blue-400" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-xs text-muted-content">Date & Time</p>
                        <p className="text-sm font-bold text-white">
                          {deviceSlot?.slot_date
                            ? new Date(deviceSlot.slot_date).toLocaleDateString('en-IN', { month: 'short', day: 'numeric' })
                            : booking.checked_in_at
                              ? new Date(`${arenaDate(new Date(booking.checked_in_at))}T00:00:00`).toLocaleDateString('en-IN', { month: 'short', day: 'numeric' })
                              : new Date(booking.created_at).toLocaleDateString('en-IN', { month: 'short', day: 'numeric' })}
                        </p>
                        {isSession && !showTopSessionBanner ? (
                          <div className="mt-1 text-xs">
                            <SessionSummaryLine
                              status={booking.status}
                              createdAt={booking.created_at}
                              checkedInAt={booking.checked_in_at}
                              completedAt={booking.completed_at}
                              plannedEndAt={booking.walk_in_planned_end || null}
                              sharedPlayEnabled={booking.shared_play_enabled}
                              sharedPlayParticipants={booking.shared_play_participants || []}
                              bookingId={booking.id}
                              billedOnActualTime={booking.billed_on_actual_time}
                              slotEndTime={deviceSlot?.slot_end_time || null}
                              onPlannedEndSaved={onPlannedEndSaved}
                            />
                          </div>
                        ) : !isSession && (
                          <div className="text-xs text-muted-content mt-1">
                            <BookingTimingCell
                              booking={booking}
                              slot={deviceSlot}
                              onPlannedEndSaved={onPlannedEndSaved}
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  </>
                )}

                {/* Payment Details */}
                <div className="mt-auto p-2.5 bg-gradient-to-br from-primary/5 to-primary/10 rounded-lg border border-primary/20 space-y-2">
                  <div className="flex items-center gap-2">
                    <div className="p-1.5 bg-primary/20 rounded flex-shrink-0">
                      <IndianRupee className="h-4 w-4 text-primary" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-xs text-primary/70">Total Amount</p>
                      <p className="text-lg font-black text-primary leading-tight">
                        ₹{formatCurrency(displayedAmount)}
                      </p>
                    </div>
                    <PaymentStatusBadge
                      status={booking.payment_status || 'pending'}
                      bookingStatus={booking.status}
                      size="sm"
                      amountPaid={booking.amount_paid}
                      balanceDue={liveEstimate
                        ? Math.max(0, displayedAmount - Number(booking.amount_paid || 0))
                        : booking.balance_due}
                    />
                  </div>
                  {showTotalSplit && (
                    <div className="pt-1.5 border-t border-primary/15">
                      <BookingTotalSplit
                        deviceAmount={netDeviceAmount}
                        foodAmount={foodAmount}
                        accessoriesAmount={accessoriesAmount}
                        showFood={foodEnabled}
                        showAccessories={accessoriesEnabled}
                        className="flex flex-wrap items-center gap-x-3 gap-y-1"
                      />
                    </div>
                  )}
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
