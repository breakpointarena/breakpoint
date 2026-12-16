"use client";

import { useEffect, useState } from "react";
import { BreakpointLoader } from "@/components/shared/BreakpointLoader";
import { useRouter } from "next/navigation";
import { useAppDispatch } from "@/lib/redux/hooks";
import { setDeviceType, setPricing, resetBooking } from "@/lib/redux/slices/bookingSlice";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Users, Sparkles } from 'lucide-react';
import { getDeviceTypesWithAvailability } from "./actions";
import Link from "next/link";
import { hourlyRateForPlayerCount } from "@/lib/payments/money";
import { useBrand } from "@/components/shared/BrandProvider";
import { ONLINE_PAYMENTS_DISABLED_MESSAGE } from "@/lib/tenant/types";

export default function GamingStationPage() {
  const brand = useBrand();
  const router = useRouter();
  const dispatch = useAppDispatch();

  const [loading, setLoading] = useState(true);
  const [deviceTypes, setDeviceTypes] = useState<any[]>([]);
  const [activeFilter, setActiveFilter] = useState("All Devices");

  const deviceFilters = [
    { label: "Console", matches: (type: any) => type.name === "ps5" || type.name === "private_ps5" },
    { label: "PC", matches: (type: any) => type.name === "gaming_pc" },
    { label: "Snooker", matches: (type: any) => type.name?.includes("snooker") },
    { label: "American Pool", matches: (type: any) => type.name === "american_pool" || type.name === "american_snooker" },
    { label: "F1 Simulator", matches: (type: any) => type.name === "other" || type.name === "f1_simulator" || /f1 simulator|fi simulator/i.test(type.display_name || "") },
  ];
  const visibleFilters = [
    "All Devices",
    ...deviceFilters
      .filter((filter) => deviceTypes.some((type) => filter.matches(type) && Number(type.total_devices_count) > 0))
      .map((filter) => filter.label),
  ];
  const selectedDeviceFilter = deviceFilters.find((filter) => filter.label === activeFilter);

  useEffect(() => {
    // Reset booking state when starting a new booking
    dispatch(resetBooking());

    async function loadDeviceTypes() {
      const res = await getDeviceTypesWithAvailability();
      if (res.success) setDeviceTypes(res.deviceTypes);
      setLoading(false);
    }
    loadDeviceTypes();
  }, [dispatch]);

  const handleSelectAndProceed = (deviceType: any) => {
    const groupHourlyRate = Number(deviceType.regular_hourly_rate) || 0;
    const singlePlayerHourlyRate = Number(deviceType.single_player_hourly_rate ?? groupHourlyRate) || 0;
    const hourlyRate = hourlyRateForPlayerCount(deviceType.name, groupHourlyRate, singlePlayerHourlyRate, 1);

    dispatch(setDeviceType({
      id: deviceType.id,
      name: deviceType.display_name,
      hourlyRate: groupHourlyRate,
      singlePlayerHourlyRate,
      includedPlayers: deviceType.included_players,
      maxPlayers: deviceType.max_players,
      extraPlayerCharge: Number(deviceType.extra_player_charge)
    }));

    dispatch(setPricing({
      subtotal: hourlyRate,
      subscriptionDiscount: 0,
      promoDiscount: 0,
      total: hourlyRate
    }));
    router.push("/booking/slots-v2");
  };

  if (loading) {
    return (
      <div className="h-[50vh] flex items-center justify-center">
        <BreakpointLoader size="md" text="Loading devices..." />
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-in fade-in duration-200 pb-12">
      <div className="pt-15 pb-4 px-4">
        <div className="space-y-1 relative z-0">
          <nav className="text-xs font-black uppercase tracking-widest text-zinc-400 mb-2">
            <Link href="/" className="hover:text-primary transition-colors">
              HOME
            </Link>
            <span className="mx-1.5 text-zinc-700">›</span>
            <span className="text-primary">SELECT DEVICE</span>
          </nav>

          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
            <h2 className="text-xl font-black uppercase text-white tracking-tight">
              CHOOSE YOUR GAMING STATION
            </h2>
            <Button
              onClick={() => router.push("/")}
              className="bg-gradient-primary text-[var(--button-text)] font-black text-xs uppercase h-9 px-4 w-full md:w-auto"
            >
              ← BACK TO HOME
            </Button>
          </div>
        </div>
      </div>

      {!brand.onlinePaymentsEnabled && (
        <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs sm:text-sm text-amber-200 font-medium">
          {ONLINE_PAYMENTS_DISABLED_MESSAGE} You can still view station rates and availability below.
        </div>
      )}

      <div className="flex items-center justify-between border-b border-zinc-900 pb-4">
        <div className="flex flex-wrap gap-2">
          {visibleFilters.map((tag) => (
            <button
              key={tag}
              onClick={() => setActiveFilter(tag)}
              className={`px-4 py-2.5 text-xs font-black uppercase border rounded-xl transition-all whitespace-nowrap ${activeFilter === tag
                  ? "bg-gradient-primary text-[var(--button-text)] border-primary"
                  : "bg-zinc-900 border-zinc-800 text-zinc-400 hover:border-zinc-700"
                }`}
            >
              {tag}
            </button>
          ))}
        </div>
      </div>

      {/* DEVICE TYPES GRID CONTAINER */}
      <div className="max-w-7xl mx-auto w-full grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-10">
        {deviceTypes
          .filter((type) => Number(type.total_devices_count ?? 0) > 0 && (!selectedDeviceFilter || selectedDeviceFilter.matches(type)))
          .map((deviceType) => {
            const isAvail = deviceType.available_devices_count > 0;
            return (
              <Card key={deviceType.id} className="bg-[#111] border border-zinc-900 overflow-hidden flex flex-col justify-between rounded-xl shadow-lg group glow-box-hover">

                <div className="relative w-full aspect-video overflow-hidden bg-zinc-950 border-b border-zinc-900">
                  {deviceType.image_url ? (
                    <img
                      src={deviceType.image_url}
                      alt={deviceType.display_name}
                      className="w-full h-full object-cover object-center transition-transform duration-500 group-hover:scale-105"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-zinc-800">
                      <Sparkles className="h-8 w-8 opacity-20" />
                    </div>
                  )}

                  {/* What the floor looks like this minute, and nothing more.
                      "Fully booked" was a verdict on the whole day drawn from
                      one customer sitting down, and it used to close the card
                      with it - including for dates the session cannot touch. */}
                  <span className={`absolute top-2 right-2 md:top-4 md:right-4 backdrop-blur-md border text-xs font-black uppercase tracking-wider px-2 py-1 rounded-md shadow-2xl z-30 ${isAvail
                    ? "bg-black/90 border-green-500/30 text-green-400"
                    : "bg-black/95 border-amber-500/40 text-amber-400"
                    }`}>
                    {isAvail ? `${deviceType.available_devices_count} AVAILABLE NOW` : "IN USE RIGHT NOW"}
                  </span>
                </div>

                <div className="p-4 space-y-3 flex-1 flex flex-col justify-between">
                  <div className="space-y-2">
                    <div className="flex justify-between items-start gap-2">
                      <div className="flex-1">
                        <h4 className="font-black text-sm text-white uppercase tracking-tight">
                          {deviceType.display_name}
                        </h4>
                        <p className="text-min text-secondary-content font-bold mt-0.5 flex items-center gap-1">
                          <Users className="h-3 w-3" />
                          {deviceType.name?.includes("ps5") ? "Group priced per player" : `${deviceType.included_players} included`} • Max {deviceType.max_players}
                        </p>
                      </div>
                      <div className="text-right flex-shrink-0 flex items-baseline gap-1 mt-1">
                        <span className="text-lg font-black text-primary">₹{Number(deviceType.regular_hourly_rate)}</span>
                        <span className="text-xs text-zinc-300 font-bold">/hr</span>
                      </div>
                    </div>

                    {/* No clamp: the card is normal flow inside a grid, so rows equalise
                        height and `justify-between` keeps the buttons aligned. Clamping to
                        2 lines was cutting the longer blurbs (e.g. the PS5 one). */}
                    <p className="text-description leading-relaxed font-medium bg-zinc-950/40 p-2 rounded border border-zinc-900/60 glow-box-hover">
                      {deviceType.description || "Premium gaming experience with top-tier equipment."}
                    </p>
                  </div>

                  <div className="pt-2">
                    {/* Always open. Which hours are free is a question about a
                        date and a duration, and the slot picker behind this
                        button is what answers it - a station in use this evening
                        has nothing to say about tomorrow, or about ten o'clock
                        tonight once the customer on it has said they are leaving
                        at nine. */}
                    <Button
                      onClick={() => handleSelectAndProceed(deviceType)}
                      variant="gradient"
                      className="w-full text-xs font-black uppercase py-5 rounded-lg transition-all active:scale-[0.99]"
                    >
                      SELECT {deviceType.display_name.toUpperCase()}
                    </Button>
                  </div>
                </div>
              </Card>
            );
          })}
      </div>
    </div>
  );
}
