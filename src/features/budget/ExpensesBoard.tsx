"use client";

import { useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Calendar, ChevronRight, Folder, FolderOpen, Search } from "lucide-react";
import type { Folder as ProjectFolder } from "@/features/projects/organization";
import { formatDate } from "@/features/projects/ProjectStatusBadge";
import {
  LIBRARY_OPEN_FOLDERS_KEY,
  VIEW_LABELS,
  breadcrumb,
  childFolders,
  folderCounts,
  deletionConfirm,
  deletionRemainder,
  searchProjects,
  visibleProjects,
  type LibraryView,
  type ProjectCard,
} from "@/features/projects/library";
import { buttonDanger, buttonPrimary, buttonSecondary } from "@/ui/buttons";
import { BudgetChangeSummary } from "./BudgetChangeSummary";
import { BudgetPanel } from "./BudgetPanel";
import { MANUAL_ENVELOPE_REASON, postProjectBudgetGrant } from "./grant-client";
import { grantErrorMessage } from "./grant-messages";
import { formatUsd, parseUsdAmount, USD_MICROS } from "./money";
import { Select } from "@/ui/Select";
import { useModal } from "@/ui/modal/ModalProvider";
import {
  EXPENSE_PAGE_SIZE,
  accountTotals,
  expenseYears,
  folderExpenseTotals,
  inYear,
  paginateIds,
  type ChargeKind,
  type ProjectExpenseSummary,
} from "./history";
import { BUDGET_STATUS_LABELS } from "./present";

const CHARGE_LABELS: Record<ChargeKind, string> = {
  estimated: "Estimé",
  computed: "Calculé (tarif Studio)",
  unknown: "Inconnu",
  zero: "0 USD",
};

type ExpenseView = LibraryView | { kind: "hidden" } | { kind: "deleted" } | { kind: "pending" };

export type PendingRequestRow = {
  id: string;
  projectId: string;
  topic: string;
  kind: string;
  amountUsd: number;
  amountMicros?: number;
  amountLabel: string;
  reason: string;
  assistantId: string;
  createdAt: string;
  status: string;
  forecastId?: string | null;
  authorizedMicros?: number;
};

type Row = {
  card: ProjectCard;
  hidden: boolean;
  deleted?: boolean;
  summary: ProjectExpenseSummary;
  envelope: {
    status: keyof typeof BUDGET_STATUS_LABELS;
    authorizedMicros?: number;
    authorizedLabel: string;
    consumedLabel: string;
    reservedLabel: string;
    uncertainLabel: string;
    overdraftLabel: string;
    availableLabel: string;
    availableMicros: number;
  };
};

function formatAmount(micros: number) {
  const value = micros / USD_MICROS;
  return `${value.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} $`;
}

const openListeners = new Set<() => void>();
let cachedOpenRaw = "";
let cachedOpen: string[] = [];

function readOpenIds(): string[] {
  if (typeof window === "undefined") return [];
  const raw = localStorage.getItem(LIBRARY_OPEN_FOLDERS_KEY) ?? "";
  if (raw === cachedOpenRaw) return cachedOpen;
  cachedOpenRaw = raw;
  try {
    const parsed = JSON.parse(raw) as unknown;
    cachedOpen = Array.isArray(parsed) ? parsed.filter((id) => typeof id === "string") : [];
  } catch {
    cachedOpen = [];
  }
  return cachedOpen;
}

function toggleOpenId(id: string) {
  const current = readOpenIds();
  const next = current.includes(id) ? current.filter((item) => item !== id) : [...current, id];
  localStorage.setItem(LIBRARY_OPEN_FOLDERS_KEY, JSON.stringify(next));
  cachedOpenRaw = "";
  readOpenIds();
  for (const listener of openListeners) listener();
}

/** Même tableau à chaque appel : React compare la valeur du serveur par référence. */
const NO_OPEN_IDS: string[] = [];

function useOpenIds() {
  return useSyncExternalStore(
    (listener) => {
      openListeners.add(listener);
      return () => openListeners.delete(listener);
    },
    readOpenIds,
    () => NO_OPEN_IDS,
  );
}

export function ExpensesBoard({
  folders,
  rows,
  pendingRequestCount,
  billingUnknownCount,
  pendingRequests,
  canGrant,
  canClearExpenses,
  initialPending,
}: {
  folders: ProjectFolder[];
  rows: Row[];
  pendingRequestCount: number;
  billingUnknownCount: number;
  pendingRequests: PendingRequestRow[];
  canGrant: boolean;
  canClearExpenses: boolean;
  initialPending?: boolean;
}) {
  const router = useRouter();
  const modal = useModal();
  const openIds = useOpenIds();
  const [view, setView] = useState<ExpenseView>(initialPending ? { kind: "pending" } : { kind: "catalog" });
  const [amountEdits, setAmountEdits] = useState<Record<string, string>>({});
  const [query, setQuery] = useState("");
  const [year, setYear] = useState<number | "all">("all");
  const [page, setPage] = useState(1);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [railOpen, setRailOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [localHidden, setLocalHidden] = useState<Record<string, boolean>>({});
  const [selected, setSelected] = useState<string[]>([]);
  const [budgetDetails, setBudgetDetails] = useState<
    Record<
      string,
      {
        budget: Row["envelope"];
        ledger: { id: string; kind: string; amountLabel: string; reason: string; actorType: string; at: string }[];
        ledgerHasMore?: boolean;
        requests: PendingRequestRow[];
      }
    >
  >({});
  const [budgetLoad, setBudgetLoad] = useState<string | null>(null);

  const decorated = useMemo(
    () =>
      rows.map((row) => ({
        ...row,
        hidden: localHidden[row.card.id] ?? row.hidden,
      })),
    [rows, localHidden],
  );

  const summaries = useMemo(() => new Map(decorated.map((row) => [row.card.id, row.summary])), [decorated]);
  const years = useMemo(
    () => expenseYears(decorated.map((row) => row.summary)),
    [decorated],
  );

  const cardsForView = useMemo(() => {
    const byYear = decorated.filter((row) => inYear(row.summary.latestAt, year) || inYear(row.card.createdAt, year));
    if (view.kind === "pending") {
      const pendingIds = new Set(pendingRequests.map((item) => item.projectId));
      return searchProjects(byYear.filter((row) => pendingIds.has(row.card.id)).map((row) => row.card), query);
    }
    if (view.kind === "hidden") return searchProjects(byYear.filter((row) => row.hidden).map((row) => row.card), query);
    if (view.kind === "deleted") return searchProjects(byYear.filter((row) => row.deleted).map((row) => row.card), query);
    return visibleProjects(
      byYear.filter((row) => !row.hidden && !row.deleted).map((row) => row.card),
      view,
      query,
      "all",
      "updatedAt",
      "desc",
    );
  }, [decorated, view, query, year, pendingRequests]);

  const visibleIds = cardsForView.map((card) => card.id);
  const paged = paginateIds(visibleIds, page);
  const shown = decorated.filter((row) => paged.ids.includes(row.card.id));
  const totals = accountTotals(shown.map((row) => row.summary));
  const global = accountTotals(decorated.filter((row) => !row.hidden).map((row) => row.summary));
  const folderTotals = folderExpenseTotals(
    decorated.filter((row) => !row.hidden).map((row) => row.card),
    summaries,
    folders,
  );
  const counts = folderCounts(
    decorated.filter((row) => !row.hidden && !row.deleted).map((row) => row.card),
    folders,
  );
  const availableMicros = decorated
    .filter((row) => !row.hidden)
    .reduce((sum, row) => sum + (row.envelope.availableMicros ?? 0), 0);
  const crumbs = view.kind === "folder" ? breadcrumb(view.id, folders) : [];
  const title =
    view.kind === "folder"
      ? (folders.find((folder) => folder.id === view.id)?.name ?? "Dossier")
      : view.kind === "hidden"
        ? "Masqués"
        : view.kind === "deleted"
          ? "Projets supprimés"
          : view.kind === "pending"
            ? "Demandes en attente"
          : VIEW_LABELS[view.kind];

  const chooseView = (next: ExpenseView) => {
    setView(next);
    setPage(1);
    setRailOpen(false);
    setSelected([]);
  };

  const loadBudgetDetails = async (projectId: string) => {
    setBudgetLoad(projectId);
    try {
      const response = await fetch(`/api/projects/${projectId}/budget?ledgerLimit=20`);
      if (response.status === 401) {
        router.replace("/connexion");
        return;
      }
      if (!response.ok) return;
      const data = await response.json();
      setBudgetDetails((current) => ({ ...current, [projectId]: data }));
    } finally {
      setBudgetLoad(null);
    }
  };

  const openProject = (projectId: string) => {
    if (expanded === projectId) {
      setExpanded(null);
      return;
    }
    setExpanded(projectId);
    void loadBudgetDetails(projectId);
  };

  const decideRequest = async (item: PendingRequestRow, decision: "accept" | "reject") => {
    const granted = amountEdits[item.id] ?? String(item.amountUsd);
    const ok = await modal.confirm({
      title: decision === "accept" ? "Accorder ce nouveau budget total ?" : "Refuser cette demande ?",
      body:
        decision === "accept"
          ? `${item.topic} · nouveau total accordé ${granted} USD (demandé ${item.amountLabel}). Ce total remplace l'enveloppe actuelle, il n'est pas additionné. Seul un compte Studio (Christian) peut valider.`
          : "La demande restera dans l'historique, sans autoriser l'enveloppe.",
      confirmLabel: decision === "accept" ? "Accorder" : "Refuser",
    });
    if (!ok) return;
    setBusy(true);
    try {
      const response =
        decision === "reject"
          ? await fetch(`/api/projects/${item.projectId}/budget/requests`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ decision: "reject", requestId: item.id, reason: "refus grantor" }),
            })
          : await postProjectBudgetGrant(item.projectId, {
              action: item.kind === "increase" ? "increase" : "authorize",
              amountUsd: granted,
              reason: item.reason || "grant",
              requestId: item.id,
            });
      if (response.status === 401) return router.replace("/connexion");
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        await modal.error({
          title: "Action impossible",
          body: grantErrorMessage(typeof data?.error === "string" ? data.error : "server_error"),
        });
        return;
      }
      await loadBudgetDetails(item.projectId);
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  const createEnvelope = async (row: Row) => {
    if (!canGrant || row.deleted || row.envelope.status !== "unauthorized") return;
    const kindLabel = row.card.kind === "montage" ? "Montage" : "Short";
    const usd = await modal.ask({
      title: "Créer une enveloppe",
      body: `${row.card.topic || row.card.id} · ${kindLabel}. Saisis le budget total en USD (pas un delta). Aucune demande d'assistant n'est requise. Les contrôles (montant, grantor, moteur) restent ceux d'une autorisation classique.`,
      confirmLabel: "Créer l'enveloppe",
      field: {
        label: "Budget total (USD)",
        initialValue: "",
        minLength: 1,
        maxLength: 20,
        placeholder: "18",
      },
    });
    if (usd == null) return;
    if (parseUsdAmount(usd) == null) {
      await modal.error({
        title: "Montant illisible",
        body: grantErrorMessage("invalid_amount"),
      });
      return;
    }
    setBusy(true);
    try {
      const response = await postProjectBudgetGrant(row.card.id, {
        action: "authorize",
        amountUsd: usd,
        reason: MANUAL_ENVELOPE_REASON,
      });
      if (response.status === 401) return router.replace("/connexion");
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        await modal.error({
          title: "Enveloppe non créée",
          body: grantErrorMessage(typeof data?.error === "string" ? data.error : "server_error"),
        });
        return;
      }
      await loadBudgetDetails(row.card.id);
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  const hide = async (projectId: string, dashboardHidden: boolean) => {
    setBusy(true);
    try {
      const response = await fetch("/api/budget", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ projectId, dashboardHidden }),
      });
      if (response.status === 401) return router.replace("/connexion");
      if (!response.ok) {
        await modal.error({ title: "Masquage impossible", body: "Le projet n'a pas pu être masqué. Réessaie." });
        return;
      }
      setLocalHidden((current) => ({ ...current, [projectId]: dashboardHidden }));
    } finally {
      setBusy(false);
    }
  };

  const archive = async (projectId: string, archived: boolean) => {
    const ok = await modal.confirm({
      title: archived ? "Archiver ce projet ?" : "Restaurer ce projet ?",
      body: archived
        ? "Le projet quitte les vues actives du Manager. Son dossier d'origine est conservé. Les dépenses du tableau restent jusqu'à une suppression séparée."
        : "Le projet redevient visible dans son dossier d'origine.",
      confirmLabel: archived ? "Archiver" : "Restaurer",
    });
    if (!ok) return;
    setBusy(true);
    try {
      const response = await fetch("/api/projects/flags", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ projectIds: [projectId], archived }),
      });
      if (response.status === 401) return router.replace("/connexion");
      if (!response.ok) {
        await modal.error({ title: "Archivage impossible", body: "Le statut n'a pas pu être enregistré." });
        return;
      }
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  const remove = async (card: ProjectCard) => {
    const prompt = deletionConfirm([card.topic]);
    const ok = await modal.confirm({ title: prompt.title, body: prompt.body, confirmLabel: "Supprimer", cancelLabel: "Annuler" });
    if (!ok) return;
    setBusy(true);
    try {
      const response = await fetch("/api/projects/delete", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ projectIds: [card.id] }),
      });
      if (response.status === 401) return router.replace("/connexion");
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        await modal.error({ title: "Suppression impossible", body: "Le projet n'a pas pu être supprimé." });
        return;
      }
      const remainder = deletionRemainder({
        deleted: data.deleted ?? [],
        notFound: data.notFound ?? [],
        inProgress: data.inProgress ?? [],
        failed: data.failed ?? [],
      });
      if (remainder) await modal.error({ title: "Suppression incomplète", body: remainder });
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  const toggleSelected = (projectId: string) => {
    setSelected((current) => (current.includes(projectId) ? current.filter((id) => id !== projectId) : [...current, projectId]));
  };

  const clearExpenses = async (projectIds: readonly string[]) => {
    if (!canClearExpenses || projectIds.length === 0) return;
    const topics = projectIds.map((id) => decorated.find((row) => row.card.id === id)?.card.topic || id);
    const several = projectIds.length > 1;
    const ok = await modal.destructive({
      title: several ? `Supprimer les dépenses de ${projectIds.length} projets ?` : "Supprimer les dépenses de ce projet ?",
      body: [
        several
          ? `Les suivis de coût de ${topics.slice(0, 3).map((topic) => `« ${topic} »`).join(", ")}${topics.length > 3 ? "…" : ""} disparaîtront du tableau.`
          : `Le suivi de coût de « ${topics[0]} » disparaîtra du tableau.`,
        "Scripts, voix, vidéos, médias et montages restent. L'enveloppe n'est pas recréditee.",
        "Les anciennes lignes ne reviendront pas au prochain calcul. Un nouveau suivi commencera aux générations suivantes.",
      ].join(" "),
      confirmLabel: several ? "Supprimer les dépenses" : "Supprimer les dépenses",
    });
    if (!ok) return;
    setBusy(true);
    try {
      const response = await fetch("/api/budget", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ projectIds, confirmed: true }),
      });
      if (response.status === 401) return router.replace("/connexion");
      if (response.status === 403) {
        await modal.error({ title: "Refusé", body: "Seul Christian peut supprimer les dépenses du tableau." });
        return;
      }
      if (!response.ok) {
        await modal.error({ title: "Dépenses conservées", body: "Le suivi n'a pas pu être effacé." });
        return;
      }
      setSelected([]);
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  const renderTree = (parentId: string | null): ReactNode =>
    childFolders(folders, parentId).map((folder) => {
      const children = childFolders(folders, folder.id);
      const open = openIds.includes(folder.id);
      const active = view.kind === "folder" && view.id === folder.id;
      const count = counts.get(folder.id) ?? 0;
      return (
        <div key={folder.id}>
          <div className={`flex items-center gap-1 rounded-lg pr-1 ${active ? "bg-hover text-ink" : "text-muted"}`}>
            <button type="button" className="grid size-7 place-items-center rounded-md hover:text-ink" aria-label={open ? "Replier" : "Déplier"} onClick={() => toggleOpenId(folder.id)} disabled={children.length === 0}>
              <ChevronRight className={`size-3.5 transition-transform ${open ? "rotate-90" : ""} ${children.length === 0 ? "opacity-0" : ""}`} aria-hidden />
            </button>
            <button type="button" className="flex min-w-0 flex-1 items-center gap-2 py-1.5 text-left text-sm hover:text-ink" onClick={() => chooseView({ kind: "folder", id: folder.id })}>
              <Folder className="size-4 shrink-0 text-accent" aria-hidden />
              <span className="min-w-0 truncate text-ink">{folder.name}</span>
              <span className="ml-auto shrink-0 text-sm tabular-nums text-ink">{formatAmount(folderTotals.get(folder.id) ?? 0)}</span>
            </button>
          </div>
          {open ? <div className="ml-3 border-l border-line pl-1">{renderTree(folder.id)}</div> : null}
          {active ? <p className="sr-only">{count} projet{count > 1 ? "s" : ""}</p> : null}
        </div>
      );
    });

  const rail = (
    <nav aria-label="Classement" className="flex flex-col gap-1">
      {(
        [
          ["catalog", "Tous les projets"],
          ["all", "Non classés"],
          ["favorites", "Favoris"],
          ["archives", "Archives"],
        ] as const
      ).map(([kind, label]) => (
        <button
          key={kind}
          type="button"
          className={`rounded-md px-3 py-2 text-left text-sm ${view.kind === kind ? "bg-hover text-ink" : "text-muted hover:text-ink"}`}
          onClick={() => chooseView({ kind })}
        >
          {label}
        </button>
      ))}
      <button
        type="button"
        className={`rounded-md px-3 py-2 text-left text-sm ${view.kind === "hidden" ? "bg-hover text-ink" : "text-muted hover:text-ink"}`}
        onClick={() => chooseView({ kind: "hidden" })}
      >
        Masqués
      </button>
      <button
        type="button"
        className={`rounded-md px-3 py-2 text-left text-sm ${view.kind === "pending" ? "bg-hover text-ink" : "text-muted hover:text-ink"}`}
        onClick={() => chooseView({ kind: "pending" })}
      >
        Demandes en attente
      </button>
      <button
        type="button"
        className={`rounded-md px-3 py-2 text-left text-sm ${view.kind === "deleted" ? "bg-hover text-ink" : "text-muted hover:text-ink"}`}
        onClick={() => chooseView({ kind: "deleted" })}
      >
        Projets supprimés
      </button>
      <p className="mt-4 px-3 text-xs tracking-wide text-quiet uppercase">Dossiers</p>
      {renderTree(null)}
    </nav>
  );

  const kpiCard = (label: string, value: string, onOpen?: () => void) =>
    onOpen ? (
      <button type="button" onClick={onOpen} className="rounded-xl border border-line bg-surface px-5 py-4 text-left hover:border-accent">
        <dt className="text-sm text-muted">{label}</dt>
        <dd className="mt-2 text-3xl font-medium tracking-tight text-accent tabular-nums sm:text-4xl">{value}</dd>
      </button>
    ) : (
      <div className="rounded-xl border border-line bg-surface px-5 py-4">
        <dt className="text-sm text-muted">{label}</dt>
        <dd className="mt-2 text-3xl font-medium tracking-tight text-accent tabular-nums sm:text-4xl">{value}</dd>
      </div>
    );

  return (
    <div>
      <div className="flex items-center gap-2">
        <Folder className="size-6 text-accent" aria-hidden />
        <h1 className="text-3xl font-normal tracking-[-0.04em]">Dépenses du compte</h1>
      </div>
      <p className="mt-2 max-w-3xl text-sm text-muted">
        Suivi des coûts de production, pas un logiciel de comptabilité. Les montants orange sont calculés au tarif Studio.
        Estimé et inconnu restent séparés. Ce n&apos;est pas une facture fournisseur.
      </p>
      <dl className="mt-6 grid gap-3 sm:grid-cols-2">
        {kpiCard("Dépenses de la vue", formatAmount(totals.computedMicros))}
        {kpiCard("Dépenses totales", formatAmount(global.computedMicros))}
        {kpiCard("Budgets disponibles", formatAmount(availableMicros))}
        {kpiCard("Demandes en attente", String(pendingRequestCount), () => chooseView({ kind: "pending" }))}
      </dl>
      <p className="mt-3 text-sm text-muted">
        Estimé {formatAmount(totals.estimatedMicros)} · Inconnus {totals.unknownCount} ligne{totals.unknownCount > 1 ? "s" : ""} · Compte estimé{" "}
        {formatAmount(global.estimatedMicros)} · Inconnus {global.unknownCount} · Factures incertaines {billingUnknownCount} · Exports 0 USD {totals.zeroCount}
      </p>

      <div className="mt-8 lg:grid lg:grid-cols-[16rem_minmax(0,1fr)] lg:gap-8">
        <div className="hidden lg:block">{rail}</div>
        {railOpen ? (
          <div className="fixed inset-0 z-20 bg-black/80 lg:hidden" onClick={() => setRailOpen(false)}>
            <div className="h-full w-[min(20rem,88vw)] overflow-y-auto border-r border-line bg-black p-4" onClick={(event) => event.stopPropagation()}>
              {rail}
            </div>
          </div>
        ) : null}
        <section>
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <button type="button" className={`${buttonSecondary} lg:hidden`} onClick={() => setRailOpen(true)}>
              Dossiers
            </button>
            <nav aria-label="Fil d'Ariane" className="flex min-w-0 flex-wrap items-center gap-1 text-sm text-muted">
              <button type="button" className="hover:text-ink" onClick={() => chooseView({ kind: "catalog" })}>
                Dépenses
              </button>
              {crumbs.map((crumb) => (
                <span key={crumb.id} className="flex items-center gap-1">
                  <ChevronRight className="size-3.5" aria-hidden />
                  <button type="button" className="hover:text-ink" onClick={() => chooseView({ kind: "folder", id: crumb.id })}>
                    {crumb.name}
                  </button>
                </span>
              ))}
              {view.kind !== "folder" ? (
                <span className="flex items-center gap-1">
                  <ChevronRight className="size-3.5" aria-hidden />
                  <span className="text-ink">{title}</span>
                </span>
              ) : null}
            </nav>
          </div>
          <div className="mb-4 flex flex-col gap-2 sm:flex-row">
            <label className="relative sm:w-56">
              <span className="sr-only">Période</span>
              <Calendar className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden />
              <Select className="[&_select]:pl-9" aria-label="Année" value={year === "all" ? "all" : String(year)} onChange={(event) => { setYear(event.target.value === "all" ? "all" : Number(event.target.value)); setPage(1); }}>
                <option value="all">Toutes les années</option>
                {years.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </Select>
            </label>
            <label className="relative min-w-0 flex-1">
              <span className="sr-only">Rechercher</span>
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-quiet" aria-hidden />
              <input value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }} placeholder="Rechercher un projet…" className="h-10 w-full rounded-lg border border-line bg-surface pr-3 pl-9 text-sm outline-none focus:border-accent" />
            </label>
          </div>
          {view.kind === "pending" ? (
            <ul className="mb-6 space-y-3">
              {pendingRequests.length === 0 ? (
                <li className="rounded-lg border border-line px-4 py-8 text-center text-sm text-muted">Aucune demande en attente.</li>
              ) : (
                pendingRequests.map((item) => (
                  <li key={`${item.projectId}:${item.id}`} className="rounded-xl border border-line bg-surface px-4 py-3 text-sm">
                    <p className="font-medium">{item.topic}</p>
                    <p className="mt-1 text-muted">{item.reason}</p>
                    <p className="mt-1 text-xs text-quiet">
                      Assistant {item.assistantId} · {formatDate(item.createdAt)}
                      {item.forecastId ? ` · prévisionnel ${item.forecastId}` : ""}
                    </p>
                    <BudgetChangeSummary
                      currentAuthorizedMicros={item.authorizedMicros ?? 0}
                      requestedTotalMicros={item.amountMicros ?? parseUsdAmount(item.amountUsd) ?? 0}
                      grantedTotalLabel={
                        canGrant
                          ? formatUsd(parseUsdAmount(amountEdits[item.id] ?? String(item.amountUsd)) ?? 0)
                          : item.amountLabel
                      }
                    />
                    {canGrant ? (
                      <label className="mt-3 block text-xs text-muted">
                        Nouveau budget total accordé (USD)
                        <input
                          value={amountEdits[item.id] ?? String(item.amountUsd)}
                          onChange={(event) => setAmountEdits((current) => ({ ...current, [item.id]: event.target.value }))}
                          className="mt-1 h-10 w-full rounded-lg border border-line bg-black px-3 text-sm text-ink"
                          inputMode="decimal"
                          autoComplete="off"
                        />
                      </label>
                    ) : null}
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      {canGrant ? (
                        <>
                          <button type="button" className={buttonPrimary} disabled={busy} onClick={() => void decideRequest(item, "accept")}>
                            Accorder
                          </button>
                          <button type="button" className={buttonSecondary} disabled={busy} onClick={() => void decideRequest(item, "reject")}>
                            Refuser
                          </button>
                        </>
                      ) : (
                        <p className="text-xs text-muted">Seul le grantor peut accorder ou refuser.</p>
                      )}
                      <Link
                        href={`/projets/${item.projectId}`}
                        className={`${buttonSecondary} ml-auto shrink-0 border-accent hover:border-accent`}
                      >
                        <FolderOpen className="size-4" aria-hidden />
                        Ouvrir le projet
                      </Link>
                    </div>
                  </li>
                ))
              )}
            </ul>
          ) : null}
          {view.kind === "catalog" && !query ? (
            <ul className="mb-6 space-y-2">
              {childFolders(folders, null).map((folder) => {
                const count = counts.get(folder.id) ?? 0;
                const open = openIds.includes(folder.id);
                const nested = childFolders(folders, folder.id);
                return (
                  <li key={folder.id} className="rounded-xl border border-line bg-surface">
                    <div className="flex items-center gap-2 px-3 py-3">
                      <button type="button" className="grid size-8 place-items-center rounded-md text-muted hover:text-ink" aria-label={open ? "Replier" : "Déplier"} onClick={() => toggleOpenId(folder.id)} disabled={nested.length === 0}>
                        <ChevronRight className={`size-4 transition-transform ${open ? "rotate-90" : ""} ${nested.length === 0 ? "opacity-30" : ""}`} aria-hidden />
                      </button>
                      <button type="button" className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => chooseView({ kind: "folder", id: folder.id })}>
                        <Folder className="size-5 shrink-0 text-accent" aria-hidden />
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-medium">{folder.name}</span>
                          <span className="text-xs text-muted">
                            {count} projet{count > 1 ? "s" : ""}
                          </span>
                        </span>
                        <span className="ml-auto shrink-0 text-lg tabular-nums">{formatAmount(folderTotals.get(folder.id) ?? 0)}</span>
                      </button>
                    </div>
                    {open && nested.length > 0 ? <div className="border-t border-line px-3 py-2">{renderTree(folder.id)}</div> : null}
                  </li>
                );
              })}
            </ul>
          ) : null}
          {view.kind === "pending" ? null : (
          <>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <h2 className="text-xl">{title}</h2>
            {canClearExpenses && selected.length > 0 ? (
              <button type="button" className={`${buttonDanger} ml-auto`} disabled={busy} onClick={() => void clearExpenses(selected)}>
                Supprimer les dépenses ({selected.length})
              </button>
            ) : null}
          </div>
          {shown.length === 0 ? (
            <p className="rounded-lg border border-line px-4 py-8 text-center text-sm text-muted">Aucun projet dans cette vue.</p>
          ) : (
            <ul className="divide-y divide-line rounded-lg border border-line">
              {shown.map((row) => (
                <li key={row.card.id} className="px-4 py-3">
                  <div className="flex flex-wrap items-start gap-3">
                    {canClearExpenses ? (
                      <label className="mt-0.5 grid size-7 place-items-center">
                        <span className="sr-only">Sélectionner {row.card.topic || row.card.id}</span>
                        <input
                          type="checkbox"
                          className="size-4 accent-accent"
                          checked={selected.includes(row.card.id)}
                          onChange={() => toggleSelected(row.card.id)}
                        />
                      </label>
                    ) : null}
                    <button type="button" className="min-w-0 flex-1 text-left" onClick={() => openProject(row.card.id)}>
                      <p className="flex items-baseline justify-between gap-3">
                        <span className="truncate text-sm font-medium">{row.card.topic || row.card.id}</span>
                        <span className="shrink-0 text-right">
                          <span className="block text-base font-medium text-accent tabular-nums">
                            {formatAmount(row.summary.computedMicros)}
                          </span>
                          <span className="block text-xs font-normal text-muted tabular-nums">dépensé</span>
                        </span>
                      </p>
                      <p className="mt-1 text-xs text-muted">
                        {row.card.kind === "montage" ? "Montage" : "Short"} · autorisé {row.envelope.authorizedLabel} ·
                        disponible {row.envelope.availableLabel} · {BUDGET_STATUS_LABELS[row.envelope.status]}
                      </p>
                      <p className="mt-1 text-xs text-quiet">
                        {formatDate(row.summary.latestAt)} · estimé {formatAmount(row.summary.estimatedMicros)}
                        {row.summary.unknownCount > 0 ? ` · ${row.summary.unknownCount} inconnu${row.summary.unknownCount > 1 ? "s" : ""}` : ""}
                      </p>
                    </button>
                    {row.deleted ? (
                      <span className="text-xs text-quiet">Projet supprimé · archive compacte</span>
                    ) : (
                      <div className="ml-auto flex shrink-0 flex-col items-stretch gap-2">
                        {canGrant && row.envelope.status === "unauthorized" ? (
                          <button
                            type="button"
                            className={buttonPrimary}
                            disabled={busy}
                            onClick={() => void createEnvelope(row)}
                          >
                            Créer une enveloppe
                          </button>
                        ) : null}
                        <Link href={`/projets/${row.card.id}`} className={`${buttonSecondary} border-accent hover:border-accent`}>
                          <FolderOpen className="size-4" aria-hidden />
                          Ouvrir le projet
                        </Link>
                      </div>
                    )}
                  </div>
                  {expanded === row.card.id ? (
                    <div className="mt-3 space-y-3">
                      {row.deleted ? null : budgetLoad === row.card.id && !budgetDetails[row.card.id] ? (
                        <p className="text-sm text-muted">Chargement du budget…</p>
                      ) : budgetDetails[row.card.id] ? (
                        <BudgetPanel
                          key={row.card.id}
                          projectId={row.card.id}
                          canGrant={canGrant}
                          compact
                          initialBudget={budgetDetails[row.card.id]!.budget}
                          initialLedger={budgetDetails[row.card.id]!.ledger}
                          initialLedgerHasMore={budgetDetails[row.card.id]!.ledgerHasMore === true}
                          initialRequests={budgetDetails[row.card.id]!.requests ?? pendingRequests.filter((item) => item.projectId === row.card.id)}
                        />
                      ) : (
                        <p className="text-sm text-muted">L&apos;historique budgétaire n&apos;a pas pu être lu.</p>
                      )}
                      {row.summary.lines.length === 0 ? (
                        <p className="text-sm text-muted">Aucun suivi en cours. Les générations suivantes reprendront le compteur.</p>
                      ) : (
                        <ul className="space-y-2 text-sm">
                          {row.summary.lines.map((item) => (
                            <li key={item.id} className="rounded-md border border-line px-3 py-2">
                              <p className="flex items-baseline justify-between gap-3">
                                <span>
                                  {item.label} · {CHARGE_LABELS[item.chargeKind]}
                                </span>
                                <span className="shrink-0 font-medium text-accent tabular-nums">{item.micros == null ? "—" : formatAmount(item.micros)}</span>
                              </p>
                              <p className="text-xs text-quiet">{item.provenance}</p>
                            </li>
                          ))}
                        </ul>
                      )}
                      <div className="flex flex-wrap gap-2">
                        {row.hidden ? (
                          <button type="button" className={buttonSecondary} disabled={busy} onClick={() => void hide(row.card.id, false)}>
                            Réafficher
                          </button>
                        ) : (
                          <button type="button" className={buttonSecondary} disabled={busy} onClick={() => void hide(row.card.id, true)}>
                            Masquer
                          </button>
                        )}
                        {canClearExpenses ? (
                          <button type="button" className={buttonDanger} disabled={busy} onClick={() => void clearExpenses([row.card.id])}>
                            Supprimer les dépenses
                          </button>
                        ) : (
                          <p className="text-xs text-muted">La suppression des dépenses est réservée à Christian.</p>
                        )}
                        {row.deleted ? null : (
                          <>
                            {row.card.archivedAt ? (
                              <button type="button" className={buttonSecondary} disabled={busy} onClick={() => void archive(row.card.id, false)}>
                                Restaurer
                              </button>
                            ) : (
                              <button type="button" className={buttonSecondary} disabled={busy} onClick={() => void archive(row.card.id, true)}>
                                Archiver
                              </button>
                            )}
                            <button type="button" className={buttonDanger} disabled={busy} onClick={() => void remove(row.card)}>
                              Supprimer le projet
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          {paged.hasMore ? (
            <button type="button" className={`${buttonSecondary} mt-4`} onClick={() => setPage((current) => current + 1)}>
              Charger {EXPENSE_PAGE_SIZE} projets de plus
            </button>
          ) : null}
          </>
          )}
        </section>
      </div>
    </div>
  );
}
