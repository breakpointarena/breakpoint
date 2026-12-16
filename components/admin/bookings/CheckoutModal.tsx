"use client";

import { useState, useEffect } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Loader2, CreditCard, CheckCircle2, XCircle, AlertCircle, IndianRupee, ReceiptIndianRupee } from "lucide-react";
import { BreakpointLoader } from "@/components/shared/BreakpointLoader";
import { SplitPaymentSection } from "@/components/admin/bookings/SplitPaymentSection";
import { roundToTwo } from "@/lib/currency";
import {
  EMPTY_PAYMENT_SPLIT,
  createDefaultPaymentSplit,
  formatPaymentSplitSummary,
  getPaymentSplitTotal,
  isPartialPaymentSplit,
  isPaymentSplitValid,
  normalizePaymentSplit,
  type PaymentSplit,
} from "@/lib/bookings/paymentSplit";
import { toast } from "sonner";
import { getBookingBillingDetails, markBookingAsPaid, closeBooking, setBookingManualDiscount } from "@/app/(admin)/admin/bookings/actions";
import { getArenaSettingsAction } from "@/app/(admin)/admin/settings/actions";

interface CheckoutModalProps {
  bookingId: string | null;
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  walletEnabled?: boolean;
}

export function CheckoutModal({ bookingId, isOpen, onClose, onSuccess, walletEnabled: walletEnabledProp }: CheckoutModalProps) {
  const [loadedWalletEnabled, setLoadedWalletEnabled] = useState(true);
  const [duePaymentsEnabled, setDuePaymentsEnabled] = useState(true);
  const walletEnabled = walletEnabledProp ?? loadedWalletEnabled;
  const [billing, setBilling] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [processingAction, setProcessingAction] = useState<"discount" | "pay" | "close" | null>(null);
  const isProcessing = processingAction !== null;
  const [paymentSplit, setPaymentSplit] = useState<PaymentSplit>(EMPTY_PAYMENT_SPLIT);
  const [paymentRequestId, setPaymentRequestId] = useState("");
  const [discountKind, setDiscountKind] = useState<"value" | "percentage">("value");
  const [discountValue, setDiscountValue] = useState("");

  useEffect(() => {
    getArenaSettingsAction()
      .then((res) => {
        if (res.success) {
          if (walletEnabledProp === undefined) setLoadedWalletEnabled(res.effectiveSettings.walletEnabled);
          setDuePaymentsEnabled(res.effectiveSettings.duePaymentsEnabled);
        }
      })
      .catch(() => {});
  }, [walletEnabledProp]);

  useEffect(() => {
    if (isOpen && bookingId) {
      loadBillingDetails();
    }
  }, [isOpen, bookingId]);

  const loadBillingDetails = async () => {
    if (!bookingId) return;

    setIsLoading(true);
    const result = await getBookingBillingDetails(bookingId);
    if (result.success) {
      setBilling(result.booking);
      setDiscountValue("");
      const nextBalanceDue = Math.max(
        0,
        roundToTwo(
          Number(
            result.booking.balance_due ??
              Number(result.booking.total_amount || 0) - Number(result.booking.amount_paid || 0)
          )
        )
      );
      setPaymentSplit(
        result.booking.payment_status === "paid"
          ? EMPTY_PAYMENT_SPLIT
          : createDefaultPaymentSplit(nextBalanceDue)
      );
      setPaymentRequestId(crypto.randomUUID());
    } else {
      toast.error("Failed to load billing details", { description: result.error });
    }
    setIsLoading(false);
  };

  const handleApplyDiscount = async () => {
    if (!bookingId || !billing) return;
    const value = Number(discountValue || 0);
    if (!Number.isFinite(value) || value < 0 || (discountKind === "percentage" && value > 100)) {
      toast.error(discountKind === "percentage" ? "Percentage must be from 0 to 100" : "Enter a valid discount amount");
      return;
    }
    setProcessingAction("discount");
    const result = await setBookingManualDiscount(bookingId, discountKind, value);
    if (result.success) {
      toast.success("Discount applied");
      await loadBillingDetails();
      onSuccess();
    } else {
      toast.error("Could not apply discount", { description: result.error });
    }
    setProcessingAction(null);
  };

  const balanceDue = Math.max(
    0,
    roundToTwo(
      Number(
        billing?.balance_due ??
          Number(billing?.total_amount || 0) - Number(billing?.amount_paid || 0)
      )
    )
  );
  const walletBalance = Math.max(0, roundToTwo(Number(billing?.wallet_balance || 0)));
  const splitValid = isPaymentSplitValid(paymentSplit, balanceDue, walletBalance);
  const isPartialSplit = isPartialPaymentSplit(paymentSplit, balanceDue);

  const handleMarkAsPaid = async () => {
    if (!bookingId || !billing) return;

    if (awaitingSessionBill) {
      toast.error("Nothing to settle yet", {
        description: "This session is still in progress. Check the customer out so the bill can be calculated."
      });
      return;
    }

    const normalizedSplit = normalizePaymentSplit(paymentSplit);
    if (!isPaymentSplitValid(normalizedSplit, balanceDue, walletBalance)) {
      toast.error("Invalid payment split", {
        description: `Enter a payment greater than ₹0 and no more than the balance due of ₹${balanceDue.toFixed(2)}`
      });
      return;
    }

    setProcessingAction("pay");

    const result = await markBookingAsPaid(bookingId, {
      ...normalizedSplit,
      idempotencyKey: paymentRequestId || crypto.randomUUID(),
    });
    if (result.success) {
      const splitTotal = getPaymentSplitTotal(normalizedSplit);
      const remaining = Math.max(0, roundToTwo(balanceDue - splitTotal));
      const summary = formatPaymentSplitSummary(normalizedSplit);
      toast.success(remaining > 0.01 ? "Partial payment recorded" : "Payment marked as paid", {
        description: `${summary}${remaining > 0.01 ? ` · ₹${remaining.toFixed(2)} still due` : ""}`
      });
      await loadBillingDetails();
      onSuccess();
    } else {
      toast.error("Failed to mark as paid", { description: result.error });
    }
    setProcessingAction(null);
  };

  const handleCloseBooking = async () => {
    if (!bookingId) return;

    // A checked-out booking is already complete. The billing dialog may still
    // be open so staff can collect its balance; dismiss it instead of trying to
    // close the booking a second time.
    if (billing?.status === "completed") {
      onClose();
      return;
    }

    if (billing?.payment_status !== "paid") {
      toast.error("Cannot Close", { description: "Payment must be settled before closing the booking" });
      return;
    }

    if (awaitingCheckIn) {
      toast.error("Cannot Close", {
        description: "This booking was never checked in. Check the customer in first, or cancel the booking if they never arrived."
      });
      return;
    }

    setProcessingAction("close");
    const result = await closeBooking(bookingId);
    if (result.success) {
      toast.success("Booking Closed", { description: "Booking has been completed and closed" });
      onSuccess();
      onClose();
    } else {
      toast.error("Failed to close booking", { description: result.error });
    }
    setProcessingAction(null);
  };

  const isPaid = billing?.payment_status === "paid";
  const isPending = billing?.payment_status === "pending";

  /**
   * Mirrors the server guard in `closeBooking`: a device session has to have
   * started before it can be closed, so a booking still sitting in `confirmed`
   * cannot be checked out from here. Food-only orders have no station to take and
   * never check in, so they settle straight from the billing dialog.
   *
   * Settling the payment stays available either way - the money is owed whether or
   * not the customer turned up.
   */
  const awaitingCheckIn =
    (billing?.booking_device_slots?.length ?? 0) > 0 && billing?.status === "confirmed";
  const alreadyCompleted = billing?.status === "completed";

  /**
   * A walk-in session whose clock is still running. There is no bill to settle
   * yet - the total is zero only because checkout has not worked it out - so both
   * actions here are refused, server-side as well.
   */
  const awaitingSessionBill =
    billing?.billed_on_actual_time === true && !billing?.completed_at;

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="bg-[var(--background)] border-2 border-zinc-800 text-white max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-xl font-black uppercase tracking-tight flex items-center gap-2">
            <ReceiptIndianRupee className="h-5 w-5 text-primary" />
            Checkout & Billing
          </DialogTitle>
        </DialogHeader>

        {isLoading ? (
          <div className="flex justify-center items-center py-12">
            <BreakpointLoader size="md" text="Loading bill..." />
          </div>
        ) : billing ? (
          <div className="space-y-6 py-4">
            {/* Booking Info */}
            <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-secondary-content">Booking Number</span>
                <span className="text-base font-black text-primary font-mono">{billing.booking_number}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-secondary-content">Customer</span>
                <span className="text-sm font-bold text-white">{billing.customer_name}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-secondary-content">Phone</span>
                <span className="text-sm font-bold text-white">{billing.customer_phone}</span>
              </div>
            </div>

            {/* Payment Status Card */}
            <div className={`border-2 rounded-xl p-6 ${isPaid
                ? 'bg-green-500/10 border-green-500/40'
                : 'bg-red-500/10 border-red-500/40'
              }`}>
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-sm font-black uppercase tracking-wider text-muted-content">Payment Status</h3>
                {isPaid ? (
                  <CheckCircle2 className="h-8 w-8 text-green-500" />
                ) : (
                  <AlertCircle className="h-8 w-8 text-red-500" />
                )}
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-base font-bold text-white">Status:</span>
                  <Badge className={`${isPaid
                      ? 'bg-green-500/20 text-green-400 border-green-500/40'
                      : 'bg-red-500/20 text-red-400 border-red-500/40'
                    } font-black uppercase`}>
                    {isPaid ? 'Fully Paid' : 'Pending Payment'}
                  </Badge>
                </div>

                {/* Amount Paid and Balance Due */}
                {!isPaid && (
                  <>
                    <div className="grid grid-cols-2 gap-3 pt-3 border-t border-zinc-700">
                      <div>
                        <p className="text-xs text-secondary-content uppercase mb-1">Amount Paid</p>
                        <p className="text-lg font-black text-green-400">₹{Number(billing.amount_paid || 0).toFixed(2)}</p>
                      </div>
                      <div>
                        <p className="text-xs text-secondary-content uppercase mb-1">Balance Due</p>
                        <p className="text-lg font-black text-red-400">₹{Number(billing.balance_due || 0).toFixed(2)}</p>
                      </div>
                    </div>

                    <div className="mt-4 p-4 bg-red-950/50 border border-red-900/50 rounded-lg">
                      <div className="flex items-start gap-3">
                        <XCircle className="h-5 w-5 text-red-400 flex-shrink-0 mt-0.5" />
                        <div>
                          <p className="text-sm font-bold text-red-400">
                            {billing.unpaid_items?.length || 0} Unpaid Item(s)
                          </p>
                          <p className="text-xs text-red-300 mt-1">
                            ₹{Number(billing.unpaid_amount || 0).toFixed(2)} pending payment
                          </p>
                        </div>
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* Billing Breakdown - Using Line Items */}
            <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-5 space-y-4">
              <h3 className="text-xs font-black uppercase tracking-wider text-secondary-content flex items-center gap-2">
                <IndianRupee className="h-4 w-4" />
                Billing Breakdown
              </h3>

              <div className="space-y-2 text-sm">
                {!isPaid && (
                  <div className="flex items-center gap-2 rounded-lg border border-zinc-800 p-3">
                    <Label htmlFor="checkout-discount" className="sr-only">Discount</Label>
                    <input
                      id="checkout-discount"
                      type="number"
                      min="0"
                      max={discountKind === "percentage" ? "100" : undefined}
                      step="0.01"
                      value={discountValue}
                      onChange={(event) => setDiscountValue(event.target.value)}
                      placeholder={Number(billing.manual_discount || 0) ? Number(billing.manual_discount).toFixed(2) : "Discount"}
                      className="h-10 min-w-0 flex-1 rounded-md border border-zinc-700 bg-zinc-800 px-3 text-white"
                    />
                    <Button type="button" variant="outline" disabled={isProcessing} onClick={() => setDiscountKind(discountKind === "value" ? "percentage" : "value")} className="h-10 border-zinc-700 text-white">
                      {discountKind === "value" ? "₹ Value" : "% Percent"}
                    </Button>
                    <Button type="button" disabled={isProcessing} onClick={handleApplyDiscount} className="h-10">
                      {processingAction === "discount" ? <Loader2 className="h-4 w-4 animate-spin" /> : "Apply"}
                    </Button>
                  </div>
                )}
                {Number(billing.manual_discount || 0) > 0 && (
                  <p className="text-right text-xs text-green-400">Manual discount: −₹{Number(billing.manual_discount).toFixed(2)}</p>
                )}
                {billing.line_items && billing.line_items.length > 0 ? (
                  <>
                    {billing.line_items.map((item: any) => {
                      const isUnpaid = !item.is_paid;
                      const isDiscount = item.item_type.includes('discount');

                      return (
                        <div
                          key={item.id}
                          className={`flex items-center justify-between py-2 px-3 rounded-lg ${isUnpaid
                              ? 'bg-amber-500/10 border-l-4 border-amber-500'
                              : 'border-b border-zinc-800'
                            }`}
                        >
                          <div className="flex items-center gap-2 flex-1">
                            {isUnpaid && (
                              <AlertCircle className="h-3 w-3 text-amber-500 flex-shrink-0" />
                            )}
                            <span className={`font-medium ${isDiscount
                                ? item.item_type === 'subscription_discount'
                                  ? 'text-green-500'
                                  : 'text-primary'
                                : isUnpaid
                                  ? 'text-amber-300'
                                  : 'text-muted-content'
                              }`}>
                              {item.description}
                              {item.quantity > 1 && item.item_type !== 'device' && (
                                <span className="text-xs ml-1">x{item.quantity}</span>
                              )}
                            </span>
                            {isUnpaid && (
                              <Badge className="bg-amber-500/20 text-amber-400 border-amber-500/40 text-[11px] px-1.5 py-0">
                                UNPAID
                              </Badge>
                            )}
                          </div>
                          <span className={`font-bold ${isDiscount
                              ? item.item_type === 'subscription_discount'
                                ? 'text-green-500'
                                : 'text-primary'
                              : isUnpaid
                                ? 'text-amber-300'
                                : 'text-white'
                            }`}>
                            {isDiscount ? '-' : ''}₹{Math.abs(Number(item.line_total)).toFixed(2)}
                          </span>
                        </div>
                      );
                    })}

                    <div className="flex items-center justify-between pt-4 border-t-2 border-primary/20">
                      <span className="text-base font-black text-white uppercase">Total Amount:</span>
                      <span className="text-2xl font-black text-primary">
                        ₹{Number(billing.total_amount).toFixed(2)}
                      </span>
                    </div>
                  </>
                ) : (
                  <p className="text-center text-muted-content py-4">No billing details available</p>
                )}
              </div>
            </div>

            {/* Payment Method Selector & Action Buttons */}
            <div className="space-y-3">
              {!isPaid && (
                <>
                  <SplitPaymentSection
                    value={paymentSplit}
                    onChange={setPaymentSplit}
                    balanceDue={balanceDue}
                    walletBalance={walletBalance}
                    hideWallet={!walletEnabled}
                    disabled={isProcessing || awaitingSessionBill}
                  />

                  {!duePaymentsEnabled && isPartialSplit && (
                    <p className="text-xs font-semibold text-amber-400">
                      Partial / due payments are disabled in Arena Settings — enter the full ₹{balanceDue.toFixed(2)}.
                    </p>
                  )}

                  <Button
                    onClick={handleMarkAsPaid}
                    disabled={isProcessing || awaitingSessionBill || !splitValid || (!duePaymentsEnabled && isPartialSplit)}
                    className="w-full bg-green-600 hover:bg-green-700 text-white font-black uppercase text-sm h-12 rounded-xl disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {processingAction === "pay" ? (
                      <Loader2 className="h-4 w-4 animate-spin mr-2" />
                    ) : (
                      <CreditCard className="h-4 w-4 mr-2" />
                    )}
                    {isPartialSplit ? "Mark as Partially Paid" : "Mark as Paid"}
                  </Button>
                </>
              )}

              {awaitingSessionBill && (
                <div className="bg-blue-950/30 border border-blue-900/40 rounded-lg p-4 flex items-start gap-3">
                  <AlertCircle className="h-5 w-5 text-blue-400 flex-shrink-0 mt-0.5" />
                  <div>
                    <p className="text-sm font-bold text-blue-300">Session still in progress</p>
                    <p className="text-xs text-blue-200/80 mt-1">
                      The bill is calculated from the time actually played, so there is nothing to
                      settle until the customer is checked out.
                    </p>
                  </div>
                </div>
              )}

              {awaitingCheckIn && !awaitingSessionBill && (
                <div className="bg-amber-950/40 border border-amber-900/50 rounded-lg p-4 flex items-start gap-3">
                  <AlertCircle className="h-5 w-5 text-amber-400 flex-shrink-0 mt-0.5" />
                  <div>
                    <p className="text-sm font-bold text-amber-400">Never Checked In</p>
                    <p className="text-xs text-amber-300/90 mt-1">
                      Check the customer in before closing this booking. If they never arrived, cancel it
                      instead so it is not counted as a played session.
                    </p>
                  </div>
                </div>
              )}

              <Button
                onClick={alreadyCompleted ? onClose : handleCloseBooking}
                disabled={isProcessing || !isPaid || awaitingCheckIn || awaitingSessionBill}
                className={`w-full font-black uppercase text-sm h-12 rounded-xl ${isPaid && !awaitingCheckIn
                    ? 'bg-primary hover:bg-primary-hover text-black'
                    : 'bg-zinc-800 text-muted-content cursor-not-allowed'
                  }`}
              >
                {processingAction === "close" ? (
                  <Loader2 className="h-4 w-4 animate-spin mr-2" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 mr-2" />
                )}
                {!isPaid
                  ? 'Close Booking (Payment Required)'
                  : awaitingCheckIn
                    ? 'Close Booking (Check-In Required)'
                    : alreadyCompleted
                      ? 'Done'
                      : 'Close Booking'}
              </Button>

              <Button
                onClick={onClose}
                variant="ghost"
                className="w-full border border-zinc-800 text-muted-content hover:text-white font-bold uppercase text-xs h-10 rounded-xl"
              >
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <div className="text-center py-12 text-secondary-content">
            No billing information available
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
