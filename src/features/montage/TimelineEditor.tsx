"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, LoaderCircle, MoreHorizontal, Save } from "lucide-react";
import type { MediaLibraryItem, MediaLibraryResponse, ResolveItemResult, ResolveStatus } from "@/features/projects/media";
import type { Project } from "@/features/projects/schema";
import { COMPOSITION_SIZE, backgroundAtFrame, framesOf, timelineShowsCaptions, type TimelineItem, type TrackId } from "@/features/projects/timeline";
import { diagnoseResolve, diagnoseVoiceStale } from "@/features/montage/diagnostics";
import { MontageInspector } from "@/features/montage/MontageInspector";
import { MontageLibraryPanel } from "@/features/montage/MontageLibraryPanel";
import { MontageTimeline } from "@/features/montage/MontageTimeline";
import {
  COMPOSITION_CHOICES,
  applyItem,
  clipTypeForItem,
  compositionLabel,
  draftFromProject,
  draftToPayload,
  duplicateItem,
  itemFromLibraryItem,
  newBackgroundItem,
  readDraft,
  removeItem,
  resizeItem,
  moveItem,
  solidBackgroundItem,
  soundtrackOf,
  splitItem,
  titleItem,
  totalSeconds,
  updateItem,
  type MontageDraft,
} from "@/features/montage/edit";
import { mediaTitle } from "@/features/montage/library-groups";
import { clock } from "@/features/montage/time";
import { importLocalFiles, type ImportProgress } from "@/features/montage/upload-client";
import { buttonPrimary, buttonSecondary } from "@/ui/buttons";
import { Select } from "@/ui/Select";
import { useModal } from "@/ui/modal/ModalProvider";
import { DeleteProjectButton } from "@/features/projects/DeleteProjectButton";

type SaveState = "saved" | "dirty" | "saving" | "error";

const STEPS = ["1 Importer", "2 Assembler", "3 Personnaliser", "4 Prévisualiser", "5 Exporter"];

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

export function TimelineEditor({
  project,
  mockLibrary,
  disableNetwork,
}: {
  project: Project;
  mockLibrary?: MediaLibraryResponse;
  disableNetwork?: boolean;
}) {
  const modal = useModal();
  const [draft, setDraft] = useState<MontageDraft>(() => draftFromProject(project.timeline));
  const [past, setPast] = useState<MontageDraft[]>([]);
  const [future, setFuture] = useState<MontageDraft[]>([]);
  const [updatedAt, setUpdatedAt] = useState(project.updatedAt);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [selectedId, setSelectedId] = useState<string | null>(draft.items[0]?.id ?? null);
  const [playhead, setPlayhead] = useState(0);
  const [library, setLibrary] = useState<MediaLibraryResponse | null>(mockLibrary ?? null);
  const [preview, setPreview] = useState<{ url?: string; kind?: "video" | "image" | "audio"; backgroundUrl?: string; solid?: string }>({});
  const [mediaNotes, setMediaNotes] = useState<string[]>([]);
  const [inspected, setInspected] = useState<MediaLibraryItem | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [propertiesOpen, setPropertiesOpen] = useState(false);
  const [pixelsPerSecond, setPixelsPerSecond] = useState(48);
  const [importProgress, setImportProgress] = useState<ImportProgress[]>([]);
  const timelineFit = useRef<HTMLDivElement>(null);

  const selected = draft.items.find((item) => item.id === selectedId) ?? null;
  const duration = totalSeconds(draft.items);
  const read = readDraft(draft);
  const captionsOn = timelineShowsCaptions({ showCaptions: draft.showCaptions }, project.showCaptions);
  const size = COMPOSITION_SIZE[draft.compositionFormat];
  const liveBackground = read.status === "valid" ? backgroundAtFrame(read.timeline, framesOf(playhead)) : null;
  const items = library?.items ?? [];
  const soundtrackLabel = draft.soundtrack
    ? items.find((item) => item.id === `music:${draft.soundtrack?.musicId}`)?.label ?? "Musique"
    : null;

  const commit = useCallback((next: MontageDraft) => {
    setPast((history) => [...history.slice(-49), draft]);
    setFuture([]);
    setDraft(next);
    setSaveState("dirty");
  }, [draft]);

  const undo = () => {
    const previous = past.at(-1);
    if (!previous) return;
    setPast(past.slice(0, -1));
    setFuture((next) => [draft, ...next].slice(0, 50));
    setDraft(previous);
    setSaveState("dirty");
  };

  const redo = () => {
    const next = future[0];
    if (!next) return;
    setFuture(future.slice(1));
    setPast((history) => [...history, draft]);
    setDraft(next);
    setSaveState("dirty");
  };

  useEffect(() => {
    document.body.dataset.montage = "1";
    return () => {
      delete document.body.dataset.montage;
    };
  }, []);

  useEffect(() => {
    const onLeave = (event: BeforeUnloadEvent) => {
      if (saveState === "dirty") event.preventDefault();
    };
    window.addEventListener("beforeunload", onLeave);
    return () => window.removeEventListener("beforeunload", onLeave);
  }, [saveState]);

  const refreshLibrary = useCallback(() => {
    if (mockLibrary || disableNetwork) return;
    fetch(`/api/media?projectId=${project.id}`)
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (data?.items) setLibrary(data as MediaLibraryResponse);
      })
      .catch(() => undefined);
  }, [project.id, mockLibrary, disableNetwork]);

  useEffect(() => {
    refreshLibrary();
  }, [refreshLibrary]);

  useEffect(() => {
    if (disableNetwork) return;
    let cancelled = false;
    const run = async () => {
      const notes: string[] = [];
      const resolveItems: unknown[] = [];
      const focus = inspected && !selected ? inspected : null;
      if (selected?.media) resolveItems.push({ clipType: selected.type === "background" ? "image" : selected.type, media: selected.media, backgroundId: selected.backgroundId });
      else if (selected?.type === "signature" && selected.signatureId) resolveItems.push({ clipType: "signature", signatureId: selected.signatureId });
      else if (focus?.media && (focus.clipTypes[0] === "video" || focus.clipTypes[0] === "image" || focus.clipTypes[0] === "audio")) {
        resolveItems.push({ clipType: focus.clipTypes[0], media: focus.media });
      } else resolveItems.push({ clipType: "title" });
      const backgrounds = liveBackground && !liveBackground.solidColor ? [{ backgroundId: liveBackground.backgroundId }] : undefined;
      const soundtrack = draft.soundtrack ? { musicId: draft.soundtrack.musicId } : undefined;
      const resolved = await resolveMedia({ wantUrl: true, items: resolveItems, ...(soundtrack ? { soundtrack } : {}), ...(backgrounds ? { backgrounds } : {}) });
      if (cancelled) return;
      if (!resolved) {
        setPreview({ solid: liveBackground?.solidColor });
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
      const kind =
        selected?.type === "video" || focus?.category === "avatar" || focus?.category === "render"
          ? "video"
          : selected?.type === "image" || selected?.type === "background" || focus?.category === "insert" || focus?.category === "background"
            ? "image"
            : selected?.type === "audio" || selected?.type === "music" || focus?.category === "voice" || focus?.category === "music"
              ? "audio"
              : undefined;
      setPreview({ url: first?.url, kind, backgroundUrl: bg?.url, solid: liveBackground?.solidColor });
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [selected, inspected, draft.soundtrack, liveBackground, playhead, disableNetwork]);

  const placeInsert = async (libraryItem: MediaLibraryItem, track: TrackId | null, start: number) => {
    const role = clipTypeForItem(libraryItem);
    if (!role) {
      await modal.error({ title: "Média incompatible", body: "Ce fichier ne peut pas être posé sur la Timeline." });
      return;
    }
    if (role === "soundtrack" && track !== "music") {
      commit({ ...draft, soundtrack: soundtrackOf(libraryItem.id.replace(/^music:/, ""), draft.soundtrack?.volume ?? soundtrackOf("x").volume) });
      return;
    }
    if (role === "soundtrack" && track === "music") {
      const item: TimelineItem = {
        id: `m${Date.now().toString(36)}`,
        track: "music",
        type: "music",
        start,
        durationSeconds: libraryItem.durationSeconds && libraryItem.durationSeconds > 0 ? libraryItem.durationSeconds : Math.max(duration || 5, 5),
        volume: 15,
        musicId: libraryItem.id.replace(/^music:/, ""),
      };
      const next = applyItem(draft.items, item);
      if (!next) {
        await modal.error({ title: "Limite atteinte", body: "80 éléments, 30 par piste, 180 secondes." });
        return;
      }
      commit({ ...draft, items: next });
      setSelectedId(item.id);
      return;
    }
    if (role === "background" || (role === "image" && track === "background")) {
      const placed = role === "background"
        ? newBackgroundItem(libraryItem.id.replace(/^background:/, ""), start, Math.max(3, 1), { type: "cut" })
        : libraryItem.media
          ? newBackgroundItem("imported", start, 3, { type: "cut" }, libraryItem.media)
          : solidBackgroundItem("#1a1a1a", start, 3);
      if (role === "image" && libraryItem.media) {
        placed.backgroundId = undefined;
        placed.media = libraryItem.media;
      }
      const next = applyItem(draft.items, placed);
      if (!next) {
        await modal.error({ title: "Fond refusé", body: "Chevauchement ou limite atteinte." });
        return;
      }
      commit({ ...draft, items: next });
      setSelectedId(placed.id);
      return;
    }
    if (track && track !== "captions") {
      const mapped = role === "video" ? "video" : role === "image" ? "image" : role === "audio" ? "audio" : role === "signature" ? "overlay" : null;
      if (mapped && mapped !== track && !(role === "signature" && track === "overlay")) {
        await modal.error({ title: "Piste incompatible", body: "Dépose ce média sur sa piste : vidéo, image, audio, titres ou fonds." });
        return;
      }
    }
    let generation: string | undefined;
    if (libraryItem.media && libraryItem.versionable && !disableNetwork) {
      const resolved = await resolveMedia({ wantUrl: false, items: [{ clipType: role === "video" || role === "image" || role === "audio" ? role : "video", media: libraryItem.media }] });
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
    const insert = itemFromLibraryItem(libraryItem, start, generation);
    if (insert.action !== "item") {
      await modal.error({ title: "Média incompatible", body: "Ce fichier ne correspond à aucune piste." });
      return;
    }
    const next = applyItem(draft.items, insert.item);
    if (!next) {
      await modal.error({ title: "Limite atteinte", body: "80 éléments, 30 par piste, ou 180 secondes." });
      return;
    }
    commit({ ...draft, items: next });
    setSelectedId(insert.item.id);
  };

  const save = async () => {
    if (disableNetwork) {
      setSaveState("saved");
      return;
    }
    const structural = readDraft(draft);
    if (structural.status === "invalid") {
      await modal.error({ title: "Timeline invalide", body: structural.issues.join(" ") });
      return;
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
          body: "Le projet a été modifié ailleurs. Tes modifications restent à l'écran.",
        });
        return;
      }
      if (response.status === 400 && data?.error === "invalid_ref") {
        setSaveState("dirty");
        await modal.error({ title: "Référence refusée", body: "Une nouvelle ressource n'est pas autorisée pour ce compte." });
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

  const saveLabel = saveState === "saving" ? "Enregistrement…" : saveState === "dirty" ? "Non enregistré" : saveState === "error" ? "Erreur" : "Enregistré";
  const previewKind = preview.kind;
  const previewTitle = inspected && !selected ? mediaTitle(inspected) : selected?.type === "title" ? selected.title : "Aperçu du média";
  const captionAtPlayhead = captionsOn
    ? draft.items
        .filter((item) => item.type === "audio")
        .flatMap((item) => (item.cues ?? []).map((cue) => ({ ...cue, at: item.start + cue.start, endAt: item.start + cue.end })))
        .find((cue) => playhead >= cue.at && playhead < cue.endAt)?.text
    : null;

  return (
    <div data-montage-workspace className="fixed inset-x-0 top-16 bottom-0 z-20 flex flex-col overflow-hidden bg-black">
      <header className="flex h-11 shrink-0 items-center gap-2 border-b border-line px-2 sm:px-3">
        <Link
          href="/"
          className="inline-flex items-center gap-1 text-xs text-muted hover:text-ink"
          onClick={async (event) => {
            if (!(await leave())) event.preventDefault();
          }}
        >
          <ArrowLeft className="size-3.5" aria-hidden />
          Montages
        </Link>
        <h1 className="min-w-0 max-w-[12rem] truncate text-sm font-medium sm:max-w-xs">{project.topic}</h1>
        <Select
          className="w-40 sm:w-52"
          aria-label="Format vidéo"
          value={draft.compositionFormat}
          onChange={(event) => commit({ ...draft, compositionFormat: event.target.value as MontageDraft["compositionFormat"] })}
        >
          {COMPOSITION_CHOICES.map((format) => (
            <option key={format} value={format}>
              {compositionLabel(format)}
            </option>
          ))}
        </Select>
        <ol className="hidden min-w-0 flex-1 items-center gap-2 overflow-hidden text-[10px] text-quiet xl:flex">
          {STEPS.map((step) => (
            <li key={step} className={step.startsWith("5") ? "text-quiet" : "text-muted"}>
              {step}
            </li>
          ))}
        </ol>
        <p className="hidden text-[11px] text-muted sm:block">{clock(duration)}</p>
        <p className="hidden text-[11px] text-muted md:block" aria-live="polite">
          {saveLabel}
        </p>
        <div className="ml-auto flex items-center gap-2">
          <button type="button" className={`${buttonSecondary} min-h-8 px-2 text-xs lg:hidden`} onClick={() => setPropertiesOpen((open) => !open)}>
            Propriétés
          </button>
          <button type="button" className={`${buttonPrimary} min-h-8 px-3 text-xs`} disabled={saveState === "saving"} onClick={() => void save()}>
            {saveState === "saving" ? <LoaderCircle className="size-3.5 animate-spin" aria-hidden /> : <Save className="size-3.5" aria-hidden />}
            Enregistrer
          </button>
          <div className="relative">
            <button type="button" className="grid size-8 place-items-center rounded-md text-muted hover:bg-hover hover:text-ink" aria-label="Actions du projet" onClick={() => setMenuOpen((open) => !open)}>
              <MoreHorizontal className="size-4" aria-hidden />
            </button>
            {menuOpen ? (
              <div className="absolute right-0 z-30 mt-1 w-52 rounded-lg border border-line bg-surface py-1 shadow-lg">
                <p className="px-3 py-1 text-[11px] text-quiet">Export : lot suivant</p>
                <DeleteProjectButton projectId={project.id} topic={project.topic} hasScript={false} hasVoice={false} variant="menu" />
              </div>
            ) : null}
          </div>
        </div>
      </header>

      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[18rem_minmax(0,1fr)_19rem]">
        <MontageLibraryPanel
          items={items}
          truncated={library?.truncated === true}
          currentProjectId={project.id}
          importProgress={importProgress}
          onAdd={(item) => void placeInsert(item, null, playhead)}
          onInspect={setInspected}
          onImportFiles={async (files) => {
            if (disableNetwork) {
              await modal.error({ title: "Import de démonstration", body: "Les fichiers ne sont pas envoyés dans cette maquette locale." });
              return;
            }
            const result = await importLocalFiles(project.id, files, setImportProgress);
            refreshLibrary();
            if (result.errors.length) await modal.error({ title: "Import incomplet", body: result.errors.join(" ") });
          }}
        />

        <section className="flex min-h-0 min-w-0 flex-col overflow-hidden border-b border-line lg:border-b-0">
          <p className="shrink-0 px-3 py-1 text-[11px] text-quiet">4. Prévisualiser — aperçu du média choisi, pas la composition finale.</p>
          <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden p-3">
            <div className="relative max-h-full max-w-full bg-black" style={{ aspectRatio: `${size.width} / ${size.height}`, height: "100%", width: "auto" }}>
              {preview.solid ? <div className="absolute inset-0" style={{ background: preview.solid }} /> : null}
              {preview.backgroundUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={preview.backgroundUrl} alt="" className="absolute inset-0 h-full w-full object-cover" />
              ) : null}
              {previewKind === "video" && preview.url ? (
                <video src={preview.url} className="absolute inset-0 h-full w-full object-contain" controls playsInline />
              ) : previewKind === "image" && preview.url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={preview.url} alt="" className="absolute inset-0 h-full w-full object-contain" />
              ) : selected?.type === "title" ? (
                <p className="absolute inset-0 grid place-items-center px-6 text-center text-xl">{selected.title}</p>
              ) : (
                <p className="absolute inset-0 grid place-items-center px-4 text-center text-xs text-muted">{previewTitle}</p>
              )}
              {captionAtPlayhead ? (
                <p className="absolute inset-x-4 bottom-4 rounded bg-black/70 px-2 py-1 text-center text-sm">{captionAtPlayhead}</p>
              ) : null}
            </div>
          </div>
          {previewKind === "audio" && preview.url ? <audio src={preview.url} controls className="mx-3 mb-2 w-auto max-w-full" /> : null}
          {inspected ? <p className="shrink-0 px-3 pb-2 text-[11px] text-muted">{mediaTitle(inspected)}{inspected.sourceProjectTopic ? ` · ${inspected.sourceProjectTopic}` : ""}</p> : null}
          {liveBackground ? <p className="shrink-0 px-3 pb-2 text-[11px] text-quiet">Fond à {clock(playhead)}{liveBackground.solidColor ? ` · ${liveBackground.solidColor}` : liveBackground.source === "track" ? " · piste" : " · repli"}</p> : null}
          {mediaNotes.length > 0 ? <p className="shrink-0 px-3 pb-2 text-[11px] text-accent">{mediaNotes[0]}</p> : null}
        </section>

        <div className={`${propertiesOpen ? "absolute inset-x-0 top-11 bottom-[22rem] z-20 border-t" : "hidden"} min-h-0 lg:static lg:block`}>
          <MontageInspector
            draft={draft}
            selected={selected}
            captionsOn={captionsOn}
            items={items}
            waveformUrl={selected?.type === "audio" ? preview.url : undefined}
            onDraft={commit}
            onItem={(item) => {
              const next = updateItem(draft.items, item.id, item);
              if (!next) {
                void modal.error({ title: "Modification refusée", body: "Chevauchement, durée ou limite de sécurité." });
                return;
              }
              commit({ ...draft, items: next });
            }}
            onRemove={() => {
              if (!selected) return;
              commit({ ...draft, items: removeItem(draft.items, selected.id) });
              setSelectedId(null);
            }}
          />
        </div>
      </div>

      {read.status === "invalid" ? (
        <div className="shrink-0 border-t border-danger/40 px-3 py-1.5 text-[11px] text-danger">Timeline non enregistrable. {read.issues[0]}</div>
      ) : null}

      <div ref={timelineFit} className="h-[22rem] shrink-0">
        <MontageTimeline
          items={draft.items}
          duration={duration}
          playhead={playhead}
          selectedId={selectedId}
          pixelsPerSecond={pixelsPerSecond}
          captionsOn={captionsOn}
          soundtrackLabel={soundtrackLabel}
          canUndo={past.length > 0}
          canRedo={future.length > 0}
          onPlayhead={setPlayhead}
          onSelect={(id, start) => { setSelectedId(id); setPlayhead(start); setInspected(null); }}
          onMove={(id, start) => {
            const next = moveItem(draft.items, id, start);
            if (next) commit({ ...draft, items: next });
          }}
          onResize={(id, start, durationSeconds) => {
            const next = resizeItem(draft.items, id, start, durationSeconds);
            if (next) commit({ ...draft, items: next });
          }}
          onDropLibrary={(libraryId, track, start) => {
            const item = items.find((row) => row.id === libraryId);
            if (item) void placeInsert(item, track, start);
          }}
          onAddTitle={() => {
            const item = titleItem("Titre", playhead);
            const next = applyItem(draft.items, item);
            if (next) {
              commit({ ...draft, items: next });
              setSelectedId(item.id);
            }
          }}
          onDuplicate={() => {
            if (!selectedId) return;
            const next = duplicateItem(draft.items, selectedId);
            if (next) commit({ ...draft, items: next });
          }}
          onSplit={() => {
            if (!selectedId) return;
            const next = splitItem(draft.items, selectedId, playhead);
            if (next) commit({ ...draft, items: next });
          }}
          onUndo={undo}
          onRedo={redo}
          onZoom={setPixelsPerSecond}
          onFit={() => {
            const width = timelineFit.current?.clientWidth ?? 800;
            setPixelsPerSecond(Math.max(16, (width - 32) / Math.max(duration, 4)));
          }}
        />
      </div>
    </div>
  );
}
