import { parseUsdAmount } from "@/features/budget/money";
import { presentBudget, presentLedger, presentRequest } from "@/features/budget/present";
import { applyGrant, getProjectBudget, listProjectExpenses, listProjectRequests, type GrantAction } from "@/server/budget";
import { errorCode } from "@/server/firebase-admin";
import { getSessionUser } from "@/server/session";

type Context = { params: Promise<{ id: string }> };

const ACTIONS = new Set<GrantAction>(["authorize", "increase", "reduce", "suspend", "resume"]);

export async function GET(request: Request, { params }: Context) {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;
  const search = new URL(request.url).searchParams;
  const requested = Number(search.get("ledgerLimit"));
  const pageSize = Number.isInteger(requested) && requested > 0 ? Math.min(50, requested) : 20;
  const cursor = search.get("ledgerCursor") ?? undefined;
  try {
    const owned = await getProjectBudget(user.uid, id);
    if (!owned) return Response.json({ error: "not_found" }, { status: 404 });
    const [ledgerPage, requests] = await Promise.all([
      listProjectExpenses(user.uid, id, pageSize + 1, cursor),
      cursor ? Promise.resolve(null) : listProjectRequests(user.uid, id),
    ]);
    const hasMore = (ledgerPage?.length ?? 0) > pageSize;
    const ledger = (ledgerPage ?? []).slice(0, pageSize);
    return Response.json({
      budget: presentBudget(owned.snapshot, id, owned.project.topic),
      ledger: ledger.map(presentLedger),
      ledgerHasMore: hasMore,
      requests: requests ? requests.map(presentRequest) : undefined,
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
