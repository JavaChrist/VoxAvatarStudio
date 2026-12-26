import "server-only";
import { FieldPath, FieldValue, Timestamp, type DocumentSnapshot } from "firebase-admin/firestore";
import { outfitPose, readAppearance, readPartner, type Appearance } from "@/features/projects/appearance";
import { duplicateFields } from "@/features/projects/duplicate";
import type { ProjectCard } from "@/features/projects/library";
import { planNewProjectFolder, planProjectFlags, planProjectMove, readPlacement, type OwnedFolder, type PlacedProject } from "@/features/projects/organization";
import { VIDEO_FORMATS, type Project, type ProjectInput } from "@/features/projects/schema";
import { isSpeaker, toScene, totals, type Script, type ScriptEdit, type Speaker } from "@/features/projects/script";
import { collectRenders, hasActiveRenderList, isRenderFilePath, isValidRenderId, type ProjectRender } from "@/features/projects/render";
import { hasUnauthorizedNewRefs, newAssetRefs, planTimelineSave, splitMediaKey, type TimelineGuard } from "@/features/montage/edit";
import { declaredMedia } from "@/features/projects/media";
import { readProjectMontage, readTimeline, type Timeline } from "@/features/projects/timeline";
import { getBackground } from "@/server/backgrounds";
import { getMusic } from "@/server/music";
import { getSignature } from "@/server/signatures";
import { compactExpenseArchive, toExpenseSource } from "@/features/budget/history";
import { avatarSpeaker, hasActiveProjectAvatar, readAvatarKey, videoKey } from "@/features/projects/video";
import { EMPTY_OVERRIDE } from "@/features/projects/signature-override";
import type { AvatarVideo } from "@/features/projects/video";
import { voiceText, type Voice } from "@/features/projects/voice";
import { adminBucket, adminDb } from "./firebase-admin";
import { FolderActionError } from "./folders";
import { isRenderBusy, isScriptBusy, isVideoBusy, isVoiceBusy, withRenderLock, withScriptLock, withVideoLock, withVoiceLock } from "./script-lock";
import type { SessionUser } from "./session";

// Accès Firestore aux projets, uniquement côté serveur (firebase-admin). Chaque lecture vérifie le propriétaire.
const projects = () => adminDb().collection("projects");

/** Identifiant Firestore auto-généré (20 caractères) ; on refuse tout le reste avant d'interroger la base. */
const isValidId = (id: string) => /^[A-Za-z0-9]{1,64}$/.test(id);

const toIso = (value: unknown) => (value instanceof Timestamp ? value.toDate().toISOString() : new Date(0).toISOString());

function toProject(snapshot: DocumentSnapshot): Project {
  const data = snapshot.data() ?? {};
  return {
    id: snapshot.id,
    topic: data.topic,
    notes: data.notes ?? "",
    tone: data.tone,
    formats: data.formats ?? [],
    duration: data.duration,
    status: data.status ?? "draft",
    script: data.script ?? null,
    voice: data.voice ?? null,
    avatars: data.avatars ?? {},
    partnerAvatars: data.partnerAvatars ?? {},
    renders: data.renders ?? {},
    transparentRenders: data.transparentRenders ?? {},
    renderLibrary: collectRenders({
      renders: data.renders ?? {},
      transparentRenders: data.transparentRenders ?? {},
      renderLibrary: data.renderLibrary ?? {},
    }),
    showTitle: data.showTitle !== false,
    showCaptions: data.showCaptions !== false,
    // Champs écrits un à un : on complète ceux qui manquent.
    signatureOverride: data.signatureOverride ? { ...EMPTY_OVERRIDE, ...data.signatureOverride } : null,
    inserts: data.inserts ?? {},
    imports: data.imports && typeof data.imports === "object" ? data.imports : {},
    appearance: readAppearance(data.appearance),
    partner: readPartner(data.partner),
    animationPrompt: typeof data.animationPrompt === "string" ? data.animationPrompt : "",
    ...readProjectMontage(data),
    timelineUpdatedAt: data.timelineUpdatedAt ? toIso(data.timelineUpdatedAt) : null,
    createdAt: toIso(data.createdAt),
    updatedAt: toIso(data.updatedAt),
    // Absent sur les projets d'avant les dossiers : non classé, pas favori, pas archivé. Aucune écriture ici.
    ...readPlacement(data),
  };
}

export async function createProject(
  user: SessionUser,
  input: ProjectInput,
  rawFolderId?: unknown,
  extra?: { kind?: "montage"; timeline?: Record<string, unknown>; id?: string },
): Promise<Project> {
  const ref = extra?.id && isValidId(extra.id) ? projects().doc(extra.id) : projects().doc();
  if (extra?.id && isValidId(extra.id)) {
    const snapshot = await ref.get();
    if (snapshot.exists) {
      if (snapshot.get("ownerUid") === user.uid) return toProject(snapshot);
      throw new FolderActionError("conflict", "Identifiant déjà pris.");
    }
  }
  const montage =
    extra?.kind === "montage"
      ? { kind: "montage" as const, ...(extra.timeline ? { timeline: extra.timeline } : {}) }
      : {};
  // Sans dossier : aucun folderId, favorite ni archivedAt. Le document ressemble aux projets d'avant le classement.
  if (rawFolderId === undefined || rawFolderId === null) {
    await ref.set({
      ...input,
      ...montage,
      status: "draft",
      appearance: null,
      partner: null,
      ownerUid: user.uid,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    return toProject(await ref.get());
  }

  const folderRef = adminDb().collection("folders").doc(String(rawFolderId));
  await adminDb().runTransaction(async (transaction) => {
    const snapshot = await transaction.get(folderRef);
    const data = snapshot.data();
    const known: OwnedFolder[] =
      snapshot.exists && data && typeof data.ownerUid === "string" && typeof data.name === "string"
        ? [{
            id: snapshot.id,
            ownerUid: data.ownerUid,
            name: data.name,
            parentId: data.parentId === null || typeof data.parentId === "string" ? data.parentId : null,
          }]
        : [];
    const plan = planNewProjectFolder(user.uid, rawFolderId, known);
    if (!plan.ok) throw new FolderActionError(plan.error, plan.message);
    transaction.set(ref, {
      ...input,
      ...montage,
      status: "draft",
      appearance: null,
      partner: null,
      ownerUid: user.uid,
      ...(plan.folderId ? { folderId: plan.folderId } : {}),
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
  });
  return toProject(await ref.get());
}

export type DuplicateResult = { ok: true; id: string } | { ok: false; error: string; message: string; status: number };

/** Copie un projet dans le même dossier. Un montage est refusé : sa timeline pointe vers les fichiers de l'original. */
export async function duplicateProject(uid: string, id: string): Promise<DuplicateResult> {
  const project = await getProject(uid, id);
  if (!project) return { ok: false, error: "not_found", message: "Ce projet n'existe plus.", status: 404 };
  if (project.kind === "montage") {
    return { ok: false, error: "montage_not_supported", message: "Un montage ne se duplique pas encore.", status: 422 };
  }
  const ref = projects().doc();
  await ref.set({
    ...duplicateFields(project),
    ownerUid: uid,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  return { ok: true, id: ref.id };
}

/**
 * Classe des projets dans un dossier, ou dans Non classés si folderId est null.
 * Une transaction relit chaque projet et le dossier cible. Seul folderId change, plus updatedAt.
 * Aucun média, script, voix, avatar ou rendu n'est lu pour être réécrit.
 */
export async function moveProjects(uid: string, rawIds: unknown, rawFolderId: unknown): Promise<{ folderId: string | null; projectIds: string[] }> {
  const ids = Array.isArray(rawIds) ? [...new Set(rawIds.filter((id) => typeof id === "string"))] : [];
  let moved: { folderId: string | null; projectIds: string[] } = { folderId: null, projectIds: [] };
  await adminDb().runTransaction(async (transaction) => {
    const folderRef = typeof rawFolderId === "string" ? adminDb().collection("folders").doc(rawFolderId) : null;
    const projectSnaps = ids.length === 0 ? [] : await transaction.getAll(...ids.map((id) => projects().doc(id)));
    const folderSnap = folderRef ? await transaction.get(folderRef) : null;
    const folders: OwnedFolder[] = [];
    if (folderSnap?.exists) {
      const data = folderSnap.data() ?? {};
      if (typeof data.ownerUid === "string" && typeof data.name === "string") {
        folders.push({
          id: folderSnap.id,
          ownerUid: data.ownerUid,
          name: data.name,
          parentId: data.parentId === null || typeof data.parentId === "string" ? data.parentId : null,
        });
      }
    }
    const placed: PlacedProject[] = projectSnaps.flatMap((snapshot) => {
      if (!snapshot.exists) return [];
      const data = snapshot.data() ?? {};
      if (typeof data.ownerUid !== "string") return [];
      return [{ id: snapshot.id, ownerUid: data.ownerUid, folderId: typeof data.folderId === "string" ? data.folderId : null }];
    });
    const plan = planProjectMove(uid, rawIds, rawFolderId, placed, folders);
    if (!plan.ok) throw new FolderActionError(plan.error, plan.message);
    moved = { folderId: plan.folderId, projectIds: plan.projectIds };
    for (const update of plan.updates) {
      transaction.update(projects().doc(update.id), { folderId: update.folderId, updatedAt: FieldValue.serverTimestamp() });
    }
  });
  return moved;
}

/**
 * Pose ou retire un favori, ou archive et restaure. N'écrit pas folderId, ni les médias, ni le pipeline.
 * L'archivage ne fait que poser archivedAt. Une génération en cours n'est ni lue ni annulée.
 */
export async function setProjectFlags(
  uid: string,
  rawIds: unknown,
  patch: { favorite?: boolean; archived?: boolean },
): Promise<{ updated: number }> {
  const ids = Array.isArray(rawIds) ? [...new Set(rawIds.filter((id) => typeof id === "string"))] : [];
  let updated = 0;
  await adminDb().runTransaction(async (transaction) => {
    const snaps = ids.length === 0 ? [] : await transaction.getAll(...ids.map((id) => projects().doc(id)));
    const placed: PlacedProject[] = snaps.flatMap((snapshot) => {
      if (!snapshot.exists) return [];
      const data = snapshot.data() ?? {};
      if (typeof data.ownerUid !== "string") return [];
      const placement = readPlacement(data);
      return [{ id: snapshot.id, ownerUid: data.ownerUid, folderId: placement.folderId, favorite: placement.favorite, archivedAt: placement.archivedAt }];
    });
    const plan = planProjectFlags(uid, rawIds, patch, placed);
    if (!plan.ok) throw new FolderActionError(plan.error, plan.message);
    updated = plan.writes;
    for (const change of plan.updates) {
      const fields: Record<string, unknown> = { updatedAt: FieldValue.serverTimestamp() };
      if (change.favorite !== undefined) fields.favorite = change.favorite;
      if (change.archived === true) fields.archivedAt = FieldValue.serverTimestamp();
      if (change.archived === false) fields.archivedAt = null;
      transaction.update(projects().doc(change.id), fields);
    }
  });
  return { updated };
}

/** Projets de l'utilisateur, du plus récent au plus ancien. Tri en mémoire : pas d'index composite à créer. */
export async function listProjects(uid: string): Promise<Project[]> {
  const snapshot = await projects().where("ownerUid", "==", uid).get();
  return snapshot.docs.map(toProject).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function toCard(snapshot: DocumentSnapshot): ProjectCard {
  const data = snapshot.data() ?? {};
  const appearance = readAppearance(data.appearance);
  return {
    id: snapshot.id,
    topic: typeof data.topic === "string" ? data.topic : "",
    tone: data.tone,
    duration: data.duration,
    formats: data.formats ?? [],
    status: data.status ?? "draft",
    createdAt: toIso(data.createdAt),
    updatedAt: toIso(data.updatedAt),
    thumbnail: (appearance && outfitPose(appearance)?.thumbnail) ?? null,
    kind: data.kind === "montage" ? "montage" : null,
    ...readPlacement(data),
  };
}

/** Liste d'affichage : une lecture des projets du compte, sans script, voix, avatar ni rendu. */
export async function listProjectCards(uid: string): Promise<ProjectCard[]> {
  const snapshot = await projects().where("ownerUid", "==", uid).get();
  return snapshot.docs.map(toCard);
}

/** Renvoie null si le projet n'existe pas ou n'appartient pas à l'utilisateur. */
export async function getProject(uid: string, id: string): Promise<Project | null> {
  if (!isValidId(id)) return null;
  const snapshot = await projects().doc(id).get();
  if (!snapshot.exists || snapshot.get("ownerUid") !== uid) return null;
  return toProject(snapshot);
}

export type ProjectCommitResult = { ok: true; project: Project } | { ok: false; error: string; status: number };

/**
 * Relit le projet, refuse un updatedAt périmé, puis écrit dans la même transaction.
 * `fields` peut renvoyer { error, status } pour un refus métier sans écriture.
 */
export async function commitOwnedProject(
  uid: string,
  id: string,
  expectedUpdatedAt: string,
  fields: Record<string, unknown> | ((project: Project) => Record<string, unknown> | { error: string; status: number }),
): Promise<ProjectCommitResult> {
  if (!isValidId(id)) return { ok: false, error: "not_found", status: 404 };
  const ref = projects().doc(id);
  let outcome: { ok: true } | { ok: false; error: string; status: number } = { ok: false, error: "server_error", status: 500 };
  await adminDb().runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists || snapshot.get("ownerUid") !== uid) {
      outcome = { ok: false, error: "not_found", status: 404 };
      return;
    }
    const project = toProject(snapshot);
    if (project.updatedAt !== expectedUpdatedAt) {
      outcome = { ok: false, error: "conflict", status: 409 };
      return;
    }
    const next = typeof fields === "function" ? fields(project) : fields;
    if ("error" in next && typeof (next as { error?: unknown }).error === "string" && "status" in next) {
      outcome = next as { ok: false; error: string; status: number };
      return;
    }
    transaction.update(ref, { ...(next as Record<string, unknown>), updatedAt: FieldValue.serverTimestamp() });
    outcome = { ok: true };
  });
  if (!outcome.ok) return outcome;
  return { ok: true, project: toProject(await ref.get()) };
}

/**
 * Enregistre les réglages modifiables après la création. targetSeconds, si fourni, déplace la cible du script existant
 * sans toucher à son texte. Le propriétaire doit avoir été vérifié par getProject.
 */
/** Mémorise le titre et les sous-titres du prochain montage. N'écrit aucune vidéo. */
/** Enregistre l'instruction d'animation. Vide : aucun prompt Kling. Le propriétaire a été vérifié par getProject. */
export async function saveAnimationPrompt(id: string, animationPrompt: string): Promise<Project> {
  const ref = projects().doc(id);
  await ref.update({ animationPrompt, updatedAt: FieldValue.serverTimestamp() });
  return toProject(await ref.get());
}

export async function saveMontageOptions(id: string, options: { showTitle: boolean; showCaptions: boolean }): Promise<Project> {
  const ref = projects().doc(id);
  await ref.update({ showTitle: options.showTitle, showCaptions: options.showCaptions, updatedAt: FieldValue.serverTimestamp() });
  return toProject(await ref.get());
}

async function ownedNewTimelineRefs(uid: string, previous: Timeline | null, next: Timeline): Promise<boolean> {
  const fresh = newAssetRefs(previous, next);
  const [declaredKeys, musicFlags, backgroundFlags, signatureFlags] = await Promise.all([
    Promise.all(
      fresh.mediaKeys.map(async (key) => {
        const parts = splitMediaKey(key);
        if (!parts) return null;
        const source = await getProject(uid, parts.projectId);
        if (!source || !declaredMedia(source, parts.storagePath)) return null;
        return key;
      }),
    ),
    Promise.all(fresh.musicIds.map(async (musicId) => ((await getMusic(uid, musicId)) ? musicId : null))),
    Promise.all(fresh.backgroundIds.map(async (backgroundId) => ((await getBackground(uid, backgroundId)) ? backgroundId : null))),
    Promise.all(fresh.signatureIds.map(async (signatureId) => ((await getSignature(uid, signatureId)) ? signatureId : null))),
  ]);
  return !hasUnauthorizedNewRefs(fresh, {
    declaredMedia: new Set(declaredKeys.filter((key): key is string => key !== null)),
    music: new Set(musicFlags.filter((id): id is string => id !== null)),
    backgrounds: new Set(backgroundFlags.filter((id): id is string => id !== null)),
    signatures: new Set(signatureFlags.filter((id): id is string => id !== null)),
  });
}

/** Enregistre ou retire la Timeline d'un projet montage. UID et propriétaire uniquement côté serveur. */
export async function saveTimeline(
  uid: string,
  id: string,
  expectedUpdatedAt: string,
  payload: Record<string, unknown> | null,
  guard: TimelineGuard = {},
): Promise<{ ok: true; project: Project } | { ok: false; error: string; status: number }> {
  if (!isValidId(id)) return { ok: false, error: "not_found", status: 404 };
  const current = await getProject(uid, id);
  if (payload) {
    const next = readTimeline(payload);
    if (next.status !== "valid") return { ok: false, error: "invalid_timeline", status: 400 };
    const previous = current?.timeline.status === "valid" ? current.timeline.timeline : null;
    if (!(await ownedNewTimelineRefs(uid, previous, next.timeline))) {
      return { ok: false, error: "invalid_ref", status: 400 };
    }
  }

  const ref = projects().doc(id);
  let outcome: { ok: true } | { ok: false; error: string; status: number } = { ok: false, error: "server_error", status: 500 };
  await adminDb().runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists || snapshot.get("ownerUid") !== uid) {
      outcome = { ok: false, error: "not_found", status: 404 };
      return;
    }
    const plan = planTimelineSave(toProject(snapshot), expectedUpdatedAt, payload, guard);
    if (!plan.ok) {
      outcome = plan;
      return;
    }
    if (plan.action === "delete") {
      transaction.update(ref, {
        timeline: FieldValue.delete(),
        timelineUpdatedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
    } else {
      transaction.update(ref, {
        timeline: plan.timeline,
        timelineUpdatedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
    outcome = { ok: true };
  });
  if (!outcome.ok) return outcome;
  return { ok: true, project: toProject(await ref.get()) };
}

export async function saveSettings(
  id: string,
  settings: Pick<ProjectInput, "notes" | "tone" | "duration">,
  targetSeconds: number | null,
): Promise<Project> {
  const ref = projects().doc(id);
  const target = targetSeconds === null ? {} : { "script.targetSeconds": targetSeconds };
  await ref.update({ ...settings, ...target, updatedAt: FieldValue.serverTimestamp() });
  return toProject(await ref.get());
}

/**
 * Enregistre le script et passe le projet en « Script prêt », sauf si keepStatus (texte parlé inchangé).
 * Le propriétaire doit avoir été vérifié par getProject.
 */
export async function saveScript(id: string, script: Script, { keepStatus = false } = {}): Promise<Project> {
  const ref = projects().doc(id);
  await ref.update({ script, ...(keepStatus ? {} : { status: "script_ready" }), updatedAt: FieldValue.serverTimestamp() });
  return toProject(await ref.get());
}

/** Enregistre la voix et passe le projet en « Voix prête ». Le propriétaire doit avoir été vérifié par getProject. */
export async function saveVoice(id: string, voice: Voice): Promise<Project> {
  const ref = projects().doc(id);
  await ref.update({ voice, status: "voice_ready", updatedAt: FieldValue.serverTimestamp() });
  return toProject(await ref.get());
}

/**
 * Enregistre la tenue et la pose de Chris. Les vidéos de Chris déjà faites restent, mais deviennent périmées
 * si elles ont été générées avec une autre apparence. Le propriétaire doit avoir été vérifié par getProject.
 */
export async function saveAppearance(id: string, appearance: Appearance): Promise<Project> {
  const ref = projects().doc(id);
  await ref.update({ appearance, updatedAt: FieldValue.serverTimestamp() });
  return toProject(await ref.get());
}

/**
 * Enregistre le second personnage du projet, ou le retire avec null. Ses vidéos déjà faites restent :
 * elles deviennent périmées comme celles du personnage principal. Le propriétaire doit avoir été vérifié par getProject.
 */
export async function savePartner(id: string, partner: Appearance | null): Promise<Project> {
  const ref = projects().doc(id);
  await ref.update({ partner, updatedAt: FieldValue.serverTimestamp() });
  return toProject(await ref.get());
}

/**
 * FieldPath : la clé contient « : » et parfois « # », qu'on ne met pas dans un chemin pointé. Le second personnage a
 * sa propre carte : une réplique et sa voisine ne se marchent donc jamais dessus.
 */
const avatarField = (key: string, speaker: Speaker) =>
  new FieldPath(speaker === "partner" ? "partnerAvatars" : "avatars", key);

/** Emplacement d'un clip : son format seul, ou « format#NN » pour le clip d'une réplique. */
const videoField = (video: AvatarVideo) => avatarField(videoKey(video), avatarSpeaker(video));

/**
 * Enregistre un travail qui vient d'être lancé, à la place du clip précédent, sans toucher aux autres formats ni aux
 * autres répliques. Le propriétaire doit avoir été vérifié par getProject.
 */
export async function saveAvatar(id: string, video: AvatarVideo): Promise<Project> {
  const ref = projects().doc(id);
  await ref.update(videoField(video), video, "updatedAt", FieldValue.serverTimestamp());
  return toProject(await ref.get());
}

/**
 * Clip d'un format, ou d'une réplique, lu sans utilisateur connecté : réservé au webhook fal, une fois sa signature
 * vérifiée. La clé vient de l'adresse appelée, qui n'est pas signée : le numéro du travail fait foi ensuite.
 */
export async function getAvatar(id: string, key: string, speaker: string): Promise<AvatarVideo | null> {
  if (!isValidId(id) || !isSpeaker(speaker)) return null;
  const parsed = readAvatarKey(key);
  if (!parsed || !(VIDEO_FORMATS as readonly string[]).includes(parsed.format)) return null;
  const snapshot = await projects().doc(id).get();
  return (snapshot.get(avatarField(key, speaker)) as AvatarVideo | undefined) ?? null;
}

/**
 * Enregistre l'avancement d'un travail. Le webhook et le suivi de la page peuvent écrire en même temps : la
 * transaction n'écrit que si le clip suit toujours le même travail et n'est pas déjà terminé, et ne laisse pas un
 * état plus ancien effacer la vidéo annoncée par fal. Le projet passe en « Vidéo prête » dès qu'une vidéo est
 * terminée. Renvoie la vidéo enregistrée, ou null si rien n'a été écrit.
 */
export async function updateAvatar(id: string, video: AvatarVideo): Promise<AvatarVideo | null> {
  const ref = projects().doc(id);
  const field = videoField(video);
  return adminDb().runTransaction(async (transaction) => {
    const current = (await transaction.get(ref)).get(field) as AvatarVideo | undefined;
    if (!current || current.requestId !== video.requestId || current.state === "done") return null;
    // État calculé sans connaître la vidéo produite.
    const blind = video.state !== "done" && !video.falOutput;
    if (blind && (current.state === "failed" || (video.state === "failed" && current.falOutput))) return null;
    const next = blind && current.falOutput ? { ...video, falOutput: current.falOutput } : video;
    const extra: unknown[] = next.state === "done" ? ["status", "video_ready"] : [];
    transaction.update(ref, field, next, "updatedAt", FieldValue.serverTimestamp(), ...extra);
    return next;
  });
}

/**
 * Enregistre l'état du rendu final d'un format, sans toucher aux autres formats. Le projet passe en « Rendu terminé »
 * dès qu'un rendu est terminé. Le propriétaire du projet doit avoir été vérifié par getProject.
 */
export async function saveRender(id: string, render: ProjectRender): Promise<Project> {
  const ref = projects().doc(id);
  // Le WebM transparent a son propre champ : il ne remplace pas le MP4 du même format.
  const current = await ref.get();
  const legacyField = render.backdrop === "transparent" ? "transparentRenders" : "renders";
  const legacy = current.get(new FieldPath(legacyField, render.format)) as { renderId?: string } | undefined;
  const sameLegacy = legacy?.renderId === render.renderId;
  const extra: unknown[] = render.backdrop !== "transparent" && render.state === "done" ? ["status", "rendered"] : [];
  await ref.update(
    new FieldPath("renderLibrary", render.renderId),
    render,
    ...(sameLegacy ? [new FieldPath(legacyField, render.format), render] : []),
    "updatedAt",
    FieldValue.serverTimestamp(),
    ...extra,
  );
  return toProject(await ref.get());
}

/** Retire un rendu et son fichier. Ne touche pas à l'avatar, à la voix, ni aux autres rendus. */
export async function deleteStoredRender(projectId: string, render: ProjectRender): Promise<void> {
  const path = render.storagePath;
  if (path) {
    if (!isRenderFilePath(projectId, path)) throw new Error("chemin de rendu refusé");
    await adminBucket().file(path).delete({ ignoreNotFound: true });
  }
  const ref = projects().doc(projectId);
  const current = await ref.get();
  await ref.update(new FieldPath("renderLibrary", render.renderId), FieldValue.delete(), "updatedAt", FieldValue.serverTimestamp());
  for (const name of ["renders", "transparentRenders"] as const) {
    const slot = current.get(new FieldPath(name, render.format)) as { renderId?: string } | undefined;
    if (slot?.renderId === render.renderId) {
      await ref.update(new FieldPath(name, render.format), FieldValue.delete());
    }
  }
}

/** Efface les fichiers du projet, pas ceux de la bibliothèque partagée. Les deux stockages ne sont pas une transaction. */
export type ProjectFileRemover = (projectId: string, renderIds: string[]) => Promise<void>;

async function removeStoredProjectFiles(projectId: string, renderIds: string[]): Promise<void> {
  const bucket = adminBucket();
  await bucket.deleteFiles({ prefix: `projects/${projectId}/` });
  for (const renderId of renderIds) {
    if (isValidRenderId(renderId)) await bucket.deleteFiles({ prefix: `render-jobs/${renderId}.` });
  }
}

/**
 * Supprime définitivement le projet : d'abord ses fichiers (voix, vidéos, rendus), puis le document.
 * Ce n'est pas atomique. Renvoie false si le projet n'existe pas ou n'appartient pas à l'utilisateur.
 * Ne touche ni aux dossiers, ni aux fonds, musiques ou signatures.
 */
export async function deleteProject(uid: string, id: string, removeFiles: ProjectFileRemover = removeStoredProjectFiles): Promise<boolean> {
  if (!isValidId(id)) return false;
  const ref = projects().doc(id);
  const snapshot = await ref.get();
  if (!snapshot.exists || snapshot.get("ownerUid") !== uid) return false;
  const project = toProject(snapshot);
  // Bibliothèque comprise : les rendus récents ne sont plus dans renders ni transparentRenders.
  const renderIds = project.renderLibrary.map((render) => render.renderId);
  const budgetRef = adminDb().collection("projectBudgets").doc(id);
  const budgetSnap = await budgetRef.get();
  const rawCleared = budgetSnap.get("expensesClearedAt");
  const clearedAt = typeof rawCleared === "string" ? rawCleared : rawCleared instanceof Timestamp ? rawCleared.toDate().toISOString() : null;
  const archive = compactExpenseArchive(toExpenseSource(project), new Date().toISOString(), clearedAt);
  await budgetRef.set(
    {
      ownerUid: uid,
      projectId: id,
      projectDeletedAt: FieldValue.serverTimestamp(),
      expenseArchive: archive,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  // Fichiers d'abord : si la suite échoue, le projet reste visible et la suppression peut être relancée.
  await removeFiles(id, renderIds);
  await adminDb().recursiveDelete(ref);
  return true;
}

export const PROJECT_DELETE_LIMIT = 100;

export type ProjectDeleteError = "not_found" | "video_in_progress" | "render_in_progress" | "in_progress" | "failed";

export interface ProjectDeleteItem {
  id: string;
  ok: boolean;
  error?: ProjectDeleteError;
}

/**
 * Supprime chaque projet l'un après l'autre. Un refus ou un échec n'annule pas ceux déjà partis.
 * Une génération ou un rendu en cours laisse le projet en place.
 */
export async function deleteProjects(uid: string, rawIds: unknown, removeFiles?: ProjectFileRemover): Promise<ProjectDeleteItem[]> {
  if (!Array.isArray(rawIds)) throw new FolderActionError("empty_selection", "Indique les projets à supprimer.");
  const ids = [...new Set(rawIds.filter((id): id is string => typeof id === "string"))];
  if (ids.length === 0) throw new FolderActionError("empty_selection", "Indique les projets à supprimer.");
  if (ids.length > PROJECT_DELETE_LIMIT) {
    throw new FolderActionError("too_many_writes", `Au plus ${PROJECT_DELETE_LIMIT} projets à la fois. Rien n'a été supprimé.`);
  }
  const items: ProjectDeleteItem[] = [];
  for (const id of ids) items.push(await deleteOneProject(uid, id, removeFiles));
  return items;
}

async function deleteOneProject(uid: string, id: string, removeFiles?: ProjectFileRemover): Promise<ProjectDeleteItem> {
  if (!isValidId(id)) return { id, ok: false, error: "not_found" };
  try {
    const snapshot = await projects().doc(id).get();
    if (!snapshot.exists || snapshot.get("ownerUid") !== uid) return { id, ok: false, error: "not_found" };
    const project = toProject(snapshot);
    if (hasActiveProjectAvatar(project)) return { id, ok: false, error: "video_in_progress" };
    if (hasActiveRenderList(project.renderLibrary)) return { id, ok: false, error: "render_in_progress" };
    if (isScriptBusy(id) || isVoiceBusy(id) || isVideoBusy(id) || isRenderBusy(id)) return { id, ok: false, error: "in_progress" };
    const locked = await withScriptLock(id, () =>
      withVoiceLock(id, () => withVideoLock(id, () => withRenderLock(id, () => deleteProject(uid, id, removeFiles)))),
    );
    const deleted = locked?.value?.value?.value?.value;
    if (deleted === undefined) return { id, ok: false, error: "in_progress" };
    if (!deleted) return { id, ok: false, error: "not_found" };
    return { id, ok: true };
  } catch {
    console.error("[projects] delete one failed");
    return { id, ok: false, error: "failed" };
  }
}

/** Applique une modification manuelle au script existant ; mots et durées sont recalculés ici. */
export async function updateScript(id: string, current: Script, edit: ScriptEdit): Promise<Project> {
  const scenes = edit.scenes.map((scene) => toScene(scene.spokenText, scene.visualIntent, scene.shot, scene.speaker));
  const script: Script = { ...current, title: edit.title, scenes, ...totals(scenes), editedAt: new Date().toISOString() };
  // Seul le texte parlé oblige à refaire la voix : changer un plan, une idée visuelle ou le titre ne fait pas reculer le projet.
  return saveScript(id, script, { keepStatus: voiceText(script) === voiceText(current) });
}
