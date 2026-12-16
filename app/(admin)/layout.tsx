"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useBrand } from "@/components/shared/BrandProvider";
import { getModuleRequiredForAdminPath } from "@/lib/tenant/packages";
import { getArenaSettingsAction } from "@/app/(admin)/admin/settings/actions";
import { DEFAULT_ARENA_SETTINGS, getEffectiveSettingsForRole, type ArenaSettings } from "@/lib/settings/arenaSettings";
import { getUserRole, type UserRole } from "@/lib/auth/roles";
import { Sidebar } from "@/components/admin/layout/SideBar";
import { Topbar } from "@/components/admin/layout/TopBar";
import { SessionMonitor } from "@/components/admin/auth/SessionMonitor";
import AnimatedBackground from "@/components/customer/layout/AnimatedBackground";
import { NotificationProvider } from "@/lib/contexts/NotificationContext";
import { NotificationToastManager } from "@/components/admin/layout/NotificationToast";
import { AdminNotificationPolling } from "@/components/admin/layout/AdminNotificationPolling";
import { ScrollToTop } from "@/components/shared/ScrollToTop";

export default function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [userRole, setUserRole] = useState<UserRole>(null);
  const [rawSettings, setRawSettings] = useState<ArenaSettings>(DEFAULT_ARENA_SETTINGS);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const pathname = usePathname();
  const router = useRouter();
  const brand = useBrand();
  const isLoginPage = pathname === "/admin/login";

  useEffect(() => {
    if (isLoginPage) return;
    getUserRole().then(setUserRole);
    const loadSettings = () => {
      getArenaSettingsAction()
        .then((res) => {
          if (res.success) {
            setRawSettings(res.settings);
            setUserRole(res.role);
          }
          setSettingsLoaded(true);
        })
        .catch(() => setSettingsLoaded(true));
    };
    loadSettings();
    window.addEventListener("breakpoint:arena-settings-changed", loadSettings);
    return () => window.removeEventListener("breakpoint:arena-settings-changed", loadSettings);
  }, [isLoginPage]);

  const effectiveSettings = getEffectiveSettingsForRole(rawSettings, brand.allowedModules, userRole);
  const requiredModule = isLoginPage ? null : getModuleRequiredForAdminPath(pathname);
  const isBlockedPackage = Boolean(requiredModule && !brand.allowedModules[requiredModule]);
  const isBlockedStaffDashboard = Boolean(
    settingsLoaded && userRole === "staff" && pathname === "/admin/dashboard" && !effectiveSettings.staffDashboardVisible
  );
  const isBlockedStaffModule = Boolean(
    settingsLoaded && userRole === "staff" && requiredModule && !effectiveSettings[requiredModule]
  );
  const isBlockedModule = isBlockedPackage || isBlockedStaffDashboard || isBlockedStaffModule;

  useEffect(() => {
    if (isBlockedModule) {
      router.replace(effectiveSettings.staffDashboardVisible ? "/admin/dashboard" : "/admin/bookings");
    }
  }, [isBlockedModule, effectiveSettings.staffDashboardVisible, router]);

  return (
    <NotificationProvider>
      <ScrollToTop />
      {/* Toaster is mounted once in the root layout (app/layout.tsx).
          Mounting a second one here rendered every toast twice on admin routes. */}
      <div className="flex h-screen bg-[var(--background)] overflow-hidden font-sans relative">
      {/* Animated purple background - same as customer pages */}
      <AnimatedBackground />

      {/* Session Monitor for auto-redirect on expiry */}
      {!isLoginPage && <SessionMonitor />}

      {/* Notification System */}
      {!isLoginPage && <AdminNotificationPolling />}
      {!isLoginPage && <NotificationToastManager />}

      {/* 1. Left Sidebar (Dynamic Width Control) */}
      {!isLoginPage && (
        <Sidebar
          isOpen={sidebarOpen}
          onToggle={() => setSidebarOpen(!sidebarOpen)}
          onClose={() => setSidebarOpen(false)}
        />
      )}

      {/* 2. Main Content Area */}
      <div className="flex-1 flex flex-col h-screen overflow-hidden relative z-10">

        {/* Top Navigation - Receives toggle trigger hook */}
        {!isLoginPage && (
          <Topbar onToggleSidebar={() => setSidebarOpen(!sidebarOpen)} onOpenSidebar={() => setSidebarOpen(true)} />
        )}

        {/* Page Content */}
        <main className="flex-1 overflow-y-auto bg-transparent">
          {isBlockedModule ? null : children}
        </main>

      </div>
    </div>
    </NotificationProvider>
  );
}