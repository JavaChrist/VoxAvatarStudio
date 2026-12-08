import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { VIDEO_FORMATS } from "../projects/schema.ts";
import {
  BACKGROUND_TRACK_MAX_CUES,
  COMPOSITION_SIZE,
  SOUNDTRACK_VOLUME_DEFAULT,
  TIMELINE_MAX_CLIPS,
  TIMELINE_MAX_SECONDS,
  backgroundAtFrame,
  framesOf,
  readTimeline,
  timelineShowsCaptions,
  usesClassicShort,
} from "../projects/timeline.ts";
import type { MediaLibraryItem } from "../projects/media.ts";
import { diagnoseResolve } from "./diagnostics.ts";
import {
  applyClip,
  backgroundCuesPastEnd,
  canFitClip,
  clampBackgroundTrack,
  clipFromLibraryItem,
  draftFromProject,
  draftToPayload,
  emptySaveLosses,
  hasUnauthorizedNewRefs,
  moveClip,
  newAssetRefs,
  parseMontageCreate,
  parseSaveBody,
  placeBackgroundCue,
  planTimelineSave,
  readDraft,
  removeClip,
  setClipDuration,
  setClipTrim,
  soundtrackOf,
  titleClip,
  totalSeconds,
  updateClip,
  type MontageDraft,
} from "./edit.ts";

const media = { kind: "upload" as const, projectId: "projet123", storagePath: "projects/projet123/chris.mp4" };
const videoItem = (patch: Partial<MediaLibraryItem> = {}): MediaLibraryItem => ({
  id: "video:1",
  category: "avatar",
  label: "Chris",
  clipTypes: ["video"],
  presence: "declared",
  referenceStability: "replaceable",
  timelineRoles: [],
  versionable: true,
  media,
  durationSeconds: 8,
  ...patch,
});

function videoClip(id: string, durationSeconds = 2) {
  return { id, type: "video" as const, durationSeconds, volume: 100, media };
}

describe("création montage", () => {
  it("accepte un brouillon nommé sans script ni timeline", () => {
    const parsed = parseMontageCreate({ kind: "montage", topic: "RideCloud démo", notes: "" });
    assert.equal(parsed.ok, true);
    const draft = draftFromProject({ status: "absent" });
    assert.equal(draft.clips.length, 0);
    assert.equal(draftToPayload(draft), null);
    assert.equal(usesClassicShort({ kind: "montage", timeline: { status: "absent" } }), false);
  });

  it("interdit Short sur un projet montage", () => {
    assert.equal(usesClassicShort({ kind: "montage", timeline: { status: "absent" } }), false);
    assert.equal(usesClassicShort({ kind: null, timeline: { status: "absent" } }), true);
  });
});

describe("formats de composition", () => {
  it("enregistre le 16:9 sans toucher aux formats Kling", () => {
    const draft: MontageDraft = { compositionFormat: "16:9", clips: [titleClip("Intro")] };
    const payload = draftToPayload(draft);
    assert.ok(payload);
    const read = readTimeline(payload);
    assert.equal(read.status, "valid");
    if (read.status === "valid") {
      assert.equal(read.timeline.compositionFormat, "16:9");
      assert.deepEqual(COMPOSITION_SIZE["16:9"], { width: 1920, height: 1080 });
    }
    assert.deepEqual([...VIDEO_FORMATS], ["9:16", "4:5", "1:1"]);
  });
});

describe("clips", () => {
  it("ajoute, réordonne et supprime sans copier le fichier source", () => {
    const first = videoClip("a", 2);
    const second = videoClip("b", 3);
    const added = applyClip([first], second);
    assert.ok(added);
    assert.deepEqual(added.map((clip) => clip.id), ["a", "b"]);
    assert.deepEqual(moveClip(added, 1, 0).map((clip) => clip.id), ["b", "a"]);
    const trimmed = setClipTrim(first, 1, 3);
    assert.ok(trimmed);
    assert.equal(trimmed.media?.storagePath, first.media?.storagePath);
    assert.deepEqual(trimmed.trim, { start: 1, end: 3 });
    assert.equal(trimmed.durationSeconds, 2);
    const empty = removeClip(added, "a");
    const last = removeClip(empty, "b");
    assert.equal(last.length, 0);
    assert.equal(draftToPayload({ compositionFormat: "9:16", clips: last }), null);
  });

  it("refuse plus de 30 clips et plus de 180 secondes", () => {
    const many = Array.from({ length: TIMELINE_MAX_CLIPS }, (_, index) => videoClip(`c${index}`, 1));
    assert.equal(canFitClip(many, 1), false);
    assert.equal(applyClip(many, videoClip("x", 1)), null);
    const long = [videoClip("long", TIMELINE_MAX_SECONDS)];
    assert.equal(canFitClip(long, 1), false);
    const stretched = setClipDuration(videoClip("a", 2), TIMELINE_MAX_SECONDS + 1);
    assert.ok(stretched);
    assert.equal(updateClip([videoClip("a", 2)], "a", stretched), null);
  });

  it("ne pose pas un média incompatible comme clip", () => {
    const music: MediaLibraryItem = {
      id: "music:m1",
      category: "music",
      label: "Bed",
      clipTypes: [],
      presence: "declared",
      referenceStability: "distinct_path",
      timelineRoles: ["soundtrack"],
      versionable: false,
    };
    assert.equal(clipFromLibraryItem(music).action, "soundtrack");
    const empty: MediaLibraryItem = {
      id: "sig:broken",
      category: "signature",
      label: "Sans logo utilisable",
      clipTypes: [],
      presence: "declared",
      referenceStability: "distinct_path",
      timelineRoles: [],
      versionable: false,
    };
    assert.equal(clipFromLibraryItem(empty).action, "incompatible");
  });

  it("conserve une empreinte déjà posée et en attache une nouvelle à la sélection", () => {
    const stamped = { ...media, generation: "11" };
    const keep = clipFromLibraryItem(videoItem({ media: stamped }), "99");
    assert.equal(keep.action, "clip");
    if (keep.action === "clip") assert.equal(keep.clip.media?.generation, "11");
    const fresh = clipFromLibraryItem(videoItem(), "22");
    assert.equal(fresh.action, "clip");
    if (fresh.action === "clip") assert.equal(fresh.clip.media?.generation, "22");
  });
});

describe("fonds, musique, sous-titres, signature", () => {
  it("place des fonds sans chevauchement et sans allonger la durée", () => {
    const draft: MontageDraft = { compositionFormat: "16:9", clips: [{ ...videoClip("v", 10), backgroundId: "studio" }] };
    const first = placeBackgroundCue(draft, "mer", 0, 4, { type: "cut" });
    assert.equal(first.ok, true);
    if (!first.ok) return;
    const overlap = placeBackgroundCue(first.draft, "montagne", 2, 3);
    assert.equal(overlap.ok, false);
    const second = placeBackgroundCue(first.draft, "montagne", 4, 3, { type: "fade", durationSeconds: 0.5 });
    assert.equal(second.ok, true);
    if (!second.ok) return;
    assert.equal(totalSeconds(second.draft.clips), 10);
    assert.equal(backgroundAtFrame({ clips: second.draft.clips, backgroundTrack: second.draft.backgroundTrack }, framesOf(5))?.source, "track");
    assert.deepEqual(backgroundAtFrame({ clips: second.draft.clips, backgroundTrack: second.draft.backgroundTrack }, framesOf(9)), {
      backgroundId: "studio",
      source: "clip",
    });
  });

  it("signale les fonds hors durée au lieu de les effacer", () => {
    let draft: MontageDraft = { compositionFormat: "9:16", clips: [videoClip("v", 8)], backgroundTrack: [] };
    const placed = placeBackgroundCue({ ...draft, backgroundTrack: undefined }, "campagne", 0, 8);
    assert.equal(placed.ok, true);
    if (!placed.ok) return;
    draft = { ...placed.draft, clips: [videoClip("v", 2)] };
    const past = backgroundCuesPastEnd(draft);
    assert.equal(past.length, 1);
    assert.equal(readDraft(draft).status, "invalid");
    const fixed = clampBackgroundTrack(draft);
    assert.equal(readDraft(fixed).status, "valid");
    assert.equal(backgroundCuesPastEnd(fixed).length, 0);
  });

  it("borne le volume de la musique et conserve 15 % par défaut", () => {
    assert.equal(soundtrackOf("m1").volume, SOUNDTRACK_VOLUME_DEFAULT);
    assert.equal(soundtrackOf("m1", 0).volume, 0);
    assert.equal(soundtrackOf("m1", 100).volume, 100);
    const payload = draftToPayload({
      compositionFormat: "9:16",
      clips: [titleClip("T")],
      soundtrack: soundtrackOf("m1", 0),
    });
    const read = readTimeline(payload);
    assert.equal(read.status, "valid");
    if (read.status === "valid") assert.equal(read.timeline.soundtrack?.volume, 0);
  });

  it("masque les sous-titres sans effacer les cues", () => {
    const clip = {
      id: "demo",
      type: "audio" as const,
      durationSeconds: 2,
      volume: 100,
      media: { kind: "upload" as const, projectId: "projet123", storagePath: "projects/projet123/voix.mp3" },
      speakers: [{ id: "client", name: "Client", color: "#ff7a1a" }],
      cues: [{ start: 0, end: 1, text: "Bonjour", speakerId: "client" }],
      waveform: true,
    };
    const draft: MontageDraft = { compositionFormat: "9:16", clips: [clip], showCaptions: false };
    const read = readDraft(draft);
    assert.equal(read.status, "valid");
    if (read.status === "valid") {
      assert.equal(timelineShowsCaptions(read.timeline, true), false);
      assert.equal(read.timeline.clips[0]?.cues?.[0]?.text, "Bonjour");
    }
    assert.equal(timelineShowsCaptions({}, true), true);
    assert.equal(timelineShowsCaptions({}, false), false);
  });

  it("insère une signature", () => {
    const item: MediaLibraryItem = {
      id: "signature:sig1",
      category: "signature",
      label: "Bas de page",
      clipTypes: ["signature"],
      presence: "declared",
      referenceStability: "distinct_path",
      timelineRoles: ["signature"],
      versionable: false,
      signatureId: "sig1",
    };
    const insert = clipFromLibraryItem(item);
    assert.equal(insert.action, "clip");
    if (insert.action === "clip") assert.equal(insert.clip.signatureId, "sig1");
  });

  it("refuse plus de 30 intervalles de fond", () => {
    assert.equal(BACKGROUND_TRACK_MAX_CUES, 30);
  });
});

describe("sauvegarde", () => {
  it("écrit une timeline valide et revient à un brouillon vide", () => {
    const draft: MontageDraft = { compositionFormat: "16:9", clips: [titleClip("Intro")] };
    const parsed = parseSaveBody({ expectedUpdatedAt: "2026-12-01T00:00:00.000Z", timeline: draftToPayload(draft) });
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    const plan = planTimelineSave({ kind: "montage", updatedAt: "2026-12-01T00:00:00.000Z" }, parsed.expectedUpdatedAt, parsed.payload);
    assert.equal(plan.ok, true);
    if (plan.ok) assert.equal(plan.action, "set");
    const empty = parseSaveBody({ expectedUpdatedAt: "2026-12-01T00:00:00.000Z", timeline: null });
    assert.equal(empty.ok, true);
    if (empty.ok) assert.equal(planTimelineSave({ kind: "montage", updatedAt: "2026-12-01T00:00:00.000Z" }, empty.expectedUpdatedAt, empty.payload).ok, true);
  });

  it("refuse l'accès étranger, un Short et une timeline invalide", () => {
    assert.equal(planTimelineSave(null, "2026-12-01T00:00:00.000Z", null).ok, false);
    const short = planTimelineSave({ kind: null, updatedAt: "2026-12-01T00:00:00.000Z" }, "2026-12-01T00:00:00.000Z", null);
    assert.equal(short.ok, false);
    if (!short.ok) assert.equal(short.status, 422);
    const conflict = planTimelineSave({ kind: "montage", updatedAt: "2026-12-02T00:00:00.000Z" }, "2026-12-01T00:00:00.000Z", null);
    assert.equal(conflict.ok, false);
    if (!conflict.ok) assert.equal(conflict.error, "conflict");
    const invalid = parseSaveBody({
      expectedUpdatedAt: "2026-12-01T00:00:00.000Z",
      timeline: { version: 1, fps: 30, clips: [] },
    });
    assert.equal(invalid.ok, false);
  });

  it("rejette une nouvelle référence étrangère et conserve une référence déjà enregistrée", () => {
    const owned = videoClip("a", 2);
    const foreign = {
      ...videoClip("b", 2),
      media: { kind: "upload" as const, projectId: "autrecompte", storagePath: "projects/autrecompte/chris.mp4" },
    };
    const previous = { version: 1 as const, fps: 30 as const, clips: [owned] };
    const nextNew = { version: 1 as const, fps: 30 as const, clips: [owned, foreign] };
    const fresh = newAssetRefs(previous, nextNew);
    assert.deepEqual(fresh.projectIds, ["autrecompte"]);
    assert.equal(
      hasUnauthorizedNewRefs(fresh, {
        projects: new Set(["projet123"]),
        music: new Set(),
        backgrounds: new Set(),
        signatures: new Set(),
      }),
      true,
    );
    const kept = newAssetRefs(nextNew, nextNew);
    assert.equal(kept.projectIds.length, 0);
    assert.equal(
      hasUnauthorizedNewRefs(kept, {
        projects: new Set(),
        music: new Set(),
        backgrounds: new Set(),
        signatures: new Set(),
      }),
      false,
    );
  });

  it("compare expectedUpdatedAt après relecture : un horodatage périmé ne planifie aucune écriture", () => {
    const first = planTimelineSave({ kind: "montage", updatedAt: "t1" }, "t1", null);
    const second = planTimelineSave({ kind: "montage", updatedAt: "t2" }, "t1", null);
    assert.equal(first.ok, true);
    assert.equal(second.ok, false);
    if (!second.ok) assert.equal(second.status, 409);
  });

  it("conserve format, musique et sous-titres en mémoire après le dernier clip, et les signale à l'enregistrement vide", () => {
    const draft: MontageDraft = {
      compositionFormat: "16:9",
      clips: [titleClip("Seul")],
      soundtrack: soundtrackOf("m1", 20),
      showCaptions: false,
    };
    const emptied: MontageDraft = { ...draft, clips: [] };
    assert.equal(draftToPayload(emptied), null);
    assert.equal(emptied.compositionFormat, "16:9");
    assert.equal(emptied.soundtrack?.musicId, "m1");
    assert.equal(emptied.showCaptions, false);
    assert.ok(emptySaveLosses(emptied).length >= 3);
    assert.deepEqual(emptySaveLosses(draft), []);
  });

  it("n'enregistre pas d'URL signée", () => {
    const parsed = parseSaveBody({
      expectedUpdatedAt: "2026-12-01T00:00:00.000Z",
      timeline: {
        version: 1,
        fps: 30,
        clips: [{ id: "t1", type: "title", durationSeconds: 1, title: "T", url: "https://signed.example/x" }],
      },
    });
    assert.equal(parsed.ok, true);
    if (parsed.ok) assert.equal(JSON.stringify(parsed.payload).includes("signed.example"), false);
  });
});

describe("diagnostics médias", () => {
  it("explique un remplacement et une indisponibilité sans substitution", () => {
    assert.ok(diagnoseResolve("media_replaced")?.body.includes("explicitement"));
    assert.ok(diagnoseResolve("file_missing"));
    assert.equal(diagnoseResolve("ok"), null);
  });
});
