import { parseUsdAmount } from "@/features/budget/money";
import { presentRequest } from "@/features/budget/present";
import { newClientOperationId, rejectBudgetRequest, requestBudget } from "@/server/budget";
import { errorCode } from "@/server/firebase-admin";
import { getSessionUser } from "@/server/session";

type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Context) {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;
  const body = (await request.json().catch(() => null)) as {
    kind?: unknown;
    amountUsd?: unknown;
    reason?: unknown;
    requestId?: unknown;
    decision?: unknown;
  } | null;
  if (!body || typeof body !== "object") return Response.json({ error: "invalid_json" }, { status: 400 });
  try {
    if (body.decision === "reject" && typeof body.requestId === "string") {
      const result = await rejectBudgetRequest(user, id, body.requestId, typeof body.reason === "string" ? body.reason : "refus");
      if (!result.ok) return Response.json({ error: result.error }, { status: result.status });
      return Response.json({ ok: true });
    }
    const kind = body.kind === "increase" ? "increase" : "open";
    const amount = parseUsdAmount(body.amountUsd);
    if (!amount) return Response.json({ error: "invalid_input" }, { status: 400 });
    const result = await requestBudget(user, id, {
      kind,
      amountMicros: amount,
      reason: typeof body.reason === "string" ? body.reason : "",
      clientOperationId: newClientOperationId(),
    });
    if (!result.ok) return Response.json({ error: result.error }, { status: result.status });
    return Response.json({ authorized: false, request: presentRequest(result.request) });
  } catch (error) {
    console.error("[budget] request failed", errorCode(error));
    return Response.json({ error: "server_error" }, { status: 500 });
  }
}
