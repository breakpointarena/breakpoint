"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { roundToTwo } from "@/lib/currency";
import {
  getPaymentSplitTotal,
  isPaymentSplitValid,
  rebalancePaymentSplit,
  type PaymentSplit,
} from "@/lib/bookings/paymentSplit";

interface SplitPaymentSectionProps {
  value: PaymentSplit;
  onChange: (next: PaymentSplit) => void;
  balanceDue: number;
  walletBalance: number;
  disabled?: boolean;
  hideWallet?: boolean;
  showOther?: boolean;
  allowZeroPayment?: boolean;
  className?: string;
}

const OFFLINE_METHOD_FIELDS: Array<{
  key: "upiAmount" | "cashAmount" | "cardAmount" | "otherAmount";
  label: string;
  icon: string;
  optionalOther?: boolean;
}> = [
  { key: "upiAmount", label: "UPI", icon: "📱" },
  { key: "cashAmount", label: "Cash", icon: "💵" },
  { key: "cardAmount", label: "Card", icon: "💳" },
  { key: "otherAmount", label: "Other", icon: "🧾", optionalOther: true },
];

export function SplitPaymentSection({
  value,
  onChange,
  balanceDue,
  walletBalance,
  disabled = false,
  hideWallet = false,
  showOther = false,
  allowZeroPayment = false,
  className = "bg-zinc-900 border border-zinc-800 rounded-xl p-3 space-y-2.5",
}: SplitPaymentSectionProps) {
  const normalizedBalance = Math.max(0, roundToTwo(Number(balanceDue) || 0));
  const normalizedWalletBalance = Math.max(0, roundToTwo(Number(walletBalance) || 0));
  const splitTotal = getPaymentSplitTotal(value);
  const splitValid =
    (allowZeroPayment && splitTotal === 0) ||
    isPaymentSplitValid(value, normalizedBalance, normalizedWalletBalance);
  const remaining = Math.max(0, roundToTwo(normalizedBalance - splitTotal));
  const maxWalletAllowed = roundToTwo(Math.min(normalizedWalletBalance, normalizedBalance));

  const visibleMethodFields = OFFLINE_METHOD_FIELDS.filter(
    (field) => !field.optionalOther || showOther
  );

  const handleFieldChange = (field: keyof PaymentSplit, rawValue: string) => {
    const parsed = Math.max(0, roundToTwo(parseFloat(rawValue) || 0));
    onChange(
      rebalancePaymentSplit(value, field, parsed, normalizedBalance, normalizedWalletBalance)
    );
  };

  return (
    <div className={className}>
      <Label className="text-xs font-black uppercase text-secondary-content block">
        Split Payment Across Methods
      </Label>

      <div className="grid grid-cols-2 gap-2.5">
        {visibleMethodFields.map(({ key, label, icon }) => (
          <div key={key} className="space-y-1">
            <Label className="flex items-center gap-1.5 text-[11px] text-zinc-400 uppercase">
              <span className="text-sm leading-none">{icon}</span>
              <span>{label}</span>
            </Label>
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
        ))}

        {/* Wallet Credits */}
        {!hideWallet && (
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-1">
              <Label className="flex items-center gap-1.5 text-[11px] text-zinc-400 uppercase">
                <span className="text-sm leading-none">👛</span>
                <span>Wallet</span>
              </Label>
              <span className="truncate text-[11px] text-zinc-500">
                Avail: ₹{normalizedWalletBalance.toFixed(2)}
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
        )}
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
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={() =>
            onChange({ cashAmount: 0, cardAmount: 0, upiAmount: normalizedBalance, walletAmount: 0, ...(showOther ? { otherAmount: 0 } : {}) })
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
            onChange({ cashAmount: normalizedBalance, cardAmount: 0, upiAmount: 0, walletAmount: 0, ...(showOther ? { otherAmount: 0 } : {}) })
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
            onChange({ cashAmount: 0, cardAmount: normalizedBalance, upiAmount: 0, walletAmount: 0, ...(showOther ? { otherAmount: 0 } : {}) })
          }
          className="w-full whitespace-nowrap text-xs h-8 border-zinc-700 hover:bg-zinc-800"
        >
          All Card
        </Button>
        {hideWallet ? (
          allowZeroPayment ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled}
              onClick={() =>
                onChange({ cashAmount: 0, cardAmount: 0, upiAmount: 0, walletAmount: 0, ...(showOther ? { otherAmount: 0 } : {}) })
              }
              className="w-full whitespace-nowrap text-xs h-8 border-zinc-700 hover:bg-zinc-800"
            >
              Unpaid (₹0)
            </Button>
          ) : showOther ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled}
              onClick={() =>
                onChange({ cashAmount: 0, cardAmount: 0, upiAmount: 0, walletAmount: 0, otherAmount: normalizedBalance })
              }
              className="w-full whitespace-nowrap text-xs h-8 border-zinc-700 hover:bg-zinc-800"
            >
              All Other
            </Button>
          ) : null
        ) : (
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
        )}
      </div>
    </div>
  );
}
