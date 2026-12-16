"use client";

import { useState, useEffect, useMemo, useRef, Fragment } from "react";
import { BreakpointLoader } from "@/components/shared/BreakpointLoader";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DateSelector } from "@/components/booking/DateSelector";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  ArrowLeft,
  CalendarDays,
  Check,
  ChevronRight,
  Info,
  Gamepad2,
  Hourglass,
  Layers3,
  Loader2,
  Users,
  Plus,
  Minus,
  Phone,
  User,
  Mail,
  ShieldCheck,
  RefreshCw,
  Cake,
  Clock,
  Trophy,
  PersonStanding,
  CheckCircle2,
  AlertCircle,
  LayoutGrid,
  List,
  Zap
} from "lucide-react";
import { getDeviceTypesWithAvailability } from "@/app/(customer)/booking/actions";
import { toast } from "sonner";
import { availableStartMinutes, type DeviceTypeOccupancy } from "@/lib/bookings/slotAvailability";
import { formatMinutesTo12Hour } from "@/lib/utils/timeSlots";
import {
  requiresIndividualStationSelection,
  stationDisplayLabel
} from "@/lib/bookings/stationSelection";
import {
  createWalkInBooking,
  createWalkInSession,
  getAdminSlotOccupancy,
  getStationOptionsForTypes,
  getWalkInDeviceAvailability,
  lookupWalkInCustomer,
  type WalkInDeviceAvailability
} from "../actions";
import {
  CustomerSuggestions,
  useCustomerSuggestions
} from "@/components/admin/customers/CustomerSuggestions";
import { CUSTOMER_NAME_MIN_CHARS } from "@/lib/customers/suggestions";
import { TimeOfDayField } from "@/components/ui/time-of-day-field";
import {
  formatDateForDB,
  formatDateForDisplay,
  handleDobInput,
  isValidDob,
  DOB_ERROR,
  arenaClockTime,
  arenaDateOffset,
  arenaToday,
  formatClockTime12h,
  formatLocalDate,
  isDateWithinBookingWindow,
  BOOKING_WINDOW_ERROR
} from "@/lib/utils/dates";
import {
  formatPlayedDuration,
  resolveBackdatedStartOnDate,
  resolvePlannedSession,
  resolvePlannedSessionOnDate
} from "@/lib/bookings/walkInSession";
import { isPlausibleEmail } from "@/lib/utils/forms";
import {
  generateStartTimes,
  filterPastTimeSlots,
  generateDurationOptions,
  calculateEndTime,
  getMaxDurationForStartTime,
  calculatePrice,
  formatDbTime,
  isTimeSlotWithinRange
} from "@/lib/utils/timeSlots";
import { useHappyHours } from "@/lib/hooks/useHappyHours";
import { useNotifications } from "@/lib/contexts/NotificationContext";
import { bookingNotificationId } from "@/lib/hooks/useAdminNotificationPolling";
import { extraPlayersCharge, hourlyRateForPlayerCount, perExtraPlayerCharge, round2 } from "@/lib/payments/money";
import { supportsSplitOrLoserPayMode } from "@/lib/bookings/sharedPlay";

export default function WalkInBookingPage() {
  const router = useRouter();
  const [step, setStep] = useState(1); // 1: Device, 2: Slot, 3: Customer Lookup/Form, 4: Confirm

  // Device selection
  const [deviceTypes, setDeviceTypes] = useState<any[]>([]);
  const [selectedDeviceType, setSelectedDeviceType] = useState<any>(null);
  const [loadingDevices, setLoadingDevices] = useState(true);
  const [deviceLoadError, setDeviceLoadError] = useState<string | null>(null);
  const [stationsByType, setStationsByType] = useState<Record<string, Array<{
    id: string;
    station_number: string;
    isOccupied: boolean;
  }>>>({});
  const [selectedWalkInStationId, setSelectedWalkInStationId] = useState("");
  const [loadingWalkInStations, setLoadingWalkInStations] = useState(false);
  const [deviceViewMode, setDeviceViewMode] = useState<"grid" | "list">("grid");
  const [pendingDeviceSelection, setPendingDeviceSelection] = useState<{
    deviceType: any;
    stationId?: string;
  } | null>(null);

  // Slot selection
  const [selectedDate, setSelectedDate] = useState<Date>(new Date());
  const proceedButtonRef = useRef<HTMLDivElement>(null);
  const [selectedStartTime, setSelectedStartTime] = useState<string | null>(null);
  const [hoveredStartTime, setHoveredStartTime] = useState<string | null>(null);
  const [selectedDuration, setSelectedDuration] = useState<number>(60); // Default 1 hour in minutes

  /**
   * Two different things share this screen.
   *
   * "session" is the walk-in proper: somebody standing at the counter now, with
   * no start time and no duration, billed for however long they end up playing.
   * "advance" is a counter booking for a slot later in the week, which still
   * needs a date, a start and a duration because its price has to be known when
   * it is taken.
   */
  const [mode, setMode] = useState<"session" | "advance">("session");
  /**
   * The day's occupancy for the chosen device type, not a finished answer.
   *
   * This screen used to ask the server which start times fitted the chosen
   * duration, so every duration the desk tried cost a round trip and blanked
   * the grid while it was in flight - to recompute something that depends on no
   * data the first call had not already returned. The customer picker at
   * /booking/slots-v2 was changed to fetch occupancy once per date and do the
   * arithmetic in the browser; this is the same change for the desk.
   */
  const [occupancy, setOccupancy] = useState<DeviceTypeOccupancy | null>(null);
  const [loadingSlots, setLoadingSlots] = useState(false);

  /**
   * How busy this device type is right now.
   *
   * Only meaningful for a session, which checks in immediately; an advance
   * booking is for a window later on and has the slot picker to answer this.
   * Null means not looked up yet, or the look-up failed - either way the booking
   * is allowed through rather than blocked on a read.
   */
  const [deviceAvailability, setDeviceAvailability] = useState<WalkInDeviceAvailability | null>(null);
  const [checkingAvailability, setCheckingAvailability] = useState(false);
  /** The "everything is in use" prompt, held open until staff decide. */
  const [busyPrompt, setBusyPrompt] = useState<WalkInDeviceAvailability | null>(null);

  /**
   * Where the session's clock starts.
   *
   * "now" is the flow as it was: the booking is created with no time at all and
   * check-in, whenever it happens, is what starts the bill. "manual" is for the
   * customer who has been on a machine for twenty minutes before the desk got
   * round to typing them in - the time entered is where billing starts, and the
   * booking is checked in on the spot rather than left waiting for a station it
   * is already sitting at.
   *
   * Only offered on a session. An advance booking has a start time already, and
   * it is the one on its slot.
   */
  const [startMode, setStartMode] = useState<"now" | "manual">("manual");
  const [playMode, setPlayMode] = useState<"standard" | "shared" | "loser_pays">("standard");
  /** 24-hour `HH:MM`, as `TimeOfDayField` hands it over. */
  const [manualStart, setManualStart] = useState("");
  const [manualStartDate, setManualStartDate] = useState(() => arenaToday());
  const manualStartDateInputRef = useRef<HTMLInputElement>(null);

  /**
   * When the customer says they are leaving, if they have said.
   *
   * Empty holds the station for 90 minutes, which is a
   * placeholder nobody chose. A time here replaces it, so the slot row and the
   * floor plan describe the window somebody actually expects.
   *
   * It settles no money. A walk-in is billed at checkout from the two real
   * timestamps, so staying past this costs more and leaving before it costs
   * less - it is an expectation, not a duration sold. A customer who wants to
   * pay for a fixed window wants Advance Counter Booking, on the toggle above.
   *
   * Deliberately a field that may be left blank rather than a pair of options to
   * choose between: leaving it alone is overwhelmingly the common case and needs
   * no ceremony. Only shown once a start time has been entered, since that is
   * the path that checks the customer in.
   */
  const [plannedEnd, setPlannedEnd] = useState("");

  // Player count
  const [playerCount, setPlayerCount] = useState(1);

  // Customer details flow states
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerName, setCustomerName] = useState("");
  /**
   * The name being searched for, which is not the customer's name.
   *
   * `customerName` is what the booking will be filed under; this is only the
   * half-typed thing the desk is looking somebody up by. Keeping them apart is
   * what lets an abandoned search be thrown away without touching a name that
   * has already been loaded or typed.
   */
  const [nameSearch, setNameSearch] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [customerDob, setCustomerDob] = useState("");
  /** Set once Continue has been pressed, so empty required fields can speak up too. */
  const [showDetailErrors, setShowDetailErrors] = useState(false);
  const [showFullRegistrationFields, setShowFullRegistrationFields] = useState(false);
  const [checkingProfile, setCheckingProfile] = useState(false);

  const [activeSubscription, setActiveSubscription] = useState<any>(null);

  // Submission
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);

  // Happy Hours
  const { checkHappyHour, calculateDiscount } = useHappyHours();

  const { addNotification } = useNotifications();

  const allStartTimes = useMemo(() => generateStartTimes(), []);

  /**
   * Which start times can take a session of the chosen length.
   *
   * Exactly what `checkFlexibleAvailability` used to return - it ran these two
   * helpers on the server and sent the strings back - so the grid is comparing
   * the same values it always did.
   */
  const availableStartTimes = useMemo(() => {
    if (!occupancy) return new Set<string>();
    return new Set(availableStartMinutes(occupancy, selectedDuration).map(formatMinutesTo12Hour));
  }, [occupancy, selectedDuration]);
  const availableHalfHourTimes = useMemo(() => {
    if (!occupancy) return new Set<string>();
    return new Set(availableStartMinutes(occupancy, 30).map(formatMinutesTo12Hour));
  }, [occupancy]);
  const allDurations = useMemo(() => generateDurationOptions(), []);

  // Filter out past time slots for today (allow upcoming slots within 30 min at counter)
  const availableStartTimesForDate = useMemo(() => {
    if (!selectedDate) return allStartTimes;
    return filterPastTimeSlots(allStartTimes, selectedDate, 0);
  }, [allStartTimes, selectedDate]);

  const endTime = useMemo(() => {
    if (!selectedStartTime) return null;
    return calculateEndTime(selectedStartTime, selectedDuration);
  }, [selectedStartTime, selectedDuration]);

  const maxDurationForSelectedStartTime = useMemo(() => {
    if (!selectedStartTime) return 300;
    return getMaxDurationForStartTime(selectedStartTime);
  }, [selectedStartTime]);

  const filteredDurations = useMemo(() => {
    if (!selectedStartTime) return allDurations;
    return allDurations.filter(d => d.value <= maxDurationForSelectedStartTime);
  }, [allDurations, maxDurationForSelectedStartTime, selectedStartTime]);

  /**
   * Now on the arena clock, dropped to the five-minute step the field offers.
   *
   * Used to seed the field when staff switch to manual entry, so the common
   * correction is a few clicks backwards from the right hour rather than
   * building the time from "--:-- --". Read off the arena's zone and not the
   * host's, which on this screen is the desk's own browser but on Vercel is UTC.
   */
  const arenaNowOnStep = () => {
    const [hour, minute] = arenaClockTime(new Date()).split(":").map(Number);
    return `${String(hour).padStart(2, "0")}:${String(minute - (minute % 5)).padStart(2, "0")}`;
  };

  // Set start time is the usual walk-in flow, so seed its time as soon as the
  // confirmation step enters manual mode, including on the initial selection.
  useEffect(() => {
    if (mode === "session" && startMode === "manual" && !manualStart) {
      setManualStart(arenaNowOnStep());
    }
  }, [mode, startMode, manualStart]);

  /**
   * A clock for the panel below, because what it says stops being true on its own.
   *
   * "20m of play so far" is only right for a minute, and the ceiling is worse
   * than cosmetic: a confirm step opened at 7:15 PM and left until one in the
   * morning still reads as twenty minutes, while the server - correctly - takes
   * a time later in the day than now as last night and would bill from 7:15 PM
   * yesterday. Nothing on the screen would have suggested it. Re-read every
   * half minute so the elapsed figure moves and the ceiling closes on its own.
   */
  const [startClockTick, setStartClockTick] = useState(() => Date.now());

  useEffect(() => {
    if (mode !== "session" || startMode !== "manual") return;

    setStartClockTick(Date.now());
    const tick = setInterval(() => setStartClockTick(Date.now()), 30_000);
    return () => clearInterval(tick);
  }, [mode, startMode]);

  /**
   * The entered start, read the way the server will read it.
   *
   * Same function the action calls, so the sentence shown under the field and
   * the reason a save is refused cannot drift apart - including the part staff
   * are most likely to be surprised by, that a time later in the day than now is
   * taken as last night.
   */
  const manualStartCheck = useMemo(
    () => (mode === "session" && startMode === "manual"
      ? resolveBackdatedStartOnDate(manualStartDate, manualStart, new Date(startClockTick))
      : null),
    [mode, startMode, manualStartDate, manualStart, startClockTick]
  );

  /**
   * Both readings together, the way the server will read them.
   *
   * Checked as a pair rather than one field at a time, because the planned end
   * is only meaningful against the start: "9:00 PM" is a perfectly ordinary time
   * of day and a nonsense finish for a session that began at 10. Same function
   * the action calls, on the same ticking clock as the start - which matters
   * more here than anywhere, since a planned end quietly stops being in the
   * future while the confirm step sits open.
   */
  const plannedSessionCheck = useMemo(
    () => (mode === "session" && startMode === "manual" && plannedEnd
      ? resolvePlannedSessionOnDate(manualStartDate, manualStart, plannedEnd, new Date(startClockTick))
      : null),
    [mode, startMode, manualStartDate, manualStart, plannedEnd, startClockTick]
  );

  useEffect(() => {
    loadDeviceTypes();
  }, []);

  useEffect(() => {
    const multiStationIds = deviceTypes
      .filter((deviceType) => requiresIndividualStationSelection(deviceType.name))
      .map((deviceType) => deviceType.id as string);
    if (multiStationIds.length === 0) {
      setStationsByType({});
      setSelectedWalkInStationId("");
      setLoadingWalkInStations(false);
      return;
    }

    let cancelled = false;
    setLoadingWalkInStations(true);
    getStationOptionsForTypes(multiStationIds)
      .then((result) => {
        if (cancelled) return;
        if (!result.success) {
          setStationsByType({});
          setSelectedWalkInStationId("");
          toast.error("Could not load individual stations", { description: result.error });
          return;
        }
        setStationsByType(result.stationsByType || {});
        setSelectedWalkInStationId("");
      })
      .catch((error) => {
        if (!cancelled) {
          setStationsByType({});
          setSelectedWalkInStationId("");
          console.error("Could not load stations:", error);
          toast.error("Could not load individual stations");
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingWalkInStations(false);
      });

    return () => { cancelled = true; };
  }, [deviceTypes, mode]);

  /**
   * One fetch per date and device type. Deliberately not keyed on the duration:
   * `availableStartTimes` below derives that from occupancy already in hand.
   */
  useEffect(() => {
    if (selectedDeviceType && selectedDate) {
      loadAvailability();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDeviceType, selectedWalkInStationId, selectedDate]);

  // Reset start time if it is no longer available when date/duration changes
  useEffect(() => {
    if (selectedStartTime && availableStartTimes.size > 0 && !availableStartTimes.has(selectedStartTime)) {
      setSelectedStartTime(null);
    }
  }, [availableStartTimes, selectedStartTime]);

  /**
   * Re-read the floor whenever the desk lands on the confirm screen.
   *
   * Read here rather than once at device selection because the two can be
   * minutes apart while staff take the customer's details, and the last station
   * can go in that time. Submitting re-checks again for the same reason - this
   * is the warning, not the guard.
   *
   * Re-read when the times change too, because they change the answer: a
   * customer leaving at nine can have a station that is booked at ten, and until
   * this asked about the window being claimed it was told the floor was full.
   */
  useEffect(() => {
    if (mode !== "session" || step !== 4 || !selectedDeviceType?.id) return;

    let cancelled = false;
    setCheckingAvailability(true);

    // A short wait before asking. The times are three selects, so changing one
    // is really three changes in a second or so, and each of them costs the
    // floor three round trips.
    const timer = setTimeout(() => {
    getWalkInDeviceAvailability(selectedDeviceType.id, {
      startedClock: startMode === "manual" && manualStartCheck?.ok
        ? manualStartCheck.start.clock
        : null,
      startedDate: startMode === "manual" && manualStartCheck?.ok
        ? manualStartDate
        : null,
      plannedEndClock: plannedSessionCheck?.ok ? plannedSessionCheck.session.end.clock : null
    })
      .then((result) => {
        if (!cancelled) setDeviceAvailability(result.availability);
      })
      .catch(() => {
        if (!cancelled) setDeviceAvailability(null);
      })
      .finally(() => {
        if (!cancelled) setCheckingAvailability(false);
      });
    }, 300);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // Keyed on the resolved clocks rather than the check objects, which are new
    // on every tick of the minute clock and would re-read the floor twice a
    // minute for as long as the step is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    mode,
    step,
    selectedDeviceType?.id,
    startMode,
    manualStartCheck?.ok ? manualStartCheck.start.clock : null,
    manualStartDate,
    plannedSessionCheck?.ok ? plannedSessionCheck.session.end.clock : null
  ]);

  const loadDeviceTypes = async () => {
    setLoadingDevices(true);
    setDeviceLoadError(null);
    try {
      const result = await getDeviceTypesWithAvailability();
      if (!result.success) {
        setDeviceTypes([]);
        setDeviceLoadError(result.error || "Could not load device types.");
        return;
      }
      setDeviceTypes(result.deviceTypes || []);
    } catch (error) {
      console.error("Error loading walk-in device types:", error);
      setDeviceTypes([]);
      setDeviceLoadError("Could not load device types. Please try again.");
    } finally {
      setLoadingDevices(false);
    }
  };

  const loadAvailability = async () => {
    if (!selectedDeviceType || !selectedDate) return;
    // Never query slots for a date outside the booking window
    if (!isDateWithinBookingWindow(selectedDate)) {
      setOccupancy(null);
      return;
    }
    setLoadingSlots(true);
    const dateString = formatLocalDate(selectedDate);

    try {
      const result = await getAdminSlotOccupancy(
        dateString,
        selectedDeviceType.id,
        requiresIndividualStationSelection(selectedDeviceType.name) ? selectedWalkInStationId || null : null
      );
      setOccupancy(result.success ? result.occupancy : null);
    } catch (err) {
      console.error("Error loading availability:", err);
      setOccupancy(null);
    } finally {
      setLoadingSlots(false);
    }
  };

  const handleSelectDeviceType = (deviceType: any, stationId?: string) => {
    setSelectedDeviceType(deviceType);
    setPlayMode("standard");
    setPlayerCount(deviceType.included_players || 1);
    setSelectedWalkInStationId(stationId || "");
    setSelectedStartTime(null);
    setOccupancy(null);
    // A walk-in has no slot to pick: the clock starts when the customer is
    // checked in, so the date and duration step is skipped entirely.
    setStep(mode === "session" ? 3 : 2);
  };

  /**
   * Load a customer's profile onto the form and move on.
   *
   * The one path, whether the number was typed in full and verified or picked
   * off the suggestions - so a suggestion cannot quietly load less than Verify
   * does. The membership in particular is resolved here rather than carried on
   * the suggestion: a discount is worth a round trip of its own, and a list of
   * half-typed matches has no business carrying one.
   */
  const loadCustomerProfile = async (digits: string) => {
    setCheckingProfile(true);
    const result = await lookupWalkInCustomer(digits);

    if (result.exists && result.customer) {
      setCustomerName(result.customer.name);
      setCustomerEmail(result.customer.email || "");
      // Convert DOB from database format (YYYY-MM-DD) to display format (DD-MM-YYYY)
      if (result.customer.date_of_birth) {
        setCustomerDob(formatDateForDisplay(result.customer.date_of_birth));
      }

      if (result.subscription) {
        setActiveSubscription(result.subscription);
        toast.success("Profile Authenticated", {
          description: `Welcome back, ${result.customer.name}! Active subscription: ${result.subscription.plan_name} (${result.subscription.discount_percentage}% off)`
        });
      } else {
        setActiveSubscription(null);
        toast.success("Profile Authenticated", { description: `Welcome back, ${result.customer.name}! Adjust players if required on final step.` });
      }
      setStep(4);
    } else {
      setActiveSubscription(null);
      toast.info("New Profile Detected", { description: "Please complete registration parameters below." });
      setShowFullRegistrationFields(true);
    }
    setCheckingProfile(false);
  };

  /**
   * The matches offered while the number is typed.
   *
   * Picking one takes *its* number rather than the typed one - the entire point:
   * the digits in the field are what somebody heard, the digits on the row are
   * what is in the phone book, and a customer picked by name should not be looked
   * up by the character that made the desk look twice. From there it is the same
   * path Verify takes, so a suggestion cannot load less than Verify does.
   */
  const phoneSuggestions = useCustomerSuggestions({
    query: customerPhone,
    enabled: step === 3 && !showFullRegistrationFields,
    onPick: (suggestion) => {
      setCustomerPhone(suggestion.phone);
      loadCustomerProfile(suggestion.phone);
    }
  });

  /**
   * The same matches, found by name.
   *
   * Picking one takes its *number* and goes down the same path a picked phone
   * suggestion does, so what gets loaded cannot depend on which field the desk
   * happened to use. The search text is dropped on the way through: it has done
   * its job, and leaving it in the box would put a stale name above a profile
   * that is already loaded.
   */
  const nameSuggestions = useCustomerSuggestions({
    query: nameSearch,
    kind: "name",
    enabled: step === 3 && !showFullRegistrationFields,
    onPick: (suggestion) => {
      setNameSearch("");
      setCustomerPhone(suggestion.phone);
      loadCustomerProfile(suggestion.phone);
    }
  });

  const handleCustomerPhoneLookup = async (e: React.FormEvent) => {
    e.preventDefault();

    // Validate phone number: exactly 10 digits
    const digits = customerPhone.trim();
    if (!digits || !/^\d{10}$/.test(digits)) {
      toast.error("Invalid Entry", { description: "Please enter a valid 10-digit mobile number." });
      return;
    }

    await loadCustomerProfile(digits);
  };

  const handleManualRegistrationSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    /**
     * A dead button explains nothing.
     *
     * This used to be gated by `disabled`, so an impossible date left staff
     * pressing a button that did nothing and no indication of which field was at
     * fault. It stays clickable; pressing it reveals the message under every
     * offending field and holds the step.
     */
    if (!customerDetailsComplete) {
      setShowDetailErrors(true);
      return;
    }

    setShowDetailErrors(false);
    setStep(4);
  };

  /**
   * Creates a walk-in that has not started yet.
   *
   * Nothing about the session is decided here - no time, no station, no price.
   * All of that follows from check-in and checkout, which is why this posts so
   * much less than the fixed-slot path below it.
   */
  const handleSubmitSession = async (options?: { ignoreBusyFloor?: boolean }) => {
    if (submittingRef.current) return;
    if (!customerName.trim() || !customerPhone.trim()) {
      toast.error("Please fill in customer name and phone number");
      return;
    }
    if (customerDob && !isValidDob(customerDob)) {
      toast.error("Invalid Date of Birth", { description: DOB_ERROR });
      return;
    }
    if (requiresIndividualStationSelection(selectedDeviceType?.name) && !selectedWalkInStationId) {
      toast.error("Choose a station first");
      return;
    }

    // Refused here as well as on the server. The server's copy is the one that
    // decides, but a desk with a customer in front of them should not have to
    // post a filled-in form to find out the time cannot be read.
    if (startMode === "manual" && !manualStartCheck?.ok) {
      toast.error("Check the start time", { description: manualStartCheck?.error });
      return;
    }

    // Only when one was entered: a blank planned end is the ordinary open-ended
    // session, not a mistake. It is also only ever wrong relative to the start,
    // so this fires second and names the field the desk can actually fix.
    if (startMode === "manual" && plannedEnd && !plannedSessionCheck?.ok) {
      toast.error("Check the planned end", { description: plannedSessionCheck?.error });
      return;
    }

    const startedClock =
      startMode === "manual" && manualStartCheck?.ok ? manualStartCheck.start.clock : null;
    const startedDate =
      startMode === "manual" && manualStartCheck?.ok ? manualStartDate : null;
    const plannedEndClock =
      startMode === "manual" && plannedSessionCheck?.ok
        ? plannedSessionCheck.session.end.clock
        : null;

    submittingRef.current = true;
    setSubmitting(true);

    /**
     * One last look at the floor before the row is written.
     *
     * The booking is still allowed - a walk-in reserves nothing and waiting for
     * a station is a perfectly ordinary thing to book someone in for. The point
     * is that the desk finds out here, with the customer in front of them, and
     * not at check-in when they have already been told to sit down.
     *
     * A failed read leaves `availability` null and the booking goes through:
     * losing this warning is a nuisance, refusing to book is a broken counter.
     */
    if (!options?.ignoreBusyFloor) {
      const check = await getWalkInDeviceAvailability(selectedDeviceType.id, {
        startedClock,
        startedDate,
        plannedEndClock
      });
      setDeviceAvailability(check.availability);

      if (check.availability && check.availability.free === 0) {
        setBusyPrompt(check.availability);
        submittingRef.current = false;
        setSubmitting(false);
        return;
      }
    }

    const result = await createWalkInSession({
      customerName: customerName.trim(),
      customerPhone: customerPhone.trim(),
      customerEmail: customerEmail.trim() || null,
      customerDob: customerDob ? formatDateForDB(customerDob) : null,
      deviceTypeId: selectedDeviceType.id,
      deviceTypeName: selectedDeviceType.display_name,
      playerCount,
      preferredDeviceId: requiresIndividualStationSelection(selectedDeviceType.name) ? selectedWalkInStationId : null,
      startedClock,
      startedDate,
      plannedEndClock,
      sharedPlay: startMode === "manual" && playMode !== "standard",
      playMode:
        startMode === "manual"
          ? playMode === "loser_pays"
            ? "loser_pays"
            : playMode === "shared"
              ? "shared"
              : "classic"
          : "classic"
    });

    if (result.success) {
      // One notification for the confirmed walk-in: it toasts, chimes and lands
      // in the bell straight away, so a plain success toast alongside it only
      // said the same thing twice to the desk that typed it. The id matches the
      // poller's, so its own sweep of the same booking lands on this entry
      // rather than adding a second one.
      // A session is billed on actual time, so there is no total to quote yet -
      // only whether the customer is on a machine or still waiting for one.
      addNotification({
        id: bookingNotificationId(result.bookingId || ""),
        type: "booking",
        title: "New Walk-In Booking",
        message:
          `${customerName.trim()} • #${result.bookingNumber} • ${selectedDeviceType.display_name} • ` +
          (result.checkedIn && result.checkedInAt
            ? playMode !== "standard" && !result.sharedPlayError
              ? playMode === "loser_pays"
                ? "checked in · Loser Pays ready · add players to start Frame 1"
                : "checked in · Shared Play ready · waiting for players to sit in"
              : `playing since ${formatDateForDisplay(startedDate || arenaToday())} ${formatClockTime12h(result.checkedInAt)}` +
                (plannedEndClock && result.heldUntil
                  ? ` · until ${formatClockTime12h(result.heldUntil)}`
                  : "")
            : "awaiting check-in"),
        bookingId: result.bookingId || "",
        bookingNumber: result.bookingNumber || ""
      });

      /**
       * The one thing the notification above cannot say for itself: a start time
       * was entered and the session could not be started anyway, almost always
       * because no station of that type was free. The booking is real and is
       * waiting, which is not what the desk asked for, so it is said out loud
       * rather than left to be noticed on the list.
       */
      if (result.checkInError) {
        toast.warning("Booked, but not started", { description: result.checkInError });
      }
      if (result.sharedPlayError) {
        toast.error("Walk-in started in Classic Play", {
          description: result.sharedPlayError
        });
      } else if (playMode === "shared" && !result.checkedIn) {
        toast.warning("Shared Play was not started", {
          description: "Choose Shared Play when checking in after a station becomes available."
        });
      }

      router.push("/admin/bookings");
    } else {
      toast.error("Could not create the walk-in", { description: result.error });
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const handleSubmit = async () => {
    if (submittingRef.current) return;
    if (mode === "session") return handleSubmitSession();

    if (!customerName.trim() || !customerPhone.trim() || !selectedStartTime || !endTime) {
      toast.error("Please fill in customer name, phone number, and choose a valid time slot");
      return;
    }

    if (!isDateWithinBookingWindow(selectedDate)) {
      toast.error(BOOKING_WINDOW_ERROR);
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);

    const extraPlayersCount = Math.max(0, playerCount - (selectedDeviceType?.included_players || 1));
    const durationHours = selectedDuration / 60;
    const extraPlayerCharge = extraPlayersCharge(extraPlayersCount, Number(selectedDeviceType?.extra_player_charge) || 0, durationHours);
    const baseRate = calculatePrice(hourlyRateForPlayerCount(selectedDeviceType?.name, Number(selectedDeviceType?.regular_hourly_rate) || 0, selectedDeviceType?.single_player_hourly_rate, playerCount), selectedDuration);
    const subtotal = baseRate + extraPlayerCharge;
    const subscriptionDiscount = activeSubscription
      ? round2((subtotal * activeSubscription.discount_percentage) / 100)
      : 0;

    // Calculate happy hour discount
    const endTimeCalc = calculateEndTime(selectedStartTime, selectedDuration);
    const { rule: happyHourRule, discount: happyHourDiscount } = checkHappyHour(
      selectedDeviceType.display_name,
      selectedDate,
      selectedStartTime,
      endTimeCalc
    );
    const happyHourDiscountAmount = happyHourRule ? calculateDiscount(subtotal, happyHourDiscount) : 0;

    const total = subtotal - subscriptionDiscount - happyHourDiscountAmount;

    // Validate DOB
    // isValidDob covers both the DD-MM-YYYY shape and the accepted year range.
    if (customerDob && !isValidDob(customerDob)) {
      toast.error(DOB_ERROR);
      submittingRef.current = false;
      setSubmitting(false);
      return;
    }

    const formattedDob = customerDob ? formatDateForDB(customerDob) : null;
    if (customerDob && !formattedDob) {
      toast.error("Invalid Date of Birth", {
        description: "Please check the date format"
      });
      submittingRef.current = false;
      setSubmitting(false);
      return;
    }

    const result = await createWalkInBooking({
      customerName: customerName.trim(),
      customerPhone: customerPhone.trim(),
      customerEmail: customerEmail.trim() || null,
      customerDob: formattedDob,
      deviceTypeId: selectedDeviceType.id,
      deviceTypeName: selectedDeviceType.display_name,
      selectedDate: formatLocalDate(selectedDate),
      selectedSlot: `${selectedStartTime} - ${endTime}`,
      slotStartTime: selectedStartTime,
      slotEndTime: endTime,
      durationHours,
      hourlyRate: Number(selectedDeviceType.regular_hourly_rate) || 0,
      playerCount,
      includedPlayers: selectedDeviceType.included_players,
      extraPlayerCharge: Number(selectedDeviceType.extra_player_charge),
      subtotal: baseRate,
      total,
      subscriptionDiscount,
      happyHourDiscount: happyHourDiscountAmount,
      happyHourRuleId: happyHourRule?.id || null,
      preferredDeviceId: requiresIndividualStationSelection(selectedDeviceType.name) ? selectedWalkInStationId : null
    });

    submittingRef.current = false;
    setSubmitting(false);

    if (result.success) {
      // One notification for the confirmed booking: it toasts, chimes and lands
      // in the bell. The poller skips walk-ins so this is not repeated.
      // An advance booking is always for later, so it waits for check-in like any
      // other reservation - there is no "already checked in" case here.
      addNotification({
        id: bookingNotificationId(result.bookingId || ""),
        type: "booking",
        title: "Advance Booking Confirmed",
        message: `${customerName.trim()} • #${result.bookingNumber} • ₹${Math.round(total).toLocaleString("en-IN")}`,
        bookingId: result.bookingId || "",
        bookingNumber: result.bookingNumber || ""
      });
      router.push("/admin/bookings");
    } else {
      toast.error("Failed to create booking", { description: result.error });
    }
  };

  const extraPlayersCount = Math.max(0, playerCount - (selectedDeviceType?.included_players || 1));
  const durationHours = selectedDuration / 60;
  const extraPlayerCharge = extraPlayersCharge(extraPlayersCount, Number(selectedDeviceType?.extra_player_charge) || 0, durationHours);
  const baseRate = calculatePrice(hourlyRateForPlayerCount(selectedDeviceType?.name, Number(selectedDeviceType?.regular_hourly_rate) || 0, selectedDeviceType?.single_player_hourly_rate, playerCount), selectedDuration);
  const subtotal = baseRate + extraPlayerCharge;
  const subscriptionDiscount = activeSubscription
    ? round2((subtotal * activeSubscription.discount_percentage) / 100)
    : 0;

  // Calculate Happy Hour discount
  const happyHourInfo = useMemo(() => {
    if (!selectedDate || !selectedStartTime || !selectedDeviceType?.display_name) {
      return { rule: null, discount: 0, discountAmount: 0 };
    }

    const endTime = calculateEndTime(selectedStartTime, selectedDuration);
    const { rule, discount } = checkHappyHour(
      selectedDeviceType.display_name,
      selectedDate,
      selectedStartTime,
      endTime
    );

    // Happy hour applies to device booking + extra players (same as customer flow)
    const discountableAmount = subtotal;
    const discountAmount = rule ? calculateDiscount(discountableAmount, discount) : 0;

    return { rule, discount, discountAmount };
  }, [selectedDate, selectedStartTime, selectedDeviceType, selectedDuration, subtotal, checkHappyHour, calculateDiscount]);

  // Memoize happy hour check for time slots
  const checkSlotHasHappyHour = useMemo(() => {
    return (time: string) => {
      if (!selectedDeviceType?.display_name || !selectedDate) {
        return { hasHappyHour: false, discount: 0 };
      }
      const slotEndTime = calculateEndTime(time, selectedDuration);
      const { rule, discount } = checkHappyHour(
        selectedDeviceType.display_name,
        selectedDate,
        time,
        slotEndTime
      );
      return { hasHappyHour: rule !== null, discount };
    };
  }, [selectedDeviceType, selectedDate, selectedDuration, checkHappyHour]);

  const totalAmount = subtotal - subscriptionDiscount - happyHourInfo.discountAmount;

  /**
   * Field-level problems, shown under the input that caused them.
   *
   * These used to be discovered only on the final submit, two screens later: the
   * gate below accepted any ten characters, so "31-02-2000" passed, the summary
   * opened, and the booking was refused at the last step with a toast the staff
   * member then had to walk back from. A date is checked where it is typed.
   *
   * Each message waits until the field has enough in it to be judged, so nothing
   * turns red while somebody is still part-way through typing.
   */
  /**
   * The problem with the date, if there is one.
   *
   * Says nothing while the date is still being typed - only once it is complete,
   * or once Continue has been pressed - so the field does not go red at the first
   * digit. `DOB_ERROR` is the one place the wording lives.
   */
  const describeDobProblem = (value: string): string | null => {
    if (!value.trim()) return null;
    if (value.length < 10 && !showDetailErrors) return null;
    return isValidDob(value) ? null : DOB_ERROR;
  };

  // Shown as soon as the field has something in it, or once Continue is pressed.
  const dobError =
    customerDob.trim() || showDetailErrors ? describeDobProblem(customerDob) : null;

  const emailError =
    customerEmail.trim().length > 0 && !isPlausibleEmail(customerEmail)
      ? "Enter a complete email address, like customer@domain.com."
      : null;

  const nameError =
    showDetailErrors && !customerName.trim() ? "Customer name is required." : null;

  /**
   * Whether every required field has something in it.
   *
   * This is what greys the button out: with a field still blank there is nothing
   * to correct and no message to show, so a disabled button is honest. Presence
   * only - a filled-in but impossible date leaves the button live, because that
   * is a mistake the form has to be able to tell staff about, and a dead button
   * cannot.
   */
  const requiredDetailsFilled = Boolean(
    customerName.trim()
  );

  /**
   * Whether the mobile number is a complete one.
   *
   * The input strips anything that is not a digit and stops at ten, so a short
   * value is a half-typed number rather than a wrong one - there is nothing to
   * explain, and the placeholder already asks for ten digits. Matches the gate the
   * food walk-in screen already had on the same button.
   */
  const phoneComplete = customerPhone.trim().length === 10;

  // Whether the step may actually advance: filled *and* valid.
  const customerDetailsComplete =
    customerName.trim() &&
    (!customerDob.trim() || isValidDob(customerDob)) &&
    (!customerEmail.trim() || isPlausibleEmail(customerEmail));

  const handleDobChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const formatted = handleDobInput(e.target.value);
    setCustomerDob(formatted);
  };

  const selectedDurationLabel = useMemo(() => {
    const duration = allDurations.find(d => d.value === selectedDuration);
    return duration?.label || "";
  }, [selectedDuration, allDurations]);

  const modalSteps = mode === "session"
    ? [
        { num: 1, label: "Device" },
        { num: 3, label: "Customer" },
        { num: 4, label: "Confirm" }
      ]
    : [
        { num: 1, label: "Device" },
        { num: 2, label: "Slot" },
        { num: 3, label: "Customer" },
        { num: 4, label: "Confirm" }
      ];

  return (
    <div className="min-h-screen bg-[var(--background)] text-white p-4 md:p-8">
      <div className="max-w-6xl mx-auto space-y-5">
        {/* Top Bar: Cancel / Back + Progress Stepper */}
        <div className="relative flex flex-wrap items-center justify-between gap-4">
          <Button
            size="sm"
            onClick={() => {
              if (step === 4) {
                setStep(3);
              } else if (step === 3 && mode === "session") {
                setStep(1);
              } else if (step > 1) {
                setStep(step - 1);
              } else {
                router.push("/admin/bookings");
              }
            }}
            className="bg-gradient-primary hover:bg-gradient-primary-hover text-[var(--button-text)] font-black"
          >
            <ArrowLeft className="h-4 w-4 mr-2" />
            {step > 1 ? "Back" : "Cancel"}
          </Button>

          <div className="flex flex-1 items-center justify-center gap-2 select-none sm:absolute sm:left-1/2 sm:w-max sm:-translate-x-1/2 sm:gap-3">
            {modalSteps.map((s, idx) => {
              const isCompleted = step > s.num;
              const isActive = step === s.num;
              return (
                <div key={s.num} className="flex items-center gap-2 sm:gap-3">
                  <div className="flex items-center gap-2">
                    <span
                      className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-black transition-colors ${
                        isCompleted || isActive
                          ? "bg-primary text-black"
                          : "border border-zinc-700 bg-[#151619] text-zinc-400"
                      }`}
                    >
                      {isCompleted ? <Check className="h-3.5 w-3.5 stroke-[3]" /> : idx + 1}
                    </span>
                    <span
                      className={`text-xs font-bold sm:text-sm ${
                        isActive ? "text-primary" : isCompleted ? "text-zinc-200" : "text-zinc-500"
                      }`}
                    >
                      {s.label}
                    </span>
                  </div>
                  {idx < modalSteps.length - 1 && (
                    <span className={`h-px w-6 sm:w-10 ${step > s.num ? "bg-primary" : "bg-zinc-800"}`} />
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {step !== 4 && (
          <div className="flex flex-col overflow-hidden rounded-2xl border border-zinc-800 bg-[#0d0e10] text-white">
            <div className="space-y-5 px-5 py-5 sm:px-7 sm:py-6">
                {/* Mode Toggle on Step 1 */}
                {step === 1 && (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {([
                      {
                        value: "session" as const,
                        icon: Zap,
                        title: "Walk-In Now",
                        detail: "No time slot needed. The customer is checked in now and billed based on actual play time."
                      },
                      {
                        value: "advance" as const,
                        icon: CalendarDays,
                        title: "Advance Booking",
                        detail: "Book a slot for later. Choose a date, time and duration, and the price is known upfront."
                      }
                    ]).map((option) => {
                      const isSelected = mode === option.value;
                      const IconComp = option.icon;
                      return (
                        <button
                          key={option.value}
                          type="button"
                          onClick={() => {
                            setMode(option.value);
                            setPendingDeviceSelection(null);
                          }}
                          className={`flex items-start gap-3.5 rounded-xl border-2 p-4 text-left transition-all ${
                            isSelected
                              ? "border-primary bg-primary/[0.07] shadow-[0_0_24px_rgba(245,184,0,0.12)]"
                              : "border-zinc-800 bg-[#141518] hover:border-zinc-700"
                          }`}
                        >
                          <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl border ${
                            isSelected ? "border-primary/40 bg-primary/15 text-primary" : "border-zinc-800 bg-[#0d0e10] text-zinc-400"
                          }`}>
                            <IconComp className="h-5 w-5" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className={`text-sm font-black tracking-tight ${isSelected ? "text-primary" : "text-white"}`}>
                              {option.title}
                            </p>
                            <p className="mt-0.5 text-xs leading-relaxed text-zinc-400">{option.detail}</p>
                          </div>
                          {isSelected && (
                            <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-primary text-black">
                              <Check className="h-3.5 w-3.5 stroke-[3]" />
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Step 1: Device Selection */}
                {step === 1 && (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between gap-3">
                      <h2 className="flex items-center gap-2 text-sm font-black uppercase tracking-wider text-white">
                        <Layers3 className="h-4 w-4 text-primary" />
                        Select Device Type
                      </h2>
                      <div className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-[#141518] p-1">
                        <button
                          type="button"
                          aria-label="Grid view"
                          onClick={() => setDeviceViewMode("grid")}
                          className={`grid h-7 w-7 place-items-center rounded-md transition-colors ${
                            deviceViewMode === "grid" ? "bg-primary text-black" : "text-zinc-400 hover:text-white"
                          }`}
                        >
                          <LayoutGrid className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          aria-label="List view"
                          onClick={() => setDeviceViewMode("list")}
                          className={`grid h-7 w-7 place-items-center rounded-md transition-colors ${
                            deviceViewMode === "list" ? "bg-primary text-black" : "text-zinc-400 hover:text-white"
                          }`}
                        >
                          <List className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    {loadingDevices ? (
                      <div className="flex h-64 items-center justify-center">
                        <BreakpointLoader size="lg" />
                      </div>
                    ) : deviceLoadError ? (
                      <div className="rounded-xl border border-red-500/30 bg-red-500/5 p-6 text-center">
                        <p className="font-bold text-red-400">Could not load device types</p>
                        <p className="mt-2 text-sm text-muted-content">{deviceLoadError}</p>
                        <Button type="button" variant="outline" className="mt-4" onClick={loadDeviceTypes}>
                          <RefreshCw className="mr-2 h-4 w-4" /> Try again
                        </Button>
                      </div>
                    ) : deviceTypes.length === 0 ? (
                      <div className="rounded-xl border border-zinc-800 bg-[#151619] p-6 text-center">
                        <p className="font-bold text-muted-content">No active device types available</p>
                        <p className="mt-2 text-sm text-muted-content">Activate a device type in Device Configuration, then try again.</p>
                        <Button type="button" variant="outline" className="mt-4" onClick={loadDeviceTypes}>
                          <RefreshCw className="mr-2 h-4 w-4" /> Refresh
                        </Button>
                      </div>
                    ) : (() => {
                      const visibleDeviceTypes = [...deviceTypes]
                        .filter((deviceType) => {
                          const totalCount = Number(deviceType.total_devices_count ?? deviceType.available_devices_count ?? 0);
                          return totalCount > 0;
                        })
                        .sort((a, b) => String(a.display_name || a.name || "").localeCompare(
                          String(b.display_name || b.name || ""),
                          undefined,
                          { sensitivity: "base", numeric: true }
                        ));

                      if (visibleDeviceTypes.length === 0) {
                        return (
                          <div className="rounded-xl border border-zinc-800 bg-[#151619] p-6 text-center">
                            <p className="font-bold text-muted-content">
                              No configured devices found
                            </p>
                            <p className="mt-2 text-sm text-muted-content">
                              Add stations in Devices first, then try again.
                            </p>
                            <Button type="button" variant="outline" className="mt-4" onClick={loadDeviceTypes}>
                              <RefreshCw className="mr-2 h-4 w-4" /> Refresh
                            </Button>
                          </div>
                        );
                      }

                      return (
                        <div className={deviceViewMode === "grid" ? "grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3" : "space-y-2.5"}>
                          {visibleDeviceTypes.map((deviceType) => {
                            const bookingNow = mode === "session";
                            const availableCount = bookingNow
                              ? deviceType.available_devices_count || 0
                              : deviceType.total_devices_count ?? deviceType.available_devices_count ?? 0;
                            const isAvailable = availableCount > 0;
                            const canPick = isAvailable || !bookingNow;
                            const isSnookerOrPool = /(snooker|pool)/i.test(String(deviceType.name || deviceType.display_name || ""));

                            const renderThumbnail = () => (
                              <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-zinc-800 bg-[#0d0e10]">
                                {deviceType.image_url ? (
                                  <img src={deviceType.image_url} alt={deviceType.display_name} className="h-full w-full object-cover" />
                                ) : isSnookerOrPool ? (
                                  <img src="/snooker-accessory-icon.png" alt="" className="h-8 w-8 object-contain" />
                                ) : (
                                  <Gamepad2 className="h-6 w-6 text-primary/80" />
                                )}
                              </div>
                            );

                            if (requiresIndividualStationSelection(deviceType.name)) {
                              const typeStations = [...(stationsByType[deviceType.id] || [])]
                                .sort((a, b) =>
                                  stationDisplayLabel(deviceType.name, deviceType.display_name, a.station_number).localeCompare(
                                    stationDisplayLabel(deviceType.name, deviceType.display_name, b.station_number),
                                    undefined,
                                    { sensitivity: "base", numeric: true }
                                  )
                                );
                              if (!loadingWalkInStations && typeStations.length === 0) {
                                return null;
                              }
                              return (
                                <Fragment key={`stations-${deviceType.id}`}>
                                  {loadingWalkInStations ? (
                                    <div className="rounded-xl border border-zinc-800 bg-[#151619] p-4 text-sm text-zinc-400">
                                      Loading {deviceType.display_name} stations…
                                    </div>
                                  ) : typeStations.map((station) => {
                                    const stationCanPick = bookingNow ? !station.isOccupied : true;
                                    const isSelected =
                                      (pendingDeviceSelection?.deviceType?.id === deviceType.id && pendingDeviceSelection?.stationId === station.id) ||
                                      (!pendingDeviceSelection && selectedDeviceType?.id === deviceType.id && selectedWalkInStationId === station.id);
                                    return (
                                      <button
                                        key={station.id}
                                        type="button"
                                        disabled={!stationCanPick}
                                        onClick={() => stationCanPick && setPendingDeviceSelection({ deviceType, stationId: station.id })}
                                        onDoubleClick={() => stationCanPick && handleSelectDeviceType(deviceType, station.id)}
                                        className={`flex w-full items-center gap-3.5 rounded-xl border p-3.5 text-left transition-all ${
                                          !stationCanPick
                                            ? "cursor-not-allowed border-zinc-800/60 bg-[#121316] opacity-45"
                                            : isSelected
                                              ? "border-primary bg-primary/[0.07] shadow-[0_0_20px_rgba(245,184,0,0.12)]"
                                              : "border-zinc-800 bg-[#151619] hover:border-zinc-600"
                                        }`}
                                      >
                                        {renderThumbnail()}
                                        <div className="min-w-0 flex-1">
                                          <div className="flex items-start justify-between gap-2">
                                            <div className="min-w-0 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                                              {(() => {
                                                const stationLabel = stationDisplayLabel(deviceType.name, deviceType.display_name, station.station_number);
                                                const numberedStation = stationLabel.match(/^(.*?\s)(\d+)$/);
                                                return numberedStation ? (
                                                  <>
                                                    <span className="text-sm font-semibold leading-snug text-slate-100">
                                                      {numberedStation[1].trim()}
                                                    </span>
                                                    <span className="shrink-0 text-base font-black leading-none text-amber-400">
                                                      #{Number(numberedStation[2])}
                                                    </span>
                                                  </>
                                                ) : (
                                                  <span className="text-sm font-semibold leading-snug text-slate-100">
                                                    {stationLabel}
                                                  </span>
                                                );
                                              })()}
                                            </div>
                                            <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border ${
                                              isSelected ? "border-primary bg-primary text-black" : "border-zinc-600"
                                            }`}>
                                              {isSelected && <Check className="h-3 w-3 stroke-[3]" />}
                                            </span>
                                          </div>
                                          <div className="mt-1 flex flex-wrap items-center gap-2">
                                            <span className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-black uppercase ${
                                              stationCanPick
                                                ? "bg-emerald-500/15 text-emerald-300"
                                                : "bg-red-500/15 text-red-400"
                                            }`}>
                                              {bookingNow ? (station.isOccupied ? "In Use" : "1 Available") : (station.isOccupied ? "In Use Now" : "Available")}
                                            </span>
                                          </div>
                                          <p className="mt-1.5 text-xs text-zinc-400">
                                            <span className="text-base font-black text-primary">₹{Number(deviceType.regular_hourly_rate)}</span> / hour
                                          </p>
                                        </div>
                                      </button>
                                    );
                                  })}
                                </Fragment>
                              );
                            }

                            const isSelected =
                              (pendingDeviceSelection?.deviceType?.id === deviceType.id && !pendingDeviceSelection?.stationId) ||
                              (!pendingDeviceSelection && selectedDeviceType?.id === deviceType.id && !selectedWalkInStationId);

                            return (
                              <button
                                key={deviceType.id}
                                type="button"
                                disabled={!canPick}
                                onClick={() => canPick && setPendingDeviceSelection({ deviceType })}
                                onDoubleClick={() => canPick && handleSelectDeviceType(deviceType)}
                                className={`flex w-full items-center gap-3.5 rounded-xl border p-3.5 text-left transition-all ${
                                  !canPick
                                    ? "cursor-not-allowed border-zinc-800/60 bg-[#121316] opacity-45"
                                    : isSelected
                                      ? "border-primary bg-primary/[0.07] shadow-[0_0_20px_rgba(245,184,0,0.12)]"
                                      : "border-zinc-800 bg-[#151619] hover:border-zinc-600"
                                }`}
                              >
                                {renderThumbnail()}
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-start justify-between gap-2">
                                    <p className="truncate text-sm font-black text-white">{deviceType.display_name}</p>
                                    <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border ${
                                      isSelected ? "border-primary bg-primary text-black" : "border-zinc-600"
                                    }`}>
                                      {isSelected && <Check className="h-3 w-3 stroke-[3]" />}
                                    </span>
                                  </div>
                                  <p className="mt-0.5 flex items-center gap-1 text-[11px] text-zinc-400">
                                    <Users className="h-3 w-3" />
                                    {deviceType.included_players} Included · Max {deviceType.max_players}
                                  </p>
                                  <div className="mt-1 flex items-center justify-between gap-2">
                                    <span className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-black uppercase ${
                                      isAvailable ? "bg-emerald-500/15 text-emerald-300" : "bg-red-500/15 text-red-400"
                                    }`}>
                                      {bookingNow && !isAvailable ? "In Use" : `${availableCount} Available`}
                                    </span>
                                  </div>
                                  <p className="mt-1 text-xs text-zinc-400">
                                    <span className="text-base font-black text-primary">₹{Number(deviceType.regular_hourly_rate)}</span> / hour
                                  </p>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      );
                    })()}
                  </div>
                )}

                {/* Step 2: Slot Selection */}
                {step === 2 && selectedDeviceType && (
                  <div className="space-y-5">
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-[#151619] px-4 py-3 text-sm">
                      <span className="text-zinc-400">
                        Selected Device:{" "}
                        <span className="font-black text-white">{selectedDeviceType.display_name}</span>
                        {requiresIndividualStationSelection(selectedDeviceType.name) && selectedWalkInStationId && (
                          <span className="ml-1.5 font-bold text-primary">
                            · {(stationsByType[selectedDeviceType.id] || []).find((station) => station.id === selectedWalkInStationId)?.station_number}
                          </span>
                        )}
                      </span>
                      <span className="font-black text-primary">₹{Number(selectedDeviceType.regular_hourly_rate)} / hour</span>
                    </div>

                    <div className="space-y-2.5">
                      <h3 className="text-xs font-black uppercase tracking-widest text-zinc-400">Select Date</h3>
                      <DateSelector selected={selectedDate} onSelect={setSelectedDate} />
                    </div>

                    <div className="grid grid-cols-1 items-start gap-5 md:grid-cols-2">
                      <div className="space-y-2.5">
                        <h3 className="text-xs font-black uppercase tracking-widest text-zinc-400">Duration</h3>
                        <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
                          {filteredDurations.map((duration) => {
                            const isSelected = selectedDuration === duration.value;
                            const price = calculatePrice(hourlyRateForPlayerCount(selectedDeviceType.name, Number(selectedDeviceType.regular_hourly_rate) || 0, selectedDeviceType.single_player_hourly_rate, playerCount), duration.value);
                            return (
                              <button
                                key={duration.value}
                                type="button"
                                onClick={() => setSelectedDuration(duration.value)}
                                className={`w-full rounded-xl border p-3 text-left transition-all ${
                                  isSelected
                                    ? "border-transparent bg-gradient-primary text-black shadow-[0_4px_20px_rgba(255,193,7,0.3)]"
                                    : "border-zinc-800 bg-[#151619] text-zinc-300 hover:border-primary/50"
                                }`}
                              >
                                <div className="flex items-center justify-between">
                                  <span className="text-sm font-bold">{duration.label}</span>
                                  <span className={`text-xs font-black ${isSelected ? "text-black" : "text-primary"}`}>
                                    ₹{price}
                                  </span>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="space-y-2.5">
                        <h3 className="text-xs font-black uppercase tracking-widest text-zinc-400">Start Time</h3>
                        {loadingSlots ? (
                          <div className="flex h-72 flex-col items-center justify-center">
                            <BreakpointLoader size="md" text="Checking availability..." />
                          </div>
                        ) : availableStartTimesForDate.length === 0 ? (
                          <div className="flex h-72 flex-col items-center justify-center gap-2 px-4 text-center">
                            <Clock className="h-8 w-8 text-zinc-700" />
                            <p className="text-sm font-bold text-zinc-400">No time slots available</p>
                            <p className="text-xs text-zinc-500">Try selecting a different date or duration</p>
                          </div>
                        ) : (
                          <div
                            className="max-h-72 space-y-1.5 overflow-y-auto pr-1"
                            onMouseLeave={() => setHoveredStartTime(null)}
                          >
                            {availableStartTimesForDate.map((time) => {
                              const isAvailable = availableStartTimes.has(time);
                              const isHalfHourFree = availableHalfHourTimes.has(time);
                              const isSelected = selectedStartTime ? isTimeSlotWithinRange(time, selectedStartTime, selectedDuration) : false;
                              const isHoveredRange = !isSelected && hoveredStartTime
                                ? isTimeSlotWithinRange(time, hoveredStartTime, selectedDuration)
                                : false;
                              const happyHourCheck = checkSlotHasHappyHour(time);
                              const fullEndTime = selectedDuration > 30 ? calculateEndTime(time, selectedDuration) : null;

                              return (
                                <button
                                  key={time}
                                  type="button"
                                  disabled={!isAvailable}
                                  onMouseEnter={() => {
                                    if (isAvailable) setHoveredStartTime(time);
                                    else setHoveredStartTime(null);
                                  }}
                                  onClick={() => {
                                    setSelectedStartTime(time);
                                    setTimeout(() => {
                                      proceedButtonRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
                                    }, 100);
                                  }}
                                  className={`w-full rounded-xl border p-3 text-left text-sm font-bold transition-all ${
                                    isSelected
                                      ? "border-transparent bg-gradient-primary text-black shadow-[0_4px_20px_rgba(255,193,7,0.3)]"
                                      : isHoveredRange
                                        ? "border-primary/70 bg-primary/15 text-primary"
                                        : !isAvailable
                                          ? isHalfHourFree
                                            ? "cursor-not-allowed border-zinc-800/70 bg-zinc-900/40 text-zinc-400"
                                            : "cursor-not-allowed border-zinc-900 bg-zinc-950/30 text-zinc-700"
                                          : "border-zinc-800 bg-[#151619] text-zinc-300 hover:border-primary/50"
                                  }`}
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span>{time} - {calculateEndTime(time, 30)}</span>
                                    <div className="flex items-center gap-2">
                                      {isAvailable && fullEndTime && !isSelected && (
                                        <span className="text-[11px] font-bold text-zinc-400">→ {fullEndTime}</span>
                                      )}
                                      {!isAvailable && !isSelected && (
                                        <span className={`text-[10px] font-bold uppercase tracking-wider ${isHalfHourFree ? "text-zinc-500" : "text-zinc-700"}`}>
                                          {isHalfHourFree ? `Free (< ${selectedDurationLabel})` : "Booked"}
                                        </span>
                                      )}
                                      {happyHourCheck.hasHappyHour && !isSelected && (
                                        <span className="rounded-full border border-yellow-400/30 bg-yellow-400/20 px-2 py-0.5 text-xs font-black text-yellow-400">
                                          {happyHourCheck.discount}% OFF
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>

                    <div ref={proceedButtonRef} className="flex flex-col-reverse gap-3 border-t border-zinc-800 pt-4 sm:flex-row sm:items-center sm:justify-between">
                      <Button
                        type="button"
                        onClick={() => setStep(1)}
                        className="h-11 border border-primary bg-transparent px-5 font-black uppercase text-xs text-primary hover:bg-primary/10"
                      >
                        <ArrowLeft className="mr-2 h-4 w-4" /> Back to Device
                      </Button>
                      <Button
                        type="button"
                        disabled={!selectedDate || !selectedStartTime || loadingSlots}
                        onClick={() => {
                          setStep(3);
                          setShowFullRegistrationFields(false);
                        }}
                        className="h-11 bg-gradient-primary px-6 font-black uppercase text-xs text-[var(--button-text)] hover:bg-gradient-primary-hover"
                      >
                        Continue to Customer <ChevronRight className="ml-1.5 h-4 w-4 stroke-[3]" />
                      </Button>
                    </div>
                  </div>
                )}

                {/* Step 3: Progressive Customer Profile Form */}
                {step === 3 && selectedDeviceType && (mode === "session" || selectedStartTime) && (
                  <div className="mx-auto max-w-3xl space-y-5">
                    {!showFullRegistrationFields ? (
                      <div className="space-y-5">
                        {/* Banner */}
                        <div className="flex items-center justify-between gap-4 rounded-xl border border-zinc-800 bg-[linear-gradient(120deg,#17191d,#111215)] p-4">
                          <div className="flex items-center gap-3.5">
                            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-primary/35 bg-primary/10 text-primary">
                              <Users className="h-5 w-5" />
                            </span>
                            <div>
                              <h3 className="text-base font-black tracking-tight text-white">Walk-In Profile Identification</h3>
                              <p className="text-xs text-zinc-400">
                                Find an existing customer by name or mobile, or verify their details to load the profile.
                              </p>
                            </div>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-[1fr_auto_1fr]">
                          {/* Left: Find by Name */}
                          <div className="space-y-2">
                            <Label htmlFor="name-search" className="flex items-center gap-1.5 text-xs font-bold text-zinc-200">
                              <User className="h-3.5 w-3.5 text-zinc-400" />
                              Find by Name
                            </Label>
                            <Input
                              id="name-search"
                              type="text"
                              placeholder={`Type ${CUSTOMER_NAME_MIN_CHARS} letters or more to search customer...`}
                              value={nameSearch}
                              onChange={(e) => setNameSearch(e.target.value)}
                              {...nameSuggestions.inputProps}
                              className="h-11 rounded-xl border-zinc-800 bg-[#151619] px-3 text-sm text-white focus-visible:ring-primary"
                            />
                            <CustomerSuggestions state={nameSuggestions} typedName={nameSearch} />
                          </div>

                          <div className="hidden items-center justify-center pt-7 md:flex">
                            <span className="grid h-8 w-8 place-items-center rounded-full border border-zinc-800 bg-[#151619] text-[10px] font-black text-zinc-400">
                              OR
                            </span>
                          </div>

                          {/* Right: Mobile Number Lookup */}
                          <form id="walkin-phone-lookup-form" onSubmit={handleCustomerPhoneLookup} className="space-y-2">
                            <Label htmlFor="phone" className="flex items-center gap-1.5 text-xs font-bold text-zinc-200">
                              <Phone className="h-3.5 w-3.5 text-zinc-400" />
                              Mobile Number <span className="text-red-500">*</span>
                            </Label>
                            <div className="flex items-center gap-2">
                              <span className="flex h-11 shrink-0 items-center rounded-xl border border-zinc-800 bg-[#151619] px-3 text-xs font-black text-zinc-300">
                                +91
                              </span>
                              <Input
                                id="phone"
                                type="tel"
                                required
                                maxLength={10}
                                placeholder="Enter 10-digit number"
                                value={customerPhone}
                                onChange={(e) => setCustomerPhone(e.target.value.replace(/\D/g, ""))}
                                {...phoneSuggestions.inputProps}
                                className="h-11 rounded-xl border-zinc-800 bg-[#151619] font-mono text-sm tracking-wider text-white focus-visible:ring-primary"
                              />
                            </div>
                            {!phoneSuggestions.suggestions[0] && !(customerName && phoneComplete) && (
                              <CustomerSuggestions state={phoneSuggestions} typedPhone={customerPhone} />
                            )}
                          </form>
                        </div>

                        {/* Highlighted Existing Profile Match (when matched from suggestions or back-nav) */}
                        {(phoneSuggestions.suggestions[0] || (customerName && phoneComplete)) && (() => {
                          const matched = phoneSuggestions.suggestions[0] || { name: customerName, phone: customerPhone };
                          return (
                            <div className="space-y-2 rounded-xl border border-primary/40 bg-[#151619] p-3.5">
                              <div className="flex items-center justify-between gap-2">
                                <span className="flex items-center gap-1.5 text-xs font-black text-primary">
                                  <User className="h-3.5 w-3.5" />
                                  Existing Profile Found
                                </span>
                                <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-bold text-emerald-300">
                                  ✓ Existing Customer
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-zinc-800 bg-[#0d0e10] p-3">
                                <div className="flex items-center gap-3">
                                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-primary/15 text-sm font-black text-primary">
                                    {(matched.name || "C").trim().charAt(0).toUpperCase() || "C"}
                                  </span>
                                  <div>
                                    <p className="text-sm font-bold text-white">{matched.name}</p>
                                    <p className="font-mono text-xs text-zinc-400">+91 {matched.phone}</p>
                                  </div>
                                </div>
                                <Button
                                  type="button"
                                  size="sm"
                                  disabled={checkingProfile}
                                  onClick={() => {
                                    setCustomerPhone(matched.phone);
                                    void loadCustomerProfile(matched.phone);
                                  }}
                                  className="border border-primary/50 bg-primary/10 text-xs font-black text-primary hover:bg-primary hover:text-black"
                                >
                                  ✓ Use This Profile
                                </Button>
                              </div>
                            </div>
                          );
                        })()}

                        <div className="flex flex-col-reverse gap-3 pt-1 sm:flex-row">
                          <Button
                            type="button"
                            onClick={() => setStep(mode === "session" ? 1 : 2)}
                            className="h-12 border border-primary bg-transparent px-6 font-black uppercase text-xs text-primary hover:bg-primary/10"
                          >
                            <ArrowLeft className="mr-2 h-4 w-4" /> Back
                          </Button>
                          <Button
                            type="submit"
                            form="walkin-phone-lookup-form"
                            disabled={checkingProfile || !phoneComplete}
                            className="flex h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-primary text-xs font-black uppercase text-[var(--button-text)] shadow-xl hover:bg-gradient-primary-hover disabled:opacity-50"
                          >
                            {checkingProfile ? <Loader2 className="h-4 w-4 animate-spin text-black" /> : "Verify Customer Profile"}
                            <ChevronRight className="h-4 w-4 stroke-[3]" />
                          </Button>
                        </div>

                        <div className="flex items-center justify-center gap-2 border-t border-zinc-800/80 pt-3 text-xs text-zinc-400">
                          <ShieldCheck className="h-4 w-4 text-zinc-500" />
                          <span>Instantly look up existing customers and start a walk-in booking.</span>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-5 rounded-xl border border-zinc-800 bg-[#151619] p-5">
                        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 pb-4">
                          <div>
                            <h3 className="text-base font-black uppercase tracking-tight text-white">Walk-In Account Signup</h3>
                            <p className="text-xs text-zinc-400">Complete the customer&apos;s details to continue.</p>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="rounded-lg border border-zinc-800 bg-[#0d0e10] px-3 py-1.5 font-mono text-xs font-black text-primary">
                              +91 {customerPhone}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                setShowFullRegistrationFields(false);
                                setActiveSubscription(null);
                              }}
                              className="flex h-8 items-center gap-1.5 rounded-lg border border-zinc-800 bg-[#0d0e10] px-3 text-xs font-black uppercase text-zinc-400 hover:text-primary"
                            >
                              <RefreshCw className="h-3 w-3" /> Change
                            </button>
                          </div>
                        </div>

                        <form onSubmit={handleManualRegistrationSubmit} className="space-y-4" noValidate>
                          <div className="space-y-2">
                            <Label htmlFor="name" className="flex items-center gap-1.5 text-xs font-bold text-zinc-200">
                              <User className="h-3.5 w-3.5 text-zinc-400" /> Customer Name *
                            </Label>
                            <Input
                              id="name"
                              required
                              type="text"
                              value={customerName}
                              onChange={(e) => setCustomerName(e.target.value)}
                              placeholder="Enter customer's full name"
                              aria-invalid={!!nameError}
                              aria-describedby={nameError ? "name-error" : undefined}
                              className={`h-11 rounded-xl bg-[#0d0e10] text-sm text-white focus-visible:ring-primary ${nameError ? "border-red-500/70" : "border-zinc-800"}`}
                            />
                            {nameError && <p id="name-error" className="text-xs font-bold text-red-400">{nameError}</p>}
                          </div>

                          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <div className="space-y-2">
                              <Label htmlFor="dob" className="flex items-center gap-1.5 text-xs font-bold text-zinc-200">
                                <Cake className="h-3.5 w-3.5 text-zinc-400" /> Date of Birth (optional)
                              </Label>
                              <Input
                                id="dob"
                                type="text"
                                placeholder="DD-MM-YYYY"
                                maxLength={10}
                                value={customerDob}
                                onChange={handleDobChange}
                                aria-invalid={!!dobError}
                                aria-describedby={dobError ? "dob-error" : undefined}
                                className={`h-11 rounded-xl bg-[#0d0e10] font-mono text-sm text-white focus-visible:ring-primary ${dobError ? "border-red-500/70" : "border-zinc-800"}`}
                              />
                              {dobError && <p id="dob-error" className="text-xs font-bold text-red-400">{dobError}</p>}
                            </div>

                            <div className="space-y-2">
                              <Label htmlFor="email" className="flex items-center gap-1.5 text-xs font-bold text-zinc-200">
                                <Mail className="h-3.5 w-3.5 text-zinc-400" /> Email (optional)
                              </Label>
                              <Input
                                id="email"
                                type="email"
                                value={customerEmail}
                                onChange={(e) => setCustomerEmail(e.target.value)}
                                placeholder="customer@domain.com"
                                aria-invalid={!!emailError}
                                aria-describedby={emailError ? "email-error" : undefined}
                                className={`h-11 rounded-xl bg-[#0d0e10] text-sm text-white focus-visible:ring-primary ${emailError ? "border-red-500/70" : "border-zinc-800"}`}
                              />
                              {emailError && <p id="email-error" className="text-xs font-bold text-red-400">{emailError}</p>}
                            </div>
                          </div>

                          <div className="flex flex-col-reverse gap-3 pt-2 sm:flex-row">
                            <Button
                              type="button"
                              onClick={() => setShowFullRegistrationFields(false)}
                              className="h-12 border border-primary bg-transparent px-6 font-black uppercase text-xs text-primary hover:bg-primary/10"
                            >
                              <ArrowLeft className="mr-2 h-4 w-4" /> Back
                            </Button>
                            <Button
                              type="submit"
                              disabled={!requiredDetailsFilled}
                              className="flex h-12 flex-1 items-center justify-center gap-1.5 rounded-xl bg-gradient-primary text-xs font-black uppercase text-[var(--button-text)] shadow-lg hover:bg-gradient-primary-hover disabled:opacity-50"
                            >
                              Proceed to Confirm <ChevronRight className="h-4 w-4 stroke-[3]" />
                            </Button>
                          </div>
                        </form>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Bottom Selected Device Bar on Step 1 */}
              {step === 1 && (() => {
                const activeChoice = pendingDeviceSelection || (selectedDeviceType ? { deviceType: selectedDeviceType, stationId: selectedWalkInStationId || undefined } : null);
                const activeDevice = activeChoice?.deviceType;
                const activeStation = activeChoice?.stationId
                  ? (stationsByType[activeDevice?.id] || []).find((s) => s.id === activeChoice.stationId)
                  : null;
                const activeTitle = activeDevice
                  ? (activeStation
                      ? stationDisplayLabel(activeDevice.name, activeDevice.display_name, activeStation.station_number)
                      : activeDevice.display_name)
                  : null;

                return (
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-800 bg-[#121316] px-5 py-3.5 sm:px-7">
                    <div className="flex min-w-0 items-center gap-3">
                      {activeDevice ? (
                        <>
                          <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-zinc-800 bg-[#0d0e10]">
                            {activeDevice.image_url ? (
                              <img src={activeDevice.image_url} alt={activeTitle || ""} className="h-full w-full object-cover" />
                            ) : (
                              <Gamepad2 className="h-5 w-5 text-primary" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">Selected Device</p>
                            {(() => {
                              const numberedActive = activeTitle?.match(/^(.*?\s)(\d+)$/);
                              return numberedActive ? (
                                <p className="flex flex-wrap items-baseline gap-x-2 text-sm font-semibold text-slate-100">
                                  <span>{numberedActive[1].trim()}</span>
                                  <span className="text-base font-black leading-none text-amber-400">
                                    #{Number(numberedActive[2])}
                                  </span>
                                </p>
                              ) : (
                                <p className="text-sm font-semibold text-slate-100">{activeTitle}</p>
                              );
                            })()}
                          </div>
                          <div className="hidden items-center gap-3 border-l border-zinc-800 pl-3 text-xs text-zinc-400 sm:flex">
                            <span>{activeDevice.included_players} Included · Max {activeDevice.max_players}</span>
                            <span className="text-sm font-black text-primary">₹{Number(activeDevice.regular_hourly_rate)} / hour</span>
                          </div>
                        </>
                      ) : (
                        <p className="text-xs font-medium text-zinc-400">
                          Select a device or table above to continue.
                        </p>
                      )}
                    </div>
                    <Button
                      type="button"
                      disabled={!activeChoice}
                      onClick={() => activeChoice && handleSelectDeviceType(activeChoice.deviceType, activeChoice.stationId)}
                      className="h-11 bg-gradient-primary px-6 font-black text-xs text-[var(--button-text)] hover:bg-gradient-primary-hover disabled:opacity-40"
                    >
                      {mode === "session" ? "Continue to Customer" : "Continue to Slot"}
                      <ChevronRight className="ml-1.5 h-4 w-4 stroke-[3]" />
                    </Button>
                  </div>
                );
              })()}
          </div>
        )}

        {/* Step 4: Confirmation Summary Panel */}
        {step === 4 && selectedDeviceType && (mode === "session" || selectedStartTime) && (
          <div className="overflow-hidden rounded-2xl border border-zinc-800 bg-[#0d0e10] text-white">
            <Card className="grid grid-cols-1 gap-3 rounded-none border-0 bg-transparent p-4 shadow-none sm:gap-3.5 sm:p-6 lg:grid-cols-[1.35fr_1fr]">
              {/* Top 2 Summary Cards: Customer Details + Device & Booking */}
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:col-span-2">
                <div className="rounded-xl border border-zinc-800 bg-[#151619] p-3.5">
                  <h3 className="mb-2.5 flex items-center gap-2 text-xs font-black uppercase tracking-wider text-white">
                    <User className="h-4 w-4 text-zinc-300" />
                    Customer Details
                  </h3>
                  <div className="space-y-1.5 text-xs">
                    <div className="flex justify-between gap-4 border-b border-zinc-800/80 pb-1.5">
                      <span className="text-zinc-400">Name</span>
                      <span className="text-right font-bold text-white">{customerName}</span>
                    </div>
                    <div className="flex justify-between gap-4 border-b border-zinc-800/80 pb-1.5">
                      <span className="text-zinc-400">Phone</span>
                      <span className="text-right font-mono font-bold text-white">{customerPhone}</span>
                    </div>
                    <div className="flex justify-between gap-4">
                      <span className="text-zinc-400">Email</span>
                      <span className="break-all text-right font-bold text-white">{customerEmail || "—"}</span>
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border border-zinc-800 bg-[#151619] p-3.5">
                  <h3 className="mb-2.5 flex items-center gap-2 text-xs font-black uppercase tracking-wider text-white">
                    <Layers3 className="h-4 w-4 text-zinc-300" />
                    Device &amp; Booking
                  </h3>
                  <div className="space-y-1.5 text-xs">
                    <div className="flex justify-between gap-4 border-b border-zinc-800/80 pb-1.5">
                      <span className="text-zinc-400">Device / Table</span>
                      <span className="text-right font-bold text-white">
                        {selectedDeviceType.display_name}
                        {requiresIndividualStationSelection(selectedDeviceType.name) && selectedWalkInStationId
                          ? ` · ${(stationsByType[selectedDeviceType.id] || []).find((station) => station.id === selectedWalkInStationId)?.station_number || ""}`
                          : ""}
                      </span>
                    </div>
                    {mode === "advance" && (
                      <div className="flex justify-between gap-4 border-b border-zinc-800/80 pb-1.5">
                        <span className="text-zinc-400">Slot</span>
                        <span className="text-right font-bold text-primary">
                          {selectedDate.toDateString()} · {selectedStartTime} - {endTime} ({selectedDurationLabel})
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between gap-4">
                      <span className="text-zinc-400">Booking Type</span>
                      <span className="text-right font-bold text-white">
                        {mode === "session" ? "Walk-in — Billed on Actual Play" : "Fixed Slot"}
                      </span>
                    </div>
                  </div>
                </div>
              </div>


              {mode === "session" &&
                startMode === "manual" &&
                supportsSplitOrLoserPayMode(selectedDeviceType.name) && (
                  <div className="space-y-2 lg:col-span-2">
                    <Label className="flex items-center gap-2 text-sm font-black uppercase tracking-wider text-white">
                      <Gamepad2 className="h-5 w-5 text-zinc-200" />Play Mode
                    </Label>
                    <div className="space-y-3 rounded-xl border border-zinc-800 bg-[#151619] p-4">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3" role="group" aria-label="Play mode">
                      {([
                        {
                          value: "standard" as const,
                          icon: Gamepad2,
                          title: "Classic Play",
                          detail: "One booking bill based on the player count."
                        },
                        {
                          value: "shared" as const,
                          icon: Users,
                          title: "Shared play",
                          detail: "Add all players, then start a frame for selected players."
                        },
                        {
                          value: "loser_pays" as const,
                          icon: Trophy,
                          title: "Loser Pays",
                          detail: "Track frames — winners pay ₹0, loser pays the frame."
                        }
                      ]).map((option) => {
                        const isSelected = playMode === option.value;
                        const PlayIcon = option.icon;
                        return (
                          <button
                            key={option.value}
                            type="button"
                            aria-pressed={isSelected}
                            onClick={() => setPlayMode(option.value)}
                            className={`relative flex min-h-[78px] items-center gap-4 text-left p-3 rounded-xl border-2 transition-all ${
                              isSelected
                                ? "border-primary bg-primary/10 shadow-[0_0_18px_rgba(250,204,21,0.12)]"
                                : "border-zinc-900 bg-[var(--surface)] hover:border-zinc-700"
                            }`}
                          >
                            <PlayIcon className={`h-7 w-7 shrink-0 ${isSelected ? "text-primary" : "text-zinc-300"}`} />
                            <span className="min-w-0">
                              <span className={`block text-xs font-black uppercase tracking-wide ${isSelected ? "text-primary" : "text-white"}`}>
                                {option.title}
                              </span>
                              <span className="mt-1 block text-[11px] leading-relaxed text-muted-content">
                                {option.detail}
                              </span>
                            </span>
                            {isSelected && <span className="absolute right-3 top-3 grid h-6 w-6 place-items-center rounded-full bg-primary text-black"><Check className="h-4 w-4 stroke-[3]" /></span>}
                          </button>
                        );
                      })}
                    </div>
                    {playMode !== "standard" && (
                      <p className="text-[11px] font-bold text-emerald-400">
                        {playMode === "loser_pays"
                          ? "Add players after check-in, then start Frame 1 and tap who won."
                          : "Participant timers start only after you select players and tap Sit in."}
                      </p>
                    )}
                  </div>
                  </div>
                )}

              {/* Where the bill starts counting from. Sits on the confirm step
                  rather than a step of its own: for most walk-ins the answer is
                  the default, and the desk should not have to pass a screen to
                  agree with it. */}
              {mode === "session" && (
                <div className="grid grid-cols-1 gap-3 lg:col-span-2 lg:grid-cols-[0.82fr_1fr] lg:gap-4">
                  <div className="space-y-2 rounded-xl border border-zinc-800 bg-[#151619] p-3.5">
                    <Label className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-white">
                      <CalendarDays className="h-4 w-4 text-zinc-300" />
                      Session Start
                    </Label>
                    <div className="grid grid-cols-2 gap-2.5">
                      {([
                        {
                          value: "manual" as const,
                          icon: Clock,
                          title: "Set Start Time",
                          detail: "The session starts at a specific time you set."
                        },
                        {
                          value: "now" as const,
                          icon: PersonStanding,
                          title: "On Check-in",
                          detail: "The clock starts when the customer sits down."
                        }
                      ]).map((option) => {
                        const isSelected = startMode === option.value;
                        const StartIcon = option.icon;
                        return (
                          <button
                            key={option.value}
                            type="button"
                            aria-label={`${option.title}. ${option.detail}`}
                            aria-pressed={isSelected}
                            onClick={() => {
                              setStartMode(option.value);
                              if (option.value === "manual" && !manualStart) {
                                setManualStart(arenaNowOnStep());
                              }
                              if (option.value === "now") {
                                setPlannedEnd("");
                              }
                            }}
                            className={`flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-black transition-all ${
                              isSelected
                                ? "border-primary bg-primary text-black shadow-[0_4px_14px_rgba(250,204,21,0.22)]"
                                : "border-zinc-800 bg-[#0d0e10] text-zinc-200 hover:border-zinc-600"
                            }`}
                          >
                            <StartIcon className="h-4 w-4 shrink-0" />
                            <span>{option.title}</span>
                          </button>
                        );
                      })}
                    </div>
                    <p className="text-[11px] text-zinc-400">
                      {startMode === "manual"
                        ? "The session starts at a specific time you set."
                        : "The clock starts when the customer sits down."}
                    </p>
                  </div>

                  {startMode === "manual" && (
                    <div className="space-y-2 animate-in fade-in slide-in-from-top-1 duration-150">
                      <div className="space-y-3 rounded-xl border border-zinc-800 bg-[#151619] p-4">
                      <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 sm:items-end">
                        <Label className="flex items-center gap-2 text-sm font-black uppercase tracking-wider text-white sm:col-span-2">
                          <Clock className="h-5 w-5 text-zinc-200" />Started At
                        </Label>
                        <TimeOfDayField
                          name="walkInStartedAt"
                          label="Session start"
                          defaultValue={manualStart}
                          onChange={setManualStart}
                        />
                        <div className="min-w-0 space-y-2">
                          <Label htmlFor="walk-in-start-date" className="block text-xs font-bold text-secondary-content">
                            Started date
                          </Label>
                          <Input
                            ref={manualStartDateInputRef}
                            id="walk-in-start-date"
                            type="date"
                            min={arenaDateOffset(-1)}
                            max={arenaToday()}
                            value={manualStartDate}
                            onChange={(event) => setManualStartDate(event.target.value)}
                            onClick={(event) => event.currentTarget.showPicker?.()}
                            className="box-border w-full min-w-0 max-w-full cursor-pointer border-zinc-800 bg-[var(--surface)] text-white accent-primary hover:border-primary focus-visible:border-primary focus-visible:ring-1 focus-visible:ring-primary/50"
                            style={{ colorScheme: "dark", width: "100%", maxWidth: "100%", minWidth: 0, boxSizing: "border-box" }}
                          />
                        </div>
                      </div>
                      {manualStartCheck?.ok ? (
                        <p className="text-[11px] font-bold text-emerald-400">
                          Billing from {formatDateForDisplay(manualStartDate)} {formatDbTime(manualStartCheck.start.clock)} ·{" "}
                          {manualStartCheck.start.minutesAgo === 0
                            ? "just now"
                            : `${formatPlayedDuration(manualStartCheck.start.minutesAgo)} of play so far`}
                        </p>
                      ) : (
                        <p className="text-[11px] font-bold text-amber-500">
                          {manualStartCheck?.error}
                        </p>
                      )}
                      </div>
                    </div>
                  )}
                  {startMode === "now" && (
                    <div className="space-y-2">
                      <Label className="flex items-center gap-2 text-sm font-black uppercase tracking-wider text-white">
                        <Clock className="h-5 w-5 text-zinc-200" />Started At
                      </Label>
                      <div className="rounded-xl border border-zinc-800 bg-[#151619] p-4">
                        <p className="text-sm text-zinc-400">The session clock starts when the customer checks in.</p>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* When the customer says they are leaving. Optional, and it buys
                  the floor an honest window instead of the five-hour placeholder
                  - it decides nothing about the money. Only shown once a start
                  time has been typed in, because that is the path that checks the
                  customer in; a planned end on a booking still waiting for check-
                  in would be a promise about a session that has not begun. */}
              {mode === "session" && startMode === "manual" && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-3">
                    <Label className="flex items-center gap-2 text-sm font-black uppercase tracking-wider text-white">
                      <Hourglass className="h-5 w-5 text-zinc-200" />
                      Planned End{" "}
                      <span className="text-muted-content/60">(optional)</span>
                    </Label>
                    {/* The selects cannot be put back to "--" on their own - the
                        placeholder is disabled once a value is set - so without
                        this a time entered by mistake could not be taken off
                        again without leaving the step. */}
                    {plannedEnd && (
                      <button
                        type="button"
                        onClick={() => setPlannedEnd("")}
                        className="text-[11px] font-black uppercase tracking-wide text-zinc-500 transition-colors hover:text-white"
                      >
                        Clear
                      </button>
                    )}
                  </div>

                  <div className="space-y-3 rounded-xl border border-zinc-800 bg-[#151619] p-4">
                  <TimeOfDayField
                    name="walkInPlannedEnd"
                    label="Planned end"
                    defaultValue={plannedEnd}
                    // Half-entered, this field reads as a real time to everything
                    // downstream, so the first click has to land somewhere
                    // sensible: the same half of the day the session started in,
                    // rather than 12-something AM.
                    emptyBase={manualStart || undefined}
                    onChange={setPlannedEnd}
                  />

                  {!plannedEnd ? (
                    <p className="text-[11px] leading-relaxed text-muted-content">
                      When the customer says they are leaving, the station is held until then
                      instead of the 90-minute default (1 hour plus a 30-minute buffer). It
                      does not fix the price — the bill is still worked out at checkout.
                    </p>
                  ) : plannedSessionCheck?.ok ? (
                    <p className="text-[11px] font-bold text-emerald-400">
                      Held until {formatDbTime(plannedSessionCheck.session.end.clock)} ·{" "}
                      {formatPlayedDuration(plannedSessionCheck.session.plannedMinutes)} from{" "}
                      {formatDbTime(plannedSessionCheck.session.start.clock)}
                    </p>
                  ) : (
                    <p className="text-[11px] font-bold text-amber-500">
                      {plannedSessionCheck?.error}
                    </p>
                  )}
                  </div>
                </div>
              )}

                <div className="space-y-2">
                <Label className="flex items-center gap-2 text-sm font-black uppercase text-white tracking-wider">
                  <Users className="h-5 w-5 text-zinc-200" />
                  Assign Player Allocation Count
                </Label>
                <div className="rounded-xl border border-zinc-800 bg-[#151619] p-4">
                <div className="flex items-center justify-between bg-[var(--background)] border border-zinc-900/60 rounded-lg p-3">
                  <p className="text-xs text-secondary-content font-medium">
                    {selectedDeviceType.included_players} included • Max {selectedDeviceType.max_players}
                  </p>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => playerCount > 1 && setPlayerCount(playerCount - 1)}
                      disabled={playerCount <= 1}
                      className="w-7 h-7 rounded-md bg-zinc-900 border border-zinc-800 text-white disabled:opacity-30 flex items-center justify-center transition-colors"
                    >
                      <Minus className="h-3 w-3" />
                    </button>
                    <span className="text-base font-black text-white w-6 text-center font-mono">{playerCount}</span>
                    <button
                      type="button"
                      onClick={() => {
                        if (playerCount >= selectedDeviceType.max_players) {
                          toast.error(`Maximum ${selectedDeviceType.max_players} players only`);
                        } else {
                          setPlayerCount(playerCount + 1);
                        }
                      }}
                      disabled={playerCount >= selectedDeviceType.max_players}
                      className="w-7 h-7 rounded-md bg-gradient-primary text-[var(--button-text)] flex items-center justify-center font-bold active:scale-95 transition-all"
                    >
                      <Plus className="h-3 w-3 stroke-[2.5]" />
                    </button>
                  </div>
                </div>
                </div>
              </div>


              {/* What creating this booking does, and just as importantly what it
                  does not do. Staff have to know the customer is not on a machine
                  yet and that no station is being held for them. */}
              {mode === "session" && startMode === "now" && (
                <div className="bg-blue-950/30 border border-blue-900/40 rounded-xl p-4 space-y-2">
                  <div className="flex items-center gap-2">
                    <Clock className="h-4 w-4 text-blue-400" />
                    <p className="text-xs font-black uppercase tracking-wider text-blue-300">
                      Waiting for check-in
                    </p>
                  </div>
                  <ul className="text-xs text-blue-200/80 space-y-1 leading-relaxed list-disc pl-4">
                    <li>The clock starts at <span className="font-bold">check-in</span>, not now.</li>
                    <li>A station is assigned when the customer checks in, so this booking does not reserve one.</li>
                    <li>The bill is calculated at checkout from the time actually played.</li>
                  </ul>
                </div>
              )}

              {/* The same three facts, for a session that is already running.
                  Every one of them reads differently once a start time has been
                  typed in, and leaving the panel above in place would tell the
                  desk the clock has not started when it has. */}
              {mode === "session" && startMode === "manual" && manualStartCheck?.ok && (
                <div className="bg-emerald-950/25 border border-emerald-900/40 rounded-xl p-4 space-y-2">
                  <div className="flex items-center gap-2">
                    <Info className="h-4 w-4 text-emerald-400" />
                    <p className="text-xs font-black uppercase tracking-wider text-emerald-300">
                      Starts checked in
                    </p>
                  </div>
                  <ul className="text-xs text-emerald-200/80 space-y-1 leading-relaxed list-disc pl-4">
                    <li>
                      The clock starts at{" "}
                      <span className="font-bold">{formatDateForDisplay(manualStartDate)} {formatDbTime(manualStartCheck.start.clock)}</span>,
                      not now.
                    </li>
                    <li>A station is claimed as this booking is created, so one has to be free.</li>
                    {plannedSessionCheck?.ok ? (
                      <li>
                        It is held until{" "}
                        <span className="font-bold">
                          {formatDbTime(plannedSessionCheck.session.end.clock)}
                        </span>{" "}
                        — {formatPlayedDuration(plannedSessionCheck.session.plannedMinutes)} — which
                        is the window the slot and the floor plan will show.
                      </li>
                    ) : (
                      <li>
                        With no planned end the station is held for 90 minutes from now
                        (1 hour plus a 30-minute buffer), which is a placeholder rather than
                        anything the customer said.
                      </li>
                    )}
                    <li>
                      The bill is calculated at checkout from that time to when they actually
                      leave{plannedSessionCheck?.ok ? ", early or late" : ""}.
                    </li>
                  </ul>
                </div>
              )}

              {/* Because no station is held, the floor being full is something
                  the desk can only find out by asking. Stated here so it is read
                  before the booking is taken, rather than at check-in with the
                  customer already waiting. */}
              {mode === "session" && (checkingAvailability || deviceAvailability) && (
                <div
                  className={`flex items-center rounded-xl border p-4 ${
                    deviceAvailability && deviceAvailability.free === 0
                      ? "border-red-900/50 bg-red-950/30"
                      : "border-emerald-900/40 bg-emerald-950/20"
                  }`}
                >
                  {checkingAvailability ? (
                    <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-zinc-400">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Checking {selectedDeviceType.display_name} availability…
                    </p>
                  ) : deviceAvailability && deviceAvailability.free === 0 ? (
                    <div className="space-y-2">
                      <p className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-red-300">
                        <AlertCircle className="h-4 w-4" />
                        Every {selectedDeviceType.display_name} is in use
                      </p>
                      <p className="text-xs leading-relaxed text-red-200/80">
                        All {deviceAvailability.total} stations are occupied right now. You can
                        still book this customer in, but they will not be able to check in until
                        one frees up.
                      </p>
                      {deviceAvailability.inUse.length > 0 && (
                        <ul className="space-y-1 pl-4 text-xs text-red-200/70 list-disc">
                          {deviceAvailability.inUse.map((station) => (
                            <li key={`${station.stationNumber}-${station.bookingNumber}`}>
                              Station {station.stationNumber || "?"}
                              {station.customerName ? ` · ${station.customerName}` : ""}
                              {station.since
                                ? ` · since ${formatClockTime12h(station.since)}`
                                : ""}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ) : deviceAvailability ? (
                    <p className="flex items-center gap-2 text-xs font-black uppercase tracking-wider text-emerald-300">
                      <CheckCircle2 className="h-4 w-4 text-emerald-300" />
                      {deviceAvailability.free} of {deviceAvailability.total}{" "}
                      {selectedDeviceType.display_name} free now
                    </p>
                  ) : null}
                </div>
              )}

              {/* Active Subscription Banner (if any) */}
              {activeSubscription && (
                <div className="bg-gradient-to-r from-primary/10 via-amber-500/10 to-primary/10 p-4 border border-primary/30 rounded-xl space-y-2 animate-in slide-in-from-top-2 duration-200">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-full bg-primary/20 border border-primary/40 flex items-center justify-center">
                      <ShieldCheck className="h-4 w-4 text-primary" />
                    </div>
                    <div>
                      <h4 className="text-xs font-black text-primary uppercase tracking-wider">{activeSubscription.plan_name} Active</h4>
                      <p className="text-xs text-zinc-400">Customer gets {activeSubscription.discount_percentage}% off on this booking!</p>
                    </div>
                  </div>
                </div>
              )}

              {/* A session has no price until it is played, so there is nothing
                  to break down here. */}
              {mode === "advance" && (
              <div className="space-y-2 text-sm border-t border-zinc-900 pt-4 bg-[var(--background)]/20 p-3 rounded-xl">
                <div className="flex justify-between">
                  <span className="text-secondary-content">Base Station Rate:</span>
                  <span className="text-white font-bold">₹{baseRate}.00</span>
                </div>
                {extraPlayersCount > 0 && (
                  <div className="flex justify-between animate-in slide-in-from-top-2 duration-150">
                    <span className="text-secondary-content">Extra Player Charge Layer ({extraPlayersCount} × ₹{perExtraPlayerCharge(Number(selectedDeviceType?.extra_player_charge) || 0, durationHours)}):</span>
                    <span className="text-primary font-bold">₹{extraPlayerCharge}.00</span>
                  </div>
                )}
                {subscriptionDiscount > 0 && (
                  <div className="flex justify-between text-green-500 animate-in slide-in-from-top-2 duration-150">
                    <span className="flex items-center gap-1">
                      Subscription Discount ({activeSubscription.discount_percentage}%):
                    </span>
                    <span className="font-bold">-₹{Math.round(subscriptionDiscount)}.00</span>
                  </div>
                )}
                {happyHourInfo.rule && happyHourInfo.discountAmount > 0 && (
                  <div className="flex justify-between text-yellow-400 animate-in slide-in-from-top-2 duration-150">
                    <span className="flex items-center gap-1">
                      Happy Hour ({happyHourInfo.discount}% OFF):
                    </span>
                    <span className="font-bold">-₹{Math.round(happyHourInfo.discountAmount)}.00</span>
                  </div>
                )}
                <div className="flex justify-between items-baseline pt-3 border-t border-zinc-900 font-black text-lg">
                  <span className="text-white uppercase text-xs tracking-wider">Gross Total Amount:</span>
                  <span className="text-primary text-2xl font-mono">₹{Math.round(totalAmount)}.00</span>
                </div>
              </div>
              )}

              <div className="flex flex-col-reverse gap-3 border-t border-zinc-800 pt-4 sm:flex-row lg:col-span-2">
                <Button
                  onClick={() => setStep(3)}
                  className="h-12 flex-1 border border-primary bg-transparent text-primary hover:bg-primary/10 font-black rounded-xl text-xs uppercase"
                >
                  <ArrowLeft className="mr-2 h-4 w-4" />Back to Registration
                </Button>
                <Button
                  onClick={handleSubmit}
                  // A time that cannot be read has no sensible fallback - billing
                  // from now, or to now, would quietly charge the customer for a
                  // window nobody chose - so the button waits rather than guess.
                  disabled={
                    submitting ||
                    (requiresIndividualStationSelection(selectedDeviceType.name) && (loadingWalkInStations || !selectedWalkInStationId)) ||
                    (mode === "session" && startMode === "manual" && !manualStartCheck?.ok) ||
                    (mode === "session" &&
                      startMode === "manual" &&
                      Boolean(plannedEnd) &&
                      !plannedSessionCheck?.ok)
                  }
                  className="h-12 flex-1 bg-gradient-primary hover:bg-gradient-primary-hover text-[var(--button-text)] font-black uppercase rounded-xl text-xs shadow-xl transition-all active:scale-[0.99]"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin mr-2 text-black" />
                      Creating Log Entry...
                    </>
                  ) : (
                    <><Check className="mr-2 h-4 w-4 stroke-[3]" />Confirm Booking</>
                  )}
                </Button>
              </div>
            </Card>
          </div>
        )}
      </div>

      {/* Asked rather than enforced. Booking somebody in to wait is legitimate -
          they may be happy to sit for ten minutes - so the desk decides. What it
          must not do is create the booking silently and let check-in be the
          first anyone hears of it. */}
      {busyPrompt && (
        <div
          className="fixed inset-0 z-[200] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="busy-floor-title"
        >
          <Card className="w-full max-w-md space-y-4 rounded-2xl border border-red-900/50 bg-[var(--surface)] p-6">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl border border-red-900/50 bg-red-950/40">
                <AlertCircle className="h-5 w-5 text-red-400" />
              </div>
              <div className="min-w-0">
                <h3 id="busy-floor-title" className="text-sm font-black uppercase tracking-wider text-white">
                  Every {selectedDeviceType?.display_name} is in use
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-zinc-400">
                  All {busyPrompt.total} stations are occupied right now.{" "}
                  {startMode === "manual" ? (
                    <>
                      A start time was entered, but no station is free for that time.{" "}
                      {customerName.trim() || "The customer"} will be booked in waiting; the
                      {plannedEnd ? " times" : " time"} will be used when a station is available
                      and you check them in.
                    </>
                  ) : (
                    <>
                      This booking does not hold a station, so{" "}
                      {customerName.trim() || "the customer"} will have to wait until one frees
                      up before they can check in.
                    </>
                  )}
                </p>
              </div>
            </div>

            {busyPrompt.inUse.length > 0 && (
              <ul className="space-y-1 rounded-xl border border-zinc-900 bg-[var(--background)]/40 p-3 text-xs text-zinc-400">
                {busyPrompt.inUse.map((station) => (
                  <li key={`${station.stationNumber}-${station.bookingNumber}`} className="flex justify-between gap-3">
                    <span className="font-bold text-zinc-300">
                      Station {station.stationNumber || "?"}
                    </span>
                    <span className="truncate">
                      {station.customerName || "In use"}
                      {station.since
                        ? ` · since ${formatClockTime12h(station.since)}`
                        : ""}
                    </span>
                  </li>
                ))}
              </ul>
            )}

            <div className="flex gap-3 pt-2">
              <Button
                onClick={() => setBusyPrompt(null)}
                className="flex-1 h-11 rounded-xl border border-zinc-800 bg-transparent text-xs font-black uppercase text-zinc-300 hover:bg-zinc-900"
              >
                Go back
              </Button>
              <Button
                onClick={() => {
                  setBusyPrompt(null);
                  handleSubmitSession({ ignoreBusyFloor: true });
                }}
                className="flex-1 h-11 rounded-xl bg-gradient-primary text-xs font-black uppercase text-[var(--button-text)] hover:bg-gradient-primary-hover"
              >
                Book to wait
              </Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
