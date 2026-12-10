"use client";

import { useState } from "react";
import { usePathname } from "next/navigation";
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
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const pathname = usePathname();
  const isLoginPage = pathname === "/admin/login";

  return (
    <NotificationProvider>
      <ScrollToTop />
      {/* Toaster is mounted once in the root layout (app/layout.tsx).
          Mounting a second one here rendered every toast twice on admin routes. */}
      <div className="relative flex h-[100dvh] overflow-hidden bg-[var(--background)] font-sans md:h-screen">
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
          mobileOpen={mobileSidebarOpen}
          onOpenSidebar={() => setMobileSidebarOpen(true)}
          onClose={() => setMobileSidebarOpen(false)}
        />
      )}

      {/* 2. Main Content Area */}
      <div className="flex-1 flex flex-col h-screen overflow-hidden relative z-10">

        {/* Top Navigation - Receives toggle trigger hook */}
        {!isLoginPage && (
          <Topbar
            onToggleSidebar={() => setSidebarOpen(!sidebarOpen)}
            onOpenSidebar={() => setMobileSidebarOpen(true)}
          />
        )}

        {/* Page Content */}
        <main className="flex-1 overflow-y-auto bg-transparent">
          {children}
        </main>

      </div>
    </div>
    </NotificationProvider>
  );
}