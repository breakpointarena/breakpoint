"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { roundToTwo } from "@/lib/currency";
import {
  getPaymentSplitTotal,
  isPaymentSplitValid,
  type PaymentSplit,
} from "@/lib/bookings/paymentSplit";

interface SplitPaymentSectionProps {
  value: PaymentSplit;
  onChange: (next: PaymentSplit) => void;
  balanceDue: number;
  walletBalance: number;
  disabled?: boolean;
  className?: string;
}

const OFFLINE_METHOD_FIELDS: Array<{
  key: "upiAmount" | "cashAmount" | "cardAmount";
  label: string;
  icon: string;
}> = [
  { key: "upiAmount", label: "UPI", icon: "📱" },
  { key: "cashAmount", label: "Cash", icon: "💵" },
  { key: "cardAmount", label: "Card", icon: "💳" },
];

export function SplitPaymentSection({
  value,
  onChange,
  balanceDue,
  walletBalance,
  disabled = false,
  className = "bg-zinc-900 border border-zinc-800 rounded-xl p-4 space-y-3",
}: SplitPaymentSectionProps) {
  const normalizedBalance = Math.max(0, roundToTwo(Number(balanceDue) || 0));
  const normalizedWalletBalance = Math.max(0, roundToTwo(Number(walletBalance) || 0));
  const splitTotal = getPaymentSplitTotal(value);
  const splitValid = isPaymentSplitValid(value, normalizedBalance, normalizedWalletBalance);
  const remaining = Math.max(0, roundToTwo(normalizedBalance - splitTotal));
  const maxWalletAllowed = roundToTwo(Math.min(normalizedWalletBalance, normalizedBalance));

  const handleFieldChange = (field: keyof PaymentSplit, rawValue: string) => {
    const parsed = Math.max(0, roundToTwo(parseFloat(rawValue) || 0));
    const nextValue = field === "walletAmount" ? Math.min(parsed, maxWalletAllowed) : parsed;
    onChange({ ...value, [field]: nextValue });
  };

  return (
    <div className={className}>
      <Label className="text-xs font-black uppercase text-secondary-content block">
        Split Payment Across Methods
      </Label>

      {OFFLINE_METHOD_FIELDS.map(({ key, label, icon }) => (
        <div key={key} className="flex items-center gap-2">
          <span className="text-2xl">{icon}</span>
          <div className="flex-1">
            <Label className="text-xs text-zinc-400 uppercase">{label}</Label>
            <Input
              type="number"
              min="0"
              step="0.01"
              disabled={disabled}
              value={value[key] || ""}
              onChange={(e) => handleFieldChange(key, e.target.value)}
              className="bg-zinc-800 border-zinc-700 text-white h-9 text-sm"
              placeholder="0.00"
            />
          </div>
        </div>
      ))}

      {/* Wallet Credits */}
      <div className="flex items-center gap-2">
        <span className="text-2xl">👛</span>
        <div className="flex-1">
          <div className="flex items-center justify-between">
            <Label className="text-xs text-zinc-400 uppercase">Wallet credits</Label>
            <span className="text-xs text-zinc-500">
              Available: ₹{normalizedWalletBalance.toFixed(2)}
            </span>
          </div>
          <Input
            type="number"
            min="0"
            max={maxWalletAllowed}
            step="0.01"
            disabled={disabled || normalizedWalletBalance <= 0}
            value={value.walletAmount || ""}
            onChange={(e) => handleFieldChange("walletAmount", e.target.value)}
            className="bg-zinc-800 border-zinc-700 text-white h-9 text-sm"
            placeholder="0.00"
          />
        </div>
      </div>

      {/* Total Validator */}
      <div className="pt-2 border-t border-zinc-800">
        <div className="flex justify-between items-center">
          <span className="text-xs text-zinc-400">Total Split:</span>
          <span className={`text-sm font-black ${splitValid ? "text-green-400" : "text-red-400"}`}>
            ₹{splitTotal.toFixed(2)}
          </span>
        </div>
        {splitValid ? (
          <p className="mt-1 text-xs text-secondary-content">
            Remaining after this payment: ₹{remaining.toFixed(2)}
          </p>
        ) : (
          <p className="text-xs text-red-400 mt-1">
            Enter a payment up to ₹{normalizedBalance.toFixed(2)}
          </p>
        )}
      </div>

      {/* Quick Fill Buttons */}
      <div className="grid grid-cols-2 gap-2 pt-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={() =>
            onChange({ cashAmount: 0, cardAmount: 0, upiAmount: normalizedBalance, walletAmount: 0 })
          }
          className="w-full whitespace-nowrap text-xs h-8 border-zinc-700 hover:bg-zinc-800"
        >
          All UPI
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={() =>
            onChange({ cashAmount: normalizedBalance, cardAmount: 0, upiAmount: 0, walletAmount: 0 })
          }
          className="w-full whitespace-nowrap text-xs h-8 border-zinc-700 hover:bg-zinc-800"
        >
          All Cash
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={() =>
            onChange({ cashAmount: 0, cardAmount: normalizedBalance, upiAmount: 0, walletAmount: 0 })
          }
          className="w-full whitespace-nowrap text-xs h-8 border-zinc-700 hover:bg-zinc-800"
        >
          All Card
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled || normalizedWalletBalance <= 0}
          onClick={() => {
            const walletAmount = maxWalletAllowed;
            const upiAmount = Math.max(0, roundToTwo(normalizedBalance - walletAmount));
            onChange({ cashAmount: 0, cardAmount: 0, upiAmount, walletAmount });
          }}
          className="w-full whitespace-nowrap text-xs h-8 border-zinc-700 hover:bg-zinc-800"
        >
          Use Wallet
        </Button>
      </div>
    </div>
  );
}
