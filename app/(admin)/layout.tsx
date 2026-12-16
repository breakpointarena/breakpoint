"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useBrand } from "@/components/shared/BrandProvider";
import { getModuleRequiredForAdminPath } from "@/lib/tenant/packages";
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
  const pathname = usePathname();
  const router = useRouter();
  const brand = useBrand();
  const isLoginPage = pathname === "/admin/login";
  const requiredModule = isLoginPage ? null : getModuleRequiredForAdminPath(pathname);
  const isBlockedModule = Boolean(requiredModule && !brand.allowedModules[requiredModule]);

  useEffect(() => {
    if (isBlockedModule) {
      router.replace("/admin/dashboard");
    }
  }, [isBlockedModule, router]);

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