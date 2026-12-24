"use client";

import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { LoaderCircle, Pencil, Save } from "lucide-react";
import {
  DURATION_PRESETS,
  durationLabel,
  toneLabel,
  validateProjectInput,
  type ProjectInput,
} from "@/features/projects/schema";
import { DurationField, NotesField, ToneField } from "@/features/projects/SettingsFields";
import { buttonPrimary, buttonSecondary } from "@/ui/buttons";
import { useModal } from "@/ui/modal/ModalProvider";

type Settings = Pick<ProjectInput, "notes" | "tone" | "duration">;

const SAVE_ERRORS: Record<string, string> = {
  in_progress: "Une génération de script est en cours : attends qu'elle se termine avant d'enregistrer.",
  conflict: "Le projet a été modifié ailleurs. Recharge la page puis enregistre à nouveau.",
};

/** Réglages du projet : résumé et notes, modifiables après la création (enregistrement gratuit). */
export function ProjectSettings({
  projectId,
  updatedAt,
  input,
  createdOn,
  hasScript,
}: {
  projectId: string;
  updatedAt: string;
  input: ProjectInput;
  createdOn: string;
  hasScript: boolean;
}) {
  const router = useRouter();
  const modal = useModal();
  /** Null : lecture ; sinon, saisie en cours. */
  const [draft, setDraft] = useState<Settings | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [refreshing, startTransition] = useTransition();
  const busy = saving || refreshing;

  const preset = DURATION_PRESETS.find((p) => p.id === input.duration);
  const details = [
    { label: "Ton", value: toneLabel(input.tone) },
    { label: "Durée", value: preset ? `${preset.label} (cible ${preset.targetSeconds} s)` : durationLabel(input.duration) },
    { label: "Formats", value: input.formats.join(" · ") },
    { label: "Créé le", value: createdOn },
  ];

  const open = () => {
    setErrors({});
    setDraft({ notes: input.notes, tone: input.tone, duration: input.duration });
  };

  const change = (patch: Partial<Settings>) => {
    setErrors({});
    setDraft((current) => (current ? { ...current, ...patch } : current));
  };

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draft) return;
    // Même validation que le serveur : les erreurs s'affichent sans aller-retour.
    const local = validateProjectInput({ ...input, ...draft });
    if (!local.ok) {
      setErrors(local.errors);
      return;
    }
    setSaving(true);
    try {
      const { notes, tone, duration } = local.value;
      const response = await fetch(`/api/projects/${projectId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notes, tone, duration, expectedUpdatedAt: updatedAt }),
      });
      if (response.status === 401) {
        router.replace("/connexion");
        return;
      }
      const data = await response.json().catch(() => null);
      if (response.status === 400 && data?.fields) {
        setErrors(data.fields);
        return;
      }
      if (!response.ok) {
        await modal.error({
          title: "Enregistrement impossible",
          body: SAVE_ERRORS[data?.error] ?? "Les réglages n'ont pas pu être enregistrés. Réessaie dans un instant.",
        });
        return;
      }
      // La saisie se ferme quand la page affiche les nouvelles valeurs.
      startTransition(() => {
        router.refresh();
        setDraft(null);
      });
    } catch {
      await modal.error({ title: "Enregistrement impossible", body: "La connexion au serveur a échoué. Vérifie ta connexion et réessaie." });
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <dl className="mt-8 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-4">
        {details.map((item) => (
          <div key={item.label} className="bg-black p-4">
            <dt className="text-xs text-quiet">{item.label}</dt>
            <dd className="mt-1 text-sm">{item.value}</dd>
          </div>
        ))}
      </dl>

      {draft ? (
        <form onSubmit={save} noValidate className="mt-8 flex flex-col gap-6 rounded-lg border border-line p-4">
          <NotesField value={draft.notes} onChange={(notes) => change({ notes })} error={errors.notes} disabled={busy} />
          <ToneField value={draft.tone} onChange={(tone) => change({ tone })} error={errors.tone} disabled={busy} />
          <DurationField value={draft.duration} onChange={(duration) => change({ duration })} error={errors.duration} disabled={busy} />
          {hasScript && (
            <p className="text-xs text-quiet">
              Enregistrer est gratuit et ne change pas le texte du script. Pour appliquer les notes ou le ton, clique ensuite sur
              « Régénérer ». Pour une nouvelle durée seule, « Ajuster la durée » suffit (proposé si le script sort de la cible).
              Ces deux actions sont facturées, et la voix et la vidéo du personnage sont alors à refaire.
            </p>
          )}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button type="button" onClick={() => setDraft(null)} disabled={busy} className={buttonSecondary}>
              Annuler
            </button>
            <button type="submit" disabled={busy} className={buttonPrimary}>
              {busy ? <LoaderCircle className="size-4 animate-spin" aria-hidden /> : <Save className="size-4" aria-hidden />}
              Enregistrer
            </button>
          </div>
        </form>
      ) : (
        <section className="mt-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-medium">Notes</h2>
            <button type="button" onClick={open} className={buttonSecondary}>
              <Pencil className="size-4" aria-hidden />
              Modifier notes, ton et durée
            </button>
          </div>
          <p className={`mt-2 text-sm leading-6 break-words whitespace-pre-wrap ${input.notes ? "text-muted" : "text-quiet"}`}>
            {input.notes || "Aucune note."}
          </p>
        </section>
      )}
    </>
  );
}
