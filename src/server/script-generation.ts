import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { appearanceCharacter, type CharacterId } from "@/features/projects/appearance";
import type { Project } from "@/features/projects/schema";
import { durationFit, isSpeaker, toScene, totals, type Scene, type Script, type Speaker } from "@/features/projects/script";
import {
  buildAdjustPrompt,
  buildScriptUserPrompt,
  parseScriptMode,
  systemPrompt,
  targetSecondsOfDuration,
  type ScriptMode,
} from "@/features/projects/script-prompt";
import { voiceCharacter } from "@/features/projects/voice";
import { SCRIPT_MODEL, anthropic } from "./providers/anthropic";

// Génération du script par Claude (API Messages, sorties structurées).
// Doc : platform.claude.com/docs/en/build-with-claude/structured-outputs et refusals-and-fallback.

/** Erreur métier : `code` est renvoyé au navigateur, jamais le détail du fournisseur. */
export class ScriptGenerationError extends Error {
  constructor(
    readonly code: "script_refused" | "script_truncated" | "script_invalid" | "provider_error",
    detail: string,
  ) {
    super(detail);
  }
}

/** Statut HTTP renvoyé pour chaque erreur métier. */
export const SCRIPT_ERROR_STATUS: Record<ScriptGenerationError["code"], number> = {
  script_refused: 422,
  script_truncated: 502,
  script_invalid: 502,
  provider_error: 502,
};

/**
 * Schéma imposé à la réponse. Les sorties structurées exigent additionalProperties: false et refusent minLength/maxItems.
 * speaker n'apparaît qu'en duo : sans second personnage, le modèle n'a pas à le choisir.
 */
const scriptSchema = (duo: boolean) => ({
  type: "object",
  properties: {
    title: { type: "string", description: "Titre court de la vidéo, 8 mots maximum." },
    scenes: {
      type: "array",
      description: "Scènes dans l'ordre de lecture.",
      items: {
        type: "object",
        properties: {
          spokenText: { type: "string", description: "Texte exact prononcé face caméra, au vouvoiement." },
          visualIntent: { type: "string", description: "Sujet de l'illustration de la scène." },
          ...(duo
            ? {
                speaker: {
                  type: "string",
                  enum: ["main", "partner"],
                  description: "Qui dit cette réplique : main pour le personnage principal, partner pour le second.",
                },
              }
            : {}),
        },
        required: duo ? ["spokenText", "visualIntent", "speaker"] : ["spokenText", "visualIntent"],
        additionalProperties: false,
      },
    },
  },
  required: ["title", "scenes"],
  additionalProperties: false,
});

/** Les deux personnages du projet, tels que le prompt et le schéma les attendent. */
type Cast = { main: CharacterId; partner: CharacterId | null };

const castOfProject = (project: Project): Cast => ({
  main: voiceCharacter(project.appearance),
  partner: project.partner ? appearanceCharacter(project.partner) : null,
});

const MAX_SCENES = 12;


/** Lit et nettoie le JSON renvoyé ; lève script_invalid si la structure n'est pas exploitable. */
function parseScript(text: string): { title: string; scenes: { spokenText: string; visualIntent: string; speaker?: Speaker }[] } {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new ScriptGenerationError("script_invalid", "JSON illisible");
  }
  const raw = data as { title?: unknown; scenes?: unknown };
  const title = typeof raw.title === "string" ? raw.title.trim() : "";
  const scenes = (Array.isArray(raw.scenes) ? raw.scenes : [])
    .map((scene: { spokenText?: unknown; visualIntent?: unknown; speaker?: unknown }) => ({
      spokenText: typeof scene?.spokenText === "string" ? scene.spokenText.trim().replace(/\s+/g, " ") : "",
      visualIntent: typeof scene?.visualIntent === "string" ? scene.visualIntent.trim() : "",
      // Locuteur inconnu ou absent : la réplique revient au personnage principal.
      ...(isSpeaker(scene?.speaker) ? { speaker: scene.speaker } : {}),
    }))
    .filter((scene) => scene.spokenText);
  if (!title || scenes.length === 0 || scenes.length > MAX_SCENES) {
    throw new ScriptGenerationError("script_invalid", `titre ${Boolean(title)}, ${scenes.length} scènes`);
  }
  return { title, scenes };
}

type Effort = "low" | "medium";

/** Un appel facturé à Claude, avec sortie structurée ; renvoie les scènes calculées côté serveur et le modèle utilisé. */
async function requestScript(
  cast: Cast,
  user: string,
  effort: Effort,
  timeoutMs: number,
  maxRetries: number,
): Promise<{ title: string; scenes: Scene[]; model: string; usage: { inputTokens: number; outputTokens: number } }> {
  let response: Anthropic.Beta.Messages.BetaMessage;
  try {
    response = await anthropic().beta.messages.create(
      {
        model: SCRIPT_MODEL,
        max_tokens: 8000,
        // Repli côté serveur si le modèle décline (catégories cyber et frontier_llm uniquement).
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort, format: { type: "json_schema", schema: scriptSchema(cast.partner !== null) } },
        system: systemPrompt(cast.main, cast.partner),
        messages: [{ role: "user", content: user }],
      },
      { timeout: timeoutMs, maxRetries },
    );
  } catch (error) {
    const status = error instanceof Anthropic.APIError ? error.status : "réseau";
    throw new ScriptGenerationError("provider_error", `Anthropic ${status}`);
  }

  console.info("[script] usage", {
    model: response.model,
    effort,
    stop: response.stop_reason,
    input: response.usage.input_tokens,
    output: response.usage.output_tokens,
  });

  // stop_reason d'abord : en cas de refus ou de coupure, le JSON peut ne pas respecter le schéma.
  if (response.stop_reason === "refusal") {
    throw new ScriptGenerationError("script_refused", `refus ${response.stop_details?.category ?? "sans catégorie"}`);
  }
  if (response.stop_reason === "max_tokens") throw new ScriptGenerationError("script_truncated", "max_tokens atteint");
  if (response.stop_reason !== "end_turn") {
    throw new ScriptGenerationError("script_invalid", `stop_reason ${response.stop_reason}`);
  }

  const text =
    response.content.find((block): block is Anthropic.Beta.Messages.BetaTextBlock => block.type === "text")?.text ?? "";
  const parsed = parseScript(text);
  return {
    title: parsed.title,
    // Aucun plan : chaque nouvelle scène est en « Automatique », les autres plans se choisissent à la main.
    scenes: parsed.scenes.map((scene) => toScene(scene.spokenText, scene.visualIntent, undefined, scene.speaker)),
    model: response.model,
    usage: { inputTokens: response.usage.input_tokens, outputTokens: response.usage.output_tokens },
  };
}

export function targetSecondsOf(project: Project): number {
  return targetSecondsOfDuration(project.duration);
}

export type GenerateScriptOptions = {
  mode?: ScriptMode;
  sourceText?: string;
  onBilledAttempt?: () => void;
};

/** Appelle Claude une fois (appel facturé) et renvoie le script avec mots et durées calculés côté serveur. */
export async function generateScript(project: Project, hooks?: GenerateScriptOptions): Promise<Script> {
  const mode = parseScriptMode(hooks?.mode);
  if (mode === "manual") {
    throw new ScriptGenerationError("script_invalid", "mode manuel sans Claude");
  }
  const sourceText = typeof hooks?.sourceText === "string" ? hooks.sourceText.trim() : "";
  if (mode === "adaptation" && sourceText.length < 3) {
    throw new ScriptGenerationError("script_invalid", "texte source manquant");
  }
  const targetSeconds = targetSecondsOf(project);
  // 2 essais de 55 s au plus : reste sous la limite de la route (maxDuration 120 s).
  hooks?.onBilledAttempt?.();
  const result = await requestScript(
    castOfProject(project),
    buildScriptUserPrompt(project, targetSeconds, mode, sourceText),
    "medium",
    55_000,
    1,
  );
  return {
    title: result.title,
    scenes: result.scenes,
    ...totals(result.scenes),
    targetSeconds,
    model: result.model,
    mode,
    ...(mode === "adaptation" ? { sourceText } : {}),
    generatedAt: new Date().toISOString(),
    usage: result.usage,
  };
}

/** Nombre maximal d'appels d'ajustement par demande. */
export const MAX_ADJUST_ATTEMPTS = 2;

/**
 * Ramène la durée dans la cible (±10 %) avec au plus MAX_ADJUST_ATTEMPTS appels facturés.
 * Garde la version la plus proche de la cible ; ne fait aucun appel si le script est déjà dans la cible.
 */
export async function adjustScript(
  project: Project,
  script: Script,
  hooks?: { onBilledAttempt?: () => void },
): Promise<{ script: Script; attempts: number }> {
  let best = script;
  let attempts = 0;
  const usage = { inputTokens: script.usage?.inputTokens ?? 0, outputTokens: script.usage?.outputTokens ?? 0 };
  const gap = (candidate: Script) => Math.abs(candidate.estimatedSeconds - candidate.targetSeconds);

  while (attempts < MAX_ADJUST_ATTEMPTS && durationFit(best.estimatedSeconds, best.targetSeconds) !== "ok") {
    attempts += 1;
    let result;
    try {
      hooks?.onBilledAttempt?.();
      // 45 s sans nouvel essai automatique : 2 appels tiennent sous la limite de la route (120 s).
      result = await requestScript(castOfProject(project), buildAdjustPrompt(project, best), "low", 45_000, 0);
    } catch (error) {
      // Si un premier ajustement a déjà rapproché le script de la cible, on le garde plutôt que d'échouer.
      if (best !== script) break;
      throw error;
    }
    // Même découpage : les plans choisis à la main et les locuteurs d'origine sont gardés.
    const scenes =
      result.scenes.length === best.scenes.length
        ? result.scenes.map((scene, index) =>
            toScene(scene.spokenText, scene.visualIntent, best.scenes[index]?.shot, best.scenes[index]?.speaker),
          )
        : result.scenes;
    usage.inputTokens += result.usage.inputTokens;
    usage.outputTokens += result.usage.outputTokens;
    const candidate: Script = {
      ...best,
      title: result.title,
      scenes,
      ...totals(scenes),
      model: result.model,
      mode: best.mode,
      ...(best.sourceText ? { sourceText: best.sourceText } : {}),
      adjustedAt: new Date().toISOString(),
      usage: { ...usage },
    };
    console.info("[script] adjust", { attempt: attempts, from: best.estimatedSeconds, to: candidate.estimatedSeconds, target: best.targetSeconds });
    if (gap(candidate) < gap(best)) best = candidate;
  }
  return { script: best, attempts };
}
