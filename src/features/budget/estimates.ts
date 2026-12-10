import { applyBps, DEFAULT_FORECAST_MARGIN_BPS, usdToMicros, type UsdMicros } from "./money.ts";
import {
  estimateAvatarCostUsd,
  estimateAvatarSeconds,
  estimateExportCostUsd,
  estimateInsertCostUsd,
  estimateMontageCostUsd,
  estimateVoiceCostUsd,
  GENERATED_IMAGE_COST_USD,
  VOICE_PRICE_PER_1K_USD,
  AVATAR_PRICE_PER_SECOND_USD,
} from "../projects/pricing.ts";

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
}

export interface OperationEstimate {
  operation: BudgetOperation;
  line: EstimateLine;
  blocked: boolean;
}

export interface ProjectForecast {
  lines: EstimateLine[];
  knownMicros: UsdMicros;
  forecastMarginBps: number;
  recommendedMicros: UsdMicros | null;
  partial: boolean;
  unknownOperations: string[];
}

const KLING_UNIT = usdToMicros(AVATAR_PRICE_PER_SECOND_USD) ?? 115_000;
const VOICE_PER_1K = usdToMicros(VOICE_PRICE_PER_1K_USD) ?? 80_000;
const NANO_BANANA_IMAGE = usdToMicros(GENERATED_IMAGE_COST_USD) ?? 39_800;
/** platform.claude.com models/sonnet-5-5, 9 déc. 2026. Plafond conservateur, pas un devis. */
const CLAUDE_IN_PER_MTOK = usdToMicros(2) ?? 2_000_000;
const CLAUDE_OUT_PER_MTOK = usdToMicros(10) ?? 10_000_000;

function microsFromStudioUsd(usd: number): UsdMicros | null {
  return usdToMicros(usd);
}

function estimatedLine(line: Omit<EstimateLine, "chargeKind">): EstimateLine {
  return { ...line, chargeKind: "estimated" };
}

export function estimateOperation(
  operation: string,
  params: {
    voiceSeconds?: number;
    characters?: number;
    imageCount?: number;
    inputTokens?: number;
    outputTokens?: number;
  } = {},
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
  const lineMicros =
    Math.trunc((inputTokens * CLAUDE_IN_PER_MTOK) / 1_000_000) + Math.trunc((outputTokens * CLAUDE_OUT_PER_MTOK) / 1_000_000);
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

export function estimateProject(
  operations: { operation: string; quantity?: number; voiceSeconds?: number; characters?: number; imageCount?: number; inputTokens?: number; outputTokens?: number }[],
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
  const knownMicros = lines.reduce((sum, line) => sum + (line.lineMicros ?? 0), 0);
  const unknownOperations = lines.filter((line) => line.lineMicros === null).map((line) => line.operation);
  const partial = unknownOperations.length > 0;
  return {
    lines,
    knownMicros,
    forecastMarginBps,
    recommendedMicros: knownMicros > 0 ? applyBps(knownMicros, forecastMarginBps) : null,
    partial,
    unknownOperations,
  };
}
