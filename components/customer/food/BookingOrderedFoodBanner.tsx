"use client";

import { useState } from "react";
import { Card } from "@/components/ui/card";
import { Clock, ChevronDown, Plus, Minus } from "lucide-react";

interface BookingOrderedFoodItem {
  id?: string;
  menu_item_id?: string | null;
  item_name: string;
  quantity: number;
  line_total: number | string;
  created_at?: string | null;
}

interface BookingOrderedFoodBannerProps {
  bookingNumber?: string | null;
  foodSubtotal?: number;
  items: BookingOrderedFoodItem[];
  getCartQuantity?: (menuItemId: string) => number;
  canAddItem?: (menuItemId: string) => boolean;
  onIncrement?: (menuItemId: string) => void;
  onDecrement?: (menuItemId: string) => void;
}

/** Displays items already ordered on an active booking with quick re-order controls. */
export function BookingOrderedFoodBanner({
  bookingNumber,
  foodSubtotal = 0,
  items,
  getCartQuantity,
  canAddItem,
  onIncrement,
  onDecrement,
}: BookingOrderedFoodBannerProps) {
  const [showAll, setShowAll] = useState(false);

  if (!items || items.length === 0) return null;

  const visibleItems = showAll ? items : items.slice(0, 3);
  const orderedQtyByMenuItem: Record<string, number> = {};
  for (const row of items) {
    if (row.menu_item_id) {
      orderedQtyByMenuItem[row.menu_item_id] =
        (orderedQtyByMenuItem[row.menu_item_id] || 0) + Number(row.quantity || 0);
    }
  }

  return (
    <Card className="bg-[#111] border border-primary/25 p-4 sm:p-5 rounded-2xl space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-primary/10 border border-primary/25 flex items-center justify-center">
            <Clock className="h-4 w-4 text-primary" />
          </div>
          <div>
            <h2 className="text-xs font-black uppercase tracking-wider text-white">
              Recently Ordered on Booking {bookingNumber ? `#${bookingNumber}` : ""}
            </h2>
            <p className="text-[11px] text-zinc-400">
              {items.length} item{items.length === 1 ? "" : "s"} already on your tab • Total ₹{foodSubtotal.toFixed(2)}
            </p>
          </div>
        </div>
        {items.length > 3 && (
          <button
            type="button"
            onClick={() => setShowAll((prev) => !prev)}
            className="flex items-center gap-1 text-xs font-bold text-primary hover:text-amber-300 transition-colors"
          >
            {showAll ? "Show Less" : `Show All (${items.length})`}
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showAll ? "rotate-180" : ""}`} />
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
        {visibleItems.map((ordered, index) => {
          const menuItemId = ordered.menu_item_id || "";
          const inCartQty = menuItemId && getCartQuantity ? getCartQuantity(menuItemId) : 0;
          const isAvailable = menuItemId && canAddItem ? canAddItem(menuItemId) : false;
          const showControls = Boolean(menuItemId && onIncrement && onDecrement);

          return (
            <div
              key={ordered.id || `${ordered.item_name}-${index}`}
              className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800/80"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-bold text-white truncate">{ordered.item_name}</span>
                  {index === 0 && (
                    <span className="text-[10px] font-black uppercase px-1.5 py-0.5 rounded bg-primary/15 text-primary border border-primary/25 flex-shrink-0">
                      Latest
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-zinc-400 mt-0.5">
                  Ordered: <span className="text-zinc-200 font-bold">x{ordered.quantity}</span>
                  {" • "}
                  <span className="text-primary font-bold tabular-nums">
                    ₹{Number(ordered.line_total || 0).toFixed(2)}
                  </span>
                  {ordered.created_at
                    ? ` • ${new Date(ordered.created_at).toLocaleTimeString("en-IN", {
                        hour: "2-digit",
                        minute: "2-digit",
                        timeZone: "Asia/Kolkata",
                      })}`
                    : ""}
                </p>
              </div>

              {showControls && (
                <div className="flex-shrink-0">
                  <div className="flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 p-1">
                    <button
                      type="button"
                      disabled={inCartQty === 0}
                      onClick={() => onDecrement!(menuItemId)}
                      aria-label={`Remove one ${ordered.item_name} from cart`}
                      className="h-6 w-6 flex items-center justify-center rounded bg-primary text-black transition-opacity hover:bg-primary-hover disabled:opacity-40 disabled:pointer-events-none"
                    >
                      <Minus className="h-3 w-3" />
                    </button>
                    <span className="w-5 text-center text-xs font-black text-white tabular-nums">
                      {inCartQty}
                    </span>
                    <button
                      type="button"
                      onClick={() => onIncrement!(menuItemId)}
                      disabled={!isAvailable}
                      aria-label={`Add one more ${ordered.item_name}`}
                      className="h-6 w-6 flex items-center justify-center rounded bg-primary text-black transition-opacity hover:bg-primary-hover disabled:opacity-40 disabled:pointer-events-none"
                    >
                      <Plus className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </Card>
  );
}
