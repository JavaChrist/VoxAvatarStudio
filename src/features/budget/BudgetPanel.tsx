"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Wallet } from "lucide-react";
import { BUDGET_STATUS_LABELS } from "./present";
import { buttonPrimary, buttonSecondary } from "@/ui/buttons";
import { useModal } from "@/ui/modal/ModalProvider";

type BudgetView = {
  status: keyof typeof BUDGET_STATUS_LABELS;
  authorizedLabel: string;
  consumedLabel: string;
  reservedLabel: string;
  uncertainLabel: string;
  overdraftLabel: string;
  availableLabel: string;
  topic?: string | null;
};

type LedgerView = { id: string; kind: string; amountLabel: string; reason: string; actorType: string; at: string };
type RequestView = { id: string; kind: string; amountLabel: string; reason: string; status: string; assistantId: string; createdAt: string };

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

export function BudgetPanel({
  projectId,
  initialBudget,
  initialLedger,
  initialRequests,
  canGrant,
}: {
  projectId: string;
  initialBudget: BudgetView;
  initialLedger: LedgerView[];
  initialRequests: RequestView[];
  canGrant: boolean;
}) {
  const router = useRouter();
  const modal = useModal();
  const [budget, setBudget] = useState<BudgetView>(initialBudget);
  const [ledger, setLedger] = useState<LedgerView[]>(initialLedger);
  const [requests, setRequests] = useState<RequestView[]>(initialRequests);
  const [amount, setAmount] = useState("10");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState("");

  const load = async () => {
    const response = await fetch(`/api/projects/${projectId}/budget`);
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
    setRequests(data.requests ?? []);
    setLoadError("");
  };

  const grant = async (action: "authorize" | "increase" | "reduce" | "suspend" | "resume", requestId?: string) => {
    const titles: Record<typeof action, string> = {
      authorize: "Autoriser cette enveloppe ?",
      increase: "Augmenter l'enveloppe ?",
      reduce: "Réduire l'enveloppe ?",
      suspend: "Suspendre les dépenses ?",
      resume: "Reprendre les dépenses ?",
    };
    const ok = await modal.confirm({
      title: titles[action],
      body: "Seul un compte Studio (Christian) peut valider. Un assistant MCP ne peut pas s'autoriser un budget.",
      confirmLabel: action === "suspend" ? "Suspendre" : "Confirmer",
    });
    if (!ok) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/projects/${projectId}/budget`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, amountUsd: amount, reason: reason.trim() || action, requestId }),
      });
      if (response.status === 401) return router.replace("/connexion");
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        await modal.error({
          title: "Action impossible",
          body: data?.error === "already_authorized" ? "L'enveloppe existe déjà : utilise une hausse." : "Le serveur a refusé cette action.",
        });
        return;
      }
      setReason("");
      await load();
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
        await modal.error({ title: "Refus impossible", body: "La demande n'a pas pu être mise à jour." });
        return;
      }
      await load();
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mt-12 rounded-lg border border-line px-4 py-5">
      <div className="flex items-center gap-2">
        <Wallet className="size-4 text-accent" aria-hidden />
        <h2 className="text-sm font-medium">Budget</h2>
      </div>
      <p className="mt-1 text-sm text-muted">
        Suivi comptable du projet. Ce n&apos;est <strong className="font-medium text-ink">pas un plafond des dépenses</strong> tant
        que le lot 01D.2 n&apos;a pas raccordé voix, Kling, script, inserts et export. Les boutons Générer du Studio ne
        réservent encore rien. Les prix affichés à la génération sont des <strong className="font-medium text-ink">coûts estimés</strong>,
        distincts d&apos;un montant réellement facturé.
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
              Montant USD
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
              <button type="button" className={buttonPrimary} disabled={busy} onClick={() => void grant("authorize")}>
                Autoriser
              </button>
              <button type="button" className={buttonSecondary} disabled={busy} onClick={() => void grant("increase")}>
                Augmenter
              </button>
              <button type="button" className={buttonSecondary} disabled={busy} onClick={() => void grant("reduce")}>
                Réduire
              </button>
              <button type="button" className={buttonSecondary} disabled={busy} onClick={() => void grant(budget.status === "suspended" ? "resume" : "suspend")}>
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
                      <p>
                        {KIND_LABELS[item.kind] ?? item.kind} · {item.amountLabel}
                      </p>
                      <p className="text-muted">{item.reason}</p>
                      <p className="text-xs text-quiet">Assistant {item.assistantId}</p>
                      {canGrant ? (
                      <div className="mt-2 flex gap-2">
                        <button
                          type="button"
                          className={buttonPrimary}
                          disabled={busy}
                          onClick={() => {
                            setAmount(item.amountLabel.replace(" USD", ""));
                            setReason(item.reason);
                            void grant(item.kind === "increase" ? "increase" : "authorize", item.id);
                          }}
                        >
                          Accorder
                        </button>
                        <button type="button" className={buttonSecondary} disabled={busy} onClick={() => void reject(item.id)}>
                          Refuser
                        </button>
                      </div>
                      ) : null}
                    </li>
                  ))}
              </ul>
            </div>
          ) : null}

          <div className="mt-8">
            <h3 className="text-sm font-medium">Historique</h3>
            {ledger.length === 0 ? (
              <p className="mt-2 text-sm text-muted">Aucun mouvement.</p>
            ) : (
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
            )}
          </div>
      </>
    </section>
  );
}
