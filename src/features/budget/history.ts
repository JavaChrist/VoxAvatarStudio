/**
 * Récupération des coûts historiques depuis les documents projet.
 * Aucun appel fournisseur. costUsd n'est jamais une facture.
 */
import { avatarCostUsd, estimateExportCostUsd, estimateInsertCostUsd, estimateScriptCostUsd, estimateVoiceCostUsd } from "../projects/pricing.ts";
import type { ProjectCard } from "../projects/library.ts";
import { usdToMicros, type UsdMicros } from "./money.ts";
import type { LedgerEntry } from "./types.ts";

export const EXPENSE_PAGE_SIZE = 40;

export const CHARGE_KINDS = ["estimated", "computed", "unknown", "zero"] as const;
export type ChargeKind = (typeof CHARGE_KINDS)[number];

export type ExpenseOperation =
  | "generate_avatar_video"
  | "generate_voice"
  | "generate_script"
  | "generate_inserts"
  | "start_export";

export interface ExpenseAvatar {
  format: string;
  state: string;
  estimatedCostUsd: number;
  costUsd: number | null;
  durationSeconds: number | null;
  submittedAt: string;
  completedAt: string | null;
  holdId?: string;
}

export interface ExpenseSource {
  id: string;
  topic: string;
  createdAt: string;
  script: { generatedAt: string; usage?: { inputTokens: number; outputTokens: number } } | null;
  voice: { characters: number; generatedAt: string } | null;
  avatars: Record<string, ExpenseAvatar | undefined>;
  inserts: Record<string, { uploadedAt: string; source?: "generated" | "upload" }>;
  renderLibrary: { state: string; submittedAt: string; completedAt: string | null }[];
}

export interface ExpenseLine {
  id: string;
  projectId: string;
  operation: ExpenseOperation;
  at: string;
  year: number;
  micros: UsdMicros | null;
  chargeKind: ChargeKind;
  provenance: string;
  label: string;
  holdId?: string;
}

export interface ProjectExpenseSummary {
  projectId: string;
  computedMicros: UsdMicros;
  estimatedMicros: UsdMicros;
  zeroMicros: UsdMicros;
  unknownCount: number;
  lines: ExpenseLine[];
  latestAt: string;
}

const roundUsd3 = (usd: number) => Math.round(usd * 1000) / 1000;

function yearOf(iso: string) {
  const year = new Date(iso).getUTCFullYear();
  return Number.isFinite(year) ? year : 0;
}

function line(
  partial: Omit<ExpenseLine, "year"> & { at: string },
): ExpenseLine {
  return { ...partial, year: yearOf(partial.at) };
}

function microsFromUsd(usd: number | null | undefined): UsdMicros | null {
  if (usd == null || !Number.isFinite(usd)) return null;
  return usdToMicros(usd);
}

/**
 * costUsd du Studio = durationSeconds fal × tarif Studio, arrondi au millième.
 * Ce n'est pas une facture fal. Si le champ ne recoupe pas le tarif, il reste « computed » non recoupé.
 */
export function classifyAvatarCost(video: ExpenseAvatar): Pick<ExpenseLine, "chargeKind" | "micros" | "provenance"> {
  if (video.state === "queued" || video.state === "running") {
    return {
      chargeKind: "estimated",
      micros: microsFromUsd(video.estimatedCostUsd),
      provenance: "estimatedCostUsd = estimateAvatarCostUsd(voix) au lancement. Pas facturé.",
    };
  }
  if (video.state !== "done") {
    return {
      chargeKind: "unknown",
      micros: null,
      provenance: "Génération inachevée ou en échec : aucun coût historique exploitable.",
    };
  }
  if (video.durationSeconds == null || video.costUsd == null) {
    return {
      chargeKind: "unknown",
      micros: null,
      provenance: "Vidéo terminée sans durationSeconds ou costUsd : facture inconnue.",
    };
  }
  const expected = roundUsd3(avatarCostUsd(video.durationSeconds));
  const stored = roundUsd3(video.costUsd);
  if (Math.abs(expected - stored) <= 0.001) {
    return {
      chargeKind: "computed",
      micros: microsFromUsd(stored),
      provenance: "costUsd recopié à la copie fal = avatarCostUsd(durationSeconds). Tarif Studio, pas une facture fournisseur.",
    };
  }
  return {
    chargeKind: "computed",
    micros: microsFromUsd(stored),
    provenance: "costUsd stocké, non recoupé avec le tarif Studio actuel. Toujours pas une facture fal.",
  };
}

export function collectProjectExpenses(source: ExpenseSource): ExpenseLine[] {
  const lines: ExpenseLine[] = [];
  if (source.script) {
    const usage = source.script.usage;
    const usd = usage ? estimateScriptCostUsd(usage.inputTokens, usage.outputTokens) : null;
    lines.push(
      line({
        id: `${source.id}:script`,
        projectId: source.id,
        operation: "generate_script",
        at: source.script.generatedAt,
        micros: usd != null ? microsFromUsd(usd) : null,
        chargeKind: usage ? "computed" : "unknown",
        provenance: usage
          ? "Tokens Claude persistés × estimateScriptCostUsd. Pas une facture Anthropic."
          : "Aucun décompte de tokens Claude n'est enregistré. Pas de devis inventé.",
        label: usage ? `Script · ${usage.inputTokens + usage.outputTokens} tok.` : "Script",
      }),
    );
  }
  if (source.voice) {
    const usd = estimateVoiceCostUsd(source.voice.characters);
    lines.push(
      line({
        id: `${source.id}:voice`,
        projectId: source.id,
        operation: "generate_voice",
        at: source.voice.generatedAt,
        micros: microsFromUsd(usd),
        chargeKind: "computed",
        provenance: "characters × estimateVoiceCostUsd. Quota ElevenLabs, pas une facture API lue.",
        label: `Voix · ${source.voice.characters} car.`,
      }),
    );
  }
  for (const video of Object.values(source.avatars)) {
    if (!video) continue;
    const classified = classifyAvatarCost(video);
    lines.push(
      line({
        id: `${source.id}:avatar:${video.format}:${video.submittedAt}`,
        projectId: source.id,
        operation: "generate_avatar_video",
        at: video.completedAt ?? video.submittedAt,
        micros: classified.micros,
        chargeKind: classified.chargeKind,
        provenance: classified.provenance,
        label: `Avatar ${video.format}`,
        ...(video.holdId ? { holdId: video.holdId } : {}),
      }),
    );
  }
  const insertEntries = Object.entries(source.inserts);
  for (const [scene, item] of insertEntries) {
    const generated = item.source === "generated";
    const uploaded = item.source === "upload";
    const usd = generated ? estimateInsertCostUsd(1) : uploaded ? 0 : null;
    lines.push(
      line({
        id: `${source.id}:inserts:${scene}:${item.uploadedAt}`,
        projectId: source.id,
        operation: "generate_inserts",
        at: item.uploadedAt,
        micros: usd != null ? microsFromUsd(usd) : null,
        chargeKind: generated ? "computed" : uploaded ? "zero" : "unknown",
        provenance: generated
          ? "source=generated × estimateInsertCostUsd. Pas une facture fal."
          : uploaded
            ? "source=upload : import Storage, 0 USD."
            : "Les images n'enregistrent pas si elles viennent de Nano Banana ou d'un import. Coût non inventé.",
        label: generated ? `Image générée · scène ${scene}` : uploaded ? `Image importée · scène ${scene}` : `Image · scène ${scene}`,
      }),
    );
  }
  for (const render of source.renderLibrary) {
    if (render.state !== "done" && render.state !== "queued" && render.state !== "running") continue;
    const usd = estimateExportCostUsd();
    lines.push(
      line({
        id: `${source.id}:export:${render.submittedAt}`,
        projectId: source.id,
        operation: "start_export",
        at: render.completedAt ?? render.submittedAt,
        micros: microsFromUsd(usd) ?? 0,
        chargeKind: usd === 0 ? "zero" : "computed",
        provenance: "estimateExportCostUsd (GitHub Actions, dépôt public). 0 USD n'est pas une facture.",
        label: "Export / rendu",
      }),
    );
  }
  return lines;
}

export function linesAfterClearedAt<T extends { at: string }>(
  lines: readonly T[],
  clearedAt: string | null | undefined,
): T[] {
  if (!clearedAt) return [...lines];
  return lines.filter((item) => item.at > clearedAt);
}

export function summaryFromLines(
  projectId: string,
  lines: readonly ExpenseLine[],
  fallbackLatest: string,
): ProjectExpenseSummary {
  return {
    projectId,
    computedMicros: lines.filter((item) => item.chargeKind === "computed").reduce((sum, item) => sum + (item.micros ?? 0), 0),
    estimatedMicros: lines.filter((item) => item.chargeKind === "estimated").reduce((sum, item) => sum + (item.micros ?? 0), 0),
    zeroMicros: lines.filter((item) => item.chargeKind === "zero").reduce((sum, item) => sum + (item.micros ?? 0), 0),
    unknownCount: lines.filter((item) => item.chargeKind === "unknown").length,
    lines: [...lines],
    latestAt: lines.reduce((latest, item) => (item.at > latest ? item.at : latest), fallbackLatest),
  };
}

export function summarizeProjectExpenses(source: ExpenseSource, clearedAt?: string | null): ProjectExpenseSummary {
  return summaryFromLines(source.id, linesAfterClearedAt(collectProjectExpenses(source), clearedAt), source.createdAt);
}

export function accountTotals(summaries: readonly ProjectExpenseSummary[]) {
  return summaries.reduce(
    (acc, item) => ({
      computedMicros: acc.computedMicros + item.computedMicros,
      estimatedMicros: acc.estimatedMicros + item.estimatedMicros,
      unknownCount: acc.unknownCount + item.unknownCount,
      zeroCount: acc.zeroCount + item.lines.filter((line) => line.chargeKind === "zero").length,
    }),
    { computedMicros: 0, estimatedMicros: 0, unknownCount: 0, zeroCount: 0 },
  );
}

export function expenseYears(summaries: readonly ProjectExpenseSummary[]): number[] {
  const years = new Set<number>();
  for (const item of summaries) {
    years.add(yearOf(item.latestAt));
    for (const line of item.lines) years.add(line.year);
  }
  return [...years].filter((year) => year > 0).sort((a, b) => b - a);
}

export function inYear(iso: string, year: number | "all") {
  return year === "all" || yearOf(iso) === year;
}

export function folderExpenseTotals(
  cards: readonly ProjectCard[],
  summaries: ReadonlyMap<string, ProjectExpenseSummary>,
  folders: readonly { id: string; parentId: string | null }[],
): Map<string, UsdMicros> {
  const direct = new Map<string, UsdMicros>();
  for (const card of cards) {
    if (!card.folderId || card.archivedAt) continue;
    const sum = summaries.get(card.id)?.computedMicros ?? 0;
    direct.set(card.folderId, (direct.get(card.folderId) ?? 0) + sum);
  }
  const children = new Map<string, string[]>();
  for (const folder of folders) {
    if (!folder.parentId) continue;
    const list = children.get(folder.parentId) ?? [];
    list.push(folder.id);
    children.set(folder.parentId, list);
  }
  const totals = new Map<string, UsdMicros>();
  const walk = (id: string): UsdMicros => {
    const known = totals.get(id);
    if (known !== undefined) return known;
    let sum = direct.get(id) ?? 0;
    for (const child of children.get(id) ?? []) sum += walk(child);
    totals.set(id, sum);
    return sum;
  };
  for (const folder of folders) walk(folder.id);
  return totals;
}

export function paginateIds(ids: readonly string[], page: number, pageSize = EXPENSE_PAGE_SIZE): { ids: string[]; hasMore: boolean } {
  const start = 0;
  const end = Math.max(1, page) * pageSize;
  return { ids: ids.slice(start, end), hasMore: end < ids.length };
}

/** Grantor seulement. N'efface ni médias ni enveloppe. */
export const EXPENSES_CLEAR_LIMIT = 100;

export interface CompactExpenseArchive {
  topic: string;
  createdAt: string;
  deletedAt: string;
  computedMicros: UsdMicros;
  estimatedMicros: UsdMicros;
  unknownCount: number;
  zeroMicros: UsdMicros;
  lines: Omit<ExpenseLine, "projectId">[];
}

/** Copie compacte : montants et provenance, aucun chemin média. */
export function toExpenseSource(project: ExpenseSource): ExpenseSource {
  const avatars: ExpenseSource["avatars"] = {};
  for (const [format, video] of Object.entries(project.avatars)) {
    if (!video) continue;
    avatars[format] = {
      format: video.format,
      state: video.state,
      estimatedCostUsd: video.estimatedCostUsd,
      costUsd: video.costUsd,
      durationSeconds: video.durationSeconds,
      submittedAt: video.submittedAt,
      completedAt: video.completedAt,
      ...(video.holdId ? { holdId: video.holdId } : {}),
    };
  }
  return {
    id: project.id,
    topic: project.topic,
    createdAt: project.createdAt,
    script: project.script
      ? { generatedAt: project.script.generatedAt, ...(project.script.usage ? { usage: project.script.usage } : {}) }
      : null,
    voice: project.voice ? { characters: project.voice.characters, generatedAt: project.voice.generatedAt } : null,
    avatars,
    inserts: Object.fromEntries(
      Object.entries(project.inserts).map(([key, insert]) => [key, { uploadedAt: insert.uploadedAt, source: insert.source }]),
    ),
    renderLibrary: project.renderLibrary.map((render) => ({
      state: render.state,
      submittedAt: render.submittedAt,
      completedAt: render.completedAt,
    })),
  };
}

export function compactExpenseArchive(
  source: ExpenseSource,
  deletedAt: string,
  clearedAt?: string | null,
): CompactExpenseArchive {
  const clean = toExpenseSource(source);
  const summary = summarizeProjectExpenses(clean, clearedAt);
  return {
    topic: clean.topic,
    createdAt: clean.createdAt,
    deletedAt,
    computedMicros: summary.computedMicros,
    estimatedMicros: summary.estimatedMicros,
    unknownCount: summary.unknownCount,
    zeroMicros: summary.zeroMicros,
    lines: summary.lines.map((item) => ({
      id: item.id,
      operation: item.operation,
      at: item.at,
      year: item.year,
      micros: item.micros,
      chargeKind: item.chargeKind,
      provenance: item.provenance,
      label: item.label,
      ...(item.holdId ? { holdId: item.holdId } : {}),
    })),
  };
}

export function archiveHasMediaPaths(archive: CompactExpenseArchive): boolean {
  return JSON.stringify(archive).includes("storagePath") || JSON.stringify(archive).includes("characters/");
}

const EXPENSE_OPERATIONS: readonly ExpenseOperation[] = [
  "generate_avatar_video",
  "generate_voice",
  "generate_script",
  "generate_inserts",
  "start_export",
];

export function expenseDedupeKey(item: Pick<ExpenseLine, "id" | "projectId" | "holdId">): string {
  if (item.holdId) return `${item.projectId}:hold:${item.holdId}`;
  return item.id;
}

/** Lignes ledger settle / uncertain uniquement. Grants et réserves n'apparaissent pas comme dépenses. */
export function ledgerToExpenseLine(projectId: string, entry: LedgerEntry): ExpenseLine | null {
  if (entry.kind !== "settle" && entry.kind !== "uncertain") return null;
  const raw = entry.reason.split(":")[0];
  const operation = (raw === "adjust_script" ? "generate_script" : raw) as ExpenseOperation;
  if (!EXPENSE_OPERATIONS.includes(operation)) return null;
  return line({
    id: entry.holdId ? `${projectId}:hold:${entry.holdId}` : `${projectId}:ledger:${entry.id}`,
    projectId,
    operation,
    at: entry.at,
    micros: entry.kind === "settle" ? entry.amountMicros : null,
    chargeKind: entry.kind === "settle" ? "computed" : "unknown",
    provenance: "ledger 01D.2 (imputation réelle). Pas une facture fournisseur lue.",
    label: entry.reason,
    ...(entry.holdId ? { holdId: entry.holdId } : {}),
  });
}

/**
 * 01D.2 : le ledger (holdId) prime sur la reconstruction. Un settle 9:16 ne masque pas le 4:5.
 */
export function applyLedgerPrecedence(
  reconstructed: readonly ExpenseLine[],
  ledger: readonly ExpenseLine[],
  clearedAt?: string | null,
): ExpenseLine[] {
  const keptLedger = linesAfterClearedAt(ledger, clearedAt);
  const keyed = new Set(keptLedger.map(expenseDedupeKey));
  return [
    ...keptLedger,
    ...linesAfterClearedAt(reconstructed, clearedAt).filter((item) => !keyed.has(expenseDedupeKey(item))),
  ];
}

export function summaryFromArchive(
  projectId: string,
  archive: CompactExpenseArchive,
  clearedAt?: string | null,
): ProjectExpenseSummary {
  const lines = linesAfterClearedAt(
    archive.lines.map((item) => ({ ...item, projectId })),
    clearedAt,
  );
  return summaryFromLines(projectId, lines, archive.deletedAt);
}

export function emptiedExpenseArchive(archive: CompactExpenseArchive, clearedAt: string): CompactExpenseArchive {
  return {
    ...archive,
    computedMicros: 0,
    estimatedMicros: 0,
    unknownCount: 0,
    zeroMicros: 0,
    lines: [],
    deletedAt: archive.deletedAt || clearedAt,
  };
}
