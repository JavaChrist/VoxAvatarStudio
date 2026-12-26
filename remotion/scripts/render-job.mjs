// Rendu d'une vidéo finale à partir d'un travail déposé dans Storage, sur GitHub Actions ou en local.
//
// Le dépôt est public, donc les logs du workflow aussi : seul l'identifiant du rendu passe en entrée.
// Le détail (projet, format, titre, signature) est lu dans le fichier privé render-jobs/{RENDER_ID}.json, et ce
// script n'affiche jamais ni chemin Storage, ni identifiant de projet, ni titre, ni contenu de la signature.
//
// Fichier de travail (écrit par le serveur Next.js) :
//   { "version": 1, "projectId": "...", "format": "9:16", "title": "...", "durationSeconds": 34.8,
// "format" 16:9 : cadre large, duo seulement. "source" donne le format des clips (9:16), "duoWidthRatio" leur
// largeur a l'ecran quand leur hauteur vaut 1 : le gros plan ne change pas, les deux personnages restent entiers.
//     "pose": "standing" | "seated" | "desk",
//     "framing": null | "full",
//     "signature": null | { "displayName", "tagline", "website", "handle", "qrUrl",
//                           "logoPath": "render-jobs/{RENDER_ID}.logo.png" | null, "logoType": "image/png" | null },
//     "backdrop": "gradient" | "image" | "solid" | "transparent",
//     "solidColor": "#000000" | null,
//     "background": null | { "path": "render-jobs/{RENDER_ID}.background.jpg", "type": "image/jpeg" },
//     "music": null | { "path": "render-jobs/{RENDER_ID}.music.mp3", "type": "audio/mpeg", "volume": 15 },
//     "inserts": [{ "scene": 0, "path": "render-jobs/{RENDER_ID}.insert-0.png", "type": "image/png", "start": 0, "end": 6.8 }],
//     "shots": [{ "scene": 0, "shot": "chris" | "chris_close" | "chris_image" | "image_close", "start": 0, "end": 7,
//                "speaker": "main" | "partner" }],
//     "duo": null | [{ "speaker": "main" | "partner", "scale": 0.86,
//                      "body": { "x": 0.21, "y": 0.07, "width": 0.58, "height": 0.9 },
//                      "clips": [{ "scene": 0, "start": 0, "end": 7, "unison": true }] }],
//     "voices": [{ "scene": 0, "path": "projects/{PROJECT_ID}/voice-scene-01-duo.mp3", "start": 0 }] }
// Le QR code est dessiné par Remotion à partir de qrUrl ; le logo et le fond, copiés par le serveur, sont téléchargés ici.
// "duo" absent (ou null) : un seul personnage, avatar-{format}.mp4. Avec "duo", un clip par réplique
// (avatar-{format}-scene-NN.mp4) et deux calques côte à côte, la boîte de corps en fractions de l'image.
// "pose", "framing", "backdrop", "solidColor", "background", "music", "inserts" et "shots" peuvent manquer dans les travaux plus anciens : Chris debout
// cadré à mi-corps, dégradé par défaut, ni musique ni image, cadrage automatique. Une scène absente de "shots" garde le cadrage automatique.
// "speaker" n'est posé qu'en duo : il dit sur qui porte le gros plan de la scène ; absent, c'est le personnage principal.
// Réplique dite par les deux personnages à la fois : elle a un clip dans chaque calque, celui du second marqué "unison"
// (avatar-{format}-scene-NN-duo.mp4), et sa seconde voix est listée dans "voices", posée par-dessus voice.mp3 au début de sa scène.
// Résultat écrit à la fin dans render-jobs/{RENDER_ID}.result.json :
//   { "state": "done", "outputPath", "sizeBytes", "renderSeconds", "finishedAt" }
//   { "state": "failed", "step", "finishedAt" }
//
// Variables d'environnement :
//   RENDER_ID                     identifiant du rendu (obligatoire)
//   RENDER_BUCKET                 bucket Storage (sinon NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET, pour le test local)
//   GOOGLE_SERVICE_ACCOUNT_JSON   clé JSON du compte de service limité à Storage (GitHub Actions)
//   FIREBASE_ADMIN_*              à défaut, identifiants du serveur (test local avec node --env-file)
import { Storage } from "@google-cloud/storage";
import { JWT } from "google-auth-library";
import { spawn } from "node:child_process";
import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const FORMATS = ["9:16", "4:5", "1:1"];
// Formats de composition du Short. Le 16:9 n'est ouvert qu'au duo : les clips restent au format de "source".
const SHORT_FORMATS = ["9:16", "4:5", "1:1", "16:9"];
const MONTAGE_FORMATS = ["9:16", "4:5", "1:1", "16:9"];
const MONTAGE_MAX_SECONDS = 180;
const MONTAGE_MAX_ITEMS = 80;
const ASSET_EXTENSIONS = ["mp4", "webm", "png", "jpg", "jpeg", "webp", "mp3", "m4a", "wav", "json"];
/** Poses du personnage (src/features/projects/appearance.ts) : elles règlent le cadrage dans Short.tsx. */
const POSES = ["standing", "seated", "desk"];
/** Cadrages particuliers (Framing dans appearance.ts) : "full" = Chris en pied. */
const FRAMINGS = ["full"];
const ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
const MAX_SECONDS = 120;

/** Mêmes limites que SIGNATURE_LIMITS dans l'app (src/features/signatures/schema.ts). */
const SIGNATURE_TEXT_MAX = { displayName: 60, tagline: 120, website: 80, handle: 40, qrUrl: 300 };
const LOGO_EXTENSIONS = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
/** Mêmes types et limites de volume que src/features/music/schema.ts. */
const MUSIC_EXTENSIONS = { "audio/mpeg": "mp3", "audio/mp4": "m4a", "audio/wav": "wav" };
const MUSIC_VOLUME_MIN = 5;
const MUSIC_VOLUME_MAX = 100;
/** Même limite que SCRIPT_LIMITS.scenesMax dans l'app : au plus une image et un plan par scène. */
const SCENES_MAX = 12;
/** Mêmes plans que SHOTS dans l'app (src/features/projects/script.ts). */
const SHOTS = ["chris", "chris_close", "chris_image", "image_close"];
// Duo : le personnage principal d'abord, son partenaire ensuite.
const DUO_SPEAKERS = ["main", "partner"];
// Numéro de réplique dans les noms de fichiers : scène 0 donne 01 (même règle que src/features/projects/video.ts).
const sceneName = (scene) => String(scene + 1).padStart(2, "0");

/** Nom d'un clip de duo : son numéro de scène, suivi de -duo pour le second personnage d'une réplique dite à deux voix. */
const clipName = (clip) => `${sceneName(clip.scene)}${clip.unison ? "-duo" : ""}`;

/** Détourage validé au test local du 2026-11-23 sur la vidéo Kling : bords nets, pas de reflet vert. */
const CHROMA_FILTER = "chromakey=0x00FF00:0.28:0.08,despill=type=green,format=yuva420p";

/** Erreur dont le message est sûr à afficher dans des logs publics. */
class StepError extends Error {
  constructor(step, detail) {
    super(detail ? `${step} : ${detail}` : step);
    this.step = step;
  }
}

const log = (message) => console.log(`[rendu] ${message}`);

/** Client Storage authentifié par un JWT de compte de service, limité au scope lecture/écriture Storage. */
function storageClient() {
  let email, key, projectId;
  if (process.env.GOOGLE_SERVICE_ACCOUNT_JSON) {
    try {
      const json = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_JSON);
      ({ client_email: email, private_key: key, project_id: projectId } = json);
    } catch {
      throw new StepError("Clé du compte de service illisible");
    }
  } else {
    email = process.env.FIREBASE_ADMIN_CLIENT_EMAIL;
    key = process.env.FIREBASE_ADMIN_PRIVATE_KEY?.replace(/\\n/g, "\n");
    projectId = process.env.FIREBASE_ADMIN_PROJECT_ID;
  }
  if (!email || !key || !projectId) throw new StepError("Identifiants Storage absents");
  const authClient = new JWT({ email, key, scopes: ["https://www.googleapis.com/auth/devstorage.read_write"] });
  return new Storage({ projectId, authClient });
}

/** Valide le fichier de travail : il décide de chemins d'écriture, rien n'est accepté tel quel. */
function parseJob(raw, renderId) {
  const job = typeof raw === "object" && raw ? raw : {};
  if (job.version === 2 && job.kind === "montage") return { kind: "montage", ...parseMontageJob(job, renderId) };
  if (job.version !== 1) throw new StepError("Travail invalide", "version");
  if (typeof job.projectId !== "string" || !/^[A-Za-z0-9]{10,40}$/.test(job.projectId)) {
    throw new StepError("Travail invalide", "projectId");
  }
  if (!SHORT_FORMATS.includes(job.format)) throw new StepError("Travail invalide", "format");
  if (job.format === "16:9" && !Array.isArray(job.duo)) throw new StepError("Travail invalide", "format");
  // Format des clips stockes : absent des travaux plus anciens, c'est celui de la composition.
  const source = job.source ?? job.format;
  if (!FORMATS.includes(source)) throw new StepError("Travail invalide", "source");
  const duoWidthRatio = job.duoWidthRatio ?? 1;
  if (typeof duoWidthRatio !== "number" || !(duoWidthRatio > 0 && duoWidthRatio <= 1)) {
    throw new StepError("Travail invalide", "duoWidthRatio");
  }
  if (typeof job.title !== "string" || job.title.length > 200) throw new StepError("Travail invalide", "title");
  const seconds = job.durationSeconds;
  if (typeof seconds !== "number" || !(seconds > 0 && seconds <= MAX_SECONDS)) {
    throw new StepError("Travail invalide", "durationSeconds");
  }
  // Absente des travaux plus anciens : Chris debout.
  const pose = job.pose ?? "standing";
  if (!POSES.includes(pose)) throw new StepError("Travail invalide", "pose");
  const framing = job.framing ?? null;
  if (framing !== null && !FRAMINGS.includes(framing)) throw new StepError("Travail invalide", "framing");
  if (job.showTitle !== undefined && typeof job.showTitle !== "boolean") throw new StepError("Travail invalide", "showTitle");
  if (job.showCaptions !== undefined && typeof job.showCaptions !== "boolean") throw new StepError("Travail invalide", "showCaptions");
  const transparent = job.backdrop === "transparent";
  const duo = parseDuo(job.duo, seconds);
  return {
    kind: "short",
    projectId: job.projectId,
    format: job.format,
    source,
    duoWidthRatio,
    title: job.title.trim(),
    durationSeconds: seconds,
    pose,
    framing,
    ...parseBackdrop(job, renderId),
    showTitle: transparent ? false : job.showTitle !== false,
    showCaptions: transparent ? false : job.showCaptions !== false,
    outputPath: parseOutputPath(job, renderId, job.projectId, transparent),
    // Fond transparent : la vidéo ne porte que les personnages et la voix, l'habillage se pose au montage.
    signature: transparent ? null : parseSignature(job.signature, renderId),
    music: transparent ? null : parseMusic(job.music, renderId),
    inserts: transparent ? [] : parseInserts(job.inserts, renderId, seconds),
    shots: parseShots(job.shots, seconds, duo !== null),
    duo,
    voices: duo ? parseVoices(job.voices, job.projectId, seconds) : [],
  };
}

function parseMontageJob(job, renderId) {
  if (typeof job.projectId !== "string" || !/^[A-Za-z0-9]{10,40}$/.test(job.projectId)) {
    throw new StepError("Travail invalide", "projectId");
  }
  if (!MONTAGE_FORMATS.includes(job.format)) throw new StepError("Travail invalide", "format");
  if (typeof job.title !== "string" || job.title.length > 200) throw new StepError("Travail invalide", "title");
  const seconds = job.durationSeconds;
  if (typeof seconds !== "number" || !(seconds > 0 && seconds <= MONTAGE_MAX_SECONDS)) {
    throw new StepError("Travail invalide", "durationSeconds");
  }
  const transparent = job.backdrop === "transparent";
  const assets = parseMontageAssets(job.assets, renderId);
  const items = parseMontageItems(job.items, assets, seconds);
  return {
    projectId: job.projectId,
    format: job.format,
    title: job.title.trim(),
    durationSeconds: seconds,
    showCaptions: transparent ? false : job.showCaptions !== false,
    ...parseBackdrop(job, renderId),
    outputPath: parseOutputPath(job, renderId, job.projectId, transparent),
    assets,
    items,
  };
}

function parseMontageAssets(raw, renderId) {
  if (!Array.isArray(raw) || raw.length > MONTAGE_MAX_ITEMS) throw new StepError("Travail invalide", "assets");
  return raw.map((item, index) => {
    if (typeof item !== "object" || item === null) throw new StepError("Travail invalide", "assets");
    const ext = typeof item.file === "string" ? item.file.split(".").pop() : "";
    if (!ASSET_EXTENSIONS.includes(ext) || item.path !== `render-jobs/${renderId}.asset-${index}.${ext}`) {
      throw new StepError("Travail invalide", "assets.path");
    }
    if (item.file !== `asset-${index}.${ext}`) throw new StepError("Travail invalide", "assets.file");
    return { path: item.path, file: item.file, chroma: item.chroma === true };
  });
}

function parseMontageItems(raw, assets, durationSeconds) {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MONTAGE_MAX_ITEMS) {
    throw new StepError("Travail invalide", "items");
  }
  return raw.map((item) => {
    if (typeof item !== "object" || item === null) throw new StepError("Travail invalide", "items");
    if (typeof item.id !== "string" || typeof item.type !== "string" || typeof item.track !== "string") {
      throw new StepError("Travail invalide", "items.meta");
    }
    if (typeof item.start !== "number" || typeof item.durationSeconds !== "number" || !(item.durationSeconds > 0)) {
      throw new StepError("Travail invalide", "items.timing");
    }
    if (!(item.start >= 0 && item.start < durationSeconds)) throw new StepError("Travail invalide", "items.start");
    const assetIndex = item.assetIndex;
    if (assetIndex !== null && (!Number.isInteger(assetIndex) || assetIndex < 0 || assetIndex >= assets.length)) {
      throw new StepError("Travail invalide", "items.asset");
    }
    const volume = Number.isFinite(item.volume) ? item.volume : 100;
    const trimStart = typeof item.trimStart === "number" && item.trimStart >= 0 ? item.trimStart : 0;
    const signature = item.signature && typeof item.signature === "object" ? parseMontageSignature(item.signature, assets) : null;
    return {
      id: item.id,
      type: item.type,
      track: item.track,
      start: item.start,
      durationSeconds: item.durationSeconds,
      volume,
      trimStart,
      assetIndex,
      chroma: item.chroma === true,
      showCaptions: item.showCaptions !== false,
      alignmentAssetIndex:
        Number.isInteger(item.alignmentAssetIndex) && item.alignmentAssetIndex >= 0 && item.alignmentAssetIndex < assets.length
          ? item.alignmentAssetIndex
          : null,
      layout: item.layout && typeof item.layout === "object" ? item.layout : undefined,
      title: typeof item.title === "string" ? item.title.slice(0, 200) : undefined,
      titleStyle: item.titleStyle && typeof item.titleStyle === "object" ? item.titleStyle : undefined,
      solidColor: typeof item.solidColor === "string" ? item.solidColor : undefined,
      waveform: item.waveform === true,
      cues: Array.isArray(item.cues) ? item.cues.slice(0, 200) : undefined,
      fadeIn: typeof item.fadeIn === "number" && item.fadeIn >= 0 ? item.fadeIn : undefined,
      voiceOf: typeof item.voiceOf === "string" ? item.voiceOf.slice(0, 64) : undefined,
      bakedVoiceOf: typeof item.bakedVoiceOf === "string" ? item.bakedVoiceOf.slice(0, 64) : undefined,
      signature,
    };
  });
}

function parseMontageSignature(raw, assets) {
  const logoIndex = raw.logoAssetIndex;
  if (logoIndex !== null && logoIndex !== undefined && (!Number.isInteger(logoIndex) || logoIndex < 0 || logoIndex >= assets.length)) {
    throw new StepError("Travail invalide", "signature.logo");
  }
  return {
    displayName: typeof raw.displayName === "string" ? raw.displayName.slice(0, SIGNATURE_TEXT_MAX.displayName) : "",
    tagline: typeof raw.tagline === "string" ? raw.tagline.slice(0, SIGNATURE_TEXT_MAX.tagline) : "",
    website: typeof raw.website === "string" ? raw.website.slice(0, SIGNATURE_TEXT_MAX.website) : "",
    handle: typeof raw.handle === "string" ? raw.handle.slice(0, SIGNATURE_TEXT_MAX.handle) : "",
    qrUrl: typeof raw.qrUrl === "string" ? raw.qrUrl.slice(0, SIGNATURE_TEXT_MAX.qrUrl) : "",
    logoAssetIndex: logoIndex ?? null,
  };
}

/** Valide les images insérées ; liste vide si aucune. Chaque image ne peut venir que de la copie faite pour ce rendu. */
function parseInserts(raw, renderId, durationSeconds) {
  if (raw === null || raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > SCENES_MAX) throw new StepError("Travail invalide", "inserts");
  const seen = new Set();
  return raw.map((item) => {
    if (typeof item !== "object" || item === null) throw new StepError("Travail invalide", "inserts");
    const { scene, type, path, start, end } = item;
    if (!Number.isInteger(scene) || scene < 0 || scene >= SCENES_MAX || seen.has(scene)) {
      throw new StepError("Travail invalide", "inserts.scene");
    }
    seen.add(scene);
    const extension = LOGO_EXTENSIONS[type];
    if (!extension || path !== `render-jobs/${renderId}.insert-${scene}.${extension}`) {
      throw new StepError("Travail invalide", "inserts.path");
    }
    if (typeof start !== "number" || typeof end !== "number" || !(start >= 0 && end > start && start < durationSeconds)) {
      throw new StepError("Travail invalide", "inserts.timing");
    }
    return { scene, path, file: `insert-${scene}.${extension}`, start, end: Math.min(end, durationSeconds) };
  });
}

/**
 * Valide les secondes voix : une réplique dite par les deux personnages a un MP3 de plus, celui du second,
 * joué au début de sa scène. Liste vide si personne ne parle à deux voix.
 */
function parseVoices(raw, projectId, durationSeconds) {
  if (raw === null || raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > SCENES_MAX) throw new StepError("Travail invalide", "voices");
  const seen = new Set();
  return raw.map((item) => {
    if (typeof item !== "object" || item === null) throw new StepError("Travail invalide", "voices");
    const { scene, path, start } = item;
    if (!Number.isInteger(scene) || scene < 0 || scene >= SCENES_MAX || seen.has(scene)) {
      throw new StepError("Travail invalide", "voices.scene");
    }
    seen.add(scene);
    if (path !== `projects/${projectId}/voice-scene-${sceneName(scene)}-duo.mp3`) {
      throw new StepError("Travail invalide", "voices.path");
    }
    if (typeof start !== "number" || !(start >= 0 && start < durationSeconds)) {
      throw new StepError("Travail invalide", "voices.timing");
    }
    return { scene, path, file: `voice-${sceneName(scene)}-duo.mp3`, start };
  });
}

/** Valide les plans des scènes ; liste vide si aucun. */
/**
 * Valide le bloc duo : deux calques, le principal d'abord, un clip par réplique.
 * La boîte de corps est donnée en fractions de l'image, l'échelle en fraction de la hauteur du calque.
 */
function parseDuo(raw, durationSeconds) {
  if (raw === null || raw === undefined) return null;
  if (!Array.isArray(raw) || raw.length !== DUO_SPEAKERS.length) throw new StepError("Travail invalide", "duo");
  return raw.map((item, index) => {
    // Une réplique n'a qu'un clip par calque, mais dite à deux voix elle en a un dans chacun : le compte est par calque.
    const seen = new Set();
    if (typeof item !== "object" || item === null) throw new StepError("Travail invalide", "duo");
    const { speaker, scale, body, clips } = item;
    if (speaker !== DUO_SPEAKERS[index]) throw new StepError("Travail invalide", "duo.speaker");
    if (typeof scale !== "number" || !(scale > 0 && scale <= 4)) throw new StepError("Travail invalide", "duo.scale");
    if (typeof body !== "object" || body === null) throw new StepError("Travail invalide", "duo.body");
    const box = { x: body.x, y: body.y, width: body.width, height: body.height };
    for (const value of Object.values(box)) {
      if (typeof value !== "number" || !(value >= 0 && value <= 1)) throw new StepError("Travail invalide", "duo.body");
    }
    if (!(box.width > 0 && box.height > 0)) throw new StepError("Travail invalide", "duo.body");
    if (!Array.isArray(clips) || clips.length === 0 || clips.length > SCENES_MAX) {
      throw new StepError("Travail invalide", "duo.clips");
    }
    return {
      speaker,
      scale,
      body: box,
      clips: clips.map((clip) => {
        if (typeof clip !== "object" || clip === null) throw new StepError("Travail invalide", "duo.clips");
        const { scene, start, end, unison } = clip;
        if (!Number.isInteger(scene) || scene < 0 || scene >= SCENES_MAX || seen.has(scene)) {
          throw new StepError("Travail invalide", "duo.clips.scene");
        }
        seen.add(scene);
        if (typeof start !== "number" || typeof end !== "number" || !(start >= 0 && end > start && start < durationSeconds)) {
          throw new StepError("Travail invalide", "duo.clips.timing");
        }
        if (unison !== undefined && typeof unison !== "boolean") throw new StepError("Travail invalide", "duo.clips.unison");
        return { scene, start, end: Math.min(end, durationSeconds), unison: unison === true };
      }),
    };
  });
}

function parseShots(raw, durationSeconds, duo) {
  if (raw === null || raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > SCENES_MAX) throw new StepError("Travail invalide", "shots");
  const seen = new Set();
  return raw.map((item) => {
    if (typeof item !== "object" || item === null) throw new StepError("Travail invalide", "shots");
    const { scene, shot, start, end, speaker } = item;
    if (!Number.isInteger(scene) || scene < 0 || scene >= SCENES_MAX || seen.has(scene)) {
      throw new StepError("Travail invalide", "shots.scene");
    }
    seen.add(scene);
    if (!SHOTS.includes(shot)) throw new StepError("Travail invalide", "shots.shot");
    if (typeof start !== "number" || typeof end !== "number" || !(start >= 0 && end > start && start < durationSeconds)) {
      throw new StepError("Travail invalide", "shots.timing");
    }
    if (speaker !== undefined && !(duo && DUO_SPEAKERS.includes(speaker))) throw new StepError("Travail invalide", "shots.speaker");
    const timed = { scene, shot, start, end: Math.min(end, durationSeconds) };
    return speaker === undefined ? timed : { ...timed, speaker };
  });
}

/** Valide la musique du travail ; null si aucune. La piste ne peut venir que de la copie faite pour ce rendu. */
function parseMusic(raw, renderId) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== "object") throw new StepError("Travail invalide", "music");
  const extension = MUSIC_EXTENSIONS[raw.type];
  if (!extension || raw.path !== `render-jobs/${renderId}.music.${extension}`) {
    throw new StepError("Travail invalide", "music");
  }
  const volume = raw.volume;
  if (!Number.isInteger(volume) || volume < MUSIC_VOLUME_MIN || volume > MUSIC_VOLUME_MAX) {
    throw new StepError("Travail invalide", "music.volume");
  }
  return { path: raw.path, file: `music.${extension}`, volume };
}

/** Ancien travail sans outputPath : le fichier unique du format. Un travail nouveau écrit dans renders/{id}. */
function parseOutputPath(job, renderId, projectId, transparent) {
  const ext = transparent ? "webm" : "mp4";
  const slug = job.format.replace(":", "x");
  const legacy = `projects/${projectId}/render-${slug}.${ext}`;
  const archived = `projects/${projectId}/renders/${renderId}.${ext}`;
  if (job.outputPath === undefined) return legacy;
  if (job.outputPath !== legacy && job.outputPath !== archived) throw new StepError("Travail invalide", "outputPath");
  return job.outputPath;
}

/** Ancien travail sans backdrop : image si un fond est copié, sinon le dégradé Remotion. */
function parseBackdrop(job, renderId) {
  const backdrop = job.backdrop ?? (job.background ? "image" : "gradient");
  if (!["gradient", "image", "solid", "transparent"].includes(backdrop)) throw new StepError("Travail invalide", "backdrop");
  const solidColor = backdrop === "solid" ? job.solidColor : null;
  if (backdrop === "solid" && (typeof solidColor !== "string" || !/^#[0-9A-Fa-f]{6}$/.test(solidColor))) {
    throw new StepError("Travail invalide", "solidColor");
  }
  const background = backdrop === "image" ? parseBackground(job.background, renderId) : null;
  if (backdrop === "image" && !background) throw new StepError("Travail invalide", "background");
  return { backdrop, solidColor, background };
}

/** Valide le fond du travail ; null si aucun. L'image ne peut venir que de la copie faite pour ce rendu. */
function parseBackground(raw, renderId) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== "object") throw new StepError("Travail invalide", "background");
  const extension = LOGO_EXTENSIONS[raw.type];
  if (!extension || raw.path !== `render-jobs/${renderId}.background.${extension}`) {
    throw new StepError("Travail invalide", "background");
  }
  return { path: raw.path, file: `background.${extension}` };
}

/** Valide la signature du travail ; null si aucune. Le logo ne peut venir que de la copie faite pour ce rendu. */
function parseSignature(raw, renderId) {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "object") throw new StepError("Travail invalide", "signature");
  const signature = {};
  for (const [field, max] of Object.entries(SIGNATURE_TEXT_MAX)) {
    const value = raw[field];
    if (typeof value !== "string" || value.length > max) throw new StepError("Travail invalide", `signature.${field}`);
    signature[field] = value.trim();
  }
  if (signature.qrUrl) {
    let url;
    try {
      url = new URL(signature.qrUrl);
    } catch {
      throw new StepError("Travail invalide", "signature.qrUrl");
    }
    if (url.protocol !== "https:") throw new StepError("Travail invalide", "signature.qrUrl");
  }
  let logo = null;
  if (raw.logoPath !== null || raw.logoType !== null) {
    const extension = LOGO_EXTENSIONS[raw.logoType];
    if (!extension || raw.logoPath !== `render-jobs/${renderId}.logo.${extension}`) {
      throw new StepError("Travail invalide", "signature.logo");
    }
    logo = { path: raw.logoPath, file: `logo.${extension}` };
  }
  return { ...signature, logo };
}

/** Lance une commande sans shell ; ses erreurs restent dans les logs, elles ne contiennent que des chemins locaux. */
function run(step, command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: ROOT, stdio: ["ignore", "inherit", "inherit"] });
    child.on("error", () => reject(new StepError(step, "commande introuvable")));
    child.on("exit", (code) => (code === 0 ? resolve() : reject(new StepError(step, `code ${code}`))));
  });
}

/** Opération Storage dont l'erreur est réduite à son code : un message Google contiendrait le chemin. */
async function storageStep(step, action) {
  try {
    return await action();
  } catch (error) {
    throw new StepError(step, typeof error === "object" && error && "code" in error ? `code ${error.code}` : "échec");
  }
}

async function renderMontage(job, { bucket, work, output, renderId }) {
  log("téléchargement des médias du montage");
  const files = job.assets.map((asset) => ({ ...asset, local: asset.file }));
  for (const asset of files) {
    await storageStep(`Téléchargement de ${asset.file}`, () =>
      bucket.file(asset.path).download({ destination: join(work, asset.file) }),
    );
  }
  for (const asset of files) {
    if (!asset.chroma) continue;
    const keyed = asset.file.replace(/\.[^.]+$/, ".webm");
    log("détourage d'un avatar");
    await run("Détourage", "ffmpeg", [
      "-v", "error", "-y",
      "-i", join(work, asset.file),
      "-vf", CHROMA_FILTER,
      "-map", "0:v:0",
      "-map", "0:a:0?",
      "-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-b:v", "0", "-crf", "30",
      "-auto-alt-ref", "0", "-row-mt", "1", "-deadline", "good", "-cpu-used", "4",
      "-c:a", "libopus", "-b:a", "128k",
      join(work, keyed),
    ]);
    asset.local = keyed;
  }
  const items = job.items.map((item) => {
    const asset = item.assetIndex === null ? null : files[item.assetIndex];
    const src = asset ? `jobs/${renderId}/${asset.local}` : null;
    const alignmentAsset = item.alignmentAssetIndex === null || item.alignmentAssetIndex === undefined ? null : files[item.alignmentAssetIndex];
    const alignmentSrc = alignmentAsset ? `jobs/${renderId}/${alignmentAsset.local}` : null;
    const signature = item.signature
      ? {
          ...item.signature,
          logo:
            item.signature.logoAssetIndex === null || item.signature.logoAssetIndex === undefined
              ? null
              : `jobs/${renderId}/${files[item.signature.logoAssetIndex].local}`,
        }
      : null;
    return { ...item, src, alignmentSrc, signature };
  });
  const props = {
    format: job.format,
    durationSeconds: job.durationSeconds,
    showCaptions: job.showCaptions,
    backdrop: job.backdrop,
    solidColor: job.solidColor,
    items,
  };
  const propsFile = join(work, "props.json");
  await writeFile(propsFile, JSON.stringify(props));
  const transparent = job.backdrop === "transparent";
  const produced = transparent ? join(ROOT, "out", `${renderId}.webm`) : output;
  const cli = join(dirname(createRequire(import.meta.url).resolve("@remotion/cli/package.json")), "remotion-cli.js");
  const args = [cli, "render", "src/index.ts", "Montage", produced, `--props=${propsFile}`, "--log=error"];
  // Sans yuva420p, ffmpeg aplatit la couche alpha sur du noir.
  if (transparent) args.push("--codec=vp9", "--image-format=png", "--pixel-format=yuva420p");
  log(`montage Remotion Timeline (${job.format}, ${job.items.length} élément(s))`);
  const renderStart = Date.now();
  await run("Rendu Remotion", process.execPath, args);
  log(`montage terminé en ${Math.round((Date.now() - renderStart) / 1000)} s`);
  return produced;
}

async function main() {
  const renderId = process.env.RENDER_ID ?? "";
  if (!ID_PATTERN.test(renderId)) throw new StepError("Identifiant de rendu invalide");
  const bucketName = (process.env.RENDER_BUCKET || process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET || "").trim();
  if (!bucketName) throw new StepError("Bucket Storage absent");

  const bucket = storageClient().bucket(bucketName);
  const resultFile = bucket.file(`render-jobs/${renderId}.result.json`);
  const started = Date.now();
  // Dossier de travail dans public/ : Remotion sert ces fichiers via staticFile(). Ignoré par Git.
  const work = join(ROOT, "public", "jobs", renderId);
  const output = join(ROOT, "out", `${renderId}.mp4`);
  let produced = output;

  try {
    log("lecture du travail");
    const [content] = await storageStep("Lecture du travail", () => bucket.file(`render-jobs/${renderId}.json`).download());
    let raw;
    try {
      raw = JSON.parse(content.toString("utf8"));
    } catch {
      throw new StepError("Travail invalide", "JSON");
    }
    const job = parseJob(raw, renderId);

    await rm(work, { recursive: true, force: true });
    await mkdir(work, { recursive: true });
    await mkdir(join(ROOT, "out"), { recursive: true });

    if (job.kind === "montage") {
      produced = await renderMontage(job, { bucket, work, output, renderId });
    } else {
    const slug = job.source.replace(":", "x");
    const base = `projects/${job.projectId}`;

    log("téléchargement des médias");
    // Duo : un clip Kling par réplique, nommé par son numéro de scène ; celui du second personnage sur une
    // réplique dite à deux voix prend le suffixe -duo, la scène en ayant deux.
    const duoClips = job.duo ? job.duo.flatMap((layer) => layer.clips.map(clipName)) : [];
    const inputs = [
      ...(job.duo
        ? duoClips.map((name) => [`${base}/avatar-${slug}-scene-${name}.mp4`, `avatar-${name}.mp4`])
        : [[`${base}/avatar-${slug}.mp4`, "avatar.mp4"]]),
      [`${base}/voice.mp3`, "voice.mp3"],
      ...(job.voices ?? []).map((track) => [track.path, track.file]),
      [`${base}/voice-alignment.json`, "voice-alignment.json"],
    ];
    if (job.signature?.logo) inputs.push([job.signature.logo.path, job.signature.logo.file]);
    if (job.background) inputs.push([job.background.path, job.background.file]);
    if (job.music) inputs.push([job.music.path, job.music.file]);
    for (const insert of job.inserts) inputs.push([insert.path, insert.file]);
    for (const [source, name] of inputs) {
      await storageStep(`Téléchargement de ${name}`, () => bucket.file(source).download({ destination: join(work, name) }));
    }

    log(`détourage du fond vert${job.duo ? ` (${duoClips.length} clips)` : ""}`);
    const keyStart = Date.now();
    // Chaque clip est coupé à la durée de sa réplique : la queue muette de Kling ne passe pas le montage.
    const toKey = job.duo
      ? job.duo.flatMap((layer) => layer.clips.map((clip) => ({ name: `avatar-${clipName(clip)}`, seconds: clip.end - clip.start })))
      : [{ name: "avatar", seconds: job.durationSeconds }];
    for (const { name, seconds } of toKey) {
      await run("Détourage", "ffmpeg", [
        "-v", "error", "-y",
        "-i", join(work, `${name}.mp4`),
        "-t", String(seconds),
        "-vf", CHROMA_FILTER,
        "-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-b:v", "0", "-crf", "30",
        "-auto-alt-ref", "0", "-row-mt", "1", "-deadline", "good", "-cpu-used", "4", "-an",
        join(work, `${name}.webm`),
      ]);
    }
    log(`détourage terminé en ${Math.round((Date.now() - keyStart) / 1000)} s`);

    // Un seul calque : le remux suffit. Un duo en a deux, il passe par le montage Remotion en WebM alpha.
    if (job.backdrop === "transparent" && !job.duo) {
      log("export WebM transparent, sans montage");
      produced = join(ROOT, "out", `${renderId}.webm`);
      await run("Mixage", "ffmpeg", [
        "-v", "error", "-y",
        "-i", join(work, "avatar.webm"),
        "-i", join(work, "voice.mp3"),
        "-t", String(job.durationSeconds),
        "-map", "0:v:0", "-map", "1:a:0",
        "-c:v", "copy", "-c:a", "libopus", "-b:a", "128k",
        "-shortest",
        produced,
      ]);
    } else {
    if (job.backdrop === "transparent") produced = join(ROOT, "out", `${renderId}.webm`);
    const props = {
      format: job.format,
      title: job.title,
      avatar: job.duo ? null : `jobs/${renderId}/avatar.webm`,
      duo:
        job.duo?.map(({ speaker, scale, body, clips }) => ({
          speaker,
          scale,
          body,
          clips: clips.map((clip) => ({ src: `jobs/${renderId}/avatar-${clipName(clip)}.webm`, start: clip.start, end: clip.end })),
        })) ?? null,
      duoWidthRatio: job.duoWidthRatio,
      audio: `jobs/${renderId}/voice.mp3`,
      voices: (job.voices ?? []).map((track) => ({ src: `jobs/${renderId}/${track.file}`, start: track.start })),
      alignment: `jobs/${renderId}/voice-alignment.json`,
      durationSeconds: job.durationSeconds,
      pose: job.pose,
      framing: job.framing,
      solidColor: job.solidColor,
      transparent: job.backdrop === "transparent",
      showTitle: job.showTitle,
      showCaptions: job.showCaptions,
      background: job.background ? `jobs/${renderId}/${job.background.file}` : null,
      music: job.music ? { src: `jobs/${renderId}/${job.music.file}`, volume: job.music.volume / 100 } : null,
      inserts: job.inserts.map(({ scene, file, start, end }) => ({ scene, src: `jobs/${renderId}/${file}`, start, end })),
      shots: job.shots,
      signature: job.signature && {
        displayName: job.signature.displayName,
        tagline: job.signature.tagline,
        website: job.signature.website,
        handle: job.signature.handle,
        qrUrl: job.signature.qrUrl,
        logo: job.signature.logo ? `jobs/${renderId}/${job.signature.logo.file}` : null,
      },
    };
    const propsFile = join(work, "props.json");
    await writeFile(propsFile, JSON.stringify(props));

    log(`montage Remotion (${job.format}${job.background ? ", avec fond" : ""}${job.music ? ", avec musique" : ""}${job.inserts.length ? `, ${job.inserts.length} image(s)` : ""}${job.duo ? `, duo de ${duoClips.length} réplique(s)` : ""}${job.shots.length ? `, ${job.shots.length} plan(s)` : ""}${job.signature ? ", avec signature" : ""})`);
    const renderStart = Date.now();
    // Le paquet n'exporte pas son binaire : on le retrouve à partir de son package.json.
    const cli = join(dirname(createRequire(import.meta.url).resolve("@remotion/cli/package.json")), "remotion-cli.js");
    const args = [cli, "render", "src/index.ts", "Short", produced, `--props=${propsFile}`, "--log=error"];
    // VP9 et PNG gardent la couche alpha ; sans yuva420p, ffmpeg l'aplatit sur du noir.
    if (job.backdrop === "transparent") args.push("--codec=vp9", "--image-format=png", "--pixel-format=yuva420p");
    await run("Rendu Remotion", process.execPath, args);
    log(`montage terminé en ${Math.round((Date.now() - renderStart) / 1000)} s`);
    }
    }

    log("envoi de la vidéo");
    const transparent = job.backdrop === "transparent";
    const outputPath = job.outputPath;
    await storageStep("Envoi de la vidéo", () =>
      bucket.upload(produced, { destination: outputPath, contentType: transparent ? "video/webm" : "video/mp4", metadata: { cacheControl: "private, max-age=0" } }),
    );
    const { size } = await stat(produced);
    await storageStep("Écriture du résultat", () =>
      resultFile.save(
        JSON.stringify({
          state: "done",
          outputPath,
          sizeBytes: size,
          renderSeconds: Math.round((Date.now() - started) / 1000),
          finishedAt: new Date().toISOString(),
        }),
        { contentType: "application/json", resumable: false },
      ),
    );
    log(`terminé en ${Math.round((Date.now() - started) / 1000)} s (${(size / 1e6).toFixed(1)} Mo)`);
  } catch (error) {
    const step = error instanceof StepError ? error.step : "Erreur inattendue";
    // Le serveur lit ce fichier pour afficher l'échec ; s'il ne peut pas être écrit, le statut du workflow suffit.
    await resultFile
      .save(JSON.stringify({ state: "failed", step, finishedAt: new Date().toISOString() }), {
        contentType: "application/json",
        resumable: false,
      })
      .catch(() => log("résultat d'échec non enregistré"));
    throw error;
  } finally {
    await rm(work, { recursive: true, force: true });
    await rm(output, { force: true });
    await rm(join(ROOT, "out", `${renderId}.webm`), { force: true });
  }
}

main().catch((error) => {
  // Seuls les messages de StepError sont affichés : les autres pourraient contenir des données privées.
  // RENDER_DEBUG=1 affiche l'erreur complète, pour un test local uniquement (jamais dans le workflow).
  if (process.env.RENDER_DEBUG === "1" && !process.env.CI) console.error(error);
  console.error(`[rendu] échec : ${error instanceof StepError ? error.message : "erreur inattendue"}`);
  process.exitCode = 1;
});
