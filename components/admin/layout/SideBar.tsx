"use client";

import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import {
  LayoutDashboard, Calendar, Monitor, Utensils, Tag, ShoppingBag,
  PartyPopper, BarChart2, LogOut, ChevronLeft,
  User2Icon, Crown, Clock, Loader2, WalletCards, ReceiptIndianRupee, Settings,
  MoreHorizontal, X,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { signOutAdmin } from "@/lib/auth/admin-signout";
import { supabase } from "@/lib/supabase/client";
import { getUserRole, type UserRole } from "@/lib/auth/roles";
import { getArenaSettingsAction } from "@/app/(admin)/admin/settings/actions";
import { DEFAULT_ARENA_SETTINGS, type ArenaSettings } from "@/lib/settings/arenaSettings";
import { InstallAppButton } from "@/components/customer/layout/InstallAppButton";

const navItems = [
  { name: "Dashboard", href: "/admin/dashboard", icon: LayoutDashboard },
  { name: "Bookings", href: "/admin/bookings", icon: Calendar },
  { name: "Due Payments", href: "/admin/due-payments", icon: ReceiptIndianRupee },
  { name: "Timeline", href: "/admin/timeline", icon: Clock },
  { name: "Devices", href: "/admin/devices", icon: Monitor },
  { name: "Food", href: "/admin/food", icon: Utensils },
  { name: "Accessories", href: "/admin/snooker-shop", icon: ShoppingBag },
  { name: "Customers", href: "/admin/customers", icon: User2Icon },
  { name: "Subscription", href: "/admin/subscription", icon: Crown },
  { name: "Wallet Credits", href: "/admin/wallet-credits", icon: WalletCards },
  { name: "Promo Codes", href: "/admin/promo-code", icon: Tag },
  { name: "Happy Hours", href: "/admin/happy-hours", icon: PartyPopper },
  { name: "Events", href: "/admin/events", icon: Calendar },
  { name: "Add Expense", href: "/admin/expenses/add", icon: ReceiptIndianRupee },
  { name: "Reports", href: "/admin/reports", icon: BarChart2 },
  { name: "Settings", href: "/admin/settings", icon: Settings },
];

interface SidebarProps {
  isOpen: boolean;
  mobileOpen: boolean;
  onToggle: () => void;
  onOpenSidebar: () => void;
  onClose: () => void;
}

export function Sidebar({ isOpen, mobileOpen, onToggle, onOpenSidebar, onClose }: SidebarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [userRole, setUserRole] = useState<UserRole>(null);
  const [arenaSettings, setArenaSettings] = useState<ArenaSettings>(DEFAULT_ARENA_SETTINGS);
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    // Get user role on mount
    getUserRole().then(setUserRole);
    const loadSettings = () => {
      getArenaSettingsAction()
        .then((res) => {
          if (res.success) setArenaSettings(res.settings);
        })
        .catch(() => {});
    };
    loadSettings();
    window.addEventListener("breakpoint:arena-settings-changed", loadSettings);
    return () => window.removeEventListener("breakpoint:arena-settings-changed", loadSettings);
  }, []);

  // Filter nav items based on role and feature flags
  const filteredNavItems = navItems.filter(item => {
    if (item.href === "/admin/reports" || item.href === "/admin/settings") return userRole === "admin";
    if (item.href === "/admin/expenses/add") {
      return (userRole === "staff" || userRole === "admin") && arenaSettings.expensesEnabled;
    }
    if (item.href === "/admin/food") return arenaSettings.foodEnabled;
    if (item.href === "/admin/snooker-shop") return arenaSettings.accessoriesEnabled;
    if (item.href === "/admin/wallet-credits") return arenaSettings.walletEnabled;
    if (item.href === "/admin/due-payments") return arenaSettings.duePaymentsEnabled;
    if (item.href === "/admin/promo-code") return arenaSettings.promoCodesEnabled;
    if (item.href === "/admin/happy-hours") return arenaSettings.happyHoursEnabled;
    if (item.href === "/admin/subscription") return arenaSettings.subscriptionEnabled;
    if (item.href === "/admin/events") return arenaSettings.eventsEnabled;
    return true;
  });

  const mobileNavItems = [
    "/admin/dashboard",
    "/admin/bookings",
    "/admin/timeline",
    "/admin/food",
    "/admin/devices",
    "/admin/due-payments",
  ]
    .map((href) => filteredNavItems.find((item) => item.href === href))
    .filter((item): item is (typeof filteredNavItems)[number] => Boolean(item))
    .slice(0, 4);

  // Only dismiss the panel drawer on mobile devices (< 768px tailwind breakpoint)
  const handleNavigationClick = () => {
    if (window.innerWidth < 768) {
      onClose();
    }
  };

  const handleLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);

    try {
      const { error } = await signOutAdmin();

      if (error) {
        toast.error('Logout Failed', {
          description: 'An error occurred while signing out',
        });
        setLoggingOut(false);
        return;
      }

      toast.success('Logged Out', {
        description: 'You have been signed out successfully',
      });

      // Close the drawer so it is not left open behind the login screen
      onClose();
      router.push('/admin/login');
      router.refresh();
    } catch (error) {
      toast.error('Logout Failed', {
        description: 'An unexpected error occurred',
      });
      setLoggingOut(false);
    }
  };

  return (
    <>
      {/* MOBILE OVERLAY DIMMER */}
      {mobileOpen && (
        <div
          onClick={onClose}
          aria-hidden="true"
          className="fixed inset-0 z-40 animate-in fade-in duration-300 bg-black/70 backdrop-blur-sm md:hidden"
        />
      )}

      {/* RENDER SIDEBAR CONTAINER */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-[min(288px,88vw)] flex-shrink-0 flex-col overflow-hidden border-r border-[#27272a] bg-[var(--background)] transition-all duration-300 ease-in-out md:sticky md:top-0 md:h-screen md:translate-x-0 ${
          mobileOpen ? "translate-x-0" : "-translate-x-full"
        } ${isOpen ? "md:w-[288px]" : "md:w-[80px]"}`}
      >

        {/* BRAND LOGO AREA + INTEGRATED DESKTOP/MOBILE CONTROLLER */}
        <div
          className={`flex shrink-0 border-b border-[#27272a]/40 h-20 overflow-hidden ${isOpen
            ? "px-4 flex-row items-center justify-between gap-2"
            : "px-2 py-2 flex-col items-center justify-center gap-1"
            }`}
        >
          {isOpen ? (
            <div className="flex items-center gap-3 min-w-0 hover:scale-[1.02] transition-transform duration-300 cursor-pointer animate-in fade-in duration-300">
              <Image
                src="/bp_logo.png"
                alt="Breakpoint Arena"
                width={40}
                height={40}
                className="w-10 h-10 flex-shrink-0 object-contain rounded-md"
                loading="eager"
              />
              <div className="min-w-0">
                <h1 className="text-base font-black tracking-tight text-primary drop-shadow-[0_0_10px_rgba(184,134,11,0.3)] truncate leading-tight">
                  Break Point Arena
                </h1>
                <p className="text-xs text-[#a1a1aa] mt-0.5 font-medium truncate">Admin Panel</p>
              </div>
            </div>
          ) : (
            <Image
              src="/bp_logo.png"
              alt="BP"
              width={32}
              height={32}
              className="w-8 h-8 flex-shrink-0 object-contain rounded-md animate-in fade-in duration-300"
              loading="eager"
            />
          )}

          {/* DYNAMIC TOGGLE SWITCH BUTTON */}
          <button
            onClick={onToggle}
            className={`hidden rounded-xl border border-transparent text-[#a1a1aa] transition-all hover:border-[#27272a] hover:bg-[var(--surface-hover)] hover:text-white md:flex ${isOpen ? "p-2" : "p-1"}`}
            aria-label="Toggle Navigation Layout Menu"
          >
            <ChevronLeft
              className={`transition-transform duration-300 ${isOpen ? "h-5 w-5" : "h-4 w-4 rotate-180"}`}
            />
          </button>
          <button
            onClick={onClose}
            className="rounded-xl border border-transparent p-2 text-zinc-400 transition-colors hover:border-zinc-700 hover:bg-[var(--surface-hover)] hover:text-white md:hidden"
            aria-label="Close navigation menu"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* NAVIGATION LINKS CONTAINER */}
        <nav className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain px-3 py-4 space-y-1">
          {filteredNavItems.map((item, index) => {
            const isActive = pathname === item.href;
            return (
              <Link
                key={item.name}
                href={item.href}
                /**
                 * No prefetching. All ten of these are in the viewport the
                 * moment the shell paints, and a prefetch is a real request to
                 * /admin/* - which the middleware matches, so each one costs a
                 * `supabase.auth.getUser()` round trip to the auth server before
                 * Next has even decided whether the operator will click it. Ten
                 * of those land together on every full load of the panel, at
                 * 270ms-1.4s each against production, competing with the
                 * dashboard's own auth check and queries for the same
                 * connection.
                 *
                 * The cost of turning it off is small here: these routes are
                 * statically rendered, so a click fetches a cheap payload, and
                 * the auth round trip it pays is one the real navigation owed
                 * anyway. Persistent nav is not content the operator is about to
                 * scroll into - it is ten guesses, of which at most one is right.
                 */
                prefetch={false}
                onClick={handleNavigationClick}
                title={!isOpen ? item.name : undefined}
              >
                <div
                  className={`flex items-center gap-3 py-3 rounded-xl transition-all duration-300 group animate-in slide-in-from-left-4 fade-in fill-mode-both ${isOpen ? "px-4" : "justify-center px-0 h-11 w-11 mx-auto"
                    } ${isActive
                      ? "bg-gradient-primary text-[var(--button-text)] font-bold glow-primary scale-[1.02]"
                      : "text-[#a1a1aa] hover:text-white hover:bg-[var(--surface-hover)] hover:translate-x-1"
                    }`}
                  style={{ animationDelay: `${index * 30 + 50}ms` }}
                >
                  <item.icon
                    className={`h-5 w-5 flex-shrink-0 transition-transform duration-300 ${isActive ? "scale-110" : "group-hover:scale-110 group-hover:rotate-6"
                      }`}
                  />
                  {isOpen && <span className="text-sm truncate animate-in fade-in duration-200">{item.name}</span>}
                </div>
              </Link>
            );
          })}
        </nav>

        {/* LOGOUT AREA PANEL */}
        <div className="p-3 border-t border-[#27272a] shrink-0 overflow-hidden">
          {isOpen && (
            <div className="mb-3">
              <InstallAppButton />
            </div>
          )}
          <button
            onClick={handleLogout}
            disabled={loggingOut}
            className={`flex items-center gap-3 py-3 rounded-xl text-[#ef4444] hover:bg-red-500/10 transition-all duration-300 group disabled:opacity-50 disabled:cursor-not-allowed ${isOpen ? "px-4 w-full" : "justify-center px-0 h-11 w-11 mx-auto"
              }`}
            title={!isOpen ? "Logout" : undefined}
          >
            {loggingOut ? (
              <Loader2 className="h-5 w-5 flex-shrink-0 animate-spin" />
            ) : (
              <LogOut className="h-5 w-5 flex-shrink-0 group-hover:-translate-x-0.5 transition-transform" />
            )}
            {isOpen && (
              <span className="text-sm font-semibold animate-in fade-in duration-200">
                {loggingOut ? "Logging out..." : "Logout"}
              </span>
            )}
          </button>
        </div>
      </aside>

      <div
        role="navigation"
        aria-label="Admin mobile navigation"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-zinc-800 bg-[var(--background)]/95 pb-[env(safe-area-inset-bottom)] shadow-[0_-8px_24px_rgba(0,0,0,0.35)] backdrop-blur-xl md:hidden"
      >
        <div className="mx-auto grid max-w-lg grid-cols-5">
          {mobileNavItems.map((item, index) => {
            const isActive = pathname === item.href || pathname?.startsWith(`${item.href}/`);
            const Icon = item.icon;
            const label = index === 0 ? "Overview" : item.name;

            return (
              <Link
                key={item.href}
                href={item.href}
                prefetch={false}
                onClick={handleNavigationClick}
                aria-label={item.name}
                aria-current={isActive ? "page" : undefined}
                className={`flex min-h-14 flex-col items-center justify-center gap-1 px-1 py-2 text-[10px] font-bold transition-colors ${
                  isActive ? "text-primary" : "text-zinc-400 hover:text-white"
                }`}
              >
                <Icon className={`h-5 w-5 ${isActive ? "text-primary" : ""}`} aria-hidden="true" />
                <span className="max-w-full truncate">{label}</span>
              </Link>
            );
          })}
          <button
            type="button"
            onClick={onOpenSidebar}
            aria-label="Open all admin pages"
            aria-expanded={mobileOpen}
            className={`flex min-h-14 flex-col items-center justify-center gap-1 px-1 py-2 text-[10px] font-bold transition-colors ${
              mobileOpen ? "text-primary" : "text-zinc-400 hover:text-white"
            }`}
          >
            <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
            <span>More</span>
          </button>
        </div>
      </div>
    </>
  );
}
