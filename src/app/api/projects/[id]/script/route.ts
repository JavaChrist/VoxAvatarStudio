import { hasEnv } from "@/server/env";
import { errorCode } from "@/server/firebase-admin";
import { toScene, totals, validateScriptEdit, type Script } from "@/features/projects/script";
import { voiceText } from "@/features/projects/voice";
import { commitOwnedProject, getProject, saveScript, updateScript } from "@/server/projects";
import { conservativeScriptHoldUsd, estimateScriptCostUsd } from "@/features/projects/pricing";
import { usdToMicros } from "@/features/budget/money";
import { parseScriptMode } from "@/features/projects/script-prompt";
import { SCRIPT_ERROR_STATUS, ScriptGenerationError, generateScript, targetSecondsOf } from "@/server/script-generation";
import { runStudioPaid, SpendBusyError, spendErrorResponse } from "@/server/spend";
import { isScriptBusy, withScriptLock } from "@/server/script-lock";
import { getSessionUser } from "@/server/session";

// L'appel à Claude peut durer plusieurs dizaines de secondes.
export const maxDuration = 120;

/** Génère (ou régénère) le script du projet avec Claude, puis l'enregistre. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  if (!hasEnv("ANTHROPIC_API_KEY")) return Response.json({ error: "not_configured" }, { status: 503 });
  const { id } = await params;
  const raw = await request.json().catch(() => ({}));
  const body = raw && typeof raw === "object" ? (raw as { mode?: unknown; sourceText?: unknown }) : {};
  const mode = parseScriptMode(body.mode);
  const sourceText = typeof body.sourceText === "string" ? body.sourceText.trim() : "";
  if (mode === "manual") {
    return Response.json({ error: "invalid_input", fields: { mode: "Le mode manuel n'appelle pas Claude : utilise Enregistrer." } }, { status: 400 });
  }
  if (mode === "adaptation" && sourceText.length < 3) {
    return Response.json({ error: "invalid_input", fields: { sourceText: "Colle le texte source à adapter." } }, { status: 400 });
  }

  let project;
  try {
    project = await getProject(user.uid, id);
  } catch (error) {
    console.error("[script] project read failed", errorCode(error));
    return Response.json({ error: "server_error" }, { status: 500 });
  }
  if (!project) return Response.json({ error: "not_found" }, { status: 404 });
  const estimateMicros = usdToMicros(conservativeScriptHoldUsd() * 2);
  if (estimateMicros == null || estimateMicros <= 0) {
    return Response.json({ error: "invalid_amount" }, { status: 400 });
  }

  try {
    const paid = await runStudioPaid({
      uid: user.uid,
      projectId: id,
      operation: "generate_script",
      estimateMicros,
      actor: { type: "session", id: user.uid },
      submit: async ({ markSubmitted }) => {
        const locked = await withScriptLock(id, async () =>
          saveScript(id, await generateScript(project, { mode, sourceText, onBilledAttempt: markSubmitted })),
        );
        if (!locked) throw new SpendBusyError();
        return locked.value;
      },
      actualMicros: (saved) => {
        const usage = saved.script?.usage;
        if (!usage) return null;
        return usdToMicros(estimateScriptCostUsd(usage.inputTokens, usage.outputTokens));
      },
    });
    if (!paid.ok) {
      const mapped = spendErrorResponse(paid.error);
      return Response.json({ error: paid.error }, { status: mapped.status });
    }
    return Response.json({ project: paid.result, holdId: paid.holdId });
  } catch (error) {
    if (error instanceof SpendBusyError) return Response.json({ error: "in_progress" }, { status: 409 });
    if (error instanceof ScriptGenerationError) {
      console.error("[script] generation failed", error.code, error.message);
      return Response.json({ error: error.code }, { status: SCRIPT_ERROR_STATUS[error.code] });
    }
    console.error("[script] save failed", errorCode(error));
    return Response.json({ error: "server_error" }, { status: 500 });
  }
}

/** Enregistre une modification manuelle du script (gratuit : aucun appel à Claude). */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "invalid_json" }, { status: 400 });
  }
  const result = validateScriptEdit(body);
  if (!result.ok) return Response.json({ error: "invalid_input", fields: result.errors }, { status: 400 });
  const expectedUpdatedAt =
    body && typeof body === "object" && typeof (body as { expectedUpdatedAt?: unknown }).expectedUpdatedAt === "string"
      ? (body as { expectedUpdatedAt: string }).expectedUpdatedAt
      : undefined;

  try {
    if (expectedUpdatedAt) {
      const committed = await commitOwnedProject(user.uid, id, expectedUpdatedAt, (project) => {
        if (!project.script) return { error: "no_script", status: 409 };
        if (isScriptBusy(id)) return { error: "in_progress", status: 409 };
        const scenes = result.value.scenes.map((scene) => toScene(scene.spokenText, scene.visualIntent, scene.shot, scene.speaker));
        const script: Script = {
          ...project.script,
          title: result.value.title,
          scenes,
          ...totals(scenes),
          editedAt: new Date().toISOString(),
        };
        return {
          script,
          ...(voiceText(script) === voiceText(project.script) ? {} : { status: "script_ready" }),
        };
      });
      if (!committed.ok) return Response.json({ error: committed.error }, { status: committed.status });
      return Response.json({ project: committed.project });
    }
    const project = await getProject(user.uid, id);
    if (!project) return Response.json({ error: "not_found" }, { status: 404 });
    if (!project.script) return Response.json({ error: "no_script" }, { status: 409 });
    if (isScriptBusy(id)) return Response.json({ error: "in_progress" }, { status: 409 });
    return Response.json({ project: await updateScript(id, project.script, result.value) });
  } catch (error) {
    console.error("[script] edit failed", errorCode(error));
    return Response.json({ error: "server_error" }, { status: 500 });
  }
}

/**
 * Écrit un script fourni tel quel (gratuit : aucun appel à Claude), même si le projet n'en a pas encore.
 * Corps identique à PATCH : { title, scenes: [{ spokenText, visualIntent, shot? }] }. Sert au connecteur MCP.
 */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;

  const body = await request.json().catch(() => undefined);
  if (body === undefined) return Response.json({ error: "invalid_json" }, { status: 400 });
  const result = validateScriptEdit(body);
  if (!result.ok) return Response.json({ error: "invalid_input", fields: result.errors }, { status: 400 });
  const expectedUpdatedAt =
    body && typeof body === "object" && typeof (body as { expectedUpdatedAt?: unknown }).expectedUpdatedAt === "string"
      ? (body as { expectedUpdatedAt: string }).expectedUpdatedAt
      : undefined;

  try {
    if (expectedUpdatedAt) {
      const committed = await commitOwnedProject(user.uid, id, expectedUpdatedAt, (project) => {
        if (isScriptBusy(id)) return { error: "in_progress", status: 409 };
        const scenes = result.value.scenes.map((scene) => toScene(scene.spokenText, scene.visualIntent, scene.shot, scene.speaker));
        const now = new Date().toISOString();
        if (project.script) {
          const script: Script = {
            ...project.script,
            title: result.value.title,
            scenes,
            ...totals(scenes),
            editedAt: now,
          };
          return {
            script,
            ...(voiceText(script) === voiceText(project.script) ? {} : { status: "script_ready" }),
          };
        }
        const script: Script = {
          title: result.value.title,
          scenes,
          ...totals(scenes),
          targetSeconds: targetSecondsOf(project),
          model: "manual",
          mode: "manual",
          generatedAt: now,
          editedAt: now,
        };
        return { script, status: "script_ready" };
      });
      if (!committed.ok) return Response.json({ error: committed.error }, { status: committed.status });
      return Response.json({ project: committed.project });
    }
    const project = await getProject(user.uid, id);
    if (!project) return Response.json({ error: "not_found" }, { status: 404 });
    if (project.script) {
      if (isScriptBusy(id)) return Response.json({ error: "in_progress" }, { status: 409 });
      return Response.json({ project: await updateScript(id, project.script, result.value) });
    }
    const scenes = result.value.scenes.map((scene) => toScene(scene.spokenText, scene.visualIntent, scene.shot, scene.speaker));
    const now = new Date().toISOString();
    const script: Script = {
      title: result.value.title,
      scenes,
      ...totals(scenes),
      targetSeconds: targetSecondsOf(project),
      model: "manual",
      mode: "manual",
      generatedAt: now,
      editedAt: now,
    };
    // Le verrou évite d'écraser une génération lancée au même moment depuis l'app.
    const locked = await withScriptLock(id, () => saveScript(id, script));
    if (!locked) return Response.json({ error: "in_progress" }, { status: 409 });
    return Response.json({ project: locked.value });
  } catch (error) {
    console.error("[script] put failed", errorCode(error));
    return Response.json({ error: "server_error" }, { status: 500 });
  }
}
