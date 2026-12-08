"use client";

import { useMemo, useState } from "react";
import { Image as ImageIcon, Music, Search, Type, Video } from "lucide-react";
import type { MediaCategory, MediaLibraryItem } from "@/features/projects/media";
import { clipTypeForItem } from "@/features/montage/edit";
import { inputClass } from "@/ui/fields";
import { Select } from "@/ui/Select";
import { buttonSecondary } from "@/ui/buttons";

const CATEGORIES: { id: "all" | MediaCategory; label: string }[] = [
  { id: "all", label: "Tous" },
  { id: "avatar", label: "Avatars" },
  { id: "render", label: "Rendus" },
  { id: "insert", label: "Images" },
  { id: "voice", label: "Voix" },
  { id: "music", label: "Musiques" },
  { id: "background", label: "Fonds" },
  { id: "signature", label: "Signatures" },
];

function Icon({ item }: { item: MediaLibraryItem }) {
  if (item.category === "music") return <Music className="size-4 text-muted" aria-hidden />;
  if (item.category === "voice") return <Music className="size-4 text-muted" aria-hidden />;
  if (item.clipTypes.includes("video") || item.category === "avatar" || item.category === "render") {
    return <Video className="size-4 text-muted" aria-hidden />;
  }
  if (item.clipTypes.includes("signature")) return <Type className="size-4 text-muted" aria-hidden />;
  return <ImageIcon className="size-4 text-muted" aria-hidden />;
}

export function MontageLibraryPanel({
  items,
  truncated,
  currentProjectId,
  onAdd,
}: {
  items: MediaLibraryItem[];
  truncated: boolean;
  currentProjectId: string;
  onAdd: (item: MediaLibraryItem) => void;
}) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]["id"]>("all");
  const [origin, setOrigin] = useState<"all" | "current" | "others">("all");

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return items.filter((item) => {
      if (category !== "all" && item.category !== category) return false;
      if (origin === "current" && item.sourceProjectId !== currentProjectId && item.sourceProjectId) return false;
      if (origin === "others" && (!item.sourceProjectId || item.sourceProjectId === currentProjectId)) return false;
      if (needle && !item.label.toLowerCase().includes(needle) && !(item.sourceProjectId ?? "").toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [items, query, category, origin, currentProjectId]);

  return (
    <aside className="flex min-h-0 flex-col gap-3 border-b border-line lg:border-r lg:border-b-0">
      <div className="flex flex-col gap-2 p-3">
        <p className="text-xs font-medium tracking-wide text-muted uppercase">Médias</p>
        <label className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-quiet" aria-hidden />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Rechercher" className={`${inputClass} pl-9`} aria-label="Recherche de médias" />
        </label>
        <Select value={category} onChange={(event) => setCategory(event.target.value as typeof category)} aria-label="Catégorie">
          {CATEGORIES.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.label}
            </option>
          ))}
        </Select>
        <Select value={origin} onChange={(event) => setOrigin(event.target.value as typeof origin)} aria-label="Origine">
          <option value="all">Tous les projets autorisés</option>
          <option value="current">Projet courant</option>
          <option value="others">Autres projets</option>
        </Select>
        {truncated ? <p className="text-xs text-accent">Bibliothèque tronquée : certains médias ne sont pas listés.</p> : null}
      </div>
      <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {visible.map((item) => {
          const usable = clipTypeForItem(item) !== null;
          return (
            <li key={item.id} className="mb-1">
              <div className="flex items-start gap-2 rounded-lg border border-transparent px-2 py-2 hover:border-line hover:bg-hover">
                <Icon item={item} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm">{item.label}</p>
                  <p className="truncate text-[11px] text-quiet">
                    {item.category}
                    {item.archived ? " · archivé" : ""}
                    {item.voiceStale ? " · voix périmée" : ""}
                    {item.durationSeconds ? ` · ${item.durationSeconds.toFixed(1)} s` : ""}
                  </p>
                </div>
                {usable ? (
                  <button type="button" className={`${buttonSecondary} min-h-8 px-2 text-xs`} onClick={() => onAdd(item)}>
                    Ajouter
                  </button>
                ) : (
                  <span className="text-[11px] text-quiet">Non utilisable</span>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}
