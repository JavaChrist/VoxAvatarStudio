"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, ChevronLeft, ChevronRight, LoaderCircle, Plus, Save, Type } from "lucide-react";
import type { MediaLibraryItem, MediaLibraryResponse, ResolveItemResult, ResolveStatus } from "@/features/projects/media";
import type { Project } from "@/features/projects/schema";
import {
  BACKGROUND_TRANSITIONS,
  COMPOSITION_SIZE,
  TIMELINE_FPS,
  backgroundAtFrame,
  framesOf,
  timelineShowsCaptions,
  type BackgroundCue,
  type TimelineClip,
  type TimelineSpeaker,
} from "@/features/projects/timeline";
import { diagnoseResolve, diagnoseVoiceStale } from "@/features/montage/diagnostics";
import { MontageLibraryPanel } from "@/features/montage/MontageLibraryPanel";
import {
  COMPOSITION_CHOICES,
  PIXELS_PER_SECOND,
  applyClip,
  backgroundCuesPastEnd,
  clampBackgroundTrack,
  clipFromLibraryItem,
  clipStarts,
  clipTypeForItem,
  compositionLabel,
  draftFromProject,
  draftToPayload,
  emptySaveLosses,
  moveClip,
  placeBackgroundCue,
  readDraft,
  removeClip,
  setClipDuration,
  setClipTrim,
  soundtrackOf,
  titleClip,
  totalSeconds,
  updateClip,
  type MontageDraft,
} from "@/features/montage/edit";
import { buttonPrimary, buttonSecondary } from "@/ui/buttons";
import { inputClass } from "@/ui/fields";
import { Select } from "@/ui/Select";
import { useModal } from "@/ui/modal/ModalProvider";
import { DeleteProjectButton } from "@/features/projects/DeleteProjectButton";

type SaveState = "saved" | "dirty" | "saving" | "error";

function clock(seconds: number) {
  const total = Math.max(0, seconds);
  const m = Math.floor(total / 60);
  const s = total - m * 60;
  return `${String(m).padStart(2, "0")}:${s.toFixed(2).padStart(5, "0")}`;
}

function clipLabel(clip: TimelineClip) {
  if (clip.type === "title") return clip.title ?? "Titre";
  if (clip.type === "signature") return "Signature";
  if (clip.type === "audio") return "Démo audio";
  if (clip.type === "image") return "Image";
  return "Vidéo";
}

async function resolveMedia(body: unknown): Promise<{
  results: ResolveItemResult[];
  soundtrack?: ResolveItemResult;
  backgrounds?: ResolveItemResult[];
} | null> {
  const response = await fetch("/api/media/resolve", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) return null;
  return (await response.json()) as { results: ResolveItemResult[]; soundtrack?: ResolveItemResult; backgrounds?: ResolveItemResult[] };
}

export function TimelineEditor({ project }: { project: Project }) {
  const modal = useModal();
  const [draft, setDraft] = useState<MontageDraft>(() => draftFromProject(project.timeline));
  const [updatedAt, setUpdatedAt] = useState(project.updatedAt);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedCueId, setSelectedCueId] = useState<string | null>(null);
  const [playhead, setPlayhead] = useState(0);
  const [library, setLibrary] = useState<MediaLibraryResponse | null>(null);
  const [preview, setPreview] = useState<{ url?: string; kind?: "video" | "image" | "audio"; backgroundUrl?: string; error?: string }>({});
  const [mediaNotes, setMediaNotes] = useState<string[]>([]);

  const selected = draft.clips.find((clip) => clip.id === selectedId) ?? null;
  const selectedCue = (draft.backgroundTrack ?? []).find((cue) => cue.id === selectedCueId) ?? null;
  const duration = totalSeconds(draft.clips);
  const read = readDraft(draft);
  const pastBackgrounds = backgroundCuesPastEnd(draft);
  const captionsOn = timelineShowsCaptions({ showCaptions: draft.showCaptions }, project.showCaptions);
  const size = COMPOSITION_SIZE[draft.compositionFormat];
  const playFrame = framesOf(playhead);
  const liveBackground = read.status === "valid" ? backgroundAtFrame(read.timeline, playFrame) : null;

  const markDirty = useCallback((next: MontageDraft) => {
    setDraft(next);
    setSaveState("dirty");
  }, []);

  useEffect(() => {
    const onLeave = (event: BeforeUnloadEvent) => {
      if (saveState === "dirty") event.preventDefault();
    };
    window.addEventListener("beforeunload", onLeave);
    return () => window.removeEventListener("beforeunload", onLeave);
  }, [saveState]);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/media?projectId=${project.id}`)
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (!cancelled && data?.items) setLibrary(data as MediaLibraryResponse);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [project.id]);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      const notes: string[] = [];
      const items: unknown[] = [];
      if (selected?.media) items.push({ clipType: selected.type, media: selected.media, backgroundId: selected.backgroundId });
      else if (selected?.type === "signature" && selected.signatureId) items.push({ clipType: "signature", signatureId: selected.signatureId });
      else items.push({ clipType: "title" });
      const backgrounds = liveBackground ? [{ backgroundId: liveBackground.backgroundId }] : undefined;
      const soundtrack = draft.soundtrack ? { musicId: draft.soundtrack.musicId } : undefined;
      const resolved = await resolveMedia({ wantUrl: true, items, ...(soundtrack ? { soundtrack } : {}), ...(backgrounds ? { backgrounds } : {}) });
      if (cancelled) return;
      if (!resolved) {
        setPreview({ error: "Aperçu indisponible" });
        return;
      }
      const first = resolved.results[0];
      if (first) {
        const diag = diagnoseResolve(first.status as ResolveStatus);
        if (diag) notes.push(`${diag.title} : ${diag.body}`);
        const stale = diagnoseVoiceStale(first.voiceStale);
        if (stale) notes.push(stale);
      }
      const bg = resolved.backgrounds?.[0];
      if (bg) {
        const diag = diagnoseResolve(bg.status);
        if (diag) notes.push(`Fond — ${diag.title}`);
      }
      setMediaNotes(notes);
      const url = first?.url;
      const kind = selected?.type === "video" ? "video" : selected?.type === "image" ? "image" : selected?.type === "audio" ? "audio" : undefined;
      setPreview({ url, kind, backgroundUrl: bg?.url });
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [selected, draft.soundtrack, liveBackground, playhead]);

  const addFromLibrary = async (item: MediaLibraryItem) => {
    const role = clipTypeForItem(item);
    if (!role) {
      await modal.error({ title: "Média incompatible", body: "Ce fichier ne peut pas être posé sur la Timeline." });
      return;
    }
    let generation: string | undefined;
    if (item.media && item.versionable) {
      const resolved = await resolveMedia({ wantUrl: false, items: [{ clipType: role === "video" || role === "image" || role === "audio" ? role : "video", media: item.media }] });
      const row = resolved?.results[0];
      if (row?.status === "media_replaced") {
        const accept = await modal.confirm({
          title: "Média remplacé",
          body: "Une nouvelle version est disponible. L'empreinte actuelle n'est pas écrasée toute seule.",
          confirmLabel: "Utiliser la nouvelle version",
          cancelLabel: "Annuler",
        });
        if (!accept || !row.generation) return;
        generation = row.generation;
      } else if (row && row.status !== "ok") {
        const diag = diagnoseResolve(row.status);
        await modal.error({ title: diag?.title ?? "Média indisponible", body: diag?.body ?? "Ce média n'a pas pu être résolu." });
        return;
      } else if (row?.generation) {
        generation = row.generation;
      }
    }
    const insert = clipFromLibraryItem(item, generation);
    if (insert.action === "incompatible") {
      await modal.error({ title: "Média incompatible", body: "Ce fichier ne correspond à aucun type de clip." });
      return;
    }
    if (insert.action === "soundtrack") {
      markDirty({ ...draft, soundtrack: soundtrackOf(insert.musicId, draft.soundtrack?.volume ?? soundtrackOf(insert.musicId).volume) });
      return;
    }
    if (insert.action === "background") {
      const start = Math.min(playhead, Math.max(0, duration - 1));
      const span = Math.min(3, Math.max(1, duration - start || 1));
      const placed = placeBackgroundCue(draft, insert.backgroundId, start, span, { type: "cut" });
      if (!placed.ok) {
        await modal.error({ title: "Fond refusé", body: placed.error === "timeline_empty" ? "Ajoute d'abord une séquence. La piste de fonds ne peut pas allonger le montage." : placed.error });
        return;
      }
      markDirty(placed.draft);
      setSelectedCueId(placed.draft.backgroundTrack?.at(-1)?.id ?? null);
      return;
    }
    const next = applyClip(draft.clips, insert.clip);
    if (!next) {
      await modal.error({ title: "Limite atteinte", body: "30 clips ou 180 secondes au plus. Le fichier source n'est pas modifié." });
      return;
    }
    markDirty({ ...draft, clips: next });
    setSelectedId(insert.clip.id);
  };

  const save = async () => {
    const structural = readDraft(draft);
    if (structural.status === "invalid") {
      await modal.error({ title: "Timeline invalide", body: structural.issues.join(" ") });
      return;
    }
    const losses = emptySaveLosses(draft);
    if (losses.length > 0) {
      const ok = await modal.confirm({
        title: "Enregistrer un brouillon vide ?",
        body: `Sans clip, la Timeline est retirée du document. Cela perd ${losses.join(", ")}. Le projet reste un Montage. Ces réglages restent à l'écran tant que tu n'enregistres pas.`,
        confirmLabel: "Enregistrer le brouillon vide",
        cancelLabel: "Annuler",
      });
      if (!ok) return;
    }
    setSaveState("saving");
    try {
      const response = await fetch(`/api/projects/${project.id}/timeline`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedUpdatedAt: updatedAt, timeline: draftToPayload(draft) }),
      });
      const data = await response.json().catch(() => null);
      if (response.status === 409) {
        setSaveState("dirty");
        await modal.error({
          title: "Enregistrement refusé",
          body: "Le projet a été modifié ailleurs. Tes modifications restent à l'écran. Elles n'ont pas été écrasées. Recharge seulement si tu acceptes de les perdre, ou recopie-les avant.",
        });
        return;
      }
      if (response.status === 400 && data?.error === "invalid_ref") {
        setSaveState("dirty");
        await modal.error({
          title: "Référence refusée",
          body: "Une nouvelle ressource n'est pas autorisée pour ce compte. Les médias déjà enregistrés, même indisponibles, n'ont pas été effacés.",
        });
        return;
      }
      if (!response.ok || !data?.project) {
        setSaveState("error");
        await modal.error({ title: "Enregistrement impossible", body: "La Timeline n'a pas été enregistrée." });
        return;
      }
      setUpdatedAt(data.project.updatedAt);
      setSaveState("saved");
    } catch {
      setSaveState("error");
      await modal.error({ title: "Enregistrement impossible", body: "La Timeline n'a pas été enregistrée." });
    }
  };

  const leave = async () => {
    if (saveState !== "dirty") return true;
    return modal.confirm({
      title: "Quitter sans enregistrer ?",
      body: "Les modifications de la Timeline seront perdues.",
      confirmLabel: "Quitter",
      cancelLabel: "Rester",
    });
  };

  const changeDuration = (clip: TimelineClip, value: number) => {
    const nextClip = setClipDuration(clip, value);
    if (!nextClip) return;
    const next = updateClip(draft.clips, clip.id, nextClip);
    if (!next) {
      void modal.error({ title: "Durée refusée", body: "La Timeline dépasserait 180 secondes ou deviendrait invalide." });
      return;
    }
    markDirty({ ...draft, clips: next });
  };

  const changeTrim = (clip: TimelineClip, start: number, end: number) => {
    const nextClip = setClipTrim(clip, start, end);
    if (!nextClip) return;
    const next = updateClip(draft.clips, clip.id, nextClip);
    if (!next) {
      void modal.error({ title: "Extrait refusé", body: "Les bornes doivent couvrir la durée du clip, sans copier le fichier." });
      return;
    }
    markDirty({ ...draft, clips: next });
  };

  const width = Math.max(duration * PIXELS_PER_SECOND, 320);
  const saveLabel = saveState === "saving" ? "Enregistrement…" : saveState === "dirty" ? "Non enregistré" : saveState === "error" ? "Erreur d'enregistrement" : "Enregistré";

  const tracks = useMemo(() => clipStarts(draft.clips), [draft.clips]);

  return (
    <div className="relative left-1/2 w-screen max-w-[100vw] -translate-x-1/2 px-3 sm:px-4">
      <header className="flex flex-col gap-3 border-b border-line py-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-sm text-muted hover:text-ink"
            onClick={async (event) => {
              if (!(await leave())) event.preventDefault();
            }}
          >
            <ArrowLeft className="size-4" aria-hidden />
            Projets
          </Link>
          <h1 className="min-w-0 truncate text-xl font-normal tracking-[-0.03em]">{project.topic}</h1>
          <Select
            className="w-56"
            aria-label="Format de composition"
            value={draft.compositionFormat}
            onChange={(event) => markDirty({ ...draft, compositionFormat: event.target.value as MontageDraft["compositionFormat"] })}
          >
            {COMPOSITION_CHOICES.map((format) => (
              <option key={format} value={format}>
                {compositionLabel(format)}
              </option>
            ))}
          </Select>
          <p className="text-xs text-muted" aria-live="polite">
            {saveLabel} · {clock(duration)} · 30 im/s
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={buttonPrimary} disabled={saveState === "saving"} onClick={() => void save()}>
            {saveState === "saving" ? <LoaderCircle className="size-4 animate-spin" aria-hidden /> : <Save className="size-4" aria-hidden />}
            Enregistrer
          </button>
          <button type="button" className={buttonSecondary} disabled title="Le rendu et l'export arrivent dans les lots suivants">
            Rendu indisponible
          </button>
          <DeleteProjectButton projectId={project.id} topic={project.topic} hasScript={false} hasVoice={false} />
        </div>
      </header>

      <div className="grid min-h-[calc(100dvh-11rem)] grid-cols-1 gap-0 lg:grid-cols-[18rem_minmax(0,1fr)_20rem]">
        <MontageLibraryPanel items={library?.items ?? []} truncated={library?.truncated === true} currentProjectId={project.id} onAdd={(item) => void addFromLibrary(item)} />

        <section className="flex min-w-0 flex-col gap-3 p-3">
          <p className="text-xs text-muted">Aperçu du clip et du fond à la tête de lecture — pas la composition finale, ni le mixage.</p>
          <div className="flex min-h-56 items-center justify-center rounded-lg border border-line bg-surface p-3">
            <div className="relative max-h-[min(28rem,50vh)] max-w-full bg-black" style={{ aspectRatio: `${size.width} / ${size.height}`, width: "min(100%, 42rem)" }}>
              {preview.backgroundUrl ? (
                // URL signée éphémère : pas d'optimisation Next.
                // eslint-disable-next-line @next/next/no-img-element
                <img src={preview.backgroundUrl} alt="" className="absolute inset-0 h-full w-full object-cover" />
              ) : null}
              {preview.kind === "video" && preview.url ? (
                <video src={preview.url} className="absolute inset-0 h-full w-full object-contain" controls playsInline />
              ) : preview.kind === "image" && preview.url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={preview.url} alt="" className="absolute inset-0 h-full w-full object-contain" />
              ) : selected?.type === "title" ? (
                <p className="absolute inset-0 grid place-items-center px-6 text-center text-2xl">{selected.title}</p>
              ) : selected?.type === "signature" ? (
                <p className="absolute inset-0 grid place-items-center text-sm text-muted">Signature — aperçu composition dans un prochain lot</p>
              ) : (
                <p className="absolute inset-0 grid place-items-center text-sm text-muted">Sélectionne un clip pour l&apos;aperçu</p>
              )}
              {captionsOn && selected?.cues?.[0] ? (
                <p className="absolute inset-x-4 bottom-4 rounded bg-black/70 px-2 py-1 text-center text-sm">{selected.cues.find((cue) => playhead >= cue.start && playhead < cue.end)?.text ?? selected.cues[0].text}</p>
              ) : null}
            </div>
          </div>
          {preview.kind === "audio" && preview.url ? <audio src={preview.url} controls className="w-full" /> : null}
          {draft.soundtrack ? <p className="text-xs text-muted">Musique globale posée — le mixage final n&apos;est pas encore calculé.</p> : null}
          {liveBackground ? (
            <p className="text-xs text-muted">
              Fond à {clock(playhead)} : {liveBackground.backgroundId} ({liveBackground.source === "track" ? "piste indépendante" : "repli du clip"})
            </p>
          ) : (
            <p className="text-xs text-quiet">Aucun fond à cette position.</p>
          )}
          {mediaNotes.length > 0 ? (
            <ul className="rounded-lg border border-line px-3 py-2 text-xs text-accent">
              {mediaNotes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          ) : null}
        </section>

        <Inspector
          draft={draft}
          selected={selected}
          selectedCue={selectedCue}
          captionsOn={captionsOn}
          projectCaptions={project.showCaptions}
          onDraft={markDirty}
          onDuration={changeDuration}
          onTrim={changeTrim}
        />
      </div>

      {read.status === "invalid" ? (
        <div className="mt-2 rounded-lg border border-danger/40 bg-surface px-3 py-2 text-sm text-danger">
          <p className="font-medium">La Timeline n&apos;est pas enregistrable tant que ces points restent.</p>
          <ul className="mt-1 list-disc pl-5 text-xs">
            {read.issues.map((issue) => (
              <li key={issue}>{issue}</li>
            ))}
          </ul>
          {pastBackgrounds.length > 0 ? (
            <button type="button" className={`${buttonSecondary} mt-2`} onClick={() => markDirty(clampBackgroundTrack(draft))}>
              Recadrer les fonds hors durée
            </button>
          ) : null}
        </div>
      ) : null}

      <section className="mt-3 overflow-x-auto rounded-lg border border-line bg-surface">
        <div className="flex items-center justify-between gap-2 px-3 py-2">
          <p className="text-xs font-medium text-muted">Séquences (une piste) · {clock(playhead)}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={buttonSecondary} onClick={() => { const clip = titleClip("Titre"); const next = applyClip(draft.clips, clip); if (next) { markDirty({ ...draft, clips: next }); setSelectedId(clip.id); } }}>
              <Type className="size-4" aria-hidden />
              Titre
            </button>
            <button type="button" className={buttonSecondary} disabled={!selected} onClick={() => {
              if (!selected) return;
              const index = draft.clips.findIndex((clip) => clip.id === selected.id);
              markDirty({ ...draft, clips: moveClip(draft.clips, index, Math.max(0, index - 1)) });
            }}>
              <ChevronLeft className="size-4" aria-hidden />
              Avant
            </button>
            <button type="button" className={buttonSecondary} disabled={!selected} onClick={() => {
              if (!selected) return;
              const index = draft.clips.findIndex((clip) => clip.id === selected.id);
              markDirty({ ...draft, clips: moveClip(draft.clips, index, Math.min(draft.clips.length - 1, index + 1)) });
            }}>
              <ChevronRight className="size-4" aria-hidden />
              Après
            </button>
            <button
              type="button"
              className={buttonSecondary}
              disabled={!selected}
              onClick={() => {
                if (!selected) return;
                const clips = removeClip(draft.clips, selected.id);
                markDirty({ ...draft, clips });
                setSelectedId(null);
              }}
            >
              Retirer le clip
            </button>
          </div>
        </div>
        <div className="relative min-h-40 px-3 pb-3" style={{ minWidth: width + 24 }}>
          <input
            type="range"
            min={0}
            max={Math.max(duration, 0.01)}
            step={1 / TIMELINE_FPS}
            value={Math.min(playhead, duration)}
            aria-label="Tête de lecture"
            className="w-full"
            onChange={(event) => setPlayhead(Number(event.target.value))}
          />
          <p className="mb-1 text-[11px] text-quiet">Piste séquences — pas un montage multipiste libre</p>
          <div className="relative h-12 rounded bg-black" style={{ width }}>
            {tracks.map(({ clip, start }) => (
              <button
                key={clip.id}
                type="button"
                draggable
                onDragStart={(event) => event.dataTransfer.setData("text/clip-id", clip.id)}
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault();
                  const fromId = event.dataTransfer.getData("text/clip-id");
                  const from = draft.clips.findIndex((row) => row.id === fromId);
                  const to = draft.clips.findIndex((row) => row.id === clip.id);
                  if (from >= 0 && to >= 0) markDirty({ ...draft, clips: moveClip(draft.clips, from, to) });
                }}
                onClick={() => { setSelectedId(clip.id); setSelectedCueId(null); setPlayhead(start); }}
                className={`absolute top-1 h-10 overflow-hidden rounded px-2 text-left text-xs ${selectedId === clip.id ? "bg-accent text-black" : "bg-hover text-ink"}`}
                style={{ left: start * PIXELS_PER_SECOND, width: Math.max(clip.durationSeconds * PIXELS_PER_SECOND, 8) }}
              >
                {clipLabel(clip)}
              </button>
            ))}
          </div>
          <p className="mt-2 mb-1 text-[11px] text-quiet">Piste de fonds indépendante</p>
          <div className="relative h-10 rounded bg-black" style={{ width }}>
            {(draft.backgroundTrack ?? []).map((cue) => (
              <button
                key={cue.id}
                type="button"
                onClick={() => { setSelectedCueId(cue.id); setSelectedId(null); setPlayhead(cue.start); }}
                className={`absolute top-1 h-8 overflow-hidden rounded px-2 text-left text-[11px] ${selectedCueId === cue.id ? "bg-ready text-black" : "bg-env/70 text-ink"}`}
                style={{ left: cue.start * PIXELS_PER_SECOND, width: Math.max(cue.durationSeconds * PIXELS_PER_SECOND, 8) }}
              >
                {cue.backgroundId} · {cue.transition?.type === "fade" ? "fondu" : "coupe"}
              </button>
            ))}
          </div>
          {draft.clips.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted">
              <Plus className="mr-1 inline size-4" aria-hidden />
              Ajoute une vidéo, une image, un titre ou une signature depuis la bibliothèque.
            </p>
          ) : null}
        </div>
      </section>
    </div>
  );
}

function Inspector({
  draft,
  selected,
  selectedCue,
  captionsOn,
  projectCaptions,
  onDraft,
  onDuration,
  onTrim,
}: {
  draft: MontageDraft;
  selected: TimelineClip | null;
  selectedCue: BackgroundCue | null;
  captionsOn: boolean;
  projectCaptions: boolean;
  onDraft: (draft: MontageDraft) => void;
  onDuration: (clip: TimelineClip, value: number) => void;
  onTrim: (clip: TimelineClip, start: number, end: number) => void;
}) {
  return (
    <aside className="flex min-h-0 flex-col gap-4 overflow-y-auto border-t border-line p-3 lg:border-t-0 lg:border-l">
      <p className="text-xs font-medium tracking-wide text-muted uppercase">Propriétés</p>
      <label className="flex items-center justify-between gap-3 text-sm">
        <span>Sous-titres</span>
        <Select
          className="w-40"
          aria-label="Sous-titres"
          value={draft.showCaptions === false ? "off" : draft.showCaptions === true ? "on" : "inherit"}
          onChange={(event) => {
            const value = event.target.value;
            const next = { ...draft };
            if (value === "inherit") delete next.showCaptions;
            else next.showCaptions = value === "on";
            onDraft(next);
          }}
        >
          <option value="on">Activés</option>
          <option value="off">Désactivés</option>
          <option value="inherit">Comme le projet ({projectCaptions ? "activés" : "désactivés"})</option>
        </Select>
      </label>
      <p className="text-xs text-quiet">État actuel : {captionsOn ? "activés" : "désactivés"}. Les cues restent enregistrés. Les sous-titres déjà incrustés dans une vidéo source ne peuvent pas être retirés.</p>

      <div className="flex flex-col gap-2">
        <p className="text-sm font-medium">Musique globale</p>
        {draft.soundtrack ? (
          <>
            <p className="text-xs text-muted">{draft.soundtrack.musicId}</p>
            <label className="text-xs text-muted">
              Volume {draft.soundtrack.volume} %
              <input
                type="range"
                min={0}
                max={100}
                value={draft.soundtrack.volume}
                className="mt-1 w-full"
                onChange={(event) => onDraft({ ...draft, soundtrack: { ...draft.soundtrack!, volume: Number(event.target.value) } })}
              />
            </label>
            <button type="button" className={buttonSecondary} onClick={() => onDraft({ ...draft, soundtrack: undefined })}>
              Retirer la musique
            </button>
          </>
        ) : (
          <p className="text-xs text-quiet">Aucune. Ajoute une musique depuis la bibliothèque. Elle n&apos;allonge pas la Timeline.</p>
        )}
      </div>

      {selectedCue ? (
        <CueFields draft={draft} cue={selectedCue} onDraft={onDraft} />
      ) : selected ? (
        <ClipFields clip={selected} onDuration={onDuration} onTrim={onTrim} onClip={(clip) => {
          const clips = updateClip(draft.clips, clip.id, clip);
          if (clips) onDraft({ ...draft, clips });
        }} />
      ) : (
        <p className="text-sm text-muted">Sélectionne un clip ou un intervalle de fond.</p>
      )}
    </aside>
  );
}

function CueFields({ draft, cue, onDraft }: { draft: MontageDraft; cue: BackgroundCue; onDraft: (draft: MontageDraft) => void }) {
  const patch = (next: BackgroundCue) => {
    onDraft({ ...draft, backgroundTrack: (draft.backgroundTrack ?? []).map((row) => (row.id === cue.id ? next : row)) });
  };
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm font-medium">Fond de piste</p>
      <label className="text-xs text-muted">
        Début (s)
        <input type="number" min={0} step={1 / TIMELINE_FPS} value={cue.start} className={`${inputClass} mt-1`} onChange={(event) => patch({ ...cue, start: Number(event.target.value) })} />
      </label>
      <label className="text-xs text-muted">
        Durée (s)
        <input type="number" min={1 / TIMELINE_FPS} step={1 / TIMELINE_FPS} value={cue.durationSeconds} className={`${inputClass} mt-1`} onChange={(event) => patch({ ...cue, durationSeconds: Number(event.target.value) })} />
      </label>
      <label className="text-xs text-muted">
        Transition
        <Select
          className="mt-1"
          value={cue.transition?.type ?? "cut"}
          onChange={(event) => {
            const type = event.target.value as (typeof BACKGROUND_TRANSITIONS)[number];
            patch({ ...cue, transition: type === "fade" ? { type: "fade", durationSeconds: 0.3 } : { type: "cut" } });
          }}
        >
          <option value="cut">Directe</option>
          <option value="fade">Fondu</option>
        </Select>
      </label>
      {cue.transition?.type === "fade" ? (
        <label className="text-xs text-muted">
          Durée du fondu (s)
          <input
            type="number"
            min={1 / TIMELINE_FPS}
            step={1 / TIMELINE_FPS}
            value={cue.transition.durationSeconds ?? 0.3}
            className={`${inputClass} mt-1`}
            onChange={(event) => patch({ ...cue, transition: { type: "fade", durationSeconds: Number(event.target.value) } })}
          />
        </label>
      ) : null}
      <p className="text-xs text-quiet">Le fond de piste prime sur le fond du clip. Ceci ne découpe pas la vidéo et ne prétend pas remplacer un fond déjà incrusté dans un fichier opaque.</p>
      <button
        type="button"
        className={buttonSecondary}
        onClick={() => {
          const track = (draft.backgroundTrack ?? []).filter((row) => row.id !== cue.id);
          onDraft({ ...draft, backgroundTrack: track.length ? track : undefined });
        }}
      >
        Supprimer l&apos;intervalle
      </button>
    </div>
  );
}

function ClipFields({
  clip,
  onDuration,
  onTrim,
  onClip,
}: {
  clip: TimelineClip;
  onDuration: (clip: TimelineClip, value: number) => void;
  onTrim: (clip: TimelineClip, start: number, end: number) => void;
  onClip: (clip: TimelineClip) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm font-medium">{clipLabel(clip)}</p>
      <p className="text-[11px] text-quiet">Position {clock(0)} · durée {clock(clip.durationSeconds)}</p>
      <label className="text-xs text-muted">
        Durée (s)
        <input type="number" min={1 / TIMELINE_FPS} step={1 / TIMELINE_FPS} value={clip.durationSeconds} className={`${inputClass} mt-1`} onChange={(event) => onDuration(clip, Number(event.target.value))} />
      </label>
      {clip.type === "video" || clip.type === "audio" ? (
        <div className="grid grid-cols-2 gap-2">
          <label className="text-xs text-muted">
            Début extrait
            <input type="number" min={0} step={1 / TIMELINE_FPS} value={clip.trim?.start ?? 0} className={`${inputClass} mt-1`} onChange={(event) => onTrim(clip, Number(event.target.value), clip.trim?.end ?? clip.durationSeconds + Number(event.target.value))} />
          </label>
          <label className="text-xs text-muted">
            Fin extrait
            <input type="number" min={0} step={1 / TIMELINE_FPS} value={clip.trim?.end ?? clip.durationSeconds} className={`${inputClass} mt-1`} onChange={(event) => onTrim(clip, clip.trim?.start ?? 0, Number(event.target.value))} />
          </label>
        </div>
      ) : null}
      {clip.type === "title" ? (
        <label className="text-xs text-muted">
          Texte
          <input value={clip.title ?? ""} maxLength={200} className={`${inputClass} mt-1`} onChange={(event) => onClip({ ...clip, title: event.target.value })} />
        </label>
      ) : null}
      {clip.type === "signature" ? <p className="text-xs text-quiet">Signature {clip.signatureId}. Les signatures textuelles sans logo restent valides.</p> : null}
      {clip.type === "audio" ? <AudioFields clip={clip} onClip={onClip} /> : null}
      {clip.media ? <p className="break-all text-[11px] text-quiet">{clip.media.storagePath}{clip.media.generation ? ` · v${clip.media.generation}` : ""}</p> : null}
    </div>
  );
}

function AudioFields({ clip, onClip }: { clip: TimelineClip; onClip: (clip: TimelineClip) => void }) {
  const speakers = clip.speakers ?? [];
  const cues = clip.cues ?? [];
  const addSpeaker = () => {
    const id = `s${speakers.length + 1}`;
    onClip({ ...clip, speakers: [...speakers, { id, name: "Interlocuteur", color: "#ff7a1a" }] });
  };
  const patchSpeaker = (id: string, patch: Partial<TimelineSpeaker>) => {
    onClip({ ...clip, speakers: speakers.map((row) => (row.id === id ? { ...row, ...patch } : row)) });
  };
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-line p-2">
      <p className="text-xs font-medium">Démonstration audio</p>
      <p className="text-[11px] text-quiet">Pas de génération vocale. L&apos;animation sonore définitive arrive au lot suivant.</p>
      <label className="flex items-center gap-2 text-xs">
        <input type="checkbox" checked={clip.waveform === true} onChange={(event) => onClip({ ...clip, waveform: event.target.checked })} />
        Animation sonore (forme d&apos;onde prévue par le modèle)
      </label>
      {speakers.map((speaker) => (
        <div key={speaker.id} className="grid grid-cols-[1fr_auto] gap-2">
          <input value={speaker.name} maxLength={40} className={inputClass} aria-label="Nom de l'interlocuteur" onChange={(event) => patchSpeaker(speaker.id, { name: event.target.value })} />
          <input type="color" value={speaker.color} aria-label="Couleur" onChange={(event) => patchSpeaker(speaker.id, { color: event.target.value })} />
        </div>
      ))}
      <button type="button" className={buttonSecondary} onClick={addSpeaker}>
        Interlocuteur
      </button>
      {cues.map((cue, index) => (
        <div key={`${cue.start}-${index}`} className="flex flex-col gap-1">
          <textarea
            value={cue.text}
            maxLength={500}
            className={`${inputClass} min-h-16 py-2`}
            aria-label="Réplique"
            onChange={(event) => {
              const next = cues.map((row, rowIndex) => (rowIndex === index ? { ...row, text: event.target.value } : row));
              onClip({ ...clip, cues: next });
            }}
          />
          <Select
            value={cue.speakerId}
            aria-label="Locuteur"
            onChange={(event) => {
              const next = cues.map((row, rowIndex) => (rowIndex === index ? { ...row, speakerId: event.target.value } : row));
              onClip({ ...clip, cues: next });
            }}
          >
            {speakers.map((speaker) => (
              <option key={speaker.id} value={speaker.id}>
                {speaker.name}
              </option>
            ))}
          </Select>
        </div>
      ))}
      <button
        type="button"
        className={buttonSecondary}
        disabled={speakers.length === 0}
        onClick={() => onClip({ ...clip, cues: [...cues, { start: 0, end: Math.min(clip.durationSeconds, 1), text: "Réplique", speakerId: speakers[0]!.id }] })}
      >
        Réplique
      </button>
    </div>
  );
}
