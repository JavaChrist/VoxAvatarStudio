import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ExpensesBoard } from "@/features/budget/ExpensesBoard";
import { isBudgetGrantor } from "@/features/budget/grantor";
import { listExpenseDashboard } from "@/server/budget-history";
import { getSessionUser } from "@/server/session";

export const metadata: Metadata = { title: "Dépenses" };

export default async function DepensesPage({ searchParams }: { searchParams: Promise<{ demandes?: string }> }) {
  const user = await getSessionUser();
  if (!user) redirect("/connexion");
  const params = await searchParams;
  const account = await listExpenseDashboard(user.uid);
  const canGrant = isBudgetGrantor(user.uid, process.env.VOX_MCP_UID);
  return (
    <ExpensesBoard
      folders={account.folders}
      rows={account.rows}
      pendingRequestCount={account.pendingRequestCount}
      billingUnknownCount={account.billingUnknownCount}
      pendingRequests={account.pendingRequests}
      canGrant={canGrant}
      canClearExpenses={canGrant}
      initialPending={params.demandes === "1"}
    />
  );
}
