import Link from "next/link";
import { StaffExpenseEntry } from "@/components/admin/expenses/StaffExpenseEntry";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { requireStaff } from "@/lib/auth/require-admin";
import { getArenaSettings } from "@/lib/settings/server";

export default async function AddExpensePage() {
  const actor = await requireStaff();
  const arenaSettings = await getArenaSettings();

  if (!arenaSettings.expensesEnabled) {
    return (
      <div className="flex flex-col gap-6 p-8 bg-[var(--background)] min-h-screen text-white">
        <Card className="bg-[var(--surface)] border-[#27272a] max-w-lg p-8 space-y-4">
          <h1 className="text-xl font-bold tracking-tight text-white">Expenses Module Disabled</h1>
          <p className="text-sm text-[#a1a1aa]">
            Expense tracking is currently turned off in Arena Settings.
          </p>
          {actor.role === "admin" && (
            <Button asChild className="bg-primary hover:bg-primary-hover text-black font-bold w-fit">
              <Link href="/admin/settings">Open Arena Settings</Link>
            </Button>
          )}
        </Card>
      </div>
    );
  }

  return <StaffExpenseEntry />;
}
