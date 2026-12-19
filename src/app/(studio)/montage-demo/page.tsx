"use client";

import { useMemo, useState } from "react";
import { TimelineEditor } from "@/features/montage/TimelineEditor";
import { mockMontageLibrary, mockMontageProject } from "@/features/montage/mock";
import { demoDrafts } from "@/features/montage/demo-scenarios";
import { buttonSecondary } from "@/ui/buttons";
import type { Project } from "@/features/projects/schema";

const SCENARIOS = [
  { id: "classic", label: "A · Montage classique" },
  { id: "promo", label: "B · Promotion" },
  { id: "audio", label: "C · Démo audio" },
  { id: "slides", label: "D · Diaporama" },
  { id: "legacy", label: "G · Timeline v1" },
  { id: "unreadable", label: "H · Timeline illisible" },
] as const;

/** Démonstration authentifiée, données fictives, aucun écriture Firebase. */
export default function MontageDemoPage() {
  const [scenario, setScenario] = useState<(typeof SCENARIOS)[number]["id"]>("classic");
  const library = useMemo(() => mockMontageLibrary(), []);
  const project = useMemo((): Project => {
    const base = mockMontageProject();
    if (scenario === "legacy") return base;
    if (scenario === "unreadable") return { ...base, timeline: { status: "invalid", issues: ["clip 1 : durée invalide"] } };
    return { ...base, timeline: { status: "valid", timeline: demoDrafts[scenario] } };
  }, [scenario]);

  return (
    <div>
      <div className="fixed top-12 right-4 z-50 flex flex-wrap gap-1 rounded-lg border border-line bg-surface p-1">
        {SCENARIOS.map((row) => (
          <button key={row.id} type="button" className={`${buttonSecondary} min-h-8 px-2 text-[10px] ${scenario === row.id ? "text-accent" : ""}`} onClick={() => setScenario(row.id)}>
            {row.label}
          </button>
        ))}
      </div>
      <TimelineEditor key={scenario} project={project} mockLibrary={library} disableNetwork />
    </div>
  );
}
