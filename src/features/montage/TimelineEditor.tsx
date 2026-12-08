"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { ArrowLeft, LoaderCircle, MoreHorizontal, Save } from "lucide-react";
import type { MediaLibraryItem, MediaLibraryResponse, ResolveItemResult } from "@/features/projects/media";
import type { Project } from "@/features/projects/schema";
import { timelineShowsCaptions, type TimelineItem, type TrackId } from "@/features/projects/timeline";
import { diagnoseLibraryItem, diagnoseResolve } from "@/features/montage/diagnostics";
import { MontageInspector } from "@/features/montage/MontageInspector";
import { MontageLibraryPanel } from "@/features/montage/MontageLibraryPanel";
import { MontagePreview, type PreviewAsset } from "@/features/montage/MontagePreview";
import { MontageTimeline } from "@/features/montage/MontageTimeline";
import {
  COMPOSITION_CHOICES,
  applyItemDiagnosed,
  clipTypeForItem,
  compositionLabel,
  newMontageId,
  draftFromProject,
  draftToPayload,
  duplicateItem,
  itemFromLibraryItem,
  newBackgroundItem,
  nextVideoStart,
  readDraft,
  removeItem,
  resizeItem,
  moveItem,
  snapStart,
  solidBackgroundItem,
  soundtrackOf,
  splitItem,
  titleItem,
  totalSeconds,
  updateItem,
  type MontageDraft,
} from "@/features/montage/edit";
import { mediaTitle } from "@/features/montage/library-groups";
import { displaySeconds } from "@/features/montage/time";
import { importLocalFiles, type ImportProgress } from "@/features/montage/upload-client";
import { buttonPrimary, buttonSecondary } from "@/ui/buttons";
import { Select } from "@/ui/Select";
import { useModal } from "@/ui/modal/ModalProvider";
import { DeleteProjectButton } from "@/features/projects/DeleteProjectButton";

type SaveState = "saved" | "dirty" | "saving" | "error";

const STEPS = ["1 Importer", "2 Assembler", "3 Personnaliser", "4 Prévisualiser", "5 Exporter"];
const TIMELINE_MIN = 220;
const TIMELINE_MAX = 520;
const TIMELINE_DEFAULT = 292;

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

function itemLabel(item: TimelineItem, library: MediaLibraryItem[]): string {
  if (item.type === "title") return item.title?.trim() || "Titre";
  if (item.type === "signature") return library.find((row) => row.signatureId === item.signatureId)?.label ?? "Signature";
  if (item.solidColor) return `Couleur ${item.solidColor}`;
  if (item.backgroundId) return library.find((row) => row.id === `background:${item.backgroundId}`)?.label ?? "Fond";
  if (item.musicId) return library.find((row) => row.id === `music:${item.musicId}`)?.label ?? "Musique";
  if (item.media) {
    const match = library.find((row) => row.media?.storagePath === item.media?.storagePath && row.media?.projectId === item.media?.projectId);
    if (match) return mediaTitle(match);
  }
  if (item.type === "audio") return "Audio";
  if (item.type === "image") return "Image";
  if (item.type === "music") return "Musique";
  return "Vidéo";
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
  const [playing, setPlaying] = useState(false);
  const [library, setLibrary] = useState<MediaLibraryResponse | null>(mockLibrary ?? null);
  const [assets, setAssets] = useState<Record<string, PreviewAsset>>({});
  const [soundtrackUrl, setSoundtrackUrl] = useState<string | undefined>();
  const [inspected, setInspected] = useState<MediaLibraryItem | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [propertiesOpen, setPropertiesOpen] = useState(false);
  const [pixelsPerSecond, setPixelsPerSecond] = useState(48);
  const [importProgress, setImportProgress] = useState<ImportProgress[]>([]);
  const [timelineHeight, setTimelineHeight] = useState(TIMELINE_DEFAULT);
  const timelineFit = useRef<HTMLDivElement>(null);
  const originRef = useRef<MontageDraft | null>(null);

  const selected = draft.items.find((item) => item.id === selectedId) ?? null;
  const duration = totalSeconds(draft.items);
  const read = readDraft(draft);
  const captionsOn = timelineShowsCaptions({ showCaptions: draft.showCaptions }, project.showCaptions);
  const items = useMemo(() => library?.items ?? [], [library]);
  const soundtrackLabel = draft.soundtrack
    ? items.find((item) => item.id === `music:${draft.soundtrack?.musicId}`)?.label ?? "Musique"
    : null;
  const labels = useMemo(() => {
    const map: Record<string, string> = {};
    for (const item of draft.items) map[item.id] = itemLabel(item, items);
    return map;
  }, [draft.items, items]);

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

  const refreshAssets = useCallback(async () => {
    if (disableNetwork) return;
    const requestItems: { clipType: "video" | "image" | "audio" | "signature"; media?: TimelineItem["media"]; signatureId?: string }[] = [];
    const indexOf: number[] = [];
    draft.items.forEach((item, index) => {
      if (item.media && (item.type === "video" || item.type === "image" || item.type === "audio" || item.type === "background")) {
        indexOf.push(index);
        requestItems.push({ clipType: item.type === "background" ? "image" : item.type, media: item.media });
      }
      if (item.type === "signature" && item.signatureId) {
        indexOf.push(index);
        requestItems.push({ clipType: "signature", signatureId: item.signatureId });
      }
    });
    const backgroundIds = [...new Set(draft.items.map((item) => item.backgroundId).filter((id): id is string => Boolean(id)))];
    if (requestItems.length === 0 && !draft.soundtrack && backgroundIds.length === 0) {
      setAssets({});
      setSoundtrackUrl(undefined);
      return;
    }
    const resolved = await resolveMedia({
      wantUrl: true,
      items: requestItems.length ? requestItems : [{ clipType: "title" as const }],
      ...(draft.soundtrack ? { soundtrack: { musicId: draft.soundtrack.musicId } } : {}),
      ...(backgroundIds.length ? { backgrounds: backgroundIds.map((backgroundId) => ({ backgroundId })) } : {}),
    });
    if (!resolved) return;
    const next: Record<string, PreviewAsset> = {};
    resolved.results.forEach((row, index) => {
      const item = draft.items[indexOf[index] ?? -1];
      if (item && row.status === "ok" && row.url) {
        const kind = item.type === "image" || item.type === "signature" ? "image" : item.type === "audio" ? "audio" : "video";
        next[item.id] = { url: row.url, kind, expiresAt: row.expiresAt };
      }
    });
    for (const item of draft.items) {
      if (item.track !== "background" || !item.backgroundId || item.solidColor) continue;
      const row = resolved.backgrounds?.find((entry) => entry.backgroundId === item.backgroundId);
      if (row?.status === "ok" && row.url) next[item.id] = { url: row.url, kind: "image", expiresAt: row.expiresAt };
    }
    for (const item of draft.items) {
      if (item.type !== "music" || !item.musicId) continue;
      const music = await resolveMedia({
        wantUrl: true,
        items: [{ clipType: "title" }],
        soundtrack: { musicId: item.musicId },
      });
      if (music?.soundtrack?.status === "ok" && music.soundtrack.url) {
        next[item.id] = { url: music.soundtrack.url, kind: "audio", expiresAt: music.soundtrack.expiresAt };
      }
    }
    setAssets(next);
    setSoundtrackUrl(resolved.soundtrack?.status === "ok" ? resolved.soundtrack.url : undefined);
  }, [disableNetwork, draft.items, draft.soundtrack]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void refreshAssets();
    }, 250);
    return () => window.clearTimeout(timer);
  }, [refreshAssets]);

  const placeInsert = async (libraryItem: MediaLibraryItem, track: TrackId | null, start: number) => {
    if (libraryItem.unusableReason) {
      const diag = diagnoseLibraryItem(libraryItem.unusableReason);
      await modal.error({ title: diag?.title ?? "Média non utilisable", body: diag?.body ?? libraryItem.unusableReason });
      return;
    }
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
        id: newMontageId("m"),
        track: "music",
        type: "music",
        start,
        durationSeconds: libraryItem.durationSeconds && libraryItem.durationSeconds > 0 ? libraryItem.durationSeconds : Math.max(duration || 5, 5),
        volume: 15,
        musicId: libraryItem.id.replace(/^music:/, ""),
      };
      await placeItem(item);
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
      await placeItem(placed);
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
      if (!resolved) {
        await modal.error({ title: "Média indisponible", body: "La vérification de la référence a échoué. Rien n'a été posé." });
        return;
      }
      const row = resolved.results[0];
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
    await placeItem(insert.item);
  };

  const placeItem = async (item: TimelineItem) => {
    let result = applyItemDiagnosed(draft.items, item);
    if (!result.ok && result.issue.code === "overlap" && item.track === "video") {
      const at = nextVideoStart(draft.items);
      const accept = await modal.confirm({
        title: "Position occupée",
        body: `La piste vidéo est occupée à cet endroit. Placer à la suite, à ${displaySeconds(at)} s ? Les clips déjà présents ne bougent pas.`,
        confirmLabel: "Placer à la suite",
        cancelLabel: "Annuler",
      });
      if (!accept) return;
      result = applyItemDiagnosed(draft.items, { ...item, start: snapStart(at) });
    }
    if (!result.ok) {
      await modal.error({ title: result.issue.title, body: result.issue.body });
      return;
    }
    commit({ ...draft, items: result.items });
    setSelectedId(item.id);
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

  const onSplitter = (event: PointerEvent<HTMLButtonElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    const origin = event.clientY;
    const start = timelineHeight;
    const move = (next: PointerEvent<HTMLButtonElement>) => {
      const height = Math.min(TIMELINE_MAX, Math.max(TIMELINE_MIN, start - (next.clientY - origin)));
      setTimelineHeight(height);
    };
    event.currentTarget.onpointermove = move as never;
    event.currentTarget.onpointerup = () => {
      event.currentTarget.onpointermove = null;
      event.currentTarget.onpointerup = null;
    };
  };

  const liveItems = (compute: (current: TimelineItem[]) => TimelineItem[] | null) => {
    setDraft((current) => {
      const next = compute(current.items);
      if (!next) return current;
      if (!originRef.current) originRef.current = current;
      setSaveState("dirty");
      return { ...current, items: next };
    });
  };

  const endGesture = () => {
    if (!originRef.current) return;
    const origin = originRef.current;
    originRef.current = null;
    setPast((history) => [...history.slice(-49), origin]);
    setFuture([]);
  };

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

        <MontagePreview
          items={draft.items}
          playhead={playhead}
          playing={playing}
          duration={duration}
          format={draft.compositionFormat}
          captionsOn={captionsOn}
          soundtrackUrl={soundtrackUrl}
          soundtrackVolume={draft.soundtrack?.volume ?? 15}
          assets={assets}
          cutoutNote={
            inspected
              ? `${mediaTitle(inspected)}${inspected.sourceProjectTopic ? ` · ${inspected.sourceProjectTopic}` : ""}${inspected.unusableReason ? ` — ${inspected.unusableReason}` : ""}`
              : disableNetwork
                ? "Démo locale : pas d'URL signée, donc pas de fichiers réels. Les titres, fonds unis et sous-titres restent visibles."
                : null
          }
          onPlayhead={setPlayhead}
          onPlaying={setPlaying}
        />

        <div className={`${propertiesOpen ? "absolute inset-x-0 top-11 bottom-[22rem] z-20 border-t" : "hidden"} min-h-0 overflow-hidden lg:static lg:block`}>
          <MontageInspector
            draft={draft}
            selected={selected}
            captionsOn={captionsOn}
            items={items}
            waveformUrl={selected?.type === "audio" ? assets[selected.id]?.url : undefined}
            onDraft={commit}
            onItem={(item) => {
              const next = updateItem(draft.items, item.id, item);
              if (!next) {
                const diagnosed = applyItemDiagnosed(
                  draft.items.filter((row) => row.id !== item.id),
                  item,
                );
                void modal.error({
                  title: diagnosed.ok ? "Modification refusée" : diagnosed.issue.title,
                  body: diagnosed.ok ? "Chevauchement, durée ou limite de sécurité." : diagnosed.issue.body,
                });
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

      <button
        type="button"
        aria-label="Redimensionner la Timeline"
        className="h-2 shrink-0 cursor-row-resize bg-line hover:bg-accent"
        onPointerDown={onSplitter}
      />

      <div ref={timelineFit} className="shrink-0" style={{ height: timelineHeight }}>
        <MontageTimeline
          items={draft.items}
          duration={duration}
          playhead={playhead}
          selectedId={selectedId}
          pixelsPerSecond={pixelsPerSecond}
          captionsOn={captionsOn}
          soundtrackLabel={soundtrackLabel}
          labels={labels}
          canUndo={past.length > 0}
          canRedo={future.length > 0}
          onPlayhead={(seconds) => {
            setPlayhead(seconds);
            if (playing) setPlaying(true);
          }}
          onSelect={(id, start) => { setSelectedId(id); setPlayhead(start); setInspected(null); }}
          onMove={(id, start) => liveItems((current) => moveItem(current, id, start))}
          onResize={(id, start, durationSeconds) => liveItems((current) => resizeItem(current, id, start, durationSeconds))}
          onGestureEnd={endGesture}
          onDropLibrary={(libraryId, track, start) => {
            const item = items.find((row) => row.id === libraryId);
            if (item) void placeInsert(item, track, start);
          }}
          onAddTitle={() => void placeItem(titleItem("Titre", playhead))}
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
            setPixelsPerSecond(Math.max(16, (width - 176) / Math.max(duration, 4)));
          }}
        />
      </div>
    </div>
  );
}
