import { StaffExpenseEntry } from "@/components/admin/expenses/StaffExpenseEntry";
import { requireStaff } from "@/lib/auth/require-admin";

export default async function AddExpensePage() {
  await requireStaff();
  return <StaffExpenseEntry />;
}
