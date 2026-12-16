"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { BookingStatusBadge } from "./BookingStatusBadge";
import { AttentionPanel } from "./AttentionBadges";
import { BreakpointLoader } from "@/components/shared/BreakpointLoader";
import { SessionTimeline } from "./SessionTimeline";
import { ParticipantCustomerLinkControl } from "./ParticipantCustomerLinkControl";
import { EditCustomerButton } from "@/components/admin/customers/EditCustomerButton";
import { CheckInSessionDialog } from "@/components/admin/bookings/CheckInSessionDialog";
import { bookedSlotEndAt, CheckOutSessionDialog } from "@/components/admin/bookings/CheckOutSessionDialog";
import { canRescheduleAdvanceBooking, RescheduleBookingDialog } from "@/components/admin/bookings/RescheduleBookingDialog";
import { getBookingDetails, checkOutBooking, checkOutAdvanceSharedPlayPayLater, checkOutOnlineBookingAtTime, checkOutWalkInSession, editWalkInCheckoutTime, addFoodToBooking, increaseFoodItemQuantity, decreaseFoodItemQuantity, removeFoodItemFromBooking, getAvailableShopAccessories, addAccessoryToBooking, removeAccessoryItemFromBooking, setWalkInPlannedEnd, setOnlineBookingExpectedFinish, updatePlayerCount, setSharedPlayParticipants, setSharedPlayFrameLosers, finishAndRecordLoserPayFrame, setSharedPlayOnlineCreditParticipant, refreshUnpaidSharedPlayCharges, undoLatestSharedPlayChange, getCustomersForSharedPlay, linkSharedPlayParticipantToCustomer, getSharedPlayParticipantCheckoutQuote, getSharedPlayCheckoutAllQuotes, checkOutSharedPlayParticipant, checkOutAllSharedPlayParticipants, markSharedPlayParticipantBalanceAsPaid, changeBookingStation, changeCheckedInWalkInDevice, changeCheckedInSharedPlayDevice, changeCheckedInWalkInStartTime, getStationOptionsForTypes, deleteBooking } from "@/app/(admin)/admin/bookings/actions";
import { requiresIndividualStationSelection, stationShortLabel } from "@/lib/bookings/stationSelection";
import { getDeviceTypes } from "@/app/(admin)/admin/devices/actions";
import { getMenuItems } from "@/app/(admin)/admin/food/actions";
import { createCustomerAction } from "@/app/(admin)/admin/customers/actions";
import { Label } from "@/components/ui/label";
import { QRCodeSVG } from "qrcode.react";
import {
  User, Phone, Mail, Calendar, Clock, CreditCard, IndianRupee, Pencil, X,
  Loader2, CheckCircle2, LogIn, LogOut, Undo2,
  UtensilsCrossed, ShoppingBag, QrCode, Table2, Gamepad2, Plus, Minus, Search, Filter, Trash2, Play, Pause, UserPlus, ChevronDown, Info, AlertTriangle, Trophy
} from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { formatDbTime, formatDbTimeRange } from "@/lib/utils/timeSlots";
import { arenaClockTime, arenaDate, arenaDateOffset, formatClockTime12h, formatDateForDisplay } from "@/lib/utils/dates";
import { TimeOfDayField } from "@/components/ui/time-of-day-field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatPlayedDuration, isSingleFixedOnlineBooking, playedMinutes, priceSession, resolveBackdatedStartOnDate, resolvePlannedSession } from "@/lib/bookings/walkInSession";
import {
  calculateSharedPlayShares,
  canLinkSharedPlayParticipantCustomer,
  computeSharedPlayPrepaidAllocation,
  formatSharedPlayWalletSurplusNote,
  getParticipantFrameStats,
  getSharedPlayParticipantChargeAmount,
  getFoodAssignableParticipants,
  getSharedPlayFrames,
  getSharedPlaySessions,
  getUnresolvedLoserPayFrames,
  resolveBookingPlayMode,
  resolveSharedPlayOwnerParticipantId,
  type SharedPlayFrame,
} from "@/lib/bookings/sharedPlay";
import type { BookingPlayMode, SharedPlayCustomer, SharedPlayParticipant } from "@/lib/types/shared-play";
import { getUserRole } from "@/lib/auth/roles";
import { roundToTwo } from "@/lib/currency";
import { getArenaSettingsAction } from "@/app/(admin)/admin/settings/actions";

interface BookingDetailModalProps {
  bookingId: string | null;
  open: boolean;
  onClose: () => void;
  onUpdate?: () => void;
  onCheckoutComplete?: () => void;
  openFoodModalDirectly?: boolean;
  openAccessoryModalDirectly?: boolean;
  foodEnabled?: boolean;
  accessoriesEnabled?: boolean;
  walletEnabled?: boolean;
  openSharedParticipantBilling?: boolean;
  onPendingPayment?: (bookingId: string, balanceDue: number, bookingNumber: string) => void;
  /**
   * "modal" (default) renders inside a Dialog, as every existing caller expects.
   * "page" renders the same panel as ordinary page content, for the standalone
   * /admin/bookings/[bookingId] route the dashboard opens in a new tab - so a
   * booking is never a second dialog stacked on the stat modal behind it.
   *
   * The secondary dialogs below (add food, remove item) stay dialogs in
   * both modes: those confirm an action already under way, they are not a second
   * thing to browse.
   */
  variant?: "modal" | "page";
  /** Rendered above the title in page mode - used for the back link. */
  headerSlot?: React.ReactNode;
}

export function BookingDetailModal({ bookingId, open, onClose, onUpdate, onCheckoutComplete, openFoodModalDirectly, openAccessoryModalDirectly, foodEnabled: foodEnabledProp, accessoriesEnabled: accessoriesEnabledProp, walletEnabled: walletEnabledProp, openSharedParticipantBilling, onPendingPayment, variant = "modal", headerSlot }: BookingDetailModalProps) {
  const [loadedArenaFlags, setLoadedArenaFlags] = useState({ foodEnabled: true, accessoriesEnabled: true, walletEnabled: true });
  const foodEnabled = foodEnabledProp ?? loadedArenaFlags.foodEnabled;
  const accessoriesEnabled = accessoriesEnabledProp ?? loadedArenaFlags.accessoriesEnabled;
  const walletEnabled = walletEnabledProp ?? loadedArenaFlags.walletEnabled;
  const [booking, setBooking] = useState<any>(null);
  const participantBillingOpenedForRef = useRef<string | null>(null);
  const isFinalizedSharedPlayBilling = Boolean(
    openSharedParticipantBilling && booking?.shared_play_enabled && booking?.status === "completed"
  );
  const [isAdmin, setIsAdmin] = useState(false);
  const [canDeleteBookings, setCanDeleteBookings] = useState(false);
  const [deleteBookingOpen, setDeleteBookingOpen] = useState(false);
  const [deletingBooking, setDeletingBooking] = useState(false);
  const [loading, setLoading] = useState(false);
  /**
   * The fetch only starts in the effect below, i.e. after the first paint, so
   * without this the first render has `loading === false` and `booking === null`
   * and briefly shows "No booking data available" before the spinner appears.
   * Barely visible inside an animating dialog; very visible on the standalone
   * page, which is a cold load in a fresh tab.
   */
  const [hasLoaded, setHasLoaded] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [refreshingFinalSharedCharges, setRefreshingFinalSharedCharges] = useState(false);
  const [checkInOpen, setCheckInOpen] = useState(false);
  const [checkOutOpen, setCheckOutOpen] = useState(false);
  const [checkOutMode, setCheckOutMode] = useState<"checkout" | "edit">("checkout");
  const [addFoodModalOpen, setAddFoodModalOpen] = useState(false);
  const [menuItems, setMenuItems] = useState<any[]>([]);
  const [foodDraftsByParticipant, setFoodDraftsByParticipant] = useState<Record<string, Record<string, number>>>({});
  const [foodParticipantId, setFoodParticipantId] = useState("");
  const selectedFoodItems = foodDraftsByParticipant[foodParticipantId] || {};
  const setSelectedFoodItems = (items: Record<string, number>) => {
    setFoodDraftsByParticipant((current) => ({ ...current, [foodParticipantId]: items }));
  };
  const [addAccessoryModalOpen, setAddAccessoryModalOpen] = useState(false);
  const [shopAccessories, setShopAccessories] = useState<any[]>([]);
  const [selectedAccessories, setSelectedAccessories] = useState<Record<string, number>>({});
  const [accessoryParticipantId, setAccessoryParticipantId] = useState("");
  const [accessoryPlayerName, setAccessoryPlayerName] = useState("");
  const [accessorySearchQuery, setAccessorySearchQuery] = useState("");
  const [selectedAccessoryCategory, setSelectedAccessoryCategory] = useState<string>("All");
  const [accessoryItemToRemove, setAccessoryItemToRemove] = useState<any>(null);
  const [removingAccessoryItem, setRemovingAccessoryItem] = useState(false);
  const [participantCheckoutQuote, setParticipantCheckoutQuote] = useState<any>(null);
  const [participantOnlineCreditTargetId, setParticipantOnlineCreditTargetId] = useState<string | null>(null);
  const [savingOnlineCreditRecipient, setSavingOnlineCreditRecipient] = useState(false);
  const [participantCheckoutCashAmount, setParticipantCheckoutCashAmount] = useState("0");
  const [participantCheckoutUpiAmount, setParticipantCheckoutUpiAmount] = useState("0");
  const [participantCheckoutCardAmount, setParticipantCheckoutCardAmount] = useState("0");
  const [participantCheckoutUseWallet, setParticipantCheckoutUseWallet] = useState(false);
  const [participantDiscountKind, setParticipantDiscountKind] = useState<"value" | "percentage">("value");
  const [participantDiscountValue, setParticipantDiscountValue] = useState("");
  const [participantCheckoutKey, setParticipantCheckoutKey] = useState("");
  const [participantCheckoutLoading, setParticipantCheckoutLoading] = useState(false);
  const participantRawTotal = Number(participantCheckoutQuote?.totalAmount || 0);
  const participantDiscountNumber = Number(participantDiscountValue || 0);
  const participantDiscountAmount = roundToTwo(participantDiscountKind === "percentage"
    ? participantRawTotal * participantDiscountNumber / 100
    : participantDiscountNumber);
  const participantDiscountValid = Number.isFinite(participantDiscountNumber) && participantDiscountNumber >= 0 &&
    (participantDiscountKind !== "percentage" || participantDiscountNumber <= 100) &&
    participantDiscountAmount <= participantRawTotal;
  const participantDiscountedTotal = participantDiscountValid ? Math.max(0, roundToTwo(participantRawTotal - participantDiscountAmount)) : participantRawTotal;
  const participantPrepaidAvailable = roundToTwo(Number(participantCheckoutQuote?.prepaidAvailable || 0));
  const isCurrentParticipantOnlineCreditTarget =
    participantPrepaidAvailable > 0 &&
    Boolean(participantCheckoutQuote?.participantId) &&
    participantOnlineCreditTargetId === participantCheckoutQuote?.participantId;
  const participantPrepaidAllocation = computeSharedPlayPrepaidAllocation({
    prepaidAvailable: participantPrepaidAvailable,
    participantDue: participantDiscountedTotal,
    applyToParticipant: isCurrentParticipantOnlineCreditTarget,
  });
  const participantPrepaidApplied = participantPrepaidAllocation.applied;
  const participantAfterPrepaidDue = participantPrepaidAllocation.remainingParticipantDue;
  const participantWalletAmount = participantCheckoutUseWallet
    ? Math.min(participantAfterPrepaidDue, Number(participantCheckoutQuote?.walletBalance || 0))
    : 0;
  const participantExternalDue = participantCheckoutQuote
    ? roundToTwo(Math.max(0, participantAfterPrepaidDue - participantWalletAmount))
    : 0;
  const participantSplitTotal = Number(participantCheckoutCashAmount || 0) + Number(participantCheckoutUpiAmount || 0) + Number(participantCheckoutCardAmount || 0);
  const participantPaymentAmount = roundToTwo(Math.min(participantDiscountedTotal, participantPrepaidApplied + participantSplitTotal + participantWalletAmount));
  const participantBalanceAfterPayment = roundToTwo(Math.max(0, participantDiscountedTotal - participantPaymentAmount));
  const participantSplitValid = Number.isFinite(participantSplitTotal) && participantSplitTotal >= 0 &&
    participantSplitTotal <= participantExternalDue + 0.005 &&
    (participantExternalDue < 0.005 ? participantSplitTotal <= 0.005 : participantSplitTotal > 0);
  const participantSurplusNote = participantCheckoutQuote && isCurrentParticipantOnlineCreditTarget
    ? formatSharedPlayWalletSurplusNote({
        sessionDate: participantCheckoutQuote.sessionDate,
        appliedAmount: participantPrepaidApplied,
        bookingNumber: participantCheckoutQuote.bookingNumber,
      })
    : "";
  const [checkoutAllQuotes, setCheckoutAllQuotes] = useState<any[]>([]);
  const [checkoutAllOpen, setCheckoutAllOpen] = useState(false);
  const [checkoutAllWalletIds, setCheckoutAllWalletIds] = useState<string[]>([]);
  const [checkoutAllOnlineCreditParticipantId, setCheckoutAllOnlineCreditParticipantId] = useState<string | null>(null);
  const [checkoutAllPaymentMethods, setCheckoutAllPaymentMethods] = useState<Record<string, "cash" | "upi" | "card">>({});
  const [checkoutAllCashAmount, setCheckoutAllCashAmount] = useState("0");
  const [checkoutAllUpiAmount, setCheckoutAllUpiAmount] = useState("0");
  const [checkoutAllCardAmount, setCheckoutAllCardAmount] = useState("0");
  const [checkoutAllKey, setCheckoutAllKey] = useState("");
  const [checkoutAllDiscountKind, setCheckoutAllDiscountKind] = useState<"value" | "percentage">("value");
  const [checkoutAllDiscountValue, setCheckoutAllDiscountValue] = useState("");
  const checkoutAllGrossTotal = roundToTwo(checkoutAllQuotes.reduce((sum, quote) => sum + Number(quote.totalAmount || 0), 0));
  const checkoutAllDiscountNumber = Number(checkoutAllDiscountValue || 0);
  const checkoutAllDiscountAmount = roundToTwo(checkoutAllDiscountKind === "percentage"
    ? checkoutAllGrossTotal * checkoutAllDiscountNumber / 100
    : checkoutAllDiscountNumber);
  const checkoutAllDiscountValid = Number.isFinite(checkoutAllDiscountNumber) && checkoutAllDiscountNumber >= 0 &&
    (checkoutAllDiscountKind !== "percentage" || checkoutAllDiscountNumber <= 100) &&
    checkoutAllDiscountAmount <= checkoutAllGrossTotal;
  let checkoutAllDiscountLeft = checkoutAllDiscountValid ? checkoutAllDiscountAmount : 0;
  let checkoutAllGrossLeft = checkoutAllGrossTotal;
  const checkoutAllDiscountedQuotes = checkoutAllQuotes.map((quote: any, index: number) => {
    const gross = Number(quote.totalAmount || 0);
    const discount = index === checkoutAllQuotes.length - 1
      ? Math.min(gross, checkoutAllDiscountLeft)
      : Math.min(gross, roundToTwo(checkoutAllGrossLeft > 0 ? checkoutAllDiscountLeft * gross / checkoutAllGrossLeft : 0));
    checkoutAllDiscountLeft = roundToTwo(checkoutAllDiscountLeft - discount);
    checkoutAllGrossLeft = roundToTwo(checkoutAllGrossLeft - gross);
    return { ...quote, totalAmount: roundToTwo(gross - discount), manualDiscount: discount };
  });
  const checkoutAllPrepaidAvailable = roundToTwo(Number(checkoutAllQuotes[0]?.prepaidAvailable || 0));
  const checkoutAllPrepaidRecipientQuote = checkoutAllDiscountedQuotes.find(
    (quote: any) => quote.participantId === checkoutAllOnlineCreditParticipantId
  ) || null;
  const checkoutAllPrepaidAllocation = computeSharedPlayPrepaidAllocation({
    prepaidAvailable: checkoutAllPrepaidAvailable,
    participantDue: Number(checkoutAllPrepaidRecipientQuote?.totalAmount || 0),
    applyToParticipant: checkoutAllPrepaidAvailable > 0 && Boolean(checkoutAllPrepaidRecipientQuote),
  });
  const checkoutAllSurplusNote = checkoutAllQuotes[0]
    ? formatSharedPlayWalletSurplusNote({
        sessionDate: checkoutAllQuotes[0].sessionDate,
        appliedAmount: checkoutAllPrepaidAllocation.applied,
        bookingNumber: checkoutAllQuotes[0].bookingNumber,
      })
    : "";
  const checkoutAllRemaining = roundToTwo(checkoutAllDiscountedQuotes.reduce((sum, quote) => {
    const prepaid = computeSharedPlayPrepaidAllocation({
      prepaidAvailable: checkoutAllPrepaidAvailable,
      participantDue: Number(quote.totalAmount || 0),
      applyToParticipant: checkoutAllPrepaidAvailable > 0 && quote.participantId === checkoutAllOnlineCreditParticipantId,
    });
    const wallet = checkoutAllWalletIds.includes(quote.participantId)
      ? Math.min(prepaid.remainingParticipantDue, Number(quote.walletBalance || 0))
      : 0;
    return sum + Math.max(0, roundToTwo(prepaid.remainingParticipantDue - wallet));
  }, 0));
  const checkoutAllSplitTotal = Number(checkoutAllCashAmount || 0) + Number(checkoutAllUpiAmount || 0) + Number(checkoutAllCardAmount || 0);
  const checkoutAllSplitValid = checkoutAllDiscountValid && Number.isFinite(checkoutAllSplitTotal) && Math.abs(checkoutAllSplitTotal - checkoutAllRemaining) < 0.005;

  useEffect(() => {
    if (!participantCheckoutQuote) return;
    setParticipantCheckoutUpiAmount(Math.max(0, participantExternalDue - Number(participantCheckoutCashAmount || 0) - Number(participantCheckoutCardAmount || 0)).toFixed(2));
  }, [participantExternalDue, participantCheckoutCashAmount, participantCheckoutCardAmount, participantCheckoutQuote]);

  useEffect(() => {
    if (!checkoutAllOpen) return;
    setCheckoutAllUpiAmount(Math.max(0, checkoutAllRemaining - Number(checkoutAllCashAmount || 0) - Number(checkoutAllCardAmount || 0)).toFixed(2));
  }, [checkoutAllOpen, checkoutAllRemaining, checkoutAllCashAmount, checkoutAllCardAmount]);

  useEffect(() => {
    if (!open || !openSharedParticipantBilling) {
      participantBillingOpenedForRef.current = null;
      return;
    }
    if (
      !bookingId ||
      !hasLoaded ||
      loading ||
      booking?.id !== bookingId ||
      booking?.status !== "completed" ||
      !booking?.shared_play_enabled ||
      participantBillingOpenedForRef.current === bookingId
    ) return;
    participantBillingOpenedForRef.current = bookingId;

    const quotes = (booking.shared_play_participants || []).flatMap((participant: SharedPlayParticipant) => {
      if (!participant.checked_out_at) return [];
      const foodItems = (booking.booking_food_items || []).filter((item: any) => item.participant_id === participant.id);
      const foodAmount = roundToTwo(foodItems.reduce((sum: number, item: any) => sum + Number(item.line_total || 0), 0));
      const accessoryItems = (booking.booking_accessory_items || []).filter((item: any) => item.participant_id === participant.id);
      const accessoriesAmount = roundToTwo(accessoryItems.reduce((sum: number, item: any) => sum + Number(item.line_total || 0), 0));
      const chargeAmount = getSharedPlayParticipantChargeAmount({
        chargeAmount: participant.charge_amount,
        billedAmount: participant.billed_amount,
        foodAmount,
        accessoriesAmount,
        manualDiscountAmount: participant.manual_discount_amount,
        settledAmount: participant.settled_amount,
      });
      const paidAmount = Number(participant.settled_amount || 0);
      const balanceDue = roundToTwo(Math.max(0, chargeAmount - paidAmount));
      if (balanceDue < 0.01) return [];
      const playedMs = (participant.shared_play_periods || []).reduce((sum, period) => {
        if (!period.ended_at) return sum;
        return sum + Math.max(0, new Date(period.ended_at).getTime() - new Date(period.started_at).getTime());
      }, 0);
      return [{
        participantId: participant.id,
        participantName: participant.name,
        playedMinutes: Math.ceil(playedMs / 60_000),
        customerId: participant.customer_id,
        customerName: participant.customer?.name || null,
        customerPhone: participant.customer?.phone || null,
        totalAmount: balanceDue,
        chargeAmount,
        paidAmount,
        deviceAmount: Number(participant.billed_amount || 0),
        foodAmount,
        accessoriesAmount,
        foodItems,
        accessoryItems,
        walletBalance: 0,
        manualDiscount: 0,
      }];
    });

    setCheckoutAllQuotes(quotes);
    setCheckoutAllWalletIds([]);
    setCheckoutAllPaymentMethods(Object.fromEntries(quotes.map((quote: any) => [quote.participantId, "upi"])));
    setCheckoutAllDiscountKind("value");
    setCheckoutAllDiscountValue("");
    setCheckoutAllCashAmount("0");
    setCheckoutAllCardAmount("0");
    setCheckoutAllKey(crypto.randomUUID());
    setCheckoutAllOpen(true);
  }, [open, openSharedParticipantBilling, bookingId, booking, hasLoaded, loading]);
  const [updatingPlayerCount, setUpdatingPlayerCount] = useState(false);
  const [foodItemToRemove, setFoodItemToRemove] = useState<any>(null);
  const [removingFoodItem, setRemovingFoodItem] = useState(false);
  const [updatingFoodItemId, setUpdatingFoodItemId] = useState<string | null>(null);
  const [foodSearchQuery, setFoodSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string>("All");
  const foodCategoryList = Array.from(new Set(menuItems.map((item: any) => item.category as string)));
  const accessoryCategoryList = Array.from(new Set(shopAccessories.map((item: any) => item.category as string)));
  const [bookingInfoExpanded, setBookingInfoExpanded] = useState(false);
  /** Open while the desk is changing when the customer expects to finish. */
  const [editingPlannedEnd, setEditingPlannedEnd] = useState(false);
  /** 24-hour `HH:MM` being typed. Empty means "take the plan off". */
  const [plannedEndDraft, setPlannedEndDraft] = useState("");
  const [savingPlannedEnd, setSavingPlannedEnd] = useState(false);
  const [deviceEditOpen, setDeviceEditOpen] = useState(false);
  const [deviceTypeOptions, setDeviceTypeOptions] = useState<any[]>([]);
  const [selectedDeviceTypeId, setSelectedDeviceTypeId] = useState("");
  const [stationOptionsByType, setStationOptionsByType] = useState<Record<string, Array<{ id: string; station_number: string; isOccupied: boolean }>>>({});
  const [selectedStationId, setSelectedStationId] = useState("");
  const [loadingDeviceTypes, setLoadingDeviceTypes] = useState(false);
  const [savingDeviceChange, setSavingDeviceChange] = useState(false);
  const [editingStartTime, setEditingStartTime] = useState(false);
  const [startTimeDraft, setStartTimeDraft] = useState("");
  const [startDateDraft, setStartDateDraft] = useState("");
  const [savingStartTime, setSavingStartTime] = useState(false);
  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  const [sharedRoster, setSharedRoster] = useState<string[]>([]);
  const [activePlayers, setActivePlayers] = useState<string[]>([]);
  const [addingParticipantCustomerId, setAddingParticipantCustomerId] = useState<string | null>(null);
  const [customerSearchQuery, setCustomerSearchQuery] = useState("");
  const [customerPickerOpen, setCustomerPickerOpen] = useState(false);
  const [addPlayerCustomerOpen, setAddPlayerCustomerOpen] = useState(false);
  const [newCustomerPrefill, setNewCustomerPrefill] = useState<{ name: string; phone: string }>({ name: "", phone: "" });
  const [creatingPlayerCustomer, setCreatingPlayerCustomer] = useState(false);
  const [sharedPlayCustomers, setSharedPlayCustomers] = useState<SharedPlayCustomer[]>([]);
  const [loadingSharedPlayCustomers, setLoadingSharedPlayCustomers] = useState(false);
  const [selectedParticipants, setSelectedParticipants] = useState<string[]>([]);
  const [savingSharedPlay, setSavingSharedPlay] = useState(false);
  const [undoingSharedPlay, setUndoingSharedPlay] = useState(false);
  const [frameResultSession, setFrameResultSession] = useState<SharedPlayFrame | null>(null);
  const [frameWinnerIds, setFrameWinnerIds] = useState<string[]>([]);
  const [savingFrameResult, setSavingFrameResult] = useState(false);
  const [autoRematchLoserPays, setAutoRematchLoserPays] = useState(true);
  const [savingLoserPayOutcome, setSavingLoserPayOutcome] = useState(false);
  const [sitInDialogOpen, setSitInDialogOpen] = useState(false);
  const [sitInClockDraft, setSitInClockDraft] = useState("");
  const [sitInDateDraft, setSitInDateDraft] = useState("");
  const [sitOutDialogOpen, setSitOutDialogOpen] = useState(false);
  const [sitOutClockDraft, setSitOutClockDraft] = useState("");
  const [sitOutDateDraft, setSitOutDateDraft] = useState("");
  const [participantCustomerDrafts, setParticipantCustomerDrafts] = useState<Record<string, string>>({});
  const [linkingParticipantCustomer, setLinkingParticipantCustomer] = useState<string | null>(null);
  const [sharedPlayNow, setSharedPlayNow] = useState(() => new Date());

  const openFrameResult = (session: SharedPlayFrame) => {
    if (session.active) return;
    setFrameWinnerIds(session.winnerIds || []);
    setFrameResultSession(session);
  };

  const saveFrameResult = async (winnerIds: string[], clearResult = false, startNextFrame = false) => {
    if (!bookingId || !frameResultSession || savingFrameResult) return;
    setSavingFrameResult(true);
    const loserIds = clearResult
      ? []
      : frameResultSession.participantIds.filter((id) => !winnerIds.includes(id));
    const result = await setSharedPlayFrameLosers(bookingId, frameResultSession.periodIds, loserIds);
    setSavingFrameResult(false);
    if (!result.success) {
      toast.error("Could not save frame result", { description: result.error });
      return;
    }
    const targetLineupIds = frameResultSession.participantIds;
    setFrameResultSession(null);

    if (startNextFrame && !clearResult && booking?.status === "checked_in") {
      const lineupNames = targetLineupIds
        .map((id) => booking?.shared_play_participants?.find((row: SharedPlayParticipant) => row.id === id)?.name)
        .filter((name): name is string => Boolean(name));
      if (lineupNames.length >= 2) {
        const started = await handleSaveSharedPlay(
          true,
          sharedRoster,
          lineupNames,
          `${result.message} Next frame started.`
        );
        if (started) {
          setActivePlayers(lineupNames);
          setSelectedParticipants([]);
          return;
        }
      }
    }

    toast.success(result.message);
    await loadBookingDetails();
    onUpdate?.();
  };

  useEffect(() => {
    setBookingInfoExpanded(false);
  }, [bookingId, open]);

  useEffect(() => {
    let active = true;
    void getUserRole().then((role) => {
      if (active) setIsAdmin(role === "admin");
    });
    void getArenaSettingsAction().then((res) => {
      if (active && res.success) {
        setCanDeleteBookings(res.effectiveSettings.staffDeleteBookings);
      }
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  /**
   * The draft, read the way the server will read it: forwards from now, since a
   * finish that has already passed is a checkout rather than a plan.
   */
  const plannedEndDraftCheck = useMemo(
    () => (plannedEndDraft ? resolvePlannedSession(null, plannedEndDraft) : null),
    [plannedEndDraft]
  );

  /**
   * Save the new finish, or remove it.
   *
   * The refusal that matters comes from the database: the hours this session
   * freed may already have been sold, and `set_walkin_planned_end` re-tests the
   * window against the station before it moves anything.
   */
  const handleSavePlannedEnd = async () => {
    if (!booking?.id) return;

    setSavingPlannedEnd(true);
    const result = booking.billed_on_actual_time === true
      ? await setWalkInPlannedEnd(
          booking.id,
          plannedEndDraftCheck?.ok ? plannedEndDraftCheck.session.end.clock : null
        )
      : await setOnlineBookingExpectedFinish(
          booking.id,
          plannedEndDraftCheck?.ok ? plannedEndDraftCheck.session.end.clock : plannedEndDraft
        );
    setSavingPlannedEnd(false);

    if (!result.success) {
      toast.error("Could not change the finish time", { description: result.error });
      return;
    }

    toast.success(
      plannedEndDraft
        ? `Held until ${formatClockTime12h(result.heldUntil!)}`
        : "Finish time removed - held until checkout"
    );
    setEditingPlannedEnd(false);
    setPlannedEndDraft("");
    await loadBookingDetails();
    onUpdate?.();
  };

  useEffect(() => {
    if (foodEnabledProp !== undefined && accessoriesEnabledProp !== undefined && walletEnabledProp !== undefined) return;
    getArenaSettingsAction()
      .then((res) => {
        if (res.success) {
          setLoadedArenaFlags({
            foodEnabled: res.effectiveSettings.foodEnabled,
            accessoriesEnabled: res.effectiveSettings.accessoriesEnabled,
            walletEnabled: res.effectiveSettings.walletEnabled,
          });
        }
      })
      .catch(() => {});
  }, [foodEnabledProp, accessoriesEnabledProp, walletEnabledProp]);

  useEffect(() => {
    if (!open) {
      setCheckInOpen(false);
      setCheckOutOpen(false);
      setDeleteBookingOpen(false);
      setAddFoodModalOpen(false);
      setAddAccessoryModalOpen(false);
      setCheckoutAllOpen(false);
      setParticipantCheckoutQuote(null);
      setFrameResultSession(null);
      setSitInDialogOpen(false);
      setSitOutDialogOpen(false);
      setAddPlayerCustomerOpen(false);
      setFoodItemToRemove(null);
      setAccessoryItemToRemove(null);
      setHasLoaded(false);
      setBooking(null);
      return;
    }
    if (bookingId) {
      // Reset so switching to a different booking shows the loader again rather
      // than the previous booking's details.
      setHasLoaded(false);
      loadBookingDetails();
      loadMenuItems();
      loadShopAccessories();
      loadSharedPlayCustomers();
      if (openFoodModalDirectly && foodEnabled) {
        setFoodParticipantId("");
        setFoodSearchQuery("");
        setSelectedCategory("All");
        setAddFoodModalOpen(true);
      }
      if (openAccessoryModalDirectly && accessoriesEnabled) {
        setAccessoryParticipantId("");
        setAccessoryPlayerName("");
        setAccessorySearchQuery("");
        setSelectedAccessoryCategory("All");
        setAddAccessoryModalOpen(true);
      }
    }
  }, [open, bookingId, openFoodModalDirectly, openAccessoryModalDirectly, foodEnabled, accessoriesEnabled]);

  useEffect(() => {
    if (!open || (!booking?.billed_on_actual_time && !booking?.shared_play_enabled) || booking.status !== "checked_in") return;
    const isLive1v1Clock = Boolean(
      resolveBookingPlayMode(booking) === "loser_pays" &&
      (booking?.shared_play_participants || []).length === 2 &&
      (booking?.shared_play_participants || []).some((participant: SharedPlayParticipant) =>
        (participant.shared_play_periods || []).some((period) => !period.ended_at)
      )
    );
    const timer = window.setInterval(() => setSharedPlayNow(new Date()), isLive1v1Clock ? 1_000 : 10_000);
    return () => window.clearInterval(timer);
  }, [open, booking?.billed_on_actual_time, booking?.shared_play_enabled, booking?.play_mode, booking?.shared_play_participants, booking?.status]);

  const foodEligibleParticipants = useMemo(
    () => getFoodAssignableParticipants(booking?.status, booking?.shared_play_participants),
    [booking?.status, booking?.shared_play_participants]
  );
  const selectableSharedRoster = useMemo(
    () => sharedRoster.filter((name) =>
      !booking?.shared_play_participants?.find(
        (participant: SharedPlayParticipant) => participant.name.toLowerCase() === name.toLowerCase()
      )?.checked_out_at
    ),
    [booking?.shared_play_participants, sharedRoster]
  );
  const allSelectableParticipantsSelected =
    selectableSharedRoster.length > 0 &&
    selectableSharedRoster.every((name) =>
      selectedParticipants.some((selected) => selected.toLowerCase() === name.toLowerCase())
    );

  useEffect(() => {
    if (!addFoodModalOpen || !booking?.shared_play_enabled || foodParticipantId) return;
    const firstEligible = foodEligibleParticipants[0];
    if (firstEligible) setFoodParticipantId(firstEligible.id);
  }, [addFoodModalOpen, booking?.shared_play_enabled, foodEligibleParticipants, foodParticipantId]);

  useEffect(() => {
    if (!addAccessoryModalOpen) return;
    if (booking?.shared_play_enabled && !accessoryParticipantId) {
      const firstEligible = foodEligibleParticipants[0];
      if (firstEligible) setAccessoryParticipantId(firstEligible.id);
    } else if (!booking?.shared_play_enabled && !accessoryPlayerName && booking?.customer_name) {
      setAccessoryPlayerName(booking.customer_name);
    }
  }, [addAccessoryModalOpen, booking?.shared_play_enabled, booking?.customer_name, foodEligibleParticipants, accessoryParticipantId, accessoryPlayerName]);

  const loadBookingDetails = async () => {
    if (!bookingId) return;
    setLoading(true);
    try {
      const result = await getBookingDetails(bookingId);
      if (result.success) {
        setBooking(result.booking);
        const participants: SharedPlayParticipant[] = result.booking.shared_play_participants || [];
        setSharedRoster(participants.map((participant) => participant.name));
        setActivePlayers(participants
          .filter((participant) => participant.shared_play_periods?.some((period) => !period.ended_at))
          .map((participant) => participant.name));
        setSelectedParticipants([]);
      } else {
        toast.error("Failed to load booking details", { description: result.error });
      }
    } catch (error: any) {
      toast.error("Failed to load booking details", { description: error?.message || "Please try again." });
    } finally {
      setLoading(false);
      // Set on failure too, so a booking that cannot be fetched falls through to
      // the empty state instead of spinning forever.
      setHasLoaded(true);
    }
  };

  const handleRefreshFinalSharedCharges = async () => {
    if (!bookingId || refreshingFinalSharedCharges) return;
    setRefreshingFinalSharedCharges(true);
    const result = await refreshUnpaidSharedPlayCharges(bookingId);
    if (!result.success) {
      toast.error("Could not refresh Shared Play charges", { description: result.error });
      setRefreshingFinalSharedCharges(false);
      return;
    }
    participantBillingOpenedForRef.current = null;
    await loadBookingDetails();
    onUpdate?.();
    toast.success("Shared Play charges refreshed");
    setRefreshingFinalSharedCharges(false);
  };

  const handleDeleteBooking = async () => {
    if (!bookingId || deletingBooking) return;
    setDeletingBooking(true);
    const result = await deleteBooking(bookingId);
    setDeletingBooking(false);
    if (!result.success) {
      toast.error("Could not delete booking", { description: result.error });
      return;
    }
    toast.success(`Booking ${result.bookingNumber} deleted`);
    setDeleteBookingOpen(false);
    onUpdate?.();
    onClose();
  };

  const loadMenuItems = async () => {
    const result = await getMenuItems();
    if (result.success) {
      // Filter only available items
      const availableItems = result.menuItems.filter((item: any) => item.status === "available");
      setMenuItems(availableItems);
    }
  };

  const loadShopAccessories = async () => {
    const result = await getAvailableShopAccessories();
    if (result.success) {
      setShopAccessories(result.accessories || []);
    }
  };

  const loadSharedPlayCustomers = async () => {
    setLoadingSharedPlayCustomers(true);
    const result = await getCustomersForSharedPlay();
    setLoadingSharedPlayCustomers(false);
    if (!result.success) {
      toast.error("Could not load customer profiles", { description: result.error });
      return;
    }
    setSharedPlayCustomers(result.customers);
  };

  const handleAddFoodItems = async () => {
    if (!bookingId || Object.keys(selectedFoodItems).length === 0) {
      toast.error("Please select at least one item");
      return;
    }
    if (booking?.shared_play_enabled && !foodParticipantId) {
      toast.error("Choose which participant ordered this food");
      return;
    }

    setActionLoading(true);

    const items = Object.entries(selectedFoodItems)
      .filter(([_, qty]) => qty > 0)
      .map(([itemId, quantity]) => {
        const menuItem = menuItems.find((item) => item.id === itemId);
        return {
          menuItemId: itemId,
          itemName: menuItem.name,
          itemCategory: menuItem.category,
          quantity,
          unitPrice: Number(menuItem.price),
          participantId: booking?.shared_play_enabled ? foodParticipantId : null
        };
      });

    const result = await addFoodToBooking(bookingId, items);

    if (result.success) {
      toast.success("Food items added successfully!");
      setFoodDraftsByParticipant({});
      setFoodSearchQuery("");
      setSelectedCategory("All");
      setAddFoodModalOpen(false);
      if (openFoodModalDirectly) {
        onClose();
      } else {
        loadBookingDetails();
        onUpdate?.();
      }
    } else {
      toast.error("Failed to add food items", { description: result.error });
    }

    setActionLoading(false);
  };

  const openFoodPicker = () => {
    const firstEligible = foodEligibleParticipants[0];
    setFoodParticipantId(booking?.shared_play_enabled ? firstEligible?.id || "" : "");
    setFoodSearchQuery("");
    setSelectedCategory("All");
    setAddFoodModalOpen(true);
  };

  const openAccessoryPicker = () => {
    const firstEligible = foodEligibleParticipants[0];
    setAccessoryParticipantId(booking?.shared_play_enabled ? firstEligible?.id || "" : "");
    setAccessoryPlayerName(booking?.shared_play_enabled ? "" : booking?.customer_name || "");
    setSelectedAccessories({});
    setAccessorySearchQuery("");
    setSelectedAccessoryCategory("All");
    setAddAccessoryModalOpen(true);
  };

  const handleAddAccessoryItems = async () => {
    if (!bookingId || Object.keys(selectedAccessories).length === 0) {
      toast.error("Please select at least one accessory");
      return;
    }
    if (booking?.shared_play_enabled && !accessoryParticipantId) {
      toast.error("Choose which playing participant is taking this accessory");
      return;
    }

    setActionLoading(true);
    const items = Object.entries(selectedAccessories)
      .filter(([_, qty]) => qty > 0)
      .map(([accessoryId, quantity]) => ({
        accessoryId,
        quantity,
        participantId: booking?.shared_play_enabled ? accessoryParticipantId : null,
        playerName: booking?.shared_play_enabled ? null : accessoryPlayerName.trim() || null,
      }));

    const result = await addAccessoryToBooking(bookingId, items);
    if (result.success) {
      toast.success("Accessories added to booking!");
      setSelectedAccessories({});
      setAccessorySearchQuery("");
      setSelectedAccessoryCategory("All");
      setAddAccessoryModalOpen(false);
      if (openAccessoryModalDirectly) {
        onClose();
      } else {
        loadBookingDetails();
        loadShopAccessories();
        onUpdate?.();
      }
    } else {
      toast.error("Failed to add accessories", { description: result.error });
    }
    setActionLoading(false);
  };

  const handleOpenParticipantCheckout = async (participantId: string) => {
    if (!bookingId) return;
    if (hasUnresolvedLoserFrames) {
      toast.error("Select winner(s) for every finished frame before checking out.");
      return;
    }
    const participant = booking?.shared_play_participants?.find(
      (row: SharedPlayParticipant) => row.id === participantId
    ) as SharedPlayParticipant | undefined;
    const isPlaying = participant?.shared_play_periods?.some((period) => !period.ended_at) || false;
    if (isPlaying) {
      toast.error("Sit this participant out before checkout.");
      return;
    }
    setParticipantCheckoutLoading(true);
    const result = await getSharedPlayParticipantCheckoutQuote(bookingId, participantId);
    setParticipantCheckoutLoading(false);
    if (!result.success) {
      toast.error("Could not calculate participant bill", { description: result.error });
      return;
    }
    const initialCreditTargetId = result.quote.selectedCreditParticipantId || result.quote.ownerParticipantId || null;
    const initialPrepaidAvailable = roundToTwo(Number(result.quote.prepaidAvailable || 0));
    const initialPrepaidApplied =
      initialPrepaidAvailable > 0 && initialCreditTargetId === result.quote.participantId
        ? Math.min(Number(result.quote.totalAmount || 0), initialPrepaidAvailable)
        : 0;
    setParticipantCheckoutQuote(result.quote);
    setParticipantOnlineCreditTargetId(initialCreditTargetId);
    setParticipantCheckoutUseWallet(false);
    setParticipantDiscountKind("value");
    setParticipantDiscountValue("");
    setParticipantCheckoutCashAmount("0");
    setParticipantCheckoutUpiAmount(Math.max(0, Number(result.quote.totalAmount) - initialPrepaidApplied).toFixed(2));
    setParticipantCheckoutCardAmount("0");
    setParticipantCheckoutKey(crypto.randomUUID());
  };

  const handleOpenCheckoutAll = async () => {
    if (!bookingId || participantCheckoutLoading) return;
    if (hasUnresolvedLoserFrames) {
      toast.error("Select winner(s) for every finished frame before checking out.");
      return;
    }
    try {
      const activeParticipants = (booking?.shared_play_participants || []).filter(
        (participant: SharedPlayParticipant) =>
          !participant.checked_out_at && participant.shared_play_periods?.some((period) => !period.ended_at)
      ) as SharedPlayParticipant[];
      if (activeParticipants.length > 0) {
        toast.error("Sit out all active players before checking out.");
        return;
      }
      setParticipantCheckoutLoading(true);
      const result = await getSharedPlayCheckoutAllQuotes(bookingId);
      if (!result.success) {
        toast.error("Could not calculate group bill", { description: result.error });
        return;
      }
      const preferredCreditId = result.quotes[0]?.selectedCreditParticipantId || result.quotes[0]?.ownerParticipantId || null;
      const defaultCreditRecipientId = result.quotes.some((quote: any) => quote.participantId === preferredCreditId)
        ? preferredCreditId
        : (result.quotes[0]?.participantId || null);
      const prepaidAvailable = roundToTwo(Number(result.quotes[0]?.prepaidAvailable || 0));
      const recipientQuote = result.quotes.find((quote: any) => quote.participantId === defaultCreditRecipientId);
      const prepaidApplied = prepaidAvailable > 0 && recipientQuote
        ? Math.min(Number(recipientQuote.totalAmount || 0), prepaidAvailable)
        : 0;
      setCheckoutAllQuotes(result.quotes);
      setCheckoutAllWalletIds([]);
      setCheckoutAllOnlineCreditParticipantId(defaultCreditRecipientId);
      setCheckoutAllPaymentMethods(Object.fromEntries(
        result.quotes.map((quote: any) => [quote.participantId, "upi"])
      ));
      setCheckoutAllDiscountKind("value");
      setCheckoutAllDiscountValue("");
      const due = Math.max(
        0,
        result.quotes.reduce((sum: number, quote: any) => sum + Number(quote.totalAmount || 0), 0) - prepaidApplied
      );
      setCheckoutAllCashAmount("0");
      setCheckoutAllUpiAmount(due.toFixed(2));
      setCheckoutAllCardAmount("0");
      setCheckoutAllKey(crypto.randomUUID());
      setCheckoutAllOpen(true);
    } catch (error) {
      toast.error("Could not prepare group checkout", {
        description: error instanceof Error ? error.message : "Please try again."
      });
    } finally {
      setParticipantCheckoutLoading(false);
    }
  };

  const handleConfirmCheckoutAll = async () => {
    if (!bookingId || checkoutAllQuotes.length === 0) return;
    setParticipantCheckoutLoading(true);
    try {
      const result = await checkOutAllSharedPlayParticipants({
        bookingId,
        useWalletFor: checkoutAllWalletIds,
        cashAmount: Number(checkoutAllCashAmount),
        upiAmount: Number(checkoutAllUpiAmount),
        cardAmount: Number(checkoutAllCardAmount),
        idempotencyKey: checkoutAllKey,
        discountKind: checkoutAllDiscountKind,
        discountValue: checkoutAllDiscountNumber,
        onlineCreditParticipantId: checkoutAllOnlineCreditParticipantId,
      });
      if (!result.success) {
        setCheckoutAllOpen(false);
        toast.error(result.settledParticipants.length
          ? `Checked out ${result.settledParticipants.length} participant${result.settledParticipants.length === 1 ? "" : "s"}; the rest are still active`
          : "Checkout all failed", { description: result.error });
        if (variant === "modal") {
          onClose();
          return;
        }
        await loadBookingDetails();
        onUpdate?.();
        return;
      }

      setCheckoutAllOpen(false);
      setCheckoutAllQuotes([]);
      let bookingClosed = false;
      try {
        const closeResult = booking?.billed_on_actual_time
          ? await checkOutWalkInSession(bookingId)
          : await checkOutBooking(bookingId);
        if (!closeResult.success) {
          toast.error("Everyone paid, but the booking could not be closed", { description: closeResult.error });
        } else {
          const surplusNote = Number((result as any).surplusCreditedToWallet || 0) > 0
            ? ` ₹${Number((result as any).surplusCreditedToWallet).toFixed(2)} credited to owner wallet.`
            : "";
          toast.success("Everyone checked out", {
            description: `${result.settledParticipants.length} participants settled.${surplusNote}`
          });
          bookingClosed = true;
        }
      } catch (error) {
        toast.error("Everyone paid, but the booking could not be closed", {
          description: error instanceof Error ? error.message : "Please check the booking status."
        });
      }
      if (variant === "modal") {
        if (bookingClosed) onCheckoutComplete?.();
        onClose();
        return;
      }
      await loadBookingDetails();
      onUpdate?.();
    } catch (error) {
      toast.error("Checkout all failed", {
        description: error instanceof Error ? error.message : "The result could not be confirmed. Check the booking before retrying."
      });
      setCheckoutAllOpen(false);
      if (variant === "modal") {
        onClose();
      } else {
        await loadBookingDetails();
        onUpdate?.();
      }
    } finally {
      setParticipantCheckoutLoading(false);
    }
  };

  const handleMarkCheckoutAllParticipantPaid = async (quote: any) => {
    if (!bookingId || participantCheckoutLoading) return;
    const method = checkoutAllPaymentMethods[quote.participantId];
    const useWallet = checkoutAllWalletIds.includes(quote.participantId);
    const walletAmount = useWallet
      ? Math.min(Number(quote.totalAmount || 0), Number(quote.walletBalance || 0))
      : 0;
    const externalDue = roundToTwo(Math.max(0, Number(quote.totalAmount || 0) - walletAmount));
    if (externalDue > 0 && !method) {
      toast.error("Choose how this participant paid first.");
      return;
    }

    if (isFinalizedSharedPlayBilling) {
      setParticipantCheckoutLoading(true);
      const result = await markSharedPlayParticipantBalanceAsPaid(bookingId, quote.participantId, {
        cashAmount: method === "cash" ? externalDue : 0,
        upiAmount: method === "upi" ? externalDue : 0,
        cardAmount: method === "card" ? externalDue : 0,
        idempotencyKey: crypto.randomUUID(),
      });
      if (!result.success) {
        setParticipantCheckoutLoading(false);
        toast.error("Could not mark this participant as paid", { description: result.error });
        return;
      }

      const remainingQuotes = checkoutAllQuotes.filter((row) => row.participantId !== quote.participantId);
      setCheckoutAllQuotes(remainingQuotes);
      setCheckoutAllPaymentMethods((current) => {
        const next = { ...current };
        delete next[quote.participantId];
        return next;
      });
      await loadBookingDetails();
      onUpdate?.();
      setParticipantCheckoutLoading(false);
      if (remainingQuotes.length === 0) {
        setCheckoutAllOpen(false);
        toast.success("All participants are paid");
      } else {
        toast.success(`${quote.participantName} marked as paid`, {
          description: `Payment received: ₹${Number(result.paidAmount || 0).toFixed(2)}.`,
        });
      }
      return;
    }

    setParticipantCheckoutLoading(true);
    const result = await checkOutSharedPlayParticipant({
      bookingId,
      participantId: quote.participantId,
      useWallet,
      cashAmount: method === "cash" ? externalDue : 0,
      upiAmount: method === "upi" ? externalDue : 0,
      cardAmount: method === "card" ? externalDue : 0,
      idempotencyKey: crypto.randomUUID(),
      discountKind: "value",
      discountValue: Number(quote.manualDiscount || 0),
    });
    if (!result.success) {
      setParticipantCheckoutLoading(false);
      toast.error("Could not mark this participant as paid", { description: result.error });
      return;
    }
    if (Number(result.remainingDue || 0) >= 0.01) {
      setParticipantCheckoutLoading(false);
      toast.error("Participant still has a balance due", {
        description: `Remaining ₹${Number(result.remainingDue).toFixed(2)}.`,
      });
      return;
    }

    setCheckoutAllWalletIds((current) => current.filter((id) => id !== quote.participantId));
    setCheckoutAllPaymentMethods((current) => {
      const next = { ...current };
      delete next[quote.participantId];
      return next;
    });
    if (checkoutAllDiscountKind === "value") {
      setCheckoutAllDiscountValue(Math.max(0, checkoutAllDiscountNumber - Number(quote.manualDiscount || 0)).toFixed(2));
    }
    if (method === "cash") {
      setCheckoutAllCashAmount((current) => Math.max(0, Number(current || 0) - externalDue).toFixed(2));
    } else if (method === "card") {
      setCheckoutAllCardAmount((current) => Math.max(0, Number(current || 0) - externalDue).toFixed(2));
    }

    const remainingQuotes = checkoutAllQuotes.length - 1;
    if (remainingQuotes === 0) {
      setCheckoutAllOpen(false);
      setCheckoutAllQuotes([]);
      const closeResult = booking?.billed_on_actual_time
        ? await checkOutWalkInSession(bookingId)
        : await checkOutBooking(bookingId);
      if (!closeResult.success) {
        toast.error("Payment recorded, but booking could not be closed", { description: closeResult.error });
      } else {
        toast.success("Participant marked as paid", { description: "Everyone has now checked out." });
      }
      await loadBookingDetails();
      onUpdate?.();
      setParticipantCheckoutLoading(false);
      return;
    }

    const [quotesResult] = await Promise.all([
      getSharedPlayCheckoutAllQuotes(bookingId),
      loadBookingDetails(),
    ]);
    if (quotesResult.success) {
      setCheckoutAllQuotes(quotesResult.quotes);
    } else {
      setCheckoutAllQuotes((current) => current.filter((row) => row.participantId !== quote.participantId));
    }
    toast.success("Participant marked as paid", {
      description: `${quote.participantName} paid ₹${Number(result.paidAmount || 0).toFixed(2)}.`,
    });
    onUpdate?.();
    setParticipantCheckoutLoading(false);
  };

  const handleConfirmParticipantCheckout = async () => {
    if (!bookingId || !participantCheckoutQuote) return;
    setParticipantCheckoutLoading(true);
    const result = await checkOutSharedPlayParticipant({
      bookingId,
      participantId: participantCheckoutQuote.participantId,
      useWallet: participantCheckoutUseWallet,
      cashAmount: Number(participantCheckoutCashAmount),
      upiAmount: Number(participantCheckoutUpiAmount),
      cardAmount: Number(participantCheckoutCardAmount),
      idempotencyKey: participantCheckoutKey,
      discountKind: participantDiscountKind,
      discountValue: participantDiscountNumber,
      onlineCreditParticipantId: participantOnlineCreditTargetId,
    });
    setParticipantCheckoutLoading(false);
    if (!result.success) {
      toast.error("Participant checkout failed", { description: result.error });
      return;
    }
    const remainingDue = Number(result.remainingDue || 0);
    const paidAmount = Number(result.paidAmount || 0);
    const prepaidApplied = Number((result as any).prepaidCreditApplied || 0);
    const surplusCredited = Number((result as any).surplusCreditedToWallet || 0);
    const creditParts = [
      prepaidApplied > 0 ? `₹${prepaidApplied.toFixed(2)} from online credit` : "",
      surplusCredited > 0 ? `₹${surplusCredited.toFixed(2)} surplus credited to owner wallet` : "",
    ].filter(Boolean);
    toast.success(remainingDue >= 0.01 ? "Partial payment recorded" : `${participantCheckoutQuote.participantName} checked out`, {
      description: `${participantCheckoutQuote.participantName} paid ₹${paidAmount.toFixed(2)}${creditParts.length ? ` (${creditParts.join(", ")})` : ""}${remainingDue >= 0.01 ? `; ₹${remainingDue.toFixed(2)} remains due` : "."}`
    });
    setParticipantCheckoutQuote(null);
    const remainingParticipants = (booking.shared_play_participants || []).filter(
      (participant: any) => participant.id !== result.quote.participantId && !participant.checked_out_at
    );
    if (remainingParticipants.length === 0) {
      const closeResult = booking.billed_on_actual_time
        ? await checkOutWalkInSession(bookingId)
        : await checkOutBooking(bookingId);
      if (!closeResult.success) {
        toast.error("Payment recorded, but booking could not be closed", { description: closeResult.error });
      }
    }
    await loadBookingDetails();
    onUpdate?.();
  };

  /** True for a walk-in whose bill comes from the clock, not from a chosen slot. */
  const isSession = booking?.billed_on_actual_time === true;
  const isFixedOnline = isSingleFixedOnlineBooking(booking);
  const canEditBilling = !!booking &&
    booking.status !== "cancelled" &&
    booking.payment_status !== "paid" &&
    booking.payment_status !== "refunded";
  const canAddItems = canEditBilling || (
    !!booking && ["checked_in", "completed"].includes(booking.status) && booking.payment_status === "paid"
  );

  const handleSessionCheckIn = () => {
    if (!bookingId) return;
    setCheckInOpen(true);
  };

  /**
   * Ask when the customer left before closing the session.
   *
   * The bill is the window between check-in and checkout, so the moment of the
   * button press is a price. Confirming without touching the field keeps the
   * old behaviour exactly: the database clock decides.
   */
  const handleSessionCheckOut = () => {
    if (!bookingId) return;
    if (booking?.shared_play_enabled && activePlayers.length > 0) {
      toast.error("Sit out all active players before checking out.");
      return;
    }
    if (hasUnresolvedLoserFrames) {
      toast.error("Select winner(s) for every finished frame before checking out.");
      return;
    }
    setCheckOutMode("checkout");
    setCheckOutOpen(true);
  };

  const handleEditSessionCheckout = () => {
    setCheckOutMode("edit");
    setCheckOutOpen(true);
  };

  const confirmSessionCheckOut = async (statedEnd?: { date: string; clock: string }) => {
    if (!bookingId) return;
    if (checkOutMode === "edit" && !statedEnd) return;
    setActionLoading(true);
    try {
      const result = checkOutMode === "edit"
        ? await editWalkInCheckoutTime(bookingId, statedEnd!)
        : isFixedOnline
          ? await checkOutOnlineBookingAtTime(bookingId, statedEnd)
          : !isSession && booking?.shared_play_enabled
            ? await checkOutAdvanceSharedPlayPayLater(bookingId, statedEnd)
            : await checkOutWalkInSession(bookingId, statedEnd);
      if (result.success) {
        setCheckOutOpen(false);
        if (checkOutMode === "edit") {
          toast.success("Checkout time updated", {
            description: `Recalculated bill: ₹${Number(result.totalAmount).toFixed(2)}.`
          });
          void loadBookingDetails();
          onUpdate?.();
          return;
        }
        if (isFixedOnline) {
          toast.success("Booking checked out", {
            description: `Checkout time saved. Final total: ₹${Number(result.totalAmount).toFixed(2)}.`
          });
        } else {
          toast.success(`Checked out — ${result.durationLabel} played`, {
            description: `₹${Number(result.totalAmount).toFixed(2)} is due. Payment was not recorded.`
          });
        }
        if (variant === "modal") {
          onCheckoutComplete?.();
          onClose();
          return;
        }
        void loadBookingDetails();
        onUpdate?.();
      } else {
        toast.error("Check-out failed", { description: result.error });
      }
    } catch (error) {
      toast.error("Check-out could not be confirmed", {
        description: error instanceof Error ? error.message : "Please check the booking status before retrying."
      });
      if (checkOutMode === "checkout") {
        setCheckOutOpen(false);
        if (variant === "modal") {
          onClose();
        } else {
          void loadBookingDetails();
          onUpdate?.();
        }
      }
    } finally {
      setActionLoading(false);
    }
  };

  const handleCheckIn = () => {
    if (!bookingId) return;
    setCheckInOpen(true);
  };

  const handleCheckOut = async () => {
    if (!bookingId || !booking) return;

    if (booking.shared_play_enabled) {
      if (hasUnresolvedLoserFrames) {
        toast.error("Select winner(s) for every finished frame before checking out.");
        return;
      }
      const remainingParticipants = (booking.shared_play_participants || []).filter((participant: any) => !participant.checked_out_at);
      if (remainingParticipants.length > 0) {
        await handleOpenCheckoutAll();
        return;
      }
    }

    if (isFixedOnline) {
      setCheckOutMode("checkout");
      setCheckOutOpen(true);
      return;
    }

    // Check if there are pending payments before checkout
    const balanceDue = Number(booking.balance_due || 0);

    // If there's a balance due (pending payment), trigger the pending payment handler or show modal
    if (balanceDue > 0 && booking.payment_status !== "paid") {
      if (onPendingPayment) {
        // Pass to parent to handle with the pending payment modal
        onPendingPayment(booking.id, balanceDue, booking.booking_number);
        onClose(); // Close this modal so the parent modal can show
      } else {
        // Fallback: show error toast
        toast.error("Cannot check out", {
          description: `There is a pending balance of ₹${balanceDue.toLocaleString('en-IN')}. Please mark the payment as paid first.`
        });
      }
      return;
    }

    setActionLoading(true);
    const result = await checkOutBooking(bookingId);
    if (result.success) {
      toast.success("Customer checked out successfully!");
      loadBookingDetails();
      onUpdate?.();
    } else {
      toast.error("Check-out failed", { description: result.error });
    }
    setActionLoading(false);
  };


  const handleRemoveFoodItem = async () => {
    if (!bookingId || !foodItemToRemove) return;
    setRemovingFoodItem(true);

    const result = await removeFoodItemFromBooking(bookingId, foodItemToRemove.id);

    if (result.success) {
      toast.success(`${foodItemToRemove.item_name} removed`, {
        description: `New total: ₹${Number(result.newTotal || 0).toLocaleString('en-IN')}`
      });
      setFoodItemToRemove(null);
      loadBookingDetails();
      onUpdate?.();
    } else {
      toast.error("Could not remove item", { description: result.error });
    }

    setRemovingFoodItem(false);
  };

  const handleRemoveAccessoryItem = async () => {
    if (!bookingId || !accessoryItemToRemove) return;
    setRemovingAccessoryItem(true);

    const result = await removeAccessoryItemFromBooking(bookingId, accessoryItemToRemove.id);
    if (result.success) {
      toast.success(`${accessoryItemToRemove.item_name} removed`, {
        description: `New total: ₹${Number(result.newTotal || 0).toLocaleString("en-IN")}`
      });
      setAccessoryItemToRemove(null);
      loadBookingDetails();
      loadShopAccessories();
      onUpdate?.();
    } else {
      toast.error("Could not remove accessory", { description: result.error });
    }

    setRemovingAccessoryItem(false);
  };

  const handleIncreaseFoodItem = async (item: any) => {
    if (!bookingId || updatingFoodItemId) return;
    setUpdatingFoodItemId(item.id);
    const result = await increaseFoodItemQuantity(bookingId, item.id);
    if (result.success) {
      toast.success(`${item.item_name} quantity increased`, {
        description: `Quantity: ${result.quantity}. New total: ₹${Number(result.newTotal || 0).toLocaleString("en-IN")}`
      });
      await loadBookingDetails();
      onUpdate?.();
    } else {
      toast.error("Could not increase quantity", { description: result.error });
    }
    setUpdatingFoodItemId(null);
  };

  const handleDecreaseFoodItem = async (item: any) => {
    if (!bookingId || updatingFoodItemId || Number(item.quantity) <= 1) return;
    setUpdatingFoodItemId(item.id);
    const result = await decreaseFoodItemQuantity(bookingId, item.id);
    if (result.success) {
      toast.success(`${item.item_name} quantity decreased`, {
        description: `Quantity: ${result.quantity}. New total: ₹${Number(result.newTotal || 0).toLocaleString("en-IN")}`
      });
      await loadBookingDetails();
      onUpdate?.();
    } else {
      toast.error("Could not decrease quantity", { description: result.error });
    }
    setUpdatingFoodItemId(null);
  };

  const handleUpdatePlayerCount = async (slotId: string, newCount: number, maxPlayers: number) => {
    setUpdatingPlayerCount(true);
    const result = await updatePlayerCount(slotId, newCount, maxPlayers);

    if (result.success) {
      // A session in progress has no total to quote - its bill is worked out at
      // checkout - so the message stands on its own there.
      toast.success(result.message, {
        description:
          typeof result.newTotal === "number"
            ? `New total: ₹${result.newTotal.toLocaleString('en-IN')}`
            : undefined
      });
      loadBookingDetails();
      onUpdate?.();
    } else {
      toast.error("Failed to update player count", { description: result.error });
    }

    setUpdatingPlayerCount(false);
  };

  const handleSaveSharedPlay = async (
    enabled: boolean,
    rosterOverride?: string[],
    activeOverride?: string[],
    successMessage?: string,
    rosterCustomers: Array<{ customerId: string; name: string }> = [],
    sitInClock: string | null = null,
    sitOutClock: string | null = null,
    sitInDate: string | null = null,
    sitOutDate: string | null = null,
    discardInitialPeriod = false,
    playModeOverride?: BookingPlayMode | null
  ): Promise<boolean> => {
    if (!bookingId) return false;
    const roster = rosterOverride ?? sharedRoster;
    const active = activeOverride ?? activePlayers;
    setSavingSharedPlay(true);
    let result: Awaited<ReturnType<typeof setSharedPlayParticipants>> | null = null;
    let actionFailed = false;
    let actionError: unknown;
    try {
      result = await setSharedPlayParticipants(
        bookingId,
        enabled,
        roster,
        active,
        rosterCustomers,
        sitInClock,
        sitOutClock,
        sitInDate,
        sitOutDate,
        discardInitialPeriod,
        playModeOverride
      );
    } catch (error: any) {
      actionFailed = true;
      actionError = error;
    } finally {
      setSavingSharedPlay(false);
    }
    if (actionFailed) {
      toast.error("Could not update shared play", {
        description: actionError instanceof Error ? actionError.message : "Please try again."
      });
      await loadBookingDetails();
      return false;
    }
    if (!result) return false;
    if (!result.success) {
      toast.error("Could not update shared play", { description: result.error });
      await loadBookingDetails();
      return false;
    }
    toast.success(successMessage || (enabled ? "Shared play started" : "Classic Play selected"));
    await loadBookingDetails();
    onUpdate?.();
    return true;
  };

  const handleEnableSharedPlay = (mode: "shared" | "loser_pays" = "shared") => {
    if (!booking || savingSharedPlay || booking.shared_play_enabled) return;
    const modeLabel = mode === "loser_pays" ? "Loser Pays" : "Shared Play";
    if (!window.confirm(
      `This will clear the initial Classic Play time since check-in. ${modeLabel} charges will start when a frame begins. Continue?`
    )) return;
    const roster = sharedRoster.length > 0
      ? sharedRoster
      : [booking.customer_name || "Player 1"];
    const active: string[] = [];
    setSharedRoster(roster);
    setActivePlayers(active);
    void handleSaveSharedPlay(
      true,
      roster,
      active,
      mode === "loser_pays"
        ? "Loser Pays enabled. Add players and start Frame 1."
        : "Shared Play enabled. Select players and tap Sit in to start the first frame.",
      [],
      null,
      null,
      null,
      null,
      true,
      mode
    );
  };

  const handleQuickLoserPayWinner = async (winnerIds: string[], startNextFrame: boolean) => {
    if (!bookingId || savingLoserPayOutcome || savingSharedPlay) return;
    setSavingLoserPayOutcome(true);
    const result = await finishAndRecordLoserPayFrame({
      bookingId,
      winnerParticipantIds: winnerIds,
      startNextFrame,
    });
    setSavingLoserPayOutcome(false);
    if (!result.success) {
      toast.error("Could not save frame result", { description: result.error });
      await loadBookingDetails();
      return;
    }
    toast.success(result.nextFrameStarted ? "Winner saved — next frame started!" : "Frame winner saved");
    setSelectedParticipants([]);
    await loadBookingDetails();
    onUpdate?.();
  };

  const handleFinishAndOpenWinnerPicker = async () => {
    if (!bookingId || savingSharedPlay || savingLoserPayOutcome) return;
    const currentLineup = [...activePlayers];
    if (currentLineup.length === 0) return;
    const saved = await handleSetSelectedParticipantsPlaying(
      false,
      null,
      null,
      currentLineup,
      null,
      null,
      "Frame stopped — select the winner(s)"
    );
    if (!saved) return;
    const updated = await getBookingDetails(bookingId);
    if (updated.success && updated.booking) {
      const periods = (updated.booking.shared_play_participants || []).flatMap((participant: any) =>
        (participant.shared_play_periods || []).map((period: any) => ({
          id: period.id,
          participant_id: participant.id,
          started_at: period.started_at,
          ended_at: period.ended_at,
          hourly_rate: period.hourly_rate,
          extra_player_rate: period.extra_player_rate,
          included_players: period.included_players,
          frame_result: period.frame_result,
        }))
      );
      const frames = getSharedPlayFrames(periods, new Date());
      const latestFinished = [...frames]
        .reverse()
        .find((frame) => !frame.active && frame.participantIds.length >= 2 && (!frame.loserIds || frame.loserIds.length === 0));
      if (latestFinished) {
        openFrameResult(latestFinished);
      }
    }
  };

  const handleFlip1v1FrameWinner = async (session: SharedPlayFrame) => {
    if (!bookingId || savingFrameResult || savingLoserPayOutcome) return;
    if (session.participantIds.length !== 2 || !session.loserIds || session.loserIds.length !== 1) {
      openFrameResult(session);
      return;
    }
    const currentLoserId = session.loserIds[0];
    const nextLoserId = session.participantIds.find((id) => id !== currentLoserId);
    if (!nextLoserId) return;
    setSavingFrameResult(true);
    const result = await setSharedPlayFrameLosers(bookingId, session.periodIds, [nextLoserId]);
    setSavingFrameResult(false);
    if (!result.success) {
      toast.error("Could not change winner", { description: result.error });
      return;
    }
    const winnerName = booking?.shared_play_participants?.find((row: SharedPlayParticipant) => row.id === currentLoserId)?.name || "Player";
    toast.success(`Updated winner to ${winnerName}`);
    await loadBookingDetails();
    onUpdate?.();
  };

  const handleUndoSharedPlayChange = async () => {
    if (!bookingId || undoingSharedPlay || !booking?.latest_shared_play_change) return;
    setUndoingSharedPlay(true);
    const result = await undoLatestSharedPlayChange(bookingId);
    setUndoingSharedPlay(false);
    if (!result.success) {
      toast.error("Could not undo the play change", { description: result.error });
      await loadBookingDetails();
      return;
    }
    toast.success(`${result.action} change undone`, { description: "Previous players and session times restored." });
    await loadBookingDetails();
    onUpdate?.();
  };

  const handleLinkParticipantCustomer = async (participantId: string, name: string) => {
    if (!bookingId) return;
    setLinkingParticipantCustomer(participantId);
    const result = await linkSharedPlayParticipantToCustomer(
      bookingId,
      participantId,
      participantCustomerDrafts[participantId] || ""
    );
    setLinkingParticipantCustomer(null);
    if (!result.success) {
      toast.error("Could not link customer account", { description: result.error });
      return;
    }
    toast.success(`${name} linked to ${result.customerName}'s account`, {
      description: booking?.status === "completed"
        ? "Customer profile linked to this participant."
        : "Wallet credits are available at checkout.",
    });
    setParticipantCustomerDrafts((current) => {
      const next = { ...current };
      delete next[participantId];
      return next;
    });
    setCheckoutAllQuotes((current) =>
      current.map((quote) =>
        quote.participantId === participantId
          ? {
              ...quote,
              customerId: result.customerId,
              customerName: result.customerName,
              customerPhone: result.customerPhone,
            }
          : quote
      )
    );
    await loadBookingDetails();
    onUpdate?.();
  };

  const openCreatePlayerCustomerDialog = (prefillFromSearch = "") => {
    const query = prefillFromSearch.trim();
    const looksLikePhone = /^[\d+\s()-]{3,}$/.test(query);
    setNewCustomerPrefill({
      name: query && !looksLikePhone ? query : "",
      phone: query && looksLikePhone ? query.replace(/[^\d+]/g, "") : "",
    });
    setCustomerPickerOpen(false);
    setAddPlayerCustomerOpen(true);
  };

  const handleAddSharedParticipant = async (customer: SharedPlayCustomer) => {
    if (savingSharedPlay || !customer) return;
    const normalizedName = customer.name.trim().toLocaleLowerCase();
    const nextRoster = [...sharedRoster];
    const existingRosterName = nextRoster.find((entry) => entry.toLowerCase() === normalizedName);
    const existingParticipant = existingRosterName
      ? booking?.shared_play_participants?.find((participant: SharedPlayParticipant) =>
          participant.name.toLowerCase() === existingRosterName.toLowerCase())
      : null;
    if (existingParticipant?.customer_id === customer.id) {
      toast.error(`${customer.name} is already on the player list.`);
      return;
    }
    if (existingParticipant?.customer_id) {
      toast.error(`${customer.name} is linked to a different customer account.`);
      return;
    }
    const rosterName = existingRosterName || customer.name;
    if (!existingRosterName) nextRoster.push(customer.name);
    const customerLinks = [{ customerId: customer.id, name: rosterName }];

    setAddingParticipantCustomerId(customer.id);
    const saved = await handleSaveSharedPlay(
      true,
      nextRoster,
      activePlayers,
      `${rosterName} added. Select players and tap Sit in to start their timer.`,
      customerLinks
    );
    setAddingParticipantCustomerId(null);
    if (saved) {
      setSelectedParticipants((current) =>
        current.some((name) => name.toLowerCase() === rosterName.toLowerCase())
          ? current
          : [...current, rosterName]
      );
    }
  };

  const handleCreatePlayerCustomer = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);
    const customerName = String(formData.get("name") || "").trim();
    if (sharedRoster.some((name) => name.toLowerCase() === customerName.toLowerCase())) {
      toast.error("A player with this name is already on the list.");
      return;
    }
    setCreatingPlayerCustomer(true);
    const result = await createCustomerAction({
      name: String(formData.get("name") || ""),
      phone: String(formData.get("phone") || ""),
      email: String(formData.get("email") || ""),
    });
    setCreatingPlayerCustomer(false);

    if (!result.success) {
      toast.error("Could not add customer", { description: result.error });
      return;
    }

    const createdCustomer: SharedPlayCustomer = result.customer;
    setSharedPlayCustomers((current) => [...current, createdCustomer].sort((a, b) => a.name.localeCompare(b.name)));
    setAddPlayerCustomerOpen(false);
    setNewCustomerPrefill({ name: "", phone: "" });
    form.reset();
    await handleAddSharedParticipant(createdCustomer);
  };

  const handleSetSelectedParticipantsPlaying = async (
    sitIn: boolean,
    sitInClock: string | null = null,
    sitOutClock: string | null = null,
    selectedNamesOverride?: string[],
    sitInDate: string | null = null,
    sitOutDate: string | null = null,
    successMessageOverride?: string
  ): Promise<boolean> => {
    if (savingSharedPlay) return false;
    if (sitIn && activePlayers.length > 0) {
      toast.error("Sit out all active players before starting the next frame.");
      return false;
    }
    const selectedNames = selectedNamesOverride ?? sharedRoster.filter((name) =>
      selectedParticipants.some((selected) => selected.toLowerCase() === name.toLowerCase())
    );
    if (selectedNames.length === 0) {
      toast.error("Select at least one player");
      return false;
    }
    const selectedSet = new Set(selectedNames.map((name) => name.toLowerCase()));
    const nextActive = sitIn
      ? [...new Map([...activePlayers, ...selectedNames].map((name) => [name.toLowerCase(), name])).values()]
      : activePlayers.filter((name) => !selectedSet.has(name.toLowerCase()));
    const maxPlayers = Number(deviceSlot?.devices?.device_type?.max_players || 10);
    if (sitIn && nextActive.length > maxPlayers) {
      toast.error(`This device supports up to ${maxPlayers} players at a time`);
      return false;
    }

    const saved = await handleSaveSharedPlay(
      true,
      sharedRoster,
      nextActive,
      successMessageOverride || `${selectedNames.length} player${selectedNames.length === 1 ? "" : "s"} ${sitIn ? "sat in" : "marked sitting out"}`,
      [],
      sitInClock,
      sitOutClock,
      sitInDate,
      sitOutDate
    );
    if (saved) {
      setActivePlayers(nextActive);
      setSelectedParticipants([]);
      if (sitIn) setSitInDialogOpen(false);
      else if (sitOutClock) setSitOutDialogOpen(false);
    }
    return saved;
  };

  const openSitInDialog = () => {
    setSitInClockDraft(arenaClockTime(sharedPlayNow).slice(0, 5));
    setSitInDateDraft(arenaDate(sharedPlayNow));
    setSitInDialogOpen(true);
  };

  const confirmSitIn = () => {
    const started = resolveBackdatedStartOnDate(sitInDateDraft, sitInClockDraft, sharedPlayNow);
    if (!started.ok) {
      toast.error("Check the sit-in time", { description: started.error });
      return;
    }
    void handleSetSelectedParticipantsPlaying(true, sitInClockDraft, null, undefined, sitInDateDraft);
  };

  const openSitOutAllDialog = () => {
    if (activePlayers.length === 0) return;
    setSelectedParticipants([...activePlayers]);
    setSitOutClockDraft(arenaClockTime(sharedPlayNow).slice(0, 5));
    setSitOutDateDraft(getSelectedOpenPlayDate(activePlayers));
    setSitOutDialogOpen(true);
  };

  const getSelectedOpenPlayDate = (names = selectedParticipants) => {
    const selected = new Set(names.map((name) => name.toLocaleLowerCase()));
    const openPeriods = (booking?.shared_play_participants || [])
      .filter((participant: SharedPlayParticipant) => selected.has(participant.name.toLocaleLowerCase()))
      .flatMap((participant: SharedPlayParticipant) => participant.shared_play_periods || [])
      .filter((period: { started_at: string; ended_at: string | null }) => !period.ended_at)
      .sort((a: { started_at: string }, b: { started_at: string }) => b.started_at.localeCompare(a.started_at));
    const start = openPeriods[0]?.started_at || booking?.checked_in_at;
    return start ? arenaDate(new Date(start)) : arenaDate(sharedPlayNow);
  };

  const confirmSitOutAll = () => {
    const proposedAt = new Date(`${sitOutDateDraft}T${sitOutClockDraft}:00+05:30`);
    if (!Number.isFinite(proposedAt.getTime()) || arenaDate(proposedAt) !== sitOutDateDraft || arenaClockTime(proposedAt).slice(0, 5) !== sitOutClockDraft) {
      toast.error("Choose a valid sit-out date and time.");
      return;
    }
    void handleSetSelectedParticipantsPlaying(
      false,
      null,
      sitOutClockDraft,
      undefined,
      null,
      sitOutDateDraft,
      `All active players sat out at ${formatClockTime12h(proposedAt)} on ${formatDateForDisplay(sitOutDateDraft)}`
    );
  };

  const deviceSlot = booking?.booking_device_slots?.[0];
  const isActiveActualWalkIn = booking?.billed_on_actual_time === true &&
    booking.status === "checked_in" &&
    Boolean(booking.checked_in_at);
  const liveSessionDuration = useMemo(() => {
    if (!isActiveActualWalkIn) return null;
    return formatPlayedDuration(playedMinutes({
      startedAt: new Date(booking.checked_in_at),
      endedAt: sharedPlayNow,
    }));
  }, [isActiveActualWalkIn, booking?.checked_in_at, sharedPlayNow]);
  const canChangeActiveWalkInDevice = booking?.billed_on_actual_time === true &&
    booking.status === "checked_in" &&
    !booking.completed_at &&
    !booking.shared_play_enabled &&
    booking.booking_device_slots?.length === 1;
  const canChangeActiveSharedPlayDevice = booking?.shared_play_enabled === true &&
    booking.status === "checked_in" &&
    !booking.completed_at &&
    booking.booking_device_slots?.length === 1 &&
    ["standard_snooker", "medium_snooker", "american_pool"].includes(
      booking.booking_device_slots?.[0]?.devices?.device_type?.name
    ) &&
    activePlayers.length > 0;
  const canChangeFixedBookingStation = booking?.billed_on_actual_time !== true &&
    !booking?.shared_play_enabled &&
    (booking?.status === "confirmed" || booking?.status === "checked_in") &&
    !booking?.completed_at &&
    booking?.booking_device_slots?.length === 1 &&
    requiresIndividualStationSelection(booking.booking_device_slots?.[0]?.devices?.device_type?.name);
  const canChangeActiveSessionDevice = canChangeActiveWalkInDevice || canChangeActiveSharedPlayDevice || canChangeFixedBookingStation;

  const openDeviceEditor = async () => {
    if (!canChangeActiveSessionDevice) return;
    setLoadingDeviceTypes(true);
    const currentTypeId = deviceSlot?.devices?.device_type?.id || "";
    const currentStationId = deviceSlot?.device_id || "";

    if (canChangeFixedBookingStation && currentTypeId) {
      const stationResult = await getStationOptionsForTypes([currentTypeId]);
      if (!stationResult.success) {
        setLoadingDeviceTypes(false);
        toast.error("Could not load stations", { description: stationResult.error });
        return;
      }
      setDeviceTypeOptions([]);
      setStationOptionsByType(stationResult.stationsByType || {});
      setSelectedDeviceTypeId(currentTypeId);
      setSelectedStationId(currentStationId);
      setLoadingDeviceTypes(false);
      setDeviceEditOpen(true);
      return;
    }

    const types = await getDeviceTypes();
    const filteredTypes = booking?.shared_play_enabled
      ? types.filter((type: any) => ["standard_snooker", "medium_snooker", "american_pool"].includes(type.name))
      : types;
    setDeviceTypeOptions(filteredTypes);

    if (!booking?.shared_play_enabled) {
      const multiStationIds = filteredTypes
        .filter((type: any) => requiresIndividualStationSelection(type.name))
        .map((type: any) => type.id as string);
      const stationResult = await getStationOptionsForTypes(multiStationIds);
      setStationOptionsByType(stationResult.success ? stationResult.stationsByType || {} : {});
    } else {
      setStationOptionsByType({});
    }

    setSelectedDeviceTypeId(currentTypeId);
    setSelectedStationId(currentStationId);
    setLoadingDeviceTypes(false);
    setDeviceEditOpen(true);
  };

  const saveDeviceChange = async () => {
    if (!bookingId) return;
    const currentTypeId = deviceSlot?.devices?.device_type?.id || "";
    const currentStationId = deviceSlot?.device_id || "";
    const isSameTypeStationChange = canChangeFixedBookingStation ||
      (!booking?.shared_play_enabled && selectedDeviceTypeId === currentTypeId && selectedStationId && selectedStationId !== currentStationId);

    if (isSameTypeStationChange) {
      if (!selectedStationId || selectedStationId === currentStationId) return;
      setSavingDeviceChange(true);
      const result = await changeBookingStation(bookingId, selectedStationId);
      setSavingDeviceChange(false);
      if (!result.success) {
        toast.error("Could not change station", { description: result.error });
        return;
      }
      setDeviceEditOpen(false);
      toast.success("Station updated", {
        description: `${result.deviceTypeName} #${result.stationNumber}.`
      });
      await loadBookingDetails();
      onUpdate?.();
      return;
    }

    if (!selectedDeviceTypeId || selectedDeviceTypeId === currentTypeId) return;
    setSavingDeviceChange(true);
    const result = booking.shared_play_enabled
      ? await changeCheckedInSharedPlayDevice(bookingId, selectedDeviceTypeId)
      : await changeCheckedInWalkInDevice(bookingId, selectedDeviceTypeId);
    setSavingDeviceChange(false);
    if (!result.success) {
      toast.error("Could not change device", { description: result.error });
      return;
    }
    setDeviceEditOpen(false);
    toast.success("Session device updated", {
      description: booking.shared_play_enabled
        ? `${result.deviceTypeName} #${result.stationNumber}. Unsettled shared-play charges are recalculated at this device's rates.`
        : `${result.deviceTypeName} #${result.stationNumber}. Its rate will be used for the session at checkout.`
    });
    await loadBookingDetails();
    onUpdate?.();
  };

  const openStartTimeEditor = () => {
    if (!canChangeActiveWalkInDevice || !booking?.checked_in_at) return;
    setStartTimeDraft(arenaClockTime(new Date(booking.checked_in_at)).slice(0, 5));
    setStartDateDraft(arenaDate(new Date(booking.checked_in_at)));
    setEditingStartTime(true);
  };

  const saveStartTimeChange = async () => {
    if (!bookingId || !startTimeDraft || !startDateDraft) return;
    setSavingStartTime(true);
    const result = await changeCheckedInWalkInStartTime(bookingId, startTimeDraft, startDateDraft);
    setSavingStartTime(false);
    if (!result.success) {
      toast.error("Could not change start time", { description: result.error });
      return;
    }
    setEditingStartTime(false);
    toast.success("Session start time updated");
    await loadBookingDetails();
    onUpdate?.();
  };

  const canRescheduleAdvanceSlot = canRescheduleAdvanceBooking(booking);
  const isFiSimulator =
    booking?.walk_in_device_type_name?.trim().toLowerCase() === "fi simulator" ||
    ["fi_simulator", "other"].includes(deviceSlot?.devices?.device_type?.name) ||
    deviceSlot?.devices?.device_type?.display_name?.trim().toLowerCase() === "fi simulator";
  const supportsSharedPlay = (() => {
    const supported = (value: unknown) => [
      "standard_snooker", "medium_snooker", "american_pool",
      "standard snooker", "medium snooker", "american pool", "american snooker",
      "standard snooker table", "medium snooker table", "american pool table",
    ].includes(String(value || "").trim().toLowerCase());
    return supported(booking?.walk_in_device_type_name) || booking?.booking_device_slots?.some((slot: any) =>
      supported(slot.devices?.device_type?.name) ||
      supported(slot.devices?.device_type?.display_name) ||
      supported(slot.device_type)
    );
  })();
  const sharedPlayPeriods = useMemo(
    () => (booking?.shared_play_participants || []).flatMap((participant: any) =>
      (participant.shared_play_periods || []).map((period: any) => ({
        id: period.id,
        participant_id: participant.id,
        started_at: period.started_at,
        ended_at: period.ended_at,
        hourly_rate: period.hourly_rate,
        extra_player_rate: period.extra_player_rate,
        included_players: period.included_players,
        frame_result: period.frame_result,
      }))
    ),
    [booking?.shared_play_participants]
  );
  const sharedPlayEnd = booking?.status === "completed" && booking.completed_at
    ? new Date(booking.completed_at)
    : sharedPlayNow;
  const sharedPlaySessions = useMemo(
    () => getSharedPlayFrames(sharedPlayPeriods, sharedPlayEnd),
    [sharedPlayPeriods, sharedPlayEnd]
  );
  const sharedPlayCalculation = useMemo(() => {
    if (!booking?.shared_play_enabled || !deviceSlot) return null;
    return calculateSharedPlayShares(
      sharedPlayPeriods,
      Number(deviceSlot.hourly_rate || 0),
      Number(deviceSlot.extra_player_charge || 0),
      Number(deviceSlot.included_players || 1),
      booking.status === "completed" ? Number(deviceSlot.slot_total || 0) : null,
      sharedPlayEnd,
    );
  }, [booking?.shared_play_enabled, booking?.status, deviceSlot, sharedPlayPeriods, sharedPlayEnd]);
  const bookingPlayMode = resolveBookingPlayMode(booking);
  const isLoserPaysMode = bookingPlayMode === "loser_pays";
  const unresolvedLoserFrames = useMemo(
    () => (isLoserPaysMode ? getUnresolvedLoserPayFrames(sharedPlaySessions) : []),
    [isLoserPaysMode, sharedPlaySessions]
  );
  const hasUnresolvedLoserFrames = unresolvedLoserFrames.length > 0;
  const participantFrameStats = useMemo(
    () => getParticipantFrameStats(sharedPlaySessions),
    [sharedPlaySessions]
  );
  const activeSharedPlayFrame = useMemo(
    () => sharedPlaySessions.find((session) => session.active) || null,
    [sharedPlaySessions]
  );
  const activeSharedPlayFrameAmount = useMemo(() => {
    if (!activeSharedPlayFrame || !sharedPlayCalculation) return 0;
    const idx = sharedPlaySessions.indexOf(activeSharedPlayFrame);
    return idx >= 0 ? Number(sharedPlayCalculation.sessions[idx]?.amount || 0) : 0;
  }, [activeSharedPlayFrame, sharedPlayCalculation, sharedPlaySessions]);
  const isTwoPlayerLoserPays = Boolean(
    isLoserPaysMode &&
    booking?.status === "checked_in" &&
    (booking?.shared_play_participants || []).length === 2 &&
    !(booking?.shared_play_participants || []).some((participant: SharedPlayParticipant) => participant.checked_out_at)
  );
  const frameResultAmount = frameResultSession
    ? sharedPlayCalculation?.sessions.find((session) =>
        session.startedAt === frameResultSession.startedAt && session.endedAt === frameResultSession.endedAt
      )?.amount
    : undefined;
  const isLiveActualSession =
    (booking?.billed_on_actual_time === true || booking?.shared_play_enabled === true) &&
    booking?.status === "checked_in";
  const sharedPlayOwnerParticipantId = useMemo(
    () =>
      booking?.shared_play_participants
        ? resolveSharedPlayOwnerParticipantId(
            { customer_id: booking.customer_id, customer_name: booking.customer_name },
            booking.shared_play_participants
          )
        : null,
    [booking?.customer_id, booking?.customer_name, booking?.shared_play_participants]
  );
  const sharedPlayPrepaidAvailable = roundToTwo(
    Number(booking?.shared_play_prepaid_available || 0)
  );
  const effectiveOnlineCreditParticipantId = useMemo(() => {
    const participants = (booking?.shared_play_participants || []) as SharedPlayParticipant[];
    if (
      booking?.shared_play_online_credit_participant_id &&
      participants.some((participant) => participant.id === booking.shared_play_online_credit_participant_id)
    ) {
      return booking.shared_play_online_credit_participant_id as string;
    }
    return sharedPlayOwnerParticipantId;
  }, [booking?.shared_play_online_credit_participant_id, booking?.shared_play_participants, sharedPlayOwnerParticipantId]);
  const handleChangeOnlineCreditParticipant = async (participantId: string) => {
    if (!bookingId || savingOnlineCreditRecipient) return;
    setSavingOnlineCreditRecipient(true);
    try {
      const result = await setSharedPlayOnlineCreditParticipant(bookingId, participantId || null);
      if (!result.success) {
        toast.error("Could not update online credit recipient", { description: result.error });
        return;
      }
      toast.success("Online payment credit updated");
      await loadBookingDetails();
      onUpdate?.();
    } finally {
      setSavingOnlineCreditRecipient(false);
    }
  };
  const sharedParticipantShares = useMemo(
    () => new Map((sharedPlayCalculation?.shares || []).map((share) => [share.participantId, share.amount])),
    [sharedPlayCalculation]
  );
  const standardLivePricing = useMemo(() => {
    if (
      !booking?.billed_on_actual_time ||
      booking.status !== "checked_in" ||
      booking.shared_play_enabled ||
      !booking.checked_in_at ||
      !deviceSlot
    ) {
      return null;
    }
    return priceSession({
      playedMinutes: playedMinutes({
        startedAt: new Date(booking.checked_in_at),
        endedAt: sharedPlayNow
      }),
      hourlyRate: Number(deviceSlot.hourly_rate || 0),
      playerCount: Number(deviceSlot.player_count || 1),
      includedPlayers: Number(deviceSlot.included_players || 1),
      extraPlayerCharge: Number(deviceSlot.extra_player_charge || 0)
    });
  }, [booking?.billed_on_actual_time, booking?.status, booking?.shared_play_enabled, booking?.checked_in_at, deviceSlot, sharedPlayNow]);

  const liveSessionBalanceDue = (() => {
    if (!isLiveActualSession) return Number(booking?.balance_due || 0);

    const liveDeviceTotal = booking?.shared_play_enabled
      ? (sharedPlayCalculation?.deviceCharges || 0) + (sharedPlayCalculation?.extraPlayersTotal || 0)
      : standardLivePricing?.deviceSubtotal || 0;
    const discounts =
      Number(booking?.subscription_discount || 0) +
      Number(booking?.promo_discount || 0) +
      Number(booking?.happy_hour_discount || 0) +
      Number(booking?.hour_pass_discount || 0);
    const liveTotal =
      liveDeviceTotal +
      Number(booking?.food_subtotal || 0) +
      Number(booking?.accessories_subtotal || 0) -
      discounts;
    return Math.max(0, Number((liveTotal - Number(booking?.amount_paid || 0)).toFixed(2)));
  })();

  const primaryCustomer =
    booking?.customer ??
    booking?.shared_play_participants?.find(
      (participant: SharedPlayParticipant) =>
        participant.name.trim().toLowerCase() === String(booking?.customer_name || "Player 1").trim().toLowerCase()
    )?.customer ??
    null;

  const dialogMetadata = booking ? (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-secondary-content">
      <div className="flex items-center gap-2">
        <Calendar className="h-4 w-4 shrink-0 text-secondary-content" />
        <span>
          Created: <span className="font-medium text-secondary-content">
            {new Date(booking.created_at).toLocaleString("en-US", {
              month: "2-digit",
              day: "2-digit",
              year: "numeric",
              hour: "2-digit",
              minute: "2-digit"
            })}
          </span>
        </span>
      </div>
      {booking.checked_in_at && (
        <div className="flex flex-wrap items-center gap-2 text-emerald-300">
          <LogIn className="h-4 w-4 shrink-0" />
          {editingStartTime ? (
            <>
              <span>Checked In:</span>
              <Input
                type="date"
                aria-label="Session start date"
                min={arenaDateOffset(-1)}
                max={arenaDate(new Date())}
                value={startDateDraft}
                onChange={(event) => setStartDateDraft(event.target.value)}
                className="h-8 w-[145px] border-[#3f3f46] bg-[var(--surface)] px-2 text-xs text-white [color-scheme:dark]"
              />
              <TimeOfDayField
                name="booking-start-time"
                label="Session start time"
                defaultValue={startTimeDraft}
                onChange={setStartTimeDraft}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Save start time"
                title="Save start time"
                onClick={() => void saveStartTimeChange()}
                disabled={savingStartTime || !startTimeDraft || !startDateDraft}
                className="h-8 w-8 shrink-0 text-emerald-400 hover:text-emerald-300"
              >
                {savingStartTime ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Cancel start time change"
                title="Cancel start time change"
                onClick={() => setEditingStartTime(false)}
                disabled={savingStartTime}
                className="h-8 w-8 shrink-0 text-secondary-content hover:text-white"
              >
                <X className="h-4 w-4" />
              </Button>
            </>
          ) : (
            <>
              <span>
                Checked In: {new Date(booking.checked_in_at).toLocaleString("en-US", {
                  month: "2-digit",
                  day: "2-digit",
                  year: "numeric",
                  hour: "2-digit",
                  minute: "2-digit"
                })}
              </span>
              {canChangeActiveWalkInDevice && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="Edit session start time"
                  title="Edit session start time"
                  onClick={openStartTimeEditor}
                  className="h-7 w-7 text-secondary-content hover:text-primary"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </Button>
              )}
            </>
          )}
        </div>
      )}
      {booking.completed_at && (
        <div className="flex items-center gap-2 text-sky-300">
          <LogOut className="h-4 w-4 shrink-0" />
          <span>
            Checked Out: {new Date(booking.completed_at).toLocaleString("en-US", {
              month: "2-digit",
              day: "2-digit",
              year: "numeric",
              hour: "2-digit",
              minute: "2-digit"
            })}
          </span>
          {isAdmin && isSession && booking.status === "completed" && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Edit checkout time"
              title={Number(booking.amount_paid || 0) > 0 || booking.payment_status === "paid"
                ? "Checkout time can only be edited before payment is recorded"
                : booking.shared_play_enabled
                  ? "Checkout time editing is not available for shared-play sessions"
                  : Number(booking.hour_pass_discount || 0) > 0 || Number(booking.manual_discount || 0) > 0
                    ? "Checkout time cannot be edited after an hour-pass or manual discount"
                    : "Edit checkout time and recalculate the bill"}
              disabled={
                Number(booking.amount_paid || 0) > 0 ||
                booking.payment_status === "paid" ||
                booking.payment_status === "refunded" ||
                booking.shared_play_enabled ||
                Number(booking.hour_pass_discount || 0) > 0 ||
                Number(booking.manual_discount || 0) > 0
              }
              onClick={handleEditSessionCheckout}
              className="h-7 w-7 text-secondary-content hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Pencil className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      )}
    </div>
  ) : null;

  const defaultPlannedEndClock = booking?.checked_in_at
    ? arenaClockTime(new Date(new Date(booking.checked_in_at).getTime() + 60 * 60 * 1000)).slice(0, 5)
    : "";

  const canEditAdvanceExpectedFinish =
    isFixedOnline ||
    (booking?.billed_on_actual_time !== true &&
      booking?.shared_play_enabled === true &&
      (booking?.booking_device_slots?.length ?? 0) === 1);

  const compactExpectedFinish =
    booking &&
    booking.status === "checked_in" &&
    (isSession || canEditAdvanceExpectedFinish) ? (
      editingPlannedEnd ? (
        <div className="space-y-2">
          <p className="text-sm font-semibold text-white">Expected Finish</p>
          <TimeOfDayField
            name="plannedEndDraft"
            label="Expected finish"
            defaultValue={plannedEndDraft}
            onChange={setPlannedEndDraft}
          />
          {!plannedEndDraft && isSession ? (
            <p className="text-[11px] text-muted-content">
              Leave blank to hold the station until checkout.
            </p>
          ) : plannedEndDraftCheck?.ok ? (
            <p className="text-[11px] font-bold text-emerald-400">
              Held until {formatDbTime(plannedEndDraftCheck.session.end.clock)}
            </p>
          ) : (
            <p className="text-[11px] font-bold text-amber-500">
              {plannedEndDraftCheck?.error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              onClick={() => {
                setEditingPlannedEnd(false);
                setPlannedEndDraft("");
              }}
              variant="ghost"
              className="h-8 border border-zinc-800 px-3 text-xs text-muted-content hover:text-white"
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={handleSavePlannedEnd}
              disabled={
                savingPlannedEnd ||
                (!plannedEndDraft && !isSession) ||
                (!!plannedEndDraft && !plannedEndDraftCheck?.ok)
              }
              className="h-8 bg-primary px-3 text-xs font-bold text-[var(--button-text)] hover:bg-primary-hover disabled:opacity-50"
            >
              {savingPlannedEnd ? <Loader2 className="h-4 w-4 animate-spin" /> : plannedEndDraft ? "Save" : "Remove"}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-white">Expected Finish</p>
            <p className="text-xs text-secondary-content">
              {booking.walk_in_planned_end
                ? formatClockTime12h(booking.walk_in_planned_end)
                : defaultPlannedEndClock ? formatDbTime(defaultPlannedEndClock) : "Open / Not set"}
            </p>
          </div>
          <Button
            type="button"
            onClick={() => {
              setPlannedEndDraft(
                booking.walk_in_planned_end
                  ? arenaClockTime(new Date(booking.walk_in_planned_end)).slice(0, 5)
                  : defaultPlannedEndClock || (isFixedOnline ? (deviceSlot?.slot_end_time?.slice(0, 5) || "") : "")
              );
              setEditingPlannedEnd(true);
            }}
            variant="outline"
            className="h-8 shrink-0 border-zinc-700 px-3 text-xs font-semibold text-white hover:bg-white/5"
          >
            {booking.walk_in_planned_end ? "Change" : "Set Finish Time"}
          </Button>
        </div>
      )
    ) : null;

  const hasActiveSharedPlayPlayers = Boolean(booking?.shared_play_enabled && activePlayers.length > 0);

  const actionFooter = booking && !loading && !(bookingId && !hasLoaded) ? (
    <div className={`flex shrink-0 flex-col gap-2 sm:flex-row sm:flex-wrap sm:gap-3 ${variant === "modal"
      ? "border-t border-[#27272a] bg-[var(--surface)] px-3 py-2 sm:items-center sm:px-6 sm:py-3"
      : "border-t-2 border-[#27272a] pt-6"}`}>
      {variant === "modal" && (
        <p className="hidden flex-1 items-center text-sm text-secondary-content sm:flex">
          {hasActiveSharedPlayPlayers
            ? "Players are still active. Sit them out or pick the frame winner before checkout."
            : hasUnresolvedLoserFrames
              ? "Select winner(s) for every finished frame before checking out."
              : "Includes device charges and add-ons. Unpaid balance until checkout."}
        </p>
      )}
      {variant === "modal" && (
        <Button
          onClick={onClose}
          variant="outline"
          className="h-9 w-full justify-center border-[#3f3f46] px-5 text-sm font-medium text-white hover:bg-white/5 hover:text-white sm:w-auto"
        >
          Close
        </Button>
      )}
      {isSession && booking.status === "confirmed" && (
        <Button
          onClick={handleSessionCheckIn}
          disabled={actionLoading}
          className="flex h-10 w-full items-center justify-center gap-2 bg-green-600 px-6 text-sm font-black uppercase text-white hover:bg-green-700 sm:w-auto"
        >
          {actionLoading ? <Loader2 className="h-5 w-5 animate-spin" /> : <LogIn className="h-5 w-5" />}
          Check In &amp; Start Session
        </Button>
      )}
      {booking.status === "checked_in" && (
        isSession
          ? (!booking.shared_play_enabled || (booking.shared_play_participants || []).some((participant: any) => !participant.checked_out_at))
          : booking.shared_play_enabled && (booking.shared_play_participants || []).some((participant: any) => !participant.checked_out_at)
      ) && (
        <Button
          onClick={handleSessionCheckOut}
          disabled={actionLoading || (booking.shared_play_enabled && (participantCheckoutLoading || hasActiveSharedPlayPlayers || hasUnresolvedLoserFrames))}
          title={hasActiveSharedPlayPlayers
            ? "Sit out all active players before checking out"
            : hasUnresolvedLoserFrames
              ? "Select winner(s) for every finished frame before checking out"
              : undefined}
          className="flex h-9 w-full items-center justify-center gap-2 bg-blue-600 px-5 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
        >
          {actionLoading ? <Loader2 className="h-5 w-5 animate-spin" /> : <LogOut className="h-5 w-5" />}
          {booking.shared_play_enabled ? "Check Out All & Pay Later" : "Check Out & Calculate Bill"}
        </Button>
      )}
      {!isSession && booking.status === "confirmed" && (
        <Button
          onClick={handleCheckIn}
          disabled={actionLoading}
          className="flex h-10 w-full items-center justify-center gap-2 bg-green-600 px-6 text-sm font-black uppercase text-white hover:bg-green-700 sm:w-auto"
        >
          {actionLoading ? <Loader2 className="h-5 w-5 animate-spin" /> : <LogIn className="h-5 w-5" />}
          Check In Customer
        </Button>
      )}
      {!isSession && booking.status === "checked_in" && (!booking.shared_play_enabled || (booking.shared_play_participants || []).some((participant: any) => !participant.checked_out_at)) && (
        <Button
          onClick={handleCheckOut}
          disabled={actionLoading || (booking.shared_play_enabled && (participantCheckoutLoading || hasActiveSharedPlayPlayers || hasUnresolvedLoserFrames)) || (!isFixedOnline && !booking.shared_play_enabled && Number(booking.balance_due || 0) > 0 && booking.payment_status !== 'paid')}
          title={hasActiveSharedPlayPlayers
            ? "Sit out all active players before checking out"
            : hasUnresolvedLoserFrames
              ? "Select winner(s) for every finished frame before checking out"
              : undefined}
          className="flex h-9 w-full items-center justify-center gap-2 bg-blue-600 px-5 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
        >
          {actionLoading ? <Loader2 className="h-5 w-5 animate-spin" /> : <LogOut className="h-5 w-5" />}
          {booking.shared_play_enabled ? "Check Out All" : "Check Out Customer"}
        </Button>
      )}
      {variant === "page" && (
        <Button
          onClick={onClose}
          variant="outline"
          className="h-10 w-full border-[#3f3f46] px-6 text-sm font-bold text-white hover:bg-white/5 hover:text-white sm:ml-auto sm:w-auto"
        >
          Close
        </Button>
      )}
    </div>
  ) : null;

  // The detail panel itself, wrapped either in a Dialog or in plain page markup
  // further down. Kept as one expression so both modes render exactly the same
  // thing and cannot drift apart.
  const detailBody = (
    <>
          {loading || (bookingId && !hasLoaded) ? (
            <div className="h-96 flex items-center justify-center">
              <BreakpointLoader size="md" text="Loading Booking..." />
            </div>
          ) : booking ? (
            <div className={variant === "modal" ? "mt-5 space-y-4" : "mt-2 space-y-2"}>
              {variant === "page" && (
              <Card className="rounded-xl border-zinc-800 bg-[var(--background)] p-3 shadow-none sm:px-4 sm:py-3">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between lg:flex-nowrap">
                  <div className="flex min-w-0 flex-col gap-y-2 text-xs sm:flex-row sm:flex-wrap sm:gap-x-5">
                    <div className="flex min-w-0 items-center gap-2 text-secondary-content">
                      <Calendar className="h-3.5 w-3.5 shrink-0 text-primary" />
                      <span className="min-w-0">Created: <span className="font-semibold text-white">{new Date(booking.created_at).toLocaleString()}</span></span>
                    </div>
                    {booking.checked_in_at && (
                      <div className="flex min-w-0 flex-wrap items-center gap-2 text-emerald-300">
                        <LogIn className="h-3.5 w-3.5 shrink-0" />
                        {editingStartTime ? (
                          <>
                            <span>Checked in:</span>
                            <Input
                              type="date"
                              aria-label="Session start date"
                              min={arenaDateOffset(-1)}
                              max={arenaDate(new Date())}
                              value={startDateDraft}
                              onChange={(event) => setStartDateDraft(event.target.value)}
                              className="h-8 w-[145px] border-[#3f3f46] bg-[var(--surface)] px-2 text-xs text-white [color-scheme:dark]"
                            />
                            <TimeOfDayField
                              name="booking-start-time"
                              label="Session start time"
                              defaultValue={startTimeDraft}
                              onChange={setStartTimeDraft}
                            />
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              aria-label="Save start time"
                              title="Save start time"
                              onClick={() => void saveStartTimeChange()}
                              disabled={savingStartTime || !startTimeDraft || !startDateDraft}
                              className="h-8 w-8 shrink-0 text-emerald-400 hover:text-emerald-300"
                            >
                              {savingStartTime ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              aria-label="Cancel start time change"
                              title="Cancel start time change"
                              onClick={() => setEditingStartTime(false)}
                              disabled={savingStartTime}
                              className="h-8 w-8 shrink-0 text-secondary-content hover:text-white"
                            >
                              <X className="h-4 w-4" />
                            </Button>
                          </>
                        ) : (
                          <>
                            <span className="min-w-0">Checked in: {new Date(booking.checked_in_at).toLocaleString()}</span>
                            {canChangeActiveWalkInDevice && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                aria-label="Edit session start time"
                                title="Edit session start time"
                                onClick={openStartTimeEditor}
                                className="h-7 w-7 text-secondary-content hover:text-primary"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </Button>
                            )}
                          </>
                        )}
                      </div>
                    )}
                    {booking.completed_at && (
                      <div className="flex min-w-0 flex-wrap items-center gap-2 text-sky-300">
                        <LogOut className="h-3.5 w-3.5 shrink-0" />
                        <span>Checked out: {new Date(booking.completed_at).toLocaleString()}</span>
                        {isAdmin && isSession && booking.status === "completed" && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label="Edit checkout time"
                            title={Number(booking.amount_paid || 0) > 0 || booking.payment_status === "paid"
                              ? "Checkout time can only be edited before payment is recorded"
                              : booking.shared_play_enabled
                                ? "Checkout time editing is not available for shared-play sessions"
                                : Number(booking.hour_pass_discount || 0) > 0 || Number(booking.manual_discount || 0) > 0
                                  ? "Checkout time cannot be edited after an hour-pass or manual discount"
                                  : "Edit checkout time and recalculate the bill"}
                            disabled={
                              Number(booking.amount_paid || 0) > 0 ||
                              booking.payment_status === "paid" ||
                              booking.payment_status === "refunded" ||
                              booking.shared_play_enabled ||
                              Number(booking.hour_pass_discount || 0) > 0 ||
                              Number(booking.manual_discount || 0) > 0
                            }
                            onClick={handleEditSessionCheckout}
                            className="h-7 w-7 text-secondary-content hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                  {isAdmin && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setDeleteBookingOpen(true)}
                      className="h-9 w-full justify-center border-red-900/70 bg-red-950/20 text-red-300 hover:bg-red-950/60 hover:text-red-200 sm:w-auto sm:shrink-0"
                    >
                      <Trash2 className="mr-2 h-4 w-4" /> Delete Booking
                    </Button>
                  )}
                </div>
              </Card>
              )}

              <div className={`grid grid-cols-1 items-start ${
                bookingInfoExpanded
                  ? variant === "modal"
                    ? "gap-4 xl:grid-cols-[minmax(280px,0.9fr)_minmax(0,1.8fr)]"
                    : "gap-3 xl:grid-cols-[minmax(320px,0.9fr)_minmax(0,1.8fr)]"
                  : "gap-3"
              }`}>
                <button
                  type="button"
                  aria-expanded={bookingInfoExpanded}
                  aria-controls="booking-info-panel"
                  onClick={() => setBookingInfoExpanded((expanded) => !expanded)}
                  className={`flex w-full items-center gap-3 rounded-xl border border-[#27272a] bg-[var(--surface)] px-4 py-3 text-left hover:border-[#3f3f46] ${
                    bookingInfoExpanded ? "xl:col-span-2" : ""
                  }`}
                >
                  <Info className="h-4 w-4 shrink-0 text-primary" />
                  <span className="font-semibold text-white">Booking info</span>
                  <span className="ml-auto text-xs text-secondary-content">
                    {bookingInfoExpanded ? "Hide details" : "Show details"}
                  </span>
                  <ChevronDown className={`h-4 w-4 shrink-0 text-secondary-content transition-transform ${
                    bookingInfoExpanded ? "rotate-180" : ""
                  }`} />
                </button>
                <div
                  id="booking-info-panel"
                  className={`${!bookingInfoExpanded ? "hidden " : ""}space-y-3`}
                >
              <div className="flex flex-col-reverse gap-4">
                {/* Customer Information */}
                <Card className="rounded-2xl border-zinc-800 bg-gradient-to-br from-[var(--background)] to-zinc-950 p-4 shadow-lg shadow-black/10">
                  <div className="mb-3 flex items-center gap-3">
                    <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-primary/20 bg-primary/10">
                      <User className="h-4 w-4 text-primary" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <h3 className="text-base font-semibold text-white">Customer Details</h3>
                    </div>
                    {primaryCustomer?.id && (
                      <EditCustomerButton
                        customer={{
                          id: primaryCustomer.id,
                          name: primaryCustomer.name,
                          phone: primaryCustomer.phone,
                          email: primaryCustomer.email,
                          date_of_birth: primaryCustomer.date_of_birth,
                          photo_url: primaryCustomer.photo_url ?? null,
                        }}
                        onUpdated={loadBookingDetails}
                      />
                    )}
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-zinc-800 text-sm font-black text-white">
                      {primaryCustomer?.photo_url ? (
                        <img
                          src={primaryCustomer.photo_url}
                          alt={primaryCustomer.name || booking.customer_name || "Customer"}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        (primaryCustomer?.name || booking.customer_name || "?").slice(0, 1).toUpperCase()
                      )}
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs text-secondary-content">Primary Customer</p>
                      <p className="truncate text-base font-semibold text-white">
                        {primaryCustomer?.name ?? booking.customer_name}
                      </p>
                      <p className="truncate text-sm text-secondary-content">
                        {primaryCustomer?.phone ?? booking.customer_phone}
                        {(primaryCustomer ? primaryCustomer.email : booking.customer_email)
                          ? ` · ${primaryCustomer ? primaryCustomer.email : booking.customer_email}`
                          : ""}
                      </p>
                    </div>
                  </div>
                </Card>

                {/* Device Slot Information */}
                <Card className="rounded-2xl border-zinc-800 bg-gradient-to-br from-[var(--background)] to-zinc-950 p-4 shadow-lg shadow-black/10">
                  <div className="mb-4 flex items-center gap-2 border-b border-zinc-800 pb-3">
                    <Clock className="h-4 w-4 text-primary" />
                    <h3 className="text-base font-semibold text-white">Session &amp; Table</h3>
                  </div>
                  <div className="space-y-3">
                    <div className="flex items-center gap-3">
                      {/(snooker|pool)/i.test(String(deviceSlot?.device_type || "")) ? (
                        <img src="/snooker-accessory-icon.png" alt="" className="h-4 w-4 shrink-0 object-contain" />
                      ) : (
                        <Table2 className="h-4 w-4 shrink-0 text-primary" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex w-full min-w-0 flex-wrap items-center gap-2">
                          {deviceEditOpen ? (
                            <>
                              {!canChangeFixedBookingStation && (
                                <select
                                  aria-label="Device type"
                                  value={selectedDeviceTypeId}
                                  onChange={(event) => {
                                    const nextTypeId = event.target.value;
                                    setSelectedDeviceTypeId(nextTypeId);
                                    if (nextTypeId === deviceSlot?.devices?.device_type?.id) {
                                      setSelectedStationId(deviceSlot?.device_id || "");
                                    } else {
                                      setSelectedStationId((stationOptionsByType[nextTypeId] || [])[0]?.id || "");
                                    }
                                  }}
                                  className="h-9 min-w-0 max-w-[280px] flex-1 rounded-md border border-[#3f3f46] bg-[var(--surface)] px-3 text-sm font-semibold text-white"
                                >
                                  {deviceTypeOptions.map((type) => (
                                    <option key={type.id} value={type.id}>
                                      {type.display_name} · ₹{Number(type.regular_hourly_rate || 0).toFixed(0)}/hour
                                    </option>
                                  ))}
                                </select>
                              )}
                              {(canChangeFixedBookingStation ||
                                (!booking?.shared_play_enabled &&
                                  selectedDeviceTypeId === deviceSlot?.devices?.device_type?.id &&
                                  (stationOptionsByType[selectedDeviceTypeId]?.length ?? 0) > 1)) && (
                                <select
                                  aria-label="Station"
                                  value={selectedStationId}
                                  onChange={(event) => setSelectedStationId(event.target.value)}
                                  className="h-9 min-w-0 max-w-[280px] flex-1 rounded-md border border-[#3f3f46] bg-[var(--surface)] px-3 text-sm font-semibold text-white"
                                >
                                  {(stationOptionsByType[selectedDeviceTypeId] || []).map((station, index) => (
                                    <option key={station.id} value={station.id}>
                                      {stationShortLabel(deviceSlot?.devices?.device_type?.name, index)} · {station.station_number}
                                      {station.id === deviceSlot?.device_id ? " (Current)" : station.isOccupied ? " (In use now)" : ""}
                                    </option>
                                  ))}
                                </select>
                              )}
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                aria-label="Save device change"
                                title="Save device change"
                                onClick={() => void saveDeviceChange()}
                                disabled={
                                  savingDeviceChange ||
                                  (canChangeFixedBookingStation
                                    ? !selectedStationId || selectedStationId === deviceSlot?.device_id
                                    : !selectedDeviceTypeId ||
                                      (selectedDeviceTypeId === deviceSlot?.devices?.device_type?.id &&
                                        (!selectedStationId || selectedStationId === deviceSlot?.device_id)))
                                }
                                className="h-8 w-8 shrink-0 text-emerald-400 hover:text-emerald-300"
                              >
                                {savingDeviceChange ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                aria-label="Cancel device change"
                                title="Cancel device change"
                                onClick={() => setDeviceEditOpen(false)}
                                disabled={savingDeviceChange}
                                className="h-8 w-8 shrink-0 text-secondary-content hover:text-white"
                              >
                                <X className="h-4 w-4" />
                              </Button>
                            </>
                          ) : (
                            <>
                              <p className="min-w-0 flex-1 text-base font-bold text-white">
                                {deviceSlot?.device_type} #{deviceSlot?.device_station_number}
                              </p>
                              {canChangeActiveSessionDevice && (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  aria-label="Edit device"
                                  title={booking.shared_play_enabled ? "Change device and recalculate shared-play charges" : "Edit device"}
                                  onClick={() => void openDeviceEditor()}
                                  disabled={loadingDeviceTypes}
                                  className="h-7 w-7 text-secondary-content hover:text-primary"
                                >
                                  {loadingDeviceTypes
                                    ? <Loader2 className="h-4 w-4 animate-spin" />
                                    : <Pencil className="h-4 w-4" />}
                                </Button>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                      <div className="flex shrink-0 flex-col items-center gap-1">
                        <div className="rounded-md bg-white p-1">
                          <QRCodeSVG value={booking.booking_number} size={64} level="H" />
                        </div>
                        <span className="text-center text-[9px] leading-tight text-secondary-content">
                          Scan to check-in/track
                        </span>
                      </div>
                    </div>
                    {isActiveActualWalkIn && liveSessionDuration && (
                      <div>
                        {booking.shared_play_enabled ? (
                          <>
                            <div className="flex items-center justify-between gap-3">
                              <p className="text-xs font-medium text-secondary-content">Shared Play Status</p>
                              <span className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${
                                activePlayers.length > 0
                                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                                  : "border-amber-500/30 bg-amber-500/10 text-amber-300"
                              }`}>
                                {activePlayers.length > 0
                                  ? `Frame active · ${activePlayers.length} playing`
                                  : "Waiting for Sit In"}
                              </span>
                            </div>
                            <p className="mt-1 text-xs text-secondary-content">
                              Checked in at {formatClockTime12h(booking.checked_in_at)}. Player timers run only while sat in.
                            </p>
                          </>
                        ) : (
                          <>
                            <div className="flex items-center justify-between gap-3">
                              <p className="text-xs font-medium text-secondary-content">Live Session Timer</p>
                              <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-xs font-semibold text-amber-300">
                                Playing for {liveSessionDuration}
                              </span>
                            </div>
                            <p className="mt-1 text-xs text-secondary-content">
                              Elapsed time: {liveSessionDuration} ({formatClockTime12h(booking.checked_in_at)} – ongoing)
                            </p>
                          </>
                        )}
                      </div>
                    )}
                    {!isActiveActualWalkIn && (
                    <div className="flex items-start gap-3">
                      <Calendar className="h-4 w-4 text-primary mt-0.5" />
                      <div className="flex-1">
                        <p className="text-label-enhanced text-muted-content mb-1">Date</p>
                        <p className="text-base text-white font-semibold">
                          {deviceSlot?.slot_date
                            ? new Date(deviceSlot.slot_date).toLocaleDateString()
                            : booking.checked_in_at
                              ? new Date(`${arenaDate(new Date(booking.checked_in_at))}T00:00:00`).toLocaleDateString()
                              : "N/A"}
                        </p>
                      </div>
                    </div>
                    )}
                    {!isActiveActualWalkIn && (
                    <div className="flex items-start gap-3">
                      <Clock className="h-4 w-4 text-primary mt-0.5" />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <p className="text-label-enhanced text-muted-content">Time Slot</p>
                          {canRescheduleAdvanceSlot && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              aria-label="Move time slot"
                              onClick={() => setRescheduleOpen(true)}
                              className="h-7 gap-1 px-2 text-xs font-semibold text-primary hover:bg-primary/10 hover:text-primary"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                              Move time
                            </Button>
                          )}
                        </div>
                        <p className="text-base text-white font-semibold">
                          {isActiveActualWalkIn
                            ? `Playing for ${liveSessionDuration}`
                            : deviceSlot
                              ? formatDbTimeRange(deviceSlot.slot_start_time, deviceSlot.slot_end_time)
                              : booking.checked_in_at && booking.completed_at
                                ? `${formatClockTime12h(booking.checked_in_at)} - ${formatClockTime12h(booking.completed_at)}`
                                : "N/A"}
                        </p>
                        <p className="text-sm-enhanced text-secondary-content mt-1">
                          Duration: {deviceSlot?.duration_hours != null
                            ? `${deviceSlot.duration_hours}h`
                            : booking.checked_in_at && booking.completed_at
                              ? formatPlayedDuration(Math.ceil((new Date(booking.completed_at).getTime() - new Date(booking.checked_in_at).getTime()) / 60_000))
                              : "N/A"}
                        </p>
                      </div>
                    </div>
                    )}
                    {deviceSlot?.hourly_rate != null && (
                      <div className="flex items-center justify-between gap-3 border-t border-zinc-800 pt-3">
                        <p className="text-sm text-secondary-content">Rate</p>
                        <p className="text-base font-bold text-white">
                          ₹{Number(deviceSlot.hourly_rate).toLocaleString("en-IN")}/hr
                          <span className="font-normal text-secondary-content">
                            {" "}· {booking.shared_play_enabled ? "Shared rate" : "Standard rate"}
                          </span>
                        </p>
                      </div>
                    )}
                  </div>
                </Card>
              </div>
                {isSession && (
                  <SessionTimeline
                    status={booking.status}
                    createdAt={booking.created_at}
                    checkedInAt={booking.checked_in_at}
                    completedAt={booking.completed_at}
                    plannedEndAt={booking.walk_in_planned_end}
                    totalAmount={booking.total_amount}
                    sharedPlayEnabled={booking.shared_play_enabled}
                    playMode={booking.play_mode}
                    sharedPlayParticipants={booking.shared_play_participants || []}
                    compact={variant === "modal" && booking.status === "checked_in"}
                    expectedFinish={variant === "modal" ? compactExpectedFinish : undefined}
                  />
                )}
                {variant === "modal" && canEditAdvanceExpectedFinish && booking.status === "checked_in" && (
                  <Card className="rounded-xl border border-[#27272a] bg-[var(--surface)] p-4">
                    {compactExpectedFinish}
                  </Card>
                )}
                {variant === "page" && (isSession || canEditAdvanceExpectedFinish) && booking.status === "checked_in" && (
                  <Card className="space-y-3 rounded-xl border border-[#27272a] bg-[var(--surface)] p-3">
                    <div className="flex items-center justify-between gap-3">
                      <p className="text-xs font-black uppercase tracking-wider text-muted-content">
                        Expected finish
                      </p>
                      {!editingPlannedEnd && (booking.walk_in_planned_end || defaultPlannedEndClock) && (
                        <span className="text-sm font-black text-blue-300">
                          {booking.walk_in_planned_end
                            ? formatClockTime12h(booking.walk_in_planned_end)
                            : formatDbTime(defaultPlannedEndClock)}
                        </span>
                      )}
                    </div>
                    {!editingPlannedEnd ? (
                      <div className="flex items-center justify-between gap-3">
                        <p className="text-xs leading-relaxed text-muted-content">
                          {booking.walk_in_planned_end
                            ? "The booking stays checked in until you check them out. Change this time if they extend."
                            : "Defaults to one hour after check-in. Change this time if they extend."}
                        </p>
                        <Button
                          onClick={() => {
                            setPlannedEndDraft(
                              booking.walk_in_planned_end
                                ? arenaClockTime(new Date(booking.walk_in_planned_end)).slice(0, 5)
                                : defaultPlannedEndClock || (isFixedOnline ? (deviceSlot?.slot_end_time?.slice(0, 5) || "") : "")
                            );
                            setEditingPlannedEnd(true);
                          }}
                          variant="ghost"
                          className="h-9 shrink-0 rounded-lg border border-zinc-800 px-4 text-xs font-black uppercase text-zinc-300 hover:text-white"
                        >
                          {booking.walk_in_planned_end ? "Change" : "Set"}
                        </Button>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <TimeOfDayField
                          name="plannedEndDraft"
                          label="Expected finish"
                          defaultValue={plannedEndDraft}
                          onChange={setPlannedEndDraft}
                        />
                        {!plannedEndDraft && isSession ? (
                          <p className="text-[11px] leading-relaxed text-muted-content">
                            Save with this blank to take the plan off and hold the station until checkout.
                          </p>
                        ) : plannedEndDraftCheck?.ok ? (
                          <p className="text-[11px] font-bold text-emerald-400">
                            Held until {formatDbTime(plannedEndDraftCheck.session.end.clock)}
                          </p>
                        ) : (
                          <p className="text-[11px] font-bold text-amber-500">
                            {plannedEndDraftCheck?.error}
                          </p>
                        )}
                        <div className="flex gap-2">
                          <Button
                            onClick={() => {
                              setEditingPlannedEnd(false);
                              setPlannedEndDraft("");
                            }}
                            variant="ghost"
                            className="h-9 flex-1 rounded-lg border border-zinc-800 text-xs font-black uppercase text-muted-content hover:text-white"
                          >
                            Cancel
                          </Button>
                          <Button
                            onClick={handleSavePlannedEnd}
                            disabled={
                              savingPlannedEnd ||
                              (!plannedEndDraft && !isSession) ||
                              (!!plannedEndDraft && !plannedEndDraftCheck?.ok)
                            }
                            className="h-9 flex-1 rounded-lg bg-gradient-primary text-xs font-black uppercase text-[var(--button-text)] hover:bg-gradient-primary-hover disabled:opacity-50"
                          >
                            {savingPlannedEnd ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : plannedEndDraft ? (
                              "Save"
                            ) : isSession ? (
                              "Remove"
                            ) : (
                              "Save"
                            )}
                          </Button>
                        </div>
                      </div>
                    )}
                  </Card>
                )}
                </div>

                <div className="space-y-3">

              {booking.booking_device_slots && booking.booking_device_slots.length > 0 && (
                <div className={`overflow-hidden rounded-2xl border bg-[var(--background)] ${
                  isLoserPaysMode ? "border-primary/30 shadow-[0_0_25px_rgba(245,184,0,0.06)]" : "border-[#27272a]"
                }`}>
                  {isLoserPaysMode ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-primary/25 bg-gradient-to-r from-amber-500/15 via-[var(--surface)] to-emerald-500/10 px-4 py-3">
                      <div className="flex items-center gap-2.5">
                        <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-primary/40 bg-primary/15 text-primary">
                          <Trophy className="h-4 w-4" />
                        </span>
                        <div>
                          <h3 className="text-sm font-black uppercase tracking-wider text-primary">
                            Loser Pays Arena
                          </h3>
                          <p className="text-[11px] text-secondary-content">
                            {deviceSlot?.device_type || "Snooker Table"} · ₹{Number(deviceSlot?.hourly_rate || 0).toLocaleString("en-IN")}/hr
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-full border border-primary/35 bg-primary/10 px-2.5 py-1 text-[11px] font-bold text-primary">
                          {(booking.shared_play_participants || []).length === 2
                            ? "1v1 Match"
                            : (booking.shared_play_participants || []).length > 2
                              ? `${(booking.shared_play_participants || []).length} Players Ring`
                              : "Match Setup"}
                        </span>
                        <span className="rounded-full border border-[#3f3f46] bg-[var(--background)] px-2.5 py-1 text-[11px] font-bold tabular-nums text-white">
                          {sharedPlaySessions.filter((session) => !session.active).length} frame{sharedPlaySessions.filter((session) => !session.active).length === 1 ? "" : "s"} · ₹{Number(sharedPlayCalculation?.sessions.reduce((sum, session) => sum + session.amount, 0) || 0).toFixed(2)}
                        </span>
                      </div>
                    </div>
                  ) : (
                    <h3 className="flex items-center gap-2 border-b border-[#27272a] px-4 py-3 text-base font-semibold text-white">
                      <Gamepad2 className="h-4 w-4 text-primary" />
                      Game Session
                    </h3>
                  )}
              {/* Game Orders */}
              {!booking.shared_play_enabled && booking.booking_device_slots.length > 0 && (
                <Card className="space-y-4 rounded-none border-0 bg-transparent p-4">
                  <div className="space-y-2">
                    {booking.booking_device_slots.map((slot: any) => {
                      const currentPlayerCount = slot.player_count || slot.included_players || 1;
                      const displayPlayerCount = booking.shared_play_enabled
                        ? Math.max(sharedRoster.length, 1)
                        : currentPlayerCount;
                      const includedPlayers = slot.included_players || 1;
                      const maxPlayers = slot.devices?.device_type?.max_players || 10;
                      const extraPlayers = booking.shared_play_enabled
                        ? 0
                        : Math.max(0, currentPlayerCount - includedPlayers);
                      /**
                       * The charge actually billed, not the headline rate.
                       *
                       * This multiplied the extra-player count by the *hourly*
                       * rate and ignored duration, so a seven-minute session with
                       * six extra players showed 6 x 79 = 474 against a real
                       * charge of 54. The stored column already holds what was
                       * billed - it is written by the same helper that priced the
                       * session - so there is nothing to recompute here.
                       */
                      const extraPlayersCharge = isActiveActualWalkIn && standardLivePricing
                        ? standardLivePricing.extraPlayersTotal
                        : Number(slot.extra_players_total || 0);
                      const baseRate = isActiveActualWalkIn && standardLivePricing
                        ? standardLivePricing.deviceCharges
                        : Number(slot.slot_total || 0);
                      const canEdit = canEditBilling && !booking.shared_play_enabled;

                      return (
                        <div key={slot.id} className="bg-[var(--surface)] border border-[#27272a] rounded-lg p-4 space-y-3">
                          {/* Game/Device Info */}
                          <div className="flex justify-between items-start">
                            <div>
                              <p className="text-sm font-black text-white">{slot.device_type}</p>
                              <p className="text-sm font-semibold text-secondary-content">
                                {isActiveActualWalkIn && !booking.shared_play_enabled
                                  ? `Playing for ${liveSessionDuration} · ₹${Number(slot.hourly_rate).toLocaleString('en-IN')}/hr`
                                  : booking.shared_play_enabled
                                    ? `${isLoserPaysMode ? "Loser Pays" : "Shared play"} · ₹${Number(slot.hourly_rate).toLocaleString('en-IN')}/hr`
                                    : `${slot.duration_hours}h × ₹${Number(slot.hourly_rate).toLocaleString('en-IN')}/hr`}
                              </p>
                            </div>
                            <div className="text-right">
                              <p className="text-sm font-black text-white">₹{baseRate.toLocaleString('en-IN')}</p>
                              <p className="text-[11px] text-data-placeholder uppercase">Base Rate</p>
                            </div>
                          </div>

                          {/* Player Count Control */}
                          <div className="pt-2 border-t border-[#27272a]/50 space-y-2">
                            <div className="flex items-center justify-between">
                              <div>
                                <p className="text-sm font-bold text-white uppercase">
                                  {booking.shared_play_enabled ? "Participants" : "Player Count"}
                                </p>
                                <p className="text-min-enhanced text-secondary-content">
                                  {booking.shared_play_enabled
                                    ? `${activePlayers.length} currently playing • ${Math.max(0, displayPlayerCount - activePlayers.length)} sitting out`
                                    : `${includedPlayers} included • Max ${maxPlayers}`}
                                </p>
                              </div>
                              {canEdit ? (
                                <div className="flex items-center gap-3">
                                  <Button
                                    size="sm"
                                    onClick={() => handleUpdatePlayerCount(slot.id, currentPlayerCount - 1, maxPlayers)}
                                    disabled={updatingPlayerCount || currentPlayerCount <= 1}
                                    className="h-8 w-8 p-0 bg-primary hover:bg-primary-hover text-black disabled:opacity-30"
                                  >
                                    <Minus className="h-3 w-3 bg-primary hover:bg-primary-hover text-black font-black" />
                                  </Button>
                                  <span className="text-lg font-black text-white w-8 text-center">
                                    {currentPlayerCount}
                                  </span>
                                  <Button
                                    size="sm"
                                    onClick={() => handleUpdatePlayerCount(slot.id, currentPlayerCount + 1, maxPlayers)}
                                    disabled={updatingPlayerCount || currentPlayerCount >= maxPlayers}
                                    className="h-8 w-8 p-0 bg-primary hover:bg-primary-hover text-black disabled:opacity-30"
                                  >
                                    <Plus className="h-3 w-3" />
                                  </Button>
                                </div>
                              ) : (
                                <span className="text-lg font-black text-white">{displayPlayerCount}</span>
                              )}
                            </div>

                            {/* Extra Players Charge */}
                            {!booking.shared_play_enabled && extraPlayers > 0 && (
                              <div className="flex justify-between items-center pt-2 border-t border-[#27272a]/30">
                                <div>
                                  <p className="text-sm font-bold text-primary">Extra Players</p>
                                  <p className="text-sm text-secondary-content font-medium">
                                    {extraPlayers} player{extraPlayers > 1 ? 's' : ''} × ₹{Number(slot.extra_player_charge || 0).toLocaleString('en-IN')}/hr
                                  </p>
                                </div>
                                <div className="text-right">
                                  <p className="text-sm font-black text-primary">₹{extraPlayersCharge.toLocaleString('en-IN')}</p>
                                  <p className="text-[11px] text-muted-content uppercase">Additional</p>
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </Card>
              )}

              {(supportsSharedPlay || booking.shared_play_enabled) &&
                !isFiSimulator &&
                booking.booking_device_slots?.length === 1 &&
                (booking.status === "checked_in" || (booking.status === "completed" && booking.shared_play_enabled)) && (
                <Card className="space-y-2 rounded-none border-0 border-t border-[#27272a] bg-transparent p-3">
                  {booking.status === "checked_in" && !booking.shared_play_enabled && (
                    <div className="flex flex-col gap-3 rounded-lg border border-[#27272a] bg-[var(--surface)] p-3 sm:flex-row sm:items-center sm:justify-between">
                      <p className="text-xs text-secondary-content">
                        Switch to Shared Play or Loser Pays. Initial Classic Play time resets cleanly when enabled.
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          disabled={savingSharedPlay}
                          onClick={() => handleEnableSharedPlay("shared")}
                          className="border-primary/40 font-bold text-primary hover:bg-primary/10"
                        >
                          {savingSharedPlay && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                          Enable Shared Play
                        </Button>
                        <Button
                          type="button"
                          disabled={savingSharedPlay}
                          onClick={() => handleEnableSharedPlay("loser_pays")}
                          className="bg-primary font-black text-black hover:bg-primary-hover"
                        >
                          {savingSharedPlay && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                          Enable Loser Pays
                        </Button>
                      </div>
                    </div>
                  )}

                  {booking.shared_play_enabled && (
                    <div className="space-y-2 pt-2">
                      {!isLoserPaysMode && booking.status === "completed" && (
                        <p className="rounded-md border border-primary/20 bg-primary/5 px-3 py-2 text-xs text-secondary-content">
                          Final participant billing. Choose a payment method and mark each person paid after collecting their balance.
                        </p>
                      )}
                      {!isLoserPaysMode && activePlayers.length === 0 && booking.status === "checked_in" && (
                        <p className="text-xs font-semibold text-amber-300">
                          Everyone is sitting out. Select the players for the next frame and tap Sit in.
                        </p>
                      )}
                      {!isLoserPaysMode && activePlayers.length > 0 && booking.status === "checked_in" && (
                        <p className="text-xs font-semibold text-secondary-content">
                          End the frame by sitting out everyone, then select players for the next frame.
                        </p>
                      )}
                      {booking.status === "checked_in" && sharedPlayPrepaidAvailable > 0 && (booking.shared_play_participants || []).length > 0 && (
                        <div className="flex flex-col gap-2 rounded-lg border border-sky-500/30 bg-sky-500/5 p-3 sm:flex-row sm:items-center sm:justify-between">
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-sky-200">
                              Online / pre-paid credit: ₹{sharedPlayPrepaidAvailable.toFixed(2)} available
                            </p>
                            <p className="text-[11px] text-secondary-content">
                              Deducted from the selected player first; any remaining amount is credited to the owner&apos;s wallet on checkout.
                            </p>
                          </div>
                          <div className="w-full sm:w-56">
                            <Select
                              value={effectiveOnlineCreditParticipantId || ""}
                              disabled={savingOnlineCreditRecipient}
                              onValueChange={(value) => void handleChangeOnlineCreditParticipant(value)}
                            >
                              <SelectTrigger className="h-9 border-sky-500/30 bg-[var(--surface)] text-xs text-white">
                                <SelectValue placeholder="Choose player" />
                              </SelectTrigger>
                              <SelectContent>
                                {(booking.shared_play_participants || []).map((participant: SharedPlayParticipant) => (
                                  <SelectItem key={participant.id} value={participant.id}>
                                    {participant.name}
                                    {participant.id === sharedPlayOwnerParticipantId ? " (Owner)" : ""}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                        </div>
                      )}
                      {isLoserPaysMode ? (() => {
                        const participants = (booking.shared_play_participants || []) as SharedPlayParticipant[];
                        const completedFrames = sharedPlaySessions
                          .map((session, index) => ({
                            session,
                            index,
                            amount: Number(sharedPlayCalculation?.sessions[index]?.amount || 0),
                          }))
                          .filter((entry) => !entry.session.active);
                        const nextFrameNumber = completedFrames.length + 1;
                        const activeFrameNumber = activeSharedPlayFrame
                          ? sharedPlaySessions.indexOf(activeSharedPlayFrame) + 1
                          : nextFrameNumber;
                        const activeElapsedSeconds = activeSharedPlayFrame
                          ? Math.max(0, Math.floor((sharedPlayNow.getTime() - activeSharedPlayFrame.startedAt) / 1000))
                          : 0;
                        const activeClockMmSs = `${String(Math.floor(activeElapsedSeconds / 60)).padStart(2, "0")}:${String(activeElapsedSeconds % 60).padStart(2, "0")}`;
                        const pendingUnresolvedFrame = unresolvedLoserFrames[0] || null;
                        const pendingUnresolvedNumber = pendingUnresolvedFrame
                          ? sharedPlaySessions.indexOf(pendingUnresolvedFrame) + 1
                          : 0;
                        const pendingUnresolvedDurationMins = pendingUnresolvedFrame
                          ? Math.max(1, Math.floor((pendingUnresolvedFrame.endedAt - pendingUnresolvedFrame.startedAt) / 60_000))
                          : 0;
                        const pendingUnresolvedAmount = pendingUnresolvedFrame
                          ? Number(sharedPlayCalculation?.sessions[sharedPlaySessions.indexOf(pendingUnresolvedFrame)]?.amount || 0)
                          : 0;
                        const pendingTargetParticipants = pendingUnresolvedFrame
                          ? pendingUnresolvedFrame.participantIds
                              .map((id) => participants.find((row) => row.id === id))
                              .filter((row): row is SharedPlayParticipant => Boolean(row))
                          : [];
                        const avatarColors = [
                          "bg-sky-600",
                          "bg-indigo-600",
                          "bg-emerald-600",
                          "bg-amber-600",
                          "bg-rose-600",
                        ];
                        const is1v1Match = isTwoPlayerLoserPays && participants.length === 2;
                        const p1 = participants[0];
                        const p2 = participants[1];

                        return (
                          <div className="space-y-4">
                            {booking.status === "completed" && (
                              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/25 bg-primary/10 px-3.5 py-2.5 text-xs">
                                <span className="font-bold text-primary">Match Finalized</span>
                                <span className="text-secondary-content">
                                  Review each player&apos;s frame balance and collect any remaining payment.
                                </span>
                              </div>
                            )}

                            {/* Setup VS Face-Off when < 2 players */}
                            {participants.length < 2 && (
                              <div className="space-y-3 rounded-2xl border border-[#303136] bg-[var(--surface)] p-4 sm:p-5">
                                <div className="flex items-center justify-between gap-2">
                                  <div>
                                    <p className="text-xs font-black uppercase tracking-wider text-primary">
                                      Match Lineup · Waiting for Opponent
                                    </p>
                                    <h4 className="mt-0.5 text-base font-bold text-white">
                                      Add who&apos;s playing on this table
                                    </h4>
                                  </div>
                                </div>
                                <div className="grid grid-cols-1 items-center gap-3 sm:grid-cols-[1fr_auto_1fr]">
                                  <div className="flex items-center gap-3 rounded-xl border border-primary/40 bg-primary/10 p-3.5">
                                    <span className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-full bg-sky-600 text-sm font-black text-white">
                                      {(p1?.customer?.photo_url || primaryCustomer?.photo_url) ? (
                                        <img
                                          src={p1?.customer?.photo_url || primaryCustomer?.photo_url}
                                          alt={p1?.name || booking.customer_name || "Player 1"}
                                          className="h-full w-full object-cover"
                                        />
                                      ) : (
                                        (p1?.name || booking.customer_name || "P").trim().charAt(0).toUpperCase()
                                      )}
                                    </span>
                                    <div className="min-w-0">
                                      <p className="truncate text-sm font-black text-white">
                                        {p1?.name || booking.customer_name || "Player 1"}
                                      </p>
                                      <p className="text-xs font-semibold text-primary">Table Owner · Ready</p>
                                    </div>
                                  </div>
                                  <div className="mx-auto grid h-9 w-9 place-items-center rounded-full border border-primary/40 bg-[var(--background)] text-xs font-black text-primary">
                                    VS
                                  </div>
                                  <button
                                    type="button"
                                    disabled={loadingSharedPlayCustomers || savingSharedPlay || booking.status !== "checked_in"}
                                    onClick={() => setCustomerPickerOpen(true)}
                                    className="flex items-center gap-3 rounded-xl border-2 border-dashed border-primary/45 bg-primary/5 p-3.5 text-left transition-colors hover:border-primary hover:bg-primary/15 disabled:opacity-50"
                                  >
                                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-primary/40 bg-primary/15 text-primary">
                                      <UserPlus className="h-4 w-4" />
                                    </span>
                                    <div className="min-w-0">
                                      <p className="text-sm font-black text-primary">+ Add Opponent</p>
                                      <p className="text-xs text-secondary-content">
                                        1 friend for 1v1, or more for ring play
                                      </p>
                                    </div>
                                  </button>
                                </div>
                              </div>
                            )}

                            {/* 1v1 Players Bar */}
                            {participants.length === 2 && p1 && p2 && (
                              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#27272a] bg-[var(--surface)] px-3.5 py-2.5">
                                  <div className="flex flex-wrap items-center gap-2 text-xs">
                                  <span className="font-bold uppercase tracking-wider text-secondary-content">Matchup</span>
                                  <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/40 bg-primary/10 px-2.5 py-1 font-semibold text-primary">
                                    {(p1.customer?.photo_url || primaryCustomer?.photo_url) && (
                                      <img
                                        src={p1.customer?.photo_url || primaryCustomer?.photo_url}
                                        alt={p1.name}
                                        className="h-4 w-4 rounded-full object-cover"
                                      />
                                    )}
                                    {p1.name} · Owner
                                  </span>
                                  <span className="font-black text-secondary-content">VS</span>
                                  <span className="inline-flex items-center gap-1.5 rounded-full border border-[#3f3f46] bg-[var(--background)] px-2.5 py-1 font-semibold text-white">
                                    {p2.customer?.photo_url && (
                                      <img
                                        src={p2.customer.photo_url}
                                        alt={p2.name}
                                        className="h-4 w-4 rounded-full object-cover"
                                      />
                                    )}
                                    {p2.name}
                                  </span>
                                </div>
                                {booking.status === "checked_in" && (
                                  <button
                                    type="button"
                                    disabled={loadingSharedPlayCustomers || savingSharedPlay}
                                    onClick={() => setCustomerPickerOpen(true)}
                                    className="rounded-lg border border-[#3f3f46] bg-[var(--background)] px-2.5 py-1 text-xs font-semibold text-zinc-200 transition-colors hover:border-primary hover:text-primary disabled:opacity-50"
                                  >
                                    + Add friend
                                  </button>
                                )}
                              </div>
                            )}

                            {/* Multiplayer Ring Selector Chips when >= 3 players */}
                            {participants.length >= 3 && booking.status === "checked_in" && (
                              <div className="space-y-2.5 rounded-xl border border-[#27272a] bg-[var(--surface)] p-3.5">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="text-xs font-bold uppercase tracking-wider text-secondary-content">
                                    {activePlayers.length > 0
                                      ? `Playing Frame ${activeFrameNumber} (${activePlayers.length} on table)`
                                      : `Tap players for Frame ${nextFrameNumber}`}
                                  </span>
                                  <button
                                    type="button"
                                    disabled={loadingSharedPlayCustomers || savingSharedPlay}
                                    onClick={() => setCustomerPickerOpen(true)}
                                    className="rounded-lg border border-[#3f3f46] bg-[var(--background)] px-2.5 py-1 text-xs font-semibold text-zinc-200 transition-colors hover:border-primary hover:text-primary disabled:opacity-50"
                                  >
                                    + Add friend
                                  </button>
                                </div>
                                <div className="flex flex-wrap gap-2">
                                  {participants.filter((row) => !row.checked_out_at).map((participant) => {
                                    const isSelected = selectedParticipants.some(
                                      (name) => name.toLowerCase() === participant.name.toLowerCase()
                                    );
                                    const isPlaying = activePlayers.some(
                                      (name) => name.toLowerCase() === participant.name.toLowerCase()
                                    );
                                    return (
                                      <button
                                        key={participant.id}
                                        type="button"
                                        disabled={savingSharedPlay || activePlayers.length > 0}
                                        onClick={() =>
                                          setSelectedParticipants((current) =>
                                            isSelected
                                              ? current.filter((name) => name.toLowerCase() !== participant.name.toLowerCase())
                                              : [...current, participant.name]
                                          )
                                        }
                                        className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-bold transition-all ${
                                          isPlaying
                                            ? "border-emerald-400/60 bg-emerald-500/15 text-emerald-300"
                                            : isSelected
                                              ? "border-primary bg-primary/15 text-primary shadow-[0_0_12px_rgba(245,184,0,0.15)]"
                                              : "border-[#3f3f46] bg-[var(--background)] text-zinc-300 hover:border-zinc-500"
                                        } disabled:cursor-default`}
                                      >
                                        <span className={`h-2 w-2 rounded-full ${
                                          isPlaying ? "animate-pulse bg-emerald-400" : isSelected ? "bg-primary" : "bg-zinc-600"
                                        }`} />
                                        {participant.customer?.photo_url && (
                                          <img
                                            src={participant.customer.photo_url}
                                            alt={participant.name}
                                            className="h-4 w-4 rounded-full object-cover"
                                          />
                                        )}
                                        {participant.name}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            )}

                            {/* Hero Match Frame Card (checked_in & >= 2 players) */}
                            {booking.status === "checked_in" && participants.length >= 2 && (
                              <div className="space-y-4 rounded-2xl border border-[#303136] bg-[var(--surface)] p-4 sm:p-5">
                                <div className="flex flex-wrap items-center justify-between gap-3">
                                  <div>
                                    <p className="text-xs font-black uppercase tracking-wider text-primary">
                                      {activePlayers.length > 0
                                        ? `Frame ${activeFrameNumber} · Playing now`
                                        : completedFrames.length === 0
                                          ? `Frame ${nextFrameNumber} · Ready to start`
                                          : `Frame ${nextFrameNumber} · Ready`}
                                    </p>
                                    <h3 className="mt-0.5 text-base font-bold text-white">
                                      {activePlayers.length > 0
                                        ? activePlayers.join(" vs ")
                                        : completedFrames.length === 0
                                          ? "Tap Start when players break"
                                          : "Start the next frame or check out below"}
                                    </h3>
                                  </div>

                                  {activePlayers.length > 0 && activeSharedPlayFrame && (
                                    <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-1.5 text-xs font-bold tabular-nums text-emerald-300">
                                      <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" />
                                      <span>{activeClockMmSs}</span>
                                      <span className="text-emerald-500/70">|</span>
                                      <span className="text-white">₹{activeSharedPlayFrameAmount.toFixed(2)}</span>
                                    </div>
                                  )}
                                </div>

                                {/* Pending Unresolved Frame Alert */}
                                {activePlayers.length === 0 && pendingUnresolvedFrame ? (
                                  <div className="space-y-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5">
                                    <div>
                                      <p className="text-xs font-black uppercase text-amber-300">Winner needed before checkout</p>
                                      <p className="mt-0.5 text-xs text-amber-100/90">
                                        Frame {pendingUnresolvedNumber} ({formatPlayedDuration(pendingUnresolvedDurationMins)} · ₹{pendingUnresolvedAmount.toFixed(2)}) finished without a winner.
                                      </p>
                                    </div>
                                    {pendingTargetParticipants.length === 2 ? (
                                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                        {pendingTargetParticipants.map((winner) => {
                                          const loserNames = pendingTargetParticipants
                                            .filter((other) => other.id !== winner.id)
                                            .map((other) => other.name)
                                            .join(", ");
                                          return (
                                            <button
                                              key={winner.id}
                                              type="button"
                                              disabled={savingLoserPayOutcome || savingSharedPlay || savingFrameResult}
                                              onClick={() => void handleQuickLoserPayWinner([winner.id], false)}
                                              className="rounded-lg border border-emerald-500/40 bg-[var(--surface)] px-3 py-2 text-left text-xs font-bold text-white transition-colors hover:border-emerald-400 hover:bg-emerald-500/15 disabled:opacity-50"
                                            >
                                              {winner.name} Won ({loserNames || "Other"} pays)
                                            </button>
                                          );
                                        })}
                                      </div>
                                    ) : (
                                      <Button
                                        type="button"
                                        size="sm"
                                        onClick={() => openFrameResult(pendingUnresolvedFrame)}
                                        className="bg-amber-400 font-black text-black hover:bg-amber-300"
                                      >
                                        <Trophy className="mr-1.5 h-3.5 w-3.5" />
                                        Pick Winner(s) for Frame {pendingUnresolvedNumber}
                                      </Button>
                                    )}
                                  </div>
                                ) : activePlayers.length === 0 ? (
                                  <div className="space-y-3">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <Button
                                        type="button"
                                        disabled={savingSharedPlay || savingLoserPayOutcome || (!is1v1Match && selectedParticipants.length < 2)}
                                        onClick={() =>
                                          is1v1Match && p1 && p2
                                            ? void handleSaveSharedPlay(true, [p1.name, p2.name], [p1.name, p2.name], `Frame ${nextFrameNumber} started`)
                                            : void handleSetSelectedParticipantsPlaying(true, null, null, undefined, null, null, `Frame ${nextFrameNumber} started`)
                                        }
                                        className="flex h-auto flex-1 items-center justify-center gap-2 rounded-xl bg-primary px-5 py-3 text-sm font-black uppercase tracking-wide text-black shadow-[0_0_20px_rgba(245,184,0,0.18)] transition-colors hover:bg-primary-hover disabled:opacity-50"
                                      >
                                        {savingSharedPlay ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4 fill-current" />}
                                        {is1v1Match && p1 && p2
                                          ? `Start Frame ${nextFrameNumber} (${p1.name} vs ${p2.name})`
                                          : `Start Frame ${nextFrameNumber} (${selectedParticipants.length} selected)`}
                                      </Button>
                                      {!is1v1Match && (
                                        <Button
                                          type="button"
                                          variant="outline"
                                          disabled={savingSharedPlay || selectedParticipants.length < 2}
                                          onClick={openSitInDialog}
                                          className="h-11 border-[#3f3f46] px-3 text-xs font-semibold text-secondary-content hover:text-white"
                                          title="Pick custom start time"
                                        >
                                          <Clock className="mr-1.5 h-3.5 w-3.5" />
                                          Custom time
                                        </Button>
                                      )}
                                    </div>
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <p className="flex-1 text-center text-xs text-secondary-content">
                                        {is1v1Match
                                          ? "Both players are timed together — no checkboxes needed for 1v1."
                                          : selectedParticipants.length < 2
                                            ? "Tap at least 2 player chips above to enable Start Frame."
                                            : "Starts timers immediately for the selected lineup."}
                                      </p>
                                      {booking.latest_shared_play_change && (
                                        <Button
                                          type="button"
                                          size="sm"
                                          variant="outline"
                                          disabled={savingSharedPlay || undoingSharedPlay || savingLoserPayOutcome}
                                          onClick={handleUndoSharedPlayChange}
                                          className="h-7 whitespace-nowrap border-white/15 px-2.5 text-[11px] text-secondary-content hover:text-white"
                                          title={`Undo last ${booking.latest_shared_play_change.action_label.toLowerCase()} change`}
                                        >
                                          {undoingSharedPlay ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <Undo2 className="mr-1 h-3 w-3" />}
                                          Undo
                                        </Button>
                                      )}
                                    </div>
                                  </div>
                                ) : is1v1Match && p1 && p2 ? (
                                  <div className="space-y-3.5 rounded-xl border border-[#27272a] bg-[var(--background)] p-3.5">
                                    <p className="text-xs font-bold uppercase tracking-wide text-zinc-300">
                                      When frame ends, tap who won:
                                    </p>
                                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                                      {[p1, p2].map((winner) => {
                                        const loser = winner.id === p1.id ? p2 : p1;
                                        return (
                                          <button
                                            key={winner.id}
                                            type="button"
                                            disabled={savingLoserPayOutcome || savingSharedPlay}
                                            onClick={() => void handleQuickLoserPayWinner([winner.id], autoRematchLoserPays)}
                                            className="group flex items-center justify-between rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3.5 text-left transition-all hover:border-emerald-400 hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:opacity-50"
                                          >
                                            <div className="min-w-0 pr-2">
                                              <p className="truncate text-sm font-black text-white">{winner.name} Won</p>
                                              <p className="mt-0.5 truncate text-xs text-zinc-300">
                                                {loser.name} pays ₹{activeSharedPlayFrameAmount.toFixed(2)}
                                              </p>
                                            </div>
                                            <span className="shrink-0 rounded-lg bg-emerald-500/20 px-2.5 py-1 text-xs font-black text-emerald-300 transition-colors group-hover:bg-emerald-400 group-hover:text-black">
                                              {savingLoserPayOutcome ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Select"}
                                            </span>
                                          </button>
                                        );
                                      })}
                                    </div>

                                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#27272a] pt-2.5 text-xs">
                                      <label className="inline-flex cursor-pointer items-center gap-2 text-zinc-300">
                                        <input
                                          type="checkbox"
                                          checked={autoRematchLoserPays}
                                          disabled={savingLoserPayOutcome || savingSharedPlay}
                                          onChange={(event) => setAutoRematchLoserPays(event.target.checked)}
                                          className="h-4 w-4 rounded accent-amber-400"
                                        />
                                        Start next frame automatically after picking winner
                                      </label>
                                      <div className="flex items-center gap-2">
                                        <Button
                                          type="button"
                                          size="sm"
                                          variant="outline"
                                          disabled={savingSharedPlay || savingLoserPayOutcome}
                                          onClick={openSitOutAllDialog}
                                          className="h-8 rounded-lg border-amber-500/40 px-3 text-xs font-semibold text-amber-300 hover:bg-amber-500/10"
                                        >
                                          <Pause className="mr-1 h-3 w-3" />
                                          Finish frame first
                                        </Button>
                                        {booking.latest_shared_play_change && (
                                          <Button
                                            type="button"
                                            size="sm"
                                            variant="outline"
                                            disabled={savingSharedPlay || undoingSharedPlay || savingLoserPayOutcome}
                                            onClick={handleUndoSharedPlayChange}
                                            className="h-8 whitespace-nowrap border-white/15 px-2.5 text-xs text-secondary-content hover:text-white"
                                            title={`Undo last ${booking.latest_shared_play_change.action_label.toLowerCase()} change`}
                                          >
                                            {undoingSharedPlay ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <Undo2 className="mr-1 h-3 w-3" />}
                                            Undo
                                          </Button>
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                ) : (
                                  <div className="space-y-3 rounded-xl border border-[#27272a] bg-[var(--background)] p-3.5">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <Button
                                        type="button"
                                        disabled={savingSharedPlay || savingLoserPayOutcome || activePlayers.length < 2}
                                        onClick={() => void handleFinishAndOpenWinnerPicker()}
                                        className="flex h-auto flex-1 items-center justify-center gap-2 rounded-xl bg-primary px-5 py-3 text-sm font-black uppercase tracking-wide text-black shadow-[0_0_20px_rgba(245,184,0,0.18)] hover:bg-primary-hover"
                                      >
                                        <Trophy className="h-4 w-4" />
                                        Finish Frame &amp; Pick Winner(s)
                                      </Button>
                                      <Button
                                        type="button"
                                        variant="outline"
                                        disabled={savingSharedPlay || savingLoserPayOutcome}
                                        onClick={openSitOutAllDialog}
                                        className="h-11 border-amber-500/40 px-4 text-xs font-bold text-amber-300 hover:bg-amber-500/10"
                                      >
                                        <Pause className="mr-1.5 h-3.5 w-3.5" />
                                        Stop frame first
                                      </Button>
                                      {booking.latest_shared_play_change && (
                                        <Button
                                          type="button"
                                          variant="outline"
                                          disabled={savingSharedPlay || undoingSharedPlay || savingLoserPayOutcome}
                                          onClick={handleUndoSharedPlayChange}
                                          className="h-11 border-white/15 px-3 text-xs text-secondary-content hover:text-white"
                                        >
                                          {undoingSharedPlay ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Undo2 className="mr-1 h-3.5 w-3.5" />}
                                          Undo
                                        </Button>
                                      )}
                                    </div>
                                  </div>
                                )}
                              </div>
                            )}

                            {/* Player Scoreboard Cards (all >= 2 players, active OR completed) */}
                            {participants.length >= 2 && (
                              <div className={`grid grid-cols-1 gap-3 ${participants.length === 2 ? "sm:grid-cols-2" : "sm:grid-cols-2 lg:grid-cols-3"}`}>
                                {participants.map((participant, playerIdx) => {
                                  const stats = participantFrameStats.get(participant.id) || { won: 0, lost: 0, played: 0 };
                                  const isActive = activePlayers.some((active) => active.toLowerCase() === participant.name.toLowerCase());
                                  const isBookedPlayer = participant.name.trim().toLowerCase() === (booking.customer_name || "Player 1").trim().toLowerCase();
                                  const playedMinutes = Math.floor(
                                    (participant.shared_play_periods || []).reduce((total: number, period) => {
                                      const startedAt = new Date(period.started_at).getTime();
                                      const endedAt = period.ended_at ? new Date(period.ended_at).getTime() : sharedPlayNow.getTime();
                                      return total + Math.max(0, endedAt - startedAt);
                                    }, 0) / 60_000
                                  );
                                  const participantPlayAmount = Number(
                                    booking.status === "completed"
                                      ? participant.billed_amount
                                      : sharedParticipantShares.get(participant.id) || 0
                                  );
                                  const participantFoodAmount = (booking.booking_food_items || []).reduce(
                                    (total: number, item: any) => total + (item.participant_id === participant.id ? Number(item.line_total || 0) : 0),
                                    0
                                  );
                                  const participantAccessoriesAmount = (booking.booking_accessory_items || []).reduce(
                                    (total: number, item: any) => total + (item.participant_id === participant.id ? Number(item.line_total || 0) : 0),
                                    0
                                  );
                                  const hasFinalCharge = booking.status === "completed" || Boolean(participant.checked_out_at);
                                  const totalDue = hasFinalCharge
                                    ? getSharedPlayParticipantChargeAmount({
                                        chargeAmount: participant.charge_amount,
                                        billedAmount: participant.billed_amount,
                                        foodAmount: participantFoodAmount,
                                        accessoriesAmount: participantAccessoriesAmount,
                                        manualDiscountAmount: participant.manual_discount_amount,
                                        settledAmount: participant.settled_amount,
                                      })
                                    : roundToTwo(participantPlayAmount + participantFoodAmount + participantAccessoriesAmount);
                                  const paidAmount = Number(participant.settled_amount || 0);
                                  const balanceDue = roundToTwo(Math.max(0, totalDue - paidAmount));

                                  return (
                                    <div
                                      key={participant.id}
                                      className={`flex flex-col justify-between gap-3 rounded-xl border p-4 ${
                                        isActive
                                          ? "border-emerald-500/40 bg-[var(--surface)]"
                                          : "border-[#27272a] bg-[var(--surface)]"
                                      }`}
                                    >
                                      <div className="flex items-start justify-between gap-3">
                                        <div className="min-w-0">
                                          <div className="flex items-center gap-2.5">
                                            <span
                                              className={`grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-full text-sm font-black text-white ${
                                                avatarColors[playerIdx % avatarColors.length]
                                              }`}
                                            >
                                              {participant.customer?.photo_url ? (
                                                <img
                                                  src={participant.customer.photo_url}
                                                  alt={participant.name}
                                                  className="h-full w-full object-cover"
                                                />
                                              ) : (
                                                participant.name.trim().charAt(0).toUpperCase() || "P"
                                              )}
                                            </span>
                                            <div className="min-w-0">
                                              <p className="truncate text-sm font-bold text-white">
                                                {participant.name}{" "}
                                                {isBookedPlayer && <span className="text-xs font-normal text-primary">(Owner)</span>}
                                              </p>
                                              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                                                <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-emerald-300">
                                                  {stats.won} Won
                                                </span>
                                                <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-amber-300">
                                                  {stats.lost} Lost
                                                </span>
                                              </div>
                                            </div>
                                          </div>
                                          {canLinkSharedPlayParticipantCustomer({
                                            bookingStatus: booking.status,
                                            customerId: participant.customer_id,
                                          }) && (
                                            <ParticipantCustomerLinkControl
                                              participantName={participant.name}
                                              customers={sharedPlayCustomers}
                                              excludedCustomerIds={participants
                                                .filter((row) => row.id !== participant.id && Boolean(row.customer_id))
                                                .map((row) => row.customer_id as string)}
                                              selectedCustomerId={participantCustomerDrafts[participant.id] || ""}
                                              onSelectCustomerId={(customerId) =>
                                                setParticipantCustomerDrafts((current) => ({
                                                  ...current,
                                                  [participant.id]: customerId,
                                                }))
                                              }
                                              onLink={() => void handleLinkParticipantCustomer(participant.id, participant.name)}
                                              loadingCustomers={loadingSharedPlayCustomers}
                                              isLinking={linkingParticipantCustomer === participant.id}
                                              className="mt-2 flex w-full flex-wrap items-center gap-2"
                                            />
                                          )}
                                        </div>

                                        <div className="shrink-0 text-right">
                                          <p className="text-[11px] text-secondary-content">
                                            {hasFinalCharge ? "Total bill" : "To pay"}
                                          </p>
                                          <div className="flex items-center justify-end gap-1">
                                            <p className="text-lg font-black tabular-nums text-primary">
                                              ₹{totalDue.toFixed(2)}
                                            </p>
                                            <Popover>
                                              <PopoverTrigger asChild>
                                                <button
                                                  type="button"
                                                  onClick={(event) => event.stopPropagation()}
                                                  className="rounded-full p-0.5 text-secondary-content hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                                                  aria-label={`View amount breakdown for ${participant.name}`}
                                                  title="View amount breakdown"
                                                >
                                                  <Info className="h-3.5 w-3.5" />
                                                </button>
                                              </PopoverTrigger>
                                              <PopoverContent onClick={(event) => event.stopPropagation()} align="end" className="w-64 border-[#3f3f46] bg-[var(--surface)]">
                                                <p className="mb-3 text-sm font-bold text-white">{participant.name} · Amount breakdown</p>
                                                <div className="space-y-2 text-sm">
                                                  <div className="flex justify-between gap-4"><span className="text-secondary-content">Play time</span><span className="font-semibold">₹{participantPlayAmount.toFixed(2)}</span></div>
                                                  <div className="flex justify-between gap-4"><span className="text-secondary-content">Food &amp; beverages</span><span className="font-semibold">₹{participantFoodAmount.toFixed(2)}</span></div>
                                                  {participantAccessoriesAmount > 0 && (
                                                    <div className="flex justify-between gap-4"><span className="text-secondary-content">Accessories</span><span className="font-semibold">₹{participantAccessoriesAmount.toFixed(2)}</span></div>
                                                  )}
                                                  <div className="flex justify-between gap-4 border-t border-[#3f3f46] pt-2"><span className="font-semibold text-white">Total</span><span className="font-black text-primary">₹{totalDue.toFixed(2)}</span></div>
                                                </div>
                                              </PopoverContent>
                                            </Popover>
                                          </div>
                                        </div>
                                      </div>

                                      <div className="flex items-center justify-between gap-2 border-t border-[#27272a] pt-2.5 text-xs">
                                        <span className="text-secondary-content">
                                          {booking.status === "completed"
                                            ? `Paid ₹${paidAmount.toFixed(2)}`
                                            : `Table + Food${playedMinutes > 0 ? ` · ${formatPlayedDuration(playedMinutes)}` : ""}`}
                                        </span>
                                        {booking.status === "checked_in" && !participant.checked_out_at ? (
                                          <Button
                                            type="button"
                                            size="sm"
                                            variant="outline"
                                            disabled={participantCheckoutLoading || isActive || hasUnresolvedLoserFrames}
                                            title={
                                              isActive
                                                ? "Finish the active frame before checking out"
                                                : hasUnresolvedLoserFrames
                                                  ? "Select winner(s) for every finished frame before checkout"
                                                  : undefined
                                            }
                                            onClick={() => void handleOpenParticipantCheckout(participant.id)}
                                            className="h-8 rounded-lg border-[#3f3f46] bg-[var(--background)] px-3 text-xs font-semibold text-zinc-200 hover:border-primary hover:bg-primary/5 hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
                                          >
                                            {participantCheckoutLoading ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : null}
                                            Check out {participant.name}
                                          </Button>
                                        ) : participant.checked_out_at ? (
                                          <span className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${
                                            balanceDue > 0
                                              ? "border-amber-500/40 text-amber-300"
                                              : "border-emerald-500/40 text-emerald-300"
                                          }`}>
                                            {balanceDue > 0 ? `Due ₹${balanceDue.toFixed(2)}` : "Paid"}
                                          </span>
                                        ) : null}
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            )}

                            {/* Completed Frames Card */}
                            {participants.length >= 2 && (
                              <div className="space-y-2.5 rounded-xl border border-[#27272a] bg-[var(--surface)] p-4">
                                <div className="flex items-center justify-between">
                                  <h4 className="text-xs font-black uppercase tracking-wider text-secondary-content">Completed Frames</h4>
                                  <span className="text-xs text-secondary-content">
                                    {completedFrames.length} {completedFrames.length === 1 ? "frame" : "frames"}
                                  </span>
                                </div>
                                {completedFrames.length === 0 ? (
                                  <p className="rounded-lg border border-dashed border-[#27272a] px-3 py-4 text-center text-xs text-secondary-content">
                                    No frames finished yet. Click <span className="font-semibold text-white">Start Frame 1</span> above to begin.
                                  </p>
                                ) : (
                                  <div className="space-y-2">
                                    {completedFrames.map(({ session, amount }, frameIndex) => {
                                      const durationMinutes = Math.max(1, Math.floor((session.endedAt - session.startedAt) / 60_000));
                                      const winnerName = (session.winnerIds || [])
                                        .map((id) => participants.find((row) => row.id === id)?.name)
                                        .filter(Boolean)
                                        .join(", ");
                                      const loserName = (session.loserIds || [])
                                        .map((id) => participants.find((row) => row.id === id)?.name)
                                        .filter(Boolean)
                                        .join(", ");
                                      const hasResult = Boolean(winnerName && loserName);
                                      const hasCheckedOutPlayer = session.participantIds.some(
                                        (id) => participants.find((row) => row.id === id)?.checked_out_at
                                      );
                                      return (
                                        <div
                                          key={`${session.startedAt}-${session.endedAt}-${frameIndex}`}
                                          className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-xs ${
                                            !hasResult ? "border-amber-500/40 bg-amber-500/5" : "border-[#27272a] bg-[var(--background)]"
                                          }`}
                                        >
                                          <div className="flex flex-wrap items-center gap-2">
                                            <span className="font-bold text-white">Frame {frameIndex + 1}</span>
                                            <span className="text-secondary-content">{formatPlayedDuration(durationMinutes)}</span>
                                            <span className="font-bold tabular-nums text-primary">₹{amount.toFixed(2)}</span>
                                            {hasResult ? (
                                              <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 font-semibold text-emerald-300">
                                                {winnerName} won · {loserName} pay{session.loserIds?.length === 1 ? "s" : ""}
                                              </span>
                                            ) : (
                                              <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 font-semibold text-amber-300">
                                                Winner needed
                                              </span>
                                            )}
                                          </div>
                                          {session.participantIds.length >= 2 && booking.status === "checked_in" && (
                                            <button
                                              type="button"
                                              disabled={savingFrameResult || savingLoserPayOutcome || hasCheckedOutPlayer}
                                              onClick={() =>
                                                void (hasResult && session.participantIds.length === 2
                                                  ? handleFlip1v1FrameWinner(session)
                                                  : openFrameResult(session))
                                              }
                                              className="rounded-md border border-[#3f3f46] bg-[var(--surface)] px-2.5 py-1 font-semibold text-zinc-200 transition-colors hover:border-primary hover:text-primary disabled:opacity-50"
                                            >
                                              {hasResult ? (session.participantIds.length === 2 ? "Change winner" : "Edit winners") : "Pick winner"}
                                            </button>
                                          )}
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })() : (
                      <>
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="text-sm font-semibold text-secondary-content" title="Select players to manage their current frame">
                          Player roster
                          <span className="ml-1 text-xs font-medium text-secondary-content">
                            ({sharedRoster.length} {sharedRoster.length === 1 ? "player" : "players"})
                          </span>
                        </h4>
                      </div>
                      <div className="overflow-x-auto rounded-md border border-[#27272a]">

                        <table className="w-full min-w-[680px] border-collapse text-left text-xs">
                          <thead className="bg-[var(--surface)] text-secondary-content">
                            <tr>
                              <th className="px-3 py-2 font-semibold">
                                {booking.status === "checked_in" && (
                                  <label className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap">
                                    <input
                                      type="checkbox"
                                      aria-label="Select all participants"
                                      checked={allSelectableParticipantsSelected}
                                      disabled={savingSharedPlay || selectableSharedRoster.length === 0}
                                      onChange={(event) => setSelectedParticipants((current) => {
                                        const selectableNames = new Set(
                                          selectableSharedRoster.map((name) => name.toLowerCase())
                                        );
                                        const remaining = current.filter(
                                          (name) => !selectableNames.has(name.toLowerCase())
                                        );
                                        return event.target.checked
                                          ? [...remaining, ...selectableSharedRoster]
                                          : remaining;
                                      })}
                                      className="h-4 w-4 rounded accent-emerald-500"
                                    />
                                    Select all
                                  </label>
                                )}
                              </th>
                              <th className="px-3 py-2 font-semibold">Player</th>
                              <th className="w-24 px-3 py-2 font-semibold">Duration</th>
                              <th className="w-36 px-3 py-2 font-semibold">Amount</th>
                              <th className="w-28 px-3 py-2 font-semibold">Status</th>
                              <th className="w-28 px-3 py-2 font-semibold">Action</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#27272a]">
                        {sharedRoster.map((name) => {
                          const participant: SharedPlayParticipant | undefined = booking.shared_play_participants?.find(
                            (row: SharedPlayParticipant) => row.name.toLowerCase() === name.toLowerCase()
                          );
                          const isActive = activePlayers.some((active) => active.toLowerCase() === name.toLowerCase());
                          const isBookedPlayer = name.trim().toLowerCase() === (booking.customer_name || "Player 1").trim().toLowerCase();
                          const activePeriod = participant?.shared_play_periods?.find((period) => !period.ended_at);
                          const playedMinutes = Math.floor(
                            (participant?.shared_play_periods || []).reduce((total: number, period) => {
                              const startedAt = new Date(period.started_at).getTime();
                              const endedAt = period.ended_at ? new Date(period.ended_at).getTime() : sharedPlayNow.getTime();
                              return total + Math.max(0, endedAt - startedAt);
                            }, 0) / 60_000
                          );
                          const participantPlayAmount = Number(
                            booking.status === "completed"
                              ? participant?.billed_amount
                              : participant
                                ? sharedParticipantShares.get(participant.id) || 0
                                : 0
                          );
                          const participantFoodAmount = (booking.booking_food_items || []).reduce(
                            (total: number, item: any) => total + (item.participant_id === participant?.id ? Number(item.line_total || 0) : 0),
                            0
                          );
                          const participantAccessoriesAmount = (booking.booking_accessory_items || []).reduce(
                            (total: number, item: any) => total + (item.participant_id === participant?.id ? Number(item.line_total || 0) : 0),
                            0
                          );
                          // `charge_amount` is persisted when a participant checks out;
                          // before then it can be its database default (0), which must
                          // not hide the live play and food estimate shown above.
                          const hasFinalCharge = booking.status === "completed" || Boolean(participant?.checked_out_at);
                          const participantChargeAmount = hasFinalCharge
                            ? getSharedPlayParticipantChargeAmount({
                                chargeAmount: participant?.charge_amount,
                                billedAmount: participant?.billed_amount,
                                foodAmount: participantFoodAmount,
                                accessoriesAmount: participantAccessoriesAmount,
                                manualDiscountAmount: participant?.manual_discount_amount,
                                settledAmount: participant?.settled_amount,
                              })
                            : participantPlayAmount + participantFoodAmount + participantAccessoriesAmount;
                          const participantPaidAmount = Number(participant?.settled_amount || 0);
                          const participantBalanceDue = roundToTwo(Math.max(0, participantChargeAmount - participantPaidAmount));
                          return (
                            <tr key={name} className="bg-[var(--background)] transition-colors hover:bg-[var(--surface)]">
                              <td className="px-3 py-2 align-middle">
                                {booking.status === "checked_in" && !participant?.checked_out_at ? (
                                  <input
                                    type="checkbox"
                                    aria-label={`Select ${name}`}
                                    checked={selectedParticipants.some((selected) => selected.toLowerCase() === name.toLowerCase())}
                                    disabled={savingSharedPlay}
                                    onChange={(event) => setSelectedParticipants((current) =>
                                      event.target.checked
                                        ? [...current, name]
                                        : current.filter((selected) => selected.toLowerCase() !== name.toLowerCase())
                                    )}
                                    className="h-4 w-4 accent-emerald-500"
                                  />
                                ) : null}
                              </td>
                              <td className="min-w-40 px-3 py-2 align-middle">
                                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                  {participant?.customer?.photo_url && (
                                    <span className="h-6 w-6 shrink-0 overflow-hidden rounded-full border border-zinc-700 bg-zinc-900">
                                      <img
                                        src={participant.customer.photo_url}
                                        alt={name}
                                        className="h-full w-full object-cover"
                                      />
                                    </span>
                                  )}
                                  <span className="font-semibold text-white">{name}</span>
                                  {isBookedPlayer && <span className="rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-bold text-primary">(Primary)</span>}
                                  {isLoserPaysMode && participant?.id && (() => {
                                    const stats = participantFrameStats.get(participant.id);
                                    if (!stats || (stats.won === 0 && stats.lost === 0)) return null;
                                    return (
                                      <span className="rounded-full border border-zinc-700 bg-zinc-900/70 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-secondary-content">
                                        {stats.won}W · {stats.lost}L
                                      </span>
                                    );
                                  })()}
                                </div>
                                {canLinkSharedPlayParticipantCustomer({
                                  bookingStatus: booking.status,
                                  customerId: participant?.customer_id,
                                }) && participant?.id && (
                                  <ParticipantCustomerLinkControl
                                    participantName={name}
                                    customers={sharedPlayCustomers}
                                    excludedCustomerIds={(booking.shared_play_participants || [])
                                      .filter((row: SharedPlayParticipant) => row.id !== participant.id && Boolean(row.customer_id))
                                      .map((row: SharedPlayParticipant) => row.customer_id as string)}
                                    selectedCustomerId={participantCustomerDrafts[participant.id] || ""}
                                    onSelectCustomerId={(customerId) =>
                                      setParticipantCustomerDrafts((current) => ({
                                        ...current,
                                        [participant.id]: customerId,
                                      }))
                                    }
                                    onLink={() => void handleLinkParticipantCustomer(participant.id, name)}
                                    loadingCustomers={loadingSharedPlayCustomers}
                                    isLinking={linkingParticipantCustomer === participant.id}
                                    className="mt-1 flex w-full flex-wrap items-center gap-2"
                                  />
                                )}
                              </td>
                              <td
                                className="whitespace-nowrap px-3 py-2 align-middle text-secondary-content"
                                title={`${playedMinutes} min played${activePeriod ? ` · Since ${formatDateForDisplay(arenaDate(new Date(activePeriod.started_at)))} ${formatClockTime12h(activePeriod.started_at)}` : ""}${participant?.customer ? ` · Customer: ${participant.customer.name}${participant.customer.phone ? ` · ${participant.customer.phone}` : ""}` : ""}`}
                              >
                                {playedMinutes > 0 ? formatPlayedDuration(playedMinutes) : "—"}
                              </td>
                              <td className="px-3 py-2 align-middle">
                                <div className="flex items-center gap-1">
                                  <span className="whitespace-nowrap font-bold text-primary">
                                    ₹{Number(
                                      booking.status === "completed"
                                        ? participantChargeAmount
                                        : participant
                                          ? sharedParticipantShares.get(participant.id) || 0
                                          : 0
                                    ).toFixed(2)}
                                  </span>
                                  <Popover>
                                    <PopoverTrigger asChild>
                                      <button
                                        type="button"
                                        onClick={(event) => event.stopPropagation()}
                                        className="rounded-full p-1 text-secondary-content hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                                        aria-label={`View amount breakdown for ${name}`}
                                        title="View amount breakdown"
                                      >
                                        <Info className="h-4 w-4" />
                                      </button>
                                    </PopoverTrigger>
                                    <PopoverContent onClick={(event) => event.stopPropagation()} align="end" className="w-64 border-[#3f3f46] bg-[var(--surface)]">
                                      <p className="mb-3 text-sm font-bold text-white">{name} · Amount breakdown</p>
                                      <div className="space-y-2 text-sm">
                                        <div className="flex justify-between gap-4"><span className="text-secondary-content">Play time</span><span className="font-semibold">&#8377;{participantPlayAmount.toFixed(2)}</span></div>
                                        <div className="flex justify-between gap-4"><span className="text-secondary-content">Food &amp; beverages</span><span className="font-semibold">&#8377;{participantFoodAmount.toFixed(2)}</span></div>
                                        {participantAccessoriesAmount > 0 && (
                                          <div className="flex justify-between gap-4"><span className="text-secondary-content">Accessories</span><span className="font-semibold">&#8377;{participantAccessoriesAmount.toFixed(2)}</span></div>
                                        )}
                                        <div className="flex justify-between gap-4 border-t border-[#3f3f46] pt-2"><span className="font-semibold text-white">Total</span><span className="font-black text-primary">&#8377;{participantChargeAmount.toFixed(2)}</span></div>
                                      </div>
                                    </PopoverContent>
                                  </Popover>
                                </div>
                                {booking.status === "completed" && participant?.checked_out_at && (
                                  <p className="mt-0.5 whitespace-nowrap text-[10px] text-secondary-content">
                                    Paid ₹{participantPaidAmount.toFixed(2)} · Due ₹{participantBalanceDue.toFixed(2)}
                                  </p>
                                )}
                              </td>
                              <td className="px-3 py-2 align-middle">
                                {booking.status === "checked_in" ? (
                                  <span className={`inline-flex whitespace-nowrap items-center gap-1 rounded-full border px-2 py-1 text-[10px] font-bold ${
                                    participant?.checked_out_at
                                      ? "border-amber-500/40 text-amber-300"
                                      : isActive
                                        ? "border-emerald-500/40 text-emerald-300"
                                        : "border-zinc-700 text-secondary-content"
                                  }`}>
                                    {isActive && !participant?.checked_out_at && <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />}
                                    {participant?.checked_out_at ? "Checked out" : isActive ? "Playing" : "Sit out"}
                                  </span>
                                ) : booking.status === "completed" && participant?.checked_out_at ? (
                                  <span className={`inline-flex whitespace-nowrap rounded-full border px-2 py-1 text-[10px] font-bold ${
                                    participantBalanceDue > 0
                                      ? "border-amber-500/40 text-amber-300"
                                      : "border-emerald-500/40 text-emerald-300"
                                  }`}>
                                    {participantBalanceDue > 0 ? "Due" : "Paid"}
                                  </span>
                                ) : null}
                              </td>
                              <td className="px-3 py-2 align-middle">
                                {booking.status === "checked_in" &&
                                  participant?.id &&
                                  !participant?.checked_out_at ? (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    disabled={participantCheckoutLoading || isActive || hasUnresolvedLoserFrames}
                                    title={
                                      isActive
                                        ? "Sit this participant out before checkout"
                                        : hasUnresolvedLoserFrames
                                          ? "Select winner(s) for every finished frame before checkout"
                                          : undefined
                                    }
                                    onClick={() => void handleOpenParticipantCheckout(participant.id)}
                                    className="h-8 whitespace-nowrap border-amber-500/50 px-2 text-[10px] text-amber-300 hover:bg-amber-500/10 disabled:cursor-not-allowed disabled:opacity-40"
                                  >
                                    {participantCheckoutLoading ? <Loader2 className="h-3 w-3 animate-spin" /> : <LogOut className="mr-1 h-3 w-3" />}
                                    Check out
                                  </Button>
                                ) : null}
                              </td>
                            </tr>
                          );
                        })}
                          </tbody>
                        </table>
                      </div>
                      <div className="space-y-3 border-t border-[#27272a] pt-3">
                        <div className="space-y-3">
                          {booking.status === "checked_in" && (
                            <div className="space-y-3">
                              <div className="flex items-center justify-between gap-3">
                                <p className="text-xs leading-relaxed text-secondary-content">
                                  {isLoserPaysMode
                                    ? "Select at least 2 players for this frame and start play."
                                    : "Select players and choose when their play status changed."}
                                </p>
                                {selectedParticipants.length > 0 && (
                                  <span className="shrink-0 rounded-full border border-white/10 px-2 py-1 text-[11px] font-medium text-secondary-content">
                                    {selectedParticipants.length} selected
                                  </span>
                                )}
                              </div>
                              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                                <Button
                                  type="button"
                                  size="sm"
                                  disabled={
                                    savingSharedPlay ||
                                    selectedParticipants.length === 0 ||
                                    activePlayers.length > 0 ||
                                    (isLoserPaysMode && selectedParticipants.length < 2)
                                  }
                                  title={
                                    activePlayers.length > 0
                                      ? "Sit out all active players before starting the next frame"
                                      : isLoserPaysMode && selectedParticipants.length < 2
                                        ? "Select at least 2 players to start a Loser Pays frame"
                                        : undefined
                                  }
                                  onClick={openSitInDialog}
                                  className="w-full justify-center bg-emerald-600 text-white hover:bg-emerald-500"
                                >
                                  <Play className="mr-1 h-3 w-3" /> {isLoserPaysMode ? "Start Frame" : "Sit in"}
                                </Button>
                                {activePlayers.length > 0 && (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    disabled={savingSharedPlay || savingLoserPayOutcome}
                                    onClick={openSitOutAllDialog}
                                    className="w-full justify-center border-amber-500/40 text-amber-300 hover:bg-amber-500/10"
                                  >
                                    <Pause className="mr-1 h-3 w-3" />
                                    Sit out all
                                  </Button>
                                )}
                                {isLoserPaysMode && activePlayers.length >= 2 && (
                                  <Button
                                    type="button"
                                    size="sm"
                                    disabled={savingSharedPlay || savingLoserPayOutcome}
                                    onClick={() => void handleFinishAndOpenWinnerPicker()}
                                    className="w-full justify-center bg-primary font-bold text-black hover:bg-primary-hover"
                                  >
                                    <Trophy className="mr-1 h-3 w-3" />
                                    Finish &amp; Pick Winner
                                  </Button>
                                )}
                                {booking.latest_shared_play_change && (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    disabled={savingSharedPlay || undoingSharedPlay}
                                    onClick={handleUndoSharedPlayChange}
                                    className={`w-full justify-center whitespace-nowrap border-white/15 text-secondary-content hover:text-white ${activePlayers.length > 0 ? "col-span-2 sm:col-span-1" : "col-span-1"}`}
                                    title={`Undo last ${booking.latest_shared_play_change.action_label.toLowerCase()} change`}
                                  >
                                    {undoingSharedPlay ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <Undo2 className="mr-1 h-3 w-3" />}
                                    Undo last change
                                  </Button>
                                )}
                              </div>
                            </div>
                          )}
                          <div className="space-y-2">
                            <div className="flex items-center justify-between gap-3 text-xs font-semibold text-secondary-content">
                              <span>Play frames</span>
                              <span className="font-medium text-secondary-content">
                                {sharedPlaySessions.length} frame{sharedPlaySessions.length === 1 ? "" : "s"}
                              </span>
                            </div>
                            {!isLoserPaysMode && (
                              <p className="text-[11px] leading-relaxed text-secondary-content">
                                To use Loser Pays, finish the frame with Sit out all, then record the result before checking out any player.
                              </p>
                            )}
                            <div className="space-y-2 border-t border-[#27272a] pt-2">
                              {sharedPlaySessions.length === 0 ? (
                                <p className="py-2 text-xs text-secondary-content">No play sessions recorded yet.</p>
                              ) : (
                                sharedPlaySessions.map((session, index) => {
                                  const names = session.participantIds.map((participantId) =>
                                    booking.shared_play_participants?.find((participant: any) => participant.id === participantId)?.name || "Unknown player"
                                  );
                                  const durationMinutes = Math.floor((session.endedAt - session.startedAt) / 60_000);
                                  const sessionAmount = sharedPlayCalculation?.sessions[index]?.amount;
                                  const hasCheckedOutPlayer = session.participantIds.some((participantId) =>
                                    booking.shared_play_participants?.find((participant: any) => participant.id === participantId)?.checked_out_at
                                  );
                                  const needsLoserPayResult = Boolean(
                                    isLoserPaysMode &&
                                    !session.active &&
                                    session.participantIds.length >= 2 &&
                                    (!session.loserIds || session.loserIds.length === 0)
                                  );
                                  return (
                                    <div
                                      key={`${session.startedAt}-${session.endedAt}-${index}`}
                                      className={`grid grid-cols-1 gap-2 rounded-lg border bg-[var(--surface)] p-2.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-4 sm:p-3 ${
                                        needsLoserPayResult ? "border-amber-500/45" : "border-[#303136]"
                                      }`}
                                    >
                                      <div className="space-y-2 sm:hidden">
                                        <div className="flex items-center justify-between gap-3">
                                          <p className="min-w-0 text-xs font-medium tabular-nums text-secondary-content">
                                            {formatClockTime12h(session.startedAt)} – {formatClockTime12h(session.endedAt)}
                                          </p>
                                          <div className="shrink-0 text-right">
                                            <span className="text-sm font-bold tabular-nums text-primary">
                                              {typeof sessionAmount === "number" ? `₹${sessionAmount.toFixed(2)}` : "—"}
                                            </span>
                                            <span className="ml-2 text-[11px] tabular-nums text-secondary-content">
                                              {formatPlayedDuration(durationMinutes)}
                                            </span>
                                          </div>
                                        </div>
                                        <div className="flex flex-wrap gap-1.5">
                                          {names.map((name, playerIndex) => (
                                            <span key={`mobile-${session.participantIds[playerIndex]}-${playerIndex}`} className="rounded-md border border-[#303136] px-2 py-1 text-xs font-semibold text-white">
                                              {name}
                                            </span>
                                          ))}
                                        </div>
                                        {session.loserIds && session.loserIds.length > 0 && (
                                          <div className="space-y-1 border-t border-[#303136] pt-2 text-[11px] leading-relaxed">
                                            <p>
                                              <span className="font-semibold text-emerald-300">Winner{(session.winnerIds || []).length === 1 ? "" : "s"}: </span>
                                              <span className="text-secondary-content">{(session.winnerIds || []).map((id) => booking.shared_play_participants?.find((participant: any) => participant.id === id)?.name || "Unknown").join(", ")}</span>
                                            </p>
                                            <p>
                                              <span className="font-semibold text-amber-200">Loser{session.loserIds.length === 1 ? "" : "s"}: </span>
                                              <span className="text-secondary-content">{session.loserIds.map((id) => booking.shared_play_participants?.find((participant: any) => participant.id === id)?.name || "Unknown").join(", ")}</span>
                                            </p>
                                          </div>
                                        )}
                                        {session.participantIds.length >= 2 && (
                                          <div className="flex items-center justify-between gap-2 border-t border-[#303136] pt-2">
                                            {needsLoserPayResult ? (
                                              <span className="text-[11px] font-bold text-amber-300">Needs winner</span>
                                            ) : <span />}
                                            <Button
                                              type="button"
                                              size="sm"
                                              variant="outline"
                                              disabled={session.active || savingFrameResult || booking.status === "completed" || hasCheckedOutPlayer}
                                              onClick={() => openFrameResult(session)}
                                              className={`h-8 px-3 text-xs font-semibold ${
                                                needsLoserPayResult
                                                  ? "border-amber-400/60 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20"
                                                  : "border-[#3f3f46] text-secondary-content hover:border-amber-500/50 hover:bg-amber-500/5 hover:text-amber-200"
                                              }`}
                                            >
                                              {session.loserIds?.length ? "Edit result" : isLoserPaysMode ? "Pick winner" : "Set result"}
                                            </Button>
                                          </div>
                                        )}
                                      </div>
                                      <div className="hidden min-w-0 flex-1 sm:block">
                                        <div className="flex flex-wrap gap-1 sm:gap-1.5">
                                          {names.map((name, playerIndex) => (
                                            <span
                                              key={`${session.participantIds[playerIndex]}-${playerIndex}`}
                                              className="inline-flex max-w-full items-center rounded-md border border-[#303136] bg-[var(--surface)] px-1.5 py-0.5 text-[11px] font-semibold leading-tight text-white sm:px-2 sm:py-1 sm:text-xs"
                                            >
                                              <span className="truncate">{name}</span>
                                            </span>
                                          ))}
                                          {needsLoserPayResult && (
                                            <span className="inline-flex items-center rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                                              Needs winner
                                            </span>
                                          )}
                                        </div>
                                        <p className="mt-1.5 text-xs tabular-nums text-secondary-content sm:mt-2">
                                          {formatClockTime12h(session.startedAt)} – {formatClockTime12h(session.endedAt)}
                                        </p>
                                        {session.loserIds && session.loserIds.length > 0 && (
                                          <p className="mt-1.5 text-[11px] leading-relaxed sm:mt-2">
                                            <span className="font-semibold text-emerald-300">Winner: </span>
                                            <span className="text-secondary-content">
                                              {(session.winnerIds || []).map((id) => booking.shared_play_participants?.find((participant: any) => participant.id === id)?.name || "Unknown").join(", ")}
                                            </span>
                                            <span className="mx-1 text-secondary-content">·</span>
                                            <span className="font-semibold text-amber-200">Loser: </span>
                                            <span className="text-secondary-content">
                                              {session.loserIds.map((id) => booking.shared_play_participants?.find((participant: any) => participant.id === id)?.name || "Unknown").join(", ")}
                                            </span>
                                          </p>
                                        )}
                                      </div>
                                      <div className="hidden flex-wrap items-center justify-between gap-2 sm:flex sm:justify-end sm:gap-3">
                                        <span className="text-sm font-bold tabular-nums text-primary">
                                          {typeof sessionAmount === "number" ? `₹${sessionAmount.toFixed(2)}` : "—"}
                                        </span>
                                        <span className="text-xs tabular-nums text-secondary-content">{formatPlayedDuration(durationMinutes)}</span>
                                        {session.participantIds.length >= 2 && (
                                          <Button
                                            type="button"
                                            size="sm"
                                            variant="outline"
                                            disabled={session.active || savingFrameResult || booking.status === "completed" || hasCheckedOutPlayer}
                                            onClick={() => openFrameResult(session)}
                                            className={`h-8 whitespace-nowrap px-2 text-[11px] font-semibold sm:px-2.5 sm:text-xs ${
                                              needsLoserPayResult
                                                ? "border-amber-400/60 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20"
                                                : "border-[#3f3f46] text-secondary-content hover:border-amber-500/50 hover:bg-amber-500/5 hover:text-amber-200"
                                            }`}
                                            title={session.active
                                              ? "Sit out all players to finish this frame first"
                                              : hasCheckedOutPlayer
                                                ? "Frame results must be recorded before a player checks out"
                                              : booking.status === "completed"
                                                ? "Frame results must be recorded before player checkout"
                                                : undefined}
                                          >
                                            {session.loserIds?.length ? "Edit winner" : isLoserPaysMode ? "Pick winner" : "Set frame result"}
                                          </Button>
                                        )}
                                      </div>
                                    </div>
                                  );
                                })
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                      </>
                      )}
                      {booking.status === "checked_in" && (() => {
                        const trimmedSearch = customerSearchQuery.trim();
                        const normalizedSearch = trimmedSearch.toLowerCase();
                        const matchingCustomers = sharedPlayCustomers.filter((customer) => {
                          const alreadyAdded = booking.shared_play_participants?.some(
                            (participant: SharedPlayParticipant) => participant.customer_id === customer.id
                          );
                          if (alreadyAdded) return false;
                          return (
                            !normalizedSearch ||
                            customer.name.toLowerCase().includes(normalizedSearch) ||
                            customer.phone.toLowerCase().includes(normalizedSearch) ||
                            customer.email?.toLowerCase().includes(normalizedSearch)
                          );
                        });
                        return (
                        <div className="flex flex-row items-center gap-2">
                          <Popover
                            open={customerPickerOpen}
                            onOpenChange={(open) => {
                              setCustomerPickerOpen(open);
                              if (!open) setCustomerSearchQuery("");
                            }}
                          >
                            <PopoverTrigger asChild>
                              <Button
                                type="button"
                                variant="outline"
                                disabled={loadingSharedPlayCustomers}
                                aria-label="Search customers to add as a player"
                                className="min-w-0 flex-1 justify-between border-[#3f3f46] bg-[var(--surface)] px-3 text-left text-white"
                              >
                                <span className="truncate text-secondary-content">
                                  {loadingSharedPlayCustomers
                                    ? "Loading customer profiles..."
                                    : "Search customer by name or phone to add..."}
                                </span>
                                <Search className="ml-2 h-4 w-4 shrink-0 text-secondary-content" />
                              </Button>
                            </PopoverTrigger>
                            <PopoverContent
                              align="start"
                              className="w-[min(24rem,calc(100vw-2rem))] border-[#3f3f46] bg-[var(--surface)] p-2 text-white"
                            >
                              <div className="relative">
                                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-secondary-content" />
                                <Input
                                  autoFocus
                                  value={customerSearchQuery}
                                  onChange={(event) => setCustomerSearchQuery(event.target.value)}
                                  placeholder="Search name or phone..."
                                  aria-label="Search customer name or phone"
                                  className="h-9 border-[#3f3f46] bg-[var(--background)] pl-9 text-white"
                                />
                              </div>
                              <div
                                className="mt-2 max-h-[38vh] min-h-0 space-y-1 overflow-y-scroll overscroll-contain touch-pan-y"
                                onWheel={(event) => event.stopPropagation()}
                                onTouchMove={(event) => event.stopPropagation()}
                              >
                                {matchingCustomers.map((customer) => {
                                  const isAddingThis = addingParticipantCustomerId === customer.id;
                                  return (
                                    <div
                                      key={customer.id}
                                      className="flex items-center gap-2.5 rounded-md px-2.5 py-2 hover:bg-zinc-800/80"
                                    >
                                      <span className="grid h-8 w-8 shrink-0 place-items-center overflow-hidden rounded-full border border-zinc-700 bg-zinc-900 text-xs font-bold text-primary">
                                        {customer.photo_url ? (
                                          <img
                                            src={customer.photo_url}
                                            alt={customer.name}
                                            className="h-full w-full object-cover"
                                          />
                                        ) : (
                                          customer.name.trim().charAt(0).toUpperCase() || "?"
                                        )}
                                      </span>
                                      <div className="min-w-0 flex-1">
                                        <p className="truncate text-sm font-semibold text-white">{customer.name}</p>
                                        <p className="truncate text-xs text-secondary-content">
                                          {customer.phone}{customer.email ? ` · ${customer.email}` : ""}
                                        </p>
                                      </div>
                                      <Button
                                        type="button"
                                        size="sm"
                                        disabled={savingSharedPlay || loadingSharedPlayCustomers}
                                        onClick={() => void handleAddSharedParticipant(customer)}
                                        aria-label={`Add ${customer.name} as player`}
                                        className="h-7 shrink-0 bg-primary px-2.5 text-xs font-black text-black hover:bg-primary-hover"
                                      >
                                        {isAddingThis ? (
                                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                        ) : (
                                          <>
                                            <Plus className="mr-1 h-3.5 w-3.5" />
                                            Add
                                          </>
                                        )}
                                      </Button>
                                    </div>
                                  );
                                })}
                                {!loadingSharedPlayCustomers && matchingCustomers.length === 0 && (
                                  <p className="px-3 py-3 text-center text-xs text-secondary-content">
                                    No matching customer found.
                                  </p>
                                )}
                              </div>
                              <div className="mt-2 border-t border-[#27272a] pt-2">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  disabled={savingSharedPlay}
                                  onClick={() => openCreatePlayerCustomerDialog(trimmedSearch)}
                                  className="h-8 w-full justify-start gap-2 px-2.5 text-xs font-semibold text-primary hover:bg-primary/10 hover:text-primary"
                                >
                                  <UserPlus className="h-3.5 w-3.5" />
                                  {trimmedSearch
                                    ? `Create & add "${trimmedSearch}"`
                                    : "Create new customer & add"}
                                </Button>
                              </div>
                            </PopoverContent>
                          </Popover>
                          <Dialog open={addPlayerCustomerOpen} onOpenChange={(open) => !creatingPlayerCustomer && setAddPlayerCustomerOpen(open)}>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              aria-label="Create new customer and add as player"
                              onClick={() => openCreatePlayerCustomerDialog(trimmedSearch)}
                              className="shrink-0 border-[#3f3f46] px-2.5 text-white hover:bg-white/5 sm:px-3"
                            >
                              <UserPlus className="mr-1.5 h-4 w-4" />
                              New customer
                            </Button>
                            <DialogContent className="max-w-md border-[#27272a] bg-[var(--background)] text-white">
                              <DialogHeader>
                                <DialogTitle className="text-lg font-black uppercase">Add Player Customer</DialogTitle>
                              </DialogHeader>
                              <form
                                key={`${addPlayerCustomerOpen}-${newCustomerPrefill.name}-${newCustomerPrefill.phone}`}
                                onSubmit={handleCreatePlayerCustomer}
                                className="space-y-4"
                              >
                                <div className="space-y-2">
                                  <Label htmlFor="shared-player-customer-name">Name</Label>
                                  <Input
                                    id="shared-player-customer-name"
                                    name="name"
                                    defaultValue={newCustomerPrefill.name}
                                    maxLength={100}
                                    required
                                    className="border-[#3f3f46] bg-[var(--surface)] text-white"
                                  />
                                </div>
                                <div className="space-y-2">
                                  <Label htmlFor="shared-player-customer-phone">Mobile number</Label>
                                  <Input
                                    id="shared-player-customer-phone"
                                    name="phone"
                                    type="tel"
                                    inputMode="numeric"
                                    defaultValue={newCustomerPrefill.phone}
                                    maxLength={15}
                                    required
                                    className="border-[#3f3f46] bg-[var(--surface)] text-white"
                                  />
                                </div>
                                <div className="space-y-2">
                                  <Label htmlFor="shared-player-customer-email">Email (optional)</Label>
                                  <Input
                                    id="shared-player-customer-email"
                                    name="email"
                                    type="email"
                                    maxLength={100}
                                    className="border-[#3f3f46] bg-[var(--surface)] text-white"
                                  />
                                </div>
                                <div className="flex justify-end">
                                  <Button type="submit" disabled={creatingPlayerCustomer || savingSharedPlay}>
                                    {creatingPlayerCustomer
                                      ? <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                      : <UserPlus className="mr-2 h-4 w-4" />}
                                    Create & Add Player
                                  </Button>
                                </div>
                              </form>
                            </DialogContent>
                          </Dialog>
                        </div>
                        );
                      })()}
                      {booking.status === "checked_in" && variant === "page" && (
                        <p className="text-right text-[10px] text-muted-content">Live estimates update every 10 seconds</p>
                      )}
                      {booking.status === "completed" && (
                        <div className="rounded-md bg-[var(--surface)] px-3 py-2 text-xs text-secondary-content">
                          Board rate is split by time. Each active player above {Number(deviceSlot?.included_players || 1)} included adds ₹{Number(deviceSlot?.extra_player_charge || 0)}/hour.
                        </div>
                      )}
                    </div>
                  )}
                </Card>
              )}
                </div>
              )}
                </div>

              <div className="space-y-2 xl:col-span-full">
                <details className="group overflow-hidden rounded-xl border border-[#27272a] bg-[var(--background)]">
                  <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-base font-semibold text-white">
                  <ShoppingBag className="h-4 w-4 text-primary" />
                  Add-Ons &amp; Orders
                    <span className="ml-auto text-xs font-normal text-secondary-content">Food &amp; accessories</span>
                    <ChevronDown className="h-4 w-4 shrink-0 text-secondary-content transition-transform group-open:rotate-180" />
                  </summary>
                  <div className="space-y-3 p-3 pt-0">
              {foodEnabled && (
              <Card className="relative space-y-2 overflow-hidden border-[#27272a] bg-[var(--background)] p-3">
                <UtensilsCrossed className="pointer-events-none absolute -bottom-2 right-3 h-12 w-12 text-zinc-500/10" />
                <div className="mb-1 flex items-center justify-between gap-2 border-b border-[#27272a] pb-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <UtensilsCrossed className="h-4 w-4 shrink-0 text-primary" />
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold text-white">Food &amp; Beverages</h3>
                      {booking.booking_food_items && booking.booking_food_items.length > 0 && (
                        <p className="text-[10px] text-secondary-content">
                          {booking.booking_food_items.reduce((total: number, item: any) => total + Number(item.quantity || 0), 0)} items
                          {" · "}₹{booking.booking_food_items.reduce((total: number, item: any) => total + Number(item.line_total || 0), 0).toFixed(2)}
                        </p>
                      )}
                    </div>
                  </div>
                  {canAddItems && foodEnabled && (
                    <Button
                      onClick={openFoodPicker}
                      size="sm"
                      className="h-8 bg-primary px-3 text-xs font-semibold text-black hover:bg-primary-hover"
                    >
                      <Plus className="h-4 w-4 mr-1" />
                      Add Food
                    </Button>
                  )}
                </div>
                {booking.booking_food_items && booking.booking_food_items.length > 0 ? (
                  <div className="space-y-2">
                    {Object.entries<{ name: string; items: any[] }>(booking.booking_food_items.reduce((groups: Record<string, { name: string; items: any[] }>, item: any) => {
                      const participantName = item.participant_id && booking.shared_play_enabled ? booking.shared_play_participants?.find((participant: any) => participant.id === item.participant_id)?.name : null;
                      const name = participantName || booking.customer_name || "Customer";
                      const key = item.participant_id || "primary-customer";
                      groups[key] ||= { name, items: [] }; groups[key].items.push(item); return groups;
                    }, {} as Record<string, { name: string; items: any[] }>)).map(([customerKey, customerGroup]) => (
                      <section key={customerKey} className="space-y-2">
                        <div className="flex items-center justify-between rounded-md bg-[var(--background)] px-3 py-2 border border-[#27272a]"><p className="text-sm font-bold text-primary">{customerGroup.name}</p><p className="text-xs text-secondary-content">{customerGroup.items.reduce((sum, item) => sum + Number(item.quantity || 0), 0)} food item(s) &#8377;{customerGroup.items.reduce((sum, item) => sum + Number(item.line_total || 0), 0).toLocaleString("en-IN")}</p></div>
                        <div className="space-y-2">{customerGroup.items.map((item: any) => (
                      <div key={item.id} className="flex items-center justify-between gap-2 rounded-md border border-[#27272a] bg-[var(--surface)] px-3 py-2 transition-colors hover:border-primary/30">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-bold text-white" title={item.item_name}>{item.item_name}</p>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-secondary-content">
                            {item.incrementable && canEditBilling ? (
                              <>
                                {item.removable && (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => handleDecreaseFoodItem(item)}
                                    disabled={Boolean(updatingFoodItemId) || Number(item.quantity) <= 1}
                                    className="h-6 w-6 p-0 text-secondary-content hover:text-white hover:bg-white/10 disabled:opacity-40"
                                    title={Number(item.quantity) <= 1 ? "Minimum quantity is 1" : `Decrease ${item.item_name} quantity`}
                                    aria-label={`Decrease ${item.item_name} quantity`}
                                  >
                                    {updatingFoodItemId === item.id
                                      ? <Loader2 className="h-3 w-3 animate-spin" />
                                      : <Minus className="h-3 w-3" />}
                                  </Button>
                                )}
                                <span className="min-w-4 text-center font-bold text-white">{item.quantity}</span>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => handleIncreaseFoodItem(item)}
                                  disabled={Boolean(updatingFoodItemId) || !item.menu_item_id || !foodEnabled}
                                  className="h-6 w-6 p-0 text-primary hover:text-primary hover:bg-primary/10"
                                  title={`Increase ${item.item_name} quantity`}
                                  aria-label={`Increase ${item.item_name} quantity`}
                                >
                                  {updatingFoodItemId === item.id
                                    ? <Loader2 className="h-3 w-3 animate-spin" />
                                    : <Plus className="h-3 w-3" />}
                                </Button>
                              </>
                            ) : (
                              <span>Qty: <span className="font-bold">{item.quantity}</span></span>
                            )}
                            <span>× ₹{Number(item.unit_price).toLocaleString('en-IN')}</span>
                          </div>
                          {item.participant_id && booking.shared_play_enabled && (
                            <p className="mt-1 truncate text-[10px] font-semibold text-primary">
                              For {booking.shared_play_participants?.find((participant: any) => participant.id === item.participant_id)?.name || "participant"}
                            </p>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <div className="text-right">
                            <p className="text-sm font-bold text-primary">₹{Number(item.line_total).toLocaleString('en-IN')}</p>
                            <p className={`mt-1 inline-flex rounded border px-1.5 py-0.5 text-[9px] font-semibold uppercase ${
                              String(item.status).toLowerCase() === "paid"
                                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                                : "border-amber-500/30 bg-amber-500/10 text-amber-300"
                            }`}>{item.status}</p>
                          </div>
                          {/* Only unpaid food an admin added can be taken back off */}
                          {item.removable && canEditBilling && (
                            <div>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => setFoodItemToRemove(item)}
                                disabled={Boolean(updatingFoodItemId)}
                                className="h-8 w-8 p-0 text-red-400 hover:text-red-300 hover:bg-red-500/10"
                                title={`Remove ${item.item_name}`}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          )}
                        </div>
                      </div>
                          ))}
                        </div>
                      </section>
                    ))}
                  </div>
                ) : (
                  <div className="flex min-h-24 flex-col items-center justify-center gap-2 py-4 text-center text-xs text-secondary-content">
                    <UtensilsCrossed className="h-5 w-5 text-zinc-500" />
                    <p>No food items ordered yet</p>
                  </div>
                )}
              </Card>
              )}

              {/* Snooker Accessories */}
              {accessoriesEnabled && (
              <Card className="relative space-y-2 overflow-hidden border-[#27272a] bg-[var(--background)] p-3">
                <ShoppingBag className="pointer-events-none absolute -bottom-2 right-3 h-12 w-12 text-zinc-500/10" />
                <div className="mb-1 flex items-center justify-between border-b border-[#27272a] pb-2">
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
                    <ShoppingBag className="h-4 w-4 text-violet-400" />
                    Snooker Accessories
                  </h3>
                  {canAddItems && accessoriesEnabled && (
                    <Button
                      onClick={openAccessoryPicker}
                      size="sm"
                      className="h-8 bg-violet-500 px-3 text-xs font-semibold text-white hover:bg-violet-400"
                    >
                      <Plus className="h-4 w-4 mr-1" />
                      Add Accessories
                    </Button>
                  )}
                </div>
                {booking.booking_accessory_items && booking.booking_accessory_items.length > 0 ? (
                  <div className="space-y-2">
                    {booking.booking_accessory_items.map((item: any) => {
                      const assigneeName =
                        (item.participant_id &&
                          booking.shared_play_participants?.find((p: any) => p.id === item.participant_id)?.name) ||
                        item.player_name ||
                        null;
                      return (
                        <div key={item.id} className="flex items-center justify-between gap-2 rounded-md border border-[#27272a] bg-[var(--surface)] px-3 py-2 transition-colors hover:border-violet-500/30">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-bold text-white" title={item.item_name}>{item.item_name}</p>
                            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-secondary-content">
                              <span>Qty: <span className="font-bold text-white">{item.quantity}</span></span>
                              <span>× ₹{Number(item.unit_price).toLocaleString("en-IN")}</span>
                              {assigneeName && (
                                <span className="text-xs font-semibold text-violet-300">
                                  · Player: {assigneeName}
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            <p className="text-sm font-bold text-violet-300">
                              ₹{Number(item.line_total).toLocaleString("en-IN")}
                            </p>
                            {item.removable && canEditBilling && (
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => setAccessoryItemToRemove(item)}
                                disabled={removingAccessoryItem}
                                className="h-8 w-8 p-0 text-red-400 hover:text-red-300 hover:bg-red-500/10"
                                title={`Remove ${item.item_name}`}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="flex min-h-28 flex-col items-center justify-center gap-2 py-4 text-center text-xs text-secondary-content">
                    <ShoppingBag className="h-5 w-5 text-zinc-500" />
                    <p>No accessories added yet</p>
                  </div>
                )}
              </Card>
              )}
                  </div>
                </details>
              </div>

              </div>

              {/* Payment Summary - Detailed Breakdown */}
              <Card className="rounded-2xl border border-[#3f3f46] bg-[var(--background)] p-4 shadow-none">
                <h3 className="mb-3 flex items-center gap-2 text-base font-semibold text-white">
                  <CreditCard className="h-4 w-4 text-primary" />
                  Payment &amp; Billing Summary
                </h3>
                <div className="space-y-0 text-sm">
                  {(() => {
                    const slots = booking.booking_device_slots || [];
                    const deviceSlot = slots[0];
                    const durationHours = deviceSlot?.duration_hours || 1;
                    const hourlyRate = deviceSlot?.hourly_rate || 0;

                    /**
                     * Read the billed figures, never re-derive them.
                     *
                     * This used to compute `hourlyRate * durationHours` off the
                     * first slot alone. `duration_hours` is stored rounded to two
                     * decimals, so a 7-minute session billed at 44 was displayed
                     * as 0.12 x 379 = 45.48 - and since the Subtotal below comes
                     * from `device_subtotal`, the line items visibly failed to add
                     * up to the total underneath them. Multi-slot bookings were
                     * worse: one slot priced, all of them counted in the subtotal.
                     */
                    const isLiveSharedSession =
                      booking.shared_play_enabled === true &&
                      booking.status === "checked_in";
                    const isLiveStandardSession =
                      standardLivePricing !== null &&
                      booking.billed_on_actual_time === true &&
                      booking.status === "checked_in" &&
                      booking.shared_play_enabled !== true;
                    const isLiveActualSession = isLiveSharedSession || isLiveStandardSession;
                    const liveSharedTotal = isLiveSharedSession
                      ? (sharedPlayCalculation?.deviceCharges || 0) + (sharedPlayCalculation?.extraPlayersTotal || 0)
                      : 0;
                    const liveSharedExtraPlayersTotal = isLiveSharedSession
                      ? sharedPlayCalculation?.extraPlayersTotal || 0
                      : 0;
                    const slotDeviceCharges = slots.reduce(
                      (sum: number, slot: any) => sum + (Number(slot.slot_total) || 0),
                      0
                    );
                    const slotExtraPlayersTotal = slots.reduce(
                      (sum: number, slot: any) => sum + (Number(slot.extra_players_total) || 0),
                      0
                    );
                    const fallbackDeviceTotal = slots.length === 0 ? Number(booking.device_subtotal || 0) : 0;
                    const deviceCharges = isLiveSharedSession
                      ? sharedPlayCalculation?.deviceCharges || 0
                      : isLiveStandardSession
                        ? standardLivePricing.deviceCharges
                        : slots.length > 0
                          ? slotDeviceCharges
                          : fallbackDeviceTotal;

                    const extraPlayersTotal = isLiveSharedSession
                      ? liveSharedExtraPlayersTotal
                      : isLiveStandardSession
                        ? standardLivePricing.extraPlayersTotal
                        : slotExtraPlayersTotal;

                    const liveDeviceSubtotal = isLiveSharedSession
                      ? liveSharedTotal
                      : isLiveStandardSession
                        ? standardLivePricing.deviceSubtotal
                      : Number(booking.device_subtotal);
                    const calculatedSubtotal =
                      liveDeviceSubtotal +
                      Number(booking.food_subtotal || 0) +
                      Number(booking.accessories_subtotal || 0);

                    // Calculate total (subtract all discounts)
                    const calculatedTotal = calculatedSubtotal -
                      Number(booking.subscription_discount || 0) -
                      Number(booking.promo_discount || 0) -
                      Number(booking.happy_hour_discount || 0) -
                      Number(booking.hour_pass_discount || 0) -
                      Number(booking.manual_discount || 0);

                    return (
                      <>
                        <div className="flex items-center justify-between border-b border-zinc-800 py-2">
                          <span className="text-sm text-secondary-content">
                            {/* The rate breakdown only describes a single slot; with
                                several stations on one booking it would be quoting
                                one of them against the sum of all. */}
                            {isLiveActualSession || (slots.length === 0 && fallbackDeviceTotal > 0)
                              ? "Device Booking:"
                              : slots.length === 1
                                ? `Device Booking (${durationHours} hrs × ₹${hourlyRate}):`
                                : `Device Booking (${slots.length} stations):`}
                          </span>
                          <span className="text-sm font-bold text-white">₹{deviceCharges.toFixed(2)}</span>
                        </div>

                        {extraPlayersTotal > 0 && (
                          <div className="flex items-center justify-between border-b border-zinc-800 py-1">
                            <span className="text-sm font-semibold text-secondary-content">Extra Players:</span>
                            <span className="text-sm font-bold text-white">₹{extraPlayersTotal.toFixed(2)}</span>
                          </div>
                        )}

                        {foodEnabled && booking.food_subtotal > 0 && (
                          <div className="flex items-center justify-between border-b border-zinc-800 py-1">
                            <span className="text-sm font-semibold text-secondary-content">Food & Beverages:</span>
                            <span className="text-sm font-bold text-white">₹{Number(booking.food_subtotal).toFixed(2)}</span>
                          </div>
                        )}

                        {foodEnabled && booking.booking_food_items && booking.booking_food_items.length > 0 && (
                          <div className="ml-4 space-y-1 border-b border-zinc-800 py-1">
                            {booking.booking_food_items.map((item: any) => (
                              <div key={item.id} className="flex items-center justify-between text-sm">
                                <span className="text-secondary-content font-medium">
                                  {item.item_name} x{item.quantity}
                                </span>
                                <span className="text-muted-content font-semibold">₹{item.line_total}</span>
                              </div>
                            ))}
                          </div>
                        )}

                        {accessoriesEnabled && Number(booking.accessories_subtotal || 0) > 0 && (
                          <div className="flex items-center justify-between border-b border-zinc-800 py-1">
                            <span className="text-sm font-semibold text-secondary-content">Accessories:</span>
                            <span className="text-sm font-bold text-white">₹{Number(booking.accessories_subtotal).toFixed(2)}</span>
                          </div>
                        )}

                        {accessoriesEnabled && booking.booking_accessory_items && booking.booking_accessory_items.length > 0 && (
                          <div className="ml-4 space-y-1 border-b border-zinc-800 py-1">
                            {booking.booking_accessory_items.map((item: any) => (
                              <div key={item.id} className="flex items-center justify-between text-sm">
                                <span className="text-secondary-content font-medium">
                                  {item.item_name} x{item.quantity}{item.player_name ? ` (${item.player_name})` : ""}
                                </span>
                                <span className="text-muted-content font-semibold">₹{item.line_total}</span>
                              </div>
                            ))}
                          </div>
                        )}

                        <div className="flex items-center justify-between border-b border-zinc-700 py-2">
                          <span className="text-sm text-secondary-content">Subtotal</span>
                          <span className="text-sm font-semibold text-white">₹{calculatedSubtotal.toFixed(2)}</span>
                        </div>

                        {booking.subscription_discount > 0 && (
                          <div className="flex items-center justify-between py-2 border-b border-zinc-800 text-green-500">
                            <span className="font-medium flex items-center gap-1">
                              <CheckCircle2 className="h-3 w-3" />
                              Subscription Discount:
                            </span>
                            <span className="font-bold">-₹{Number(booking.subscription_discount).toFixed(2)}</span>
                          </div>
                        )}

                        {booking.promo_discount > 0 && (
                          <div className="flex items-center justify-between py-2 border-b border-zinc-800 text-primary">
                            <span className="font-medium">Promo Discount:</span>
                            <span className="font-bold">-₹{Number(booking.promo_discount).toFixed(2)}</span>
                          </div>
                        )}

                        {booking.happy_hour_discount > 0 && (
                          <div className="flex items-center justify-between py-2 border-b border-zinc-800 text-amber-400">
                            <span className="font-medium flex items-center gap-1">
                              <Clock className="h-3 w-3" />
                              Happy Hour Discount:
                            </span>
                            <span className="font-bold">-₹{Number(booking.happy_hour_discount).toFixed(2)}</span>
                          </div>
                        )}

                        {booking.hour_pass_discount > 0 && (
                          <div className="flex items-center justify-between py-2 border-b border-zinc-800 text-cyan-400">
                            <span className="font-medium">Personal Hour Pack:</span>
                            <span className="font-bold">-₹{Number(booking.hour_pass_discount).toFixed(2)}</span>
                          </div>
                        )}

                        <div className="flex items-center justify-between border-t border-zinc-700 pt-3">
                          <span className="font-bold text-amber-400">
                            {isLiveActualSession ? "Live Total (Estimate)" : "Total Amount"}
                          </span>
                          <span className="text-base font-bold text-amber-400">
                            ₹{calculatedTotal.toFixed(2)}
                          </span>
                        </div>

                        <div className="flex items-center justify-between border-b border-zinc-800 py-2 text-sm">
                          <span className="text-secondary-content">Payment Status</span>
                          <span className={`rounded-full border px-2 py-0.5 font-black uppercase ${
                            booking.payment_status === 'paid'
                              ? 'bg-green-500/20 text-green-400 border border-green-500/40'
                              : booking.payment_status === 'partial'
                              ? 'bg-amber-500/20 text-amber-400 border border-amber-500/40'
                              : booking.payment_status === 'pending'
                              ? 'bg-amber-500/20 text-amber-400 border border-amber-500/40'
                              : 'bg-zinc-800 text-secondary-content border border-zinc-700'
                          }`}>
                            {booking.payment_status}
                          </span>
                        </div>

                        {/* Payment Breakdown for Partial/Paid */}
                        {(booking.payment_status === 'partial' || booking.payment_status === 'paid') && Number(booking.amount_paid || 0) > 0 && (
                          <div className="mt-3 p-3 bg-blue-500/10 border border-blue-500/30 rounded-lg space-y-2">
                            <div className="flex items-center justify-between text-sm">
                              <span className="text-blue-400 font-bold uppercase">Amount Paid:</span>
                              <span className="text-blue-300 font-black">
                                ₹{Number(booking.amount_paid || 0).toLocaleString('en-IN')}
                              </span>
                            </div>
                            {/* Show payment method breakdown */}
                            <div className="space-y-1 text-xs text-blue-300/70 pl-2 border-l-2 border-blue-500/30">
                              {Number(booking.cash_amount || 0) > 0 && (
                                <div className="flex justify-between">
                                  <span>Cash:</span>
                                  <span className="font-semibold">₹{Number(booking.cash_amount).toLocaleString('en-IN')}</span>
                                </div>
                              )}
                              {Number(booking.card_amount || 0) > 0 && (
                                <div className="flex justify-between">
                                  <span>Card:</span>
                                  <span className="font-semibold">₹{Number(booking.card_amount).toLocaleString('en-IN')}</span>
                                </div>
                              )}
                              {Number(booking.upi_amount || 0) > 0 && (
                                <div className="flex justify-between">
                                  <span>UPI:</span>
                                  <span className="font-semibold">₹{Number(booking.upi_amount).toLocaleString('en-IN')}</span>
                                </div>
                              )}
                              {Number(booking.online_amount || 0) > 0 && (
                                <div className="flex justify-between">
                                  <span>Online (Razorpay):</span>
                                  <span className="font-semibold">₹{Number(booking.online_amount).toLocaleString('en-IN')}</span>
                                </div>
                              )}
                            </div>
                            {/* Gateway reference, so staff can reconcile against the
                                Razorpay dashboard when a customer queries a charge. */}
                            {booking.razorpay_payment_id && (
                              <div className="flex items-center justify-between gap-2 text-xs text-blue-300/60 border-t border-blue-500/20 pt-2">
                                <span className="uppercase font-bold shrink-0">Payment ID</span>
                                <span className="font-mono truncate">{booking.razorpay_payment_id}</span>
                              </div>
                            )}
                          </div>
                        )}

                        {/* Balance Due Warning */}
                        {liveSessionBalanceDue > 0 && (isLiveActualSession || booking.payment_status !== 'paid') && (
                          <div className={variant === "modal"
                            ? "border-t border-zinc-700 pt-3"
                            : "mt-1 space-y-1 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2"}>
                            <div className="flex items-center justify-between gap-3">
                              <span className={variant === "modal"
                                ? "font-bold text-white"
                                : "text-xs font-bold uppercase text-amber-400"}>
                                {variant === "modal"
                                  ? "Total Balance Due"
                                  : isLiveActualSession ? "Total Balance Due (Estimate):" : "Balance Due:"}
                              </span>
                              <span className={variant === "modal"
                                ? "text-base font-bold text-white"
                                : "text-sm font-black text-amber-300"}>
                                ₹{liveSessionBalanceDue.toLocaleString('en-IN')}
                              </span>
                            </div>
                            {isLiveActualSession && variant !== "modal" && (
                              <p className="border-t border-amber-500/20 pt-1 text-[11px] text-amber-200/80">
                                Current play and food charges, less payments received.
                              </p>
                            )}
                            {variant === "page" && booking.payment_status === 'partial' && booking.unpaid_items && booking.unpaid_items.length > 0 && (
                              <div className="border-t border-amber-500/20 pt-2 space-y-1">
                                <p className="text-xs text-amber-300/80 font-bold uppercase">
                                  Unpaid Items:
                                </p>
                                <div className="space-y-1 pl-2">
                                  {booking.unpaid_items.map((item: any, idx: number) => (
                                    <div key={idx} className="flex justify-between text-xs text-amber-300/70">
                                      <span>{item.description || item.item_type}</span>
                                      <span className="font-semibold">₹{Number(item.line_total).toLocaleString('en-IN')}</span>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}
                            {variant === "page" && !booking.shared_play_enabled && (
                              <p className="border-t border-amber-500/20 pt-1 text-[11px] text-amber-300/60">
                                Payment must be collected before checkout
                              </p>
                            )}
                          </div>
                        )}
                      </>
                    );
                  })()}
                </div>
              </Card>

              {variant === "page" && actionFooter}
            </div>
          ) : (
            <div className="h-96 flex items-center justify-center">
              <p className="text-muted-content">No booking data available</p>
            </div>
          )}
    </>
  );

  const titleRow = (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <span>Booking Details</span>
      {booking && (
        <>
          <BookingStatusBadge status={booking.status} size="lg" />
          {isLoserPaysMode && (
            <span className="rounded-full border border-primary/40 bg-primary/15 px-2.5 py-0.5 text-xs font-black uppercase tracking-wide text-primary">
              {isTwoPlayerLoserPays ? "Loser Pays · 1v1" : "Loser Pays"}
            </span>
          )}
          <AttentionPanel booking={booking} compact />
          <span className="font-mono text-sm font-bold tracking-normal text-secondary-content">
            {booking.booking_number}
          </span>
        </>
      )}
    </span>
  );

  return (
    <>
      {variant === "page" ? (
        // Standalone route: same panel, no Dialog, so nothing is ever stacked.
        <div className="mx-auto w-full max-w-7xl">
          {headerSlot}
          <h1 className="text-xl font-black tracking-tight text-white flex flex-wrap items-center justify-between gap-x-3 gap-y-2 mb-2">
            {titleRow}
          </h1>
          {detailBody}
        </div>
      ) : (
        <Dialog open={open && !openFoodModalDirectly && !openAccessoryModalDirectly} onOpenChange={onClose}>
          <DialogContent className="flex h-[100dvh] max-h-[100dvh] w-screen max-w-none flex-col overflow-hidden rounded-none border-[#27272a] bg-[var(--surface)] p-0 text-white sm:h-[92dvh] sm:max-h-[92dvh] sm:w-[calc(100%-2rem)] sm:max-w-[1248px] sm:rounded-lg">
            <DialogHeader className="shrink-0 border-b border-[#27272a] px-3 pb-3 pt-3 sm:px-6">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                <DialogTitle className="min-w-0 pr-10 text-base font-black tracking-tight sm:pr-12 sm:text-xl">
                  {titleRow}
                </DialogTitle>
                {booking && canDeleteBookings && (
                  <Button
                    type="button"
                    variant="outline"
                    aria-label="Delete booking"
                    title="Delete Booking"
                    onClick={() => setDeleteBookingOpen(true)}
                    className="h-8 w-8 shrink-0 self-start justify-center border-[#3f3f46] bg-transparent px-0 text-white hover:bg-white/5 hover:text-white sm:mr-8 sm:h-9 sm:w-auto sm:self-auto sm:px-3"
                  >
                    <Trash2 className="h-4 w-4 sm:mr-2" />
                    <span className="hidden sm:inline">Delete Booking</span>
                  </Button>
                )}
              </div>
              {dialogMetadata}
            </DialogHeader>
            <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3 sm:px-6 sm:pb-6">
              {detailBody}
            </div>
            {variant === "modal" && actionFooter}
          </DialogContent>
        </Dialog>
      )}

      {/* Add Food Modal */}
      <Dialog open={addFoodModalOpen} onOpenChange={(val) => {
        setAddFoodModalOpen(val);
        if (!val) {
          setFoodDraftsByParticipant({});
          setFoodSearchQuery("");
          setSelectedCategory("All");
          if (openFoodModalDirectly) {
            onClose();
          }
        }
      }}>
        {/*
          * Header, search/filter and the Add Items footer stay put; only the
          * item list scrolls. The menu runs to dozens of rows across three
          * categories, and with the whole dialog as one scroll region the
          * button that actually adds the order was the thing pushed off the
          * bottom of the screen - reachable, but only after scrolling past
          * everything it acts on.
          */}
        <DialogContent className="bg-[var(--surface)] border-[#27272a] text-white max-w-2xl max-h-[90vh] p-0 overflow-hidden flex flex-col">
          <DialogHeader className="p-6 pb-4 flex-shrink-0">
            <DialogTitle className="text-xl font-black uppercase tracking-tight">
              Add Food & Beverages
            </DialogTitle>
          </DialogHeader>

          {booking?.shared_play_enabled && (
            <div className="px-6 pb-4">
              <Label className="mb-2 block text-xs font-bold uppercase text-secondary-content">
                Assign food to participant
              </Label>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Assign food to participant">
                {foodEligibleParticipants.map((participant: any) => {
                  const selected = foodParticipantId === participant.id;
                  const linkedCustomerLabel =
                    participant.customer?.name &&
                    participant.customer.name.trim().toLowerCase() !== participant.name.trim().toLowerCase()
                      ? ` (${participant.customer.name})`
                      : "";
                  return (
                    <button
                      key={participant.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setFoodParticipantId(participant.id)}
                      className={`rounded-md border px-3 py-2 text-sm font-bold transition-colors ${selected
                        ? "border-primary bg-primary text-black"
                        : "border-[#3f3f46] bg-[var(--background)] text-secondary-content hover:border-primary/50 hover:text-white"
                      }`}
                    >
                      {participant.name}{linkedCustomerLabel}
                    </button>
                  );
                })}
              </div>
              <p className="mt-1 text-[11px] text-secondary-content">
                {booking.status === "completed"
                  ? "The food cost will be added to this participant’s final bill."
                  : "The food cost will be added to this participant’s checkout."}
              </p>
            </div>
          )}

          {/* Search and Filter Controls */}
          <div className="space-y-3 px-6 pb-4 border-b border-[#27272a] flex-shrink-0">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-content" />
              <Input
                type="text"
                placeholder="Search food items..."
                value={foodSearchQuery}
                onChange={(e) => setFoodSearchQuery(e.target.value)}
                className="pl-10 bg-[var(--background)] border-[#27272a] text-white placeholder:text-muted-content focus:border-primary/50"
              />
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <Filter className="h-4 w-4 text-muted-content" />
              {["All", ...foodCategoryList].map((category) => (
                <button
                  key={category}
                  onClick={() => setSelectedCategory(category)}
                  className={`px-3 py-1.5 text-xs font-bold rounded-md transition-all ${
                    selectedCategory === category
                      ? "bg-primary text-black"
                      : "bg-[var(--background)] text-muted-content hover:text-white border border-[#27272a] hover:border-primary/30"
                  }`}
                >
                  {category}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-6">
          <div className="space-y-4 py-4">
            {(() => {
              const existingFood = (booking?.booking_food_items || [])
                .filter((item: any) =>
                  String(item.status || "").toLowerCase() !== "cancelled" &&
                  (!booking?.shared_play_enabled || item.participant_id === foodParticipantId)
                )
                .slice()
                .sort(
                  (a: any, b: any) =>
                    new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
                );
              if (existingFood.length === 0) return null;
              const existingFoodTotal = existingFood.reduce(
                (total: number, item: any) => total + Number(item.line_total || 0),
                0
              );
              const orderedQtyByMenuItem: Record<string, number> = {};
              for (const row of existingFood) {
                if (row.menu_item_id) {
                  orderedQtyByMenuItem[row.menu_item_id] =
                    (orderedQtyByMenuItem[row.menu_item_id] || 0) + Number(row.quantity || 0);
                }
              }
              return (
                <div className="rounded-lg border border-primary/25 bg-[var(--background)] p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-black uppercase tracking-wider text-primary">
                      {booking?.shared_play_enabled
                        ? `Recently Ordered for ${booking.shared_play_participants?.find((participant: SharedPlayParticipant) => participant.id === foodParticipantId)?.name || "participant"}`
                        : "Recently Ordered on Booking"}
                    </span>
                    <span className="text-xs font-bold text-secondary-content">
                      {existingFood.length} item{existingFood.length === 1 ? "" : "s"} • ₹{existingFoodTotal.toFixed(2)}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {existingFood.map((item: any, idx: number) => {
                      const liveMenuItem = item.menu_item_id
                        ? menuItems.find((m) => m.id === item.menu_item_id)
                        : null;
                      const pendingQty = item.menu_item_id ? selectedFoodItems[item.menu_item_id] || 0 : 0;
                      const existingQty = item.menu_item_id
                        ? orderedQtyByMenuItem[item.menu_item_id] ?? Number(item.quantity || 0)
                        : Number(item.quantity || 0);
                      const displayQty = existingQty + pendingQty;
                      const availableStock = Number(liveMenuItem?.quantity || 0);
                      const canIncrement = Boolean(liveMenuItem && availableStock > pendingQty);

                      return (
                        <div
                          key={item.id || idx}
                          className="flex items-center justify-between gap-2 rounded-md border border-[#27272a] bg-[var(--surface)] px-3 py-2 text-xs"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="font-bold text-white truncate">{item.item_name}</span>
                              {idx === 0 && (
                                <span className="text-[10px] font-black uppercase px-1.5 py-0.5 rounded bg-primary/15 text-primary flex-shrink-0">
                                  Latest
                                </span>
                              )}
                            </div>
                            <span className="text-[11px] text-secondary-content">
                              Ordered: x{item.quantity} • ₹{Number(item.line_total || 0).toFixed(2)}
                              {item.created_at
                                ? ` • ${new Date(item.created_at).toLocaleTimeString("en-IN", {
                                    hour: "2-digit",
                                    minute: "2-digit",
                                    timeZone: "Asia/Kolkata",
                                  })}`
                                : ""}
                            </span>
                          </div>
                          {liveMenuItem && (
                            <div className="flex items-center gap-1 flex-shrink-0">
                              <Button
                                type="button"
                                size="sm"
                                disabled={pendingQty === 0}
                                onClick={() => {
                                  if (pendingQty > 0) {
                                    setSelectedFoodItems({
                                      ...selectedFoodItems,
                                      [liveMenuItem.id]: pendingQty - 1,
                                    });
                                  }
                                }}
                                aria-label={`Decrease new ${item.item_name}`}
                                className="h-7 w-7 p-0 bg-primary hover:bg-primary-hover text-black disabled:opacity-40"
                              >
                                <Minus className="h-3 w-3" />
                              </Button>
                              <span className="w-6 text-center text-xs font-black text-white tabular-nums">
                                {displayQty}
                              </span>
                              <Button
                                type="button"
                                size="sm"
                                disabled={!canIncrement}
                                onClick={() => {
                                  if (pendingQty >= availableStock) {
                                    toast.error(
                                      availableStock === 0
                                        ? `${item.item_name} is out of stock`
                                        : `Only ${availableStock} ${item.item_name} available in stock`
                                    );
                                    return;
                                  }
                                  setSelectedFoodItems({
                                    ...selectedFoodItems,
                                    [liveMenuItem.id]: pendingQty + 1,
                                  });
                                }}
                                aria-label={`Increase new ${item.item_name}`}
                                className="h-7 w-7 p-0 bg-primary hover:bg-primary-hover text-black disabled:opacity-40"
                              >
                                <Plus className="h-3 w-3" />
                              </Button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })()}
            {foodCategoryList.map((category) => {
              // Filter by selected category and search query
              const categoryItems = menuItems.filter((item) => {
                const matchesCategory = selectedCategory === "All" || item.category === selectedCategory;
                const matchesSearch = foodSearchQuery === "" ||
                  item.name.toLowerCase().includes(foodSearchQuery.toLowerCase());
                return item.category === category && matchesCategory && matchesSearch;
              });

              if (categoryItems.length === 0) return null;

              return (
                <div key={category} className="space-y-3">
                  <h4 className="text-label-enhanced border-b border-[#27272a] pb-2">
                    {category}
                  </h4>
                  <div className="space-y-3">
                    {categoryItems.map((item: any) => {
                      const existingQty = (booking?.booking_food_items || [])
                        .filter(
                          (ordered: any) =>
                            ordered.menu_item_id === item.id &&
                            String(ordered.status || "").toLowerCase() !== "cancelled" &&
                            (!booking?.shared_play_enabled || ordered.participant_id === foodParticipantId)
                        )
                        .reduce((sum: number, ordered: any) => sum + Number(ordered.quantity || 0), 0);
                      const pendingQty = selectedFoodItems[item.id] || 0;
                      const displayQty = existingQty + pendingQty;
                      return (
                      <div key={item.id} className="flex justify-between items-center p-4 bg-[var(--background)] border border-[#27272a] rounded-lg hover:border-primary/30 transition-colors">
                        <div className="flex-1">
                          <p className="text-lg font-bold text-white">{item.name}</p>
                          <div className="flex items-center gap-2">
                            <p className="text-sm-enhanced text-primary font-bold">₹{Number(item.price).toLocaleString('en-IN')}</p>
                            <span className="text-xs text-muted-content">
                              • Stock: {item.quantity}
                            </span>
                            {existingQty > 0 && (
                              <span className="text-xs text-primary font-bold">
                                • Ordered: x{existingQty}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <Button
                            size="sm"
                            onClick={() => {
                              if (pendingQty > 0) {
                                setSelectedFoodItems({ ...selectedFoodItems, [item.id]: pendingQty - 1 });
                              }
                            }}
                            disabled={pendingQty === 0}
                            className="h-10 w-10 p-0 bg-primary hover:bg-primary-hover text-black"
                          >
                            <Minus className="h-4 w-4 " />
                          </Button>
                          <span className="text-lg font-black text-white w-10 text-center">
                            {displayQty}
                          </span>
                          <Button
                            size="sm"
                            onClick={() => {
                              // Check stock availability
                              if (pendingQty >= item.quantity) {
                                if (item.quantity === 0) {
                                  toast.error(`${item.name} is out of stock`);
                                } else {
                                  toast.error(`Only ${item.quantity} ${item.name} available in stock`);
                                }
                                return;
                              }
                              setSelectedFoodItems({ ...selectedFoodItems, [item.id]: pendingQty + 1 });
                            }}
                            className="h-10 w-10 p-0 bg-primary hover:bg-primary-hover text-black"
                          >
                            <Plus className="h-4 w-4" />
                          </Button>
                        </div>
                      </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}

            {menuItems.length === 0 && (
              <p className="text-center text-muted-content py-8">No menu items available</p>
            )}

            {menuItems.length > 0 &&
              !foodCategoryList.some((category) => {
                const categoryItems = menuItems.filter((item) => {
                  const matchesCategory = selectedCategory === "All" || item.category === selectedCategory;
                  const matchesSearch = foodSearchQuery === "" ||
                    item.name.toLowerCase().includes(foodSearchQuery.toLowerCase());
                  return item.category === category && matchesCategory && matchesSearch;
                });
                return categoryItems.length > 0;
              }) && (
                <p className="text-center text-muted-content py-8">
                  No items match your search or filter criteria
                </p>
              )}
          </div>
          </div>

          {/* Footer stays fixed at the bottom of the panel, not the bottom of
              the item list - visible the instant a quantity is picked, on any
              screen, without scrolling past the menu to reach it. */}
          <div className="flex justify-end gap-2 px-6 py-4 border-t border-[#27272a] flex-shrink-0">
            <Button
              variant="ghost"
              onClick={() => {
                setAddFoodModalOpen(false);
               setFoodDraftsByParticipant({});
                setFoodParticipantId("");
                setFoodSearchQuery("");
                setSelectedCategory("All");
                if (openFoodModalDirectly) {
                  onClose();
                }
              }}
              className="border-[#27272a] text-muted-content hover:text-white"
            >
              Cancel
            </Button>
            <Button
              onClick={handleAddFoodItems}
              disabled={actionLoading || Object.values(selectedFoodItems).every((qty) => qty === 0) || (booking?.shared_play_enabled && !foodParticipantId)}
              className="bg-primary hover:bg-primary-hover text-black font-black uppercase"
            >
              {actionLoading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
              Add Items
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Add Accessories Modal */}
      <Dialog open={addAccessoryModalOpen} onOpenChange={(val) => {
        setAddAccessoryModalOpen(val);
        if (!val) {
          setSelectedAccessories({});
          setAccessoryParticipantId("");
          setAccessorySearchQuery("");
          setSelectedAccessoryCategory("All");
          if (openAccessoryModalDirectly) {
            onClose();
          }
        }
      }}>
        <DialogContent className="bg-[var(--surface)] border-[#27272a] text-white max-w-2xl max-h-[90vh] p-0 overflow-hidden flex flex-col">
          <DialogHeader className="p-6 pb-4 flex-shrink-0">
            <DialogTitle className="text-xl font-black uppercase tracking-tight flex items-center gap-2">
              <ShoppingBag className="h-5 w-5 text-violet-400" />
              Add Snooker Accessories
            </DialogTitle>
          </DialogHeader>

          {booking?.shared_play_enabled ? (
            <div className="px-6 pb-4">
              <Label className="mb-2 block text-xs font-bold uppercase text-secondary-content">
                Assign accessory to playing participant
              </Label>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Assign accessory to playing participant">
                {foodEligibleParticipants.map((participant: any) => {
                  const selected = accessoryParticipantId === participant.id;
                  const linkedCustomerLabel =
                    participant.customer?.name &&
                    participant.customer.name.trim().toLowerCase() !== participant.name.trim().toLowerCase()
                      ? ` (${participant.customer.name})`
                      : "";
                  return (
                    <button
                      key={participant.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setAccessoryParticipantId(participant.id)}
                      className={`rounded-md border px-3 py-2 text-sm font-bold transition-colors ${selected
                        ? "border-violet-400 bg-violet-500 text-white"
                        : "border-[#3f3f46] bg-[var(--background)] text-secondary-content hover:border-violet-400/50 hover:text-white"
                      }`}
                    >
                      {participant.name}{linkedCustomerLabel}
                    </button>
                  );
                })}
              </div>
              <p className="mt-1 text-[11px] text-secondary-content">
                {booking.status === "completed"
                  ? "The accessory cost will be added to this participant’s final bill."
                  : "The accessory cost will be added to this participant’s checkout."}
              </p>
            </div>
          ) : (
            <div className="px-6 pb-4 space-y-2">
              <Label htmlFor="accessory-player-name" className="block text-xs font-bold uppercase text-secondary-content">
                Player name in this booking
              </Label>
              <div className="flex flex-wrap gap-1.5">
                {[
                  booking?.customer_name,
                  ...(booking?.shared_play_participants || []).map((p: any) => p.name),
                ]
                  .filter((value, index, self) => Boolean(value) && self.indexOf(value) === index)
                  .map((name: string) => {
                    const selected = accessoryPlayerName.trim().toLowerCase() === name.trim().toLowerCase();
                    return (
                      <button
                        key={name}
                        type="button"
                        onClick={() => setAccessoryPlayerName(name)}
                        className={`rounded-md border px-2.5 py-1 text-xs font-bold transition-colors ${selected
                          ? "border-violet-400 bg-violet-500/20 text-violet-200"
                          : "border-[#3f3f46] bg-[var(--background)] text-secondary-content hover:border-violet-400/50 hover:text-white"
                        }`}
                      >
                        {name}
                      </button>
                    );
                  })}
              </div>
              <Input
                id="accessory-player-name"
                type="text"
                value={accessoryPlayerName}
                onChange={(e) => setAccessoryPlayerName(e.target.value)}
                placeholder="Enter playing person's name (optional)"
                maxLength={80}
                className="bg-[var(--background)] border-[#27272a] text-white placeholder:text-muted-content focus:border-violet-400/50"
              />
            </div>
          )}

          <div className="space-y-3 px-6 pb-4 border-b border-[#27272a] flex-shrink-0">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-content" />
              <Input
                type="text"
                placeholder="Search snooker accessories..."
                value={accessorySearchQuery}
                onChange={(e) => setAccessorySearchQuery(e.target.value)}
                className="pl-10 bg-[var(--background)] border-[#27272a] text-white placeholder:text-muted-content focus:border-violet-400/50"
              />
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <Filter className="h-4 w-4 text-muted-content" />
              {["All", ...accessoryCategoryList].map((category) => (
                <button
                  key={category}
                  type="button"
                  onClick={() => setSelectedAccessoryCategory(category)}
                  className={`px-3 py-1.5 text-xs font-bold rounded-md transition-all ${selectedAccessoryCategory === category
                    ? "bg-violet-500 text-white"
                    : "bg-[var(--background)] text-muted-content hover:text-white border border-[#27272a] hover:border-violet-400/30"
                  }`}
                >
                  {category}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-6">
            <div className="space-y-4 py-4">
              {accessoryCategoryList.map((category) => {
                const categoryItems = shopAccessories.filter((item) => {
                  const matchesCategory = selectedAccessoryCategory === "All" || item.category === selectedAccessoryCategory;
                  const matchesSearch = accessorySearchQuery === "" ||
                    item.name.toLowerCase().includes(accessorySearchQuery.toLowerCase());
                  return item.category === category && matchesCategory && matchesSearch;
                });

                if (categoryItems.length === 0) return null;

                return (
                  <div key={category} className="space-y-3">
                    <h4 className="text-label-enhanced border-b border-[#27272a] pb-2">
                      {category}
                    </h4>
                    <div className="grid gap-3">
                      {categoryItems.map((item) => {
                        const qty = selectedAccessories[item.id] || 0;
                        const stock = Number(item.stock_quantity || 0);
                        return (
                          <div key={item.id} className="flex items-center justify-between p-4 bg-[var(--background)] border border-[#27272a] rounded-xl hover:border-violet-400/30 transition-colors">
                            <div>
                              <p className="font-bold text-white text-base">{item.name}</p>
                              <p className="text-sm font-black text-violet-300 mt-0.5">₹{Number(item.price).toLocaleString("en-IN")}</p>
                              <p className={`text-xs mt-1 font-medium ${stock <= 0 ? "text-red-400" : stock <= 3 ? "text-amber-400" : "text-secondary-content"}`}>
                                {stock <= 0 ? "Out of stock" : `${stock} in stock`}
                              </p>
                            </div>
                            <div className="flex items-center gap-2">
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={qty <= 0}
                                onClick={() => {
                                  const nextQty = Math.max(0, qty - 1);
                                  const next = { ...selectedAccessories };
                                  if (nextQty === 0) delete next[item.id];
                                  else next[item.id] = nextQty;
                                  setSelectedAccessories(next);
                                }}
                                className="h-10 w-10 p-0 border-[#27272a]"
                              >
                                <Minus className="h-4 w-4" />
                              </Button>
                              <span className="w-8 text-center font-black text-white">{qty}</span>
                              <Button
                                type="button"
                                size="sm"
                                disabled={qty >= stock}
                                onClick={() => setSelectedAccessories({ ...selectedAccessories, [item.id]: qty + 1 })}
                                className="h-10 w-10 p-0 bg-violet-500 hover:bg-violet-400 text-white"
                              >
                                <Plus className="h-4 w-4" />
                              </Button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}

              {shopAccessories.length === 0 && (
                <p className="text-center text-muted-content py-8">No snooker accessories available</p>
              )}

              {shopAccessories.length > 0 &&
                !accessoryCategoryList.some((category) =>
                  shopAccessories.some((item) => {
                    const matchesCategory = selectedAccessoryCategory === "All" || item.category === selectedAccessoryCategory;
                    const matchesSearch = accessorySearchQuery === "" ||
                      item.name.toLowerCase().includes(accessorySearchQuery.toLowerCase());
                    return item.category === category && matchesCategory && matchesSearch;
                  })
                ) && (
                  <p className="text-center text-muted-content py-8">
                    No accessories match your search or filter criteria
                  </p>
                )}
            </div>
          </div>

          <div className="flex justify-end gap-2 px-6 py-4 border-t border-[#27272a] flex-shrink-0">
            <Button
              variant="ghost"
              onClick={() => {
                setAddAccessoryModalOpen(false);
                setSelectedAccessories({});
                setAccessoryParticipantId("");
                setAccessoryPlayerName("");
                setAccessorySearchQuery("");
                setSelectedAccessoryCategory("All");
                if (openAccessoryModalDirectly) {
                  onClose();
                }
              }}
              className="border-[#27272a] text-muted-content hover:text-white"
            >
              Cancel
            </Button>
            <Button
              onClick={handleAddAccessoryItems}
              disabled={actionLoading || Object.values(selectedAccessories).every((qty) => qty === 0) || (booking?.shared_play_enabled && !accessoryParticipantId)}
              className="bg-violet-500 hover:bg-violet-400 text-white font-black uppercase"
            >
              {actionLoading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
              Add Accessories
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <AlertDialog open={deleteBookingOpen} onOpenChange={(open) => !deletingBooking && setDeleteBookingOpen(open)}>
        <AlertDialogContent className="border-[#27272a] bg-[var(--surface)] text-white">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-xl font-bold">Delete booking permanently?</AlertDialogTitle>
            <AlertDialogDescription className="text-muted-content">
              Booking {booking?.booking_number} and its booking details will be permanently deleted. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deletingBooking} className="border-zinc-700 bg-[#27272a] text-white hover:bg-zinc-800">
              Keep booking
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault();
                void handleDeleteBooking();
              }}
              disabled={deletingBooking}
              className="inline-flex items-center justify-center gap-2 whitespace-nowrap bg-red-600 font-semibold text-white hover:bg-red-700"
            >
              {deletingBooking && <Loader2 className="h-4 w-4 animate-spin" />}
              Delete Booking
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Remove Accessory Item Confirmation Dialog */}
      <AlertDialog
        open={!!accessoryItemToRemove}
        onOpenChange={(open) => !open && setAccessoryItemToRemove(null)}
      >
        <AlertDialogContent className="bg-[var(--surface)] border-[#27272a] text-white">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-xl font-bold">Remove Accessory Item?</AlertDialogTitle>
            <AlertDialogDescription className="text-muted-content">
              <span className="text-violet-300 font-bold">
                {accessoryItemToRemove?.quantity} × {accessoryItemToRemove?.item_name}
              </span>{" "}
              (₹{Number(accessoryItemToRemove?.line_total || 0).toLocaleString("en-IN")}) will be taken
              off this booking, the amount deducted from the bill and the stock returned to the
              shop. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="bg-[#27272a] text-white border-zinc-700 hover:bg-zinc-800">
              Keep Item
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault();
                handleRemoveAccessoryItem();
              }}
              disabled={removingAccessoryItem}
              className="bg-red-600 hover:bg-red-700 text-white font-semibold"
            >
              {removingAccessoryItem ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
              Remove Item
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Remove Food Item Confirmation Dialog */}
      <AlertDialog
        open={!!foodItemToRemove}
        onOpenChange={(open) => !open && setFoodItemToRemove(null)}
      >
        <AlertDialogContent className="bg-[var(--surface)] border-[#27272a] text-white">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-xl font-bold">Remove Food Item?</AlertDialogTitle>
            <AlertDialogDescription className="text-muted-content">
              <span className="text-primary font-bold">
                {foodItemToRemove?.quantity} × {foodItemToRemove?.item_name}
              </span>{" "}
              (₹{Number(foodItemToRemove?.line_total || 0).toLocaleString('en-IN')}) will be taken
              off this booking, the amount deducted from the bill and the stock returned to the
              menu. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="bg-[#27272a] text-white border-zinc-700 hover:bg-zinc-800">
              Keep Item
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                // Keep the dialog up while the request is in flight
                event.preventDefault();
                handleRemoveFoodItem();
              }}
              disabled={removingFoodItem}
              className="bg-red-600 hover:bg-red-700 text-white font-semibold"
            >
              {removingFoodItem ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
              Remove Item
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <CheckOutSessionDialog
        open={checkOutOpen}
        mode={checkOutMode}
        fixedBooking={isFixedOnline}
        onOpenChange={setCheckOutOpen}
        loading={actionLoading}
        target={
          booking
            ? {
                id: booking.id,
                booking_number: booking.booking_number,
                customer_name: booking.customer_name,
                checked_in_at: booking.checked_in_at,
                completed_at: booking.completed_at,
                bookedEndAt: bookedSlotEndAt(booking.booking_device_slots?.[0]),
                deviceLabel: booking.walk_in_device_type_name || booking.booking_device_slots?.[0]?.device_station_number,
                estimateBooking: booking,
              }
            : null
        }
        onConfirm={confirmSessionCheckOut}
      />

      <Dialog open={sitInDialogOpen} onOpenChange={setSitInDialogOpen}>
        <DialogContent className="max-w-sm border-[#27272a] bg-[var(--surface)] text-white">
          <DialogHeader>
            <DialogTitle className="text-lg font-black uppercase">Sit-in time</DialogTitle>
            <DialogDescription className="text-secondary-content">
              Set when the selected participant{selectedParticipants.length === 1 ? " sat in" : "s sat in"}. The current time is filled in; adjust it if you are recording an earlier start.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-2">
              <Label htmlFor="shared-play-sit-in-date" className="text-xs font-bold uppercase text-secondary-content">Date</Label>
              <Input
                id="shared-play-sit-in-date"
                name="shared-play-sit-in-date"
                type="date"
                min={arenaDateOffset(-1, sharedPlayNow)}
                max={arenaDate(sharedPlayNow)}
                value={sitInDateDraft}
                onChange={(event) => setSitInDateDraft(event.target.value)}
                className="border-[#3f3f46] bg-[var(--background)] text-white [color-scheme:dark]"
              />
              <p className="text-xs text-secondary-content">Choose today or yesterday.</p>
            </div>
            <div className="space-y-2">
              <Label className="text-xs font-bold uppercase text-secondary-content">Time</Label>
              <TimeOfDayField
                name="shared-play-sit-in-time"
                label="Sit-in time"
                defaultValue={sitInClockDraft}
                onChange={setSitInClockDraft}
              />
            </div>
          </div>
          <DialogFooter className="flex-row gap-2">
            <Button type="button" variant="ghost" onClick={() => setSitInDialogOpen(false)} disabled={savingSharedPlay}>
              Cancel
            </Button>
            <Button type="button" onClick={confirmSitIn} disabled={savingSharedPlay || !sitInDateDraft || !sitInClockDraft} className="bg-emerald-600 text-white hover:bg-emerald-500">
              {savingSharedPlay ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Play className="mr-2 h-4 w-4" />}
              Start timer
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={sitOutDialogOpen} onOpenChange={setSitOutDialogOpen}>
        <DialogContent className="max-w-sm border-[#27272a] bg-[var(--surface)] text-white">
          <DialogHeader>
            <DialogTitle className="text-lg font-black uppercase">End frame · Sit out all</DialogTitle>
            <DialogDescription className="text-secondary-content">
              Set when all currently playing participants finished this frame. The timers end immediately using the selected time.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-2">
              <Label htmlFor="shared-play-sit-out-date" className="text-xs font-bold uppercase text-secondary-content">Date</Label>
              <Input
                id="shared-play-sit-out-date"
                name="shared-play-sit-out-date"
                type="date"
                value={sitOutDateDraft}
                onChange={(event) => setSitOutDateDraft(event.target.value)}
                className="border-[#3f3f46] bg-[var(--background)] text-white [color-scheme:dark]"
              />
              <p className="text-xs text-secondary-content">This records the selected time as the end of the current frame.</p>
            </div>
            <div className="space-y-2">
              <Label className="text-xs font-bold uppercase text-secondary-content">Time</Label>
              <TimeOfDayField
                name="shared-play-sit-out-time"
                label="Sit-out time"
                defaultValue={sitOutClockDraft}
                onChange={setSitOutClockDraft}
              />
            </div>
          </div>
          <DialogFooter className="flex-row gap-2">
            <Button type="button" variant="ghost" onClick={() => setSitOutDialogOpen(false)} disabled={savingSharedPlay}>
              Cancel
            </Button>
            <Button type="button" onClick={confirmSitOutAll} disabled={savingSharedPlay || !sitOutDateDraft || !sitOutClockDraft} className="border-zinc-700 text-white" variant="outline">
              {savingSharedPlay ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Pause className="mr-2 h-4 w-4" />}
              End frame for everyone
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={checkoutAllOpen} onOpenChange={(open) => !open && setCheckoutAllOpen(false)}>
        <DialogContent className="flex max-h-[90dvh] w-[calc(100%-2rem)] max-w-2xl flex-col overflow-hidden border-[#27272a] bg-[var(--surface)] text-white">
          <DialogHeader>
            <DialogTitle className="text-lg font-black uppercase">Checkout All Participants</DialogTitle>
            <DialogDescription className="text-secondary-content">
              {isFinalizedSharedPlayBilling
                ? "Review each participant’s final balance and mark each person paid individually."
                : "Review each person’s play charge and assigned food together. The server settles everyone at the same checkout time."}
            </DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
          {isFinalizedSharedPlayBilling && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
              <p className="text-xs text-secondary-content">Recalculate unpaid balances from the saved play frame results.</p>
              <Button type="button" variant="outline" size="sm" onClick={() => void handleRefreshFinalSharedCharges()} disabled={refreshingFinalSharedCharges || participantCheckoutLoading} className="shrink-0 border-amber-500/50 text-amber-300 hover:bg-amber-500/10 hover:text-amber-200">
                {refreshingFinalSharedCharges && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Refresh unpaid charges
              </Button>
            </div>
          )}
          {!isFinalizedSharedPlayBilling && <div className="rounded-lg border border-primary/30 bg-[var(--background)] p-4">
            <Label htmlFor="shared-checkout-discount" className="mb-2 block text-xs font-bold uppercase text-secondary-content">Group discount</Label>
            <div className="flex gap-2">
              <input id="shared-checkout-discount" type="number" min="0" max={checkoutAllDiscountKind === "percentage" ? "100" : undefined} step="0.01" value={checkoutAllDiscountValue} onChange={(event) => setCheckoutAllDiscountValue(event.target.value)} className="h-10 min-w-0 flex-1 rounded-md border border-[#3f3f46] bg-[var(--surface)] px-3 text-sm text-white" placeholder="Enter discount" />
              <Button type="button" variant="outline" disabled={participantCheckoutLoading} onClick={() => setCheckoutAllDiscountKind(checkoutAllDiscountKind === "value" ? "percentage" : "value")} className="h-10 border-zinc-700 text-white whitespace-nowrap">{checkoutAllDiscountKind === "value" ? "₹ Value" : "% Percent"}</Button>
            </div>
            <p className="mt-2 text-xs text-secondary-content">{checkoutAllDiscountAmount > 0 && checkoutAllDiscountValid ? `Discount applied across participants: ₹${checkoutAllDiscountAmount.toFixed(2)}` : checkoutAllDiscountKind === "percentage" ? "Enter a percentage from 0 to 100." : "Discount is shared proportionally across play and assigned food."}</p>
            {!checkoutAllDiscountValid && <p className="mt-1 text-xs text-red-400">Discount cannot exceed the group bill of ₹{checkoutAllGrossTotal.toFixed(2)}.</p>}
          </div>}
          {!isFinalizedSharedPlayBilling && checkoutAllPrepaidAvailable > 0 && checkoutAllDiscountedQuotes.length > 0 && (
            <div className="space-y-2 rounded-lg border border-sky-500/30 bg-sky-500/5 p-4">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-xs font-bold uppercase text-sky-200">
                    Online payment credit · ₹{checkoutAllPrepaidAvailable.toFixed(2)}
                  </p>
                  <p className="text-xs text-secondary-content">
                    Defaults to booking owner. Any unused remainder credits to the owner&apos;s wallet.
                  </p>
                </div>
                <div className="w-full sm:w-56">
                  <Select
                    value={checkoutAllOnlineCreditParticipantId || ""}
                    disabled={participantCheckoutLoading}
                    onValueChange={(value) => setCheckoutAllOnlineCreditParticipantId(value || null)}
                  >
                    <SelectTrigger className="h-9 border-sky-500/30 bg-[var(--surface)] text-xs text-white">
                      <SelectValue placeholder="Choose participant" />
                    </SelectTrigger>
                    <SelectContent>
                      {checkoutAllDiscountedQuotes.map((quote: any) => (
                        <SelectItem key={quote.participantId} value={quote.participantId}>
                          {quote.participantName}
                          {quote.participantId === checkoutAllQuotes[0]?.ownerParticipantId ? " (Owner)" : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              {checkoutAllPrepaidAllocation.surplusToOwnerWallet > 0 && (
                <p className="text-xs text-emerald-300">
                  Surplus ₹{checkoutAllPrepaidAllocation.surplusToOwnerWallet.toFixed(2)} will be credited to owner&apos;s wallet · &ldquo;{checkoutAllSurplusNote}&rdquo;
                </p>
              )}
            </div>
          )}
          <div className="space-y-3">
            {isFinalizedSharedPlayBilling && checkoutAllQuotes.length === 0 && (
              <p className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm font-semibold text-emerald-300">
                All participants are paid or have no balance due.
              </p>
            )}
            {checkoutAllDiscountedQuotes.map((quote: any) => {
              const prepaid = computeSharedPlayPrepaidAllocation({
                prepaidAvailable: checkoutAllPrepaidAvailable,
                participantDue: Number(quote.totalAmount || 0),
                applyToParticipant:
                  !isFinalizedSharedPlayBilling &&
                  checkoutAllPrepaidAvailable > 0 &&
                  quote.participantId === checkoutAllOnlineCreditParticipantId,
              });
              const useWallet = checkoutAllWalletIds.includes(quote.participantId);
              const walletUsed = useWallet ? Math.min(prepaid.remainingParticipantDue, Number(quote.walletBalance)) : 0;
              const remaining = Math.max(0, roundToTwo(prepaid.remainingParticipantDue - walletUsed));
              return (
                <div key={quote.participantId} className="rounded-lg border border-[#27272a] bg-[var(--background)] p-4">
                  <div className="mb-3 flex items-start justify-between gap-3">
                    <div>
                      <p className="font-bold text-white">{quote.participantName}</p>
                      {quote.customerName && (
                        <p className="mt-0.5 text-xs font-semibold text-emerald-300">
                          Customer: {quote.customerName}
                          {quote.customerPhone ? ` · ${quote.customerPhone}` : ""}
                        </p>
                      )}
                      <p className="mt-1 text-xs text-secondary-content">Play charge · {quote.playedMinutes} min: ₹{Number(quote.deviceAmount).toFixed(2)}</p>
                      {isFinalizedSharedPlayBilling && <p className="mt-1 text-xs text-secondary-content">Already paid ₹{Number(quote.paidAmount || 0).toFixed(2)} · Due ₹{Number(quote.totalAmount).toFixed(2)}</p>}
                    </div>
                    <span className="shrink-0 text-sm font-black text-primary">₹{Number(quote.totalAmount).toFixed(2)}</span>
                  </div>
                  {quote.manualDiscount > 0 && <div className="mb-2 flex justify-between text-xs text-green-300"><span>Discount</span><span>−₹{Number(quote.manualDiscount).toFixed(2)}</span></div>}
                  {prepaid.applied > 0 && <div className="mb-2 flex justify-between text-xs text-sky-300"><span>Online payment credit</span><span>−₹{prepaid.applied.toFixed(2)}</span></div>}
                  <div className="flex justify-between text-xs text-secondary-content">
                    <span>Assigned food</span><span>₹{Number(quote.foodAmount).toFixed(2)}</span>
                  </div>
                  {quote.foodItems.map((item: any) => (
                    <div key={item.id} className="mt-1 flex justify-between gap-3 text-xs text-secondary-content">
                      <span>{item.quantity} × {item.item_name}</span>
                      <span>₹{Number(item.line_total).toFixed(2)}</span>
                    </div>
                  ))}
                  {Number(quote.accessoriesAmount || 0) > 0 && (
                    <>
                      <div className="mt-2 flex justify-between text-xs text-secondary-content">
                        <span>Assigned accessories</span><span>₹{Number(quote.accessoriesAmount).toFixed(2)}</span>
                      </div>
                      {(quote.accessoryItems || []).map((item: any) => (
                        <div key={item.id} className="mt-1 flex justify-between gap-3 text-xs text-secondary-content">
                          <span>{item.quantity} × {item.item_name}</span>
                          <span>₹{Number(item.line_total).toFixed(2)}</span>
                        </div>
                      ))}
                    </>
                  )}
                  {isFinalizedSharedPlayBilling && !quote.customerId && (
                    <ParticipantCustomerLinkControl
                      participantName={quote.participantName}
                      customers={sharedPlayCustomers}
                      excludedCustomerIds={(booking?.shared_play_participants || [])
                        .filter((row: SharedPlayParticipant) => row.id !== quote.participantId && Boolean(row.customer_id))
                        .map((row: SharedPlayParticipant) => row.customer_id as string)}
                      selectedCustomerId={participantCustomerDrafts[quote.participantId] || ""}
                      onSelectCustomerId={(customerId) =>
                        setParticipantCustomerDrafts((current) => ({
                          ...current,
                          [quote.participantId]: customerId,
                        }))
                      }
                      onLink={() => void handleLinkParticipantCustomer(quote.participantId, quote.participantName)}
                      loadingCustomers={loadingSharedPlayCustomers}
                      isLinking={linkingParticipantCustomer === quote.participantId}
                      className="mt-3 flex w-full flex-wrap items-center gap-2 border-t border-[#27272a] pt-3"
                    />
                  )}
                  <div className="mt-3 flex items-center gap-2 border-t border-[#27272a] pt-3">
                    <div role="group" aria-label={`Payment method for ${quote.participantName}`} className="flex min-w-0 flex-1 gap-1">
                      {(["cash", "upi", "card"] as const).map((method) => {
                        const selected = checkoutAllPaymentMethods[quote.participantId] === method;
                        return (
                          <Button
                            key={method}
                            type="button"
                            variant={selected ? "default" : "outline"}
                            disabled={participantCheckoutLoading || remaining <= 0}
                            aria-pressed={selected}
                            onClick={() => setCheckoutAllPaymentMethods((current) => ({
                              ...current,
                              [quote.participantId]: method,
                            }))}
                            className={`h-9 flex-1 px-2 text-xs uppercase ${selected
                              ? "border-2 border-primary text-black hover:glow-primary-hover"
                              : "border-zinc-700 text-secondary-content hover:bg-zinc-800 hover:text-white"}`}
                          >
                            {method}
                          </Button>
                        );
                      })}
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={participantCheckoutLoading || (remaining > 0 && !checkoutAllPaymentMethods[quote.participantId])}
                      onClick={() => void handleMarkCheckoutAllParticipantPaid(quote)}
                      aria-label={`Mark ${quote.participantName} as paid`}
                      className="h-9 shrink-0 border-emerald-700 px-3 text-emerald-300 hover:bg-emerald-950"
                    >
                      {participantCheckoutLoading
                        ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
                        : <CheckCircle2 className="mr-1 h-3.5 w-3.5" />}
                      Mark paid
                    </Button>
                  </div>
                  {walletEnabled && !isFinalizedSharedPlayBilling && <label className="mt-3 flex w-full min-w-0 cursor-pointer flex-wrap items-start gap-x-2 gap-y-1 border-t border-[#27272a] pt-3">
                    <input
                      type="checkbox"
                      checked={useWallet}
                      disabled={!quote.customerId || Number(quote.walletBalance) <= 0 || participantCheckoutLoading}
                      onChange={(event) => {
                        const nextWalletIds = event.target.checked
                          ? [...checkoutAllWalletIds, quote.participantId]
                          : checkoutAllWalletIds.filter((id) => id !== quote.participantId);
                        setCheckoutAllWalletIds(nextWalletIds);
                      }}
                      className="mt-0.5 h-4 w-4 shrink-0 accent-emerald-500"
                    />
                    <span className="min-w-0 flex-1 break-words text-xs text-secondary-content">
                      Use {quote.participantName}’s wallet · available ₹{Number(quote.walletBalance).toFixed(2)}
                      <span className="ml-2 font-semibold text-white">Due after credit/wallet ₹{remaining.toFixed(2)}</span>
                    </span>
                  </label>}
                </div>
              );
            })}
          </div>

          {!isFinalizedSharedPlayBilling && (() => {
            const total = checkoutAllDiscountedQuotes.reduce((sum, quote) => sum + Number(quote.totalAmount || 0), 0);
            const prepaidTotal = checkoutAllPrepaidAllocation.applied;
            const surplusToWallet = checkoutAllPrepaidAllocation.surplusToOwnerWallet;
            const walletTotal = checkoutAllDiscountedQuotes.reduce((sum, quote) => {
              const prepaid = computeSharedPlayPrepaidAllocation({
                prepaidAvailable: checkoutAllPrepaidAvailable,
                participantDue: Number(quote.totalAmount || 0),
                applyToParticipant: checkoutAllPrepaidAvailable > 0 && quote.participantId === checkoutAllOnlineCreditParticipantId,
              });
              return checkoutAllWalletIds.includes(quote.participantId)
                ? sum + Math.min(prepaid.remainingParticipantDue, Number(quote.walletBalance || 0))
                : sum;
            }, 0);
            const remaining = checkoutAllRemaining;
            return (
              <div className="space-y-3 rounded-lg border border-primary/30 bg-[var(--background)] p-4">
                <div className="flex justify-between text-xs text-secondary-content">
                  <span>Subtotal for everyone</span><span>₹{checkoutAllGrossTotal.toFixed(2)}</span>
                </div>
                {checkoutAllDiscountAmount > 0 && checkoutAllDiscountValid && <div className="flex justify-between text-xs text-green-300"><span>Manual discount</span><span>−₹{checkoutAllDiscountAmount.toFixed(2)}</span></div>}
                <div className="flex justify-between border-t border-[#27272a] pt-3 text-base font-black">
                  <span>Total after discount</span><span className="text-primary">₹{total.toFixed(2)}</span>
                </div>
                {prepaidTotal > 0 && <div className="flex justify-between text-xs text-sky-300"><span>Online payment credit</span><span>−₹{prepaidTotal.toFixed(2)}</span></div>}
                {surplusToWallet > 0 && <div className="flex justify-between text-xs text-emerald-300"><span>Remaining to owner wallet</span><span>₹{surplusToWallet.toFixed(2)}</span></div>}
                {walletTotal > 0 && <div className="flex justify-between text-xs text-emerald-300"><span>Wallet credits</span><span>−₹{walletTotal.toFixed(2)}</span></div>}
                <div className="flex justify-between border-t border-[#27272a] pt-3 text-sm font-bold">
                  <span>Collect now</span><span>₹{remaining.toFixed(2)}</span>
                </div>
                {remaining > 0 && (
                  <div>
                    <p className="mb-2 text-xs font-bold uppercase text-secondary-content">Split everyone&apos;s remaining amount</p>
                    <div className="grid grid-cols-2 gap-3">
                      <div><Label htmlFor="checkout-all-cash" className="mb-1 block text-xs text-secondary-content">Cash (INR)</Label><input id="checkout-all-cash" type="number" min="0" step="0.01" disabled={participantCheckoutLoading} value={checkoutAllCashAmount} onChange={(event) => setCheckoutAllCashAmount(event.target.value)} className="h-10 w-full rounded-md border border-[#3f3f46] bg-[var(--surface)] px-3 text-sm text-white" /></div>
                      <div><Label htmlFor="checkout-all-upi" className="mb-1 block text-xs text-secondary-content">UPI (INR)</Label><input id="checkout-all-upi" type="number" min="0" step="0.01" disabled={participantCheckoutLoading} value={checkoutAllUpiAmount} onChange={(event) => setCheckoutAllUpiAmount(event.target.value)} className="h-10 w-full rounded-md border border-[#3f3f46] bg-[var(--surface)] px-3 text-sm text-white" /></div>
                      <div><Label htmlFor="checkout-all-card" className="mb-1 block text-xs text-secondary-content">Card (INR)</Label><input id="checkout-all-card" type="number" min="0" step="0.01" disabled={participantCheckoutLoading} value={checkoutAllCardAmount} onChange={(event) => setCheckoutAllCardAmount(event.target.value)} className="h-10 w-full rounded-md border border-[#3f3f46] bg-[var(--surface)] px-3 text-sm text-white" /></div>
                    </div>
                    <p className="mt-2 text-xs text-secondary-content">Entered INR {checkoutAllSplitTotal.toFixed(2)} of INR {remaining.toFixed(2)}{!checkoutAllSplitValid && "; amounts must match"}</p>
                  </div>
                )}
              </div>
            );
          })()}
          </div>

          <div className="flex shrink-0 flex-col-reverse justify-end gap-2 border-t border-[#27272a] pt-3 sm:flex-row">
            <Button variant="ghost" disabled={participantCheckoutLoading} onClick={() => setCheckoutAllOpen(false)}>
              {isFinalizedSharedPlayBilling ? "Close" : "Cancel"}
            </Button>
            {!isFinalizedSharedPlayBilling && (
              <Button disabled={participantCheckoutLoading || checkoutAllQuotes.length === 0 || !checkoutAllSplitValid} onClick={() => void handleConfirmCheckoutAll()} className="bg-primary font-black text-black hover:bg-primary-hover">
                {participantCheckoutLoading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <LogOut className="mr-2 h-4 w-4" />}
                Checkout everyone
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={!!participantCheckoutQuote} onOpenChange={(open) => !open && setParticipantCheckoutQuote(null)}>
        <DialogContent className="max-w-md border-[#27272a] bg-[var(--surface)] text-white">
          <DialogHeader>
            <DialogTitle className="text-lg font-black uppercase">Check out {participantCheckoutQuote?.participantName}</DialogTitle>
          </DialogHeader>
          {participantCheckoutQuote && (
            <div className="space-y-4">
              <div className="rounded-lg border border-[#27272a] bg-[var(--background)] p-4 text-sm">
                <div className="flex justify-between"><span className="text-secondary-content">Play charge ({participantCheckoutQuote.playedMinutes} min)</span><span>₹{Number(participantCheckoutQuote.deviceAmount).toFixed(2)}</span></div>
                <div className="mt-2 flex justify-between"><span className="text-secondary-content">Assigned food</span><span>₹{Number(participantCheckoutQuote.foodAmount).toFixed(2)}</span></div>
                {participantCheckoutQuote.foodItems.map((item: any) => (
                  <p key={item.id} className="mt-1 text-xs text-secondary-content">{item.quantity} × {item.item_name}</p>
                ))}
                {Number(participantCheckoutQuote.accessoriesAmount || 0) > 0 && (
                  <>
                    <div className="mt-2 flex justify-between"><span className="text-secondary-content">Assigned accessories</span><span>₹{Number(participantCheckoutQuote.accessoriesAmount).toFixed(2)}</span></div>
                    {(participantCheckoutQuote.accessoryItems || []).map((item: any) => (
                      <p key={item.id} className="mt-1 text-xs text-secondary-content">{item.quantity} × {item.item_name}</p>
                    ))}
                  </>
                )}
                <div className="mt-3 flex justify-between border-t border-[#27272a] pt-3 font-black">
                  <span>Total due</span><span className="text-primary">₹{participantDiscountedTotal.toFixed(2)}</span>
                </div>
                {participantDiscountAmount > 0 && participantDiscountValid && <div className="mt-2 flex justify-between text-xs text-green-300"><span>Manual discount</span><span>−₹{participantDiscountAmount.toFixed(2)}</span></div>}
                {participantPrepaidApplied > 0 && <div className="mt-2 flex justify-between text-xs text-sky-300"><span>Online payment credit</span><span>−₹{participantPrepaidApplied.toFixed(2)}</span></div>}
                {participantPrepaidAllocation.surplusToOwnerWallet > 0 && <div className="mt-1 flex justify-between text-xs text-emerald-300"><span>Surplus to owner wallet</span><span>₹{participantPrepaidAllocation.surplusToOwnerWallet.toFixed(2)}</span></div>}
                <div className="mt-2 flex justify-between text-xs text-secondary-content"><span>Payment now</span><span>₹{participantPaymentAmount.toFixed(2)}</span></div>
                <div className="mt-1 flex justify-between text-xs font-bold text-amber-300"><span>Remaining after payment</span><span>₹{participantBalanceAfterPayment.toFixed(2)}</span></div>
              </div>

              {participantPrepaidAvailable > 0 && (
                <label className="flex w-full min-w-0 cursor-pointer items-start gap-3 rounded-lg border border-sky-500/30 bg-sky-500/5 p-3">
                  <input
                    type="checkbox"
                    checked={isCurrentParticipantOnlineCreditTarget}
                    onChange={(event) => {
                      if (event.target.checked) {
                        setParticipantOnlineCreditTargetId(participantCheckoutQuote.participantId);
                      } else {
                        const fallback =
                          participantCheckoutQuote.ownerParticipantId &&
                          participantCheckoutQuote.ownerParticipantId !== participantCheckoutQuote.participantId
                            ? participantCheckoutQuote.ownerParticipantId
                            : null;
                        setParticipantOnlineCreditTargetId(fallback);
                      }
                    }}
                    className="mt-1 h-4 w-4 shrink-0 accent-sky-400"
                  />
                  <span className="min-w-0 flex-1 break-words">
                    <span className="block text-sm font-bold text-sky-200">
                      Apply online payment credit (₹{participantPrepaidAvailable.toFixed(2)} available)
                    </span>
                    <span className="block text-xs text-secondary-content">
                      {isCurrentParticipantOnlineCreditTarget
                        ? participantPrepaidAllocation.surplusToOwnerWallet > 0
                          ? `Covers ₹${participantPrepaidApplied.toFixed(2)}. Remaining ₹${participantPrepaidAllocation.surplusToOwnerWallet.toFixed(2)} goes to booking owner's wallet (“${participantSurplusNote}”).`
                          : `Covers ₹${participantPrepaidApplied.toFixed(2)} from the pre-paid booking amount.`
                        : participantCheckoutQuote.ownerParticipantId &&
                            participantCheckoutQuote.ownerParticipantId !== participantCheckoutQuote.participantId
                          ? "Reserved for booking owner by default. Check to apply to this player instead."
                          : "Unchecked: leaves pre-paid credit for checkout all or another player."}
                    </span>
                  </span>
                </label>
              )}

              <div className="rounded-lg border border-[#27272a] p-3">
                <Label htmlFor="participant-checkout-discount" className="mb-2 block text-xs font-bold uppercase text-secondary-content">Discount</Label>
                <div className="flex gap-2">
                  <input id="participant-checkout-discount" type="number" min="0" max={participantDiscountKind === "percentage" ? "100" : undefined} step="0.01" value={participantDiscountValue} onChange={(event) => setParticipantDiscountValue(event.target.value)} className="h-10 min-w-0 flex-1 rounded-md border border-[#3f3f46] bg-[var(--background)] px-3 text-sm text-white" placeholder="Enter discount" />
                  <Button type="button" variant="outline" disabled={participantCheckoutLoading} onClick={() => setParticipantDiscountKind(participantDiscountKind === "value" ? "percentage" : "value")} className="h-10 border-zinc-700 text-white whitespace-nowrap">{participantDiscountKind === "value" ? "₹ Value" : "% Percent"}</Button>
                </div>
                {!participantDiscountValid && <p className="mt-2 text-xs text-red-400">Discount cannot exceed this participant&apos;s bill of ₹{participantRawTotal.toFixed(2)}.</p>}
              </div>

              {walletEnabled && (
              <label className="flex w-full min-w-0 cursor-pointer items-start gap-3 rounded-lg border border-[#27272a] p-3">
                <input
                  type="checkbox"
                  checked={participantCheckoutUseWallet}
                  disabled={!participantCheckoutQuote.customerId || participantCheckoutQuote.walletBalance <= 0}
                  onChange={(event) => {
                    setParticipantCheckoutUseWallet(event.target.checked);
                  }}
                  className="mt-1 h-4 w-4 shrink-0 accent-emerald-500"
                />
                <span className="min-w-0 flex-1 break-words">
                  <span className="block text-sm font-bold">Use wallet credits</span>
                  <span className="text-xs text-secondary-content">
                    {participantCheckoutQuote.customerId
                      ? `Available ₹${Number(participantCheckoutQuote.walletBalance).toFixed(2)}`
                      : "Link this participant to a customer account to use wallet credits."}
                  </span>
                </span>
              </label>
              )}

              {participantExternalDue > 0 && (
                <div className="space-y-3 rounded-lg border border-[#27272a] p-3">
                  <p className="text-xs font-bold uppercase text-secondary-content">Split remaining payment</p>
                  <div className="grid grid-cols-2 gap-3">
                    <div><Label htmlFor="participant-cash-amount" className="mb-1 block text-xs text-secondary-content">Cash (INR)</Label><input id="participant-cash-amount" type="number" min="0" step="0.01" value={participantCheckoutCashAmount} onChange={(event) => setParticipantCheckoutCashAmount(event.target.value)} className="h-10 w-full rounded-md border border-[#3f3f46] bg-[var(--background)] px-3 text-sm text-white" /></div>
                    <div><Label htmlFor="participant-upi-amount" className="mb-1 block text-xs text-secondary-content">UPI (INR)</Label><input id="participant-upi-amount" type="number" min="0" step="0.01" value={participantCheckoutUpiAmount} onChange={(event) => setParticipantCheckoutUpiAmount(event.target.value)} className="h-10 w-full rounded-md border border-[#3f3f46] bg-[var(--background)] px-3 text-sm text-white" /></div>
                    <div><Label htmlFor="participant-card-amount" className="mb-1 block text-xs text-secondary-content">Card (INR)</Label><input id="participant-card-amount" type="number" min="0" step="0.01" value={participantCheckoutCardAmount} onChange={(event) => setParticipantCheckoutCardAmount(event.target.value)} className="h-10 w-full rounded-md border border-[#3f3f46] bg-[var(--background)] px-3 text-sm text-white" /></div>
                  </div>
                  <p className="text-xs text-secondary-content">Up to INR {participantExternalDue.toFixed(2)} can be collected now; entered INR {participantSplitTotal.toFixed(2)}{!participantSplitValid && "; enter a positive amount no greater than the balance"}</p>
                </div>
              )}

              <div className="flex justify-end gap-2">
                <Button variant="ghost" disabled={participantCheckoutLoading} onClick={() => setParticipantCheckoutQuote(null)}>Cancel</Button>
                <Button disabled={participantCheckoutLoading || !participantSplitValid} onClick={() => void handleConfirmParticipantCheckout()} className="bg-primary font-black text-black hover:bg-primary-hover">
                  {participantCheckoutLoading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <LogOut className="mr-2 h-4 w-4" />}
                  {participantBalanceAfterPayment < 0.01 ? "Mark as Paid" : "Record Partial Payment"}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!frameResultSession} onOpenChange={(open) => { if (!open && !savingFrameResult) setFrameResultSession(null); }}>
        <DialogContent className="max-h-[85vh] max-w-lg overflow-y-auto border-[#3f3f46] bg-[var(--background)] p-5 text-white sm:p-6">
          <DialogHeader>
            <DialogTitle className="text-xl font-black">Select frame winners</DialogTitle>
            <DialogDescription className="text-secondary-content">
              Select the winner(s). The remaining players share this frame&apos;s charge.
            </DialogDescription>
          </DialogHeader>
          {frameResultSession && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3 rounded-xl border border-[#303136] bg-[var(--surface)] p-3.5">
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-secondary-content">Frame time</p>
                  <p className="mt-1 text-sm font-semibold text-white">
                    {formatClockTime12h(frameResultSession.startedAt)} – {formatClockTime12h(frameResultSession.endedAt)}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-secondary-content">Full charge</p>
                  <p className="mt-1 text-lg font-black text-primary">
                    {typeof frameResultAmount === "number" ? `INR ${frameResultAmount.toFixed(2)}` : "Calculating…"}
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-between gap-3">
                <p className="text-xs font-bold uppercase tracking-wide text-secondary-content">Select the winner(s)</p>
                <span className="rounded-full bg-[var(--surface)] px-2.5 py-1 text-[11px] font-semibold text-secondary-content">
                  {frameWinnerIds.length} winner{frameWinnerIds.length === 1 ? "" : "s"} selected
                </span>
              </div>
              <div className="space-y-2">
                {frameResultSession.participantIds.map((participantId) => {
                  const participant = booking?.shared_play_participants?.find((row: any) => row.id === participantId);
                  const selected = frameWinnerIds.includes(participantId);
                  return (
                    <button
                      key={participantId}
                      type="button"
                      aria-pressed={selected}
                      disabled={savingFrameResult}
                      onClick={() => setFrameWinnerIds((current) => selected
                        ? current.filter((id) => id !== participantId)
                        : [...current, participantId])}
                      className={`flex w-full items-center gap-3 rounded-xl border px-3.5 py-3 text-left transition-colors ${selected
                        ? "border-emerald-400 bg-emerald-400/10"
                        : "border-[#303136] bg-[var(--surface)] hover:border-zinc-500"}`}
                    >
                      {selected
                        ? <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-300" />
                        : <span className="h-5 w-5 shrink-0 rounded-full border-2 border-zinc-600" />}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-bold text-white">{participant?.name || "Unknown player"}</span>
                        <span className={`mt-0.5 block text-xs ${selected ? "text-emerald-200" : "text-secondary-content"}`}>
                          {selected
                            ? "No charge for this frame"
                            : "Pays a share of the frame charge"}
                        </span>
                      </span>
                      <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-bold ${selected
                        ? "bg-emerald-300/15 text-emerald-200"
                        : "bg-amber-300/10 text-amber-200"}`}>
                        {selected ? "Winner" : "Loser"}
                      </span>
                    </button>
                  );
                })}
              </div>
              {frameWinnerIds.length > 0 && frameWinnerIds.length < frameResultSession.participantIds.length && (
                <div className="rounded-xl border border-emerald-400/20 bg-emerald-400/[0.07] p-3.5">
                  <p className="text-sm font-bold text-white">
                    {frameResultSession.participantIds.length - frameWinnerIds.length === 1
                      ? "The remaining player pays the full frame charge."
                      : "The remaining players split the frame charge evenly."}
                  </p>
                  <p className="mt-1 text-xs text-secondary-content">
                    {typeof frameResultAmount === "number"
                      ? `Estimated share: INR ${(frameResultAmount / (frameResultSession.participantIds.length - frameWinnerIds.length)).toFixed(2)} per loser.`
                      : "The share will be calculated from the frame charge."}
                  </p>
                </div>
              )}
              {frameWinnerIds.length === 0 && (
                <p className="text-xs text-secondary-content">Select at least one winner. The remaining player(s) will share the frame charge.</p>
              )}
              {frameWinnerIds.length === frameResultSession.participantIds.length && (
                <p className="text-xs font-medium text-amber-300">Leave at least one player unselected to pay the frame charge.</p>
              )}
            </div>
          )}
          <DialogFooter className="flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
            {frameResultSession?.loserIds?.length ? (
              <Button type="button" variant="ghost" disabled={savingFrameResult} onClick={() => void saveFrameResult([], true)} className="whitespace-nowrap px-2 text-xs text-secondary-content">
                Clear result
              </Button>
            ) : <span />}
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="ghost" disabled={savingFrameResult} onClick={() => setFrameResultSession(null)} className="whitespace-nowrap">Cancel</Button>
              {booking?.status === "checked_in" && activePlayers.length === 0 && (frameResultSession?.participantIds?.length || 0) >= 2 && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={savingFrameResult || savingSharedPlay || frameWinnerIds.length === 0 || frameWinnerIds.length >= (frameResultSession?.participantIds.length || 0)}
                  onClick={() => void saveFrameResult(frameWinnerIds, false, true)}
                  className="whitespace-nowrap border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10"
                >
                  Save &amp; Start Next Frame
                </Button>
              )}
              <Button
                type="button"
                disabled={savingFrameResult || frameWinnerIds.length === 0 || frameWinnerIds.length >= (frameResultSession?.participantIds.length || 0)}
                onClick={() => void saveFrameResult(frameWinnerIds)}
                className="whitespace-nowrap bg-primary font-black text-black hover:bg-primary-hover"
              >
                {savingFrameResult ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                Save result
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <CheckInSessionDialog
        target={booking}
        open={checkInOpen}
        onOpenChange={setCheckInOpen}
        onCheckedIn={async () => {
          await loadBookingDetails();
          onUpdate?.();
        }}
      />

      <RescheduleBookingDialog
        booking={booking}
        open={rescheduleOpen}
        onOpenChange={setRescheduleOpen}
        onRescheduled={async () => {
          await loadBookingDetails();
          onUpdate?.();
        }}
      />
    </>
  );
}
