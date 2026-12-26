"use client";

import type { ProjectCard } from "@/features/projects/library";

interface Props {
  project: ProjectCard;
  duplicating: boolean;
  onMove: () => void;
  onDuplicate: () => void;
  onArchive: () => void;
  onRestore: () => void;
  onDelete: () => void;
}

const action = "min-h-8 text-muted hover:text-ink disabled:opacity-50";

/** Actions d'un projet, communes à la liste et à la grille. */
export function ProjectActions({ project, duplicating, onMove, onDuplicate, onArchive, onRestore, onDelete }: Props) {
  return (
    <div className="flex flex-wrap gap-x-4 text-sm">
      <button type="button" className={action} onClick={onMove}>
        Déplacer
      </button>
      {project.kind !== "montage" ? (
        <button type="button" className={action} disabled={duplicating} onClick={onDuplicate}>
          {duplicating ? "Copie…" : "Dupliquer"}
        </button>
      ) : null}
      <button type="button" className={action} onClick={project.archivedAt ? onRestore : onArchive}>
        {project.archivedAt ? "Restaurer" : "Archiver"}
      </button>
      <button type="button" className="min-h-8 text-danger hover:text-ink" onClick={onDelete}>
        Supprimer
      </button>
    </div>
  );
}
