"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronRight, Clapperboard, Folder, FolderPlus, MoreHorizontal, Plus, Search, Star } from "lucide-react";
import { FOLDER_NAME_LIMITS, MAX_FOLDER_DEPTH, canPlaceFolder, levelsBelow, type Folder as ProjectFolder } from "@/features/projects/organization";
import { ProjectStatusBadge, formatDate } from "@/features/projects/ProjectStatusBadge";
import { PROJECT_STATUSES, STATUS_LABELS, durationLabel, toneLabel, type ProjectStatus } from "@/features/projects/schema";
import {
  VIEW_LABELS,
  LIBRARY_OPEN_FOLDERS_KEY,
  breadcrumb,
  childFolders,
  deletionConfirm,
  deletionRemainder,
  folderCounts,
  folderDropAllowed,
  selectionWithin,
  visibleProjects,
  type LibraryView,
  type ProjectCard,
  type SortDirection,
  type SortKey,
} from "@/features/projects/library";
import { buttonDanger, buttonPrimary, buttonSecondary } from "@/ui/buttons";
import { Select } from "@/ui/Select";
import { useModal } from "@/ui/modal/ModalProvider";

const PREFS_KEY = "vox-library-prefs";
const OPEN_KEY = LIBRARY_OPEN_FOLDERS_KEY;
const prefListeners = new Set<() => void>();

interface LibraryPrefs {
  layout: "list" | "grid";
  sortKey: SortKey;
  direction: SortDirection;
  openIds: string[];
}

const DEFAULT_PREFS: LibraryPrefs = { layout: "list", sortKey: "createdAt", direction: "desc", openIds: [] };
let cachedRaw = "";
let cachedPrefs = DEFAULT_PREFS;

function readPrefs(): LibraryPrefs {
  if (typeof window === "undefined") return DEFAULT_PREFS;
  const raw = `${localStorage.getItem(PREFS_KEY) ?? ""}\n${localStorage.getItem(OPEN_KEY) ?? ""}`;
  if (raw === cachedRaw) return cachedPrefs;
  cachedRaw = raw;
  try {
    const prefs = JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}") as Partial<LibraryPrefs>;
    const open = JSON.parse(localStorage.getItem(OPEN_KEY) ?? "[]");
    cachedPrefs = {
      layout: prefs.layout === "grid" ? "grid" : "list",
      sortKey: prefs.sortKey === "topic" || prefs.sortKey === "updatedAt" ? prefs.sortKey : "createdAt",
      direction: prefs.direction === "asc" ? "asc" : "desc",
      openIds: Array.isArray(open) ? open.filter((id) => typeof id === "string") : [],
    };
  } catch {
    cachedPrefs = DEFAULT_PREFS;
  }
  return cachedPrefs;
}

function writePrefs(patch: Partial<LibraryPrefs>) {
  const current = readPrefs();
  const next = { ...current, ...patch };
  localStorage.setItem(PREFS_KEY, JSON.stringify({ layout: next.layout, sortKey: next.sortKey, direction: next.direction }));
  localStorage.setItem(OPEN_KEY, JSON.stringify(next.openIds));
  for (const listener of prefListeners) listener();
}

function useLibraryPrefs() {
  return useSyncExternalStore(
    (listener) => {
      prefListeners.add(listener);
      return () => prefListeners.delete(listener);
    },
    readPrefs,
    () => DEFAULT_PREFS,
  );
}

const SCREEN_KEY = "vox-library-screen";
const screenListeners = new Set<() => void>();

interface LibraryScreen {
  view: LibraryView;
  query: string;
  status: ProjectStatus | "all";
}

const DEFAULT_SCREEN: LibraryScreen = { view: { kind: "all" }, query: "", status: "all" };
let cachedScreenRaw = "";
let cachedScreen = DEFAULT_SCREEN;

function readScreen(): LibraryScreen {
  if (typeof window === "undefined") return DEFAULT_SCREEN;
  const raw = sessionStorage.getItem(SCREEN_KEY) ?? "";
  if (raw === cachedScreenRaw) return cachedScreen;
  cachedScreenRaw = raw;
  try {
    const parsed = JSON.parse(raw) as { view?: { kind?: string; id?: string }; query?: unknown; status?: unknown };
    const kind = parsed.view?.kind;
    const status = PROJECT_STATUSES.includes(parsed.status as ProjectStatus) || parsed.status === "all" ? (parsed.status as ProjectStatus | "all") : "all";
    const view: LibraryView = kind === "folder" && typeof parsed.view?.id === "string"
      ? { kind: "folder", id: parsed.view.id }
      : kind === "catalog" || kind === "favorites" || kind === "archives"
        ? { kind }
        : { kind: "all" };
    cachedScreen = {
      view,
      query: typeof parsed.query === "string" ? parsed.query : "",
      status,
    };
  } catch {
    cachedScreen = DEFAULT_SCREEN;
  }
  return cachedScreen;
}

function writeScreen(patch: Partial<LibraryScreen>) {
  const next = { ...readScreen(), ...patch };
  sessionStorage.setItem(SCREEN_KEY, JSON.stringify(next));
  cachedScreenRaw = "";
  readScreen();
  for (const listener of screenListeners) listener();
}

function useLibraryScreen() {
  return useSyncExternalStore(
    (listener) => {
      screenListeners.add(listener);
      return () => screenListeners.delete(listener);
    },
    readScreen,
    () => DEFAULT_SCREEN,
  );
}

type Menu = { kind: "project" | "folder"; id: string } | null;

async function apiError(response: Response, fallback: string) {
  const data = await response.json().catch(() => null);
  return typeof data?.message === "string" ? data.message : fallback;
}

export function ProjectLibrary({ initialProjects, initialFolders }: { initialProjects: ProjectCard[]; initialFolders: ProjectFolder[] }) {
  const router = useRouter();
  const modal = useModal();
  const [projects, setProjects] = useState(initialProjects);
  const [received, setReceived] = useState(initialProjects);
  if (received !== initialProjects) {
    setReceived(initialProjects);
    setProjects(initialProjects);
  }
  const folders = initialFolders;
  const prefs = useLibraryPrefs();
  const { layout, sortKey, direction, openIds } = prefs;
  const screen = useLibraryScreen();
  const query = screen.query;
  const status = screen.status;
  const view = useMemo<LibraryView>(() => {
    const storedView = screen.view;
    return storedView.kind === "folder" && !initialFolders.some((folder) => folder.id === storedView.id) ? { kind: "all" } : storedView;
  }, [screen.view, initialFolders]);
  const [selected, setSelected] = useState<string[]>([]);
  const [menu, setMenu] = useState<Menu>(null);
  const [railOpen, setRailOpen] = useState(false);
  const [moveTarget, setMoveTarget] = useState<string>("");
  const [moving, setMoving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [drag, setDrag] = useState<{ kind: "projects"; ids: string[] } | { kind: "folder"; id: string } | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [space, setSpace] = useState<"creation" | "studio">("creation");

  const counts = useMemo(() => folderCounts(projects, folders), [projects, folders]);
  const visible = useMemo(
    () =>
      visibleProjects(
        projects.filter((project) => (space === "studio" ? project.kind === "montage" : project.kind !== "montage")),
        view,
        query,
        status,
        sortKey,
        direction,
      ),
    [projects, space, view, query, status, sortKey, direction],
  );
  const visibleIds = visible.map((project) => project.id);
  const chosen = selected.filter((id) => visibleIds.includes(id));
  const crumbs = view.kind === "folder" ? breadcrumb(view.id, folders) : [];
  const title = view.kind === "folder" ? (folders.find((folder) => folder.id === view.id)?.name ?? "Dossier") : VIEW_LABELS[view.kind];
  const parentById = useMemo(() => new Map(folders.map((folder) => [folder.id, folder.parentId])), [folders]);

  const chooseView = (next: LibraryView) => {
    writeScreen({ view: next });
    setMenu(null);
    setRailOpen(false);
  };

  const toggleOpen = (id: string) => writePrefs({ openIds: openIds.includes(id) ? openIds.filter((item) => item !== id) : [...openIds, id] });

  const refresh = () => router.refresh();

  const createFolder = async (parentId: string | null) => {
    const name = await modal.ask({
      title: parentId ? "Nouveau sous-dossier" : "Nouveau dossier",
      body: "Le nom est comparé sans tenir compte des accents ni de la casse.",
      confirmLabel: "Créer",
      field: { label: "Nom", initialValue: "", minLength: FOLDER_NAME_LIMITS.min, maxLength: FOLDER_NAME_LIMITS.max },
    });
    if (!name) return;
    const response = await fetch("/api/folders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, parentId }),
    });
    if (!response.ok) {
      await modal.error({ title: "Dossier non créé", body: await apiError(response, "Le dossier n'a pas pu être créé.") });
      return;
    }
    if (parentId && !openIds.includes(parentId)) writePrefs({ openIds: [...openIds, parentId] });
    refresh();
  };

  const renameFolder = async (folder: ProjectFolder) => {
    const name = await modal.ask({
      title: "Renommer le dossier",
      body: "Les projets qu'il contient restent à leur place.",
      confirmLabel: "Renommer",
      field: { label: "Nom", initialValue: folder.name, minLength: FOLDER_NAME_LIMITS.min, maxLength: FOLDER_NAME_LIMITS.max },
    });
    if (!name || name === folder.name) return;
    const response = await fetch(`/api/folders/${folder.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, expectedUpdatedAt: folder.updatedAt }),
    });
    if (!response.ok) {
      await modal.error({ title: "Nom refusé", body: await apiError(response, "Le dossier n'a pas pu être renommé.") });
      return;
    }
    refresh();
  };

  const deleteFolder = async (folder: ProjectFolder) => {
    const confirmed = await modal.destructive({
      title: `Supprimer « ${folder.name} » ?`,
      body: "Les projets et les sous-dossiers remontent au niveau supérieur. Rien n'est effacé.",
      confirmLabel: "Supprimer le dossier",
    });
    if (!confirmed) return;
    const response = await fetch(`/api/folders/${folder.id}`, { method: "DELETE" });
    if (!response.ok) {
      await modal.error({ title: "Suppression refusée", body: await apiError(response, "Le dossier n'a pas pu être supprimé.") });
      return;
    }
    if (view.kind === "folder" && view.id === folder.id) writeScreen({ view: { kind: "all" } });
    refresh();
  };

  const moveFolder = async (folder: ProjectFolder, parentId: string | null) => {
    const response = await fetch(`/api/folders/${folder.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ parentId, expectedUpdatedAt: folder.updatedAt }),
    });
    if (!response.ok) {
      await modal.error({ title: "Déplacement refusé", body: await apiError(response, "Le dossier n'a pas pu être déplacé.") });
      return;
    }
    refresh();
  };

  const askDestination = async (ids: string[]) => {
    const current = projects.find((project) => project.id === ids[0])?.folderId ?? "";
    const destination = await modal.ask({
      title: ids.length > 1 ? "Déplacer la sélection" : "Déplacer le projet",
      body: "Choisis le dossier de destination. Le contenu de la vidéo ne change pas.",
      confirmLabel: "Déplacer",
      choice: {
        label: "Destination",
        initialValue: current ?? "",
        options: [{ value: "", label: "Non classés" }, ...folders.map((folder) => ({ value: folder.id, label: folder.name }))],
      },
    });
    if (destination === null) return;
    await moveProjects(ids, destination === "" ? null : destination);
  };

  const moveProjects = async (ids: string[], folderId = moveTarget === "" ? null : moveTarget) => {
    if (ids.length === 0 || moving) return;
    setMoving(true);
    const response = await fetch("/api/projects/move", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectIds: ids, folderId }),
    });
    setMoving(false);
    if (!response.ok) {
      setDrag(null);
      setOver(null);
      await modal.error({ title: "Classement refusé", body: await apiError(response, "Les projets n'ont pas été déplacés.") });
      return;
    }
    setProjects((current) => current.map((project) => (ids.includes(project.id) ? { ...project, folderId } : project)));
    setSelected([]);
    setMenu(null);
    setDrag(null);
    setOver(null);
    refresh();
  };

  const endDrag = () => {
    setDrag(null);
    setOver(null);
  };

  const dropAllowed = (target: string) => {
    if (!drag) return false;
    if (drag.kind === "projects") return target === "unsorted" || folders.some((folder) => folder.id === target);
    return folderDropAllowed(drag.id, target === "root" || target === "unsorted" ? null : target, folders);
  };

  const onDropTarget = async (target: string) => {
    if (!drag || !dropAllowed(target)) {
      endDrag();
      return;
    }
    const current = drag;
    endDrag();
    if (current.kind === "projects") {
      await moveProjects(current.ids, target === "unsorted" ? null : target);
      return;
    }
    const folder = folders.find((item) => item.id === current.id);
    if (folder) await moveFolder(folder, target === "root" || target === "unsorted" ? null : target);
  };

  const applyFlags = async (ids: string[], patch: { favorite?: boolean; archived?: boolean }, confirmation?: { title: string; body: string }) => {
    if (ids.length === 0) return;
    if (confirmation && !(await modal.confirm({ ...confirmation, confirmLabel: "Confirmer" }))) return;
    const response = await fetch("/api/projects/flags", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectIds: ids, ...patch }),
    });
    if (!response.ok) {
      await modal.error({ title: "Opération refusée", body: await apiError(response, "Les projets n'ont pas été mis à jour.") });
      return;
    }
    setProjects((current) => current.map((project) => {
      if (!ids.includes(project.id)) return project;
      return {
        ...project,
        favorite: patch.favorite ?? project.favorite,
        archivedAt: patch.archived === true ? project.archivedAt ?? new Date().toISOString() : patch.archived === false ? null : project.archivedAt,
      };
    }));
    setSelected([]);
    setMenu(null);
    refresh();
  };

  const removeProjects = async (ids: string[]) => {
    if (ids.length === 0 || deleting) return;
    const topics = ids.map((id) => projects.find((project) => project.id === id)?.topic ?? "projet");
    const copy = deletionConfirm(topics);
    if (!(await modal.destructive({ ...copy, confirmLabel: "Supprimer définitivement", cancelLabel: "Annuler" }))) return;
    setDeleting(true);
    setMenu(null);
    try {
      const response = await fetch("/api/projects/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectIds: ids }),
      });
      if (response.status === 401) {
        router.replace("/connexion");
        return;
      }
      if (!response.ok) {
        await modal.error({ title: "Suppression refusée", body: await apiError(response, "Aucun projet n'a été supprimé.") });
        return;
      }
      const data = (await response.json()) as { deleted?: string[]; notFound?: string[]; inProgress?: string[]; failed?: string[] };
      const deleted = data.deleted ?? [];
      setProjects((current) => current.filter((project) => !deleted.includes(project.id)));
      setSelected((current) => current.filter((id) => !deleted.includes(id)));
      const remainder = deletionRemainder({
        deleted,
        notFound: data.notFound ?? [],
        inProgress: data.inProgress ?? [],
        failed: data.failed ?? [],
      });
      refresh();
      if (remainder) await modal.error({ title: "Suppression incomplète", body: remainder });
    } catch {
      await modal.error({ title: "Suppression impossible", body: "La connexion au serveur a échoué. Vérifie ta connexion et réessaie." });
    } finally {
      setDeleting(false);
    }
  };

  const renderTree = (parentId: string | null, depth: number) =>
    childFolders(folders, parentId).map((folder) => {
      const children = childFolders(folders, folder.id);
      const open = openIds.includes(folder.id);
      const active = view.kind === "folder" && view.id === folder.id;
      return (
        <div key={folder.id}>
          <div
            className={`flex items-center gap-1 rounded-md pr-1 ${over === folder.id ? "bg-hover ring-1 ring-accent" : ""} ${active ? "text-ink" : "text-muted"}`}
            onDragOver={(event) => {
              if (!dropAllowed(folder.id)) return;
              event.preventDefault();
              setOver(folder.id);
            }}
            onDrop={(event) => {
              event.preventDefault();
              void onDropTarget(folder.id);
            }}
          >
            <button type="button" className="grid size-7 place-items-center rounded-md hover:text-ink" aria-label={open ? "Replier" : "Déplier"} onClick={() => toggleOpen(folder.id)} disabled={children.length === 0}>
              <ChevronRight className={`size-3.5 transition-transform ${open ? "rotate-90" : ""} ${children.length === 0 ? "opacity-0" : ""}`} aria-hidden />
            </button>
            <button
              type="button"
              draggable
              className="flex min-w-0 flex-1 items-center gap-2 py-1.5 text-left text-sm hover:text-ink"
              onClick={() => chooseView({ kind: "folder", id: folder.id })}
              onDragStart={() => setDrag({ kind: "folder", id: folder.id })}
              onDragEnd={endDrag}
            >
              <Folder className="size-4 shrink-0" aria-hidden />
              <span className="truncate">{folder.name}</span>
              <span className="ml-auto text-xs text-quiet">{counts.get(folder.id) ?? 0}</span>
            </button>
            <button type="button" className="grid size-7 place-items-center rounded-md hover:bg-black hover:text-ink" aria-label={`Actions pour ${folder.name}`} onClick={() => setMenu(menu?.kind === "folder" && menu.id === folder.id ? null : { kind: "folder", id: folder.id })}>
              <MoreHorizontal className="size-4" aria-hidden />
            </button>
          </div>
          {menu?.kind === "folder" && menu.id === folder.id ? (
            <FolderMenu
              folder={folder}
              folders={folders}
              parentById={parentById}
              onCreate={() => createFolder(folder.id)}
              onRename={() => renameFolder(folder)}
              onDelete={() => deleteFolder(folder)}
              onMove={(parentId) => moveFolder(folder, parentId)}
            />
          ) : null}
          {open ? <div className="ml-3 border-l border-line pl-1">{renderTree(folder.id, depth + 1)}</div> : null}
        </div>
      );
    });

  const rail = (
    <nav aria-label="Classement" className="flex flex-col gap-1">
      {(
        [
          ["all", "Projets"],
          ["catalog", "Tous les projets"],
          ["favorites", "Favoris"],
          ["archives", "Archives"],
        ] as const
      ).map(([kind, label]) => (
        <button
          key={kind}
          type="button"
          className={`rounded-md px-3 py-2 text-left text-sm ${over === kind ? "ring-1 ring-accent" : ""} ${view.kind === kind ? "bg-hover text-ink" : "text-muted hover:text-ink"}`}
          onClick={() => chooseView({ kind })}
          onDragOver={(event) => {
            if (kind !== "all" || !dropAllowed("unsorted")) return;
            event.preventDefault();
            setOver("all");
          }}
          onDrop={(event) => {
            if (kind !== "all") return;
            event.preventDefault();
            void onDropTarget("unsorted");
          }}
        >
          {label}
        </button>
      ))}
      <div className="mt-4 flex items-center justify-between px-3">
        <p
          className={`text-xs tracking-wide text-quiet uppercase ${over === "root" ? "text-accent" : ""}`}
          onDragOver={(event) => {
            if (!dropAllowed("root")) return;
            event.preventDefault();
            setOver("root");
          }}
          onDrop={(event) => {
            event.preventDefault();
            void onDropTarget("root");
          }}
        >
          Dossiers
        </p>
        <button type="button" className="text-muted hover:text-accent" aria-label="Nouveau dossier" onClick={() => createFolder(view.kind === "folder" ? view.id : null)}>
          <FolderPlus className="size-4" aria-hidden />
        </button>
      </div>
      {renderTree(null, 0)}
    </nav>
  );

  const newHref =
    space === "studio"
      ? view.kind === "folder"
        ? `/montages/nouveau?dossier=${view.id}&nom=${encodeURIComponent(title)}`
        : "/montages/nouveau"
      : view.kind === "folder"
        ? `/projets/nouveau?dossier=${view.id}&nom=${encodeURIComponent(title)}`
        : "/projets/nouveau";

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-4xl font-normal tracking-[-0.04em] md:text-5xl">{space === "studio" ? "Studio de montage" : "Création vidéo"}</h1>
          <p className="mt-2 text-sm text-muted">
            {space === "studio"
              ? "Assemble des médias importés ou existants, sans génération IA."
              : "Script, voix, avatar et rendu classique."}
          </p>
          <div className="mt-3 flex gap-2">
            <button type="button" className={`${space === "creation" ? buttonPrimary : buttonSecondary} min-h-8 px-3 text-xs`} onClick={() => setSpace("creation")}>
              Création vidéo
            </button>
            <button type="button" className={`${space === "studio" ? buttonPrimary : buttonSecondary} min-h-8 px-3 text-xs`} onClick={() => setSpace("studio")}>
              Studio de montage
            </button>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href={space === "studio" ? (view.kind === "folder" ? `/montages/nouveau?dossier=${view.id}&nom=${encodeURIComponent(title)}` : "/montages/nouveau") : newHref} className={buttonPrimary}>
            <Plus className="size-4" aria-hidden />
            {space === "studio" ? "Nouveau montage" : "Nouveau projet"}
          </Link>
        </div>
      </div>
      <div className="lg:grid lg:grid-cols-[16rem_minmax(0,1fr)] lg:gap-8">
        <div className="hidden lg:block">{rail}</div>
        {railOpen ? (
          <div className="fixed inset-0 z-20 bg-black/80 lg:hidden" onClick={() => setRailOpen(false)}>
            <div className="h-full w-[min(20rem,88vw)] overflow-y-auto border-r border-line bg-black p-4" onClick={(event) => event.stopPropagation()}>
              {rail}
            </div>
          </div>
        ) : null}
        <section>
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <button type="button" className={`${buttonSecondary} lg:hidden`} onClick={() => setRailOpen(true)}>
              Dossiers
            </button>
            <nav aria-label="Fil d'Ariane" className="flex min-w-0 flex-wrap items-center gap-1 text-sm text-muted">
              <button type="button" className="hover:text-ink" onClick={() => chooseView({ kind: "all" })}>
                Projets
              </button>
              {crumbs.map((crumb) => (
                <span key={crumb.id} className="flex items-center gap-1">
                  <ChevronRight className="size-3.5" aria-hidden />
                  <button type="button" className="hover:text-ink" onClick={() => chooseView({ kind: "folder", id: crumb.id })}>
                    {crumb.name}
                  </button>
                </span>
              ))}
              {view.kind !== "folder" && view.kind !== "all" ? (
                <span className="flex items-center gap-1">
                  <ChevronRight className="size-3.5" aria-hidden />
                  <span className="text-ink">{title}</span>
                </span>
              ) : null}
            </nav>
          </div>
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <h2 className="mr-auto text-xl">{title}</h2>
            <p className="text-sm text-muted">{visible.length > 1 ? `${visible.length} projets` : `${visible.length} projet`}</p>
          </div>
          <div className="mb-4 flex flex-col gap-2 sm:flex-row">
            <label className="relative min-w-0 flex-1">
              <span className="sr-only">Rechercher</span>
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-quiet" aria-hidden />
              <input value={query} onChange={(event) => writeScreen({ query: event.target.value })} placeholder="Rechercher un sujet" className="h-10 w-full rounded-lg border border-line bg-black pr-3 pl-9 text-sm outline-none focus:border-accent" />
            </label>
            <Select className="sm:w-44" aria-label="Statut" value={status} onChange={(event) => writeScreen({ status: event.target.value as ProjectStatus | "all" })}>
              <option value="all">Tous les statuts</option>
              {PROJECT_STATUSES.map((item) => (
                <option key={item} value={item}>{STATUS_LABELS[item]}</option>
              ))}
            </Select>
            <Select className="sm:w-48" aria-label="Tri" value={`${sortKey}:${direction}`} onChange={(event) => {
              const [key, dir] = event.target.value.split(":");
              if (key === "topic" || key === "createdAt" || key === "updatedAt") writePrefs({ sortKey: key, direction: dir === "asc" ? "asc" : "desc" });
            }}>
              <option value="topic:asc">Nom A → Z</option>
              <option value="topic:desc">Nom Z → A</option>
              <option value="createdAt:desc">Création, récent</option>
              <option value="createdAt:asc">Création, ancien</option>
              <option value="updatedAt:desc">Modification, récent</option>
              <option value="updatedAt:asc">Modification, ancien</option>
            </Select>
            <div className="flex rounded-lg border border-line p-0.5">
              <button type="button" className={`rounded-md px-3 py-1.5 text-sm ${layout === "list" ? "bg-hover text-ink" : "text-muted"}`} onClick={() => writePrefs({ layout: "list" })}>Liste</button>
              <button type="button" className={`rounded-md px-3 py-1.5 text-sm ${layout === "grid" ? "bg-hover text-ink" : "text-muted"}`} onClick={() => writePrefs({ layout: "grid" })}>Grille</button>
            </div>
          </div>
          {chosen.length > 0 ? (
            <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2">
              <p className="text-sm">{chosen.length} sélectionné{chosen.length > 1 ? "s" : ""}</p>
              <Select className="sm:w-56" aria-label="Dossier de destination" value={moveTarget} onChange={(event) => setMoveTarget(event.target.value)}>
                <option value="">Non classés</option>
                {folders.map((folder) => (
                  <option key={folder.id} value={folder.id}>{folder.name}</option>
                ))}
              </Select>
              <button type="button" className={buttonSecondary} disabled={moving} onClick={() => moveProjects(chosen)}>Déplacer</button>
              <button type="button" className={buttonSecondary} onClick={() => applyFlags(chosen, { favorite: true })}>Favori</button>
              <button type="button" className={buttonSecondary} onClick={() => applyFlags(chosen, { archived: true }, { title: "Archiver la sélection ?", body: "Les projets quittent les vues actives. Leur dossier d'origine est conservé." })}>Archiver</button>
              {view.kind === "archives" ? (
                <button type="button" className={buttonSecondary} onClick={() => applyFlags(chosen, { archived: false }, { title: "Restaurer la sélection ?", body: "Les projets redeviennent visibles dans leur dossier d'origine." })}>Restaurer</button>
              ) : null}
              <button type="button" className={buttonDanger} disabled={deleting} onClick={() => removeProjects(chosen)}>{deleting ? "Suppression…" : "Supprimer"}</button>
              <button type="button" className="text-sm text-muted hover:text-ink" onClick={() => setSelected([])}>Annuler</button>
            </div>
          ) : null}
          {visible.length === 0 ? (
            <div className="flex flex-col items-center gap-3 px-6 py-16 text-center">
              <Clapperboard className="size-6 text-quiet" aria-hidden />
              <p className="text-sm font-medium">{query ? "Aucun résultat" : "Aucun projet ici"}</p>
              <p className="max-w-sm text-sm text-muted">{query ? "Essaie un autre mot, ou retire le filtre de statut." : "Les projets de cette vue apparaîtront ici."}</p>
            </div>
          ) : layout === "list" ? (
            <ul className="divide-y divide-line rounded-lg border border-line">
              <li className="flex items-center gap-3 px-4 py-2 text-xs text-quiet">
                <input type="checkbox" aria-label="Sélectionner les projets affichés" checked={visibleIds.length > 0 && chosen.length === visibleIds.length} onChange={() => setSelected(chosen.length === visibleIds.length ? [] : visibleIds)} />
                Affichés
              </li>
              {visible.map((project) => (
                <li
                key={project.id}
                draggable
                className="flex items-center gap-3 px-4 py-3"
                onDragStart={() => setDrag({ kind: "projects", ids: chosen.includes(project.id) ? chosen : [project.id] })}
                onDragEnd={endDrag}
              >
                  <input type="checkbox" aria-label={`Sélectionner ${project.topic}`} checked={chosen.includes(project.id)} onChange={() => setSelected(selectionWithin(selected, visibleIds, project.id))} />
                  <Link href={`/projets/${project.id}`} className="min-w-0 flex-1">
                    <p className="flex items-center gap-2 truncate text-sm font-medium">
                      {project.favorite ? <Star className="size-3.5 fill-accent text-accent" aria-label="Favori" /> : null}
                      {project.topic}
                      {project.kind === "montage" ? <span className="rounded-full border border-line px-1.5 text-[10px] font-normal text-muted">Montage</span> : null}
                    </p>
                    <p className="mt-1 truncate text-xs text-muted">{toneLabel(project.tone)} · {durationLabel(project.duration)} · {project.formats.join(", ")} · {formatDate(project.createdAt)}</p>
                  </Link>
                  <ProjectStatusBadge status={project.status} />
                  <button type="button" className="grid size-8 place-items-center rounded-md text-muted hover:bg-hover hover:text-ink" aria-label={`Actions pour ${project.topic}`} onClick={() => setMenu(menu?.kind === "project" && menu.id === project.id ? null : { kind: "project", id: project.id })}>
                    <MoreHorizontal className="size-4" aria-hidden />
                  </button>
                  <button type="button" className="grid size-8 place-items-center rounded-md text-muted hover:bg-hover hover:text-accent" aria-label={project.favorite ? "Retirer des favoris" : "Ajouter aux favoris"} onClick={() => applyFlags([project.id], { favorite: !project.favorite })}>
                    <Star className={`size-4 ${project.favorite ? "fill-accent text-accent" : ""}`} aria-hidden />
                  </button>
                  {menu?.kind === "project" && menu.id === project.id ? (
                    <span className="flex gap-2 text-sm">
                      <button type="button" className="text-muted hover:text-ink" onClick={() => askDestination([project.id])}>Déplacer</button>
                      {project.archivedAt ? (
                        <button type="button" className="text-muted hover:text-ink" onClick={() => applyFlags([project.id], { archived: false }, { title: "Restaurer ce projet ?", body: "Il réapparaît dans son dossier d'origine." })}>Restaurer</button>
                      ) : (
                        <button type="button" className="text-muted hover:text-ink" onClick={() => applyFlags([project.id], { archived: true }, { title: "Archiver ce projet ?", body: "Il quitte les vues actives. Son dossier est conservé." })}>Archiver</button>
                      )}
                      <button type="button" className="text-danger hover:text-ink" onClick={() => removeProjects([project.id])}>Supprimer</button>
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {visible.map((project) => {
                const picture = project.thumbnail;
                return (
                  <li key={project.id} draggable className="flex flex-col overflow-hidden rounded-lg border border-line bg-black" onDragStart={() => setDrag({ kind: "projects", ids: chosen.includes(project.id) ? chosen : [project.id] })} onDragEnd={endDrag}>
                    <div className="flex items-center gap-2 px-2 py-1.5">
                      <input type="checkbox" aria-label={`Sélectionner ${project.topic}`} checked={chosen.includes(project.id)} onChange={() => setSelected(selectionWithin(selected, visibleIds, project.id))} />
                      <button type="button" className="ml-auto grid size-7 place-items-center rounded-md text-muted hover:text-accent" aria-label={project.favorite ? "Retirer des favoris" : "Ajouter aux favoris"} onClick={() => applyFlags([project.id], { favorite: !project.favorite })}>
                        <Star className={`size-4 ${project.favorite ? "fill-accent text-accent" : ""}`} aria-hidden />
                      </button>
                      <button type="button" className="grid size-7 place-items-center rounded-md text-muted hover:bg-hover hover:text-ink" aria-label={`Actions pour ${project.topic}`} onClick={() => setMenu(menu?.kind === "project" && menu.id === project.id ? null : { kind: "project", id: project.id })}>
                        <MoreHorizontal className="size-4" aria-hidden />
                      </button>
                    </div>
                    {menu?.kind === "project" && menu.id === project.id ? (
                      <div className="flex gap-2 px-2 pb-1 text-sm">
                        <button type="button" className="text-muted hover:text-ink" onClick={() => askDestination([project.id])}>Déplacer</button>
                        {project.archivedAt ? (
                          <button type="button" className="text-muted hover:text-ink" onClick={() => applyFlags([project.id], { archived: false }, { title: "Restaurer ce projet ?", body: "Il réapparaît dans son dossier d'origine." })}>Restaurer</button>
                        ) : (
                          <button type="button" className="text-muted hover:text-ink" onClick={() => applyFlags([project.id], { archived: true }, { title: "Archiver ce projet ?", body: "Il quitte les vues actives. Son dossier est conservé." })}>Archiver</button>
                        )}
                        <button type="button" className="text-danger hover:text-ink" onClick={() => removeProjects([project.id])}>Supprimer</button>
                      </div>
                    ) : null}
                    <Link href={`/projets/${project.id}`} className="flex h-36 items-end justify-center bg-surface">
                      {picture ? (
                        <Image src={picture} alt="" width={480} height={480} className="h-auto max-h-36 w-auto max-w-full object-contain object-bottom" style={{ width: "auto", height: "auto" }} />
                      ) : (
                        <Clapperboard className="mb-10 size-6 text-quiet" aria-hidden />
                      )}
                    </Link>
                    <div className="flex flex-col gap-1 border-t border-line px-2 py-2">
                      <p className="truncate text-sm font-medium text-ink">
                        {project.topic}
                        {project.kind === "montage" ? <span className="ml-2 rounded-full border border-line px-1.5 text-[10px] font-normal text-muted">Montage</span> : null}
                      </p>
                      <p className="truncate text-xs text-muted">{formatDate(project.updatedAt)}</p>
                      <ProjectStatusBadge status={project.status} />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

function FolderMenu({
  folder,
  folders,
  parentById,
  onCreate,
  onRename,
  onDelete,
  onMove,
}: {
  folder: ProjectFolder;
  folders: ProjectFolder[];
  parentById: Map<string, string | null>;
  onCreate: () => void;
  onRename: () => void;
  onDelete: () => void;
  onMove: (parentId: string | null) => void;
}) {
  const [parentId, setParentId] = useState(folder.parentId ?? "");
  const extra = levelsBelow(folder.id, folders);
  const destinations = folders.filter((item) => {
    if (item.id === folder.id) return false;
    const placed = canPlaceFolder(folder.id, item.id, parentById);
    return placed.ok && placed.depth + extra <= MAX_FOLDER_DEPTH;
  });
  return (
    <div className="mb-2 ml-8 flex flex-col gap-1 rounded-md border border-line bg-black p-2 text-sm">
      <button type="button" className="rounded px-2 py-1 text-left hover:bg-hover" onClick={onCreate}>Nouveau sous-dossier</button>
      <button type="button" className="rounded px-2 py-1 text-left hover:bg-hover" onClick={onRename}>Renommer</button>
      <label className="px-2 pt-1 text-xs text-quiet">Déplacer vers</label>
      <Select aria-label={`Destination de ${folder.name}`} value={parentId ?? ""} onChange={(event) => setParentId(event.target.value)}>
        <option value="">Racine</option>
        {destinations.map((item) => (
          <option key={item.id} value={item.id}>{item.name}</option>
        ))}
      </Select>
      <button type="button" className="rounded px-2 py-1 text-left hover:bg-hover" onClick={() => onMove(parentId === "" ? null : parentId)}>Déplacer le dossier</button>
      <button type="button" className="rounded px-2 py-1 text-left text-danger hover:bg-hover" onClick={onDelete}>Supprimer</button>
    </div>
  );
}
