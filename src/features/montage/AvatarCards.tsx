"use client";

import { useState } from "react";
import Image from "next/image";
import { Plus, Video } from "lucide-react";
import type { MediaLibraryItem } from "@/features/projects/media";
import { clipTypeForItem } from "@/features/montage/edit";
import { AVATAR_PAGE, avatarMeta, formatHint, groupAvatars, type AvatarGroup } from "@/features/montage/library-groups";
import { buttonSecondary } from "@/ui/buttons";

interface Actions {
  onAdd: (item: MediaLibraryItem) => void;
  onInspect: (item: MediaLibraryItem) => void;
}

/** Vidéos d'avatar : une carte par projet, un bouton par format. Les projets archivés restent repliés, sauf recherche. */
export function AvatarCards({ items, currentProjectId, searching, onAdd, onInspect }: Actions & { items: MediaLibraryItem[]; currentProjectId: string; searching: boolean }) {
  const [limit, setLimit] = useState(AVATAR_PAGE);
  const [showArchived, setShowArchived] = useState(false);
  const groups = groupAvatars(items, currentProjectId);
  const archived = groups.filter((group) => group.archived && !group.current).length;
  const listed = searching || showArchived ? groups : groups.filter((group) => !group.archived || group.current);
  const rest = listed.length - limit;

  return (
    <div className="space-y-2">
      <p className="px-1 text-[11px] text-quiet">
        {listed.length > 1 ? `${listed.length} projets, les plus récents d'abord` : `${listed.length} projet`}
      </p>
      <ul className="space-y-2">
        {listed.slice(0, limit).map((group) => (
          <AvatarCard key={group.id} group={group} onAdd={onAdd} onInspect={onInspect} />
        ))}
      </ul>
      {rest > 0 ? (
        <button type="button" className={`${buttonSecondary} min-h-9 w-full text-xs`} onClick={() => setLimit(limit + AVATAR_PAGE)}>
          Afficher {Math.min(rest, AVATAR_PAGE)} de plus
        </button>
      ) : null}
      {archived > 0 && !searching ? (
        <button type="button" className="min-h-8 w-full text-xs text-muted hover:text-ink" onClick={() => setShowArchived(!showArchived)}>
          {showArchived ? "Masquer les projets archivés" : `Afficher les projets archivés (${archived})`}
        </button>
      ) : null}
    </div>
  );
}

function AvatarCard({ group, onAdd, onInspect }: Actions & { group: AvatarGroup }) {
  const first = group.variants[0]!;
  const problem = group.variants.find((item) => item.unusableReason)?.unusableReason;
  return (
    <li className={`flex items-start gap-2 rounded-lg border p-2 ${group.current ? "border-accent/60" : "border-line"}`}>
      <span className="grid h-17 w-12 shrink-0 place-items-center overflow-hidden rounded-md bg-surface">
        {first.thumbnail ? (
          <Image src={first.thumbnail} alt="" width={96} height={136} draggable={false} className="size-full object-cover object-top" />
        ) : (
          <Video className="size-4 text-quiet" aria-hidden />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <button type="button" className="block w-full text-left" title={group.name} onClick={() => onInspect(first)}>
          <span className="line-clamp-3 text-xs leading-snug font-medium break-words text-ink">{group.name}</span>
          <span className="mt-0.5 block text-[11px] text-muted">{avatarMeta(group)}</span>
        </button>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {group.variants.map((item) => {
            const format = formatHint(item);
            return (
              <button
                key={item.id}
                type="button"
                data-library-id={item.id}
                disabled={clipTypeForItem(item) === null}
                draggable={clipTypeForItem(item) !== null}
                onDragStart={(event) => {
                  event.dataTransfer.setData("text/library-id", item.id);
                  event.dataTransfer.effectAllowed = "copy";
                }}
                className="inline-flex min-h-8 items-center gap-1 rounded-md border border-line-strong px-2 text-xs text-ink hover:border-accent/60 hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50"
                aria-label={`Ajouter ${group.name} en ${format}`}
                title="Ajouter au montage, ou glisser sur la piste"
                onClick={() => onAdd(item)}
              >
                <Plus className="size-3 text-accent" aria-hidden />
                {format}
              </button>
            );
          })}
        </div>
        {problem ? <p className="mt-1 text-[11px] text-danger">{problem}</p> : null}
      </div>
    </li>
  );
}
