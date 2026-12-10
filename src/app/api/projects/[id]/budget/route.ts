import { parseUsdAmount } from "@/features/budget/money";
import { presentBudget, presentLedger, presentRequest } from "@/features/budget/present";
import { applyGrant, getProjectBudget, listProjectExpenses, listProjectRequests, type GrantAction } from "@/server/budget";
import { errorCode } from "@/server/firebase-admin";
import { getSessionUser } from "@/server/session";

type Context = { params: Promise<{ id: string }> };

const ACTIONS = new Set<GrantAction>(["authorize", "increase", "reduce", "suspend", "resume"]);

export async function GET(_request: Request, { params }: Context) {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;
  try {
    const owned = await getProjectBudget(user.uid, id);
    if (!owned) return Response.json({ error: "not_found" }, { status: 404 });
    const [ledger, requests] = await Promise.all([listProjectExpenses(user.uid, id), listProjectRequests(user.uid, id)]);
    return Response.json({
      budget: presentBudget(owned.snapshot, id, owned.project.topic),
      ledger: (ledger ?? []).map(presentLedger),
      requests: (requests ?? []).map(presentRequest),
    });
  } catch (error) {
    console.error("[budget] get failed", errorCode(error));
    return Response.json({ error: "server_error" }, { status: 500 });
  }
}

export async function POST(request: Request, { params }: Context) {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;
  const body = (await request.json().catch(() => null)) as {
    action?: unknown;
    amountUsd?: unknown;
    reason?: unknown;
    requestId?: unknown;
  } | null;
  if (!body || typeof body !== "object") return Response.json({ error: "invalid_json" }, { status: 400 });
  const action = typeof body.action === "string" && ACTIONS.has(body.action as GrantAction) ? (body.action as GrantAction) : null;
  if (!action) return Response.json({ error: "invalid_input" }, { status: 400 });
  const reason = typeof body.reason === "string" ? body.reason : "";
  const amountMicros =
    action === "suspend" || action === "resume" ? undefined : parseUsdAmount(body.amountUsd) ?? undefined;
  try {
    const result = await applyGrant(user, id, action, {
      amountMicros,
      reason,
      requestId: typeof body.requestId === "string" ? body.requestId : undefined,
    });
    if (!result.ok) {
      console.error("[budget] grant refused", action, result.error, result.status);
      return Response.json({ error: result.error }, { status: result.status });
    }
    return Response.json({ budget: presentBudget(result.snapshot, id) });
  } catch (error) {
    console.error("[budget] grant failed", errorCode(error));
    return Response.json({ error: "server_error" }, { status: 500 });
  }
}
