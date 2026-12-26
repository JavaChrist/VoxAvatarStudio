import { applyBps, DEFAULT_FORECAST_MARGIN_BPS, usdToMicros, type UsdMicros } from "./money.ts";
import {
  estimateAvatarCostUsd,
  estimateAvatarSeconds,
  estimateExportCostUsd,
  estimateInsertCostUsd,
  estimateMontageCostUsd,
  estimateVoiceCostUsd,
  estimateScriptCostUsd,
  GENERATED_IMAGE_COST_USD,
  VOICE_PRICE_PER_1K_USD,
  AVATAR_PRICE_PER_SECOND_USD,
  CLAUDE_OUT_PER_MTOK_USD,
  SCRIPT_HOLD_INPUT_TOKENS,
  SCRIPT_HOLD_OUTPUT_TOKENS,
} from "../projects/pricing.ts";
import type { Appearance } from "../projects/appearance.ts";
import { WORDS_PER_SECOND, type DurationPreset, type VideoFormat } from "../projects/schema.ts";
import { targetSecondsOfDuration } from "../projects/script-prompt.ts";
import type { Script } from "../projects/script.ts";
import { voiceBilledCharacters, type Voice } from "../projects/voice.ts";

export const BUDGET_OPERATIONS = [
  "generate_avatar_video",
  "generate_voice",
  "generate_script",
  "adjust_script",
  "generate_inserts",
  "compose_montage",
  "start_export",
] as const;

export type BudgetOperation = (typeof BUDGET_OPERATIONS)[number];

export type EstimateReliability = "high" | "medium" | "unknown" | "blocked";

export interface EstimateLine {
  operation: string;
  provider: string;
  unit: string;
  quantity: number;
  unitMicros: UsdMicros | null;
  lineMicros: UsdMicros | null;
  reliability: EstimateReliability;
  source: string;
  /** Toujours une estimation. Le montant facturé n'existe qu'après génération (01D.2). */
  chargeKind: "estimated";
  unknownReason?: string;
  attempts?: number;
  complexity?: SequenceComplexity;
  /** Une prise, hors régénérations. */
  nominalMicros?: UsdMicros | null;
  /** Tentatives au-delà de la première. Pas la marge Kling 10 %. */
  provisionMicros?: UsdMicros | null;
}

export const SEQUENCE_COMPLEXITIES = [
  "simple_avatar",
  "directed_gesture",
  "accessories",
  "complex_motion",
  "reused_media",
] as const;
export type SequenceComplexity = (typeof SEQUENCE_COMPLEXITIES)[number];

/** Références de production, modifiables. Ce ne sont pas des dépenses obligatoires. */
export const DEFAULT_SEQUENCE_ATTEMPTS: Record<SequenceComplexity, number> = {
  simple_avatar: 2,
  directed_gesture: 3,
  accessories: 4,
  complex_motion: 4,
  reused_media: 0,
};

export const MAX_SEQUENCE_ATTEMPTS = 20;
/** Heuristique de quantité (pas un tarif) : caractères vocaux avant script. */
export const FORECAST_CHARS_PER_WORD = 6;

export function isSequenceComplexity(value: unknown): value is SequenceComplexity {
  return typeof value === "string" && (SEQUENCE_COMPLEXITIES as readonly string[]).includes(value);
}

export function resolveSequenceAttempts(input: { complexity?: string; attempts?: number }): number | null {
  if (input.attempts !== undefined) {
    if (!Number.isInteger(input.attempts) || input.attempts < 0 || input.attempts > MAX_SEQUENCE_ATTEMPTS) return null;
    return input.attempts;
  }
  if (input.complexity && isSequenceComplexity(input.complexity)) return DEFAULT_SEQUENCE_ATTEMPTS[input.complexity];
  return 1;
}

export interface OperationEstimate {
  operation: BudgetOperation;
  line: EstimateLine;
  blocked: boolean;
}

export interface ProjectForecast {
  lines: EstimateLine[];
  /** Somme des prises unitaires. */
  nominalMicros: UsdMicros;
  /** Régénérations (tentatives − 1). Distinct de holdMarginBps Kling 10 %. */
  regenerationProvisionMicros: UsdMicros;
  /** nominal + provision, avant marge financière. */
  knownMicros: UsdMicros;
  forecastMarginBps: number;
  recommendedMicros: UsdMicros | null;
  partial: boolean;
  unknownOperations: string[];
}

export type EstimateParams = {
  voiceSeconds?: number;
  characters?: number;
  imageCount?: number;
  inputTokens?: number;
  outputTokens?: number;
  quantity?: number;
  attempts?: number;
  complexity?: string;
};

function applyAttemptCosts(estimated: OperationEstimate, params: EstimateParams): OperationEstimate {
  const attempts = resolveSequenceAttempts(params);
  if (attempts == null) {
    return {
      ...estimated,
      blocked: true,
      line: {
        ...estimated.line,
        reliability: "blocked",
        lineMicros: null,
        unknownReason: "Nombre de tentatives illisible (0 à 20, entier).",
      },
    };
  }
  const complexity = isSequenceComplexity(params.complexity) ? params.complexity : undefined;
  const one = estimated.line.lineMicros;
  if (one == null) {
    return { ...estimated, line: { ...estimated.line, attempts, complexity, nominalMicros: null, provisionMicros: null } };
  }
  if (attempts === 0) {
    return {
      ...estimated,
      blocked: false,
      line: {
        ...estimated.line,
        attempts: 0,
        complexity,
        quantity: 0,
        nominalMicros: 0,
        provisionMicros: 0,
        lineMicros: 0,
        source: `${estimated.line.source} · média réutilisé : aucune génération.`,
      },
    };
  }
  const provision = one * (attempts - 1);
  return {
    ...estimated,
    line: {
      ...estimated.line,
      attempts,
      complexity,
      nominalMicros: one,
      provisionMicros: provision,
      lineMicros: one + provision,
    },
  };
}

const KLING_UNIT = usdToMicros(AVATAR_PRICE_PER_SECOND_USD) ?? 115_000;
const VOICE_PER_1K = usdToMicros(VOICE_PRICE_PER_1K_USD) ?? 80_000;
const NANO_BANANA_IMAGE = usdToMicros(GENERATED_IMAGE_COST_USD) ?? 39_800;
const CLAUDE_OUT_PER_MTOK = usdToMicros(CLAUDE_OUT_PER_MTOK_USD) ?? 10_000_000;

function microsFromStudioUsd(usd: number): UsdMicros | null {
  return usdToMicros(usd);
}

function estimatedLine(line: Omit<EstimateLine, "chargeKind">): EstimateLine {
  return { ...line, chargeKind: "estimated" };
}

function estimateOperationOnce(
  operation: string,
  params: EstimateParams = {},
): OperationEstimate | null {
  if (!BUDGET_OPERATIONS.includes(operation as BudgetOperation)) return null;
  const kind = operation as BudgetOperation;
  if (kind === "generate_avatar_video") {
    const seconds = Number.isFinite(params.voiceSeconds) ? Math.max(0, params.voiceSeconds ?? 0) : 0;
    const lineMicros = microsFromStudioUsd(estimateAvatarCostUsd(seconds));
    return {
      operation: kind,
      blocked: false,
      line: estimatedLine({
        operation: kind,
        provider: "fal.ai kling-video/ai-avatar/v2/pro",
        unit: "seconde de vidéo produite",
        quantity: estimateAvatarSeconds(seconds),
        unitMicros: KLING_UNIT,
        lineMicros,
        reliability: "high",
        source: "estimateAvatarCostUsd (features/projects/pricing.ts) — mêmes chiffres que VideoPanel",
      }),
    };
  }
  if (kind === "generate_voice") {
    const characters = Number.isInteger(params.characters) ? Math.max(0, params.characters ?? 0) : 0;
    const lineMicros = microsFromStudioUsd(estimateVoiceCostUsd(characters));
    return {
      operation: kind,
      blocked: false,
      line: estimatedLine({
        operation: kind,
        provider: "ElevenLabs eleven_v4",
        unit: "1 000 caractères",
        quantity: characters,
        unitMicros: VOICE_PER_1K,
        lineMicros,
        reliability: "high",
        source: "estimateVoiceCostUsd (features/projects/pricing.ts) — mêmes chiffres que VoicePanel",
      }),
    };
  }
  if (kind === "generate_inserts") {
    const imageCount = Number.isInteger(params.imageCount) ? Math.max(0, params.imageCount ?? 0) : 0;
    const lineMicros = microsFromStudioUsd(estimateInsertCostUsd(imageCount));
    return {
      operation: kind,
      blocked: false,
      line: estimatedLine({
        operation: kind,
        provider: "fal-ai/nano-banana",
        unit: "image",
        quantity: imageCount,
        unitMicros: NANO_BANANA_IMAGE,
        lineMicros,
        reliability: "high",
        source: "estimateInsertCostUsd (pricing.ts) — même tarif que GENERATED_IMAGE_COST_LABEL",
      }),
    };
  }
  if (kind === "compose_montage") {
    const lineMicros = microsFromStudioUsd(estimateMontageCostUsd()) ?? 0;
    return {
      operation: kind,
      blocked: false,
      line: estimatedLine({
        operation: kind,
        provider: "Studio (assemblage local)",
        unit: "montage",
        quantity: 1,
        unitMicros: 0,
        lineMicros,
        reliability: "high",
        source: "estimateMontageCostUsd — 0 USD, pas un montant facturé",
      }),
    };
  }
  if (kind === "start_export") {
    const lineMicros = microsFromStudioUsd(estimateExportCostUsd()) ?? 0;
    return {
      operation: kind,
      blocked: false,
      line: estimatedLine({
        operation: kind,
        provider: "GitHub Actions ubuntu-24.04",
        unit: "export / rendu",
        quantity: 1,
        unitMicros: 0,
        lineMicros,
        reliability: "high",
        source: "estimateExportCostUsd — 0 USD dépôt public + runner standard ; pas un montant facturé",
      }),
    };
  }
  const inputTokens = Number.isInteger(params.inputTokens) ? Math.max(0, params.inputTokens ?? 0) : 0;
  const outputTokens = Number.isInteger(params.outputTokens) ? Math.max(0, params.outputTokens ?? 0) : 0;
  if (inputTokens === 0 && outputTokens === 0) {
    return {
      operation: kind,
      blocked: true,
      line: estimatedLine({
        operation: kind,
        provider: "Anthropic Claude Sonnet 5.5",
        unit: "million de tokens",
        quantity: 0,
        unitMicros: null,
        lineMicros: null,
        reliability: "blocked",
        source: "platform.claude.com (9 déc. 2026) — tokens inconnus, pas d’appel fournisseur",
        unknownReason: "Quantité de tokens non fournie : pas de devis inventé.",
      }),
    };
  }
  const lineMicros = usdToMicros(estimateScriptCostUsd(inputTokens, outputTokens)) ?? 0;
  return {
    operation: kind,
    blocked: false,
    line: estimatedLine({
      operation: kind,
      provider: "Anthropic Claude Sonnet 5.5",
      unit: "tokens in/out",
      quantity: inputTokens + outputTokens,
      unitMicros: CLAUDE_OUT_PER_MTOK,
      lineMicros,
      reliability: "medium",
      source: "2 USD / MTok in, 10 USD / MTok out (Anthropic, 9 déc. 2026). Estimation, pas une facture.",
    }),
  };
}

export function estimateOperation(operation: string, params: EstimateParams = {}): OperationEstimate | null {
  const once = estimateOperationOnce(operation, params);
  if (!once) return null;
  return applyAttemptCosts(once, params);
}

export type ProductionForecastProject = {
  duration: DurationPreset;
  formats: VideoFormat[];
  kind?: "montage" | null;
  script?: Pick<Script, "model" | "estimatedSeconds" | "scenes" | "usage"> | null;
  partner?: Appearance | null;
  voice?: Pick<Voice, "characters" | "durationSeconds"> | null;
  inserts?: Record<string, { source?: string }>;
};

export function forecastVoiceCharacters(project: ProductionForecastProject): { characters: number; source: string } {
  if (project.voice && Number.isInteger(project.voice.characters)) {
    return { characters: project.voice.characters, source: "voice.characters (projet)" };
  }
  if (project.script) {
    // Une scène dite à deux voix est synthétisée deux fois : la prévision compte comme la facture.
    return {
      characters: voiceBilledCharacters(project.script, project.partner ?? null),
      source: "longueur du texte parlé du script",
    };
  }
  const seconds = targetSecondsOfDuration(project.duration);
  const words = Math.round(seconds * WORDS_PER_SECOND);
  return {
    characters: words * FORECAST_CHARS_PER_WORD,
    source: `durée cible × ${WORDS_PER_SECOND} mots/s × ${FORECAST_CHARS_PER_WORD} caractères/mot (prévision de quantité, pas un tarif)`,
  };
}

export function productionOperationsFromProject(
  project: ProductionForecastProject,
  options: { complexity?: string; attempts?: number; imageCount?: number } = {},
): (EstimateParams & { operation: string })[] {
  if (project.kind === "montage") {
    return [
      { operation: "compose_montage", attempts: 1 },
      { operation: "start_export", attempts: 1 },
    ];
  }
  const seconds = project.voice?.durationSeconds ?? project.script?.estimatedSeconds ?? targetSecondsOfDuration(project.duration);
  const voice = forecastVoiceCharacters(project);
  const avatarAttempts = resolveSequenceAttempts({ complexity: options.complexity, attempts: options.attempts }) ?? 1;
  const ops: (EstimateParams & { operation: string })[] = [];
  if (project.script?.model !== "manual") {
    if (project.script?.usage) {
      ops.push({
        operation: "generate_script",
        inputTokens: project.script.usage.inputTokens,
        outputTokens: project.script.usage.outputTokens,
        attempts: 1,
      });
    } else {
      ops.push({
        operation: "generate_script",
        inputTokens: SCRIPT_HOLD_INPUT_TOKENS,
        outputTokens: SCRIPT_HOLD_OUTPUT_TOKENS,
        attempts: 1,
      });
    }
  }
  ops.push({ operation: "generate_voice", characters: voice.characters, attempts: 1 });
  for (let index = 0; index < project.formats.length; index += 1) {
    ops.push({
      operation: "generate_avatar_video",
      voiceSeconds: seconds,
      attempts: avatarAttempts,
      complexity: options.complexity,
      quantity: 1,
    });
  }
  const generatedInserts = project.inserts
    ? Object.values(project.inserts).filter((item) => item.source === "generated").length
    : 0;
  const imageCount = options.imageCount ?? generatedInserts;
  if (imageCount > 0) ops.push({ operation: "generate_inserts", imageCount, attempts: 1 });
  ops.push({ operation: "start_export", attempts: 1 });
  return ops;
}

export function estimateProject(
  operations: (EstimateParams & { operation: string })[],
  forecastMarginBps = DEFAULT_FORECAST_MARGIN_BPS,
): ProjectForecast {
  const lines: EstimateLine[] = [];
  for (const item of operations) {
    const estimated = estimateOperation(item.operation, item);
    if (!estimated) {
      lines.push(
        estimatedLine({
          operation: item.operation,
          provider: "inconnu",
          unit: "—",
          quantity: item.quantity ?? 0,
          unitMicros: null,
          lineMicros: null,
          reliability: "unknown",
          source: "Aucun tarif dans le dépôt ni dans le cadrage 01A.",
          unknownReason: "Opération non tarifée.",
        }),
      );
      continue;
    }
    lines.push(estimated.line);
  }
  const nominalMicros = lines.reduce((sum, line) => sum + (line.nominalMicros ?? 0), 0);
  const regenerationProvisionMicros = lines.reduce((sum, line) => sum + (line.provisionMicros ?? 0), 0);
  const knownMicros = lines.reduce((sum, line) => sum + (line.lineMicros ?? 0), 0);
  const unknownOperations = lines.filter((line) => line.lineMicros === null).map((line) => line.operation);
  const partial = unknownOperations.length > 0;
  return {
    lines,
    nominalMicros,
    regenerationProvisionMicros,
    knownMicros,
    forecastMarginBps,
    recommendedMicros: knownMicros > 0 ? applyBps(knownMicros, forecastMarginBps) : null,
    partial,
    unknownOperations,
  };
}
