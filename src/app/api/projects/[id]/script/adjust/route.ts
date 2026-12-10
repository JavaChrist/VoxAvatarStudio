import { durationFit } from "@/features/projects/script";
import { hasEnv } from "@/server/env";
import { errorCode } from "@/server/firebase-admin";
import { getProject, saveScript } from "@/server/projects";
import { conservativeScriptHoldUsd, estimateScriptCostUsd } from "@/features/projects/pricing";
import { usdToMicros } from "@/features/budget/money";
import { SCRIPT_ERROR_STATUS, ScriptGenerationError, adjustScript } from "@/server/script-generation";
import { runStudioPaid, SpendBusyError, spendErrorResponse } from "@/server/spend";
import { withScriptLock } from "@/server/script-lock";
import { getSessionUser } from "@/server/session";

// Jusqu'à 2 appels à Claude de 45 s au plus.
export const maxDuration = 120;

/** Ramène la durée du script dans la cible (±10 %) avec au plus 2 appels facturés ; aucun appel si elle y est déjà. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  if (!hasEnv("ANTHROPIC_API_KEY")) return Response.json({ error: "not_configured" }, { status: 503 });
  const { id } = await params;

  let project;
  try {
    project = await getProject(user.uid, id);
  } catch (error) {
    console.error("[script] project read failed", errorCode(error));
    return Response.json({ error: "server_error" }, { status: 500 });
  }
  if (!project) return Response.json({ error: "not_found" }, { status: 404 });
  const current = project.script;
  if (!current) return Response.json({ error: "no_script" }, { status: 409 });
  if (durationFit(current.estimatedSeconds, current.targetSeconds) === "ok") {
    return Response.json({ project, attempts: 0, fit: "ok" });
  }

  const estimateMicros = usdToMicros(conservativeScriptHoldUsd() * 2);
  if (estimateMicros == null || estimateMicros <= 0) {
    return Response.json({ error: "invalid_amount" }, { status: 400 });
  }

  try {
    const paid = await runStudioPaid({
      uid: user.uid,
      projectId: id,
      operation: "adjust_script",
      estimateMicros,
      actor: { type: "session", id: user.uid },
      submit: async ({ markSubmitted }) => {
        const locked = await withScriptLock(id, async () => {
          const { script, attempts } = await adjustScript(project, current, { onBilledAttempt: markSubmitted });
          const saved = script === current ? project : await saveScript(id, script);
          return { project: saved, attempts, fit: durationFit(script.estimatedSeconds, script.targetSeconds) };
        });
        if (!locked) throw new SpendBusyError();
        return locked.value;
      },
      actualMicros: ({ project: saved }) => {
        const before = current.usage ?? { inputTokens: 0, outputTokens: 0 };
        const after = saved.script?.usage;
        if (!after) return null;
        const inputTokens = after.inputTokens - before.inputTokens;
        const outputTokens = after.outputTokens - before.outputTokens;
        if (inputTokens < 0 || outputTokens < 0) return null;
        return usdToMicros(estimateScriptCostUsd(inputTokens, outputTokens));
      },
    });
    if (!paid.ok) {
      const mapped = spendErrorResponse(paid.error);
      return Response.json({ error: paid.error }, { status: mapped.status });
    }
    return Response.json({ ...paid.result, holdId: paid.holdId });
  } catch (error) {
    if (error instanceof SpendBusyError) return Response.json({ error: "in_progress" }, { status: 409 });
    if (error instanceof ScriptGenerationError) {
      console.error("[script] adjust failed", error.code, error.message);
      return Response.json({ error: error.code }, { status: SCRIPT_ERROR_STATUS[error.code] });
    }
    console.error("[script] adjust save failed", errorCode(error));
    return Response.json({ error: "server_error" }, { status: 500 });
  }
}
