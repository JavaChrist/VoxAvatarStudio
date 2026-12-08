"use client";

import { useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { LoaderCircle } from "lucide-react";
import { COMPOSITION_CHOICES, compositionLabel, parseMontageCreate, type MontageDraft } from "@/features/montage/edit";
import { LIMITS } from "@/features/projects/schema";
import { FieldError } from "@/features/projects/SettingsFields";
import { buttonPrimary, buttonSecondary } from "@/ui/buttons";
import { inputClass } from "@/ui/fields";
import { Select } from "@/ui/Select";
import { useModal } from "@/ui/modal/ModalProvider";

type Errors = Record<string, string>;

export function NewMontageForm() {
  const router = useRouter();
  const modal = useModal();
  const params = useSearchParams();
  const folderId = params.get("dossier");
  const folderName = params.get("nom");
  const [topic, setTopic] = useState("");
  const [compositionFormat, setCompositionFormat] = useState<MontageDraft["compositionFormat"]>("16:9");
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const local = parseMontageCreate({ topic, compositionFormat, kind: "montage" });
    if (!local.ok) {
      setErrors(local.errors);
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      const payload = { topic: local.topic, notes: local.notes, kind: "montage", compositionFormat: local.compositionFormat };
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
        setErrors(data.fields);
        return;
      }
      if (!response.ok || !data?.project?.id) throw new Error("create_failed");
      router.push(`/projets/${data.project.id}`);
      router.refresh();
    } catch {
      setBusy(false);
      await modal.error({ title: "Création impossible", body: "Le montage n'a pas pu être enregistré. Réessaie dans un instant." });
    }
  };

  return (
    <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-8">
      {folderId ? (
        <p className="text-sm text-muted">Ce montage sera créé dans {folderName ? `« ${folderName} »` : "le dossier ouvert"}.</p>
      ) : null}
      <div className="flex flex-col gap-2">
        <label htmlFor="field-topic" className="text-sm font-medium">
          Titre du montage
        </label>
        <input
          id="field-topic"
          value={topic}
          onChange={(event) => {
            setTopic(event.target.value);
            setErrors((current) => {
              const next = { ...current };
              delete next.topic;
              return next;
            });
          }}
          maxLength={LIMITS.topicMax}
          placeholder="Ex. : Démo RideCloud 16:9"
          aria-invalid={Boolean(errors.topic)}
          aria-describedby={errors.topic ? "topic-error" : undefined}
          className={inputClass}
        />
        <FieldError id="topic-error" message={errors.topic} />
      </div>
      <div className="flex flex-col gap-2">
        <label htmlFor="field-format" className="text-sm font-medium">
          Format vidéo
        </label>
        <Select
          id="field-format"
          aria-label="Format vidéo"
          value={compositionFormat}
          onChange={(event) => setCompositionFormat(event.target.value as MontageDraft["compositionFormat"])}
        >
          {COMPOSITION_CHOICES.map((format) => (
            <option key={format} value={format}>
              {compositionLabel(format)}
            </option>
          ))}
        </Select>
        <FieldError id="format-error" message={errors.compositionFormat} />
      </div>
      <div className="flex flex-col-reverse gap-2 border-t border-line pt-6 sm:flex-row sm:justify-end">
        <button type="button" onClick={() => router.back()} className={buttonSecondary} disabled={busy}>
          Annuler
        </button>
        <button type="submit" disabled={busy} className={buttonPrimary}>
          {busy && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
          Créer le montage
        </button>
      </div>
    </form>
  );
}
