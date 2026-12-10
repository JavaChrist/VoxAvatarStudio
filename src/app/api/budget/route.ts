import { presentBudget } from "@/features/budget/present";
import { listAccountBudgets } from "@/server/budget";
import { errorCode } from "@/server/firebase-admin";
import { getSessionUser } from "@/server/session";

export async function GET() {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  try {
    const account = await listAccountBudgets(user.uid);
    return Response.json({
      pendingRequestCount: account.pendingRequestCount,
      billingUnknownCount: account.billingUnknownCount,
      projects: account.projects.map((row) => presentBudget(row.snapshot, row.projectId, row.topic)),
    });
  } catch (error) {
    console.error("[budget] dashboard failed", errorCode(error));
    return Response.json({ error: "server_error" }, { status: 500 });
  }
}
