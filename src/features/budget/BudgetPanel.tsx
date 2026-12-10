"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronRight, Wallet } from "lucide-react";
import { BudgetChangeSummary } from "./BudgetChangeSummary";
import { grantErrorMessage } from "./grant-messages";
import { formatUsd, parseUsdAmount, usdInputFromMicros } from "./money";
import { BUDGET_STATUS_LABELS } from "./present";
import { buttonPrimary, buttonSecondary } from "@/ui/buttons";
import { useModal } from "@/ui/modal/ModalProvider";

type BudgetView = {
  status: keyof typeof BUDGET_STATUS_LABELS;
  authorizedMicros?: number;
  authorizedUsd?: number;
  authorizedLabel: string;
  consumedLabel: string;
  reservedLabel: string;
  uncertainLabel: string;
  overdraftLabel: string;
  availableLabel: string;
  topic?: string | null;
};

type LedgerView = { id: string; kind: string; amountLabel: string; reason: string; actorType: string; at: string };
type RequestView = {
  id: string;
  kind: string;
  amountUsd: number;
  amountMicros?: number;
  amountLabel: string;
  reason: string;
  status: string;
  assistantId: string;
  createdAt: string;
  forecastId?: string | null;
};

const KIND_LABELS: Record<string, string> = {
  grant: "Autorisation",
  increase: "Hausse",
  reduce: "Réduction",
  suspend: "Suspension",
  resume: "Reprise",
  reserve: "Réserve",
  settle: "Imputation",
  release: "Libération",
  uncertain: "Facture inconnue",
  regularize: "Régularisation",
  overdraft: "Dépassement",
  request: "Demande",
  open: "Ouverture",
};

const LEDGER_PAGE_SIZE = 20;

export function BudgetPanel({
  projectId,
  initialBudget,
  initialLedger,
  initialRequests,
  initialLedgerHasMore = false,
  canGrant,
  compact = false,
}: {
  projectId: string;
  initialBudget: BudgetView;
  initialLedger: LedgerView[];
  initialRequests: RequestView[];
  initialLedgerHasMore?: boolean;
  canGrant: boolean;
  compact?: boolean;
}) {
  const router = useRouter();
  const modal = useModal();
  const [budget, setBudget] = useState<BudgetView>(initialBudget);
  const [ledger, setLedger] = useState<LedgerView[]>(initialLedger);
  const [requests, setRequests] = useState<RequestView[]>(initialRequests);
  const [amount, setAmount] = useState(
    usdInputFromMicros(initialBudget.authorizedMicros ?? parseUsdAmount(initialBudget.authorizedUsd ?? 0) ?? 0),
  );
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [requestAmounts, setRequestAmounts] = useState<Record<string, string>>({});
  const [historyOpen, setHistoryOpen] = useState(false);
  const [ledgerHasMore, setLedgerHasMore] = useState(initialLedgerHasMore);
  const [ledgerBusy, setLedgerBusy] = useState(false);

  const load = async () => {
    const response = await fetch(`/api/projects/${projectId}/budget?ledgerLimit=${LEDGER_PAGE_SIZE}`);
    if (response.status === 401) {
      router.replace("/connexion");
      return;
    }
    if (!response.ok) {
      setLoadError("Le budget n'a pas pu être lu.");
      return;
    }
    const data = await response.json();
    setBudget(data.budget);
    setLedger(data.ledger ?? []);
    setLedgerHasMore(data.ledgerHasMore === true);
    if (Array.isArray(data.requests)) setRequests(data.requests);
    setAmount(usdInputFromMicros(data.budget?.authorizedMicros ?? 0));
    setLoadError("");
  };

  const loadMoreLedger = async () => {
    const cursor = ledger[ledger.length - 1]?.id;
    if (!cursor || ledgerBusy) return;
    setLedgerBusy(true);
    try {
      const response = await fetch(
        `/api/projects/${projectId}/budget?ledgerLimit=${LEDGER_PAGE_SIZE}&ledgerCursor=${encodeURIComponent(cursor)}`,
      );
      if (response.status === 401) {
        router.replace("/connexion");
        return;
      }
      if (!response.ok) return;
      const data = await response.json();
      const extra = Array.isArray(data.ledger) ? data.ledger : [];
      setLedger((current) => {
        const seen = new Set(current.map((item) => item.id));
        return [...current, ...extra.filter((item: LedgerView) => !seen.has(item.id))];
      });
      setLedgerHasMore(data.ledgerHasMore === true);
    } finally {
      setLedgerBusy(false);
    }
  };

  const grant = async (
    action: "authorize" | "increase" | "reduce" | "suspend" | "resume",
    options?: { requestId?: string; amountUsd?: number | string },
  ) => {
    const titles: Record<typeof action, string> = {
      authorize: "Autoriser ce budget total ?",
      increase: "Fixer ce nouveau budget total (hausse) ?",
      reduce: "Fixer ce nouveau budget total (baisse) ?",
      suspend: "Suspendre les dépenses ?",
      resume: "Reprendre les dépenses ?",
    };
    const ok = await modal.confirm({
      title: titles[action],
      body:
        action === "increase" || action === "reduce" || action === "authorize"
          ? `Nouveau budget total : ${options?.amountUsd ?? amount} USD. Ce montant remplace l'enveloppe actuelle, il n'est pas additionné. Seul un compte Studio (Christian) peut valider.`
          : "Seul un compte Studio (Christian) peut valider. Un assistant MCP ne peut pas s'autoriser un budget.",
      confirmLabel: action === "suspend" ? "Suspendre" : "Confirmer",
    });
    if (!ok) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/projects/${projectId}/budget`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          amountUsd: options?.amountUsd ?? amount,
          reason: reason.trim() || action,
          requestId: options?.requestId,
        }),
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
      setReason("");
      await load();
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  const reject = async (requestId: string) => {
    const ok = await modal.confirm({
      title: "Refuser cette demande ?",
      body: "La demande restera dans l'historique, sans autoriser l'enveloppe.",
      confirmLabel: "Refuser",
    });
    if (!ok) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/projects/${projectId}/budget/requests`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision: "reject", requestId, reason: "refus grantor" }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        await modal.error({
          title: "Refus impossible",
          body: grantErrorMessage(typeof data?.error === "string" ? data.error : "server_error"),
        });
        return;
      }
      await load();
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={`${compact ? "mt-0" : "mt-12"} rounded-lg border border-line px-4 py-5`}>
      <div className="flex items-center gap-2">
        <Wallet className="size-4 text-accent" aria-hidden />
        <h2 className="text-sm font-medium">Budget</h2>
        <button type="button" className={`${buttonSecondary} ml-auto`} disabled={busy} onClick={() => void load()}>
          Actualiser
        </button>
      </div>
      <p className="mt-1 text-sm text-muted">
        Hausse et baisse portent un <strong className="font-medium text-ink">nouveau budget total</strong>, pas un
        delta. Le serveur calcule la différence.
      </p>
      {loadError ? <p className="mt-3 text-sm text-danger">{loadError}</p> : null}
      <>
          <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div>
              <dt className="text-xs text-quiet">Statut</dt>
              <dd className="text-sm">{BUDGET_STATUS_LABELS[budget.status]}</dd>
            </div>
            <div>
              <dt className="text-xs text-quiet">Autorisé</dt>
              <dd className="text-sm">{budget.authorizedLabel}</dd>
            </div>
            <div>
              <dt className="text-xs text-quiet">Consommé</dt>
              <dd className="text-sm">{budget.consumedLabel}</dd>
            </div>
            <div>
              <dt className="text-xs text-quiet">Réservé</dt>
              <dd className="text-sm">{budget.reservedLabel}</dd>
            </div>
            <div>
              <dt className="text-xs text-quiet">Incertain</dt>
              <dd className="text-sm">{budget.uncertainLabel}</dd>
            </div>
            <div>
              <dt className="text-xs text-quiet">Disponible</dt>
              <dd className="text-sm">{budget.availableLabel}</dd>
            </div>
            {budget.status === "overdrawn" ? (
              <div>
                <dt className="text-xs text-quiet">Dépassement</dt>
                <dd className="text-sm text-danger">{budget.overdraftLabel}</dd>
              </div>
            ) : null}
          </dl>

          {canGrant ? (
          <form className="mt-6 space-y-3" onSubmit={(event) => event.preventDefault()}>
            <label className="block text-sm">
              Nouveau budget total (USD)
              <input
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                className="mt-1 w-full rounded-lg border border-line bg-black px-3 py-2 text-sm"
                inputMode="decimal"
                autoComplete="off"
              />
            </label>
            <label className="block text-sm">
              Motif
              <input
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                className="mt-1 w-full rounded-lg border border-line bg-black px-3 py-2 text-sm"
                maxLength={500}
              />
            </label>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={buttonPrimary} disabled={busy || budget.status !== "unauthorized"} onClick={() => void grant("authorize")}>
                Autoriser
              </button>
              <button type="button" className={buttonSecondary} disabled={busy || budget.status === "unauthorized"} onClick={() => void grant("increase")}>
                Augmenter
              </button>
              <button type="button" className={buttonSecondary} disabled={busy || budget.status === "unauthorized"} onClick={() => void grant("reduce")}>
                Réduire
              </button>
              <button type="button" className={buttonSecondary} disabled={busy || budget.status === "unauthorized"} onClick={() => void grant(budget.status === "suspended" ? "resume" : "suspend")}>
                {budget.status === "suspended" ? "Reprendre" : "Suspendre"}
              </button>
            </div>
          </form>
          ) : (
            <p className="mt-6 text-sm text-muted">
              Seul le grantor habilité (compte Firebase de Christian) peut autoriser ou modifier cette enveloppe.
            </p>
          )}

          {requests.some((item) => item.status === "pending") ? (
            <div className="mt-8">
              <h3 className="text-sm font-medium">Demandes d&apos;autorisation</h3>
              <ul className="mt-2 space-y-2">
                {requests
                  .filter((item) => item.status === "pending")
                  .map((item) => (
                    <li key={item.id} className="rounded-md border border-line px-3 py-2 text-sm">
                      <p>{KIND_LABELS[item.kind] ?? item.kind}</p>
                      <p className="text-muted">{item.reason}</p>
                      <p className="text-xs text-quiet">
                        Assistant {item.assistantId}
                        {item.forecastId ? ` · prévisionnel ${item.forecastId}` : ""}
                      </p>
                      <BudgetChangeSummary
                        currentAuthorizedMicros={budget.authorizedMicros ?? parseUsdAmount(budget.authorizedUsd ?? 0) ?? 0}
                        requestedTotalMicros={item.amountMicros ?? parseUsdAmount(item.amountUsd) ?? 0}
                        grantedTotalLabel={formatUsd(parseUsdAmount(requestAmounts[item.id] ?? String(item.amountUsd)) ?? 0)}
                      />
                      {canGrant ? (
                      <div className="mt-2 space-y-2">
                        <label className="block text-xs text-muted">
                          Nouveau budget total accordé (USD)
                          <input
                            value={requestAmounts[item.id] ?? String(item.amountUsd)}
                            onChange={(event) => setRequestAmounts((current) => ({ ...current, [item.id]: event.target.value }))}
                            className="mt-1 w-full rounded-lg border border-line bg-black px-3 py-2 text-sm"
                            inputMode="decimal"
                            autoComplete="off"
                          />
                        </label>
                        <div className="flex gap-2">
                        <button
                          type="button"
                          className={buttonPrimary}
                          disabled={busy}
                          onClick={() => {
                            const granted = requestAmounts[item.id] ?? String(item.amountUsd);
                            setAmount(granted);
                            setReason(item.reason);
                            void grant(item.kind === "increase" ? "increase" : "authorize", {
                              requestId: item.id,
                              amountUsd: granted,
                            });
                          }}
                        >
                          Accorder
                        </button>
                        <button type="button" className={buttonSecondary} disabled={busy} onClick={() => void reject(item.id)}>
                          Refuser
                        </button>
                        </div>
                      </div>
                      ) : null}
                    </li>
                  ))}
              </ul>
            </div>
          ) : null}

          <div className="mt-8">
            <button
              type="button"
              className="flex w-full items-center gap-2 text-left"
              aria-expanded={historyOpen}
              onClick={() => setHistoryOpen((open) => !open)}
            >
              <ChevronRight className={`size-4 shrink-0 text-muted transition-transform ${historyOpen ? "rotate-90" : ""}`} aria-hidden />
              <h3 className="text-sm font-medium">Historique</h3>
              <span className="text-xs text-muted tabular-nums">
                {ledger.length}
                {ledgerHasMore ? "+" : ""} mouvement{ledger.length > 1 || ledgerHasMore ? "s" : ""}
              </span>
            </button>
            {historyOpen ? (
              ledger.length === 0 ? (
                <p className="mt-2 text-sm text-muted">Aucun mouvement.</p>
              ) : (
                <>
                  <ul className="mt-2 divide-y divide-line">
                    {ledger.map((item) => (
                      <li key={item.id} className="py-2 text-sm">
                        <span className="text-muted">{KIND_LABELS[item.kind] ?? item.kind}</span>
                        {" · "}
                        {item.amountLabel}
                        {item.reason ? <span className="block text-xs text-quiet">{item.reason}</span> : null}
                      </li>
                    ))}
                  </ul>
                  {ledgerHasMore ? (
                    <button type="button" className={`${buttonSecondary} mt-3`} disabled={ledgerBusy} onClick={() => void loadMoreLedger()}>
                      {ledgerBusy ? "Chargement…" : "Charger 20 mouvements de plus"}
                    </button>
                  ) : null}
                </>
              )
            ) : null}
          </div>
      </>
    </section>
  );
}
