"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { ArrowLeft, Expand, Film, LoaderCircle, MoreHorizontal, PanelLeft, PanelRight, RotateCcw, Save, TriangleAlert } from "lucide-react";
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
  hasBakedCaptionVideo,
  hasEditableCaptions,
  draftFromProject,
  unreadableTimeline,
  draftToPayload,
  duplicateItem,
  itemFromLibraryItem,
  musicItem,
  newBackgroundItem,
  nextVideoStart,
  readDraft,
  removeItem,
  resizeItem,
  moveItem,
  snapStart,
  solidBackgroundItem,
  splitItem,
  titleItem,
  totalSeconds,
  updateItem,
  type MontageDraft,
} from "@/features/montage/edit";
import { mediaTitle } from "@/features/montage/library-groups";
import { isUsableDuration, probeMediaDuration } from "@/features/montage/media-duration";
import { usesLegacySoundtrack } from "@/features/montage/playback";
import {
  DEFAULT_LAYOUT,
  applySplitter,
  layoutPixels,
  readStudioLayout,
  writeStudioLayout,
  type StudioLayout,
} from "@/features/montage/studio-layout";
import { displaySeconds } from "@/features/montage/time";
import type { PreviewContent } from "@/features/signatures/SignaturePreview";
import { importLocalBlobs, importLocalFiles, type ImportProgress } from "@/features/montage/upload-client";
import { buttonPrimary, buttonSecondary } from "@/ui/buttons";
import { Select } from "@/ui/Select";
import { useModal } from "@/ui/modal/ModalProvider";
import { DeleteProjectButton } from "@/features/projects/DeleteProjectButton";
import { isRenderPending, isRenderStalled, type ProjectRender } from "@/features/projects/render";

type SaveState = "saved" | "dirty" | "saving" | "error";

const STEPS = ["1 Importer", "2 Assembler", "3 Personnaliser", "4 Prévisualiser", "5 Exporter"];

const EXPORT_ERRORS: Record<string, string> = {
  not_configured: "Le jeton GitHub du rendu n'est pas configuré (GITHUB_RENDER_TOKEN).",
  format_invalid: "Ce format de composition n'est pas prévu.",
  timeline_invalid: "La Timeline enregistrée est invalide. Enregistre-la avant d'exporter.",
  empty_timeline: "Ajoute au moins un clip avant d'exporter.",
  too_long: "Le montage dépasse 180 secondes.",
  already_running: "Un export est déjà en cours pour ce format.",
  asset_missing: "Un média, un fond, une musique ou une signature de la Timeline est introuvable.",
  in_progress: "Une génération ou un rendu est déjà en cours.",
  provider_error: "GitHub Actions ne répond pas pour le moment.",
};

function FoldRail({ label, side, onOpen }: { label: string; side: "left" | "right"; onOpen: () => void }) {
  return (
    <button
      type="button"
      title={`Déplier ${label}`}
      aria-label={`Déplier ${label}`}
      className="flex w-9 shrink-0 flex-col items-center gap-2 border-line bg-surface py-3 text-[10px] text-muted hover:bg-hover hover:text-ink lg:border-x"
      onClick={onOpen}
    >
      {side === "left" ? <PanelLeft className="size-3.5" aria-hidden /> : <PanelRight className="size-3.5" aria-hidden />}
      <span className="max-h-40 overflow-hidden [writing-mode:vertical-rl]">{label}</span>
    </button>
  );
}

async function resolveMedia(body: unknown): Promise<{
  results: ResolveItemResult[];
  soundtrack?: ResolveItemResult;
  backgrounds?: ResolveItemResult[];
} | null> {
  try {
    const response = await fetch("/api/media/resolve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) return null;
    return (await response.json()) as { results: ResolveItemResult[]; soundtrack?: ResolveItemResult; backgrounds?: ResolveItemResult[] };
  } catch {
    return null;
  }
}

function previewAssetKey(draft: MontageDraft): string {
  const clips = draft.items
    .map((item) =>
      [item.id, item.type, item.media?.storagePath ?? "", item.musicId ?? "", item.signatureId ?? "", item.backgroundId ?? ""].join(":"),
    )
    .join("|");
  return `${clips}#${draft.soundtrack?.musicId ?? ""}`;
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
  // Timeline stockée mais illisible : l'éditeur s'ouvre vide, il ne doit pas l'écraser sans accord.
  const [unreadable, setUnreadable] = useState<string[] | null>(() => unreadableTimeline(project.timeline));
  const [past, setPast] = useState<MontageDraft[]>([]);
  const [future, setFuture] = useState<MontageDraft[]>([]);
  const [updatedAt, setUpdatedAt] = useState(project.updatedAt);
  // Jeton de conflit propre à la Timeline : un export ou une génération ne bloquent plus l'enregistrement.
  const [timelineAt, setTimelineAt] = useState<string | null>(project.timelineUpdatedAt ?? null);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [selectedId, setSelectedId] = useState<string | null>(draft.items[0]?.id ?? null);
  const [playhead, setPlayhead] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [library, setLibrary] = useState<MediaLibraryResponse | null>(mockLibrary ?? null);
  const [assets, setAssets] = useState<Record<string, PreviewAsset>>({});
  const [soundtrackUrl, setSoundtrackUrl] = useState<string | undefined>();
  const [inspected, setInspected] = useState<MediaLibraryItem | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [pixelsPerSecond, setPixelsPerSecond] = useState(48);
  const [importProgress, setImportProgress] = useState<ImportProgress[]>([]);
  const [studioLayout, setStudioLayout] = useState<StudioLayout>(DEFAULT_LAYOUT);
  const [layoutReady, setLayoutReady] = useState(false);
  const [rowWidth, setRowWidth] = useState(0);
  const [wide, setWide] = useState(false);
  const [assetErrors, setAssetErrors] = useState<string[]>([]);
  const [highlightedIds, setHighlightedIds] = useState<string[]>([]);
  const [revealFolderIds, setRevealFolderIds] = useState<string[]>([]);
  const [blobUrls, setBlobUrls] = useState<Record<string, string>>({});
  const [exporting, setExporting] = useState(false);
  const [exports, setExports] = useState<ProjectRender[]>(project.renderLibrary ?? []);
  const [exportUrls, setExportUrls] = useState<Record<string, { url: string; downloadUrl: string }>>({});
  const timelineFit = useRef<HTMLDivElement>(null);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const inspectorRef = useRef<HTMLDivElement>(null);
  const columnsRef = useRef<HTMLDivElement>(null);
  const layoutRef = useRef(studioLayout);
  const originRef = useRef<MontageDraft | null>(null);

  const selected = draft.items.find((item) => item.id === selectedId) ?? null;
  const duration = totalSeconds(draft.items);
  const read = readDraft(draft);
  const editableCaptions = hasEditableCaptions(draft.items);
  const bakedCaptions = hasBakedCaptionVideo(draft.items);
  const captionsOn = editableCaptions && timelineShowsCaptions({ showCaptions: draft.showCaptions }, project.showCaptions);
  const { libraryPx, inspectorPx } = layoutPixels(studioLayout, rowWidth);
  const items = useMemo(() => library?.items ?? [], [library]);
  const signatures = useMemo(() => {
    const next: Record<string, PreviewContent> = {};
    for (const row of items) {
      if (!row.signatureId || !row.signatureContent) continue;
      next[row.signatureId] = { ...row.signatureContent, logoUrl: null };
    }
    return next;
  }, [items]);
  const legacyBed = usesLegacySoundtrack(draft.items);
  const labels = useMemo(() => {
    const map: Record<string, string> = {};
    for (const item of draft.items) map[item.id] = itemLabel(item, items);
    return map;
  }, [draft.items, items]);
  const draftRef = useRef(draft);
  const assetKey = previewAssetKey(draft);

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
    draftRef.current = draft;
  }, [draft]);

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

  const refreshLibrary = useCallback(async (): Promise<MediaLibraryResponse | null> => {
    if (disableNetwork) return null;
    const response = await fetch(`/api/media?projectId=${project.id}`).catch(() => null);
    if (!response?.ok) return null;
    const data = (await response.json().catch(() => null)) as MediaLibraryResponse | null;
    if (data?.items) {
      setLibrary(data);
      return data;
    }
    return null;
  }, [project.id, disableNetwork]);

  useEffect(() => {
    document.body.setAttribute("data-montage", "");
    return () => document.body.removeAttribute("data-montage");
  }, []);

  useEffect(() => {
    // localStorage n'est pas disponible au SSR : on hydrate après le premier paint.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- lecture unique des préférences de disposition
    setStudioLayout(readStudioLayout());
    setLayoutReady(true);
  }, []);

  useEffect(() => {
    layoutRef.current = studioLayout;
    if (layoutReady) writeStudioLayout(studioLayout);
  }, [studioLayout, layoutReady]);

  useEffect(() => {
    const node = columnsRef.current;
    if (!node) return;
    const apply = () => {
      setRowWidth(node.clientWidth);
      setWide(window.matchMedia("(min-width: 1024px)").matches);
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(node);
    window.addEventListener("resize", apply);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", apply);
    };
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void refreshLibrary();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [refreshLibrary]);

  const refreshAssets = useCallback(async () => {
    void assetKey;
    const live = draftRef.current;
    const fillBlobs = (base: Record<string, PreviewAsset>) => {
      const next = { ...base };
      const missing: string[] = [];
      for (const item of live.items) {
        const key = item.media ? `${item.media.projectId}:${item.media.storagePath}` : item.id;
        const blob = blobUrls[key] ?? blobUrls[item.id];
        if (blob && !next[item.id]) {
          const kind = item.type === "audio" || item.type === "music" ? "audio" : item.type === "image" || item.type === "background" ? "image" : "video";
          next[item.id] = { url: blob, kind };
        } else if ((item.type === "audio" || item.type === "music") && !next[item.id]) {
          missing.push(`Aucune URL audio pour ${itemLabel(item, items)}.`);
        }
      }
      return { next, missing };
    };
    if (disableNetwork) {
      const { next, missing } = fillBlobs({});
      setAssets(next);
      setAssetErrors(missing);
      return;
    }
    const requestItems: { clipType: "video" | "image" | "audio" | "signature"; media?: TimelineItem["media"]; signatureId?: string }[] = [];
    const indexOf: number[] = [];
    live.items.forEach((item, index) => {
      if (item.media && (item.type === "video" || item.type === "image" || item.type === "audio" || item.type === "background")) {
        indexOf.push(index);
        requestItems.push({ clipType: item.type === "background" ? "image" : item.type, media: item.media });
      }
      if (item.type === "signature" && item.signatureId) {
        indexOf.push(index);
        requestItems.push({ clipType: "signature", signatureId: item.signatureId });
      }
    });
    const backgroundIds = [...new Set(live.items.map((item) => item.backgroundId).filter((id): id is string => Boolean(id)))];
    if (requestItems.length === 0 && !live.soundtrack && backgroundIds.length === 0) {
      const { next, missing } = fillBlobs({});
      setAssets(next);
      setSoundtrackUrl(undefined);
      setAssetErrors(missing);
      return;
    }
    const resolved = await resolveMedia({
      wantUrl: true,
      items: requestItems.length ? requestItems : [{ clipType: "title" as const }],
      ...(live.soundtrack ? { soundtrack: { musicId: live.soundtrack.musicId } } : {}),
      ...(backgroundIds.length ? { backgrounds: backgroundIds.map((backgroundId) => ({ backgroundId })) } : {}),
    });
    if (!resolved) {
      setAssetErrors(["Les URL de lecture n'ont pas pu être demandées. Le son et la vidéo restent muets."]);
      return;
    }
    const next: Record<string, PreviewAsset> = {};
    const missing: string[] = [];
    resolved.results.forEach((row, index) => {
      const item = live.items[indexOf[index] ?? -1];
      if (item && row.status === "ok" && row.url) {
        const kind = item.type === "image" || item.type === "signature" ? "image" : item.type === "audio" ? "audio" : "video";
        next[item.id] = { url: row.url, kind, expiresAt: row.expiresAt };
      } else if (item) {
        missing.push(`${item.type} : ${row.status}`);
      }
    });
    for (const item of live.items) {
      if (item.track !== "background" || !item.backgroundId || item.solidColor) continue;
      const row = resolved.backgrounds?.find((entry) => entry.backgroundId === item.backgroundId);
      if (row?.status === "ok" && row.url) next[item.id] = { url: row.url, kind: "image", expiresAt: row.expiresAt };
    }
    for (const item of live.items) {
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
    const filled = fillBlobs(next);
    setAssets(filled.next);
    setSoundtrackUrl(resolved.soundtrack?.status === "ok" ? resolved.soundtrack.url : undefined);
    setAssetErrors([...missing, ...filled.missing]);
  }, [disableNetwork, assetKey, blobUrls, items]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void refreshAssets();
    }, 250);
    return () => window.clearTimeout(timer);
  }, [refreshAssets]);

  const openProperties = () => {
    setStudioLayout((current) => ({ ...current, inspectorOpen: true }));
    inspectorRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  };

  const durationForLibrary = async (libraryItem: MediaLibraryItem, role: "video" | "audio" | "soundtrack"): Promise<number | null> => {
    if (isUsableDuration(libraryItem.durationSeconds)) return libraryItem.durationSeconds;
    const kind = role === "video" ? "video" : "audio";
    let url: string | undefined;
    if (libraryItem.media) {
      url = blobUrls[`${libraryItem.media.projectId}:${libraryItem.media.storagePath}`] ?? blobUrls[libraryItem.id];
    } else {
      url = blobUrls[libraryItem.id];
    }
    if (!url && libraryItem.media && !disableNetwork) {
      const resolved = await resolveMedia({
        wantUrl: true,
        items: [{ clipType: role === "soundtrack" ? "audio" : role, media: libraryItem.media }],
      });
      const row = resolved?.results[0];
      if (row?.status === "ok" && row.url) url = row.url;
    }
    if (!url && role === "soundtrack" && !disableNetwork) {
      const music = await resolveMedia({
        wantUrl: true,
        items: [{ clipType: "title" }],
        soundtrack: { musicId: libraryItem.id.replace(/^music:/, "") },
      });
      if (music?.soundtrack?.status === "ok" && music.soundtrack.url) url = music.soundtrack.url;
    }
    const probed = url ? await probeMediaDuration(url, kind) : null;
    if (isUsableDuration(probed)) return probed;
    return null;
  };

  const unknownDuration = async () => {
    await modal.error({
      title: "Durée inconnue",
      body: "Le navigateur n'a pas pu lire la durée réelle. Le média n'a pas été posé avec une durée fictive, ni raccourci. Le fichier d'origine n'a pas été modifié.",
    });
  };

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
    if (role === "soundtrack") {
      const durationSeconds = await durationForLibrary(libraryItem, "soundtrack");
      if (!isUsableDuration(durationSeconds)) {
        await unknownDuration();
        return;
      }
      await placeItem(
        musicItem(libraryItem.id.replace(/^music:/, ""), start, durationSeconds, draft.soundtrack?.volume ?? 15),
      );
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
    let measured: number | undefined;
    if (role === "video" || role === "audio") {
      const value = await durationForLibrary(libraryItem, role);
      if (!isUsableDuration(value)) {
        await unknownDuration();
        return;
      }
      measured = value;
    }
    const insert = itemFromLibraryItem(libraryItem, start, generation, measured);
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
      const body =
        result.issue.code === "duration_limit"
          ? `Ce média dure ${displaySeconds(item.durationSeconds)} s. ${result.issue.body}`
          : result.issue.code === "overlap"
            ? `${result.issue.body} Le média n'a pas été raccourci. Tu pourras ensuite choisir un extrait.`
            : result.issue.body;
      await modal.error({ title: result.issue.title, body });
      return;
    }
    commit({
      ...draft,
      items: result.items,
      ...(item.type === "music" ? { soundtrack: undefined } : {}),
    });
    setSelectedId(item.id);
    if (item.type === "title" || item.type === "signature") openProperties();
  };

  const save = async (force = false): Promise<boolean> => {
    if (disableNetwork) {
      setSaveState("saved");
      return true;
    }
    const structural = readDraft(draft);
    if (structural.status === "invalid") {
      await modal.error({ title: "Timeline invalide", body: structural.issues.join(" ") });
      return false;
    }
    if (unreadable && !force) {
      const replace = await modal.destructive({
        title: "Remplacer la Timeline enregistrée ?",
        body: "La Timeline enregistrée de ce projet n'a pas pu être relue : l'éditeur s'est ouvert sans elle. Elle est toujours intacte. Enregistrer la remplace définitivement par celle affichée ici.",
        confirmLabel: "Remplacer",
        cancelLabel: "Ne pas enregistrer",
      });
      if (!replace) return false;
    }
    setSaveState("saving");
    try {
      const response = await fetch(`/api/projects/${project.id}/timeline`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedUpdatedAt: updatedAt,
          expectedTimelineAt: timelineAt,
          timeline: draftToPayload(draft),
          ...(force ? { force: true } : {}),
        }),
      });
      const data = await response.json().catch(() => null);
      if (response.status === 409) {
        setSaveState("dirty");
        const overwrite = await modal.destructive({
          title: "Timeline modifiée ailleurs",
          body: "La Timeline a été enregistrée depuis un autre écran ou par Claude. Écraser la remplace par celle affichée ici. Sinon, tes modifications restent à l'écran : recharge la page pour voir l'autre version (elles seront alors perdues).",
          confirmLabel: "Écraser",
          cancelLabel: "Garder à l'écran",
        });
        return overwrite ? save(true) : false;
      }
      if (response.status === 400 && data?.error === "invalid_ref") {
        setSaveState("dirty");
        await modal.error({ title: "Référence refusée", body: "Une nouvelle ressource n'est pas autorisée pour ce compte." });
        return false;
      }
      if (!response.ok || !data?.project) {
        setSaveState("error");
        await modal.error({ title: "Enregistrement impossible", body: "La Timeline n'a pas été enregistrée." });
        return false;
      }
      setUpdatedAt(data.project.updatedAt);
      setTimelineAt(data.project.timelineUpdatedAt ?? null);
      setUnreadable(null);
      setSaveState("saved");
      return true;
    } catch {
      setSaveState("error");
      await modal.error({ title: "Enregistrement impossible", body: "La Timeline n'a pas été enregistrée." });
      return false;
    }
  };

  const pollExports = useCallback(async () => {
    if (disableNetwork) return;
    const response = await fetch(`/api/projects/${project.id}/render`);
    if (!response.ok) return;
    const data = (await response.json()) as { renderLibrary?: ProjectRender[]; urls?: Record<string, { url: string; downloadUrl: string }> };
    setExports(data.renderLibrary ?? []);
    setExportUrls(data.urls ?? {});
  }, [disableNetwork, project.id]);

  const pendingExport = exports.some((item) => isRenderPending(item) && !isRenderStalled(item));

  useEffect(() => {
    if (disableNetwork || !pendingExport) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void pollExports();
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [disableNetwork, pendingExport, pollExports]);

  const startExport = async () => {
    if (disableNetwork) {
      await modal.error({ title: "Export indisponible", body: "La démo locale n'envoie pas de rendu GitHub Actions." });
      return;
    }
    if (duration <= 0) {
      await modal.error({ title: "Timeline vide", body: "Ajoute au moins un clip avant d'exporter." });
      return;
    }
    const ok = await modal.confirm({
      title: `Exporter en ${draft.compositionFormat} ?`,
      body: "Le rendu utilise GitHub Actions (Remotion, composition Montage). Les exports Short existants ne sont pas remplacés. Environ 5 minutes.",
      confirmLabel: "Lancer l'export",
      cancelLabel: "Annuler",
    });
    if (!ok) return;
    const saved = saveState === "dirty" ? await save() : true;
    if (!saved) return;
    setExporting(true);
    try {
      const response = await fetch(`/api/projects/${project.id}/render`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format: draft.compositionFormat }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        await modal.error({
          title: "Export impossible",
          body: EXPORT_ERRORS[data?.error] ?? "Le rendu n'a pas pu être lancé.",
        });
        return;
      }
      setExports(data?.project?.renderLibrary ?? []);
      await pollExports();
    } catch {
      await modal.error({ title: "Export impossible", body: "La connexion au serveur a échoué." });
    } finally {
      setExporting(false);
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

  const removeClip = (id: string) => {
    commit({ ...draft, items: removeItem(draft.items, id) });
    if (selectedId === id) setSelectedId(null);
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Delete") return;
      const target = event.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable) return;
      }
      if (!selectedId) return;
      event.preventDefault();
      removeClip(selectedId);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const onSplitter = (event: PointerEvent<HTMLButtonElement>, axis: "library" | "inspector") => {
    event.preventDefault();
    const handle = event.currentTarget;
    const originX = event.clientX;
    const origin = layoutRef.current;
    const total = columnsRef.current?.clientWidth ?? rowWidth;
    const move = (clientX: number) => {
      setStudioLayout(applySplitter(origin, axis, clientX - originX, total));
    };
    const onMove = (next: { clientX: number }) => move(next.clientX);
    const stop = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("mouseup", stop);
      window.removeEventListener("pointercancel", stop);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("mousemove", onMove);
    window.addEventListener("pointerup", stop);
    window.addEventListener("mouseup", stop);
    window.addEventListener("pointercancel", stop);
    try {
      handle.setPointerCapture(event.pointerId);
    } catch {
      /* le suivi se fait sur window */
    }
  };

  const afterImport = async (imported: number, ids: string[], extraItems?: MediaLibraryItem[]) => {
    if (extraItems?.length) {
      setLibrary((current) => ({
        presence: "declared",
        truncated: current?.truncated === true,
        items: [...extraItems, ...(current?.items ?? [])],
      }));
    } else {
      await refreshLibrary();
    }
    setRevealFolderIds(["imports"]);
    setHighlightedIds(ids);
    if (imported <= 0) return;
    const addNow = await modal.confirm({
      title: imported === 1 ? "Fichier importé" : `${imported} fichiers importés`,
      body: "Le fichier est dans Médias importés. Il n'a pas été posé sur la Timeline. Tu peux l'ajouter maintenant sur la piste compatible.",
      confirmLabel: "Ajouter sur la piste",
      cancelLabel: "Plus tard",
    });
    if (!addNow) return;
    const catalog = extraItems ?? (await refreshLibrary())?.items ?? items;
    const first = catalog.find((item) => ids.includes(item.id)) ?? catalog.find((item) => item.category === "import" && ids.some((id) => item.id.includes(id)));
    if (first) await placeInsert(first, null, playhead);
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
    <div ref={workspaceRef} data-montage-workspace className="flex min-h-dvh flex-col bg-black">
      <header className="flex min-h-11 flex-wrap items-center gap-2 border-b border-line px-2 sm:px-3">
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
            <li key={step} className={step.startsWith("5") ? "text-muted" : "text-muted"}>
              {step}
            </li>
          ))}
        </ol>
        <p className="hidden text-[11px] text-muted md:block" aria-live="polite">
          {saveLabel}
        </p>
        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            className={`${buttonSecondary} min-h-8 px-2 text-xs`}
            onClick={() => {
              const node = workspaceRef.current;
              if (!node) return;
              if (document.fullscreenElement) void document.exitFullscreen();
              else void node.requestFullscreen();
            }}
          >
            <Expand className="size-3.5" aria-hidden />
            Plein écran
          </button>
          <button
            type="button"
            className={`${buttonSecondary} min-h-8 px-2 text-xs`}
            title="Réinitialiser la disposition 20 % / 60 % / 20 %"
            aria-label="Réinitialiser la disposition"
            onClick={() => setStudioLayout(DEFAULT_LAYOUT)}
          >
            <RotateCcw className="size-3.5" aria-hidden />
            Disposition
          </button>
          <button type="button" className={`${buttonPrimary} min-h-8 px-3 text-xs`} disabled={saveState === "saving"} onClick={() => void save()}>
            {saveState === "saving" ? <LoaderCircle className="size-3.5 animate-spin" aria-hidden /> : <Save className="size-3.5" aria-hidden />}
            Enregistrer
          </button>
          <button
            type="button"
            className={`${buttonSecondary} min-h-8 px-3 text-xs`}
            disabled={exporting || pendingExport || duration <= 0}
            onClick={() => void startExport()}
          >
            {exporting || pendingExport ? <LoaderCircle className="size-3.5 animate-spin" aria-hidden /> : <Film className="size-3.5" aria-hidden />}
            Exporter
          </button>
          {exports
            .filter((item) => item.state === "done" && exportUrls[item.renderId])
            .slice(0, 1)
            .map((item) => (
              <a key={item.renderId} className={`${buttonSecondary} min-h-8 px-3 text-xs`} href={exportUrls[item.renderId]!.downloadUrl}>
                Télécharger {item.format}
              </a>
            ))}
          <div className="relative">
            <button type="button" className="grid size-8 place-items-center rounded-md text-muted hover:bg-hover hover:text-ink" aria-label="Actions du projet" onClick={() => setMenuOpen((open) => !open)}>
              <MoreHorizontal className="size-4" aria-hidden />
            </button>
            {menuOpen ? (
              <div className="absolute right-0 z-30 mt-1 w-64 rounded-lg border border-line bg-surface py-1 shadow-lg">
                <DeleteProjectButton projectId={project.id} topic={project.topic} hasScript={false} hasVoice={false} variant="menu" />
              </div>
            ) : null}
          </div>
        </div>
      </header>

      {unreadable ? (
        <div role="alert" data-unreadable-timeline className="flex items-start gap-2 border-b border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <p>
            La Timeline enregistrée de ce projet n&apos;a pas pu être relue, l&apos;éditeur s&apos;ouvre donc vide. Elle est toujours intacte : n&apos;enregistre pas si tu veux la garder.
            {unreadable[0] ? <span className="text-danger/80"> Détail : {unreadable[0]}</span> : null}
          </p>
        </div>
      ) : null}

      <div ref={columnsRef} className="flex min-w-0 flex-col lg:flex-row">
        {studioLayout.libraryOpen ? (
          <>
        <div className="relative w-full min-w-0 lg:shrink-0" style={wide ? { width: libraryPx } : undefined}>
          <MontageLibraryPanel
            key={revealFolderIds.join("|") || "library"}
            items={items}
            truncated={library?.truncated === true}
            currentProjectId={project.id}
            importProgress={importProgress}
            highlightedIds={highlightedIds}
            revealFolderIds={revealFolderIds}
            onAdd={(item) => void placeInsert(item, null, playhead)}
            onInspect={setInspected}
            onImportFiles={async (files) => {
              if (disableNetwork) {
                const result = await importLocalBlobs(project.id, files, setImportProgress);
                const extra: MediaLibraryItem[] = result.local.map((row) => ({
                  id: row.id,
                  category: "import",
                  label: row.fileName,
                  clipTypes: row.clipTypes,
                  presence: "declared",
                  referenceStability: "distinct_path",
                  timelineRoles: [],
                  versionable: false,
                  sourceProjectId: project.id,
                  durationSeconds: row.durationSeconds,
                  media: { kind: "ref", projectId: project.id, storagePath: `projects/${project.id}/imports/${row.fileName}` },
                }));
                const blobs: Record<string, string> = {};
                for (const row of result.local) {
                  blobs[row.id] = row.objectUrl;
                  blobs[`${project.id}:projects/${project.id}/imports/${row.fileName}`] = row.objectUrl;
                }
                setBlobUrls((current) => ({ ...current, ...blobs }));
                if (result.errors.length) await modal.error({ title: "Import incomplet", body: result.errors.join(" ") });
                await afterImport(result.imported, result.local.map((row) => row.id), extra);
                return;
              }
              const result = await importLocalFiles(project.id, files, setImportProgress);
              if (result.errors.length) await modal.error({ title: "Import incomplet", body: result.errors.join(" ") });
              const ids = result.importIds.map((id) => (id.startsWith("import:") ? id : `import:${project.id}:${id}`));
              await afterImport(result.imported, ids);
            }}
            onCollapse={() => setStudioLayout((current) => ({ ...current, libraryOpen: false }))}
          />
        </div>
        <button
          type="button"
          aria-label="Redimensionner la bibliothèque"
          className="hidden w-1.5 shrink-0 cursor-col-resize bg-line hover:bg-accent lg:block"
          onPointerDown={(event) => onSplitter(event, "library")}
        />
          </>
        ) : (
          <FoldRail label="Bibliothèque" side="left" onOpen={() => setStudioLayout((current) => ({ ...current, libraryOpen: true }))} />
        )}

        <MontagePreview
          items={draft.items}
          playhead={playhead}
          playing={playing}
          duration={duration}
          format={draft.compositionFormat}
          captionsOn={captionsOn}
          soundtrackUrl={legacyBed ? soundtrackUrl : undefined}
          soundtrackVolume={draft.soundtrack?.volume ?? 15}
          signatures={signatures}
          assets={assets}
          assetErrors={assetErrors}
          cutoutNote={
            inspected
              ? `${mediaTitle(inspected)}${inspected.sourceProjectTopic ? ` · ${inspected.sourceProjectTopic}` : ""}${inspected.unusableReason ? ` — ${inspected.unusableReason}` : ""}`
              : disableNetwork
                ? "Démo locale : importe un MP3 pour tester le son sans envoi réseau."
                : null
          }
          onPlayhead={setPlayhead}
          onPlaying={setPlaying}
        />

        {studioLayout.inspectorOpen ? (
          <>
        <button
          type="button"
          aria-label="Redimensionner les propriétés"
          className="hidden w-1.5 shrink-0 cursor-col-resize bg-line hover:bg-accent lg:block"
          onPointerDown={(event) => onSplitter(event, "inspector")}
        />
        <div
          ref={inspectorRef}
          className="w-full min-w-0 lg:shrink-0"
          style={wide ? { width: inspectorPx } : undefined}
        >
          <MontageInspector
            draft={draft}
            selected={selected}
            captionsOn={captionsOn}
            editableCaptions={editableCaptions}
            bakedCaptions={bakedCaptions}
            items={items}
            waveformUrl={selected?.type === "audio" ? assets[selected.id]?.url : undefined}
            onDraft={commit}
            onLiveItem={(item) => liveItems((current) => updateItem(current, item.id, item))}
            onLiveEnd={endGesture}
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
              removeClip(selected.id);
            }}
            onCollapse={() => setStudioLayout((current) => ({ ...current, inspectorOpen: false }))}
          />
        </div>
          </>
        ) : (
          <FoldRail label="Propriétés" side="right" onOpen={() => setStudioLayout((current) => ({ ...current, inspectorOpen: true }))} />
        )}
      </div>

      {read.status === "invalid" ? (
        <div className="border-t border-danger/40 px-3 py-1.5 text-[11px] text-danger">Timeline non enregistrable. {read.issues[0]}</div>
      ) : null}

      <div ref={timelineFit}>
        <MontageTimeline
          items={draft.items}
          duration={duration}
          playhead={playhead}
          selectedId={selectedId}
          pixelsPerSecond={pixelsPerSecond}
          captionsOn={captionsOn}
          labels={labels}
          canUndo={past.length > 0}
          canRedo={future.length > 0}
          onPlayhead={(seconds) => {
            setPlayhead(seconds);
            if (playing) setPlaying(true);
          }}
          onSelect={(id, start) => {
            setSelectedId(id);
            setPlayhead(start);
            setInspected(null);
            const item = draft.items.find((row) => row.id === id);
            if (item?.type === "title" || item?.type === "signature") openProperties();
          }}
          onTitleText={(id, title) => {
            const item = draft.items.find((row) => row.id === id);
            if (!item || item.type !== "title") return;
            const next = updateItem(draft.items, id, { ...item, title });
            if (next) commit({ ...draft, items: next });
          }}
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
          onRemove={removeClip}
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
