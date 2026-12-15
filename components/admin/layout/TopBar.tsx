"use client";

import { useState, useEffect } from "react";
import { Grid, Menu, LogOut, Shield, User, ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { signOutAdmin } from "@/lib/auth/admin-signout";
import { NotificationBell } from "./NotificationBell";
import { SoundSettings } from "./SoundSettings";
import { getAuthUser, roleFromUser, type UserRole } from "@/lib/auth/roles";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

interface TopbarProps {
  onToggleSidebar?: () => void;
  onOpenSidebar: () => void;
}

export function Topbar({ onToggleSidebar, onOpenSidebar }: TopbarProps) {
  const router = useRouter();
  const [userEmail, setUserEmail] = useState<string>("");
  const [userName, setUserName] = useState<string>("Admin User");
  const [userRole, setUserRole] = useState<UserRole>(null);

  useEffect(() => {
    const getUser = async () => {
      /**
       * One lookup, not two. This used to call `getUser()` for the name and then
       * `getUserRole()` for the badge - and `getUserRole` reads the role off the
       * very same user object, so the second call was a whole extra round trip to
       * the auth server for something already in hand. Sequential, too, so the
       * in-flight sharing in `roles.ts` could not collapse them.
       */
      const user = await getAuthUser();

      if (user) {
        setUserEmail(user.email || "");
        // Extract name from email (before @) or use full name from metadata
        const displayName = user.user_metadata?.full_name ||
                           user.email?.split('@')[0].replace(/[._]/g, ' ').replace(/\b\w/g, l => l.toUpperCase()) ||
                           "Admin User";
        setUserName(displayName);
      }

      setUserRole(roleFromUser(user));
    };
    getUser();
  }, []);

  const handleLogout = async () => {
    try {
      const { error } = await signOutAdmin();

      if (error) {
        toast.error('Logout Failed', {
          description: 'An error occurred while signing out',
        });
        return;
      }

      toast.success('Logged Out', {
        description: 'You have been signed out successfully',
      });

      router.push('/admin/login');
      router.refresh();
    } catch (error) {
      toast.error('Logout Failed', {
        description: 'An unexpected error occurred',
      });
    }
  };

  return (
    <header className="min-h-[68px] flex-shrink-0 border-b border-[#27272a] bg-[var(--background)] flex items-center justify-between gap-3 px-3 sm:px-4 md:px-6 py-2 animate-in slide-in-from-top-full duration-500 z-40">
      <div className="flex min-w-0 flex-1 items-center gap-3 pr-1">
        <Button
          variant="ghost"
          size="icon"
          onClick={onOpenSidebar}
          className="text-white hover:bg-[var(--surface-hover)] md:hidden flex-shrink-0 h-9 w-9"
          aria-label="Open navigation sidebar menu"
        >
          <Menu className="h-5 w-5" />
        </Button>
        <div id="admin-topbar-page-slot" className="min-w-0 flex-1" />
      </div>

      {/* Global utilities and account actions live behind the avatar. */}
      <div className="flex shrink-0 items-center gap-2">
        <NotificationBell />
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label="Open account menu"
              className="flex items-center gap-1.5 rounded-full p-0.5 text-slate-300 transition hover:bg-white/5 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <span className="h-9 w-9 overflow-hidden rounded-full border border-[#374151] bg-[#1f2937] sm:h-10 sm:w-10">
                <img
                  src={`https://api.dicebear.com/7.x/avataaars/svg?seed=${userName}&backgroundColor=A855F7`}
                  alt=""
                  className="h-full w-full object-cover"
                />
              </span>
              <ChevronDown className="hidden h-3.5 w-3.5 sm:block" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60 border-[#27272a] bg-[var(--surface)] text-white">
            <DropdownMenuLabel className="space-y-1">
              <span className="block text-sm font-bold">{userName}</span>
              <span className="block truncate text-[11px] font-normal text-slate-400">{userEmail || "Arena Manager"}</span>
              {userRole && (
                <span className="inline-flex items-center gap-1 pt-1 text-[10px] font-bold uppercase tracking-wide text-amber-300">
                  {userRole === "admin" ? <Shield className="h-3 w-3" /> : <User className="h-3 w-3" />}
                  {userRole}
                </span>
              )}
            </DropdownMenuLabel>
            <DropdownMenuSeparator className="bg-[#27272a]" />
            <div className="flex items-center justify-between px-2 py-1.5">
              <span className="text-xs text-slate-300">Sound settings</span>
              <SoundSettings />
            </div>
            <DropdownMenuItem
              onSelect={(event) => event.preventDefault()}
              className="cursor-pointer text-slate-300 focus:bg-white/5 focus:text-white"
            >
              <Grid className="mr-2 h-4 w-4" />
              App switcher
            </DropdownMenuItem>
            <DropdownMenuSeparator className="bg-[#27272a]" />
            <DropdownMenuItem
              onSelect={() => void handleLogout()}
              className="cursor-pointer text-rose-300 focus:bg-rose-500/10 focus:text-rose-200"
            >
              <LogOut className="mr-2 h-4 w-4" />
              Logout
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
