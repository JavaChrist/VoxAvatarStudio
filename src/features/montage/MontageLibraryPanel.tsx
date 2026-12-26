"use client";

import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { ChevronRight, Folder, Image as ImageIcon, Music, PanelLeftClose, Search, Type, Upload, Video } from "lucide-react";
import type { MediaCategory, MediaLibraryItem } from "@/features/projects/media";
import { clipTypeForItem } from "@/features/montage/edit";
import { AvatarCards } from "@/features/montage/AvatarCards";
import { PROJECT_BUCKETS, filterLibraryItems, groupMediaLibrary, mediaMeta, mediaTitle, type LibraryFolder } from "@/features/montage/library-groups";
import type { ImportProgress } from "@/features/montage/upload-client";
import { inputClass } from "@/ui/fields";
import { Select } from "@/ui/Select";
import { buttonSecondary } from "@/ui/buttons";

const CATEGORIES: { id: MediaCategory; label: string }[] = [
  { id: "import", label: "Importés" },
  { id: "render", label: "Rendus" },
  { id: "avatar", label: "Avatars" },
  { id: "insert", label: "Images" },
  { id: "voice", label: "Voix" },
  { id: "music", label: "Musiques" },
  { id: "background", label: "Fonds" },
  { id: "signature", label: "Signatures" },
];

function KindIcon({ item }: { item: MediaLibraryItem }) {
  if (item.category === "music" || item.category === "voice") return <Music className="size-3.5 shrink-0 text-muted" aria-hidden />;
  if (item.category === "signature") return <Type className="size-3.5 shrink-0 text-muted" aria-hidden />;
  if (item.category === "background" || item.category === "insert" || item.category === "override_logo") {
    return <ImageIcon className="size-3.5 shrink-0 text-muted" aria-hidden />;
  }
  return <Video className="size-3.5 shrink-0 text-muted" aria-hidden />;
}

function MediaRow({
  item,
  inFolder = false,
  highlighted,
  onAdd,
  onInspect,
}: {
  item: MediaLibraryItem;
  inFolder?: boolean;
  highlighted: boolean;
  onAdd: (item: MediaLibraryItem) => void;
  onInspect: (item: MediaLibraryItem) => void;
}) {
  const usable = clipTypeForItem(item) !== null;
  return (
    <li
      data-library-id={item.id}
      className={`flex items-start gap-2 rounded-md px-1 py-1.5 hover:bg-hover ${highlighted ? "ring-2 ring-accent" : ""}`}
      draggable={usable}
      onDragStart={(event) => {
        event.dataTransfer.setData("text/library-id", item.id);
        event.dataTransfer.effectAllowed = "copy";
      }}
    >
      <KindIcon item={item} />
      <button type="button" className="min-w-0 flex-1 text-left" onClick={() => onInspect(item)}>
        <p className="line-clamp-2 text-xs font-medium break-words text-ink">{mediaTitle(item)}</p>
        <p className="line-clamp-2 text-[11px] text-quiet">{item.unusableReason ?? mediaMeta(item, inFolder)}</p>
      </button>
      {usable ? (
        <button type="button" className={`${buttonSecondary} min-h-8 px-2 text-xs`} onClick={() => onAdd(item)}>
          Ajouter
        </button>
      ) : (
        <span className="pt-1 text-[11px] text-quiet">{item.unusableReason ? "Non utilisable" : "Inutilisable"}</span>
      )}
    </li>
  );
}

export function MontageLibraryPanel({
  items,
  truncated,
  currentProjectId,
  importProgress,
  highlightedIds,
  revealFolderIds,
  onAdd,
  onInspect,
  onImportFiles,
  onCollapse,
}: {
  items: MediaLibraryItem[];
  truncated: boolean;
  currentProjectId: string;
  importProgress: ImportProgress[];
  highlightedIds?: string[];
  revealFolderIds?: string[];
  onAdd: (item: MediaLibraryItem) => void;
  onInspect: (item: MediaLibraryItem) => void;
  onImportFiles: (files: FileList | File[]) => void;
  onCollapse?: () => void;
}) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]["id"]>("import");
  const [origin, setOrigin] = useState<"all" | "current" | "others">("all");
  const [open, setOpen] = useState<Record<string, boolean>>(() => {
    const next: Record<string, boolean> = {};
    for (const id of revealFolderIds ?? []) next[id] = true;
    return next;
  });
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const id = highlightedIds?.[0];
    if (!id) return;
    const node = listRef.current?.querySelector(`[data-library-id="${CSS.escape(id)}"]`);
    node?.scrollIntoView({ block: "nearest" });
  }, [highlightedIds, items, open]);

  const visible = useMemo(
    () => filterLibraryItems(items, { query, category, origin, currentProjectId }),
    [items, query, category, origin, currentProjectId],
  );
  const folders = useMemo(() => groupMediaLibrary(visible, currentProjectId), [visible, currentProjectId]);

  const isOpen = (id: string) => open[id] ?? false;
  const toggle = (id: string) => setOpen((current) => ({ ...current, [id]: !isOpen(id) }));

  const dropFiles = (event: DragEvent) => {
    event.preventDefault();
    if (event.dataTransfer.files.length) onImportFiles(event.dataTransfer.files);
  };

  return (
    <aside className="flex max-h-[85vh] flex-col overflow-hidden border-line bg-black lg:absolute lg:inset-0 lg:max-h-none lg:border-r" onDragOver={(event) => event.preventDefault()} onDrop={dropFiles}>
      <div className="shrink-0 space-y-2 border-b border-line p-3">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[11px] font-medium tracking-wide text-muted uppercase">1. Importer</p>
          {onCollapse ? (
            <button type="button" className="grid size-7 place-items-center rounded-md text-muted hover:bg-hover hover:text-ink" title="Replier la bibliothèque" aria-label="Replier la bibliothèque" onClick={onCollapse}>
              <PanelLeftClose className="size-3.5" aria-hidden />
            </button>
          ) : null}
        </div>
        <button type="button" className={`${buttonSecondary} min-h-9 w-full text-xs`} onClick={() => inputRef.current?.click()}>
          <Upload className="size-3.5" aria-hidden />
          Importer depuis l&apos;ordinateur
        </button>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept="video/mp4,video/webm,image/png,image/jpeg,image/webp,audio/mpeg,audio/mp4,audio/wav,.mp4,.webm,.png,.jpg,.jpeg,.webp,.mp3,.wav,.m4a"
          className="sr-only"
          onChange={(event) => {
            if (event.target.files?.length) onImportFiles(event.target.files);
            event.target.value = "";
          }}
        />
        <p className="text-[11px] text-quiet">MP4, WebM, PNG, JPG, WebP, MP3, WAV, M4A. Glisse aussi les fichiers ici.</p>
        {importProgress.length > 0 ? (
          <ul className="scrollbar-none max-h-20 space-y-1 overflow-y-auto overscroll-contain">
            {importProgress.map((row) => (
              <li key={row.fileName} className="text-[11px] text-muted">
                {row.fileName}
                {row.error ? <span className="text-accent"> — {row.error}</span> : <span> — {row.percent} %</span>}
              </li>
            ))}
          </ul>
        ) : null}
        <label className="relative block">
          <Search className="pointer-events-none absolute top-2.5 left-2 size-3.5 text-quiet" aria-hidden />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Rechercher" className={`${inputClass} pl-7`} />
        </label>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] gap-2">
          <Select value={category} aria-label="Catégorie" onChange={(event) => setCategory(event.target.value as (typeof CATEGORIES)[number]["id"])}>
            {CATEGORIES.map((row) => (
              <option key={row.id} value={row.id}>
                {row.label}
              </option>
            ))}
          </Select>
          <Select value={origin} aria-label="Origine" onChange={(event) => setOrigin(event.target.value as typeof origin)}>
            <option value="all">Toutes origines</option>
            <option value="current">Ce montage</option>
            <option value="others">Autres projets</option>
          </Select>
        </div>
        {truncated ? <p className="text-[11px] text-accent">Liste tronquée : affine la recherche.</p> : null}
      </div>
      <div ref={listRef} className="scrollbar-none min-h-0 flex-1 overflow-y-auto overscroll-contain p-2">
        {folders.length === 0 ? (
          <p className="px-2 py-6 text-center text-xs text-muted">
            {query.trim() ? "Aucun résultat dans cette catégorie." : "Aucun média pour l'instant. Importe un fichier ou ouvre un projet source."}
          </p>
        ) : null}
        {origin === "others" ? (
          <p className="mb-2 px-2 text-[11px] text-quiet">Le filtre « Autres projets » masque les médias importés de ce montage.</p>
        ) : null}
        {category === "avatar" && visible.length > 0 ? (
          <AvatarCards key={`${query}|${origin}`} items={visible} currentProjectId={currentProjectId} searching={query.trim() !== ""} onAdd={onAdd} onInspect={onInspect} />
        ) : (
          folders.map((folder) => (
            <FolderBlock
              key={folder.id}
              folder={folder}
              open={isOpen(folder.id)}
              highlightedIds={highlightedIds ?? []}
              onToggle={() => toggle(folder.id)}
              onAdd={onAdd}
              onInspect={onInspect}
            />
          ))
        )}
      </div>
    </aside>
  );
}

function FolderBlock({
  folder,
  open,
  highlightedIds,
  onToggle,
  onAdd,
  onInspect,
}: {
  folder: LibraryFolder;
  open: boolean;
  highlightedIds: string[];
  onToggle: () => void;
  onAdd: (item: MediaLibraryItem) => void;
  onInspect: (item: MediaLibraryItem) => void;
}) {
  return (
    <section className="mb-2">
      <button type="button" className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs font-medium hover:bg-hover" onClick={onToggle}>
        <ChevronRight className={`size-3.5 shrink-0 text-quiet transition-transform ${open ? "rotate-90" : ""}`} aria-hidden />
        <Folder className="size-3.5 text-muted" aria-hidden />
        <span className="line-clamp-2 min-w-0 flex-1 break-words" title={folder.name}>{folder.name}</span>
        <span className="text-[10px] text-quiet">{folder.count}</span>
      </button>
      {open && folder.kind === "project" ? (
        <div className="ml-4">
          {PROJECT_BUCKETS.map((bucket) =>
            folder.buckets[bucket.id].length ? (
              <div key={bucket.id} className="mt-1">
                <p className="px-2 text-[10px] tracking-wide text-quiet uppercase">{bucket.label}</p>
                <ul>
                  {folder.buckets[bucket.id].map((item) => (
                    <MediaRow key={item.id} item={item} inFolder highlighted={highlightedIds.includes(item.id)} onAdd={onAdd} onInspect={onInspect} />
                  ))}
                </ul>
              </div>
            ) : null,
          )}
        </div>
      ) : null}
      {open && folder.kind !== "project" ? (
        <ul className="ml-4">
          {folder.items.map((item) => (
            <MediaRow key={item.id} item={item} highlighted={highlightedIds.includes(item.id)} onAdd={onAdd} onInspect={onInspect} />
          ))}
        </ul>
      ) : null}
    </section>
  );
}
