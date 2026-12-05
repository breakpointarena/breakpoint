"use client";

import { useMemo, useState } from "react";
import { Loader2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { SharedPlayCustomer } from "@/lib/types/shared-play";

interface ParticipantCustomerLinkControlProps {
  participantName: string;
  customers: SharedPlayCustomer[];
  excludedCustomerIds: string[];
  selectedCustomerId: string;
  onSelectCustomerId: (customerId: string) => void;
  onLink: () => void;
  loadingCustomers?: boolean;
  isLinking?: boolean;
  placeholder?: string;
  className?: string;
}

export function ParticipantCustomerLinkControl({
  participantName,
  customers,
  excludedCustomerIds,
  selectedCustomerId,
  onSelectCustomerId,
  onLink,
  loadingCustomers = false,
  isLinking = false,
  placeholder = "Select customer account to tag",
  className = "flex w-full flex-wrap items-center gap-2 pt-1",
}: ParticipantCustomerLinkControlProps) {
  const [open, setOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  const availableCustomers = useMemo(() => {
    const excluded = new Set(excludedCustomerIds);
    return customers.filter((customer) => !excluded.has(customer.id));
  }, [customers, excludedCustomerIds]);

  const filteredCustomers = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return availableCustomers;
    return availableCustomers.filter(
      (customer) =>
        customer.name.toLowerCase().includes(query) ||
        customer.phone.toLowerCase().includes(query) ||
        customer.email?.toLowerCase().includes(query)
    );
  }, [availableCustomers, searchQuery]);

  const selectedCustomer = customers.find((customer) => customer.id === selectedCustomerId);

  return (
    <div className={className}>
      <Popover
        open={open}
        onOpenChange={(nextOpen) => {
          setOpen(nextOpen);
          if (!nextOpen) setSearchQuery("");
        }}
      >
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            aria-label={`Select customer account for ${participantName}`}
            disabled={loadingCustomers || availableCustomers.length === 0 || isLinking}
            className="h-8 min-w-0 flex-1 justify-between border-[#3f3f46] bg-[var(--background)] px-2.5 text-left text-xs font-normal text-white hover:bg-zinc-900"
          >
            <span className="truncate">
              {loadingCustomers
                ? "Loading customer accounts..."
                : selectedCustomer
                  ? `${selectedCustomer.name} · ${selectedCustomer.phone}`
                  : placeholder}
            </span>
            <Search className="ml-2 h-3.5 w-3.5 shrink-0 text-secondary-content" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className="w-[min(22rem,calc(100vw-2rem))] border-[#3f3f46] bg-[var(--surface)] p-2 text-white"
        >
          <div className="relative">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-secondary-content" />
            <Input
              autoFocus
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search name or phone..."
              aria-label={`Search customer for ${participantName}`}
              className="h-9 border-[#3f3f46] bg-[var(--background)] pl-9 text-white"
            />
          </div>
          <div
            className="mt-2 max-h-[35vh] min-h-0 overflow-y-scroll overscroll-contain touch-pan-y"
            onWheel={(event) => event.stopPropagation()}
            onTouchMove={(event) => event.stopPropagation()}
          >
            {filteredCustomers.map((customer) => (
              <button
                key={customer.id}
                type="button"
                onClick={() => {
                  onSelectCustomerId(customer.id);
                  setOpen(false);
                  setSearchQuery("");
                }}
                className="flex w-full flex-col rounded px-3 py-2 text-left hover:bg-zinc-800"
              >
                <span className="text-sm font-semibold text-white">{customer.name}</span>
                <span className="text-xs text-secondary-content">
                  {customer.phone}
                  {customer.email ? ` · ${customer.email}` : ""}
                </span>
              </button>
            ))}
            {filteredCustomers.length === 0 && (
              <p className="px-3 py-4 text-center text-xs text-secondary-content">
                No matching unlinked customers.
              </p>
            )}
          </div>
        </PopoverContent>
      </Popover>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={loadingCustomers || isLinking || !selectedCustomerId}
        onClick={onLink}
        className="h-8 shrink-0 border-primary/40 px-2 text-xs text-primary"
      >
        {isLinking ? <Loader2 className="h-3 w-3 animate-spin" /> : "Link account"}
      </Button>
      {!loadingCustomers && availableCustomers.length === 0 && (
        <p className="w-full text-[11px] text-secondary-content">
          No customer accounts are available to link.
        </p>
      )}
    </div>
  );
}
