import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Wallet } from "lucide-react";
import { presentBudget, BUDGET_STATUS_LABELS } from "@/features/budget/present";
import { listAccountBudgets } from "@/server/budget";
import { getSessionUser } from "@/server/session";

export const metadata: Metadata = { title: "Dépenses" };

export default async function DepensesPage() {
  const user = await getSessionUser();
  if (!user) redirect("/connexion");
  const account = await listAccountBudgets(user.uid);

  return (
    <div>
      <div className="flex items-center gap-2">
        <Wallet className="size-5 text-accent" aria-hidden />
        <h1 className="text-3xl font-normal tracking-[-0.04em]">Dépenses du compte</h1>
      </div>
      <p className="mt-2 max-w-2xl text-sm text-muted">
        Vue des enveloppes du compte. Ce n&apos;est pas une garantie de plafonnement : les générations Studio ne passent pas
        encore par le moteur (lot 01D.2). Pas de caisse transférable.
      </p>
      <p className="mt-4 text-sm text-muted">
        Demandes en attente : {account.pendingRequestCount} · Factures incertaines : {account.billingUnknownCount}
      </p>
      <ul className="mt-8 divide-y divide-line rounded-lg border border-line">
        {account.projects.length === 0 ? (
          <li className="px-4 py-6 text-sm text-muted">Aucun projet.</li>
        ) : (
          account.projects.map((row) => {
            const view = presentBudget(row.snapshot, row.projectId, row.topic);
            return (
              <li key={row.projectId} className="px-4 py-4">
                <Link href={`/projets/${row.projectId}`} className="text-sm font-medium hover:text-accent">
                  {row.topic || row.projectId}
                </Link>
                <p className="mt-1 text-sm text-muted">
                  {BUDGET_STATUS_LABELS[view.status]} · autorisé {view.authorizedLabel} · consommé {view.consumedLabel} ·
                  disponible {view.availableLabel}
                </p>
              </li>
            );
          })
        )}
      </ul>
    </div>
  );
}
