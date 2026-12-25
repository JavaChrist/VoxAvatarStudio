import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Background } from "../backgrounds/schema.ts";
import type { Music } from "../music/schema.ts";
import type { Signature } from "../signatures/schema.ts";
import {
  MAX_RESOLVE_BYTES,
  MEDIA_LIBRARY_LIMIT,
  MEDIA_NO_STORE,
  MEDIA_URL_TTL_SECONDS,
  clipCompatible,
  compileMediaLibrary,
  declaredMedia,
  handleResolveHttp,
  isOwnedSignatureLogoPath,
  mediaHttp,
  parseListProjectId,
  isOwnedBackgroundPath,
  isOwnedMusicPath,
  parseResolveBody,
  readRequestBytes,
  renderPathStability,
  resolveBackgroundAsset,
  resolveMediaItems,
  resolveSoundtrack,
  runListMedia,
  runResolveMedia,
  type HttpJson,
  type MediaResolveDeps,
} from "./media.ts";
import type { Project } from "./schema.ts";
import type { Voice } from "./voice.ts";

const user = { uid: "user-a" };
const other = { uid: "user-b" };

const voice = (projectId: string, extra: Partial<Voice> = {}): Voice => ({
  storagePath: `projects/${projectId}/voice.mp3`,
  alignmentPath: `projects/${projectId}/voice-alignment.json`,
  durationSeconds: 12,
  characters: 40,
  model: "eleven_v4",
  scenes: [{ start: 0, end: 12 }],
  scriptHash: "00000000",
  generatedAt: "2026-12-01T00:00:00.000Z",
  ...extra,
});

const project = (id: string, patch: Partial<Project> = {}): Project => ({
  id,
  topic: `Sujet ${id}`,
  notes: "",
  tone: "serieux",
  formats: ["9:16"],
  duration: "15-30",
  status: "draft",
  script: null,
  voice: null,
  avatars: {},
  partnerAvatars: {},
  renders: {},
  transparentRenders: {},
  renderLibrary: [],
  showTitle: true,
  showCaptions: true,
  signatureOverride: null,
  inserts: {},
  imports: {},
  appearance: null,
  partner: null,
  animationPrompt: "",
  kind: null,
  timeline: { status: "absent" },
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-02T00:00:00.000Z",
  folderId: null,
  favorite: false,
  archivedAt: null,
  ...patch,
});

const track = (id: string, name: string): Music => ({
  id,
  name,
  track: { storagePath: `music/${id}/track-1.mp3`, contentType: "audio/mpeg", sizeBytes: 10, uploadedAt: "2026-12-01T00:00:00.000Z" },
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
});

const background = (id: string, name: string): Background => ({
  id,
  name,
  image: { storagePath: `backgrounds/${id}/image-1.png`, contentType: "image/png", sizeBytes: 10, uploadedAt: "2026-12-01T00:00:00.000Z" },
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
});

const signature = (id: string, name: string, withLogo = false): Signature => ({
  id,
  name,
  displayName: name,
  tagline: "",
  website: "",
  handle: "",
  qrUrl: "",
  logo: withLogo
    ? { storagePath: `signatures/${id}/logo-1.png`, contentType: "image/png", sizeBytes: 8, uploadedAt: "2026-12-01T00:00:00.000Z" }
    : null,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
});

function resolveDeps(opts: {
  projects?: Record<string, Project | null>;
  signatures?: Record<string, Signature | null>;
  music?: Record<string, Music | null>;
  backgrounds?: Record<string, Background | null>;
  files?: Record<string, boolean>;
  generations?: Record<string, string>;
  projectError?: boolean;
  fileError?: boolean;
  signError?: boolean;
  musicError?: boolean;
}): MediaResolveDeps & { projectReads: string[]; fileReads: string[]; signs: string[]; signatureReads: string[]; musicReads: string[]; backgroundReads: string[] } {
  const projectReads: string[] = [];
  const fileReads: string[] = [];
  const signs: string[] = [];
  const signatureReads: string[] = [];
  const musicReads: string[] = [];
  const backgroundReads: string[] = [];
  return {
    projectReads,
    fileReads,
    signs,
    signatureReads,
    musicReads,
    backgroundReads,
    getProject: async (_uid, id) => {
      projectReads.push(id);
      if (opts.projectError) throw new Error("firestore");
      return opts.projects?.[id] ?? null;
    },
    getSignature: async (_uid, id) => {
      signatureReads.push(id);
      return opts.signatures?.[id] ?? null;
    },
    getMusic: async (_uid, id) => {
      musicReads.push(id);
      if (opts.musicError) throw new Error("firestore");
      return opts.music?.[id] ?? null;
    },
    getBackground: async (_uid, id) => {
      backgroundReads.push(id);
      return opts.backgrounds?.[id] ?? null;
    },
    fileMeta: async (path) => {
      fileReads.push(path);
      if (opts.fileError) throw new Error("storage");
      if (!(opts.files?.[path] ?? false)) return { exists: false, generation: null };
      const generation = opts.generations?.[path];
      if (generation === "") return { exists: true, generation: null };
      return { exists: true, generation: generation ?? "1" };
    },
    signRead: async (path, ttl) => {
      signs.push(path);
      if (opts.signError) throw new Error("sign");
      assert.equal(ttl, MEDIA_URL_TTL_SECONDS);
      return { url: `https://signed.example/${path}`, expiresAt: "2026-12-08T12:00:00.000Z" };
    },
  };
}

describe("bibliothèque de médias", () => {
  it("priorise le projet courant, inclut les archives et exclut les générations inachevées", () => {
    const current = project("courant", {
      voice: voice("courant"),
      updatedAt: "2026-01-01T00:00:00.000Z",
      avatars: {
        "9:16": {
          format: "9:16",
          state: "running",
          requestId: "r1",
          voiceGeneratedAt: "t",
          voiceSeconds: 1,
          estimatedCostUsd: 1,
          submittedAt: "t",
          completedAt: null,
          storagePath: "projects/courant/avatar-9x16.mp4",
          durationSeconds: null,
          costUsd: null,
          error: null,
        },
      },
    });
    const archived = project("archive", {
      voice: voice("archive"),
      archivedAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-08T00:00:00.000Z",
    });
    const lib = compileMediaLibrary([archived, current], [track("m1", "Guitare")], [background("b1", "Bureau")], [signature("s1", "Fin")], "courant");
    assert.equal(lib.presence, "declared");
    assert.equal(lib.items[0]?.sourceProjectId, "courant");
    assert.ok(lib.items.some((item) => item.sourceProjectId === "archive" && item.archived === true));
    assert.equal(lib.items.some((item) => item.category === "avatar"), false);
    assert.deepEqual(lib.items.find((item) => item.category === "music")?.clipTypes, []);
    assert.deepEqual(lib.items.find((item) => item.category === "music")?.timelineRoles, ["soundtrack"]);
    assert.deepEqual(lib.items.find((item) => item.category === "background")?.clipTypes, []);
    assert.deepEqual(lib.items.find((item) => item.category === "background")?.timelineRoles, ["sequence_background"]);
    assert.deepEqual(lib.items.find((item) => item.category === "signature")?.clipTypes, ["signature"]);
    assert.equal(lib.items.find((item) => item.category === "voice")?.versionable, true);
    assert.equal(lib.items.some((item) => item.id.includes("chris") || (item.media?.storagePath ?? "").startsWith("characters/")), false);
    assert.equal(JSON.stringify(lib).includes("ownerUid"), false);
    assert.equal(lib.items.some((item) => "url" in item), false);
  });

  it("marque une voix périmée et un WebM terminé", () => {
    const source = project("p1", {
      voice: voice("p1"),
      script: {
        title: "T",
        scenes: [{ spokenText: "Bonjour", visualIntent: "x", words: 1, estimatedSeconds: 1 }],
        totalWords: 1,
        estimatedSeconds: 1,
        targetSeconds: 12,
        model: "m",
        generatedAt: "t",
      },
      renderLibrary: [
        {
          format: "9:16",
          state: "done",
          renderId: "renduwebm01renduwebm",
          runId: 1,
          avatarCompletedAt: "t",
          submittedAt: "2026-12-08T00:00:00.000Z",
          completedAt: "t",
          storagePath: "projects/p1/renders/renduwebm01renduwebm.webm",
          sizeBytes: 10,
          renderSeconds: 1,
          durationSeconds: 8,
          error: null,
          backdrop: "transparent",
        },
      ],
    });
    const lib = compileMediaLibrary([source], [], [], [], "p1");
    assert.equal(lib.items.find((item) => item.category === "voice")?.voiceStale, true);
    const webm = lib.items.find((item) => item.category === "render");
    assert.equal(webm?.media?.storagePath.endsWith(".webm"), true);
    assert.deepEqual(webm?.clipTypes, ["video"]);
    assert.equal(webm?.referenceStability, "distinct_path");
  });

  it("identifie les chemins remplaçables sans garantir l'immuabilité des archives", () => {
    assert.equal(renderPathStability("p1", "projects/p1/render-9x16.mp4"), "replaceable");
    assert.equal(renderPathStability("p1", "projects/p1/renders/abcabcabcabcabc.webm"), "distinct_path");
    const source = project("p1", {
      voice: voice("p1"),
      avatars: {
        "9:16": {
          format: "9:16",
          state: "done",
          requestId: "r1",
          voiceGeneratedAt: "t",
          voiceSeconds: 1,
          estimatedCostUsd: 1,
          submittedAt: "t",
          completedAt: "t",
          storagePath: "projects/p1/avatar-9x16.mp4",
          durationSeconds: 5,
          costUsd: 1,
          error: null,
        },
      },
    });
    const lib = compileMediaLibrary([source], [], [], [], null);
    assert.equal(lib.items.find((item) => item.category === "voice")?.referenceStability, "replaceable");
    assert.equal(lib.items.find((item) => item.category === "avatar")?.referenceStability, "replaceable");
  });

  it("liste un avatar au chemin illisible sans le rendre collable", () => {
    const source = project("p1", {
      avatars: {
        "9:16": {
          format: "9:16",
          state: "done",
          requestId: "r1",
          voiceGeneratedAt: "t",
          voiceSeconds: 1,
          estimatedCostUsd: 1,
          submittedAt: "t",
          completedAt: "t",
          storagePath: "gs://bucket/projects/p1/avatar-9x16.mp4",
          durationSeconds: 5,
          costUsd: 1,
          error: null,
        },
      },
    });
    const lib = compileMediaLibrary([source], [], [], [], "p1");
    const avatar = lib.items.find((item) => item.category === "avatar");
    assert.deepEqual(avatar?.clipTypes, []);
    assert.equal(Boolean(avatar?.unusableReason), true);
    assert.equal(avatar?.media, undefined);
  });

  it("tronque à 200 éléments", () => {
    const music = Array.from({ length: MEDIA_LIBRARY_LIMIT + 1 }, (_, index) => track(`m${index}`, `Piste ${String(index).padStart(3, "0")}`));
    const lib = compileMediaLibrary([], music, [], [], null);
    assert.equal(lib.truncated, true);
    assert.equal(lib.items.length, MEDIA_LIBRARY_LIMIT);
  });
});

describe("requête GET /api/media", () => {
  const listDeps = (projects: Project[], forbiddenUid?: string) => ({
    getProject: async (uid: string, id: string) => {
      if (forbiddenUid && uid === forbiddenUid) return null;
      return projects.find((row) => row.id === id) ?? null;
    },
    listProjects: async (uid: string) => (forbiddenUid && uid === forbiddenUid ? [] : projects),
    listMusic: async () => [],
    listBackgrounds: async () => [],
    listSignatures: async () => [],
  });

  it("refuse une session absente avant toute lecture", async () => {
    let listed = false;
    const result = await runListMedia(null, null, {
      getProject: async () => null,
      listProjects: async () => {
        listed = true;
        return [];
      },
      listMusic: async () => [],
      listBackgrounds: async () => [],
      listSignatures: async () => [],
    });
    assert.equal(result.status, 401);
    assert.equal(result.headers["Cache-Control"], MEDIA_NO_STORE);
    assert.equal(listed, false);
  });

  it("renvoie 404 identique pour un projet inexistant, un id illisible ou un autre propriétaire", async () => {
    const owned = [project("p1", { voice: voice("p1") })];
    const missing = await runListMedia(user, "inconnuinconnuinconnu12", listDeps(owned));
    const otherOwner = await runListMedia(other, "p1", listDeps(owned, other.uid));
    const badId = await runListMedia(user, "../x", listDeps(owned));
    assert.deepEqual(missing, mediaHttp(404, { error: "not_found" }));
    assert.deepEqual(otherOwner, mediaHttp(404, { error: "not_found" }));
    assert.deepEqual(badId, mediaHttp(404, { error: "not_found" }));
  });

  it("sert le même contrat à une identité machine et navigateur", async () => {
    const owned = [project("p1", { voice: voice("p1") })];
    const browser = await runListMedia({ uid: "uid-nav" }, null, listDeps(owned));
    const machine = await runListMedia({ uid: "uid-nav" }, null, listDeps(owned));
    assert.equal(browser.status, 200);
    assert.deepEqual(browser, machine);
  });

  it("signale une erreur Firestore sans mutation", async () => {
    const result = await runListMedia(user, null, {
      getProject: async () => null,
      listProjects: async () => {
        throw new Error("firestore");
      },
      listMusic: async () => [],
      listBackgrounds: async () => [],
      listSignatures: async () => [],
    });
    assert.equal(result.status, 500);
    assert.equal(result.headers["Cache-Control"], MEDIA_NO_STORE);
  });
});

describe("résolution", () => {
  const ready = project("p1", {
    voice: voice("p1"),
    inserts: { "0": { storagePath: "projects/p1/inserts/scene-0-1.png", contentType: "image/png", sizeBytes: 4, uploadedAt: "t" } },
    avatars: {
      "9:16": {
        format: "9:16",
        state: "done",
        requestId: "r1",
        voiceGeneratedAt: "t",
        voiceSeconds: 1,
        estimatedCostUsd: 1,
        submittedAt: "t",
        completedAt: "t",
        storagePath: "projects/p1/avatar-9x16.mp4",
        durationSeconds: 5,
        costUsd: 1,
        error: null,
      },
    },
    renderLibrary: [
      {
        format: "9:16",
        state: "done",
        renderId: "rendulegacy01renduleg",
        runId: 1,
        avatarCompletedAt: "t",
        submittedAt: "t",
        completedAt: "t",
        storagePath: "projects/p1/render-9x16.mp4",
        sizeBytes: 1,
        renderSeconds: 1,
        error: null,
      },
    ],
  });

  it("accepte le projet courant, un autre projet du même compte et un projet archivé", async () => {
    const otherProject = project("p2", { voice: voice("p2"), archivedAt: "2026-12-01T00:00:00.000Z" });
    const deps = resolveDeps({
      projects: { p1: ready, p2: otherProject },
      files: { "projects/p1/voice.mp3": true, "projects/p2/voice.mp3": true },
    });
    const result = await runResolveMedia(user, {
      items: [
        { clipType: "audio", media: { kind: "ref", projectId: "p1", storagePath: "projects/p1/voice.mp3" } },
        { clipType: "audio", media: { kind: "ref", projectId: "p2", storagePath: "projects/p2/voice.mp3" } },
      ],
    }, deps);
    assert.equal(result.status, 200);
    const body = result.body as { results: { status: string }[] };
    assert.deepEqual(body.results.map((row) => row.status), ["ok", "ok"]);
  });

  it("renvoie la même erreur opaque pour un autre propriétaire et un projet inexistant", async () => {
    const deps = resolveDeps({ projects: { p1: ready } });
    const foreign = await resolveMediaItems(other.uid, [{ clipType: "audio", media: { kind: "ref", projectId: "p1", storagePath: "projects/p1/voice.mp3" } }], false, {
      ...deps,
      getProject: async () => null,
    });
    const missing = await resolveMediaItems(user.uid, [{ clipType: "audio", media: { kind: "ref", projectId: "absent", storagePath: "projects/absent/voice.mp3" } }], false, deps);
    assert.equal(foreign[0]?.status, "source_unavailable");
    assert.equal(missing[0]?.status, "source_unavailable");
    assert.equal(deps.fileReads.length, 0);
  });

  it("refuse les références falsifiées sans Storage", async () => {
    const parsed = parseResolveBody({
      items: [
        { clipType: "audio", media: { kind: "ref", projectId: "p1", storagePath: "projects/p1/../p2/voice.mp3" } },
        { clipType: "audio", media: { kind: "ref", projectId: "autre", storagePath: "projects/p1/voice.mp3" } },
        { clipType: "audio", media: { kind: "ref", projectId: "p1", storagePath: "https://evil.example/a.mp3" } },
      ],
    });
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    const deps = resolveDeps({ projects: { p1: ready } });
    const results = await resolveMediaItems(user.uid, parsed.items, true, deps);
    assert.ok(results.every((row) => row.status === "invalid_ref"));
    assert.equal(deps.projectReads.length, 0);
    assert.equal(deps.fileReads.length, 0);
    assert.equal(deps.signs.length, 0);
  });

  it("distingue média non déclaré, fichier absent et incompatibilité avant Storage", async () => {
    const deps = resolveDeps({
      projects: { p1: ready },
      files: { "projects/p1/voice.mp3": false, "projects/p1/avatar-9x16.mp4": true },
    });
    const unbound = await resolveMediaItems(user.uid, [{ clipType: "audio", media: { kind: "ref", projectId: "p1", storagePath: "projects/p1/orphan.mp3" } }], false, deps);
    const missing = await resolveMediaItems(user.uid, [{ clipType: "audio", media: { kind: "ref", projectId: "p1", storagePath: "projects/p1/voice.mp3" } }], false, deps);
    const mismatch = await resolveMediaItems(user.uid, [{ clipType: "audio", media: { kind: "ref", projectId: "p1", storagePath: "projects/p1/avatar-9x16.mp4" } }], true, deps);
    assert.equal(unbound[0]?.status, "media_unbound");
    assert.equal(missing[0]?.status, "file_missing");
    assert.equal(mismatch[0]?.status, "incompatible");
    assert.deepEqual(deps.fileReads, ["projects/p1/voice.mp3"]);
    assert.equal(deps.signs.length, 0);
  });

  it("évalue la compatibilité par clip et déduplique projet et fichier", async () => {
    const deps = resolveDeps({
      projects: { p1: ready },
      files: { "projects/p1/voice.mp3": true, "projects/p1/avatar-9x16.mp4": true },
    });
    const results = await resolveMediaItems(
      user.uid,
      [
        { clipType: "audio", media: { kind: "ref", projectId: "p1", storagePath: "projects/p1/voice.mp3" } },
        { clipType: "video", media: { kind: "ref", projectId: "p1", storagePath: "projects/p1/voice.mp3" } },
        { clipType: "video", media: { kind: "ref", projectId: "p1", storagePath: "projects/p1/avatar-9x16.mp4" } },
        { clipType: "audio", media: { kind: "ref", projectId: "p1", storagePath: "projects/p1/voice.mp3" } },
      ],
      false,
      deps,
    );
    assert.deepEqual(results.map((row) => row.status), ["ok", "incompatible", "ok", "ok"]);
    assert.deepEqual(deps.projectReads, ["p1"]);
    assert.deepEqual(deps.fileReads, ["projects/p1/voice.mp3", "projects/p1/avatar-9x16.mp4"]);
    assert.equal(clipCompatible("video", "voice"), false);
  });

  it("applique les limites 0, 1, 30 et 31", () => {
    const media = { kind: "ref" as const, projectId: "p1", storagePath: "projects/p1/voice.mp3" };
    const one = { clipType: "audio" as const, media };
    assert.equal(parseResolveBody({ items: [] }).ok, false);
    assert.equal(parseResolveBody({ items: [one] }).ok, true);
    assert.equal(parseResolveBody({ items: Array.from({ length: 30 }, () => one) }).ok, true);
    const tooMany = parseResolveBody({ items: Array.from({ length: 31 }, () => one) });
    assert.equal(tooMany.ok, false);
    if (!tooMany.ok) assert.equal(tooMany.error, "too_many_clips");
  });

  it("n'émet une URL que pour un média autorisé et demandé", async () => {
    const deps = resolveDeps({ projects: { p1: ready }, files: { "projects/p1/voice.mp3": true } });
    const withUrl = await runResolveMedia(user, { wantUrl: true, items: [{ clipType: "audio", media: { kind: "ref", projectId: "p1", storagePath: "projects/p1/voice.mp3" } }] }, deps);
    const silent = await runResolveMedia(user, { wantUrl: false, items: [{ clipType: "audio", media: { kind: "ref", projectId: "p1", storagePath: "projects/p1/voice.mp3" } }] }, deps);
    const denied = await runResolveMedia(user, { wantUrl: true, items: [{ clipType: "audio", media: { kind: "ref", projectId: "p1", storagePath: "projects/p1/orphan.mp3" } }] }, deps);
    const ok = (withUrl.body as { results: { url?: string; presence?: string; referenceStability?: string }[] }).results[0];
    assert.equal(ok?.url?.startsWith("https://signed.example/"), true);
    assert.equal(ok?.presence, "verified");
    assert.equal(ok?.referenceStability, "replaceable");
    assert.equal((silent.body as { results: { url?: string }[] }).results[0]?.url, undefined);
    assert.equal((denied.body as { results: { url?: string; status: string }[] }).results[0]?.url, undefined);
    assert.equal((denied.body as { results: { status: string }[] }).results[0]?.status, "media_unbound");
  });

  it("isole deux utilisateurs et refuse une signature d'un autre compte", async () => {
    const deps = resolveDeps({
      projects: { p1: ready },
      signatures: { sig1: signature("sig1", "Fin") },
      files: { "projects/p1/voice.mp3": true },
    });
    const stolen = await resolveMediaItems("intrus", [{ clipType: "audio", media: { kind: "ref", projectId: "p1", storagePath: "projects/p1/voice.mp3" } }], false, {
      ...deps,
      getProject: async () => null,
    });
    const sig = await resolveMediaItems(user.uid, [{ clipType: "signature", signatureId: "sig1" }], false, {
      ...deps,
      getSignature: async () => null,
    });
    assert.equal(stolen[0]?.status, "source_unavailable");
    assert.equal(sig[0]?.status, "source_unavailable");
  });

  it("conserve une requête mixte en 200 et mutualise les signatures", async () => {
    const deps = resolveDeps({
      projects: { p1: ready },
      signatures: { sig1: signature("sig1", "Fin") },
      files: { "projects/p1/voice.mp3": true },
    });
    const result = await runResolveMedia(user, {
      items: [
        { clipType: "audio", media: { kind: "ref", projectId: "p1", storagePath: "projects/p1/voice.mp3" } },
        { clipType: "signature", signatureId: "sig1" },
        { clipType: "signature", signatureId: "sig1" },
        { clipType: "audio", media: { kind: "ref", projectId: "p1", storagePath: "../secret" } },
      ],
    }, deps);
    assert.equal(result.status, 200);
    const statuses = (result.body as { results: { status: string }[] }).results.map((row) => row.status);
    assert.deepEqual(statuses, ["ok", "ok", "ok", "invalid_ref"]);
    assert.deepEqual(deps.signatureReads, ["sig1"]);
  });

  it("propage une erreur Firestore ou Storage sans écrire", async () => {
    const firestore = resolveDeps({ projectError: true });
    const storage = resolveDeps({ projects: { p1: ready }, fileError: true });
    const a = await resolveMediaItems(user.uid, [{ clipType: "audio", media: { kind: "ref", projectId: "p1", storagePath: "projects/p1/voice.mp3" } }], false, firestore);
    const b = await resolveMediaItems(user.uid, [{ clipType: "audio", media: { kind: "ref", projectId: "p1", storagePath: "projects/p1/voice.mp3" } }], false, storage);
    assert.equal(a[0]?.status, "storage_unavailable");
    assert.equal(b[0]?.status, "storage_unavailable");
  });

  it("refuse une session absente, un corps trop gros et wantUrl illisible", async () => {
    const deps = resolveDeps({});
    const auth = await runResolveMedia(null, { items: [{ clipType: "audio", media: { kind: "ref", projectId: "p1", storagePath: "projects/p1/voice.mp3" } }] }, deps);
    const huge = await runResolveMedia(user, { items: [{ clipType: "audio", media: { kind: "ref", projectId: "p1", storagePath: "projects/p1/voice.mp3" } }] }, deps, 40_000);
    const flag = parseResolveBody({ wantUrl: "oui", items: [{ clipType: "audio", media: { kind: "ref", projectId: "p1", storagePath: "projects/p1/voice.mp3" } }] });
    assert.equal(auth.status, 401);
    assert.equal(auth.headers["Cache-Control"], MEDIA_NO_STORE);
    assert.equal(huge.status, 413);
    assert.equal(huge.headers["Cache-Control"], MEDIA_NO_STORE);
    assert.equal(flag.ok, false);
    assert.equal(deps.projectReads.length, 0);
  });

  it("ne mutile pas une timeline et n'appelle aucune génération", () => {
    const historic = project("p1");
    assert.equal(historic.timeline.status, "absent");
    assert.equal(declaredMedia(historic, "projects/p1/voice.mp3"), null);
    assert.equal("saveTimeline" in resolveDeps({}), false);
  });
});

describe("query liste", () => {
  it("traite l'absence de paramètre, un id valide et un id refusé", () => {
    assert.deepEqual(parseListProjectId(null), { status: "all" });
    assert.deepEqual(parseListProjectId("abcabcabcabcabcabcab"), { status: "lookup", projectId: "abcabcabcabcabcabcab" });
    assert.deepEqual(parseListProjectId(".."), { status: "not_found" });
  });
});

describe("C1 signatures", () => {
  it("accepte un logo sous signatures/{id}/ et refuse les chemins incohérents sans Storage", async () => {
    const valid = signature("sig1", "Fin", true);
    const otherSig = { ...valid, logo: { ...valid.logo!, storagePath: "signatures/autreautreautreautre01/logo-1.png" } };
    const projectPath = { ...valid, logo: { ...valid.logo!, storagePath: "projects/p1/voice.mp3" } };
    const traversal = { ...valid, logo: { ...valid.logo!, storagePath: "signatures/sig1/../sig2/logo-1.png" } };
    const encoded = { ...valid, logo: { ...valid.logo!, storagePath: "signatures/sig1/logo%2e%2epng" } };
    assert.equal(isOwnedSignatureLogoPath("sig1", "signatures/sig1/logo-1.png"), true);
    const deps = resolveDeps({
      signatures: { sig1: valid, autre: otherSig },
      files: { "signatures/sig1/logo-1.png": true, "projects/p1/voice.mp3": true },
    });
    const ok = await resolveMediaItems(user.uid, [{ clipType: "signature", signatureId: "sig1" }], true, {
      ...deps,
      getSignature: async () => valid,
    });
    const steal = await resolveMediaItems(user.uid, [{ clipType: "signature", signatureId: "sig1" }], true, {
      ...resolveDeps({}),
      getSignature: async () => otherSig,
    });
    const toProject = await resolveMediaItems(user.uid, [{ clipType: "signature", signatureId: "sig1" }], true, {
      ...resolveDeps({ files: { "projects/p1/voice.mp3": true } }),
      getSignature: async () => projectPath,
    });
    const dots = await resolveMediaItems(user.uid, [{ clipType: "signature", signatureId: "sig1" }], true, {
      ...resolveDeps({}),
      getSignature: async () => traversal,
    });
    const pct = await resolveMediaItems(user.uid, [{ clipType: "signature", signatureId: "sig1" }], true, {
      ...resolveDeps({}),
      getSignature: async () => encoded,
    });
    assert.equal(ok[0]?.status, "ok");
    assert.equal(ok[0]?.url?.includes("signatures/sig1/"), true);
    assert.equal(steal[0]?.status, "media_unbound");
    assert.equal(toProject[0]?.status, "media_unbound");
    assert.equal(dots[0]?.status, "media_unbound");
    assert.equal(pct[0]?.status, "media_unbound");
    const badDeps = resolveDeps({});
    await resolveMediaItems(user.uid, [{ clipType: "signature", signatureId: "sig1" }], true, {
      ...badDeps,
      getSignature: async () => encoded,
    });
    assert.equal(badDeps.fileReads.length, 0);
    assert.equal(badDeps.signs.length, 0);
    const lib = compileMediaLibrary([], [], [], [encoded], null);
    assert.deepEqual(lib.items[0]?.clipTypes, []);
    assert.equal(lib.items[0]?.signatureId, undefined);
  });
});

describe("C2 URL signées", () => {
  const ready = project("p1", { voice: voice("p1") });

  it("ne signe qu'une fois le même fichier et isole une exception", async () => {
    const deps = resolveDeps({ projects: { p1: ready }, files: { "projects/p1/voice.mp3": true }, signError: true });
    const failed = await resolveMediaItems(
      user.uid,
      [
        { clipType: "audio", media: { kind: "ref", projectId: "p1", storagePath: "projects/p1/voice.mp3" } },
        { clipType: "audio", media: { kind: "upload", projectId: "p1", storagePath: "projects/p1/voice.mp3" } },
      ],
      true,
      deps,
    );
    assert.deepEqual(failed.map((row) => row.status), ["storage_unavailable", "storage_unavailable"]);
    assert.equal(deps.signs.length, 1);
    const okDeps = resolveDeps({ projects: { p1: ready }, files: { "projects/p1/voice.mp3": true } });
    const mixed = await resolveMediaItems(
      user.uid,
      [
        { clipType: "audio", media: { kind: "ref", projectId: "p1", storagePath: "projects/p1/voice.mp3" } },
        { clipType: "audio", media: { kind: "ref", projectId: "absent", storagePath: "projects/absent/voice.mp3" } },
        { clipType: "audio", media: { kind: "upload", projectId: "p1", storagePath: "projects/p1/voice.mp3" } },
      ],
      true,
      okDeps,
    );
    assert.deepEqual(mixed.map((row) => row.status), ["ok", "source_unavailable", "ok"]);
    assert.equal(mixed[0]?.url, mixed[2]?.url);
    assert.equal(okDeps.signs.length, 1);
    assert.equal(mixed[1]?.url, undefined);
  });
});

describe("C4 rendus et kinds", () => {
  it("déduplique un rendu présent deux fois sous le même renderId", () => {
    const row = {
      format: "9:16" as const,
      state: "done" as const,
      renderId: "rendulegacy01renduleg",
      runId: 1,
      avatarCompletedAt: "t",
      submittedAt: "t",
      completedAt: "t",
      storagePath: "projects/p1/renders/rendulegacy01renduleg.mp4",
      sizeBytes: 1,
      renderSeconds: 1,
      error: null,
    };
    const source = project("p1", { renderLibrary: [row, { ...row }] });
    const lib = compileMediaLibrary([source], [], [], [], "p1");
    assert.equal(lib.items.filter((item) => item.category === "render").length, 1);
  });
});

describe("C3 et C5 HTTP", () => {
  const noStore = (result: HttpJson) => assert.equal(result.headers["Cache-Control"], MEDIA_NO_STORE);
  const jsonRequest = (body: string, headers?: HeadersInit) =>
    new Request("http://local/api/media/resolve", { method: "POST", headers: { "content-type": "application/json", ...headers }, body });

  it("applique no-store y compris sans session et sans lire le corps", async () => {
    const request = {
      get body(): ReadableStream<Uint8Array> {
        throw new Error("corps lu avant authentification");
      },
      headers: new Headers(),
    } as Request;
    const result = await handleResolveHttp(null, request, resolveDeps({}));
    assert.equal(result.status, 401);
    noStore(result);
  });

  it("borne le corps en octets UTF-8 et interrompt un flux trop long", async () => {
    const exact = await readRequestBytes(jsonRequest("a".repeat(MAX_RESOLVE_BYTES)));
    const over = await readRequestBytes(jsonRequest("a".repeat(MAX_RESOLVE_BYTES + 1)));
    const accent = "é";
    assert.equal(new TextEncoder().encode(accent).byteLength, 2);
    const utfOk = await readRequestBytes(jsonRequest(accent.repeat(MAX_RESOLVE_BYTES / 2)));
    const utfOver = await readRequestBytes(jsonRequest(accent.repeat(MAX_RESOLVE_BYTES / 2 + 1)));
    assert.equal(exact.ok, true);
    if (exact.ok) assert.equal(exact.bytes.byteLength, MAX_RESOLVE_BYTES);
    assert.equal(over.ok, false);
    assert.equal(utfOk.ok, true);
    assert.equal(utfOver.ok, false);
    let pulls = 0;
    const chunk = new Uint8Array(1024);
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        controller.enqueue(chunk);
      },
    });
    const stopped = await readRequestBytes(
      new Request("http://local/api/media/resolve", { method: "POST", body: stream, duplex: "half" } as RequestInit),
    );
    assert.equal(stopped.ok, false);
    assert.ok(pulls <= Math.ceil(MAX_RESOLVE_BYTES / 1024) + 2);
  });

  it("ne fait pas confiance à Content-Length et refuse un JSON malformé", async () => {
    const payload = JSON.stringify({ items: [{ clipType: "audio", media: { kind: "ref", projectId: "p1", storagePath: "projects/p1/voice.mp3" } }] });
    const absent = await readRequestBytes(jsonRequest(payload));
    const understated = await readRequestBytes(jsonRequest(payload, { "content-length": "4" }));
    const tooBigHeader = await readRequestBytes(jsonRequest("{}", { "content-length": String(MAX_RESOLVE_BYTES + 1) }));
    assert.equal(absent.ok, true);
    assert.equal(understated.ok, true);
    if (understated.ok) assert.ok(understated.bytes.byteLength > 4);
    assert.equal(tooBigHeader.ok, false);
    const malformed = await handleResolveHttp(user, jsonRequest("{"), resolveDeps({}));
    assert.equal(malformed.status, 400);
    noStore(malformed);
    const huge = await handleResolveHttp(user, jsonRequest("a".repeat(MAX_RESOLVE_BYTES + 1)), resolveDeps({}));
    assert.equal(huge.status, 413);
    noStore(huge);
  });
});

describe("01C bis musique, fonds et empreinte", () => {
  const voiceReady = project("p1", { voice: voice("p1") });

  it("résout une musique et un fond du compte sans MediaRef projet", async () => {
    const deps = resolveDeps({
      projects: { p1: voiceReady },
      music: { m1: track("m1", "Guitare") },
      backgrounds: { b1: background("b1", "Bureau") },
      files: {
        "projects/p1/voice.mp3": true,
        "music/m1/track-1.mp3": true,
        "backgrounds/b1/image-1.png": true,
      },
    });
    const result = await runResolveMedia(user, {
      soundtrack: { musicId: "m1" },
      items: [
        { clipType: "audio", media: { kind: "ref", projectId: "p1", storagePath: "projects/p1/voice.mp3" }, backgroundId: "b1" },
      ],
    }, deps);
    assert.equal(result.status, 200);
    const body = result.body as { results: { status: string; background?: { status: string; backgroundId?: string } }[]; soundtrack?: { status: string; musicId?: string; url?: string } };
    assert.equal(body.results[0]?.status, "ok");
    assert.equal(body.results[0]?.background?.status, "ok");
    assert.equal(body.results[0]?.background?.backgroundId, "b1");
    assert.equal(body.soundtrack?.status, "ok");
    assert.equal(body.soundtrack?.musicId, "m1");
    assert.equal(body.soundtrack?.url, undefined);
    assert.ok(isOwnedMusicPath("m1", "music/m1/track-1.mp3"));
    assert.ok(isOwnedBackgroundPath("b1", "backgrounds/b1/image-1.png"));
  });

  it("refuse une musique ou un fond d'un autre compte sans Storage", async () => {
    const deps = resolveDeps({
      projects: { p1: voiceReady },
      files: { "music/m1/track-1.mp3": true, "backgrounds/b1/image-1.png": true },
    });
    const stolenMusic = await resolveSoundtrack(user.uid, "m1", true, deps);
    const stolenBg = await runResolveMedia(user, {
      items: [{ clipType: "audio", media: { kind: "ref", projectId: "p1", storagePath: "projects/p1/voice.mp3" }, backgroundId: "b1" }],
    }, deps);
    assert.equal(stolenMusic.status, "source_unavailable");
    assert.equal(deps.fileReads.includes("music/m1/track-1.mp3"), false);
    assert.equal(deps.signs.length, 0);
    const clip = (stolenBg.body as { results: { background?: { status: string } }[] }).results[0];
    assert.equal(clip?.background?.status, "source_unavailable");
    assert.equal(deps.fileReads.includes("backgrounds/b1/image-1.png"), false);
  });

  it("refuse un chemin de bibliothèque incohérent sans Storage", async () => {
    const bad = track("m1", "Guitare");
    bad.track.storagePath = "music/autre/track-1.mp3";
    const deps = resolveDeps({ music: { m1: bad } });
    const result = await resolveSoundtrack(user.uid, "m1", true, deps);
    assert.equal(result.status, "media_unbound");
    assert.equal(deps.fileReads.length, 0);
  });

  it("signale un média remplacé sans substituer ni signer", async () => {
    const deps = resolveDeps({
      projects: { p1: voiceReady },
      files: { "projects/p1/voice.mp3": true },
      generations: { "projects/p1/voice.mp3": "9" },
    });
    const replaced = await resolveMediaItems(
      user.uid,
      [{ clipType: "audio", media: { kind: "ref", projectId: "p1", storagePath: "projects/p1/voice.mp3", generation: "1" } }],
      true,
      deps,
    );
    const historic = await resolveMediaItems(
      user.uid,
      [{ clipType: "audio", media: { kind: "ref", projectId: "p1", storagePath: "projects/p1/voice.mp3" } }],
      false,
      deps,
    );
    const same = await resolveMediaItems(
      user.uid,
      [{ clipType: "audio", media: { kind: "ref", projectId: "p1", storagePath: "projects/p1/voice.mp3", generation: "9" } }],
      false,
      deps,
    );
    assert.equal(replaced[0]?.status, "media_replaced");
    assert.equal(replaced[0]?.url, undefined);
    assert.equal(replaced[0]?.generation, "9");
    assert.equal(historic[0]?.status, "ok");
    assert.equal(same[0]?.status, "ok");
    assert.equal(deps.signs.length, 0);
    const unknown = resolveDeps({
      projects: { p1: voiceReady },
      files: { "projects/p1/voice.mp3": true },
      generations: { "projects/p1/voice.mp3": "" },
    });
    const lost = await resolveMediaItems(
      user.uid,
      [{ clipType: "audio", media: { kind: "ref", projectId: "p1", storagePath: "projects/p1/voice.mp3", generation: "1" } }],
      true,
      unknown,
    );
    assert.equal(lost[0]?.status, "generation_unavailable");
    assert.equal(lost[0]?.url, undefined);
    assert.equal(unknown.signs.length, 0);
  });

  it("distingue fichier absent, erreur Storage et absence de copie", async () => {
    const missing = resolveDeps({ projects: { p1: voiceReady }, files: {} });
    const broken = resolveDeps({ projects: { p1: voiceReady }, files: { "projects/p1/voice.mp3": true }, fileError: true });
    const a = await resolveMediaItems(user.uid, [{ clipType: "audio", media: { kind: "ref", projectId: "p1", storagePath: "projects/p1/voice.mp3", generation: "1" } }], true, missing);
    const b = await resolveMediaItems(user.uid, [{ clipType: "audio", media: { kind: "ref", projectId: "p1", storagePath: "projects/p1/voice.mp3", generation: "1" } }], true, broken);
    assert.equal(a[0]?.status, "file_missing");
    assert.equal(b[0]?.status, "storage_unavailable");
    assert.equal(missing.signs.length, 0);
    assert.equal(broken.signs.length, 0);
  });

  it("résout plusieurs fonds de piste sans MediaRef ni accès étranger", async () => {
    const deps = resolveDeps({
      projects: { p1: voiceReady },
      backgrounds: { b1: background("b1", "Bureau"), b2: background("b2", "Plage") },
      files: { "projects/p1/voice.mp3": true, "backgrounds/b1/image-1.png": true, "backgrounds/b2/image-1.png": true },
    });
    const result = await runResolveMedia(user, {
      items: [{ clipType: "audio", media: { kind: "ref", projectId: "p1", storagePath: "projects/p1/voice.mp3" } }],
      backgrounds: [{ backgroundId: "b1" }, { backgroundId: "b2" }, { backgroundId: "b1" }],
    }, deps);
    assert.equal(result.status, 200);
    const body = result.body as { backgrounds: { status: string; backgroundId?: string }[] };
    assert.deepEqual(
      body.backgrounds.map((row) => [row.status, row.backgroundId]),
      [
        ["ok", "b1"],
        ["ok", "b2"],
      ],
    );
    const stolen = await resolveBackgroundAsset(user.uid, "b9", false, deps);
    assert.equal(stolen.status, "source_unavailable");
    assert.equal(deps.fileReads.includes("backgrounds/b9/image-1.png"), false);
    const tooMany = parseResolveBody({
      items: [{ clipType: "audio", media: { kind: "ref", projectId: "p1", storagePath: "projects/p1/voice.mp3" } }],
      backgrounds: Array.from({ length: 31 }, (_, index) => ({ backgroundId: `b${index}` })),
    });
    assert.equal(tooMany.ok, false);
    const once = resolveDeps({
      projects: { p1: voiceReady },
      backgrounds: { b1: background("b1", "Bureau") },
      files: { "projects/p1/voice.mp3": true, "backgrounds/b1/image-1.png": true },
    });
    await runResolveMedia(user, {
      items: [
        { clipType: "audio", media: { kind: "ref", projectId: "p1", storagePath: "projects/p1/voice.mp3" }, backgroundId: "b1" },
      ],
      backgrounds: [{ backgroundId: "b1" }, { backgroundId: "b1" }],
    }, once);
    assert.deepEqual(
      once.fileReads.filter((path) => path === "backgrounds/b1/image-1.png"),
      ["backgrounds/b1/image-1.png"],
    );
    assert.deepEqual(once.backgroundReads, ["b1"]);
  });
});

