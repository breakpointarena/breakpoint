"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Loader2, ReceiptIndianRupee, Search, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { PaginationBar } from "@/components/ui/pagination-bar";
import { ExpenseEntryForm } from "@/components/admin/expenses/ExpenseEntryForm";
import { getMyExpenses, submitStaffExpense } from "@/app/(admin)/admin/reports/actions";
import type { ExpenseSubmissionInput } from "@/lib/expenses/types";

type OwnExpense = {
  id: string;
  date: string;
  description: string;
  amount: number;
  category: "operational" | "capital";
  expense_group: string | null;
  subcategory: string | null;
  vendor: string | null;
  payment_status: "paid" | "pending";
  asset_name: string | null;
  receipt_image_url: string | null;
};

const EXPENSES_PER_PAGE = 10;

export function StaffExpenseEntry() {
  const router = useRouter();
  const [myExpenses, setMyExpenses] = useState<OwnExpense[]>([]);
  const [loadingExpenses, setLoadingExpenses] = useState(true);
  const [expenseSearch, setExpenseSearch] = useState("");
  const [expensePage, setExpensePage] = useState(1);

  const filteredExpenses = useMemo(() => {
    const query = expenseSearch.trim().toLowerCase();
    if (!query) return myExpenses;
    return myExpenses.filter((expense) =>
      [
        expense.description,
        expense.vendor,
        expense.expense_group,
        expense.subcategory,
        expense.asset_name,
        expense.category,
        expense.payment_status,
        expense.date,
      ]
        .filter(Boolean)
        .some((field) => String(field).toLowerCase().includes(query))
    );
  }, [myExpenses, expenseSearch]);

  const totalPages = Math.max(1, Math.ceil(filteredExpenses.length / EXPENSES_PER_PAGE));
  const currentPage = Math.min(expensePage, totalPages);
  const paginatedExpenses = useMemo(() => {
    const startIndex = (currentPage - 1) * EXPENSES_PER_PAGE;
    return filteredExpenses.slice(startIndex, startIndex + EXPENSES_PER_PAGE);
  }, [filteredExpenses, currentPage]);

  const loadMyExpenses = async () => {
    setLoadingExpenses(true);
    const result = await getMyExpenses();
    if (result.success) setMyExpenses(result.expenses as OwnExpense[]);
    else toast.error(result.error || "Could not load expenses.");
    setLoadingExpenses(false);
  };

  useEffect(() => {
    void loadMyExpenses();
  }, []);

  const handleSubmit = async (expense: ExpenseSubmissionInput) => {
    const result = await submitStaffExpense(expense);
    return { success: result.success, error: result.error };
  };

  return (
    <div className="space-y-6 p-4 md:p-8">
      <div className="flex w-full justify-start">
        <Button type="button" variant="ghost" onClick={() => router.push("/admin/dashboard")} className="w-fit justify-start text-secondary-content hover:text-white">
          <ArrowLeft className="mr-2 h-4 w-4" />Back to Dashboard
        </Button>
      </div>

      <div className="mx-auto max-w-3xl space-y-6">
        <div>
          <p className="text-xs font-black uppercase tracking-[0.18em] text-primary">Expense entry</p>
          <h1 className="mt-1 flex items-center gap-2 text-2xl font-black uppercase text-white">
            <ReceiptIndianRupee className="h-6 w-6 text-primary" />Add an Expense
          </h1>
          <p className="mt-2 text-sm text-secondary-content">
            Record an arena expense and review recent expenses. Full financial reports are available to administrators only.
          </p>
        </div>

        <Card className="border-[#27272a] bg-[var(--surface)] p-5 md:p-6">
          <ExpenseEntryForm onSubmit={handleSubmit} onSaved={loadMyExpenses} submitLabel="Submit Expense" />
        </Card>

        <Card className="border-[#27272a] bg-[var(--surface)] p-5 md:p-6">
          <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <h2 className="text-lg font-black uppercase text-white">Recent expenses</h2>
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
              <Input
                type="text"
                value={expenseSearch}
                onChange={(event) => {
                  setExpenseSearch(event.target.value);
                  setExpensePage(1);
                }}
                placeholder="Search expenses..."
                aria-label="Search recent expenses"
                className="h-9 border-zinc-700 bg-zinc-900 pl-9 pr-8 text-sm text-white placeholder:text-zinc-500"
              />
              {expenseSearch && (
                <button
                  type="button"
                  onClick={() => {
                    setExpenseSearch("");
                    setExpensePage(1);
                  }}
                  aria-label="Clear expense search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
          {loadingExpenses ? (
            <div className="flex items-center gap-2 py-6 text-sm text-secondary-content"><Loader2 className="h-4 w-4 animate-spin" />Loading expenses...</div>
          ) : filteredExpenses.length === 0 ? (
            <p className="py-6 text-sm text-secondary-content">
              {myExpenses.length === 0 ? "No expenses recorded yet." : "No matching expenses found."}
            </p>
          ) : (
            <>
              <div className="divide-y divide-zinc-800">
                {paginatedExpenses.map((expense) => (
                  <div key={expense.id} className="flex flex-wrap items-center justify-between gap-3 py-4 first:pt-0 last:pb-0">
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-white">{expense.description}</p>
                      <p className="mt-1 text-xs text-secondary-content">{expense.vendor || "Vendor not recorded"}</p>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-secondary-content">
                        <span>{new Date(`${expense.date}T00:00:00`).toLocaleDateString()}</span><span>·</span>
                        <span>{expense.category === "capital" ? expense.asset_name || "Capital expense" : [expense.expense_group, expense.subcategory].filter(Boolean).join(" / ") || "Operational expense"}</span><span>·</span>
                        <span className="capitalize">{expense.payment_status || "paid"}</span>
                        {expense.receipt_image_url && <><span>·</span><a href={expense.receipt_image_url} target="_blank" rel="noreferrer" className="text-primary hover:underline">View receipt</a></>}
                      </div>
                    </div>
                    <span className="whitespace-nowrap font-black text-primary">₹{Number(expense.amount).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                  </div>
                ))}
              </div>
              <div className="mt-4 border-t border-zinc-800 pt-2">
                <PaginationBar
                  currentPage={currentPage}
                  totalPages={totalPages}
                  totalItems={filteredExpenses.length}
                  itemLabel="expense"
                  onPageChange={setExpensePage}
                />
              </div>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
