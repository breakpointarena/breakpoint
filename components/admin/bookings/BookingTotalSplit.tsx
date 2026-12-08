import { Gamepad2, UtensilsCrossed } from "lucide-react";
import { formatCurrency } from "@/lib/currency";

interface BookingTotalSplitProps {
  deviceAmount: number;
  foodAmount: number;
  accessoriesAmount: number;
  showFood?: boolean;
  showAccessories?: boolean;
  className?: string;
}

/**
 * Displays a booking or customer group's net Games, Food, and Accessories
 * breakdown using compact icons instead of text labels.
 */
export function BookingTotalSplit({
  deviceAmount,
  foodAmount,
  accessoriesAmount,
  showFood = true,
  showAccessories = true,
  className = "flex flex-wrap items-center gap-x-2.5 gap-y-0.5 mt-1",
}: BookingTotalSplitProps) {
  return (
    <div className={className}>
      <span
        className="inline-flex items-center gap-1 whitespace-nowrap text-min text-secondary-content leading-none"
        title="Games"
        aria-label={`Games ₹${formatCurrency(deviceAmount)}`}
      >
        <Gamepad2 className="h-3.5 w-3.5 text-blue-400 flex-shrink-0" />
        <span>₹{formatCurrency(deviceAmount)}</span>
      </span>
      {showFood && foodAmount > 0 && (
        <span
          className="inline-flex items-center gap-1 whitespace-nowrap text-min text-secondary-content leading-none"
          title="Food"
          aria-label={`Food ₹${formatCurrency(foodAmount)}`}
        >
          <UtensilsCrossed className="h-3.5 w-3.5 text-amber-400 flex-shrink-0" />
          <span>₹{formatCurrency(foodAmount)}</span>
        </span>
      )}
      {showAccessories && accessoriesAmount > 0 && (
        <span
          className="inline-flex items-center gap-1 whitespace-nowrap text-min text-secondary-content leading-none"
          title="Accessories"
          aria-label={`Accessories ₹${formatCurrency(accessoriesAmount)}`}
        >
          <img src="/snooker-accessory-icon.png" alt="" className="h-3.5 w-3.5 flex-shrink-0 object-contain" />
          <span>₹{formatCurrency(accessoriesAmount)}</span>
        </span>
      )}
    </div>
  );
}
