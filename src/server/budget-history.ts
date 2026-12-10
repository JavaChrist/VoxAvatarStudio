import "server-only";
import { presentBudget, presentRequest } from "@/features/budget/present";
import { snapshotOf, emptyEnvelope } from "@/features/budget/engine";
import {
  applyLedgerPrecedence,
  compactExpenseArchive,
  ledgerToExpenseLine,
  summarizeProjectExpenses,
  summaryFromArchive,
  toExpenseSource,
  type CompactExpenseArchive,
  type ExpenseLine,
  type ProjectExpenseSummary,
} from "@/features/budget/history";
import { listProjectExpenses } from "./budget";
import type { Project } from "@/features/projects/schema";
import type { ProjectCard } from "@/features/projects/library";
import { listFolders } from "./folders";
import { listProjects } from "./projects";
import { adminDb } from "./firebase-admin";

function toIso(value: unknown) {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && "toDate" in value && typeof value.toDate === "function") {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  return new Date(0).toISOString();
}

function toCard(project: Project): ProjectCard {
  return {
    id: project.id,
    topic: project.topic,
    tone: project.tone,
    duration: project.duration,
    formats: project.formats,
    status: project.status,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
    folderId: project.folderId,
    favorite: project.favorite,
    archivedAt: project.archivedAt,
    thumbnail: null,
    kind: project.kind,
  };
}

function deletedCard(projectId: string, archive: CompactExpenseArchive): ProjectCard {
  return {
    id: projectId,
    topic: archive.topic,
    tone: "pedagogique",
    duration: "15-30",
    formats: ["9:16"],
    status: "draft",
    createdAt: archive.createdAt,
    updatedAt: archive.deletedAt,
    folderId: null,
    favorite: false,
    archivedAt: archive.deletedAt,
    thumbnail: null,
    kind: null,
  };
}

function isArchive(value: unknown): value is CompactExpenseArchive {
  if (!value || typeof value !== "object") return false;
  const data = value as CompactExpenseArchive;
  return typeof data.topic === "string" && Array.isArray(data.lines);
}

export async function listExpenseDashboard(uid: string) {
  const [projects, folders, envelopesSnap] = await Promise.all([
    listProjects(uid),
    listFolders(uid),
    adminDb().collection("projectBudgets").where("ownerUid", "==", uid).get(),
  ]);
  const liveIds = new Set(projects.map((project) => project.id));
  const hidden = new Set<string>();
  const clearedAt = new Map<string, string>();
  const envelopes = new Map<string, ReturnType<typeof snapshotOf>>();
  const deletedRows: {
    card: ProjectCard;
    hidden: boolean;
    deleted: true;
    summary: ProjectExpenseSummary;
    envelope: ReturnType<typeof presentBudget>;
  }[] = [];
  let pendingRequestCount = 0;
  let billingUnknownCount = 0;
  for (const doc of envelopesSnap.docs) {
    if (doc.get("ownerUid") !== uid) continue;
    const data = doc.data();
    if (doc.get("dashboardHidden") === true) hidden.add(doc.id);
    if (data.expensesClearedAt) clearedAt.set(doc.id, toIso(data.expensesClearedAt));
    pendingRequestCount += Number(doc.get("pendingRequestCount")) || 0;
    billingUnknownCount += Number(doc.get("billingUnknownCount")) || 0;
    const snapshot = snapshotOf({
      authorizedMicros: Number(data.authorizedMicros) || 0,
      consumedMicros: Number(data.consumedMicros) || 0,
      reservedMicros: Number(data.reservedMicros) || 0,
      uncertainMicros: Number(data.uncertainMicros) || 0,
      overdraftMicros: Number(data.overdraftMicros) || 0,
      suspended: data.suspended === true,
      grantedOnce: data.grantedOnce === true,
      forecastMarginBps: Number.isInteger(data.forecastMarginBps) ? data.forecastMarginBps : emptyEnvelope().forecastMarginBps,
      holdMarginBps: Number.isInteger(data.holdMarginBps) ? data.holdMarginBps : emptyEnvelope().holdMarginBps,
    });
    envelopes.set(doc.id, snapshot);
    if (liveIds.has(doc.id)) continue;
    if (!data.projectDeletedAt && !isArchive(data.expenseArchive)) continue;
    const archive = isArchive(data.expenseArchive)
      ? data.expenseArchive
      : compactExpenseArchive(
          { id: doc.id, topic: String(data.topic ?? doc.id), createdAt: toIso(data.createdAt), script: null, voice: null, avatars: {}, inserts: {}, renderLibrary: [] },
          toIso(data.projectDeletedAt),
        );
    const summary = summaryFromArchive(
      doc.id,
      { ...archive, deletedAt: archive.deletedAt || toIso(data.projectDeletedAt) },
      clearedAt.get(doc.id),
    );
    if (summary.lines.length === 0 && !(Number(data.pendingRequestCount) > 0)) continue;
    deletedRows.push({
      card: deletedCard(doc.id, archive),
      hidden: hidden.has(doc.id),
      deleted: true,
      summary,
      envelope: presentBudget(snapshot, doc.id, archive.topic),
    });
  }
  const ledgerByProject = new Map<string, ExpenseLine[]>();
  await Promise.all(
    projects.map(async (project) => {
      const entries = await listProjectExpenses(uid, project.id, 100);
      ledgerByProject.set(
        project.id,
        (entries ?? []).flatMap((entry) => {
          const mapped = ledgerToExpenseLine(project.id, entry);
          return mapped ? [mapped] : [];
        }),
      );
    }),
  );
  const liveRows = projects.map((project) => {
    const reconstructed = summarizeProjectExpenses(toExpenseSource(project), clearedAt.get(project.id));
    const ledgerLines = ledgerByProject.get(project.id) ?? [];
    const lines = applyLedgerPrecedence(reconstructed.lines, ledgerLines, clearedAt.get(project.id));
    const summary: ProjectExpenseSummary = {
      ...reconstructed,
      lines,
      computedMicros: lines.filter((item) => item.chargeKind === "computed").reduce((sum, item) => sum + (item.micros ?? 0), 0),
      estimatedMicros: lines.filter((item) => item.chargeKind === "estimated").reduce((sum, item) => sum + (item.micros ?? 0), 0),
    };
    return {
      card: toCard(project),
      hidden: hidden.has(project.id),
      deleted: false as const,
      summary,
      envelope: presentBudget(envelopes.get(project.id) ?? snapshotOf(emptyEnvelope()), project.id, project.topic),
    };
  });
  const pendingDocs = envelopesSnap.docs.filter((doc) => doc.get("ownerUid") === uid && Number(doc.get("pendingRequestCount")) > 0);
  const pendingSnaps = await Promise.all(pendingDocs.map((doc) => doc.ref.collection("requests").where("status", "==", "pending").get()));
  const topicById = new Map(liveRows.map((row) => [row.card.id, row.card.topic]));
  for (const row of deletedRows) topicById.set(row.card.id, row.card.topic);
  const pendingRequests = pendingSnaps.flatMap((snap, index) => {
    const projectId = pendingDocs[index]?.id ?? "";
    return snap.docs
      .filter((doc) => doc.get("ownerUid") === uid)
      .map((doc) => {
        const presented = presentRequest({
          id: doc.id,
          kind: doc.get("kind") === "increase" ? "increase" : "open",
          amountMicros: Number(doc.get("amountMicros")) || 0,
          reason: String(doc.get("reason") ?? ""),
          status: "pending",
          assistantId: String(doc.get("assistantId") ?? ""),
          clientOperationId: String(doc.get("clientOperationId") ?? ""),
          createdAt: toIso(doc.get("createdAt")),
          forecastId: typeof doc.get("forecastId") === "string" ? doc.get("forecastId") : undefined,
        });
        return {
          ...presented,
          projectId,
          topic: topicById.get(projectId) ?? projectId,
          authorizedMicros: envelopes.get(projectId)?.authorizedMicros ?? 0,
        };
      });
  });
  return { folders, rows: [...liveRows, ...deletedRows], pendingRequestCount, billingUnknownCount, pendingRequests };
}
