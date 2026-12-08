"use client";

import { useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Check, LoaderCircle } from "lucide-react";
import {
  LIMITS,
  VIDEO_FORMATS,
  validateProjectInput,
  type DurationPreset,
  type Tone,
  type VideoFormat,
} from "@/features/projects/schema";
import { DurationField, FieldError, NotesField, ToneField } from "@/features/projects/SettingsFields";
import { buttonPrimary, buttonSecondary } from "@/ui/buttons";
import { choiceClass, inputClass } from "@/ui/fields";
import { useModal } from "@/ui/modal/ModalProvider";

/** Aperçu de chaque format : largeur en pixels pour une hauteur de 24 px. */
const FORMAT_PREVIEW: Record<VideoFormat, { width: number; label: string }> = {
  "9:16": { width: 14, label: "Stories, Reels, TikTok, Shorts" },
  "4:5": { width: 19, label: "Fil Instagram, Facebook" },
  "1:1": { width: 24, label: "Carré, tous réseaux" },
};

type Errors = Record<string, string>;

/** Ordre d'affichage des champs : on amène l'utilisateur sur la première erreur. */
const FIELD_ORDER = ["topic", "notes", "tone", "duration", "formats"];

function showErrors(errors: Errors, setErrors: (errors: Errors) => void) {
  setErrors(errors);
  const first = FIELD_ORDER.find((field) => errors[field]);
  if (!first) return;
  const element = document.getElementById(`field-${first}`);
  element?.scrollIntoView({ behavior: "smooth", block: "center" });
  // Le sujet et les notes reçoivent le focus ; pour un groupe de choix, le défilement suffit.
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) element.focus({ preventScroll: true });
}

export function NewProjectForm() {
  const router = useRouter();
  const modal = useModal();
  const params = useSearchParams();
  const folderId = params.get("dossier");
  const folderName = params.get("nom");
  const [kind, setKind] = useState<"short" | "montage">(params.get("type") === "montage" ? "montage" : "short");
  const [topic, setTopic] = useState("");
  const [notes, setNotes] = useState("");
  const [tone, setTone] = useState<Tone>("pedagogique");
  const [duration, setDuration] = useState<DurationPreset>("15-30");
  const [formats, setFormats] = useState<VideoFormat[]>(["9:16"]);
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);

  /** Efface l'erreur d'un champ dès que l'utilisateur le modifie. */
  const clearError = (field: string) =>
    setErrors((current) => {
      if (!current[field]) return current;
      const rest = { ...current };
      delete rest[field];
      return rest;
    });

  const toggleFormat = (format: VideoFormat) => {
    clearError("formats");
    setFormats((current) => (current.includes(format) ? current.filter((f) => f !== format) : [...current, format]));
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const input = { topic, notes, tone, duration, formats };
    const local = kind === "montage"
      ? (() => {
          const errors: Errors = {};
          const trimmed = topic.trim().replace(/\s+/g, " ");
          if (trimmed.length < LIMITS.topicMin) errors.topic = `Le sujet doit faire au moins ${LIMITS.topicMin} caractères.`;
          else if (trimmed.length > LIMITS.topicMax) errors.topic = `Le sujet ne doit pas dépasser ${LIMITS.topicMax} caractères.`;
          if (notes.trim().length > LIMITS.notesMax) errors.notes = `Les notes ne doivent pas dépasser ${LIMITS.notesMax} caractères.`;
          return Object.keys(errors).length ? { ok: false as const, errors } : { ok: true as const, value: { topic: trimmed, notes: notes.trim() } };
        })()
      : validateProjectInput(input);
    if (!local.ok) {
      showErrors(local.errors, setErrors);
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      const payload = kind === "montage" ? { ...local.value, kind: "montage" } : local.value;
      const response = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(folderId ? { ...payload, folderId } : payload),
      });
      if (response.status === 401) {
        router.replace("/connexion");
        return;
      }
      const data = await response.json().catch(() => null);
      if (response.status === 400 && data?.fields) {
        setBusy(false);
        showErrors(data.fields, setErrors);
        return;
      }
      if (!response.ok || !data?.project?.id) throw new Error("create_failed");
      router.push(`/projets/${data.project.id}`);
      router.refresh();
    } catch {
      setBusy(false);
      await modal.error({ title: "Création impossible", body: "Le projet n'a pas pu être enregistré. Réessaie dans un instant." });
    }
  };

  return (
    <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-8">
      {folderId ? (
        <p className="text-sm text-muted">Ce projet sera créé dans {folderName ? `« ${folderName} »` : "le dossier ouvert"}.</p>
      ) : null}
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1 text-sm font-medium">Type de projet</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className={choiceClass}>
            <input type="radio" name="project-kind" checked={kind === "short"} onChange={() => setKind("short")} className="sr-only" />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="font-medium">Short</span>
              <span className="text-xs text-muted">Script, voix, avatar Kling, montage classique</span>
            </span>
            {kind === "short" && <Check className="size-4 shrink-0" aria-hidden />}
          </label>
          <label className={choiceClass}>
            <input type="radio" name="project-kind" checked={kind === "montage"} onChange={() => setKind("montage")} className="sr-only" />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="font-medium">Montage</span>
              <span className="text-xs text-muted">Timeline, médias existants, sans génération</span>
            </span>
            {kind === "montage" && <Check className="size-4 shrink-0" aria-hidden />}
          </label>
        </div>
      </fieldset>
      <div className="flex flex-col gap-2">
        <label htmlFor="field-topic" className="text-sm font-medium">
          Sujet
        </label>
        <input
          id="field-topic"
          value={topic}
          onChange={(event) => {
            setTopic(event.target.value);
            clearError("topic");
          }}
          maxLength={LIMITS.topicMax}
          placeholder="Ex. : 3 erreurs à éviter quand on lance son site"
          aria-invalid={Boolean(errors.topic)}
          aria-describedby={errors.topic ? "topic-error" : undefined}
          className={inputClass}
        />
        <FieldError id="topic-error" message={errors.topic} />
      </div>

      <NotesField
        value={notes}
        onChange={(value) => {
          setNotes(value);
          clearError("notes");
        }}
        error={errors.notes}
      />

      {kind === "short" ? (
      <ToneField
        value={tone}
        onChange={(value) => {
          setTone(value);
          clearError("tone");
        }}
        error={errors.tone}
      />
      ) : (
        <p className="text-sm text-muted">Le format de composition (16:9 compris) se choisit dans l&apos;éditeur. Aucun script, voix ni avatar n&apos;est généré.</p>
      )}

      {kind === "short" ? (
      <DurationField
        value={duration}
        onChange={(value) => {
          setDuration(value);
          clearError("duration");
        }}
        error={errors.duration}
      />
      ) : null}

      {kind === "short" ? (
      <fieldset id="field-formats" className="flex scroll-mt-24 flex-col gap-3">
        <legend className="mb-3 text-sm font-medium">Formats</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {VIDEO_FORMATS.map((format) => {
            const checked = formats.includes(format);
            return (
              <label key={format} className={choiceClass}>
                <input type="checkbox" checked={checked} onChange={() => toggleFormat(format)} className="sr-only" />
                <span className="flex h-8 w-7 shrink-0 items-center justify-center" aria-hidden>
                  <span
                    className={`h-6 rounded-sm border ${checked ? "border-accent" : "border-line-strong"}`}
                    style={{ width: FORMAT_PREVIEW[format].width }}
                  />
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="font-medium">{format}</span>
                  <span className="truncate text-xs text-muted">{FORMAT_PREVIEW[format].label}</span>
                </span>
                {checked && <Check className="size-4 shrink-0" aria-hidden />}
              </label>
            );
          })}
        </div>
        <FieldError id="formats-error" message={errors.formats} />
      </fieldset>
      ) : null}

      <div className="flex flex-col-reverse gap-2 border-t border-line pt-6 sm:flex-row sm:justify-end">
        <button type="button" onClick={() => router.back()} className={buttonSecondary} disabled={busy}>
          Annuler
        </button>
        <button type="submit" disabled={busy} className={buttonPrimary}>
          {busy && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
          Créer le projet
        </button>
      </div>
    </form>
  );
}
