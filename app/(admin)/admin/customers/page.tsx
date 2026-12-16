"use client";

import { useEffect, useState } from "react";
import { BreakpointLoader } from "@/components/shared/BreakpointLoader";
import { getLiveCustomerRegistryAction } from "./actions";
import { getArenaSettingsAction } from "@/app/(admin)/admin/settings/actions";
import { CustomerTable } from "@/components/admin/customers/CustomerTable";
import { AddCustomerModal } from "@/components/admin/customers/AddCustomerModal";
import { CustomerRow } from "@/lib/types/customers";
import { Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";

export default function AdminCustomersDashboard() {
  const [customers, setCustomers] = useState<CustomerRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [canAdjustWallet, setCanAdjustWallet] = useState(false);
  const [walletEnabled, setWalletEnabled] = useState(true);
  const [subscriptionEnabled, setSubscriptionEnabled] = useState(true);

  useEffect(() => {
    loadCustomerDatabase();
    const loadSettings = () => {
      getArenaSettingsAction()
        .then((res) => {
          if (res.success) {
            setWalletEnabled(res.effectiveSettings.walletEnabled);
            setSubscriptionEnabled(res.effectiveSettings.subscriptionEnabled);
          }
        })
        .catch(() => {});
    };
    loadSettings();
    window.addEventListener("breakpoint:arena-settings-changed", loadSettings);
    return () => window.removeEventListener("breakpoint:arena-settings-changed", loadSettings);
  }, []);

  async function loadCustomerDatabase() {
    setLoading(true);
    setError(null);
    const res = await getLiveCustomerRegistryAction();
    setCanAdjustWallet(res.canAdjustWallet === true);
    if (res.error) {
      toast.error(res.error);
      setError(res.error);
    } else {
      setCustomers(res.data as CustomerRow[]);
    }
    setLoading(false);
  }

  return (
    <div className="mx-auto w-full max-w-7xl space-y-6 p-3 text-white animate-in fade-in duration-300 sm:p-6">

      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b border-zinc-900 pb-5">
        <div>
          <h1 className="text-2xl font-black uppercase tracking-tight flex items-center gap-2">
            <Users className="h-6 w-6 text-primary" /> Customer Directory
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-zinc-500">
            Search and manage customer profiles
            {subscriptionEnabled ? ", memberships" : ""}
            {walletEnabled ? ", and wallet credits" : ""}.
          </p>
        </div>
        <AddCustomerModal onCreated={loadCustomerDatabase} />
      </div>

      {error ? (
        <div className="h-48 w-full flex flex-col items-center justify-center gap-4 border border-red-900/20 rounded-xl bg-red-950/10">
          <div className="text-red-400 text-sm font-bold">Failed to load customers</div>
          <div className="text-min-enhanced text-secondary-content">{error}</div>
          <Button
            onClick={loadCustomerDatabase}
            variant="outline"
            className="border-red-500/30 text-red-400 hover:bg-red-950/20"
          >
            Try Again
          </Button>
        </div>
      ) : loading ? (
        <div className="h-48 w-full flex items-center justify-center border border-zinc-900 rounded-xl bg-[var(--surface)]">
          <BreakpointLoader size="md" />
        </div>
      ) : (
        <CustomerTable
          customers={customers}
          onSubscriptionAssigned={loadCustomerDatabase}
          canAdjustWallet={canAdjustWallet && walletEnabled}
          walletEnabled={walletEnabled}
          subscriptionEnabled={subscriptionEnabled}
        />
      )}
    </div>
  );
}
