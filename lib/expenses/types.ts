export interface ExpenseSubmissionInput {
  date: string;
  description: string;
  category: "operational" | "capital";
  expenseGroup: string | null;
  subcategory: string | null;
  vendor: string;
  taxableAmount: number;
  gstApplicable: boolean;
  gstin: string | null;
  gstRate: number | null;
  gstTaxType: "intra_state" | "inter_state" | null;
  paymentMethod: string;
  paymentStatus: "paid" | "pending";
  invoiceNumber: string | null;
  notes: string | null;
  assetCategory: string | null;
  assetName: string | null;
  brandModel: string | null;
  serialNumber: string | null;
  warrantyExpiry: string | null;
  assetLocation: string | null;
  assetStatus: "active" | "sold" | "scrapped" | null;
  receiptImagePath: string | null;
}
