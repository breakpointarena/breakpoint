"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ImagePlus, Loader2, Save, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createExpenseReceiptUpload, deleteExpenseReceiptUpload } from "@/app/(admin)/admin/reports/actions";
import {
  CAPITAL_ASSET_CATEGORIES,
  OPERATING_EXPENSE_GROUPS,
  OPERATING_EXPENSE_GROUP_NAMES,
  type OperatingExpenseGroup,
} from "@/lib/expenses/categories";
import { formatLocalDate } from "@/lib/utils/dates";
import { supabase } from "@/lib/supabase/client";
import type { ExpenseSubmissionInput } from "@/lib/expenses/types";

interface ExpenseEntryFormProps {
  onSubmit: (expense: ExpenseSubmissionInput) => Promise<{ success: boolean; error?: string }>;
  onSaved?: () => void | Promise<void>;
  onCancel?: () => void | Promise<void>;
  submitLabel?: string;
  initialValues?: Partial<ExpenseSubmissionInput>;
  existingReceiptUrl?: string | null;
}

const inputClass = "border-zinc-800 bg-[var(--background)] text-white";
const selectClass = "h-10 w-full rounded-md border border-zinc-800 bg-[var(--background)] px-3 text-sm text-white";
const GST_RATES = [5, 12, 18, 28];
const PAYMENT_METHODS = ["Cash", "UPI", "Card", "Bank transfer", "Other"];
const ASSET_LOCATIONS = ["Gaming Area", "Snooker Area", "Reception", "Kitchen", "Office", "Storage", "Other"];

export function ExpenseEntryForm({
  onSubmit,
  onSaved,
  onCancel,
  submitLabel = "Submit Expense",
  initialValues,
  existingReceiptUrl,
}: ExpenseEntryFormProps) {
  const [date, setDate] = useState(() => initialValues?.date || formatLocalDate(new Date()));
  const [category, setCategory] = useState<"operational" | "capital">(initialValues?.category || "operational");
  const [expenseGroup, setExpenseGroup] = useState<OperatingExpenseGroup | "">((initialValues?.expenseGroup as OperatingExpenseGroup | "") || "");
  const [subcategory, setSubcategory] = useState(initialValues?.subcategory || "");
  const [vendor, setVendor] = useState(initialValues?.vendor || "");
  const [description, setDescription] = useState(initialValues?.description || "");
  const [taxableAmount, setTaxableAmount] = useState(initialValues?.taxableAmount == null ? "" : String(initialValues.taxableAmount));
  const [gstApplicable, setGstApplicable] = useState(initialValues?.gstApplicable || false);
  const [gstin, setGstin] = useState(initialValues?.gstin || "");
  const [gstRate, setGstRate] = useState(initialValues?.gstRate == null ? "" : String(initialValues.gstRate));
  const [gstTaxType, setGstTaxType] = useState<"intra_state" | "inter_state">(initialValues?.gstTaxType || "intra_state");
  const [paymentMethod, setPaymentMethod] = useState(initialValues?.paymentMethod || "UPI");
  const [paymentStatus, setPaymentStatus] = useState<"paid" | "pending">(initialValues?.paymentStatus || "paid");
  const [invoiceNumber, setInvoiceNumber] = useState(initialValues?.invoiceNumber || "");
  const [notes, setNotes] = useState(initialValues?.notes || "");
  const [assetCategory, setAssetCategory] = useState(initialValues?.assetCategory || "");
  const [assetName, setAssetName] = useState(initialValues?.assetName || "");
  const [brandModel, setBrandModel] = useState(initialValues?.brandModel || "");
  const [serialNumber, setSerialNumber] = useState(initialValues?.serialNumber || "");
  const [warrantyExpiry, setWarrantyExpiry] = useState(initialValues?.warrantyExpiry || "");
  const [assetLocation, setAssetLocation] = useState(initialValues?.assetLocation || "");
  const [assetStatus, setAssetStatus] = useState<"active" | "sold" | "scrapped">(initialValues?.assetStatus || "active");
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [receiptPath, setReceiptPath] = useState<string | null>(initialValues?.receiptImagePath || null);
  const [receiptPreviewUrl, setReceiptPreviewUrl] = useState<string | null>(null);
  const [uploadingReceipt, setUploadingReceipt] = useState(false);
  const [saving, setSaving] = useState(false);
  const receiptInputRef = useRef<HTMLInputElement>(null);

  const baseAmount = Number(taxableAmount) || 0;
  const rate = gstApplicable ? Number(gstRate) || 0 : 0;
  const taxTotal = Math.round((baseAmount * rate / 100) * 100) / 100;
  const firstTaxPart = Math.round((taxTotal / 2) * 100) / 100;
  const cgst = gstTaxType === "intra_state" ? firstTaxPart : 0;
  const sgst = gstTaxType === "intra_state" ? Math.round((taxTotal - cgst) * 100) / 100 : 0;
  const igst = gstTaxType === "inter_state" ? taxTotal : 0;
  const total = Math.round((baseAmount + taxTotal) * 100) / 100;
  const availableSubcategories = expenseGroup ? OPERATING_EXPENSE_GROUPS[expenseGroup] : [];

  useEffect(() => {
    if (!receiptFile) {
      setReceiptPreviewUrl(null);
      return;
    }
    const objectUrl = URL.createObjectURL(receiptFile);
    setReceiptPreviewUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [receiptFile]);

  const removeReceipt = async () => {
    if (uploadingReceipt) return false;
    if (receiptPath && receiptPath !== (initialValues?.receiptImagePath || null)) {
      const result = await deleteExpenseReceiptUpload(receiptPath);
      if (!result.success) {
        toast.error(result.error || "Could not remove the receipt image.");
        return false;
      }
    }
    setReceiptPath(null);
    setReceiptFile(null);
    if (receiptInputRef.current) receiptInputRef.current.value = "";
    return true;
  };

  const handleReceiptSelect = async (file?: File) => {
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp", "image/avif"].includes(file.type)) {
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
      const { error } = await supabase.storage.from("expense-receipts").uploadToSignedUrl(grant.path, grant.token, file, {
        contentType: file.type,
        upsert: false,
      });
      if (error) {
        toast.error(`Receipt upload failed: ${error.message}`);
        return;
      }

      const oldPath = receiptPath;
      setReceiptPath(grant.path);
      setReceiptFile(file);
      if (oldPath && oldPath !== (initialValues?.receiptImagePath || null)) {
        const removed = await deleteExpenseReceiptUpload(oldPath);
        if (!removed.success) toast.error(removed.error || "The previous receipt could not be removed.");
      }
      toast.success("Receipt image uploaded.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Receipt upload failed.");
    } finally {
      setUploadingReceipt(false);
      if (receiptInputRef.current) receiptInputRef.current.value = "";
    }
  };

  const resetForm = () => {
    setDate(formatLocalDate(new Date()));
    setCategory("operational");
    setExpenseGroup("");
    setSubcategory("");
    setVendor("");
    setDescription("");
    setTaxableAmount("");
    setGstApplicable(false);
    setGstin("");
    setGstRate("");
    setGstTaxType("intra_state");
    setPaymentMethod("UPI");
    setPaymentStatus("paid");
    setInvoiceNumber("");
    setNotes("");
    setAssetCategory("");
    setAssetName("");
    setBrandModel("");
    setSerialNumber("");
    setWarrantyExpiry("");
    setAssetLocation("");
    setAssetStatus("active");
    setReceiptFile(null);
    setReceiptPath(null);
    if (receiptInputRef.current) receiptInputRef.current.value = "";
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving || uploadingReceipt) return;
    setSaving(true);
    const result = await onSubmit({
      date,
      description,
      category,
      expenseGroup: category === "operational" ? expenseGroup : null,
      subcategory: category === "operational" ? subcategory : null,
      vendor,
      taxableAmount: baseAmount,
      gstApplicable,
      gstin: gstApplicable ? gstin : null,
      gstRate: gstApplicable && gstRate ? rate : null,
      gstTaxType: gstApplicable && rate > 0 ? gstTaxType : null,
      paymentMethod,
      paymentStatus,
      invoiceNumber: invoiceNumber || null,
      notes: notes || null,
      assetCategory: category === "capital" ? assetCategory : null,
      assetName: category === "capital" ? assetName : null,
      brandModel: category === "capital" ? brandModel : null,
      serialNumber: category === "capital" ? serialNumber : null,
      warrantyExpiry: category === "capital" && warrantyExpiry ? warrantyExpiry : null,
      assetLocation: category === "capital" ? assetLocation : null,
      assetStatus: category === "capital" ? assetStatus : null,
      receiptImagePath: receiptPath,
    });
    setSaving(false);
    if (!result.success) {
      toast.error(result.error || "Could not save the expense.");
      return;
    }
    toast.success("Expense saved successfully.");
    resetForm();
    await onSaved?.();
  };

  const handleCancel = async () => {
    if (saving || uploadingReceipt) return;
    if (!(await removeReceipt())) return;
    onCancel?.();
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="expense-date">{category === "operational" ? "Expense date" : "Purchase date"}</Label>
          <Input id="expense-date" type="date" required value={date} onChange={(event) => setDate(event.target.value)} className={`${inputClass} [color-scheme:dark]`} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="expense-type">Expense type</Label>
          <select id="expense-type" required value={category} onChange={(event) => {
            setCategory(event.target.value as "operational" | "capital");
            setExpenseGroup("");
            setSubcategory("");
          }} className={selectClass}>
            <option value="operational">Operational expense (OpEx)</option>
            <option value="capital">Capital expense (CapEx)</option>
          </select>
        </div>
      </div>

      {category === "operational" ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="expense-group">Expense category</Label>
            <select id="expense-group" required value={expenseGroup} onChange={(event) => {
              setExpenseGroup(event.target.value as OperatingExpenseGroup | "");
              setSubcategory("");
            }} className={selectClass}>
              <option value="">Select a category</option>
              {OPERATING_EXPENSE_GROUP_NAMES.map((group) => <option key={group} value={group}>{group}</option>)}
            </select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="expense-subcategory">Subcategory</Label>
            <select id="expense-subcategory" required value={subcategory} onChange={(event) => setSubcategory(event.target.value)} className={selectClass} disabled={!expenseGroup}>
              <option value="">Select a subcategory</option>
              {availableSubcategories.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </div>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="asset-category">Asset category</Label>
            <select id="asset-category" required value={assetCategory} onChange={(event) => setAssetCategory(event.target.value)} className={selectClass}>
              <option value="">Select an asset category</option>
              {CAPITAL_ASSET_CATEGORIES.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="asset-name">Asset name</Label>
            <Input id="asset-name" required maxLength={200} value={assetName} onChange={(event) => setAssetName(event.target.value)} placeholder="e.g., PlayStation 5" className={inputClass} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="asset-brand-model">Brand / model</Label>
            <Input id="asset-brand-model" value={brandModel} onChange={(event) => setBrandModel(event.target.value)} className={inputClass} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="asset-serial-number">Serial number</Label>
            <Input id="asset-serial-number" value={serialNumber} onChange={(event) => setSerialNumber(event.target.value)} className={inputClass} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="asset-warranty-expiry">Warranty expiry</Label>
            <Input id="asset-warranty-expiry" type="date" value={warrantyExpiry} onChange={(event) => setWarrantyExpiry(event.target.value)} className={`${inputClass} [color-scheme:dark]`} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="asset-location">Asset location</Label>
            <select id="asset-location" value={assetLocation} onChange={(event) => setAssetLocation(event.target.value)} className={selectClass}>
              <option value="">Select a location</option>
              {ASSET_LOCATIONS.map((location) => <option key={location} value={location}>{location}</option>)}
            </select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="asset-status">Asset status</Label>
            <select id="asset-status" required value={assetStatus} onChange={(event) => setAssetStatus(event.target.value as "active" | "sold" | "scrapped")} className={selectClass}>
              <option value="active">Active</option>
              <option value="sold">Sold</option>
              <option value="scrapped">Scrapped</option>
            </select>
          </div>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="expense-vendor">Vendor / paid to</Label>
          <Input id="expense-vendor" required maxLength={200} value={vendor} onChange={(event) => setVendor(event.target.value)} placeholder="Vendor or person paid" className={inputClass} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="expense-description">Description</Label>
          <Input id="expense-description" required maxLength={500} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="What was purchased or paid for?" className={inputClass} />
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="expense-amount">{gstApplicable ? "Taxable amount (₹)" : "Amount (₹)"}</Label>
          <Input id="expense-amount" type="number" inputMode="decimal" min="0.01" step="0.01" required value={taxableAmount} onChange={(event) => setTaxableAmount(event.target.value)} placeholder="0.00" className={inputClass} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="expense-gst-applicable">GST applicable?</Label>
          <select id="expense-gst-applicable" required value={gstApplicable ? "yes" : "no"} onChange={(event) => {
            const applicable = event.target.value === "yes";
            setGstApplicable(applicable);
            if (!applicable) { setGstRate(""); setGstin(""); }
          }} className={selectClass}>
            <option value="no">No</option>
            <option value="yes">Yes</option>
          </select>
        </div>
      </div>

      {gstApplicable && (
        <div className="space-y-4 rounded-lg border border-zinc-800 bg-[var(--background)] p-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="expense-gstin">GSTIN (optional)</Label>
              <Input id="expense-gstin" maxLength={15} value={gstin} onChange={(event) => setGstin(event.target.value.toUpperCase())} placeholder="15-character GSTIN" className={inputClass} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="expense-gst-rate">GST rate</Label>
              <select id="expense-gst-rate" value={gstRate} onChange={(event) => setGstRate(event.target.value)} className={selectClass}>
                <option value="">Not specified</option>
                {GST_RATES.map((item) => <option key={item} value={item}>{item}%</option>)}
              </select>
            </div>
            {rate > 0 && (
              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor="expense-gst-tax-type">Tax type</Label>
                <select id="expense-gst-tax-type" required value={gstTaxType} onChange={(event) => setGstTaxType(event.target.value as "intra_state" | "inter_state")} className={selectClass}>
                  <option value="intra_state">Within state (CGST + SGST)</option>
                  <option value="inter_state">Outside state (IGST)</option>
                </select>
              </div>
            )}
          </div>
          {rate > 0 && (
            <div className="grid gap-3 text-sm sm:grid-cols-4">
              <div className="rounded-md border border-zinc-800 p-3"><span className="block text-xs text-secondary-content">Taxable amount</span><strong>₹{baseAmount.toFixed(2)}</strong></div>
              {gstTaxType === "intra_state" ? <>
                <div className="rounded-md border border-zinc-800 p-3"><span className="block text-xs text-secondary-content">CGST ({rate / 2}%)</span><strong>₹{cgst.toFixed(2)}</strong></div>
                <div className="rounded-md border border-zinc-800 p-3"><span className="block text-xs text-secondary-content">SGST ({rate / 2}%)</span><strong>₹{sgst.toFixed(2)}</strong></div>
              </> : <div className="rounded-md border border-zinc-800 p-3"><span className="block text-xs text-secondary-content">IGST ({rate}%)</span><strong>₹{igst.toFixed(2)}</strong></div>}
              <div className="rounded-md border border-primary/40 bg-primary/5 p-3"><span className="block text-xs text-secondary-content">Total amount</span><strong className="text-primary">₹{total.toFixed(2)}</strong></div>
            </div>
          )}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="expense-payment-method">Payment method</Label>
          <select id="expense-payment-method" required value={paymentMethod} onChange={(event) => setPaymentMethod(event.target.value)} className={selectClass}>
            {PAYMENT_METHODS.map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="expense-payment-status">Payment status</Label>
          <select id="expense-payment-status" required value={paymentStatus} onChange={(event) => setPaymentStatus(event.target.value as "paid" | "pending")} className={selectClass}>
            <option value="paid">Paid</option>
            <option value="pending">Pending</option>
          </select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="expense-invoice">Invoice / bill number (optional)</Label>
          <Input id="expense-invoice" maxLength={120} value={invoiceNumber} onChange={(event) => setInvoiceNumber(event.target.value)} className={inputClass} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="expense-total">{category === "operational" ? "Total amount" : "Total cost"}</Label>
          <Input id="expense-total" readOnly value={total.toFixed(2)} className={`${inputClass} font-bold text-primary`} />
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor="expense-notes">Notes (optional)</Label>
        <textarea id="expense-notes" maxLength={2000} value={notes} onChange={(event) => setNotes(event.target.value)} rows={3} className="w-full rounded-md border border-zinc-800 bg-[var(--background)] px-3 py-2 text-sm text-white placeholder:text-zinc-500" placeholder="Additional details" />
      </div>

      <div className="space-y-2">
        <Label htmlFor="expense-receipt">Receipt image (optional)</Label>
        <input ref={receiptInputRef} id="expense-receipt" type="file" accept="image/jpeg,image/png,image/webp,image/avif" className="sr-only" onChange={(event) => void handleReceiptSelect(event.target.files?.[0])} />
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" variant="outline" disabled={uploadingReceipt || saving} onClick={() => receiptInputRef.current?.click()} className="border-zinc-700 text-white">
            {uploadingReceipt ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ImagePlus className="mr-2 h-4 w-4" />}
            {uploadingReceipt ? "Uploading receipt…" : receiptFile ? "Change image" : "Upload image"}
          </Button>
          {receiptFile && <>
            <img src={receiptPreviewUrl || ""} alt="Receipt preview" className="h-12 w-16 rounded-md border border-zinc-700 object-cover" />
            <span className="max-w-48 truncate text-xs text-secondary-content">{receiptFile.name}</span>
          </>}
          {!receiptFile && receiptPath && existingReceiptUrl && <a href={existingReceiptUrl} target="_blank" rel="noopener noreferrer" className="text-sm font-semibold text-primary hover:underline">View current receipt</a>}
          {receiptPath && <Button type="button" variant="ghost" size="sm" disabled={saving || uploadingReceipt} onClick={() => void removeReceipt()} className="text-secondary-content hover:text-white"><X className="mr-1 h-4 w-4" />Remove</Button>}
        </div>
        <p className="text-xs text-secondary-content">JPG, PNG, WebP, or AVIF · up to 8 MB.</p>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={saving || uploadingReceipt} className="bg-primary font-black text-black">
          {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
          {saving ? "Saving…" : submitLabel}
        </Button>
        {onCancel && <Button type="button" variant="ghost" disabled={saving || uploadingReceipt} onClick={() => void handleCancel()} className="text-secondary-content"><X className="mr-1 h-4 w-4" />Cancel</Button>}
      </div>
    </form>
  );
}
