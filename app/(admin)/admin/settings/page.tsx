"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { BreakpointLoader } from "@/components/shared/BreakpointLoader";
import {
  buildUniformDailyHours,
  clockToMinutes,
  DAY_NAMES,
  DEFAULT_ARENA_SETTINGS,
  formatClock24To12,
  formatDayHoursLabel,
  ORDERED_DAY_KEYS,
  type ArenaSettings,
  type DayBookingSchedule,
  type DayOfWeekKey,
} from "@/lib/settings/arenaSettings";
import { getArenaSettingsAction, updateArenaSettingsAction } from "./actions";
import {
  ArrowLeft,
  BarChart3,
  ChevronRight,
  Clock,
  CopyCheck,
  Crown,
  IndianRupee,
  LayoutDashboard,
  Loader2,
  PartyPopper,
  ReceiptIndianRupee,
  Save,
  Search,
  Settings,
  ShieldAlert,
  ShoppingBag,
  Tag,
  Trash2,
  Trophy,
  Utensils,
  WalletCards,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { useBrand } from "@/components/shared/BrandProvider";
import type { PackageModuleKey } from "@/lib/tenant/packages";

const HALF_HOUR_OPTIONS = Array.from({ length: 48 }, (_, index) => {
  const totalMinutes = index * 30;
  const hours = String(Math.floor(totalMinutes / 60)).padStart(2, "0");
  const mins = String(totalMinutes % 60).padStart(2, "0");
  const value = `${hours}:${mins}`;
  return {
    value,
    label: formatClock24To12(value),
  };
});

type ToggleKey =
  | "reportsEnabled"
  | "foodEnabled"
  | "accessoriesEnabled"
  | "walletEnabled"
  | "duePaymentsEnabled"
  | "expensesEnabled"
  | "eventsEnabled"
  | "promoCodesEnabled"
  | "happyHoursEnabled"
  | "subscriptionEnabled"
  | "staffDashboardVisible"
  | "staffRevenueVisible"
  | "staffDeleteBookings"
  | "staffManageAccessories"
  | "staffAdjustWallet"
  | "staffManageEvents"
  | "staffRestrictQuickFilters";

type SettingsTile =
  | {
      kind: "schedule";
      id: string;
      title: string;
      description: string;
      icon: typeof Clock;
      iconColor: string;
      keywords: string;
    }
  | {
      kind: "toggle";
      key: ToggleKey;
      requiresPackageModule?: PackageModuleKey;
      id: string;
      title: string;
      description: string;
      icon: typeof Clock;
      iconColor: string;
      keywords: string;
    };

const SETTINGS_SECTIONS: Array<{
  title: string;
  subtitle: string;
  items: SettingsTile[];
}> = [
  {
    title: "Operations & Scheduling",
    subtitle: "Manage daily shop operating hours and online booking availability across the arena",
    items: [
      {
        kind: "schedule",
        id: "booking-hours",
        title: "Booking Time Window",
        description: "Set open and close times for each day of the week and overnight windows",
        icon: Clock,
        iconColor: "text-primary",
        keywords: "hours open close time window schedule daily monday tuesday sunday",
      },
    ],
  },
  {
    title: "Staff Dashboard & Action Controls",
    subtitle: "Choose which dashboard grids and sensitive actions Staff logins can access (Admins always see everything in your plan)",
    items: [
      {
        kind: "toggle",
        key: "staffDashboardVisible",
        id: "staff-dashboard-visible",
        title: "Dashboard Tab (Staff)",
        description: "Show the Dashboard overview page to Staff logins; when OFF, Staff go straight to Bookings",
        icon: LayoutDashboard,
        iconColor: "text-sky-400",
        keywords: "staff dashboard home overview grid sidebar",
      },
      {
        kind: "toggle",
        key: "staffRevenueVisible",
        id: "staff-revenue-visible",
        title: "Revenue Grids (Staff)",
        description: "Show Today's Revenue, This Week's Revenue, and Business Revenue cards to Staff logins",
        icon: IndianRupee,
        iconColor: "text-emerald-400",
        keywords: "staff revenue amount money cards dashboard bookings",
      },
      {
        kind: "toggle",
        key: "staffDeleteBookings",
        id: "staff-delete-bookings",
        title: "Delete Bookings (Staff)",
        description: "Allow Staff logins to delete bookings from Bookings Management",
        icon: Trash2,
        iconColor: "text-red-400",
        keywords: "staff delete booking remove",
      },
      {
        kind: "toggle",
        key: "staffManageAccessories",
        requiresPackageModule: "accessoriesEnabled",
        id: "staff-manage-accessories",
        title: "Manage Accessories Catalog (Staff)",
        description: "Allow Staff logins to add, edit, hide, or delete accessories inventory and sales",
        icon: ShoppingBag,
        iconColor: "text-violet-400",
        keywords: "staff accessories inventory catalog add edit delete",
      },
      {
        kind: "toggle",
        key: "staffAdjustWallet",
        requiresPackageModule: "walletEnabled",
        id: "staff-adjust-wallet",
        title: "Adjust Customer Wallet (Staff)",
        description: "Allow Staff logins to add or adjust paid and bonus wallet credits on Customers",
        icon: WalletCards,
        iconColor: "text-sky-400",
        keywords: "staff wallet credits balance topup adjust",
      },
      {
        kind: "toggle",
        key: "staffManageEvents",
        requiresPackageModule: "eventsEnabled",
        id: "staff-manage-events",
        title: "Manage Event Payouts (Staff)",
        description: "Allow Staff logins to record event payments, refunds, and prize expenses",
        icon: Trophy,
        iconColor: "text-amber-400",
        keywords: "staff events payments refunds prize expenses",
      },
      {
        kind: "toggle",
        key: "staffRestrictQuickFilters",
        id: "staff-restrict-quick-filters",
        title: "Restrict Quick Filters (Staff)",
        description: "Limit Staff quick filters to Today, Yesterday, and Future only (hides custom date pickers and older ranges)",
        icon: Clock,
        iconColor: "text-amber-400",
        keywords: "staff quick filters date range today yesterday future bookings reports",
      },
    ],
  },
  {
    title: "Staff Module Visibility",
    subtitle: "Control which modules in your package appear in Staff accounts (Admins always see every module in your plan)",
    items: [
      {
        kind: "toggle",
        key: "reportsEnabled",
        requiresPackageModule: "reportsEnabled",
        id: "reports-enabled",
        title: "Reports & Analytics (Staff)",
        description: "Allow Staff logins to view the Reports page and breakdowns",
        icon: BarChart3,
        iconColor: "text-cyan-400",
        keywords: "reports analytics revenue profit summary staff",
      },
      {
        kind: "toggle",
        key: "foodEnabled",
        requiresPackageModule: "foodEnabled",
        id: "food-enabled",
        title: "Food Menu (Staff)",
        description: "Show Admin Food and food options in Staff accounts",
        icon: Utensils,
        iconColor: "text-amber-400",
        keywords: "food menu beverages walk-in kitchen staff",
      },
      {
        kind: "toggle",
        key: "accessoriesEnabled",
        requiresPackageModule: "accessoriesEnabled",
        id: "accessories-enabled",
        title: "Snooker Accessories (Staff)",
        description: "Show Accessories shop and add-ons in Staff accounts",
        icon: ShoppingBag,
        iconColor: "text-violet-400",
        keywords: "accessories snooker shop cue chalk sales staff",
      },
      {
        kind: "toggle",
        key: "walletEnabled",
        requiresPackageModule: "walletEnabled",
        id: "wallet-enabled",
        title: "Wallet & Credits (Staff)",
        description: "Show Wallet Credits management in Staff accounts",
        icon: WalletCards,
        iconColor: "text-sky-400",
        keywords: "wallet credits balance top-up staff",
      },
      {
        kind: "toggle",
        key: "duePaymentsEnabled",
        requiresPackageModule: "duePaymentsEnabled",
        id: "due-payments-enabled",
        title: "Due Payments (Staff)",
        description: "Show Due Payments ledger in Staff accounts",
        icon: ReceiptIndianRupee,
        iconColor: "text-rose-400",
        keywords: "due payments pending balance partial settle staff",
      },
      {
        kind: "toggle",
        key: "expensesEnabled",
        requiresPackageModule: "expensesEnabled",
        id: "expenses-enabled",
        title: "Expenses (Staff)",
        description: "Show Add Expense logging in Staff accounts",
        icon: ReceiptIndianRupee,
        iconColor: "text-red-400",
        keywords: "expenses opex capex ledger staff",
      },
      {
        kind: "toggle",
        key: "eventsEnabled",
        requiresPackageModule: "eventsEnabled",
        id: "events-enabled",
        title: "Events & Tournaments (Staff)",
        description: "Show Admin Events management in Staff accounts",
        icon: Trophy,
        iconColor: "text-emerald-400",
        keywords: "events tournaments registrations prizes staff",
      },
    ],
  },
  {
    title: "Staff Promotions & Loyalty",
    subtitle: "Control discount rules and membership modules in Staff accounts (Admins always see these if in your plan)",
    items: [
      {
        kind: "toggle",
        key: "promoCodesEnabled",
        requiresPackageModule: "promoCodesEnabled",
        id: "promo-codes-enabled",
        title: "Promo Codes (Staff)",
        description: "Show Admin Promo Codes management in Staff accounts",
        icon: Tag,
        iconColor: "text-emerald-400",
        keywords: "promo codes coupon discount voucher staff",
      },
      {
        kind: "toggle",
        key: "happyHoursEnabled",
        requiresPackageModule: "happyHoursEnabled",
        id: "happy-hours-enabled",
        title: "Happy Hours (Staff)",
        description: "Show Happy Hours rules in Staff accounts",
        icon: PartyPopper,
        iconColor: "text-yellow-400",
        keywords: "happy hours off-peak discount rules staff",
      },
      {
        kind: "toggle",
        key: "subscriptionEnabled",
        requiresPackageModule: "subscriptionEnabled",
        id: "subscription-enabled",
        title: "Subscriptions & Memberships (Staff)",
        description: "Show Subscription plans management in Staff accounts",
        icon: Crown,
        iconColor: "text-purple-400",
        keywords: "subscription membership plans loyalty discount staff",
      },
    ],
  },
];

export default function AdminSettingsPage() {
  const router = useRouter();
  const brand = useBrand();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [canEdit, setCanEdit] = useState<boolean | null>(null);
  const [settings, setSettings] = useState<ArenaSettings>(DEFAULT_ARENA_SETTINGS);
  const [savedSnapshot, setSavedSnapshot] = useState<string>("");
  const [searchQuery, setSearchQuery] = useState("");
  const [activeView, setActiveView] = useState<"directory" | "schedule">("directory");
  const [bulkOpenTime, setBulkOpenTime] = useState(DEFAULT_ARENA_SETTINGS.shopOpenTime);
  const [bulkCloseTime, setBulkCloseTime] = useState(DEFAULT_ARENA_SETTINGS.shopCloseTime);

  useEffect(() => {
    let active = true;
    getArenaSettingsAction()
      .then((res) => {
        if (!active) return;
        setCanEdit(res.canEdit);
        setSettings(res.settings);
        setSavedSnapshot(JSON.stringify(res.settings));
        setBulkOpenTime(res.settings.shopOpenTime);
        setBulkCloseTime(res.settings.shopCloseTime);
        setLoading(false);
        if (!res.canEdit) {
          toast.error("Access Denied", {
            description: "Only admins can manage arena settings.",
          });
          setTimeout(() => router.push("/admin/dashboard"), 1500);
        }
      })
      .catch(() => {
        if (!active) return;
        setLoading(false);
        toast.error("Could not load arena settings");
      });
    return () => {
      active = false;
    };
  }, [router]);

  const hasUnsavedChanges = useMemo(
    () => Boolean(savedSnapshot) && JSON.stringify(settings) !== savedSnapshot,
    [settings, savedSnapshot]
  );

  const filteredSections = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return SETTINGS_SECTIONS.map((section) => ({
      ...section,
      items: section.items.filter((item) => {
        if (item.kind === "toggle" && item.requiresPackageModule && !brand.allowedModules[item.requiresPackageModule]) {
          return false;
        }
        if (!query) return true;
        return (
          item.title.toLowerCase().includes(query) ||
          item.description.toLowerCase().includes(query) ||
          item.keywords.includes(query) ||
          section.title.toLowerCase().includes(query)
        );
      }),
    })).filter((section) => section.items.length > 0);
  }, [searchQuery, brand.allowedModules]);

  const updateDaySchedule = (key: DayOfWeekKey, patch: Partial<DayBookingSchedule>) => {
    setSettings((prev) => ({
      ...prev,
      dailyBookingHours: {
        ...prev.dailyBookingHours,
        [key]: {
          ...prev.dailyBookingHours[key],
          ...patch,
        },
      },
    }));
  };

  const handleApplyToAllDays = () => {
    if (bulkOpenTime === bulkCloseTime) {
      toast.error("Open and close times cannot be identical.");
      return;
    }
    setSettings((prev) => ({
      ...prev,
      shopOpenTime: bulkOpenTime,
      shopCloseTime: bulkCloseTime,
      dailyBookingHours: buildUniformDailyHours(bulkOpenTime, bulkCloseTime, true),
    }));
    toast.success(`Applied ${formatClock24To12(bulkOpenTime)} – ${formatClock24To12(bulkCloseTime)} to all 7 days`);
  };

  const handleSave = async () => {
    if (!canEdit || saving) return;
    if (settings.bookingHoursRestricted) {
      for (const key of ORDERED_DAY_KEYS) {
        const day = settings.dailyBookingHours[key];
        if (day.enabled && day.openTime === day.closeTime) {
          toast.error(`${DAY_NAMES[key].full}: open and close times must differ.`);
          return;
        }
      }
    }

    setSaving(true);
    try {
      const result = await updateArenaSettingsAction(settings);
      if (!result.success) {
        toast.error("Could not save settings", { description: result.error });
        return;
      }
      setSettings(result.settings);
      setSavedSnapshot(JSON.stringify(result.settings));
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("breakpoint:arena-settings-changed"));
      }
      toast.success("Arena settings saved");
      router.refresh();
    } catch (err: any) {
      toast.error("Could not save settings", { description: err?.message });
    } finally {
      setSaving(false);
    }
  };

  if (loading || canEdit === false) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center p-6">
        {canEdit === false ? (
          <Card className="bg-[var(--surface)] border-red-500/30 p-6 text-center max-w-md space-y-3">
            <ShieldAlert className="h-8 w-8 text-red-400 mx-auto" />
            <h2 className="text-lg font-black text-white uppercase">Admin Access Required</h2>
            <p className="text-sm text-secondary-content">Redirecting to Dashboard…</p>
          </Card>
        ) : (
          <BreakpointLoader size="lg" text="Loading Settings..." />
        )}
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-6xl mx-auto space-y-8">
      {/* Top Action + Search Bar */}
      <div className="rounded-xl border border-[#27272a] bg-[var(--surface)] p-3 sm:p-4 flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
        {activeView === "schedule" ? (
          <button
            type="button"
            onClick={() => setActiveView("directory")}
            className="flex items-center gap-2 text-sm font-bold text-zinc-300 hover:text-white transition-colors px-2 py-1"
          >
            <ArrowLeft className="h-4 w-4 text-primary" />
            Back to Admin Settings
          </button>
        ) : (
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
            <Input
              aria-label="Search admin settings"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search settings"
              className="h-10 border-[#27272a] bg-[var(--background)] pl-10 pr-9 text-sm text-white placeholder:text-zinc-500 focus-visible:border-primary/60"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearchQuery("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-zinc-500 hover:bg-zinc-800 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        )}

        <div className="sm:ml-auto flex items-center justify-end gap-3">
          {hasUnsavedChanges && (
            <span className="text-xs font-bold text-amber-400 whitespace-nowrap">
              Unsaved changes
            </span>
          )}
          <Button
            onClick={handleSave}
            disabled={saving || !hasUnsavedChanges}
            className={`font-black uppercase text-xs h-10 px-5 transition-all ${
              hasUnsavedChanges
                ? "bg-gradient-primary hover:bg-gradient-primary-hover text-[var(--button-text)] shadow-[0_0_20px_rgba(255,193,7,0.2)]"
                : "bg-zinc-900 text-zinc-500 border border-[#27272a]"
            }`}
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Save className="h-4 w-4 mr-2" />}
            {hasUnsavedChanges ? "Save Changes" : "Saved"}
          </Button>
        </div>
      </div>

      {activeView === "directory" ? (
        <div className="space-y-10">
          {filteredSections.length === 0 ? (
            <Card className="border-[#27272a] bg-[var(--surface)] p-10 text-center space-y-2">
              <Settings className="h-8 w-8 text-zinc-600 mx-auto" />
              <p className="text-base font-bold text-white">No settings match &ldquo;{searchQuery}&rdquo;</p>
              <p className="text-xs text-secondary-content">Try a different keyword or clear the search filter.</p>
            </Card>
          ) : (
            filteredSections.map((section, idx) => (
              <section
                key={section.title}
                className={idx < filteredSections.length - 1 ? "border-b border-[#27272a] pb-9" : "pb-4"}
              >
                <div className="mb-6">
                  <h2 className="text-xl font-bold text-white tracking-tight">{section.title}</h2>
                  <p className="text-sm text-secondary-content mt-1">{section.subtitle}</p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-6">
                  {section.items.map((item) => {
                    const Icon = item.icon;

                    if (item.kind === "schedule") {
                      const activeDaysCount = ORDERED_DAY_KEYS.filter(
                        (k) => settings.dailyBookingHours[k].enabled
                      ).length;

                      return (
                        <div
                          key={item.id}
                          role="button"
                          tabIndex={0}
                          onClick={() => setActiveView("schedule")}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              setActiveView("schedule");
                            }
                          }}
                          className="group flex items-start gap-3.5 rounded-xl border border-transparent p-3 -m-3 text-left transition-colors hover:border-[#27272a] hover:bg-[var(--surface)] cursor-pointer"
                        >
                          <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#27272a] bg-[var(--surface)] group-hover:border-primary/40">
                            <Icon className={`h-4 w-4 ${item.iconColor}`} />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-sm font-bold text-white group-hover:text-primary transition-colors">
                                {item.title}
                              </span>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <span
                                  className={`rounded-full px-2 py-0.5 text-[10px] font-black uppercase ${
                                    settings.bookingHoursRestricted
                                      ? "bg-primary/15 text-primary border border-primary/30"
                                      : "bg-zinc-800 text-zinc-400"
                                  }`}
                                >
                                  {settings.bookingHoursRestricted ? `${activeDaysCount}/7 days` : "24h"}
                                </span>
                                <ChevronRight className="h-4 w-4 text-zinc-600 group-hover:text-primary transition-colors" />
                              </div>
                            </div>
                            <p className="mt-1 text-xs leading-relaxed text-secondary-content">
                              {item.description}
                            </p>
                          </div>
                        </div>
                      );
                    }

                    const isEnabled = settings[item.key];
                    return (
                      <div
                        key={item.id}
                        className="group flex items-start gap-3.5 rounded-xl border border-transparent p-3 -m-3 transition-colors hover:border-[#27272a] hover:bg-[var(--surface)]"
                      >
                        <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#27272a] bg-[var(--surface)]">
                          <Icon className={`h-4 w-4 ${item.iconColor}`} />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-3">
                            <span className="text-sm font-bold text-white">{item.title}</span>
                            <Switch
                              checked={isEnabled}
                              onCheckedChange={(checked) =>
                                setSettings((prev) => ({ ...prev, [item.key]: checked }))
                              }
                              aria-label={`Enable ${item.title}`}
                            />
                          </div>
                          <p className="mt-1 text-xs leading-relaxed text-secondary-content">
                            {item.description}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            ))
          )}
        </div>
      ) : (
        /* Dedicated Booking Time Window Editor */
        <Card className="bg-[var(--surface)] border-[#27272a] p-5 sm:p-6 space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-primary/10 border border-primary/20 shrink-0">
                <Clock className="h-5 w-5 text-primary" />
              </div>
              <div>
                <h2 className="text-lg font-black text-white uppercase">
                  Customer Booking Time Window
                </h2>
                <p className="text-xs sm:text-sm text-secondary-content mt-1">
                  Configure shop hours for each day of the week. Slots outside open hours display as Shop Closed for customers, while staff walk-ins remain unrestricted.
                </p>
              </div>
            </div>
            <Switch
              checked={settings.bookingHoursRestricted}
              onCheckedChange={(checked) =>
                setSettings((prev) => ({ ...prev, bookingHoursRestricted: checked }))
              }
              aria-label="Restrict online bookings to shop hours"
            />
          </div>

          {/* Quick Fill Bar */}
          <div className="rounded-xl border border-[#27272a] bg-[var(--background)] p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-zinc-300">
                Quick Fill All Days
              </span>
              <span className="text-[11px] text-secondary-content">
                Set a common window first, then customize specific days below
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
              <div className="space-y-1">
                <Label htmlFor="bulk-open-time" className="text-[11px] font-bold uppercase text-zinc-400">
                  Open Time
                </Label>
                <select
                  id="bulk-open-time"
                  disabled={!settings.bookingHoursRestricted}
                  value={bulkOpenTime}
                  onChange={(e) => setBulkOpenTime(e.target.value)}
                  className="w-full h-9 rounded-lg border border-[#27272a] bg-[var(--surface)] px-3 text-sm font-semibold text-white disabled:opacity-50 focus:outline-none focus:ring-1 focus:ring-primary"
                >
                  {HALF_HOUR_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="bulk-close-time" className="text-[11px] font-bold uppercase text-zinc-400">
                  Close Time
                </Label>
                <select
                  id="bulk-close-time"
                  disabled={!settings.bookingHoursRestricted}
                  value={bulkCloseTime}
                  onChange={(e) => setBulkCloseTime(e.target.value)}
                  className="w-full h-9 rounded-lg border border-[#27272a] bg-[var(--surface)] px-3 text-sm font-semibold text-white disabled:opacity-50 focus:outline-none focus:ring-1 focus:ring-primary"
                >
                  {HALF_HOUR_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <Button
                type="button"
                variant="outline"
                disabled={!settings.bookingHoursRestricted}
                onClick={handleApplyToAllDays}
                className="h-9 border-primary/40 text-primary hover:bg-primary/10 hover:text-primary font-bold text-xs uppercase"
              >
                <CopyCheck className="h-3.5 w-3.5 mr-1.5" />
                Apply To All Days
              </Button>
            </div>
          </div>

          {/* Everyday Schedule Grid */}
          <div className="space-y-2.5 pt-2 border-t border-[#27272a]">
            {ORDERED_DAY_KEYS.map((key) => {
              const schedule = settings.dailyBookingHours[key];
              const isOvernight =
                schedule.enabled && clockToMinutes(schedule.closeTime) < clockToMinutes(schedule.openTime);

              return (
                <div
                  key={key}
                  className={`rounded-xl border p-3.5 transition-colors ${
                    settings.bookingHoursRestricted && schedule.enabled
                      ? "border-[#27272a] bg-[var(--background)]"
                      : "border-[#27272a]/60 bg-[var(--background)]/50 opacity-70"
                  }`}
                >
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div className="flex items-center justify-between md:w-44 shrink-0">
                      <div className="flex items-center gap-2.5">
                        <Switch
                          checked={schedule.enabled}
                          disabled={!settings.bookingHoursRestricted}
                          onCheckedChange={(checked) => updateDaySchedule(key, { enabled: checked })}
                          aria-label={`Enable online booking for ${DAY_NAMES[key].full}`}
                        />
                        <span className="text-sm font-black text-white">{DAY_NAMES[key].full}</span>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5 flex-1">
                      <select
                        aria-label={`${DAY_NAMES[key].full} open time`}
                        disabled={!settings.bookingHoursRestricted || !schedule.enabled}
                        value={schedule.openTime}
                        onChange={(e) => updateDaySchedule(key, { openTime: e.target.value })}
                        className="w-full h-9 rounded-lg border border-[#27272a] bg-[var(--surface)] px-2.5 text-xs sm:text-sm font-semibold text-white disabled:opacity-45 focus:outline-none focus:ring-1 focus:ring-primary"
                      >
                        {HALF_HOUR_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            Open: {opt.label}
                          </option>
                        ))}
                      </select>

                      <select
                        aria-label={`${DAY_NAMES[key].full} close time`}
                        disabled={!settings.bookingHoursRestricted || !schedule.enabled}
                        value={schedule.closeTime}
                        onChange={(e) => updateDaySchedule(key, { closeTime: e.target.value })}
                        className="w-full h-9 rounded-lg border border-[#27272a] bg-[var(--surface)] px-2.5 text-xs sm:text-sm font-semibold text-white disabled:opacity-45 focus:outline-none focus:ring-1 focus:ring-primary"
                      >
                        {HALF_HOUR_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            Close: {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex items-center justify-between md:justify-end gap-2 md:w-52 shrink-0 text-xs">
                      <span
                        className={`font-bold ${
                          !settings.bookingHoursRestricted
                            ? "text-zinc-400"
                            : schedule.enabled
                              ? "text-primary"
                              : "text-red-400"
                        }`}
                      >
                        {!settings.bookingHoursRestricted ? "24 Hours" : formatDayHoursLabel(schedule)}
                      </span>
                      {settings.bookingHoursRestricted && isOvernight && (
                        <span className="rounded bg-primary/15 px-2 py-0.5 text-[10px] font-bold text-primary uppercase">
                          Overnight
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      )}
    </div>
  );
}
