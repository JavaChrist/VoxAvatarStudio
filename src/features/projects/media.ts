// Bibliothèque et résolution des médias réutilisables (LOT 01C). Lecture seule : aucune écriture, aucune copie.
// Les éléments listés sont déclarés dans les métadonnées ; l'existence physique se vérifie à la résolution.

import type { Background } from "../backgrounds/schema.ts";
import type { Music } from "../music/schema.ts";
import type { Signature } from "../signatures/schema.ts";
import { isRenderFilePath, renderContentType } from "./backdrop.ts";
import type { ProjectRender } from "./render.ts";
import { VIDEO_FORMATS, type Project } from "./schema.ts";
import { type ClipType, type MediaRef, readMediaRef } from "./timeline.ts";
import { CHARACTER_LABELS, DEFAULT_APPEARANCE, appearanceCharacter, outfitPose } from "./appearance.ts";
import { isVoiceStale } from "./voice.ts";

export const MEDIA_LIBRARY_LIMIT = 200;
export const RESOLVE_MAX_ITEMS = 30;
export const MEDIA_URL_TTL_SECONDS = 15 * 60;
export const MAX_RESOLVE_BYTES = 32 * 1024;
export const MEDIA_NO_STORE = "private, no-store";
const MEDIA_HEADERS = { "Cache-Control": MEDIA_NO_STORE } as const;
const LOGO_FILE = /^[A-Za-z0-9._-]{1,200}$/;

const STORED_ID = /^[A-Za-z0-9]{1,64}$/;
const LEGACY_RENDER = /^projects\/[A-Za-z0-9]{1,64}\/render-(9x16|4x5|1x1)\.(mp4|webm)$/;
const ALLOWED_CLIP_TYPES = new Set<ClipType>(["video", "image", "audio", "title", "signature"]);

export type ReferenceStability = "replaceable" | "distinct_path";
export type MediaPresence = "declared" | "verified";
export type MediaCategory = "voice" | "avatar" | "insert" | "render" | "override_logo" | "import" | "music" | "background" | "signature";

export type TimelineRole = "soundtrack" | "sequence_background" | "signature";

export type ResolveStatus =
  | "ok"
  | "invalid_ref"
  | "source_unavailable"
  | "media_unbound"
  | "file_missing"
  | "incompatible"
  | "media_replaced"
  | "generation_unavailable"
  | "storage_unavailable";

export interface StorageObjectMeta {
  exists: boolean;
  generation: string | null;
}

export interface MediaUser {
  uid: string;
}

export interface MediaLibraryItem {
  id: string;
  category: MediaCategory;
  label: string;
  /** Usages collables en Timeline v1. Vide : listé, non collable comme clip MediaRef. */
  clipTypes: ClipType[];
  presence: "declared";
  /** replaceable : même chemin réécrit à une régénération. distinct_path : identifiant dans le chemin, pas une garantie d'immuabilité. */
  referenceStability: ReferenceStability;
  /** Usages Timeline hors MediaRef projet (bibliothèques existantes). */
  timelineRoles: TimelineRole[];
  /** true : une empreinte GCS peut détecter un remplacement. */
  versionable: boolean;
  sourceProjectId?: string;
  /** Nom du projet source, pour les dossiers de la bibliothèque Montage. */
  sourceProjectTopic?: string;
  archived?: boolean;
  /** Vidéo d'avatar : personnage filmé, vignette publique de sa tenue et date de génération, pour la reconnaître sans la lire. */
  character?: string;
  thumbnail?: string;
  createdAt?: string;
  voiceStale?: boolean;
  durationSeconds?: number | null;
  media?: MediaRef;
  signatureId?: string;
  /** Répliques et alignement vocal du projet source, collables comme sous-titres modifiables. */
  captionCues?: { start: number; end: number; text: string }[];
  /** Vrai : sous-titres déjà incrustés dans le fichier (rendu / avatar). Le bouton Studio ne les retire pas. */
  bakedCaptions?: boolean;
  /** Textes enregistrés de la carte de fin, pour l'aperçu Studio. */
  signatureContent?: {
    displayName: string;
    tagline: string;
    website: string;
    handle: string;
    qrUrl: string;
  };
  /** Uniquement si le rendu l'a déclaré. */
  transparent?: boolean;
  /** Présent si le MediaRef ne peut pas être résolu (chemin illisible). L'élément reste listé, non collable. */
  unusableReason?: string;
}

export interface MediaLibraryResponse {
  presence: "declared";
  truncated: boolean;
  items: MediaLibraryItem[];
}

export interface ResolveRequestItem {
  clipType: ClipType;
  media?: MediaRef;
  signatureId?: string;
  backgroundId?: string;
  invalid?: boolean;
}

export interface ResolveItemResult {
  status: ResolveStatus;
  clipType: ClipType;
  presence?: MediaPresence;
  referenceStability?: ReferenceStability;
  voiceStale?: boolean;
  media?: MediaRef;
  signatureId?: string;
  generation?: string;
  background?: ResolveItemResult;
  musicId?: string;
  backgroundId?: string;
  url?: string;
  expiresAt?: string;
}

export interface MediaListDeps {
  getProject: (uid: string, id: string) => Promise<Project | null>;
  listProjects: (uid: string) => Promise<Project[]>;
  listMusic: (uid: string) => Promise<Music[]>;
  listBackgrounds: (uid: string) => Promise<Background[]>;
  listSignatures: (uid: string) => Promise<Signature[]>;
}

export interface MediaResolveDeps {
  getProject: (uid: string, id: string) => Promise<Project | null>;
  getSignature: (uid: string, id: string) => Promise<Signature | null>;
  getMusic: (uid: string, id: string) => Promise<Music | null>;
  getBackground: (uid: string, id: string) => Promise<Background | null>;
  fileMeta: (path: string) => Promise<StorageObjectMeta>;
  signRead: (path: string, ttlSeconds: number, contentType: string) => Promise<{ url: string; expiresAt: string }>;
}

export type HttpJson = { status: number; body: unknown; headers: { "Cache-Control": typeof MEDIA_NO_STORE } };

export function mediaHttp(status: number, body: unknown): HttpJson {
  return { status, body, headers: MEDIA_HEADERS };
}

export function toMediaResponse(result: HttpJson): Response {
  return Response.json(result.body, { status: result.status, headers: result.headers });
}

interface DeclaredMedia {
  role: Exclude<MediaCategory, "music" | "background" | "signature">;
  contentType: string;
  stability: ReferenceStability;
  durationSeconds?: number | null;
  voiceStale?: boolean;
}

function declaredRef(projectId: string, storagePath: string): { media?: MediaRef; unusableReason?: string } {
  const issues: string[] = [];
  const media = readMediaRef({ kind: "ref", projectId, storagePath }, issues, "média");
  if (!media) {
    return { unusableReason: issues[0] ?? "Ce chemin de fichier n'est pas une référence utilisable." };
  }
  return { media };
}

function nameFr(a: string, b: string) {
  return a.localeCompare(b, "fr");
}

function isOwnedPrefixPath(root: string, id: string, path: string): boolean {
  if (!STORED_ID.test(id) || typeof path !== "string") return false;
  if (path.includes("\0") || path.includes("%") || path.includes("\\") || path.includes("..")) return false;
  if (path.includes("//") || path.startsWith("/") || path.includes(":")) return false;
  const prefix = `${root}/${id}/`;
  if (!path.startsWith(prefix)) return false;
  return LOGO_FILE.test(path.slice(prefix.length));
}

/** Chemin de logo réellement sous signatures/{id}/, sans traversée ni URL. */
export function isOwnedSignatureLogoPath(signatureId: string, path: string): boolean {
  return isOwnedPrefixPath("signatures", signatureId, path);
}

export function isOwnedMusicPath(musicId: string, path: string): boolean {
  return isOwnedPrefixPath("music", musicId, path);
}

export function isOwnedBackgroundPath(backgroundId: string, path: string): boolean {
  return isOwnedPrefixPath("backgrounds", backgroundId, path);
}

export function renderPathStability(projectId: string, path: string): ReferenceStability {
  if (LEGACY_RENDER.test(path)) return "replaceable";
  if (isRenderFilePath(projectId, path) && path.includes("/renders/")) return "distinct_path";
  return "replaceable";
}

export function declaredMedia(project: Project, storagePath: string): DeclaredMedia | null {
  const voice = project.voice;
  if (voice && voice.storagePath === storagePath) {
    return {
      role: "voice",
      contentType: "audio/mpeg",
      stability: "replaceable",
      durationSeconds: voice.durationSeconds,
      voiceStale: isVoiceStale(voice, project.script, project.appearance, project.partner),
    };
  }
  for (const format of VIDEO_FORMATS) {
    const avatar = project.avatars[format];
    if (avatar?.state === "done" && avatar.storagePath === storagePath) {
      return { role: "avatar", contentType: "video/mp4", stability: "replaceable", durationSeconds: avatar.durationSeconds };
    }
  }
  for (const insert of Object.values(project.inserts)) {
    if (insert.storagePath === storagePath) {
      return { role: "insert", contentType: insert.contentType, stability: "distinct_path" };
    }
  }
  const logo = project.signatureOverride?.logo;
  if (logo && logo.storagePath === storagePath) {
    return { role: "override_logo", contentType: logo.contentType, stability: "distinct_path" };
  }
  for (const imported of Object.values(project.imports ?? {})) {
    if (imported.storagePath === storagePath) {
      return {
        role: "import",
        contentType: imported.contentType,
        stability: "distinct_path",
        durationSeconds: imported.durationSeconds,
      };
    }
  }
  for (const render of project.renderLibrary) {
    if (render.state === "done" && render.storagePath === storagePath && isRenderFilePath(project.id, storagePath)) {
      return {
        role: "render",
        contentType: renderContentType(storagePath),
        stability: renderPathStability(project.id, storagePath),
        durationSeconds: render.durationSeconds ?? null,
      };
    }
  }
  return null;
}

export function clipCompatible(clipType: ClipType, role: DeclaredMedia["role"], contentType?: string): boolean {
  if (role === "import") {
    if (!contentType) return false;
    if (clipType === "video") return contentType.startsWith("video/");
    if (clipType === "image") return contentType.startsWith("image/");
    if (clipType === "audio") return contentType.startsWith("audio/");
    return false;
  }
  if (clipType === "audio") return role === "voice";
  if (clipType === "video") return role === "avatar" || role === "render";
  if (clipType === "image") return role === "insert" || role === "override_logo";
  return false;
}

function projectItems(project: Project): MediaLibraryItem[] {
  const archived = project.archivedAt !== null;
  const topic = project.topic;
  const items: MediaLibraryItem[] = [];
  const voice = project.voice;
  if (voice) {
    const ref = declaredRef(project.id, voice.storagePath);
    items.push({
      id: `voice:${project.id}`,
      category: "voice",
      label: `Voix · ${topic}`,
      clipTypes: ref.media ? ["audio"] : [],
      presence: "declared",
      referenceStability: "replaceable",
      timelineRoles: [],
      versionable: true,
      sourceProjectId: project.id,
      sourceProjectTopic: topic,
      archived,
      voiceStale: isVoiceStale(voice, project.script, project.appearance, project.partner),
      durationSeconds: voice.durationSeconds,
      captionCues: voice.scenes.map((scene, index) => ({
        start: scene.start,
        end: scene.end,
        text: project.script?.scenes[index]?.spokenText ?? `Scène ${index + 1}`,
      })),
      ...ref,
    });
  }
  for (const format of VIDEO_FORMATS) {
    const avatar = project.avatars[format];
    if (!avatar || avatar.state !== "done" || !avatar.storagePath) continue;
    const ref = declaredRef(project.id, avatar.storagePath);
    const character = CHARACTER_LABELS[appearanceCharacter({ outfit: avatar.outfit ?? "" })];
    const thumbnail = outfitPose({ outfit: avatar.outfit ?? DEFAULT_APPEARANCE.outfit, pose: avatar.pose ?? DEFAULT_APPEARANCE.pose })?.thumbnail;
    items.push({
      id: `avatar:${project.id}:${format}`,
      category: "avatar",
      label: `${character} ${format} · ${topic}`,
      clipTypes: ref.media ? ["video"] : [],
      presence: "declared",
      referenceStability: "replaceable",
      timelineRoles: [],
      versionable: true,
      sourceProjectId: project.id,
      sourceProjectTopic: topic,
      archived,
      durationSeconds: avatar.durationSeconds,
      character,
      createdAt: avatar.completedAt ?? avatar.submittedAt,
      bakedCaptions: true,
      ...(thumbnail ? { thumbnail } : {}),
      ...ref,
    });
  }
  const scenes = Object.keys(project.inserts).sort((a, b) => Number(a) - Number(b));
  for (const scene of scenes) {
    const insert = project.inserts[scene];
    if (!insert) continue;
    const ref = declaredRef(project.id, insert.storagePath);
    items.push({
      id: `insert:${project.id}:${scene}`,
      category: "insert",
      label: `Image scène ${Number(scene) + 1} · ${topic}`,
      clipTypes: ref.media ? ["image"] : [],
      presence: "declared",
      referenceStability: "distinct_path",
      timelineRoles: [],
      versionable: false,
      sourceProjectId: project.id,
      sourceProjectTopic: topic,
      archived,
      ...ref,
    });
  }
  const logo = project.signatureOverride?.logo;
  if (logo) {
    const ref = declaredRef(project.id, logo.storagePath);
    items.push({
      id: `override_logo:${project.id}`,
      category: "override_logo",
      label: `Logo de la vidéo · ${topic}`,
      clipTypes: ref.media ? ["image"] : [],
      presence: "declared",
      referenceStability: "distinct_path",
      timelineRoles: [],
      versionable: false,
      sourceProjectId: project.id,
      sourceProjectTopic: topic,
      archived,
      ...ref,
    });
  }
  for (const imported of Object.values(project.imports ?? {})) {
    const ref = declaredRef(project.id, imported.storagePath);
    items.push({
      id: `import:${project.id}:${imported.id}`,
      category: "import",
      label: imported.fileName,
      clipTypes: ref.media ? [imported.kind] : [],
      presence: "declared",
      referenceStability: "distinct_path",
      timelineRoles: [],
      versionable: false,
      sourceProjectId: project.id,
      sourceProjectTopic: topic,
      archived,
      durationSeconds: imported.durationSeconds,
      ...ref,
    });
  }
  const renders = [...project.renderLibrary].filter(
    (render): render is ProjectRender & { storagePath: string } =>
      render.state === "done" && typeof render.storagePath === "string" && isRenderFilePath(project.id, render.storagePath),
  );
  renders.sort((a, b) => b.submittedAt.localeCompare(a.submittedAt) || a.renderId.localeCompare(b.renderId));
  const seenRenders = new Set<string>();
  for (const render of renders) {
    if (seenRenders.has(render.renderId)) continue;
    seenRenders.add(render.renderId);
    const ref = declaredRef(project.id, render.storagePath);
    items.push({
      id: `render:${project.id}:${render.renderId}`,
      category: "render",
      label: `Rendu ${render.format} · ${topic}`,
      clipTypes: ref.media ? ["video"] : [],
      presence: "declared",
      referenceStability: renderPathStability(project.id, render.storagePath),
      timelineRoles: [],
      versionable: renderPathStability(project.id, render.storagePath) === "replaceable",
      sourceProjectId: project.id,
      sourceProjectTopic: topic,
      archived,
      durationSeconds: render.durationSeconds ?? null,
      bakedCaptions: render.backdrop !== "transparent",
      ...ref,
      ...(render.backdrop === "transparent" ? { transparent: true } : {}),
    });
  }
  return items;
}

function libraryAssets(music: Music[], backgrounds: Background[], signatures: Signature[]): MediaLibraryItem[] {
  const items: MediaLibraryItem[] = [];
  for (const track of [...music].sort((a, b) => nameFr(a.name, b.name))) {
    items.push({
      id: `music:${track.id}`,
      category: "music",
      label: track.name,
      clipTypes: [],
      presence: "declared",
      referenceStability: "distinct_path",
      timelineRoles: ["soundtrack"],
      versionable: false,
    });
  }
  for (const background of [...backgrounds].sort((a, b) => nameFr(a.name, b.name))) {
    items.push({
      id: `background:${background.id}`,
      category: "background",
      label: background.name,
      clipTypes: [],
      presence: "declared",
      referenceStability: "distinct_path",
      timelineRoles: ["sequence_background"],
      versionable: false,
    });
  }
  for (const signature of [...signatures].sort((a, b) => nameFr(a.name, b.name))) {
    const usable = !signature.logo || isOwnedSignatureLogoPath(signature.id, signature.logo.storagePath);
    items.push({
      id: `signature:${signature.id}`,
      category: "signature",
      label: signature.name,
      clipTypes: usable ? ["signature"] : [],
      presence: "declared",
      referenceStability: "distinct_path",
      timelineRoles: usable ? ["signature"] : [],
      versionable: false,
      ...(usable ? { signatureId: signature.id } : {}),
      signatureContent: {
        displayName: signature.displayName,
        tagline: signature.tagline,
        website: signature.website,
        handle: signature.handle,
        qrUrl: signature.qrUrl,
      },
    });
  }
  return items;
}

export function compileMediaLibrary(
  projects: Project[],
  music: Music[],
  backgrounds: Background[],
  signatures: Signature[],
  currentProjectId: string | null,
  limit = MEDIA_LIBRARY_LIMIT,
): MediaLibraryResponse {
  const current = currentProjectId ? projects.filter((project) => project.id === currentProjectId) : [];
  const others = projects
    .filter((project) => project.id !== currentProjectId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
  const items = [...current, ...others].flatMap(projectItems).concat(libraryAssets(music, backgrounds, signatures));
  return {
    presence: "declared",
    truncated: items.length > limit,
    items: items.slice(0, limit),
  };
}

export function parseListProjectId(raw: string | null): { status: "all" } | { status: "lookup"; projectId: string } | { status: "not_found" } {
  if (raw === null || raw === "") return { status: "all" };
  if (!STORED_ID.test(raw)) return { status: "not_found" };
  return { status: "lookup", projectId: raw };
}

const ITEM_KEYS = new Set(["clipType", "media", "signatureId", "backgroundId"]);
const MEDIA_KEYS = new Set(["kind", "projectId", "storagePath", "generation"]);
const BODY_KEYS = new Set(["items", "wantUrl", "soundtrack", "backgrounds"]);
const SOUNDTRACK_KEYS = new Set(["musicId"]);
const BACKGROUND_ITEM_KEYS = new Set(["backgroundId"]);

function extraKeys(value: object, allowed: Set<string>) {
  return Object.keys(value).some((key) => !allowed.has(key));
}

function readBackgroundId(clipType: ClipType, value: unknown): { ok: true; backgroundId?: string } | { ok: false } {
  if (value === undefined) return { ok: true };
  if (typeof value !== "string" || !STORED_ID.test(value)) return { ok: false };
  if (clipType === "title" || clipType === "signature") return { ok: false };
  return { ok: true, backgroundId: value };
}

export function parseResolveBody(
  raw: unknown,
): { ok: true; items: ResolveRequestItem[]; wantUrl: boolean; soundtrack?: { musicId: string }; backgrounds?: string[] } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || extraKeys(raw, BODY_KEYS)) return { ok: false, error: "invalid_input" };
  const data = raw as Record<string, unknown>;
  if (data.wantUrl !== undefined && data.wantUrl !== true && data.wantUrl !== false) return { ok: false, error: "invalid_input" };
  if (!Array.isArray(data.items)) return { ok: false, error: "invalid_input" };
  if (data.items.length < 1 || data.items.length > RESOLVE_MAX_ITEMS) return { ok: false, error: "too_many_clips" };
  let soundtrack: { musicId: string } | undefined;
  if (data.soundtrack !== undefined) {
    if (!data.soundtrack || typeof data.soundtrack !== "object" || Array.isArray(data.soundtrack) || extraKeys(data.soundtrack, SOUNDTRACK_KEYS)) {
      return { ok: false, error: "invalid_input" };
    }
    const musicId = (data.soundtrack as { musicId?: unknown }).musicId;
    if (typeof musicId !== "string" || !STORED_ID.test(musicId)) return { ok: false, error: "invalid_input" };
    soundtrack = { musicId };
  }
  let backgrounds: string[] | undefined;
  if (data.backgrounds !== undefined) {
    if (!Array.isArray(data.backgrounds) || data.backgrounds.length < 1 || data.backgrounds.length > RESOLVE_MAX_ITEMS) {
      return { ok: false, error: "invalid_input" };
    }
    backgrounds = [];
    const seen = new Set<string>();
    for (const row of data.backgrounds) {
      if (!row || typeof row !== "object" || Array.isArray(row) || extraKeys(row, BACKGROUND_ITEM_KEYS)) {
        return { ok: false, error: "invalid_input" };
      }
      const backgroundId = (row as { backgroundId?: unknown }).backgroundId;
      if (typeof backgroundId !== "string" || !STORED_ID.test(backgroundId)) return { ok: false, error: "invalid_input" };
      if (seen.has(backgroundId)) continue;
      seen.add(backgroundId);
      backgrounds.push(backgroundId);
    }
  }
  const items: ResolveRequestItem[] = [];
  for (const row of data.items) {
    if (!row || typeof row !== "object" || Array.isArray(row) || extraKeys(row, ITEM_KEYS)) return { ok: false, error: "invalid_input" };
    const entry = row as Record<string, unknown>;
    if (typeof entry.clipType !== "string" || !ALLOWED_CLIP_TYPES.has(entry.clipType as ClipType)) {
      return { ok: false, error: "invalid_input" };
    }
    const clipType = entry.clipType as ClipType;
    const background = readBackgroundId(clipType, entry.backgroundId);
    if (clipType === "title") {
      items.push({ clipType, invalid: true });
      continue;
    }
    if (clipType === "signature") {
      if (entry.media !== undefined || entry.backgroundId !== undefined || typeof entry.signatureId !== "string" || !STORED_ID.test(entry.signatureId)) {
        items.push({ clipType, invalid: true });
        continue;
      }
      items.push({ clipType, signatureId: entry.signatureId });
      continue;
    }
    if (entry.signatureId !== undefined || !background.ok) {
      items.push({ clipType, invalid: true });
      continue;
    }
    if (typeof entry.media === "object" && entry.media && extraKeys(entry.media, MEDIA_KEYS)) return { ok: false, error: "invalid_input" };
    const issues: string[] = [];
    const media = readMediaRef(entry.media, issues, "media");
    if (!media) items.push({ clipType, invalid: true });
    else items.push({ clipType, media, backgroundId: background.backgroundId });
  }
  return {
    ok: true,
    items,
    wantUrl: data.wantUrl === true,
    ...(soundtrack ? { soundtrack } : {}),
    ...(backgrounds ? { backgrounds } : {}),
  };
}

type Load<T> = { status: "ok"; value: T | null } | { status: "error" };

async function loadOnce<T>(cache: Map<string, Promise<Load<T>>>, id: string, load: () => Promise<T | null>): Promise<Load<T>> {
  let pending = cache.get(id);
  if (!pending) {
    pending = load()
      .then((value): Load<T> => ({ status: "ok", value }))
      .catch((): Load<T> => ({ status: "error" }));
    cache.set(id, pending);
  }
  return pending;
}

export async function resolveBackgroundAsset(
  uid: string,
  backgroundId: string,
  wantUrl: boolean,
  deps: MediaResolveDeps,
): Promise<ResolveItemResult> {
  try {
    const loaded = await deps.getBackground(uid, backgroundId);
    if (!loaded) return { status: "source_unavailable", clipType: "image", backgroundId };
    const path = loaded.image?.storagePath;
    if (!path || !isOwnedBackgroundPath(backgroundId, path)) {
      return { status: "media_unbound", clipType: "image", backgroundId };
    }
    const found = await deps.fileMeta(path);
    if (!found.exists) {
      return { status: "file_missing", clipType: "image", presence: "declared", referenceStability: "distinct_path", backgroundId };
    }
    const result: ResolveItemResult = {
      status: "ok",
      clipType: "image",
      presence: "verified",
      referenceStability: "distinct_path",
      backgroundId,
      ...(found.generation ? { generation: found.generation } : {}),
    };
    if (wantUrl) {
      const link = await deps.signRead(path, MEDIA_URL_TTL_SECONDS, loaded.image.contentType);
      result.url = link.url;
      result.expiresAt = link.expiresAt;
    }
    return result;
  } catch {
    return { status: "storage_unavailable", clipType: "image", backgroundId };
  }
}

export async function resolveMediaItems(
  uid: string,
  items: ResolveRequestItem[],
  wantUrl: boolean,
  deps: MediaResolveDeps,
  backgroundCache?: Map<string, Promise<ResolveItemResult>>,
): Promise<ResolveItemResult[]> {
  const projects = new Map<string, Promise<Load<Project>>>();
  const signatures = new Map<string, Promise<Load<Signature>>>();
  const backgrounds = new Map<string, Promise<Load<Background>>>();
  const metas = new Map<string, Promise<Load<StorageObjectMeta>>>();
  const signed = new Map<string, Promise<Load<{ url: string; expiresAt: string }>>>();

  const projectOf = (id: string) => loadOnce(projects, id, () => deps.getProject(uid, id));
  const signatureOf = (id: string) => loadOnce(signatures, id, () => deps.getSignature(uid, id));
  const backgroundOf = (id: string) => loadOnce(backgrounds, id, () => deps.getBackground(uid, id));
  const metaOf = (path: string) => loadOnce(metas, path, () => deps.fileMeta(path));
  const signOf = (path: string, contentType: string) =>
    loadOnce(signed, path, () => deps.signRead(path, MEDIA_URL_TTL_SECONDS, contentType));

  async function finishObject(
    clipType: ClipType,
    path: string,
    declared: DeclaredMedia,
    expectedGeneration: string | undefined,
    extra: Partial<ResolveItemResult>,
  ): Promise<ResolveItemResult> {
    const found = await metaOf(path);
    if (found.status === "error") return { status: "storage_unavailable", clipType };
    if (!found.value?.exists) {
      return { status: "file_missing", clipType, presence: "declared", referenceStability: declared.stability, voiceStale: declared.voiceStale, ...extra };
    }
    const observed = found.value.generation;
    if (expectedGeneration) {
      if (!observed) {
        return { status: "generation_unavailable", clipType, presence: "verified", referenceStability: declared.stability, voiceStale: declared.voiceStale, ...extra };
      }
      if (expectedGeneration !== observed) {
        return { status: "media_replaced", clipType, presence: "verified", referenceStability: declared.stability, generation: observed, ...extra };
      }
    }
    const result: ResolveItemResult = {
      status: "ok",
      clipType,
      presence: "verified",
      referenceStability: declared.stability,
      voiceStale: declared.voiceStale,
      ...(observed ? { generation: observed } : {}),
      ...extra,
    };
    if (wantUrl) {
      const link = await signOf(path, declared.contentType);
      if (link.status === "error" || !link.value) return { status: "storage_unavailable", clipType };
      result.url = link.value.url;
      result.expiresAt = link.value.expiresAt;
    }
    return result;
  }

  const bgCache = backgroundCache ?? new Map<string, Promise<ResolveItemResult>>();
  async function resolveBackground(clipType: ClipType, backgroundId: string): Promise<ResolveItemResult> {
    let pending = bgCache.get(backgroundId);
    if (!pending) {
      pending = (async () => {
        const loaded = await backgroundOf(backgroundId);
        if (loaded.status === "error") return { status: "storage_unavailable" as const, clipType: "image" as const, backgroundId };
        if (!loaded.value) return { status: "source_unavailable" as const, clipType: "image" as const, backgroundId };
        const path = loaded.value.image?.storagePath;
        if (!path || path !== loaded.value.image.storagePath || !isOwnedBackgroundPath(backgroundId, path)) {
          return { status: "media_unbound" as const, clipType: "image" as const, backgroundId };
        }
        return finishObject("image", path, { role: "insert", contentType: loaded.value.image.contentType, stability: "distinct_path" }, undefined, {
          backgroundId,
        });
      })();
      bgCache.set(backgroundId, pending);
    }
    const row = await pending;
    return { ...row, clipType };
  }

  const prepared = await Promise.all(
    items.map(async (item): Promise<ResolveItemResult | { pending: true; item: ResolveRequestItem; path: string; declared: DeclaredMedia }> => {
      if (item.invalid) return { status: "invalid_ref", clipType: item.clipType };
      if (item.clipType === "signature" && item.signatureId) {
        const loaded = await signatureOf(item.signatureId);
        if (loaded.status === "error") return { status: "storage_unavailable", clipType: item.clipType };
        if (!loaded.value) return { status: "source_unavailable", clipType: item.clipType };
        const logo = loaded.value.logo;
        if (!logo) {
          return {
            status: "ok",
            clipType: "signature",
            presence: "verified",
            referenceStability: "distinct_path",
            signatureId: item.signatureId,
          };
        }
        if (!isOwnedSignatureLogoPath(item.signatureId, logo.storagePath)) {
          return { status: "media_unbound", clipType: item.clipType };
        }
        return { pending: true, item, path: logo.storagePath, declared: { role: "override_logo", contentType: logo.contentType, stability: "distinct_path" } };
      }
      const media = item.media;
      if (!media) return { status: "invalid_ref", clipType: item.clipType };
      const loaded = await projectOf(media.projectId);
      if (loaded.status === "error") return { status: "storage_unavailable", clipType: item.clipType };
      if (!loaded.value) return { status: "source_unavailable", clipType: item.clipType };
      const declared = declaredMedia(loaded.value, media.storagePath);
      if (!declared) return { status: "media_unbound", clipType: item.clipType };
      if (!clipCompatible(item.clipType, declared.role, declared.contentType)) {
        return { status: "incompatible", clipType: item.clipType, referenceStability: declared.stability, voiceStale: declared.voiceStale };
      }
      return { pending: true, item, path: media.storagePath, declared };
    }),
  );

  const results: ResolveItemResult[] = [];
  for (const row of prepared) {
    if (!("pending" in row)) {
      results.push(row);
      continue;
    }
    const result = await finishObject(row.item.clipType, row.path, row.declared, row.item.media?.generation, {
      media: row.item.media,
      signatureId: row.item.signatureId,
    });
    if (row.item.backgroundId) {
      result.background = await resolveBackground(row.item.clipType, row.item.backgroundId);
    }
    results.push(result);
  }
  return results;
}

export async function resolveSoundtrack(
  uid: string,
  musicId: string,
  wantUrl: boolean,
  deps: MediaResolveDeps,
): Promise<ResolveItemResult> {
  const loaded = await loadOnce(new Map(), musicId, () => deps.getMusic(uid, musicId));
  if (loaded.status === "error") return { status: "storage_unavailable", clipType: "audio", musicId };
  if (!loaded.value) return { status: "source_unavailable", clipType: "audio", musicId };
  const path = loaded.value.track?.storagePath;
  if (!path || !isOwnedMusicPath(musicId, path) || path !== loaded.value.track.storagePath) {
    return { status: "media_unbound", clipType: "audio", musicId };
  }
  try {
    const found = await deps.fileMeta(path);
    if (!found.exists) {
      return { status: "file_missing", clipType: "audio", presence: "declared", referenceStability: "distinct_path", musicId };
    }
    const result: ResolveItemResult = {
      status: "ok",
      clipType: "audio",
      presence: "verified",
      referenceStability: "distinct_path",
      musicId,
      ...(found.generation ? { generation: found.generation } : {}),
    };
    if (wantUrl) {
      try {
        const link = await deps.signRead(path, MEDIA_URL_TTL_SECONDS, loaded.value.track.contentType);
        result.url = link.url;
        result.expiresAt = link.expiresAt;
      } catch {
        return { status: "storage_unavailable", clipType: "audio", musicId };
      }
    }
    return result;
  } catch {
    return { status: "storage_unavailable", clipType: "audio", musicId };
  }
}

export async function runListMedia(user: MediaUser | null, projectIdParam: string | null, deps: MediaListDeps): Promise<HttpJson> {
  if (!user) return mediaHttp(401, { error: "unauthorized" });
  const query = parseListProjectId(projectIdParam);
  if (query.status === "not_found") return mediaHttp(404, { error: "not_found" });
  try {
    if (query.status === "lookup") {
      const current = await deps.getProject(user.uid, query.projectId);
      if (!current) return mediaHttp(404, { error: "not_found" });
    }
    const currentId = query.status === "lookup" ? query.projectId : null;
    const [projects, music, backgrounds, signatures] = await Promise.all([
      deps.listProjects(user.uid),
      deps.listMusic(user.uid),
      deps.listBackgrounds(user.uid),
      deps.listSignatures(user.uid),
    ]);
    return mediaHttp(200, compileMediaLibrary(projects, music, backgrounds, signatures, currentId));
  } catch {
    return mediaHttp(500, { error: "server_error" });
  }
}

export async function readRequestBytes(request: Request, maxBytes = MAX_RESOLVE_BYTES): Promise<{ ok: true; bytes: Uint8Array } | { ok: false }> {
  const rawLength = request.headers.get("content-length");
  if (rawLength !== null && rawLength !== "") {
    const length = Number(rawLength);
    if (Number.isFinite(length) && length > maxBytes) return { ok: false };
  }
  if (!request.body) return { ok: true, bytes: new Uint8Array() };
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return { ok: false };
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes };
}

export async function runResolveMedia(user: MediaUser | null, raw: unknown, deps: MediaResolveDeps, bodyBytes?: number): Promise<HttpJson> {
  if (!user) return mediaHttp(401, { error: "unauthorized" });
  if (bodyBytes !== undefined && bodyBytes > MAX_RESOLVE_BYTES) return mediaHttp(413, { error: "payload_too_large" });
  const parsed = parseResolveBody(raw);
  if (!parsed.ok) return mediaHttp(400, { error: parsed.error });
  try {
    const backgroundCache = new Map<string, Promise<ResolveItemResult>>();
    const results = await resolveMediaItems(user.uid, parsed.items, parsed.wantUrl, deps, backgroundCache);
    const soundtrack = parsed.soundtrack
      ? await resolveSoundtrack(user.uid, parsed.soundtrack.musicId, parsed.wantUrl, deps)
      : undefined;
    const backgrounds = parsed.backgrounds
      ? await Promise.all(
          parsed.backgrounds.map((id) => {
            let pending = backgroundCache.get(id);
            if (!pending) {
              pending = resolveBackgroundAsset(user.uid, id, parsed.wantUrl, deps);
              backgroundCache.set(id, pending);
            }
            return pending;
          }),
        )
      : undefined;
    return mediaHttp(200, {
      results,
      ...(soundtrack ? { soundtrack } : {}),
      ...(backgrounds ? { backgrounds } : {}),
    });
  } catch {
    return mediaHttp(500, { error: "server_error" });
  }
}

/** Session d'abord, puis lecture bornée du corps, puis JSON. */
export async function handleResolveHttp(user: MediaUser | null, request: Request, deps: MediaResolveDeps): Promise<HttpJson> {
  if (!user) return mediaHttp(401, { error: "unauthorized" });
  const body = await readRequestBytes(request);
  if (!body.ok) return mediaHttp(413, { error: "payload_too_large" });
  let raw: unknown = null;
  try {
    raw = JSON.parse(new TextDecoder().decode(body.bytes)) as unknown;
  } catch {
    raw = null;
  }
  return runResolveMedia(user, raw, deps, body.bytes.byteLength);
}
