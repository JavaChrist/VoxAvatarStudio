import { presentBudget } from "@/features/budget/present";
import { listAccountBudgets, clearProjectExpenses, setDashboardHidden } from "@/server/budget";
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

export async function PATCH(request: Request) {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { projectId?: unknown; dashboardHidden?: unknown } | null;
  if (typeof body?.projectId !== "string" || typeof body.dashboardHidden !== "boolean") {
    return Response.json({ error: "invalid_input" }, { status: 400 });
  }
  try {
    const result = await setDashboardHidden(user, body.projectId, body.dashboardHidden);
    if (!result.ok) return Response.json({ error: result.error }, { status: result.status });
    return Response.json({ ok: true, hidden: result.hidden });
  } catch (error) {
    console.error("[budget] hide failed", errorCode(error));
    return Response.json({ error: "server_error" }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { projectIds?: unknown; confirmed?: unknown } | null;
  if (!Array.isArray(body?.projectIds) || body.projectIds.some((id) => typeof id !== "string") || body?.confirmed !== true) {
    return Response.json({ error: "invalid_input" }, { status: 400 });
  }
  try {
    const result = await clearProjectExpenses(user, body.projectIds as string[], true);
    if (!result.ok) return Response.json({ error: result.error }, { status: result.status });
    return Response.json({ ok: true, cleared: result.cleared, notFound: result.notFound });
  } catch (error) {
    console.error("[budget] clear expenses failed", errorCode(error));
    return Response.json({ error: "server_error" }, { status: 500 });
  }
}
