"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, ImagePlus, Loader2, ReceiptIndianRupee, Save, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  createExpenseReceiptUpload,
  deleteExpenseReceiptUpload,
  getMyExpenses,
  submitStaffExpense,
} from "@/app/(admin)/admin/reports/actions";
import { formatLocalDate } from "@/lib/utils/dates";
import { supabase } from "@/lib/supabase/client";

type OwnExpense = {
  id: string;
  date: string;
  description: string;
  amount: number;
  category: "operational" | "capital";
  receipt_image_url: string | null;
};

export function StaffExpenseEntry() {
  const router = useRouter();
  const [date, setDate] = useState(() => formatLocalDate(new Date()));
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [category, setCategory] = useState<"operational" | "capital">("operational");
  const [saving, setSaving] = useState(false);
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [receiptPath, setReceiptPath] = useState<string | null>(null);
  const [receiptPreviewUrl, setReceiptPreviewUrl] = useState<string | null>(null);
  const [uploadingReceipt, setUploadingReceipt] = useState(false);
  const [myExpenses, setMyExpenses] = useState<OwnExpense[]>([]);
  const [loadingExpenses, setLoadingExpenses] = useState(true);
  const receiptInputRef = useRef<HTMLInputElement>(null);

  const loadMyExpenses = async () => {
    setLoadingExpenses(true);
    const result = await getMyExpenses();
    if (result.success) setMyExpenses(result.expenses as OwnExpense[]);
    else toast.error(result.error || "Could not load your submitted expenses.");
    setLoadingExpenses(false);
  };

  useEffect(() => {
    void loadMyExpenses();
  }, []);

  useEffect(() => {
    if (!receiptFile) {
      setReceiptPreviewUrl(null);
      return;
    }
    const objectUrl = URL.createObjectURL(receiptFile);
    setReceiptPreviewUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [receiptFile]);

  const handleReceiptSelect = async (file?: File) => {
    if (!file) return;
    const acceptedTypes = ["image/jpeg", "image/png", "image/webp", "image/avif"];
    if (!acceptedTypes.includes(file.type)) {
      toast.error("Choose a JPG, PNG, WebP, or AVIF image.");
      if (receiptInputRef.current) receiptInputRef.current.value = "";
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      toast.error("Receipt image must be 8 MB or smaller.");
      if (receiptInputRef.current) receiptInputRef.current.value = "";
      return;
    }

    setUploadingReceipt(true);
    try {
      const grant = await createExpenseReceiptUpload(file.type);
      if (!grant.success) {
        toast.error(grant.error || "Could not prepare the receipt upload.");
        return;
      }

      const { error } = await supabase.storage
        .from("expense-receipts")
        .uploadToSignedUrl(grant.path, grant.token, file, {
          contentType: file.type,
          upsert: false,
        });
      if (error) {
        toast.error(`Receipt upload failed: ${error.message}`);
        return;
      }

      const previousPath = receiptPath;
      setReceiptPath(grant.path);
      setReceiptFile(file);
      if (previousPath) {
        const removal = await deleteExpenseReceiptUpload(previousPath);
        if (!removal.success) toast.error(removal.error || "The previous receipt could not be removed.");
      }
      toast.success("Receipt image uploaded.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Receipt upload failed.");
    } finally {
      setUploadingReceipt(false);
      if (receiptInputRef.current) receiptInputRef.current.value = "";
    }
  };

  const handleRemoveReceipt = async () => {
    if (uploadingReceipt) return;
    if (receiptPath) {
      const result = await deleteExpenseReceiptUpload(receiptPath);
      if (!result.success) {
        toast.error(result.error || "Could not remove the receipt.");
        return;
      }
    }
    setReceiptPath(null);
    setReceiptFile(null);
    if (receiptInputRef.current) receiptInputRef.current.value = "";
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    const result = await submitStaffExpense({
      date,
      description,
      amount: Number(amount),
      category,
      receiptImagePath: receiptPath,
    });
    setSaving(false);

    if (!result.success) {
      toast.error(result.error || "Could not submit the expense.");
      return;
    }

    toast.success("Expense submitted successfully.");
    setDate(formatLocalDate(new Date()));
    setDescription("");
    setAmount("");
    setCategory("operational");
    setReceiptPath(null);
    setReceiptFile(null);
    if (receiptInputRef.current) receiptInputRef.current.value = "";
    await loadMyExpenses();
  };

  return (
    <div className="space-y-6 p-4 md:p-8">
      <div className="flex w-full justify-start">
        <Button
          type="button"
          variant="ghost"
          onClick={() => router.push("/admin/dashboard")}
          className="w-fit justify-start text-secondary-content hover:text-white"
        >
          <ArrowLeft className="mr-2 h-4 w-4" />
          Back to Dashboard
        </Button>
      </div>

      <div className="mx-auto max-w-2xl space-y-6">
        <div>
          <p className="text-xs font-black uppercase tracking-[0.18em] text-primary">Expense entry</p>
          <h1 className="mt-1 flex items-center gap-2 text-2xl font-black uppercase text-white">
            <ReceiptIndianRupee className="h-6 w-6 text-primary" />
            Add an Expense
          </h1>
          <p className="mt-2 text-sm text-secondary-content">
            You can review your own expense submissions here. The full expense ledger and reports are available to administrators only.
          </p>
        </div>

        <Card className="border-[#27272a] bg-[var(--surface)] p-5 md:p-6">
          <form onSubmit={handleSubmit} className="space-y-5">
          <div className="grid gap-5 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="staff-expense-date">Date</Label>
              <Input
                id="staff-expense-date"
                type="date"
                required
                value={date}
                onChange={(event) => setDate(event.target.value)}
                className="border-zinc-800 bg-[var(--background)] text-white [color-scheme:dark]"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="staff-expense-category">Category</Label>
              <select
                id="staff-expense-category"
                value={category}
                onChange={(event) => setCategory(event.target.value as "operational" | "capital")}
                className="h-10 w-full rounded-md border border-zinc-800 bg-[var(--background)] px-3 text-sm text-white"
              >
                <option value="operational">Operational expense</option>
                <option value="capital">Capital expense</option>
              </select>
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="staff-expense-description">What was the expense for?</Label>
            <Input
              id="staff-expense-description"
              required
              maxLength={500}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="For example, table repair or cleaning supplies"
              className="border-zinc-800 bg-[var(--background)] text-white"
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="staff-expense-amount">Amount (₹)</Label>
            <Input
              id="staff-expense-amount"
              type="number"
              inputMode="decimal"
              min="0.01"
              step="0.01"
              required
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              placeholder="0.00"
              className="border-zinc-800 bg-[var(--background)] text-white"
            />
          </div>

          <div className="space-y-2">
            <Label>Receipt image (optional)</Label>
            <input
              ref={receiptInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/avif"
              className="sr-only"
              onChange={(event) => void handleReceiptSelect(event.target.files?.[0])}
            />
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                variant="outline"
                disabled={uploadingReceipt || saving}
                onClick={() => receiptInputRef.current?.click()}
                className="border-zinc-700 text-white"
              >
                {uploadingReceipt
                  ? <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  : <ImagePlus className="mr-2 h-4 w-4" />}
                {uploadingReceipt ? "Uploading receipt…" : receiptFile ? "Change image" : "Upload image"}
              </Button>
              {receiptPreviewUrl && (
                <>
                  <img src={receiptPreviewUrl} alt="Receipt preview" className="h-12 w-16 rounded-md border border-zinc-700 object-cover" />
                  <span className="max-w-48 truncate text-xs text-secondary-content">{receiptFile?.name}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={saving || uploadingReceipt}
                    onClick={() => void handleRemoveReceipt()}
                    className="text-secondary-content hover:text-white"
                  >
                    <X className="mr-1 h-4 w-4" />Remove
                  </Button>
                </>
              )}
            </div>
            <p className="text-xs text-secondary-content">JPG, PNG, WebP, or AVIF · up to 8 MB. Receipt images are visible to admins only.</p>
          </div>

          <Button type="submit" disabled={saving || uploadingReceipt} className="w-full bg-primary font-black text-black sm:w-auto">
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            {saving ? "Submitting…" : "Submit Expense"}
          </Button>
          </form>
        </Card>

        <Card className="border-[#27272a] bg-[var(--surface)] p-5 md:p-6">
          <div className="mb-4 flex items-center justify-between gap-3">
            <h2 className="text-lg font-black uppercase text-white">Your submitted expenses</h2>
            <span className="text-xs text-secondary-content">Latest 50</span>
          </div>
          {loadingExpenses ? (
            <div className="flex items-center gap-2 py-6 text-sm text-secondary-content">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading your expenses...
            </div>
          ) : myExpenses.length === 0 ? (
            <p className="py-6 text-sm text-secondary-content">You have not submitted any expenses yet.</p>
          ) : (
            <div className="divide-y divide-zinc-800">
              {myExpenses.map((expense) => (
                <div key={expense.id} className="flex flex-wrap items-center justify-between gap-3 py-4 first:pt-0 last:pb-0">
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-white">{expense.description}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-secondary-content">
                      <span>{new Date(`${expense.date}T00:00:00`).toLocaleDateString()}</span>
                      <span>·</span>
                      <span className="capitalize">{expense.category === "capital" ? "Capital" : "Operational"}</span>
                      {expense.receipt_image_url && (
                        <>
                          <span>·</span>
                          <a href={expense.receipt_image_url} target="_blank" rel="noreferrer" className="text-primary hover:underline">View receipt</a>
                        </>
                      )}
                    </div>
                  </div>
                  <span className="whitespace-nowrap font-black text-primary">₹{Number(expense.amount).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
