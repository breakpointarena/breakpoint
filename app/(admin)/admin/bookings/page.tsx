"use client";

import { useState, useEffect, useMemo, useRef, useTransition, Fragment } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Calendar as CalendarPicker } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { BookingStatusBadge } from "@/components/admin/bookings/BookingStatusBadge";
import { AttentionBadges } from "@/components/admin/bookings/AttentionBadges";
import { BookingTotalSplit } from "@/components/admin/bookings/BookingTotalSplit";
import { PaymentStatusBadge } from "@/components/admin/bookings/PaymentStatusBadge";
import { BookingsGrid } from "@/components/admin/bookings/BookingsGrid";
import { BookingDetailModal } from "@/components/admin/bookings/BookingDetailModal";
import { UpcomingFreeSlotsModal } from "@/components/admin/bookings/UpcomingFreeSlotsModal";
import { RevealAmount } from "@/components/admin/dashboard/RevealAmount";
import { useNotifications } from "@/lib/contexts/NotificationContext";
import { CheckoutModal } from "@/components/admin/bookings/CheckoutModal";
import { SplitPaymentSection } from "@/components/admin/bookings/SplitPaymentSection";
import { bookedSlotEndAt, CheckOutSessionDialog, type CheckOutTarget } from "@/components/admin/bookings/CheckOutSessionDialog";
import { isSingleFixedOnlineBooking } from "@/lib/bookings/walkInSession";
import { stationShortLabel } from "@/lib/bookings/stationSelection";
import { canOpenCheckoutBilling } from "@/lib/bookings/checkoutGuard";
import {
  formatBusinessWindowLabel,
  getQuickFilterDateRange,
  type QuickFilterPreset,
} from "@/lib/bookings/businessWindow";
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
import { getBookingsOverview, checkInBooking, checkInBookingOnStation, getBookingStationOptions, checkOutBooking, checkOutOnlineBookingAtTime, checkInWalkInSession, checkOutWalkInSession, getBookingBillingDetails, markBookingAsPaid, setBookingManualDiscount, cancelBooking, markBookingRefunded, deleteBooking } from "./actions";
import { BreakpointLoader, BreakpointLoaderFullScreen } from "@/components/shared/BreakpointLoader";
import { Search, Filter, Calendar, CalendarDays, Users, CheckCircle2, Clock, Loader2, Eye, ReceiptIndianRupee, PlusCircle, UserCheck, LogOut, UtensilsCrossed, ShoppingBag, ChevronDown, ChevronRight, Link2, CreditCard, Grid3x3, List, AlertCircle, RefreshCw, ShieldAlert, AlertTriangle, Ban, Undo2, LogIn, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { format } from "date-fns";
import { CountUp } from "@/components/shared/CountUp";
import { roundToTwo, formatCurrency } from "@/lib/currency";
import { liveSessionEstimate } from "@/lib/bookings/liveSessionAmount";
import { formatDbTime, formatDbTimeRange } from "@/lib/utils/timeSlots";
import { getUserRole } from "@/lib/auth/roles";
import { BookingTimingCell } from "@/components/admin/bookings/SessionTimeline";
import { TimeOfDayField } from "@/components/ui/time-of-day-field";
import {
  formatPlayedDuration,
  resolvePlannedSession
} from "@/lib/bookings/walkInSession";
import {
  arenaDate,
  formatClockTime12h,
  formatLocalDate,
  parseLocalDate,
  startOfLocalDay,
  validateReportDateRange
} from "@/lib/utils/dates";

export default function AdminBookingsPage() {
  const router = useRouter();
  const { addNotification } = useNotifications();
  const [windowBookings, setWindowBookings] = useState<any[]>([]);
  const [attentionBookings, setAttentionBookings] = useState<any[]>([]);
  const [liveNow, setLiveNow] = useState(() => Date.now());
  const [stats, setStats] = useState<any>(null);
  const [statsLoading, setStatsLoading] = useState(true);
  const [freeSlotsOpen, setFreeSlotsOpen] = useState(false);
  const [accessoryInfoOpen, setAccessoryInfoOpen] = useState(false);
  const [accessoryInfoPinned, setAccessoryInfoPinned] = useState(false);
  const accessoryCloseTimerRef = useRef<number | null>(null);

  const openAccessoryInfoOnHover = () => {
    if (accessoryCloseTimerRef.current !== null) {
      window.clearTimeout(accessoryCloseTimerRef.current);
      accessoryCloseTimerRef.current = null;
    }
    setAccessoryInfoOpen(true);
  };

  const scheduleAccessoryInfoClose = () => {
    if (accessoryInfoPinned) return;
    if (accessoryCloseTimerRef.current !== null) {
      window.clearTimeout(accessoryCloseTimerRef.current);
    }
    accessoryCloseTimerRef.current = window.setTimeout(() => {
      setAccessoryInfoOpen(false);
      accessoryCloseTimerRef.current = null;
    }, 150);
  };
  const [loading, setLoading] = useState(true);
  const [busyBookingAction, setBusyBookingAction] = useState<{
    bookingId: string;
    action: "check_in" | "check_out" | "billing";
  } | null>(null);
  const [loadingCheckInStations, setLoadingCheckInStations] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeStatusFilter, setActiveStatusFilter] = useState("checked_in");
  const attentionCount = attentionBookings.length;

  /**
   * When the last tab-return resync ran (15s cooldown to avoid noisy reloads).
   *
   * Returning to this screen fires both "focus" (alt-tab) and
   * "visibilitychange" (tab switch); sharing this ref collapses them.
   */
  const lastResyncRef = useRef(0);
  const overviewRequestIdRef = useRef(0);

  /** The attention tab is a completed-booking view, not a normal status filter. */
  const isAttentionTab = activeStatusFilter === "attention";

  const bookings = useMemo(() => {
    const baseRows = isAttentionTab
      ? attentionBookings
      : activeStatusFilter === "all"
        ? windowBookings
        : windowBookings.filter((booking) => booking.status === activeStatusFilter);

    const query = searchQuery.trim().toLowerCase();
    if (!query) return baseRows;

    return baseRows.filter((booking) =>
      [booking.customer_name, booking.customer_phone, booking.booking_number].some((value) =>
        String(value || "").toLowerCase().includes(query)
      )
    );
  }, [isAttentionTab, attentionBookings, windowBookings, activeStatusFilter, searchQuery]);
  // The page opens on the current 8 AM - 8 AM IST business shift by default.
  const [businessWindow, setBusinessWindow] = useState(true);
  const [dateFrom, setDateFrom] = useState(() => getQuickFilterDateRange("today", true).dateFrom);
  const [dateTo, setDateTo] = useState(() => getQuickFilterDateRange("today", true).dateTo);
  const [activeQuickFilter, setActiveQuickFilter] = useState<string>("today");
  const [selectedBooking, setSelectedBooking] = useState<any>(null);
  const [participantBillingBookingId, setParticipantBillingBookingId] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<any>(null);
  const [deletingBooking, setDeletingBooking] = useState(false);
  const [openFoodModal, setOpenFoodModal] = useState(false);
  const [openAccessoryModal, setOpenAccessoryModal] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<any>(null);
  /** The waiting walk-in about to be started, while the dialog is open. */
  const [checkInTarget, setCheckInTarget] = useState<any>(null);
  const [checkInStations, setCheckInStations] = useState<Array<{ id: string; station_number: string }>>([]);
  const [checkInStationId, setCheckInStationId] = useState("");
  const [checkInNeedsStation, setCheckInNeedsStation] = useState(false);
  const [checkInDeviceTypeName, setCheckInDeviceTypeName] = useState<string | null>(null);
  /** 24-hour `HH:MM` the customer says they will finish. Empty means they did not say. */
  const [checkInPlannedEnd, setCheckInPlannedEnd] = useState("");

  useEffect(() => {
    const timer = window.setInterval(() => setLiveNow(Date.now()), 10_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let active = true;
    void getUserRole().then((role) => {
      if (active) setIsAdmin(role === "admin");
    });
    return () => { active = false; };
  }, []);
  /**
   * The entered finish, read the way the server will read it.
   *
   * Against the saved manual start when this booking has one, otherwise now.
   */
  const checkInPlannedEndCheck = useMemo(
    () => (checkInPlannedEnd
      ? resolvePlannedSession(
          checkInTarget?.walk_in_pending_start_time
            ? String(checkInTarget.walk_in_pending_start_time).slice(0, 5)
            : null,
          checkInPlannedEnd
        )
      : null),
    [checkInPlannedEnd, checkInTarget]
  );
  const [cancelReason, setCancelReason] = useState("");
  const [checkoutBookingId, setCheckoutBookingId] = useState<string | null>(null);
  const [openCheckoutModal, setOpenCheckoutModal] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [expandedCustomers, setExpandedCustomers] = useState<Set<string>>(new Set());
  const [viewMode, setViewMode] = useState<"list" | "grid">("list");
  const [pendingPaymentModal, setPendingPaymentModal] = useState<{
    open: boolean;
    bookingId: string | null;
    balanceDue: number;
    bookingNumber: string;
    isCheckout: boolean; // Track if this is from checkout attempt (vs billing modal)
    walletBalance: number;
    paymentRequestId: string;
  }>({
    open: false,
    bookingId: null,
    balanceDue: 0,
    bookingNumber: "",
    isCheckout: false,
    walletBalance: 0,
    paymentRequestId: ""
  });
  const [paymentSplit, setPaymentSplit] = useState<PaymentSplit>(EMPTY_PAYMENT_SPLIT);
  const [checkoutDiscountKind, setCheckoutDiscountKind] = useState<"value" | "percentage">("value");
  const [checkoutDiscountValue, setCheckoutDiscountValue] = useState("");
  const [isApplyingCheckoutDiscount, setIsApplyingCheckoutDiscount] = useState(false);

  const handleApplyCheckoutDiscount = async () => {
    if (!pendingPaymentModal.bookingId || isApplyingCheckoutDiscount) return;
    const value = Number(checkoutDiscountValue || 0);
    if (!Number.isFinite(value) || value < 0 || (checkoutDiscountKind === "percentage" && value > 100)) {
      toast.error(checkoutDiscountKind === "percentage" ? "Percentage must be from 0 to 100" : "Enter a valid discount amount");
      return;
    }
    setIsApplyingCheckoutDiscount(true);
    try {
      const result = await setBookingManualDiscount(pendingPaymentModal.bookingId, checkoutDiscountKind, value);
      if (!result.success) {
        toast.error("Could not apply discount", { description: result.error });
        return;
      }
      const billingResult = await getBookingBillingDetails(pendingPaymentModal.bookingId);
      if (!billingResult.success || !billingResult.booking) {
        toast.error("Discount was saved, but the updated balance could not be loaded");
        return;
      }
      const balanceDue = Number(billingResult.booking.balance_due || 0);
      setPendingPaymentModal((current) => ({ ...current, balanceDue }));
      setCheckoutDiscountValue("");
      toast.success("Discount applied", { description: `New balance: ₹${balanceDue.toFixed(2)}` });
    } catch (error) {
      toast.error("Could not apply discount", { description: error instanceof Error ? error.message : "Please try again." });
    } finally {
      setIsApplyingCheckoutDiscount(false);
    }
  };

  // Initialize payment split when modal opens
  useEffect(() => {
    if (pendingPaymentModal.open && pendingPaymentModal.balanceDue > 0) {
      setPaymentSplit(createDefaultPaymentSplit(pendingPaymentModal.balanceDue));
    } else if (pendingPaymentModal.open) {
      setPaymentSplit(EMPTY_PAYMENT_SPLIT);
    }
  }, [pendingPaymentModal.open, pendingPaymentModal.balanceDue]);

  // --- Date range validation -------------------------------------------------
  // Recomputed every render so the pickers stay in step with each other: the
  // bounds of one are always derived from the current value of the other.
  const today = startOfLocalDay(new Date());
  const fromDate = dateFrom ? parseLocalDate(dateFrom) : null;
  const toDate = dateTo ? parseLocalDate(dateTo) : null;
  const dateRangeError = validateReportDateRange(dateFrom, dateTo);

  // From Date runs up to the chosen To Date, and is unbounded without one
  const isFromDateDisabled = (day: Date) => {
    const candidate = startOfLocalDay(day);
    return !!toDate && candidate > toDate;
  };

  // To Date starts at the chosen From Date, and is unbounded without one
  const isToDateDisabled = (day: Date) => {
    const candidate = startOfLocalDay(day);
    return !!fromDate && candidate < fromDate;
  };

  const handleSelectFromDate = (date?: Date) => {
    if (!date) return;
    const next = formatLocalDate(date);
    setDateFrom(next);
    setActiveQuickFilter("");
    // Belt and braces: the picker disables these days, but a preset or a stale
    // popover must not be able to leave the range inverted.
    if (dateTo && next > dateTo) setDateTo(next);
  };

  const handleSelectToDate = (date?: Date) => {
    if (!date) return;
    const next = formatLocalDate(date);
    setDateTo(next);
    setActiveQuickFilter("");
    if (dateFrom && next < dateFrom) setDateFrom(next);
  };

  const setQuickDateRange = (
    preset: QuickFilterPreset,
    nextBusinessWindow = businessWindow
  ) => {
    const range = getQuickFilterDateRange(preset, nextBusinessWindow);
    setActiveQuickFilter(preset);
    setDateFrom(range.dateFrom);
    setDateTo(range.dateTo);
  };

  const handleToggleBusinessWindow = (checked: boolean) => {
    setBusinessWindow(checked);
    if (activeQuickFilter) {
      const range = getQuickFilterDateRange(activeQuickFilter as QuickFilterPreset, checked);
      setDateFrom(range.dateFrom);
      setDateTo(range.dateTo);
    }
  };

  // Reload window rows, stats, and attention count together when the date range changes.
  // Status tabs and search filter the loaded window in memory.
  useEffect(() => {
    void loadOverview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dateFrom, dateTo, businessWindow]);

  /**
   * Silently re-sync when the tab comes back to the front (with a 15s cooldown)
   * without popping the full-page loader.
   */
  useEffect(() => {
    const resync = () => {
      if (document.visibilityState !== "visible") return;
      const now = Date.now();
      if (now - lastResyncRef.current < 15_000) return;
      lastResyncRef.current = now;
      void loadOverview({ silent: true });
    };

    window.addEventListener("focus", resync);
    document.addEventListener("visibilitychange", resync);
    return () => {
      window.removeEventListener("focus", resync);
      document.removeEventListener("visibilitychange", resync);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dateFrom, dateTo, businessWindow]);

  const loadOverview = async ({ silent = false }: { silent?: boolean } = {}) => {
    // Never query on a range the user has been told is invalid
    if (dateRangeError) {
      if (!silent) {
        setLoading(false);
        setStatsLoading(false);
      }
      return;
    }

    const requestId = ++overviewRequestIdRef.current;
    if (!silent) {
      setLoading(true);
      setStatsLoading(true);
    }

    try {
      const result = await getBookingsOverview({
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        businessWindow,
      });

      if (requestId !== overviewRequestIdRef.current) return;

      if (result.success) {
        setWindowBookings(result.bookings);
        setStats(result.stats);
        setAttentionBookings(result.attentionBookings);
      } else if (!silent) {
        toast.error("Failed to load bookings", { description: result.error });
      }
    } catch (error: any) {
      if (requestId === overviewRequestIdRef.current && !silent) {
        toast.error("Failed to load bookings", { description: error?.message });
      }
    } finally {
      if (requestId === overviewRequestIdRef.current && !silent) {
        setLoading(false);
        setStatsLoading(false);
      }
    }
  };

  /** Re-read bookings, stats, and attention items in one overview round-trip. */
  const refreshAll = () => {
    void loadOverview();
  };

  const handleApplyFilters = () => {
    if (dateRangeError) {
      toast.error("Invalid date range", { description: dateRangeError });
      return;
    }
    refreshAll();
  };

  const handleFilterChange = (status: string) => {
    setActiveStatusFilter(status);
  };

  const handleRefresh = () => {
    refreshAll();
    toast.success("Refreshed", { description: "Bookings data reloaded" });
  };

  const handleBookingDetailClose = () => {
    setSelectedBooking(null);
    setParticipantBillingBookingId(null);
    setOpenFoodModal(false);
    setOpenAccessoryModal(false);
    // Reload data when closing booking detail modal
    refreshAll();
  };

  /**
   * Cancelling is offered for a booking that has not started, and nothing else.
   *
   * Once the customer is at a station the booking is a session that happened -
   * it has a start time, it may have food on it, and it is owed for - so the way
   * out of it is checkout. The server re-checks all of this; this only decides
   * whether the button is worth showing.
   */
  const canCancelBooking = (booking: any) =>
    booking?.status === "confirmed" && !booking?.checked_in_at && !booking?.completed_at;
  const canDeleteBooking = (booking: any) =>
    booking?.status !== "completed" && !booking?.completed_at;

  const confirmDeleteBooking = async () => {
    if (!deleteTarget || deletingBooking) return;
    setDeletingBooking(true);
    try {
      const result = await deleteBooking(deleteTarget.id);
      if (!result.success) {
        toast.error("Could not delete booking", { description: result.error });
        return;
      }
      toast.success(`Booking ${result.bookingNumber} deleted`);
      setDeleteTarget(null);
      refreshAll();
    } catch (error: any) {
      toast.error("Could not delete booking", { description: error?.message || "Please try again." });
    } finally {
      setDeletingBooking(false);
    }
  };

  const handleCancelBooking = () => {
    if (!cancelTarget) return;
    const { id, booking_number } = cancelTarget;
    const reason = cancelReason.trim();

    startTransition(async () => {
      const result = await cancelBooking(id, reason || undefined);
      if (result.success) {
        // Announced once, through the bell. A toast as well said the same thing
        // twice to the person who pressed the button and nothing at all to
        // anyone else - and the notification reaches both.
        const restored = Number(result.restoredItems || 0);
        const paid = Number(result.amountPaid || 0);
        /**
         * Everyone on the floor sees this, not just whoever pressed the button.
         * A cancellation frees a station and may leave money to hand back, and
         * the person who needs to know either of those things is often at the
         * other screen.
         */
        addNotification({
          id: `booking:${id}:cancelled`,
          type: "booking",
          title: "Booking Cancelled",
          message:
            paid > 0
              ? `${cancelTarget.customer_name || "Customer"} • #${booking_number} • ₹${formatCurrency(paid)} to refund`
              : restored > 0
                ? `${cancelTarget.customer_name || "Customer"} • #${booking_number} • station free, ${restored} food item${restored === 1 ? "" : "s"} back in stock`
                : `${cancelTarget.customer_name || "Customer"} • #${booking_number} • station free again`,
          bookingId: id,
          bookingNumber: booking_number,
        });

        setCancelTarget(null);
        setCancelReason("");
        refreshAll();
      } else {
        toast.error("Cancellation failed", { description: result.error });
      }
    });
  };

  /**
   * Records that the money on a cancelled booking has been handed back.
   *
   * The refund itself happens at the till or through the payment provider; this
   * is the note that says it was done, which is what clears the flag from the
   * row so the next person does not do it twice.
   */
  /**
   * A cancelled booking with money still on it. The badge on the row says the
   * same thing; this decides whether the button that clears it is offered.
   */
  const needsRefund = (booking: any) =>
    booking?.status === "cancelled" &&
    Number(booking?.amount_paid || 0) > 0 &&
    booking?.payment_status !== "refunded";
  const handleMarkRefunded = (booking: any) => {
    const collected = Number(booking.amount_paid || 0);
    const confirmed = window.confirm(
      `Mark ₹${formatCurrency(collected)} as refunded for booking ${booking.booking_number}?

` +
        `Do this once the money has actually gone back to the customer.`
    );
    if (!confirmed) return;

    startTransition(async () => {
      const result = await markBookingRefunded(booking.id);
      if (result.success) {
        toast.success(`Refund recorded for ${booking.booking_number}`, {
          description: `₹${formatCurrency(Number(result.refundedAmount || 0))} marked as returned.`
        });
        refreshAll();
      } else {
        toast.error("Could not record the refund", { description: result.error });
      }
    });
  };

  /**
   * Start a waiting walk-in, optionally holding the station to a stated finish.
   *
   * Called from the dialog rather than from the button, because the customer is
   * standing there and this is the moment they say how long they want. Without
   * it the only way to record that was the New Walk-In form, so a booking taken
   * earlier in the evening could never be given one at all.
   */
  const startWalkInSession = (bookingId: string, plannedEndClock: string | null, stationId: string | null) => {
    startTransition(async () => {
      const result = await checkInWalkInSession(bookingId, null, plannedEndClock, stationId);
      if (result.success) {
        toast.success("Checked in — playing now", {
          description:
            `Station ${result.stationNumber} · billing starts ` +
            `${formatClockTime12h(result.checkedInAt!)}` +
            (plannedEndClock && result.heldUntil
              ? ` · held until ${formatClockTime12h(result.heldUntil)}`
              : "")
        });
        setCheckInTarget(null);
        setCheckInPlannedEnd("");
        setCheckInStations([]);
        setCheckInStationId("");
        setCheckInNeedsStation(false);
        refreshAll();
      } else {
        toast.error("Check-in failed", { description: result.error });
      }
    });
  };

  const handleCheckIn = async (bookingId: string, bookingNumber: string, booking: any) => {
    // A walk-in session has no slot to be early or late for: check-in is what
    // creates one, and the clock it starts is the clock the bill is read from.
    // The dialog asks the one question worth asking at that moment - whether the
    // customer has said when they are leaving - and starts the session either way.
    if (booking.billed_on_actual_time) {
      setCheckInPlannedEnd("");
      setCheckInTarget(booking);
      setCheckInStations([]);
      setCheckInStationId("");
      setCheckInNeedsStation(false);
      setCheckInDeviceTypeName(null);
      setLoadingCheckInStations(true);
      try {
        const stationOptions = await getBookingStationOptions(bookingId);
        if (!stationOptions.success) {
          toast.error("Could not load station assignment", { description: stationOptions.error });
          return;
        }
        if (stationOptions.requiresStationSelection) {
          setCheckInStations(stationOptions.stations);
          setCheckInNeedsStation(true);
          setCheckInDeviceTypeName(stationOptions.deviceTypeName || null);
          setCheckInStationId(
            stationOptions.preferredDeviceId ||
            stationOptions.currentDeviceId ||
            stationOptions.stations[0]?.id || ""
          );
        }
      } finally {
        setLoadingCheckInStations(false);
      }
      return;
    }

    // Check if checking in early (more than 10 minutes before slot start time)
    const deviceSlot = booking.booking_device_slots?.[0];
    if (deviceSlot?.slot_start_time && deviceSlot?.slot_date) {
      const slotDateTime = new Date(`${deviceSlot.slot_date}T${deviceSlot.slot_start_time}`);
      const now = new Date();
      const minutesUntilStart = (slotDateTime.getTime() - now.getTime()) / (1000 * 60);

      if (minutesUntilStart > 10) {
        const confirmed = window.confirm(
          `⚠️ Early Check-In Warning\n\n` +
          `You are checking in ${Math.round(minutesUntilStart)} minutes before the scheduled start time.\n\n` +
          `Scheduled time: ${formatDbTime(deviceSlot.slot_start_time)}\n` +
          `Current time: ${formatClockTime12h(now)}\n\n` +
          `Do you want to proceed with early check-in?`
        );
        if (!confirmed) return;
      }
    }

    setBusyBookingAction({ bookingId, action: "check_in" });
    let stationOptions;
    try {
      stationOptions = await getBookingStationOptions(bookingId);
    } finally {
      setBusyBookingAction(null);
    }
    if (!stationOptions.success) {
      toast.error("Could not load station assignment", { description: stationOptions.error });
      return;
    }
    if (stationOptions.requiresStationSelection) {
      setCheckInTarget(booking);
      setCheckInStations(stationOptions.stations);
      setCheckInNeedsStation(true);
      setCheckInDeviceTypeName(stationOptions.deviceTypeName || null);
      setCheckInStationId(stationOptions.currentDeviceId || stationOptions.stations[0]?.id || "");
      return;
    }

    startTransition(async () => {
      const result = await checkInBooking(bookingId);
      if (result.success) {
        toast.success("Customer checked in successfully", {
          description: `Booking ${bookingNumber} is now active`
        });
        refreshAll();
      } else {
        toast.error("Check-in failed", { description: result.error });
      }
    });
  };

  const checkInMediumBooking = () => {
    const target = checkInTarget;
    if (!target || !checkInStationId) {
      toast.error("Choose a station first.");
      return;
    }

    startTransition(async () => {
      const result = await checkInBookingOnStation(target.id, checkInStationId);
      if (result.success) {
        toast.success("Customer checked in successfully", {
          description: `Booking ${target.booking_number} · Station ${result.stationNumber}`
        });
        setCheckInTarget(null);
        setCheckInStations([]);
        setCheckInStationId("");
        refreshAll();
      } else {
        toast.error("Check-in failed", { description: result.error });
      }
    });
  };

  /** The waiting session whose checkout dialog is open. */
  const [checkOutTarget, setCheckOutTarget] = useState<CheckOutTarget | null>(null);

  const confirmWalkInCheckOut = (statedEnd?: { date: string; clock: string }) => {
    const target = checkOutTarget;
    if (!target) return;

    startTransition(async () => {
      const result = target.fixedBooking
        ? await checkOutOnlineBookingAtTime(target.id, statedEnd)
        : await checkOutWalkInSession(target.id, statedEnd);
      if (result.success) {
        setCheckOutTarget(null);
        toast.success(target.fixedBooking ? "Booking checked out" : `Checked out — ${result.durationLabel} played`, {
          description: target.fixedBooking
            ? `Checkout time saved. Final total: ₹${Number(result.totalAmount).toFixed(2)}.`
            : `Billed ₹${Number(result.totalAmount).toFixed(2)}. Settle payment from Checkout & Billing.`
        });
        refreshAll();
      } else {
        toast.error("Check-out failed", { description: result.error });
      }
    });
  };

  const handleCheckOut = async (bookingId: string, bookingNumber: string, booking: any) => {
    // Shared play settles each person against their own participant record and
    // wallet. Open the participant controls instead of booking-owner billing.
    if (booking.shared_play_enabled) {
      setSelectedBooking(booking);
      return;
    }
    // A session has no scheduled end to be early for. Checking out is what fixes
    // the end time and, with it, the price.
    if (booking.billed_on_actual_time) {
      // Ask when they left first. The bill is the window between check-in and
      // checkout, so the moment of the button press is a price - and the desk
      // is not always free at the moment the customer walks out.
      setCheckOutTarget({
        id: bookingId,
        booking_number: bookingNumber,
        customer_name: booking.customer_name,
        checked_in_at: booking.checked_in_at,
        deviceLabel: booking.walk_in_device_type_name,
        estimateBooking: booking
      });
      return;
    }

    if (isSingleFixedOnlineBooking(booking)) {
      setCheckOutTarget({
        id: bookingId,
        booking_number: bookingNumber,
        customer_name: booking.customer_name,
        checked_in_at: booking.checked_in_at,
        deviceLabel: booking.booking_device_slots?.[0]?.device_station_number,
        estimateBooking: booking,
        fixedBooking: true,
        bookedEndAt: bookedSlotEndAt(booking.booking_device_slots?.[0]),
      });
      return;
    }

    // Check if checking out early (more than 5 minutes before slot end time)
    const deviceSlot = booking.booking_device_slots?.[0];
    if (deviceSlot?.slot_end_time && deviceSlot?.slot_date) {
      const slotDateTime = new Date(`${deviceSlot.slot_date}T${deviceSlot.slot_end_time}`);
      const now = new Date();
      const minutesUntilEnd = (slotDateTime.getTime() - now.getTime()) / (1000 * 60);

      if (minutesUntilEnd > 5) {
        const confirmed = window.confirm(
          `⚠️ Early Check-Out Warning\n\n` +
          `You are checking out ${Math.round(minutesUntilEnd)} minutes before the scheduled end time.\n\n` +
          `Scheduled end time: ${formatDbTime(deviceSlot.slot_end_time)}\n` +
          `Current time: ${formatClockTime12h(now)}\n\n` +
          `Do you want to proceed with early check-out?`
        );
        if (!confirmed) return;
      }
    }

    // Check if there are pending payments before checkout
    setBusyBookingAction({ bookingId, action: "check_out" });
    let billingResult;
    try {
      billingResult = await getBookingBillingDetails(bookingId);
    } finally {
      setBusyBookingAction(null);
    }

    if (!billingResult.success || !billingResult.booking) {
      toast.error("Failed to load booking details");
      return;
    }

    const { booking: billingBooking } = billingResult;
    const balanceDue = Number(billingBooking.balance_due || 0);

    // If there's a balance due (pending payment), show warning modal first
    if (balanceDue > 0 && billingBooking.payment_status !== "paid") {
      setPendingPaymentModal({
        open: true,
        bookingId: billingBooking.id,
        balanceDue: balanceDue,
        bookingNumber: billingBooking.booking_number,
        isCheckout: true, // Mark this as a checkout attempt
        walletBalance: Number(billingBooking.wallet_balance || 0),
        paymentRequestId: crypto.randomUUID()
      });
      return;
    }

    // No pending payment, proceed with checkout
    startTransition(async () => {
      const result = await checkOutBooking(bookingId);
      if (result.success) {
        toast.success("Customer checked out successfully", {
          description: `Booking ${bookingNumber} is now completed`
        });
        refreshAll();
      } else {
        toast.error("Check-out failed", { description: result.error });
      }
    });
  };

  const handleCheckoutBillingClick = async (bookingId: string) => {
    setBusyBookingAction({ bookingId, action: "billing" });
    try {
      // Load the final totals before choosing the right billing surface.
      const billingResult = await getBookingBillingDetails(bookingId);

      if (!billingResult.success || !billingResult.booking) {
        toast.error("Failed to load billing details");
        return;
      }

      const { booking } = billingResult;
      if (!canOpenCheckoutBilling(booking)) {
        toast.error("Check out first", {
          description: "Complete checkout before opening Checkout & Billing."
        });
        return;
      }
      if (booking.shared_play_enabled) {
        if (booking.status === "completed" && booking.billed_on_actual_time === true) {
          const finalized = await checkOutWalkInSession(booking.id);
          if (!finalized.success) {
            toast.error("Could not prepare participant billing", { description: finalized.error });
            return;
          }
        }
        setParticipantBillingBookingId(booking.id);
        setSelectedBooking({ id: booking.id });
        return;
      }

      // The Checkout & Billing action always opens the final bill. Payment is a
      // separate, explicit action inside that modal.
      setCheckoutBookingId(bookingId);
      setOpenCheckoutModal(true);
    } finally {
      setBusyBookingAction(null);
    }
  };

  const handleMarkAsPaidAndProceed = async () => {
    if (!pendingPaymentModal.bookingId) return;

    if (pendingPaymentModal.balanceDue <= 0.01) {
      const bookingIdToProcess = pendingPaymentModal.bookingId;
      const isCheckoutAttempt = pendingPaymentModal.isCheckout;
      setPendingPaymentModal({ open: false, bookingId: null, balanceDue: 0, bookingNumber: "", isCheckout: false, walletBalance: 0, paymentRequestId: "" });
      if (!isCheckoutAttempt) {
        setCheckoutBookingId(bookingIdToProcess);
        setOpenCheckoutModal(true);
        return;
      }
      startTransition(async () => {
        const result = await checkOutBooking(bookingIdToProcess);
        if (result.success) toast.success("Customer checked out successfully");
        else toast.error("Check-out failed", { description: result.error });
        refreshAll();
      });
      return;
    }

    // Validate split amounts
    const normalizedSplit = normalizePaymentSplit(paymentSplit);
    const totalSplit = getPaymentSplitTotal(normalizedSplit);
    if (!isPaymentSplitValid(normalizedSplit, pendingPaymentModal.balanceDue, pendingPaymentModal.walletBalance)) {
      toast.error("Invalid payment split", {
        description: `Enter a payment greater than ₹0 and no more than the balance due of ₹${pendingPaymentModal.balanceDue.toFixed(2)}`
      });
      return;
    }

    const bookingIdToProcess = pendingPaymentModal.bookingId;
    const isCheckoutAttempt = pendingPaymentModal.isCheckout;

    startTransition(async () => {
      const result = await markBookingAsPaid(bookingIdToProcess, { ...normalizedSplit, idempotencyKey: pendingPaymentModal.paymentRequestId });

      if (result.success) {
        const summary = formatPaymentSplitSummary(normalizedSplit);
        const remaining = Math.max(0, roundToTwo(pendingPaymentModal.balanceDue - totalSplit));
        toast.success(remaining > 0.01 ? "Partial payment recorded" : "Payment marked as paid", {
          description: `${summary}${remaining > 0.01 ? ` · ₹${remaining.toFixed(2)} still due` : ""}`
        });
        setPendingPaymentModal({ open: false, bookingId: null, balanceDue: 0, bookingNumber: "", isCheckout: false, walletBalance: 0, paymentRequestId: "" });
        setPaymentSplit(EMPTY_PAYMENT_SPLIT); // Reset

        if (isCheckoutAttempt) {
          // If this was a checkout attempt, proceed with checkout
          const checkoutResult = await checkOutBooking(bookingIdToProcess);
          if (checkoutResult.success) {
            toast.success("Customer checked out successfully");
          } else {
            toast.error("Check-out failed", { description: checkoutResult.error });
          }
        } else {
          // Otherwise, open the checkout billing modal
          setCheckoutBookingId(bookingIdToProcess);
          setOpenCheckoutModal(true);
        }

        refreshAll();
      } else {
        toast.error("Failed to mark as paid", { description: result.error });
      }
    });
  };

  const filterTabs = [
    { id: "checked_in", label: "Checked In", count: stats?.checked_in || 0 },
    { id: "confirmed", label: "Confirmed", count: stats?.confirmed || 0 },
    { id: "completed", label: "Completed", count: stats?.completed || 0 },
    { id: "cancelled", label: "Cancelled", count: stats?.cancelled || 0 },
    { id: "attention", label: "Needs Attention", count: attentionCount },
    { id: "all", label: "All Bookings", count: stats?.total || 0 }
  ];

  // When a booking happens, for ordering purposes: the slot it reserves, or for
  // a food-only booking the moment it was raised.
  const getBookingTime = (booking: any): number => {
    const slot = booking.booking_device_slots?.[0];
    if (slot?.slot_date) {
      return new Date(`${slot.slot_date}T${slot.slot_start_time || "00:00:00"}`).getTime();
    }
    if (booking.checked_in_at) return new Date(booking.checked_in_at).getTime();
    return new Date(booking.created_at).getTime();
  };

  const liveClock = new Date(liveNow);
  const liveEstimates = new Map(
    bookings.map((booking) => [booking.id, liveSessionEstimate(booking, liveClock)])
  );

  // Group bookings by customer
  const groupedBookings = bookings.reduce((groups, booking) => {
    const key = booking.customer_phone;
    if (!groups[key]) {
      groups[key] = [];
    }
    groups[key].push(booking);
    return groups;
  }, {} as Record<string, any[]>);

  // Sort each group by date/time and calculate stats
  const customerGroups = Object.entries(groupedBookings).map(([phone, customerBookings]) => {
    const sorted = (customerBookings as any[]).sort(
      (a, b) => getBookingTime(b) - getBookingTime(a) // Most recent slot first
    );

    const totalAmount = roundToTwo(sorted.reduce(
      (sum, b) => sum + (liveEstimates.get(b.id)?.totalAmount ?? Number(b.total_amount || 0)),
      0
    ));
    // Calculate actual revenue after discounts (including happy hour)
    const totalDevice = roundToTwo(sorted.reduce((sum, b) => {
      const deviceSubtotal = liveEstimates.get(b.id)?.deviceSubtotal ?? Number(b.device_subtotal || 0);
      const discount = Number(b.subscription_discount || 0) + Number(b.promo_discount || 0) +
        Number(b.happy_hour_discount || 0) + Number(b.hour_pass_discount || 0);
      return sum + Math.max(0, deviceSubtotal - discount);
    }, 0));
    const totalFood = roundToTwo(sorted.reduce((sum, b) => sum + Number(b.food_subtotal || 0), 0));
    const totalAccessories = roundToTwo(sorted.reduce((sum, b) => sum + Number(b.accessories_subtotal || 0), 0));

    // Check for back-to-back bookings
    let hasBackToBack = false;
    for (let i = 0; i < sorted.length - 1; i++) {
      const currentSlot = sorted[i].booking_device_slots?.[0];
      const nextSlot = sorted[i + 1].booking_device_slots?.[0];

      if (currentSlot && nextSlot) {
        const currentDate = currentSlot.slot_date;
        const nextDate = nextSlot.slot_date;
        const currentEnd = currentSlot.slot_end_time;
        const nextStart = nextSlot.slot_start_time;

        if (currentDate === nextDate && currentEnd === nextStart) {
          hasBackToBack = true;
          break;
        }
      }
    }

    return {
      phone,
      customerName: sorted[0].customer_name,
      bookings: sorted,
      count: sorted.length,
      totalAmount,
      totalDevice,
      totalFood,
      totalAccessories,
      hasBackToBack,
      earliestBooking: sorted[0] // Now returns most recent booking (sorted desc)
    };
  })
    // Rows read newest slot first, so the session in progress sits at the top
    .sort((a, b) => getBookingTime(b.earliestBooking) - getBookingTime(a.earliestBooking));

  const toggleCustomerExpansion = (phone: string) => {
    setExpandedCustomers(prev => {
      const next = new Set(prev);
      if (next.has(phone)) {
        next.delete(phone);
      } else {
        next.add(phone);
      }
      return next;
    });
  };

  const hasOpenModal = Boolean(
    selectedBooking ||
      openCheckoutModal ||
      checkInTarget ||
      checkOutTarget ||
      pendingPaymentModal.open ||
      cancelTarget ||
      deleteTarget ||
      freeSlotsOpen
  );
  const showFullPageLoader =
    !hasOpenModal &&
    (loading || statsLoading || isPending || busyBookingAction !== null);

  return (
    <div className="p-6 space-y-6 max-w-[1600px] mx-auto">
      {showFullPageLoader && (
        <BreakpointLoaderFullScreen
          text={isPending || busyBookingAction ? "Processing..." : "Loading Bookings..."}
        />
      )}
      {/* Header */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h1 className="text-2xl font-black uppercase text-white tracking-tight">BOOKING MANAGEMENT</h1>
          <p className="text-description font-medium mt-1">View and manage all customer bookings</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            onClick={() => setFreeSlotsOpen(true)}
            variant="outline"
            className="border-primary/40 text-primary hover:bg-primary/10 hover:text-primary font-black uppercase text-xs h-10 px-4"
          >
            <Clock className="h-4 w-4 mr-2" />
            Free Slots
          </Button>
          <Button
            onClick={handleRefresh}
            disabled={loading}
            variant="outline"
            className="border-[#27272a] text-white hover:bg-[var(--surface)] font-black uppercase text-xs h-10 px-4"
          >
            <RefreshCw className={`h-4 w-4 mr-2 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
          <Button
            onClick={() => router.push("/admin/bookings/walk-in")}
            className="bg-gradient-primary hover:bg-gradient-primary-hover text-[var(--button-text)] font-black uppercase text-xs h-10 px-6"
          >
            <PlusCircle className="h-4 w-4 mr-2 stroke-[3]" />
            Create Walk-In Booking
          </Button>
        </div>
      </div>

      {/* Stats Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="bg-[var(--surface)] border-[#27272a] p-4 flex flex-col justify-center">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-blue-500/10 rounded-lg">
              <ReceiptIndianRupee className="h-5 w-5 text-blue-500" />
            </div>
            <div>
              <p className="text-label text-muted-content">Total Bookings</p>
              <p className="text-xl font-black text-white flex items-center gap-2">
                {stats === null && statsLoading ? <Loader2 className="h-5 w-5 animate-spin text-muted-content" /> : <CountUp end={stats?.total || 0} duration={1000} />}
                {stats !== null && statsLoading && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-content" />}
              </p>
            </div>
          </div>
        </Card>

        <Card className="bg-[var(--surface)] border-[#27272a] p-4 flex flex-col justify-center">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-green-500/10 rounded-lg">
              <CheckCircle2 className="h-5 w-5 text-green-500" />
            </div>
            <div>
              <p className="text-label text-muted-content">Checked In</p>
              <p className="text-xl font-black text-white flex items-center gap-2">
                {stats === null && statsLoading ? <Loader2 className="h-5 w-5 animate-spin text-muted-content" /> : <CountUp end={stats?.checked_in || 0} duration={900} />}
                {stats !== null && statsLoading && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-content" />}
              </p>
            </div>
          </div>
        </Card>

        <Card className="bg-[var(--surface)] border-[#27272a] p-4 flex flex-col justify-center">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-label text-muted-content">Business Revenue</p>
              <div className="text-xl font-black text-primary leading-tight">
                {stats === null && statsLoading ? (
                  <Loader2 className="h-5 w-5 animate-spin text-primary" />
                ) : (
                  <RevealAmount
                    amount={stats?.businessDayRevenue || 0}
                    label="business revenue"
                  />
                )}
              </div>
              <p className="mt-0.5 text-[11px] font-medium text-muted-content truncate">
                {stats?.businessWindowLabel || (businessWindow ? "8 AM – 8 AM IST" : "Selected range")}
              </p>
            </div>
            <div
              className="shrink-0"
              onMouseEnter={openAccessoryInfoOnHover}
              onMouseLeave={scheduleAccessoryInfoClose}
            >
              <Popover
                open={accessoryInfoOpen}
                onOpenChange={(nextOpen) => {
                  setAccessoryInfoOpen(nextOpen);
                  if (!nextOpen) setAccessoryInfoPinned(false);
                }}
              >
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (accessoryCloseTimerRef.current !== null) {
                        window.clearTimeout(accessoryCloseTimerRef.current);
                        accessoryCloseTimerRef.current = null;
                      }
                      if (accessoryInfoPinned) {
                        setAccessoryInfoPinned(false);
                        setAccessoryInfoOpen(false);
                      } else {
                        setAccessoryInfoPinned(true);
                        setAccessoryInfoOpen(true);
                      }
                    }}
                    aria-label="View accessory sales details"
                    title="View accessory sales details"
                    className="rounded-lg bg-violet-500/10 p-2 hover:bg-violet-500/20 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <img src="/snooker-accessory-icon.png" alt="" className="h-6 w-6" />
                  </button>
                </PopoverTrigger>
                <PopoverContent
                  align="end"
                  onClick={(e) => e.stopPropagation()}
                  onMouseEnter={openAccessoryInfoOnHover}
                  onMouseLeave={scheduleAccessoryInfoClose}
                  className="w-80 bg-[var(--surface)] border-[#3f3f46] text-white shadow-2xl p-4"
                >
                  <div className="flex items-center justify-between gap-2 pb-2 mb-2 border-b border-[#27272a]">
                    <div>
                      <p className="text-xs font-black uppercase tracking-wider text-violet-400">
                        Accessory Sales
                      </p>
                      <p className="text-[11px] text-secondary-content">
                        {stats?.businessWindowLabel || (businessWindow ? "8 AM – 8 AM IST" : "Selected range")}
                      </p>
                    </div>
                    <span className="text-xs font-bold text-secondary-content">
                      {(stats?.accessorySales || []).length} sale{(stats?.accessorySales || []).length === 1 ? "" : "s"}
                    </span>
                  </div>
                  {(stats?.accessorySales || []).length === 0 ? (
                    <p className="py-3 text-center text-xs text-secondary-content">
                      No accessory sales in this window.
                    </p>
                  ) : (
                    <div className="max-h-60 overflow-y-auto space-y-2 pr-1">
                      {(stats?.accessorySales || []).map((sale: any) => (
                        <div
                          key={sale.id}
                          className="flex items-start justify-between gap-3 rounded-lg border border-[#27272a] bg-[var(--background)] px-2.5 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="font-bold text-white truncate">
                              {sale.product_name}
                              {Number(sale.quantity || 1) > 1 ? ` ×${sale.quantity}` : ""}
                            </p>
                            <p className="text-[11px] text-secondary-content truncate">
                              {sale.customer_name || "Customer"}
                              {sale.created_at ? ` · ${formatClockTime12h(sale.created_at)}` : ""}
                              {sale.payment_method ? ` · ${String(sale.payment_method).toUpperCase()}` : ""}
                            </p>
                          </div>
                          <span className="shrink-0 font-black text-violet-400">
                            ₹{formatCurrency(Number(sale.paid_amount || 0))}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="mt-3 pt-2 border-t border-[#27272a] flex items-center justify-between text-xs">
                    <span className="font-bold text-secondary-content">Accessories Total</span>
                    <span className="font-black text-violet-400">
                      ₹{formatCurrency(stats?.accessoryRevenueToday || 0)}
                    </span>
                  </div>
                </PopoverContent>
              </Popover>
            </div>
          </div>
        </Card>

        <Card className="bg-[var(--surface)] border-[#27272a] p-4 flex flex-col justify-center">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-green-600/10 rounded-lg">
              <CheckCircle2 className="h-5 w-5 text-green-600" />
            </div>
            <div>
              <p className="text-label text-muted-content">Completed</p>
              <p className="text-xl font-black text-white flex items-center gap-2">
                {stats === null && statsLoading ? <Loader2 className="h-5 w-5 animate-spin text-muted-content" /> : <CountUp end={stats?.completed || 0} duration={900} />}
                {stats !== null && statsLoading && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-content" />}
              </p>
            </div>
          </div>
        </Card>

      </div>

      {/* Date Filters */}
      <Card className="bg-[var(--surface)] border-[#27272a] p-4 space-y-4">
        {/* Quick Filter Buttons */}
        <div>
          <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
            <Label className="text-label text-muted-content">
              Quick Filters
            </Label>
            {businessWindow && (dateFrom || dateTo) && (
              <span className="text-xs text-secondary-content">
                8 AM – 8 AM Window: <span className="font-semibold text-primary">{formatBusinessWindowLabel(dateFrom || undefined, dateTo || undefined)}</span>
              </span>
            )}
            {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:flex md:flex-wrap md:items-center gap-2">
            {([
              { id: "today", label: "Today" },
              { id: "yesterday", label: "Yesterday" },
              { id: "future", label: "Future" },
              { id: "7days", label: "Last 7 Days" },
              { id: "30days", label: "Last 30 Days" },
              { id: "month", label: "This Month" },
              { id: "90days", label: "Last 90 Days" },
              { id: "all", label: "All Time" }
            ] as const).map((preset) => (
              <Button
                key={preset.id}
                size="sm"
                variant="outline"
                onClick={() => setQuickDateRange(preset.id)}
                className={`w-full md:w-auto font-bold uppercase text-xs h-9 ${
                  activeQuickFilter === preset.id
                    ? "bg-primary text-white border-primary glow-box-hover scale-[1.02] hover:bg-primary hover:text-white hover:scale-[1.02]"
                    : "text-primary"
                }`}
              >
                {preset.label}
              </Button>
            ))}
            <div className="col-span-2 sm:col-span-3 md:w-auto md:ml-auto flex h-9 items-center justify-between md:justify-start gap-2.5 rounded-md border-2 border-zinc-800 bg-gradient-to-br from-zinc-900 to-zinc-950 px-3 shadow-[0_0_8px_rgba(0,0,0,0.5)]">
              <div className="flex items-center gap-2">
                <Clock className="h-3.5 w-3.5 text-primary" />
                <Label
                  htmlFor="business-window-toggle"
                  className="cursor-pointer whitespace-nowrap text-xs font-bold uppercase text-primary"
                >
                  Business Window (8 AM – 8 AM)
                </Label>
              </div>
              <Switch
                id="business-window-toggle"
                checked={businessWindow}
                onCheckedChange={handleToggleBusinessWindow}
                aria-label="Business Window (8 AM – 8 AM)"
              />
            </div>
          </div>
        </div>

        {/* Custom Date Range */}
        <div className="flex flex-col md:flex-row gap-4 items-end mt-2">

          {/* Date Pickers Container: 2 columns on mobile */}
          <div className="flex-1 grid grid-cols-2 gap-3 w-full">
            {/* FROM DATE POP-OVER */}
            <div className="space-y-2 w-full">
              <Label className="text-label text-muted-content ml-2 flex items-center gap-1.5">
                From Date
              </Label>
              <Popover>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className="w-full bg-[var(--background)] border border-zinc-900 h-12 rounded-xl px-3 sm:px-4 text-xs font-mono font-bold text-left flex items-center justify-between transition-all hover:border-zinc-700 text-white focus:outline-none focus:ring-1 focus:ring-primary overflow-hidden"
                  >
                    <span className="truncate mr-2">{dateFrom ? format(new Date(dateFrom), "dd-MM-yyyy") : <span className="text-muted-content">dd-mm-yyyy</span>}</span>
                    <CalendarDays className="h-4 w-4 text-primary flex-shrink-0" />
                  </button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-3 bg-[var(--background)] border border-zinc-800 rounded-xl shadow-2xl" align="start">
                  <CalendarPicker
                    mode="single"
                    selected={fromDate ?? undefined}
                    onSelect={handleSelectFromDate}
                    disabled={isFromDateDisabled}
                    defaultMonth={fromDate ?? toDate ?? today}
                    endMonth={toDate ?? undefined}
                    className="text-white"
                  />
                </PopoverContent>
              </Popover>
            </div>

            {/* TO DATE POP-OVER */}
            <div className="space-y-2 w-full">
              <Label className="text-label text-muted-content ml-2 flex items-center gap-1.5">
                To Date
              </Label>
              <Popover>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className="w-full bg-[var(--background)] border border-zinc-900 h-12 rounded-xl px-3 sm:px-4 text-xs font-mono font-bold text-left flex items-center justify-between transition-all hover:border-zinc-700 text-white focus:outline-none focus:ring-1 focus:ring-primary overflow-hidden"
                  >
                    <span className="truncate mr-2">{dateTo ? format(new Date(dateTo), "dd-MM-yyyy") : <span className="text-muted-content">dd-mm-yyyy</span>}</span>
                    <CalendarDays className="h-4 w-4 text-primary flex-shrink-0" />
                  </button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-3 bg-[var(--background)] border border-zinc-800 rounded-xl shadow-2xl" align="start">
                  <CalendarPicker
                    mode="single"
                    selected={toDate ?? undefined}
                    onSelect={handleSelectToDate}
                    disabled={isToDateDisabled}
                    defaultMonth={toDate ?? today}
                    startMonth={fromDate ?? undefined}
                    className="text-white "
                  />
                </PopoverContent>
              </Popover>
            </div>
          </div>

          {/* Action Buttons Container: 2 columns on mobile, flex on desktop */}
          <div className="grid grid-cols-2 gap-3 w-full md:w-auto md:flex md:gap-4">
            <Button
              onClick={handleApplyFilters}
              disabled={!!dateRangeError || loading}
              className="w-full md:w-auto bg-gradient-primary hover:bg-gradient-primary-hover text-[var(--button-text)] font-black uppercase text-xs h-11 rounded-xl px-6 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {loading && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
              Apply Range
            </Button>
            <Button
              onClick={() => setQuickDateRange("all")}
              variant="outline"
              className="w-full md:w-auto font-bold uppercase text-xs h-11 rounded-xl px-6"
            >
              Clear Filters
            </Button>
          </div>

        </div>

        {/* Validation message - the pickers disable these days, so this only
            shows if a range was set some other way */}
        {dateRangeError && (
          <p
            role="alert"
            className="flex items-center gap-2 text-xs font-bold text-red-400 bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2"
          >
            <ShieldAlert className="h-4 w-4 flex-shrink-0" />
            {dateRangeError}
          </p>
        )}
      </Card>

      {/* The date pickers stay visible and keep their value - switching back to
          any other tab should return to the range the user had set - but they do
          not apply here, and saying so beats letting staff conclude the filter is
          broken. */}
      {isAttentionTab && (
        <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/30 bg-amber-500/5 px-4 py-3">
          <AlertTriangle className="h-4 w-4 text-amber-400 flex-shrink-0 mt-0.5" />
          <p className="text-sm text-amber-200/90 leading-relaxed">
            <span className="font-bold">Showing checked-out bookings that need follow-up, across all dates.</span>{" "}
            Completed sessions with an outstanding balance stay here until settled.
            The date range above does not apply to this tab.
          </p>
        </div>
      )}

      {/* Search and view, then the categories they apply to */}
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-content" />
            <Input
              placeholder="Search by name, phone, or booking number... (auto-search)"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-10 bg-[var(--surface)] border-[#27272a] text-white h-10 text-sm"
            />
            {loading && (
              <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-primary animate-spin" />
            )}
          </div>

          {/* View Mode Toggle */}
          <div className="flex bg-[var(--surface)] border border-[#27272a] rounded-lg overflow-hidden self-start sm:self-auto">
            <button
              onClick={() => setViewMode("list")}
              className={`p-2 transition-colors ${viewMode === "list"
                  ? "bg-primary text-black"
                  : "text-secondary-content hover:text-white"
                }`}
              title="List View"
            >
              <List className="h-4 w-4" />
            </button>
            <button
              onClick={() => setViewMode("grid")}
              className={`p-2 transition-colors ${viewMode === "grid"
                  ? "bg-primary text-black"
                  : "text-secondary-content hover:text-white"
                }`}
              title="Grid View"
            >
              <Grid3x3 className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex gap-2 overflow-x-auto scrollbar-none w-full">
          {filterTabs.map((tab) => {
            const isActive = activeStatusFilter === tab.id;
            /* The attention tab carries amber when it has anything in it, so an
               unfinished booking is visible without opening the tab. At zero it
               looks like every other tab - nothing to chase. */
            const isAlerting = tab.id === "attention" && tab.count > 0;

            return (
              <button
                key={tab.id}
                onClick={() => handleFilterChange(tab.id)}
                className={`px-4 py-2 text-min font-black uppercase border rounded-lg transition-all whitespace-nowrap flex items-center gap-1.5 ${isActive
                    ? isAlerting
                      ? "bg-amber-500 text-black border-transparent"
                      : "bg-primary text-black border-transparent"
                    : isAlerting
                      ? "bg-amber-500/10 border-amber-500/40 text-amber-300 hover:border-amber-500/70"
                      : "bg-[var(--surface)] border-[#27272a] text-secondary-content hover:border-zinc-700"
                  }`}
              >
                {isAlerting && <AlertTriangle className="h-3.5 w-3.5" />}
                {tab.label}
                <span className={isActive ? "text-black/70" : isAlerting ? "text-amber-300/70" : "text-secondary-content"}>
                  ({tab.count})
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Bookings List/Grid */}
      {loading ? (
        <div className="h-96 flex items-center justify-center">
          <BreakpointLoader size="lg" text="Loading Bookings..." />
        </div>
      ) : bookings.length === 0 ? (
        <Card className="bg-[var(--surface)] border-[#27272a] p-12">
          <div className="text-center space-y-2">
            <ReceiptIndianRupee className="h-12 w-12 text-zinc-700 mx-auto" />
            <h3 className="text-lg font-black text-muted-content uppercase">No Bookings Found</h3>
            <p className="text-sm text-muted-content">No bookings match your current filters.</p>
          </div>
        </Card>
      ) : viewMode === "grid" ? (
        <BookingsGrid
          customerGroups={customerGroups}
          onBookingClick={(booking) => setSelectedBooking(booking)}
          onCheckIn={handleCheckIn}
          onCheckOut={handleCheckOut}
          onCancel={(booking) => {
            setCancelReason("");
            setCancelTarget(booking);
          }}
          canCancel={canCancelBooking}
          onMarkRefunded={handleMarkRefunded}
          needsRefund={needsRefund}
          onAddFood={(booking) => {
            setSelectedBooking(booking);
            setOpenFoodModal(true);
          }}
          onAddAccessory={(booking) => {
            setSelectedBooking(booking);
            setOpenAccessoryModal(true);
          }}
          onPlannedEndSaved={() => refreshAll()}
          onCheckoutBilling={handleCheckoutBillingClick}
          isPending={isPending}
          busyBookingAction={busyBookingAction}
          liveNow={liveNow}
        />
      ) : (
        <Card className="bg-[var(--surface)] border-[#27272a] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-[var(--background)] border-b border-[#27272a]">
                <tr>
                  <th className="py-4 px-4 text-left text-label text-muted-content">
                    Booking #
                  </th>
                  <th className="py-4 px-4 text-left text-label text-muted-content">
                    Customer
                  </th>
                  <th className="py-4 px-4 text-left text-label text-muted-content">
                    Device
                  </th>
                  <th className="py-4 px-4 text-left text-label text-muted-content">
                    Date & Time
                  </th>
                  <th className="py-4 px-4 text-left text-label text-muted-content">
                    Amount
                  </th>
                  <th className="py-4 px-4 text-left text-label text-muted-content">
                    Payment
                  </th>
                  <th className="py-4 px-4 text-left text-label text-muted-content">
                    Status
                  </th>
                  <th className="py-4 px-4 text-right text-label text-muted-content">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#27272a]">
                {customerGroups.map((group) => {
                  const isExpanded = expandedCustomers.has(group.phone);
                  const isSingleBooking = group.count === 1;
                  const firstBooking = group.earliestBooking;
                  const firstSlot = firstBooking.booking_device_slots?.[0];
                  const firstLiveEstimate = liveEstimates.get(firstBooking.id);

                  return (
                    <Fragment key={`group-${group.phone}`}>
                      {/* Parent Row - Customer Summary */}
                      <tr
                        className={`group hover:bg-[var(--surface-hover)] transition-colors ${!isSingleBooking ? 'cursor-pointer' : ''}`}
                        onClick={() => !isSingleBooking && toggleCustomerExpansion(group.phone)}
                      >
                        <td className="py-4 px-4">
                          <div className="flex items-center gap-2">
                            {!isSingleBooking && (
                              <button
                                onClick={() => toggleCustomerExpansion(group.phone)}
                                className="text-secondary-content hover:text-primary transition-colors"
                              >
                                {isExpanded ? (
                                  <ChevronDown className="h-4 w-4" />
                                ) : (
                                  <ChevronRight className="h-4 w-4" />
                                )}
                              </button>
                            )}
                            <div>
                              <p className="text-sm font-black text-primary font-mono">
                                {isSingleBooking ? (
                                  <Link
                                    href={`/admin/bookings/${firstBooking.id}`}
                                    className="hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
                                    aria-label={`View booking ${firstBooking.booking_number} details`}
                                  >
                                    {firstBooking.booking_number}
                                  </Link>
                                ) : `${group.count} Bookings`}
                              </p>
                              <p className="text-min text-secondary-content mt-0.5">
                                {new Date(firstBooking.created_at).toLocaleDateString()}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="py-4 px-4">
                          <div className="flex items-center gap-2">
                            <div>
                              <p className="text-sm font-bold text-data-visible">{group.customerName}</p>
                              <p className="text-sm-readable text-secondary-content font-mono">{group.phone}</p>
                            </div>
                            {!isSingleBooking && (
                              <span className="bg-gradient-primary text-black text-[11px] font-black px-2 py-0.5 rounded-full">
                                ×{group.count}
                              </span>
                            )}
                            {group.hasBackToBack && (
                              <span className="bg-gradient-secondary text-white text-[11px] font-black px-2 py-0.5 rounded-full flex items-center gap-1">
                                <Link2 className="h-2.5 w-2.5" />
                                B2B
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-4 px-4">
                          {isSingleBooking ? (
                            firstSlot ? (
                              <>
                                <p className="text-sm font-bold text-data-visible">
                                  {firstSlot.device_type}
                                </p>
                                <p className="text-sm-readable text-secondary-content">
                                  Station #{firstSlot.device_station_number}
                                </p>
                              </>
                            ) : firstBooking.walk_in_device_type_name ? (
                              <>
                                <p className="text-sm font-bold text-data-visible">
                                  {firstBooking.walk_in_device_type_name}
                                </p>
                                <p className="text-sm-readable text-secondary-content">
                                  Station on check-in
                                </p>
                              </>
                            ) : (
                              <div className="flex items-center gap-1.5">
                                <UtensilsCrossed className="h-4 w-4 text-amber-400" />
                                <div>
                                  <p className="text-sm font-bold text-amber-400">Food Only</p>
                                  <p className="text-xs text-secondary-content">
                                    {firstBooking.booking_food_items?.length || 0} item(s)
                                  </p>
                                </div>
                              </div>
                            )
                          ) : (
                            <p className="text-sm-readable text-secondary-content">Multiple devices</p>
                          )}
                        </td>
                        <td className="py-4 px-4">
                          {isSingleBooking ? (
                            firstSlot ? (
                              <>
                                {!firstBooking.billed_on_actual_time && (
                                  <p className="text-sm font-bold text-data-visible">
                                    {new Date(firstSlot.slot_date).toLocaleDateString()}
                                  </p>
                                )}
                                <div className="text-sm-readable text-secondary-content">
                                  <BookingTimingCell
                                    booking={firstBooking}
                                    slot={firstSlot}
                                    onPlannedEndSaved={() => refreshAll()}
                                  />
                                </div>
                              </>
                            ) : (
                              <>
                                {!firstBooking.billed_on_actual_time && (
                                  <p className="text-sm font-bold text-data-visible">
                                    {new Date(firstBooking.created_at).toLocaleDateString()}
                                  </p>
                                )}
                                <div className="text-sm-readable text-secondary-content">
                                  {/* A walk-in waiting for check-in has no slot yet, so this
                                      is the only row that ever shows its creation time - and
                                      it says so rather than passing it off as a start time. */}
                                  <BookingTimingCell
                                    booking={firstBooking}
                                    slot={null}
                                    onPlannedEndSaved={() => refreshAll()}
                                  />
                                </div>
                              </>
                            )
                          ) : (
                            <p className="text-sm-readable text-secondary-content italic">Multiple slots</p>
                          )}
                        </td>
                        <td className="py-4 px-4">
                          <p className="text-sm font-black text-date-visible">₹{formatCurrency(group.totalAmount)}</p>
                          <BookingTotalSplit
                            deviceAmount={group.totalDevice}
                            foodAmount={group.totalFood}
                            accessoriesAmount={group.totalAccessories}
                          />
                        </td>
                        <td className="py-4 px-4">
                          {isSingleBooking ? (
                            <PaymentStatusBadge
                              status={firstBooking.payment_status || 'pending'}
                              bookingStatus={firstBooking.status}
                              size="md"
                              amountPaid={firstBooking.amount_paid}
                              balanceDue={firstLiveEstimate
                                ? Math.max(0, firstLiveEstimate.totalAmount - Number(firstBooking.amount_paid || 0))
                                : firstBooking.balance_due}
                            />
                          ) : (
                            <p className="text-sm-readable text-secondary-content italic">-</p>
                          )}
                        </td>
                        <td className="py-4 px-4">
                          {isSingleBooking ? (
                            <div className="space-y-1.5">
                              <BookingStatusBadge status={firstBooking.status} size="md" />
                              <AttentionBadges booking={firstBooking} compact />
                            </div>
                          ) : (
                            <p className="text-sm-readable text-secondary-content italic">-</p>
                          )}
                        </td>
                        <td className="py-4 px-4" onClick={(e) => e.stopPropagation()}>
                          {isSingleBooking && (
                            <div className="flex justify-end gap-2">
                              {firstBooking.status === "confirmed" && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => handleCheckIn(firstBooking.id, firstBooking.booking_number, firstBooking)}
                                  disabled={isPending || busyBookingAction?.bookingId === firstBooking.id}
                                  className="h-8 w-8 p-0 text-green-400 hover:text-green-300 hover:bg-green-500/10"
                                  title="Check In"
                                >
                                  {busyBookingAction?.bookingId === firstBooking.id && busyBookingAction?.action === "check_in"
                                    ? <Loader2 className="h-4 w-4 animate-spin" />
                                    : <UserCheck className="h-4 w-4" />}
                                </Button>
                              )}
                              {firstBooking.status === "checked_in" && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => handleCheckOut(firstBooking.id, firstBooking.booking_number, firstBooking)}
                                  disabled={isPending || busyBookingAction?.bookingId === firstBooking.id}
                                  className="h-8 w-8 p-0 text-blue-400 hover:text-blue-300 hover:bg-blue-500/10"
                                  title="Check Out"
                                >
                                  {busyBookingAction?.bookingId === firstBooking.id && busyBookingAction?.action === "check_out"
                                    ? <Loader2 className="h-4 w-4 animate-spin" />
                                    : <LogOut className="h-4 w-4" />}
                                </Button>
                              )}
                              {canCancelBooking(firstBooking) && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => {
                                    setCancelReason("");
                                    setCancelTarget(firstBooking);
                                  }}
                                  disabled={isPending}
                                  className="h-8 w-8 p-0 text-red-400 hover:text-red-300 hover:bg-red-500/10"
                                  title="Cancel Booking"
                                >
                                  <Ban className="h-4 w-4" />
                                </Button>
                              )}
                              {firstBooking.status !== "cancelled" &&
                                firstBooking.payment_status !== "paid" &&
                                firstBooking.payment_status !== "refunded" &&
                                (firstBooking.status === "confirmed" ||
                                  firstBooking.status === "checked_in" ||
                                  firstBooking.status === "completed") && (
                                <>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => {
                                      setSelectedBooking(firstBooking);
                                      setOpenAccessoryModal(true);
                                    }}
                                    className="h-8 w-8 p-0 text-violet-400 hover:text-violet-300 hover:bg-violet-500/10"
                                    title="Add Accessories"
                                  >
                                    <ShoppingBag className="h-4 w-4" />
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => {
                                      setSelectedBooking(firstBooking);
                                      setOpenFoodModal(true);
                                    }}
                                    className="h-8 w-8 p-0 text-primary hover:text-primary-hover hover:bg-primary/10"
                                    title="Add Food"
                                  >
                                    <UtensilsCrossed className="h-4 w-4" />
                                  </Button>
                                </>
                              )}
                              {/* Still reachable once a session is checked out and owes money. */}
                              {(firstBooking.status === "confirmed" ||
                                firstBooking.status === "checked_in" ||
                                Number(firstBooking.balance_due || 0) > 0.01) && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  disabled={!canOpenCheckoutBilling(firstBooking) || busyBookingAction?.bookingId === firstBooking.id}
                                  onClick={() => handleCheckoutBillingClick(firstBooking.id)}
                                  className="h-8 w-8 p-0 text-yellow-400 hover:text-yellow-300 hover:bg-yellow-500/10 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-yellow-400"
                                  title={canOpenCheckoutBilling(firstBooking) ? "Checkout & Billing" : "Check out first before billing"}
                                >
                                  {busyBookingAction?.bookingId === firstBooking.id && busyBookingAction?.action === "billing"
                                    ? <Loader2 className="h-4 w-4 animate-spin" />
                                    : <CreditCard className="h-4 w-4" />}
                                </Button>
                              )}
                              {needsRefund(firstBooking) && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => handleMarkRefunded(firstBooking)}
                                  disabled={isPending}
                                  className="h-8 w-8 p-0 text-amber-400 hover:text-amber-300 hover:bg-amber-500/10"
                                  title="Mark as refunded"
                                >
                                  <Undo2 className="h-4 w-4" />
                                </Button>
                              )}
                              {isAdmin && canDeleteBooking(firstBooking) && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => setDeleteTarget(firstBooking)}
                                  className="h-8 w-8 p-0 text-red-400 hover:bg-red-500/10 hover:text-red-300"
                                  title={`Delete booking ${firstBooking.booking_number}`}
                                  aria-label={`Delete booking ${firstBooking.booking_number}`}
                                >
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              )}
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => setSelectedBooking(firstBooking)}
                                className="h-8 w-8 p-0 text-muted-content hover:text-white"
                                title="View Details"
                              >
                                <Eye className="h-4 w-4" />
                              </Button>
                            </div>
                          )}
                        </td>
                      </tr>

                      {/* Child Rows - Individual Bookings (when expanded) */}
                      {!isSingleBooking && isExpanded && group.bookings.map((booking, index) => {
                        const deviceSlot = booking.booking_device_slots?.[0];
                        const liveEstimate = liveEstimates.get(booking.id);
                        return (
                          <tr key={booking.id} className="bg-[var(--background)] hover:bg-[var(--surface)] transition-colors border-l-4 border-l-primary/30">
                            <td className="py-3 px-4 pl-12">
                              <Link
                                href={`/admin/bookings/${booking.id}`}
                                className="text-sm font-black text-primary font-mono hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
                                aria-label={`View booking ${booking.booking_number} details`}
                              >
                                {booking.booking_number}
                              </Link>
                              <p className="text-min text-secondary-content mt-0.5">
                                Booking #{index + 1}
                              </p>
                            </td>
                            <td className="py-3 px-4">
                              <p className="text-sm-readable text-secondary-content">Same customer</p>
                            </td>
                            <td className="py-3 px-4">
                              <p className="text-sm font-bold text-date-visible">
                                {deviceSlot?.device_type || booking.walk_in_device_type_name || "N/A"}
                              </p>
                              <p className="text-sm-readable text-secondary-content">
                                {deviceSlot?.device_station_number
                                  ? `Station #${deviceSlot.device_station_number}`
                                  : booking.walk_in_device_type_name
                                    ? "Station on check-in"
                                    : "Station #N/A"}
                              </p>
                            </td>
                            <td className="py-3 px-4">
                              {!booking.billed_on_actual_time && (
                                <p className="text-sm font-bold text-date-visible">
                                  {deviceSlot?.slot_date
                                    ? new Date(deviceSlot.slot_date).toLocaleDateString()
                                    : booking.checked_in_at
                                      ? new Date(`${arenaDate(new Date(booking.checked_in_at))}T00:00:00`).toLocaleDateString()
                                      : new Date(booking.created_at).toLocaleDateString()}
                                </p>
                              )}
                              <div className="text-sm-readable text-secondary-content">
                                <BookingTimingCell
                                  booking={booking}
                                  slot={deviceSlot}
                                  onPlannedEndSaved={() => refreshAll()}
                                />
                              </div>
                            </td>
                            <td className="py-3 px-4">
                              <p className="text-sm font-black text-data-visible">₹{formatCurrency(liveEstimate?.totalAmount ?? booking.total_amount)}</p>
                              <BookingTotalSplit
                                deviceAmount={Math.max(0, (liveEstimate?.deviceSubtotal ?? Number(booking.device_subtotal || 0)) - (Number(booking.subscription_discount || 0) + Number(booking.promo_discount || 0) + Number(booking.happy_hour_discount || 0) + Number(booking.hour_pass_discount || 0)))}
                                foodAmount={Number(booking.food_subtotal || 0)}
                                accessoriesAmount={Number(booking.accessories_subtotal || 0)}
                              />
                            </td>
                            <td className="py-3 px-4">
                              <PaymentStatusBadge
                                status={booking.payment_status || 'pending'}
                                bookingStatus={booking.status}
                                size="md"
                                amountPaid={booking.amount_paid}
                                balanceDue={liveEstimate
                                  ? Math.max(0, liveEstimate.totalAmount - Number(booking.amount_paid || 0))
                                  : booking.balance_due}
                              />
                            </td>
                            <td className="py-3 px-4">
                              <div className="space-y-1.5">
                                <BookingStatusBadge status={booking.status} size="md" />
                                <AttentionBadges booking={booking} compact />
                              </div>
                            </td>
                            <td className="py-3 px-4" onClick={(e) => e.stopPropagation()}>
                              <div className="flex justify-end gap-2">
                                {booking.status === "confirmed" && (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => handleCheckIn(booking.id, booking.booking_number, booking)}
                                    disabled={isPending || busyBookingAction?.bookingId === booking.id}
                                    className="h-8 w-8 p-0 text-green-400 hover:text-green-300 hover:bg-green-500/10"
                                    title="Check In"
                                  >
                                    {busyBookingAction?.bookingId === booking.id && busyBookingAction?.action === "check_in"
                                      ? <Loader2 className="h-4 w-4 animate-spin" />
                                      : <UserCheck className="h-4 w-4" />}
                                  </Button>
                                )}
                                {canCancelBooking(booking) && (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => {
                                      setCancelReason("");
                                      setCancelTarget(booking);
                                    }}
                                    disabled={isPending || busyBookingAction?.bookingId === booking.id}
                                    className="h-8 w-8 p-0 text-red-400 hover:text-red-300 hover:bg-red-500/10"
                                    title="Cancel Booking"
                                  >
                                    <Ban className="h-4 w-4" />
                                  </Button>
                                )}
                                {booking.status === "checked_in" && (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => handleCheckOut(booking.id, booking.booking_number, booking)}
                                    disabled={isPending || busyBookingAction?.bookingId === booking.id}
                                    className="h-8 w-8 p-0 text-blue-400 hover:text-blue-300 hover:bg-blue-500/10"
                                    title="Check Out"
                                  >
                                    {busyBookingAction?.bookingId === booking.id && busyBookingAction?.action === "check_out"
                                      ? <Loader2 className="h-4 w-4 animate-spin" />
                                      : <LogOut className="h-4 w-4" />}
                                  </Button>
                                )}
                                {booking.status !== "cancelled" &&
                                  booking.payment_status !== "paid" &&
                                  booking.payment_status !== "refunded" &&
                                  (booking.status === "confirmed" ||
                                    booking.status === "checked_in" ||
                                    booking.status === "completed") && (
                                  <>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      onClick={() => {
                                        setSelectedBooking(booking);
                                        setOpenAccessoryModal(true);
                                      }}
                                      className="h-8 w-8 p-0 text-violet-400 hover:text-violet-300 hover:bg-violet-500/10"
                                      title="Add Accessories"
                                    >
                                      <ShoppingBag className="h-4 w-4" />
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      onClick={() => {
                                        setSelectedBooking(booking);
                                        setOpenFoodModal(true);
                                      }}
                                      className="h-8 w-8 p-0 text-primary hover:text-primary-hover hover:bg-primary/10"
                                      title="Add Food"
                                    >
                                      <UtensilsCrossed className="h-4 w-4" />
                                    </Button>
                                  </>
                                )}
                                {/* Still reachable once a session is checked out and owes money. */}
                                {(booking.status === "confirmed" ||
                                  booking.status === "checked_in" ||
                                  Number(booking.balance_due || 0) > 0.01) && (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    disabled={!canOpenCheckoutBilling(booking) || busyBookingAction?.bookingId === booking.id}
                                    onClick={() => handleCheckoutBillingClick(booking.id)}
                                    className="h-8 w-8 p-0 text-yellow-400 hover:text-yellow-300 hover:bg-yellow-500/10 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-yellow-400"
                                    title={canOpenCheckoutBilling(booking) ? "Checkout & Billing" : "Check out first before billing"}
                                  >
                                    {busyBookingAction?.bookingId === booking.id && busyBookingAction?.action === "billing"
                                      ? <Loader2 className="h-4 w-4 animate-spin" />
                                      : <CreditCard className="h-4 w-4" />}
                                  </Button>
                                )}
                                {needsRefund(booking) && (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => handleMarkRefunded(booking)}
                                    disabled={isPending}
                                    className="h-8 w-8 p-0 text-amber-400 hover:text-amber-300 hover:bg-amber-500/10"
                                    title="Mark as refunded"
                                  >
                                    <Undo2 className="h-4 w-4" />
                                  </Button>
                                )}
                                {isAdmin && canDeleteBooking(booking) && (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => setDeleteTarget(booking)}
                                    className="h-8 w-8 p-0 text-red-400 hover:bg-red-500/10 hover:text-red-300"
                                    title={`Delete booking ${booking.booking_number}`}
                                    aria-label={`Delete booking ${booking.booking_number}`}
                                  >
                                    <Trash2 className="h-4 w-4" />
                                  </Button>
                                )}
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => setSelectedBooking(booking)}
                                  className="h-8 w-8 p-0 text-muted-content hover:text-white"
                                  title="View Details"
                                >
                                  <Eye className="h-4 w-4" />
                                </Button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Booking Detail Modal */}
      <BookingDetailModal
        bookingId={selectedBooking?.id || null}
        open={!!selectedBooking}
        onClose={handleBookingDetailClose}
        onUpdate={() => {
          refreshAll();
        }}
        openFoodModalDirectly={openFoodModal}
        openAccessoryModalDirectly={openAccessoryModal}
        openSharedParticipantBilling={participantBillingBookingId === selectedBooking?.id}
        onPendingPayment={async (bookingId, balanceDue, bookingNumber) => {
          // Show the pending payment modal (from checkout attempt)
          const billingResult = await getBookingBillingDetails(bookingId);
          setPendingPaymentModal({
            open: true,
            bookingId,
            balanceDue,
            bookingNumber,
            isCheckout: true,
            walletBalance: Number(billingResult.booking?.wallet_balance || 0),
            paymentRequestId: crypto.randomUUID()
          });
        }}
      />

      {/* Pending Payment Confirmation Dialog */}
      <Dialog open={pendingPaymentModal.open} onOpenChange={(open) => {
        if (!open) {
          setPendingPaymentModal({ open: false, bookingId: null, balanceDue: 0, bookingNumber: "", isCheckout: false, walletBalance: 0, paymentRequestId: "" });
        }
      }}>
        <DialogContent className="bg-[var(--background)] border-2 border-amber-500/50 text-white max-w-md max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-xl font-black uppercase tracking-tight flex items-center gap-2 text-amber-400">
              <AlertCircle className="h-5 w-5" />
              Pending Payment
            </DialogTitle>
            <DialogDescription className="text-secondary-content">
              This booking has an outstanding balance that needs to be settled.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-4">
            {/* Booking Info */}
            <div className="bg-zinc-900 border border-zinc-800 rounded-lg p-4">
              <p className="text-xs text-secondary-content uppercase mb-1">Booking Number</p>
              <p className="text-base font-black text-primary font-mono">{pendingPaymentModal.bookingNumber}</p>
            </div>

            {/* Pending Amount */}
            <div className="bg-gradient-to-br from-amber-500/20 to-red-500/20 border-2 border-amber-500/40 rounded-lg p-6 text-center">
              <p className="text-xs text-amber-400/80 uppercase tracking-wider mb-2">Outstanding Balance</p>
              <p className="text-4xl font-black text-amber-400">
                ₹{pendingPaymentModal.balanceDue.toFixed(2)}
              </p>
              <p className="text-xs text-amber-300/60 mt-2">You can record a partial payment; the remaining balance will appear in Due Payments.</p>
            </div>

            {/* Manual discount is applied before the split and payment are recorded. */}
            <div className="bg-zinc-900 border border-zinc-800 rounded-lg p-4 space-y-2">
              <Label htmlFor="checkout-manual-discount" className="text-xs font-black uppercase text-secondary-content">Discount</Label>
              <div className="flex items-center gap-2">
                <Input
                  id="checkout-manual-discount"
                  type="number"
                  min="0"
                  max={checkoutDiscountKind === "percentage" ? "100" : undefined}
                  step="0.01"
                  value={checkoutDiscountValue}
                  onChange={(event) => setCheckoutDiscountValue(event.target.value)}
                  placeholder="Enter amount"
                  className="min-w-0 bg-zinc-800 border-zinc-700 text-white h-10"
                />
                <Button type="button" variant="outline" disabled={isPending || isApplyingCheckoutDiscount} onClick={() => setCheckoutDiscountKind(checkoutDiscountKind === "value" ? "percentage" : "value")} className="h-10 border-zinc-700 text-white whitespace-nowrap">
                  {checkoutDiscountKind === "value" ? "₹ Value" : "% Percent"}
                </Button>
                <Button type="button" disabled={isPending || isApplyingCheckoutDiscount} onClick={handleApplyCheckoutDiscount} className="h-10">{isApplyingCheckoutDiscount ? <Loader2 className="h-4 w-4 animate-spin" /> : "Apply"}</Button>
              </div>
              {checkoutDiscountKind === "percentage" && <p className="text-xs text-zinc-500">Enter a percentage from 0 to 100.</p>}
            </div>

            {/* Warning Message */}
            <div className="bg-amber-950/50 border border-amber-900/50 rounded-lg p-3 flex items-start gap-2">
              <AlertCircle className="h-4 w-4 text-amber-400 flex-shrink-0 mt-0.5" />
              <p className="text-xs text-amber-200">
                Mark this payment as received to proceed with checkout
              </p>
            </div>

            <SplitPaymentSection
              value={paymentSplit}
              onChange={setPaymentSplit}
              balanceDue={pendingPaymentModal.balanceDue}
              walletBalance={pendingPaymentModal.walletBalance}
              disabled={isPending}
              className="bg-zinc-900 border border-zinc-800 rounded-lg p-4 space-y-3"
            />
          </div>

          <DialogFooter className="flex gap-2">
            <Button
              onClick={() => setPendingPaymentModal({ open: false, bookingId: null, balanceDue: 0, bookingNumber: "", isCheckout: false, walletBalance: 0, paymentRequestId: "" })}
              variant="ghost"
              className="flex-1 border border-zinc-800 text-muted-content hover:text-white font-bold uppercase text-xs h-10 rounded-lg"
            >
              Cancel
            </Button>
            <Button
              onClick={handleMarkAsPaidAndProceed}
              disabled={isPending}
              className="flex-1 bg-green-600 hover:bg-green-700 text-white font-black uppercase text-xs h-10 rounded-lg"
            >
              {isPending ? (
                <Loader2 className="h-4 w-4 animate-spin mr-2" />
              ) : (
                <CheckCircle2 className="h-4 w-4 mr-2" />
              )}
              {isPartialPaymentSplit(paymentSplit, pendingPaymentModal.balanceDue)
                ? "Mark as Partially Paid"
                : "Mark as Paid"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Start a waiting walk-in, retaining any start time entered when it was
          first created if the floor was full at that time. */}
      <Dialog
        open={!!checkInTarget}
        onOpenChange={(open) => {
          if (!open) {
            setCheckInTarget(null);
            setCheckInPlannedEnd("");
            setCheckInStations([]);
            setCheckInStationId("");
            setCheckInNeedsStation(false);
          }
        }}
      >
        <DialogContent className="bg-[var(--background)] border-green-500/30 max-w-md">
          <DialogHeader>
            <DialogTitle className="text-xl font-black uppercase text-white flex items-center gap-2">
              <LogIn className="h-5 w-5 text-green-400" />
              Check In
            </DialogTitle>
            <DialogDescription className="text-sm text-secondary-content">
              {checkInTarget?.billed_on_actual_time
                ? <>{checkInTarget?.walk_in_pending_start_time
                    ? `Billing starts at ${formatDbTime(String(checkInTarget.walk_in_pending_start_time))} as entered on the new walk-in form.`
                    : "The clock starts now."} The bill is worked out at checkout from the time actually played.</>
                : "Choose the Medium Snooker table for this customer, then confirm check-in."}
            </DialogDescription>
          </DialogHeader>

          {checkInTarget && (
            <div className="space-y-4">
              <div className="bg-[var(--surface)] border border-[#27272a] rounded-lg p-4 space-y-1">
                <p className="text-sm font-black text-primary font-mono">
                  {checkInTarget.booking_number}
                </p>
                <p className="text-sm text-white">{checkInTarget.customer_name}</p>
                <p className="text-label">
                  {checkInTarget.walk_in_device_type_name || checkInTarget.booking_device_slots?.[0]?.device_type || "Walk-in session"}
                </p>
              </div>

              {loadingCheckInStations && (
                <div className="flex items-center gap-2 text-xs text-secondary-content">
                  <Loader2 className="h-4 w-4 animate-spin text-primary" />
                  Loading station assignment...
                </div>
              )}

              {checkInNeedsStation && (
                <div className="space-y-2">
                  <Label className="text-label text-muted-content">
                    {checkInDeviceTypeName === "ps5" ? "Assign PS5 Station" : checkInDeviceTypeName === "medium_snooker" ? "Assign Medium Snooker Table" : "Assign Station"}
                  </Label>
                  {checkInStations.length > 0 ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {checkInStations.map((station, index) => {
                        const isSelected = checkInStationId === station.id;
                        return (
                          <button
                            key={station.id}
                            type="button"
                            onClick={() => setCheckInStationId(station.id)}
                            aria-pressed={isSelected}
                            className={`rounded-xl border-2 p-4 text-left transition-colors ${isSelected
                              ? "border-primary bg-primary/10"
                              : "border-zinc-800 bg-[var(--surface)] hover:border-zinc-600"
                              }`}
                          >
                            <span className={`block text-sm font-black uppercase ${isSelected ? "text-primary" : "text-white"}`}>
                              {stationShortLabel(checkInDeviceTypeName, index)}
                            </span>
                            <span className="mt-1 block text-xs text-muted-content">{station.station_number}</span>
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

              {checkInTarget?.billed_on_actual_time && <div className="space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <Label className="text-label text-muted-content">
                    Planned end <span className="text-muted-content/60">(optional)</span>
                  </Label>
                  {/* The selects cannot go back to "--" on their own once a value
                      is set, so a time chosen by mistake needs a way off. */}
                  {checkInPlannedEnd && (
                    <button
                      type="button"
                      onClick={() => setCheckInPlannedEnd("")}
                      className="text-[11px] font-black uppercase tracking-wide text-zinc-500 transition-colors hover:text-white"
                    >
                      Clear
                    </button>
                  )}
                </div>

                <TimeOfDayField
                  name="checkInPlannedEnd"
                  label="Planned end"
                  defaultValue={checkInPlannedEnd}
                  onChange={setCheckInPlannedEnd}
                />

                {!checkInPlannedEnd ? (
                  <p className="text-[11px] leading-relaxed text-muted-content">
                    With no planned finish, the station is held for 1 hour plus a 30-minute buffer (90 minutes total). Add a planned finish to hold it longer.
                  </p>
                ) : checkInPlannedEndCheck?.ok ? (
                  <p className="text-[11px] font-bold text-emerald-400">
                    Held until {formatDbTime(checkInPlannedEndCheck.session.end.clock)} ·{" "}
                    {formatPlayedDuration(checkInPlannedEndCheck.session.plannedMinutes)}
                  </p>
                ) : (
                  <p className="text-[11px] font-bold text-amber-500">
                    {checkInPlannedEndCheck?.error}
                  </p>
                )}
              </div>}
            </div>
          )}

          <DialogFooter className="flex gap-2">
            <Button
              onClick={() => {
                setCheckInTarget(null);
                setCheckInPlannedEnd("");
              }}
              variant="ghost"
              className="flex-1 border border-zinc-800 text-muted-content hover:text-white font-bold uppercase text-xs h-10 rounded-lg"
            >
              Cancel
            </Button>
            <Button
              onClick={() => checkInTarget?.billed_on_actual_time
                ? startWalkInSession(
                    checkInTarget.id,
                    checkInPlannedEndCheck?.ok ? checkInPlannedEndCheck.session.end.clock : null,
                    checkInNeedsStation ? checkInStationId : null
                  )
                : checkInMediumBooking()
              }
              disabled={
                isPending ||
                loadingCheckInStations ||
                (checkInNeedsStation && !checkInStationId) ||
                (checkInTarget?.billed_on_actual_time && !!checkInPlannedEnd && !checkInPlannedEndCheck?.ok)
              }
              className="flex-1 bg-gradient-primary hover:bg-gradient-primary-hover text-[var(--button-text)] font-black uppercase text-xs h-10 rounded-lg disabled:opacity-50"
            >
              {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : checkInTarget?.billed_on_actual_time ? "Start Session" : "Check In"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Admin-only permanent deletion from the booking table. */}
      <Dialog
        open={!!deleteTarget}
        onOpenChange={(open) => { if (!open && !deletingBooking) setDeleteTarget(null); }}
      >
        <DialogContent className="max-w-md border-red-900/60 bg-[var(--background)]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-xl font-black text-white">
              <Trash2 className="h-5 w-5 text-red-400" /> Delete Booking
            </DialogTitle>
            <DialogDescription className="text-secondary-content">
              Permanently delete booking {deleteTarget?.booking_number} and its booking details? This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex gap-2">
            <Button
              variant="ghost"
              onClick={() => setDeleteTarget(null)}
              disabled={deletingBooking}
              className="flex-1 text-muted-content hover:text-white"
            >
              Keep Booking
            </Button>
            <Button
              onClick={() => void confirmDeleteBooking()}
              disabled={deletingBooking}
              className="inline-flex flex-1 items-center justify-center gap-2 whitespace-nowrap bg-red-600 font-black text-white hover:bg-red-700"
            >
              {deletingBooking ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
              Delete Booking
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Cancel Booking Confirmation */}
      <Dialog
        open={!!cancelTarget}
        onOpenChange={(open) => {
          if (!open) {
            setCancelTarget(null);
            setCancelReason("");
          }
        }}
      >
        <DialogContent className="bg-[var(--background)] border-red-500/30 max-w-md">
          <DialogHeader>
            <DialogTitle className="text-xl font-black uppercase text-white flex items-center gap-2">
              <Ban className="h-5 w-5 text-red-400" />
              Cancel Booking
            </DialogTitle>
            <DialogDescription className="text-sm text-secondary-content">
              This cannot be undone. The station is released for someone else.
            </DialogDescription>
          </DialogHeader>

          {cancelTarget && (
            <div className="space-y-4">
              <div className="bg-[var(--surface)] border border-[#27272a] rounded-lg p-4 space-y-1">
                <p className="text-sm font-black text-primary font-mono">{cancelTarget.booking_number}</p>
                <p className="text-sm text-white">{cancelTarget.customer_name}</p>
                <p className="text-label">
                  {cancelTarget.booking_device_slots?.[0]
                    ? `${cancelTarget.booking_device_slots[0].device_type} · ${formatDbTimeRange(
                        cancelTarget.booking_device_slots[0].slot_start_time,
                        cancelTarget.booking_device_slots[0].slot_end_time
                      )}`
                    : cancelTarget.walk_in_device_type_name || "No station assigned yet"}
                </p>
              </div>

              {/* Cancelled bookings are left out of every revenue report, so money
                  already taken would simply vanish from the figures if nobody was
                  told to refund it. */}
              {Number(cancelTarget.amount_paid || 0) > 0 && (
                <div className="bg-amber-950/50 border border-amber-900/50 rounded-lg p-3 flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 text-amber-400 flex-shrink-0 mt-0.5" />
                  <p className="text-xs text-amber-200">
                    ₹{formatCurrency(cancelTarget.amount_paid)} has already been collected on this
                    booking. Cancelling leaves it out of the revenue reports - refund it separately.
                  </p>
                </div>
              )}

              <div className="space-y-2">
                <Label className="text-label text-muted-content">Reason (optional)</Label>
                <Input
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  placeholder="Customer called to cancel"
                  maxLength={200}
                  className="bg-[var(--surface)] border-[#27272a] text-white h-10 text-sm"
                />
              </div>
            </div>
          )}

          <DialogFooter className="flex gap-2">
            <Button
              onClick={() => {
                setCancelTarget(null);
                setCancelReason("");
              }}
              variant="ghost"
              className="flex-1 border border-zinc-800 text-muted-content hover:text-white font-bold uppercase text-xs h-10 rounded-lg"
            >
              Keep Booking
            </Button>
            <Button
              onClick={handleCancelBooking}
              disabled={isPending}
              className="flex-1 bg-red-600 hover:bg-red-700 text-white font-black uppercase text-xs h-10 rounded-lg"
            >
              {isPending ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Ban className="h-4 w-4 mr-2" />}
              Cancel Booking
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Checkout & Billing Modal */}
      <CheckoutModal
        bookingId={checkoutBookingId}
        isOpen={openCheckoutModal}
        onClose={() => {
          setOpenCheckoutModal(false);
          setCheckoutBookingId(null);
        }}
        onSuccess={() => {
          refreshAll();
        }}
      />

      {/* Close a running session at the time the customer actually left. */}
      <CheckOutSessionDialog
        open={checkOutTarget !== null}
        fixedBooking={checkOutTarget?.fixedBooking === true}
        onOpenChange={(next) => { if (!next) setCheckOutTarget(null); }}
        loading={isPending}
        target={checkOutTarget}
        onConfirm={confirmWalkInCheckOut}
      />

      <UpcomingFreeSlotsModal
        open={freeSlotsOpen}
        onClose={() => setFreeSlotsOpen(false)}
        onBookWalkIn={() => router.push("/admin/bookings/walk-in")}
      />
    </div>
  );
}
