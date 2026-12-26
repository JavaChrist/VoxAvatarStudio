"use client";

import { useEffect } from "react";
import { ErrorNotice } from "@/ui/ErrorNotice";

/** Panne d'une page hors studio (connexion, autorisation). */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => console.error("[page]", error.digest ?? error.message), [error]);
  return (
    <main className="grid min-h-dvh place-items-center px-4">
      <ErrorNotice digest={error.digest} onRetry={reset} />
    </main>
  );
}
