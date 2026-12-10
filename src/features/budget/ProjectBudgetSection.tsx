import { presentBudget, presentLedger, presentRequest } from "./present";
import { isBudgetGrantor } from "./grantor";
import { BudgetPanel } from "./BudgetPanel";
import { getProjectBudget, listProjectExpenses, listProjectRequests } from "@/server/budget";
import { getSessionUser } from "@/server/session";

export async function ProjectBudgetSection({ projectId }: { projectId: string }) {
  const user = await getSessionUser();
  if (!user) return null;
  const owned = await getProjectBudget(user.uid, projectId);
  if (!owned) return null;
  const [ledger, requests] = await Promise.all([listProjectExpenses(user.uid, projectId), listProjectRequests(user.uid, projectId)]);
  return (
    <BudgetPanel
      projectId={projectId}
      canGrant={isBudgetGrantor(user.uid, process.env.VOX_MCP_UID)}
      initialBudget={presentBudget(owned.snapshot, projectId, owned.project.topic)}
      initialLedger={(ledger ?? []).map(presentLedger)}
      initialRequests={(requests ?? []).map(presentRequest)}
    />
  );
}
