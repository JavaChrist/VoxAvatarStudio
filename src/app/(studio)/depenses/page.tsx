import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ExpensesBoard } from "@/features/budget/ExpensesBoard";
import { isBudgetGrantor } from "@/features/budget/grantor";
import { listExpenseDashboard } from "@/server/budget-history";
import { getSessionUser } from "@/server/session";

export const metadata: Metadata = { title: "Dépenses" };

export default async function DepensesPage() {
  const user = await getSessionUser();
  if (!user) redirect("/connexion");
  const account = await listExpenseDashboard(user.uid);
  return (
    <ExpensesBoard
      folders={account.folders}
      rows={account.rows}
      pendingRequestCount={account.pendingRequestCount}
      billingUnknownCount={account.billingUnknownCount}
      canClearExpenses={isBudgetGrantor(user.uid, process.env.VOX_MCP_UID)}
    />
  );
}
