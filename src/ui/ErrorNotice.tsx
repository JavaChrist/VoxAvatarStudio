"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { startTransition } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { buttonPrimary, buttonSecondary } from "@/ui/buttons";

/** Message d'une page en panne, avec de quoi réessayer. Le code retrouve l'erreur dans les logs du serveur. */
export function ErrorNotice({ digest, onRetry }: { digest?: string; onRetry: () => void }) {
  const router = useRouter();
  // `reset` seul réaffiche le même rendu serveur : il faut aussi redemander la page.
  const retry = () =>
    startTransition(() => {
      router.refresh();
      onRetry();
    });
  return (
    <div role="alert" className="mx-auto flex max-w-md flex-col items-center gap-3 px-6 py-16 text-center">
      <AlertTriangle className="size-6 text-danger" aria-hidden />
      <h1 className="text-lg font-medium">Cette page n&apos;a pas pu s&apos;afficher</h1>
      <p className="text-sm text-muted">Tes projets ne sont pas touchés. Réessaie, puis recharge la page si le problème continue.</p>
      <div className="mt-2 flex flex-wrap justify-center gap-2">
        <button type="button" onClick={retry} className={buttonPrimary}>
          <RefreshCw className="size-4" aria-hidden />
          Réessayer
        </button>
        <Link href="/" className={buttonSecondary}>
          Mes projets
        </Link>
      </div>
      {digest ? <p className="mt-2 text-xs text-quiet">Code : {digest}</p> : null}
    </div>
  );
}
