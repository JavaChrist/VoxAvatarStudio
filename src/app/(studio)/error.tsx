"use client";

import { useEffect } from "react";
import { ErrorNotice } from "@/ui/ErrorNotice";

/** Panne d'une page du studio : l'en-tête et la navigation restent disponibles. */
export default function StudioError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => console.error("[studio]", error.digest ?? error.message), [error]);
  return <ErrorNotice digest={error.digest} onRetry={reset} />;
}
