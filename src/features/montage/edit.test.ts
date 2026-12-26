import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { VIDEO_FORMATS } from "../projects/schema.ts";
import {
  BACKGROUND_TRACK_MAX_CUES,
  COMPOSITION_SIZE,
  SOUNDTRACK_VOLUME_DEFAULT,
  TIMELINE_MAX_ITEMS,
  TIMELINE_MAX_SECONDS,
  compositionFrames,
  convertTimelineV1,
  framesOf,
  isTimelineV2,
  readTimeline,
  timelineShowsCaptions,
  usesClassicShort,
} from "../projects/timeline.ts";
import type { MediaLibraryItem } from "../projects/media.ts";
import { diagnoseResolve } from "./diagnostics.ts";
import {
  applyItem,
  applyItemDiagnosed,
  clipFromLibraryItem,
  diagnosePlace,
  nextVideoStart,
  derivedCaptions,
  draftFromProject,
  draftToPayload,
  duplicateItem,
  emptySaveLosses,
  hasBakedCaptionVideo,
  hasEditableCaptions,
  hasUnauthorizedNewRefs,
  itemFromLibraryItem,
  moveItem,
  newAssetRefs,
  parseMontageCreate,
  parseSaveBody,
  placeBackgroundCue,
  planTimelineSave,
  readDraft,
  removeItem,
  setItemDuration,
  setItemTrim,
  setItemTrimStart,
  soundtrackOf,
  splitItem,
  titleItem,
  totalSeconds,
  unreadableTimeline,
  updateItem,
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

function videoEl(id: string, durationSeconds = 2, start = 0) {
  return { id, track: "video" as const, type: "video" as const, start, durationSeconds, volume: 100, media };
}

describe("création montage", () => {
  it("accepte un brouillon nommé sans script ni timeline", () => {
    const parsed = parseMontageCreate({ kind: "montage", topic: "RideCloud démo", notes: "", compositionFormat: "16:9" });
    assert.equal(parsed.ok, true);
    const draft = draftFromProject({ status: "absent" });
    assert.equal(draft.items.length, 0);
    const payload = draftToPayload(draft);
    assert.equal(payload.version, 2);
    assert.deepEqual(payload.items, []);
    assert.equal(readTimeline(payload).status, "valid");
    assert.equal(usesClassicShort({ kind: "montage", timeline: { status: "absent" } }), false);
  });
});

describe("formats de composition", () => {
  it("enregistre le 16:9 sans toucher aux formats Kling", () => {
    const draft: MontageDraft = { compositionFormat: "16:9", items: [titleItem("Intro")] };
    const payload = draftToPayload(draft);
    const read = readTimeline(payload);
    assert.equal(read.status, "valid");
    if (read.status === "valid") {
      assert.equal(read.timeline.compositionFormat, "16:9");
      assert.deepEqual(COMPOSITION_SIZE["16:9"], { width: 1920, height: 1080 });
    }
    assert.deepEqual([...VIDEO_FORMATS], ["9:16", "4:5", "1:1"]);
  });
});

describe("éléments v2", () => {
  it("superpose une image sans additionner les durées", () => {
    const video = videoEl("v", 10, 0);
    const image = { id: "i", track: "image" as const, type: "image" as const, start: 2, durationSeconds: 3, volume: 100, media };
    const next = applyItem([video], image);
    assert.ok(next);
    assert.equal(totalSeconds(next), 10);
    assert.equal(compositionFrames(next), framesOf(10));
  });

  it("interdit le chevauchement vidéo et l'autorise sur l'image", () => {
    const a = videoEl("a", 5, 0);
    const overlap = applyItem([a], videoEl("b", 5, 2));
    assert.equal(overlap, null);
    assert.equal(diagnosePlace([a], videoEl("b", 5, 2))?.code, "overlap");
    assert.equal(nextVideoStart([a]), 5);
    const placed = applyItemDiagnosed([a], { ...videoEl("b", 5, 2), start: nextVideoStart([a]) });
    assert.equal(placed.ok, true);
    const img1 = { id: "i1", track: "image" as const, type: "image" as const, start: 0, durationSeconds: 4, volume: 100, media };
    const img2 = { id: "i2", track: "image" as const, type: "image" as const, start: 1, durationSeconds: 4, volume: 100, media };
    assert.ok(applyItem([img1], img2));
  });

  it("déplace, duplique, découpe et retire sans toucher au fichier", () => {
    const first = videoEl("a", 4, 0);
    const moved = moveItem([first], "a", 1);
    assert.equal(moved?.[0]?.start, 1);
    const copy = duplicateItem([first], "a");
    assert.ok(copy);
    assert.equal(copy.length, 2);
    const split = splitItem([first], "a", 2);
    assert.ok(split);
    assert.equal(split.length, 2);
    assert.equal(totalSeconds(split), 4);
    const source = { ...first, durationSeconds: 5, trim: { start: 0, end: 5 }, sourceSeconds: 14 };
    assert.deepEqual(setItemTrimStart(source, 2)?.trim, { start: 2, end: 5 });
    assert.deepEqual(setItemTrimStart(source, 7)?.trim, { start: 7, end: 12 });
    assert.equal(setItemTrimStart(source, 20), null);
    const trimmed = setItemTrim(first, 1, 3);
    assert.ok(trimmed);
    assert.equal(trimmed.media?.storagePath, first.media.storagePath);
    assert.equal(removeItem(copy, "a").length, 1);
  });

  it("refuse plus de 80 éléments et plus de 180 secondes", () => {
    const many = Array.from({ length: TIMELINE_MAX_ITEMS }, (_, index) => ({
      id: `i${index}`,
      track: "image" as const,
      type: "image" as const,
      start: 0,
      durationSeconds: 1,
      volume: 100,
      media,
    }));
    assert.equal(applyItem(many, { ...many[0]!, id: "x" }), null);
    const over = applyItemDiagnosed(many, { ...many[0]!, id: "x" });
    assert.equal(over.ok, false);
    if (!over.ok) assert.equal(over.issue.code, "item_limit");
    const stretched = setItemDuration(videoEl("a", 2), TIMELINE_MAX_SECONDS + 1);
    assert.ok(stretched);
    assert.equal(updateItem([videoEl("a", 2)], "a", stretched), null);
  });

  it("conserve une empreinte déjà posée", () => {
    const stamped = { ...media, generation: "11" };
    const keep = clipFromLibraryItem(videoItem({ media: stamped }), "99");
    assert.equal(keep.action, "item");
    if (keep.action === "item") assert.equal(keep.item.media?.generation, "11");
    const fresh = itemFromLibraryItem(videoItem(), 0, "22");
    assert.equal(fresh.action, "item");
    if (fresh.action === "item") {
      assert.equal(fresh.item.media?.generation, "22");
      assert.equal(fresh.item.durationSeconds, 8);
      assert.equal(fresh.item.sourceSeconds, 8);
    }
    assert.equal(itemFromLibraryItem(videoItem({ durationSeconds: null }), 0).action, "incompatible");
  });

  it("pose un MP3 historique dont la durée mesurée n'est pas calée à 30 i/s", () => {
    const audio = videoItem({
      id: "import:projet123:01",
      category: "import",
      clipTypes: ["audio"],
      durationSeconds: null,
      media: { kind: "upload", projectId: "projet123", storagePath: "projects/projet123/imports/01.mp3" },
    });
    const insert = itemFromLibraryItem(audio, 0, undefined, 5.123);
    assert.equal(insert.action, "item");
    if (insert.action !== "item") return;
    assert.equal(insert.item.durationSeconds, 5.1);
    assert.equal(insert.item.sourceSeconds, 5.123);
    assert.deepEqual(insert.item.trim, { start: 0, end: 5.1 });
    const placed = applyItemDiagnosed([], insert.item);
    assert.equal(placed.ok, true);
    const rounded = applyItemDiagnosed([], { ...insert.item, durationSeconds: 5.133333333333333, trim: { start: 0, end: 5.133333333333333 } });
    assert.equal(rounded.ok, false);
    if (!rounded.ok) assert.equal(rounded.issue.code, "invalid_trim");
  });
});

describe("fonds, musique, sous-titres", () => {
  it("place des fonds indépendants y compris sur un montage vide", () => {
    const empty: MontageDraft = { compositionFormat: "16:9", items: [] };
    const first = placeBackgroundCue(empty, "mer", 0, 4, { type: "cut" });
    assert.equal(first.ok, true);
    if (!first.ok) return;
    assert.equal(totalSeconds(first.draft.items), 4);
    const overlap = placeBackgroundCue(first.draft, "montagne", 2, 3);
    assert.equal(overlap.ok, false);
    assert.equal(BACKGROUND_TRACK_MAX_CUES, 30);
  });

  it("reprend les alignements vocaux comme sous-titres modifiables, distincts des incrustés", () => {
    const voice = videoItem({
      id: "voice:1",
      category: "voice",
      clipTypes: ["audio"],
      durationSeconds: 6,
      media: { kind: "upload", projectId: "projet123", storagePath: "projects/projet123/voix.mp3" },
      captionCues: [{ start: 0, end: 2, text: "Bonjour" }],
    });
    const insert = itemFromLibraryItem(voice, 0);
    assert.equal(insert.action, "item");
    if (insert.action === "item") {
      assert.equal(insert.item.cues?.[0]?.text, "Bonjour");
      assert.equal(hasEditableCaptions([insert.item]), true);
    }
    const avatar = { ...videoEl("v", 8), media: { kind: "upload" as const, projectId: "projet123", storagePath: "projects/projet123/avatar-9x16.mp4" } };
    assert.equal(hasBakedCaptionVideo([avatar]), true);
    assert.equal(hasEditableCaptions([avatar]), false);
  });

  it("garde les sous-titres calés après un déplacement ou un découpage", () => {
    const voice = {
      id: "voix",
      track: "audio" as const,
      type: "audio" as const,
      start: 4,
      durationSeconds: 6,
      volume: 100,
      media: { kind: "upload" as const, projectId: "projet123", storagePath: "projects/projet123/voix.mp3" },
      speakers: [{ id: "voix", name: "Voix", color: "#ff7a1a" }],
      cues: [
        { start: 0.5, end: 2, text: "Un", speakerId: "voix" },
        { start: 3, end: 5, text: "Deux", speakerId: "voix" },
      ],
      waveform: true,
    };
    const moved = moveItem([voice], "voix", 10);
    assert.ok(moved);
    const afterMove = derivedCaptions(moved);
    assert.equal(afterMove[0]?.start, 10.5);
    assert.equal(afterMove[0]?.title, "Un");
    assert.equal(afterMove[1]?.start, 13);
    const split = splitItem([voice], "voix", 7);
    assert.ok(split);
    const afterSplit = derivedCaptions(split);
    const first = afterSplit.find((row) => row.title === "Un");
    const second = afterSplit.find((row) => row.title === "Deux");
    assert.equal(first?.start, 4.5);
    assert.equal(second?.start, 7);
    assert.equal(split.find((item) => item.id === "voix")?.cues?.some((cue) => cue.text === "Deux"), false);
  });

  it("masque les sous-titres sans effacer les cues", () => {
    const item = {
      id: "demo",
      track: "audio" as const,
      type: "audio" as const,
      start: 0,
      durationSeconds: 2,
      volume: 100,
      media: { kind: "upload" as const, projectId: "projet123", storagePath: "projects/projet123/voix.mp3" },
      speakers: [{ id: "client", name: "Client", color: "#ff7a1a" }],
      cues: [{ start: 0, end: 1, text: "Bonjour", speakerId: "client" }],
      waveform: true,
    };
    const draft: MontageDraft = { compositionFormat: "9:16", items: [item], showCaptions: false };
    const read = readDraft(draft);
    assert.equal(read.status, "valid");
    if (read.status === "valid" && isTimelineV2(read.timeline)) {
      assert.equal(timelineShowsCaptions(read.timeline, true), false);
      assert.equal(read.timeline.items[0]?.cues?.[0]?.text, "Bonjour");
    }
  });

  it("borne le volume de la musique globale", () => {
    assert.equal(soundtrackOf("m1").volume, SOUNDTRACK_VOLUME_DEFAULT);
    const payload = draftToPayload({ compositionFormat: "9:16", items: [titleItem("T")], soundtrack: soundtrackOf("m1", 0) });
    const read = readTimeline(payload);
    assert.equal(read.status, "valid");
    if (read.status === "valid") assert.equal(read.timeline.soundtrack?.volume, 0);
  });

  it("pose une musique de bibliothèque comme bloc temporel et enregistre le style de titre", () => {
    const music: MediaLibraryItem = {
      id: "music:m1",
      category: "music",
      label: "Piano",
      clipTypes: [],
      presence: "declared",
      referenceStability: "distinct_path",
      timelineRoles: ["soundtrack"],
      versionable: false,
      durationSeconds: 12,
    };
    const insert = itemFromLibraryItem(music, 3);
    assert.equal(insert.action, "item");
    if (insert.action === "item") {
      assert.equal(insert.item.type, "music");
      assert.equal(insert.item.track, "music");
      assert.equal(insert.item.start, 3);
      assert.equal(insert.item.durationSeconds, 12);
      assert.equal(insert.item.musicId, "m1");
    }
    const voiceless: MediaLibraryItem = { ...music, id: "music:m2", durationSeconds: null };
    assert.equal(itemFromLibraryItem(voiceless, 0).action, "incompatible");
    const titled = titleItem("Bonjour", 1);
    titled.titleStyle = { fontSize: 48, color: "#ff7a1a", align: "right", position: "center" };
    const roundtrip = readDraft({ compositionFormat: "16:9", items: [titled] });
    assert.equal(roundtrip.status, "valid");
    if (roundtrip.status === "valid" && isTimelineV2(roundtrip.timeline)) {
      assert.equal(roundtrip.timeline.items[0]?.title, "Bonjour");
      assert.deepEqual(roundtrip.timeline.items[0]?.titleStyle, titled.titleStyle);
    }
  });
});

describe("sauvegarde", () => {
  it("écrit une timeline v2 vide", () => {
    const draft: MontageDraft = { compositionFormat: "16:9", items: [], showCaptions: false, soundtrack: soundtrackOf("m1", 20) };
    const parsed = parseSaveBody({ expectedUpdatedAt: "2026-12-01T00:00:00.000Z", timeline: draftToPayload(draft) });
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    const plan = planTimelineSave({ kind: "montage", updatedAt: "2026-12-01T00:00:00.000Z" }, parsed.expectedUpdatedAt, parsed.payload);
    assert.equal(plan.ok, true);
    if (plan.ok) {
      assert.equal(plan.action, "set");
      assert.equal((plan.timeline as { compositionFormat?: string }).compositionFormat, "16:9");
    }
    assert.deepEqual(emptySaveLosses(draft), []);
  });

  it("refuse l'accès étranger, un Short et une timeline invalide", () => {
    assert.equal(planTimelineSave(null, "2026-12-01T00:00:00.000Z", null).ok, false);
    const short = planTimelineSave({ kind: null, updatedAt: "2026-12-01T00:00:00.000Z" }, "2026-12-01T00:00:00.000Z", null);
    assert.equal(short.ok, false);
    if (!short.ok) assert.equal(short.status, 422);
    const conflict = planTimelineSave({ kind: "montage", updatedAt: "2026-12-02T00:00:00.000Z" }, "2026-12-01T00:00:00.000Z", null);
    assert.equal(conflict.ok, false);
    if (!conflict.ok) assert.equal(conflict.error, "conflict");
    const invalid = parseSaveBody({ expectedUpdatedAt: "2026-12-01T00:00:00.000Z", timeline: { version: 1, fps: 30, clips: [] } });
    assert.equal(invalid.ok, false);
  });

  it("ignore un export ou une génération qui a changé updatedAt mais pas la Timeline", () => {
    const project = { kind: "montage" as const, updatedAt: "2026-12-03T00:00:00.000Z", timelineUpdatedAt: "2026-12-01T00:00:00.000Z" };
    const parsed = parseSaveBody({ expectedUpdatedAt: "2026-12-01T00:00:00.000Z", expectedTimelineAt: "2026-12-01T00:00:00.000Z", timeline: null });
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    assert.equal(planTimelineSave(project, parsed.expectedUpdatedAt, parsed.payload, parsed.guard).ok, true);
  });

  it("accepte un ancien projet sans timelineUpdatedAt, refuse s'il a été enregistré ailleurs", () => {
    const old = { kind: "montage" as const, updatedAt: "2026-12-03T00:00:00.000Z" };
    assert.equal(planTimelineSave(old, "2026-12-01T00:00:00.000Z", null, { expectedTimelineAt: null }).ok, true);
    const savedElsewhere = { ...old, timelineUpdatedAt: "2026-12-02T00:00:00.000Z" };
    const conflict = planTimelineSave(savedElsewhere, "2026-12-01T00:00:00.000Z", null, { expectedTimelineAt: null });
    assert.equal(conflict.ok, false);
    if (!conflict.ok) assert.equal(conflict.status, 409);
  });

  it("écrase sur demande et garde le contrôle updatedAt sans jeton de Timeline (MCP)", () => {
    const project = { kind: "montage" as const, updatedAt: "2026-12-03T00:00:00.000Z", timelineUpdatedAt: "2026-12-02T00:00:00.000Z" };
    assert.equal(planTimelineSave(project, "2026-12-01T00:00:00.000Z", null, { expectedTimelineAt: "2026-12-01T00:00:00.000Z", force: true }).ok, true);
    assert.equal(planTimelineSave(project, "2026-12-01T00:00:00.000Z", null).ok, false);
    assert.equal(planTimelineSave(project, "2026-12-03T00:00:00.000Z", null).ok, true);
    const forced = parseSaveBody({ expectedUpdatedAt: "2026-12-01T00:00:00.000Z", force: true, timeline: null });
    assert.equal(forced.ok && forced.guard.force, true);
    assert.equal(parseSaveBody({ expectedUpdatedAt: "2026-12-01T00:00:00.000Z", expectedTimelineAt: 42, timeline: null }).ok, false);
  });

  it("rejette une nouvelle référence étrangère et conserve une référence déjà enregistrée", () => {
    const owned = videoEl("a", 2);
    const foreign = { ...videoEl("b", 2, 2), media: { kind: "upload" as const, projectId: "autrecompte", storagePath: "projects/autrecompte/chris.mp4" } };
    const previous = { version: 2 as const, fps: 30 as const, items: [owned] };
    const nextNew = { version: 2 as const, fps: 30 as const, items: [owned, foreign] };
    const fresh = newAssetRefs(previous, nextNew);
    assert.deepEqual(fresh.projectIds, ["autrecompte"]);
    assert.equal(
      hasUnauthorizedNewRefs(fresh, {
        declaredMedia: new Set(["projet123:projects/projet123/chris.mp4"]),
        music: new Set(),
        backgrounds: new Set(),
        signatures: new Set(),
      }),
      true,
    );
    const kept = newAssetRefs(nextNew, nextNew);
    assert.equal(kept.projectIds.length, 0);
  });

  it("n'enregistre pas d'URL signée", () => {
    const parsed = parseSaveBody({
      expectedUpdatedAt: "2026-12-01T00:00:00.000Z",
      timeline: {
        version: 2,
        fps: 30,
        items: [{ id: "t1", track: "overlay", type: "title", start: 0, durationSeconds: 1, title: "T", url: "https://signed.example/x" }],
      },
    });
    assert.equal(parsed.ok, true);
    if (parsed.ok) assert.equal(JSON.stringify(parsed.payload).includes("signed.example"), false);
  });
});

describe("conversion v1", () => {
  it("conserve l'ordre, les durées et répartit les types sur leurs pistes", () => {
    const v1 = {
      version: 1 as const,
      fps: 30 as const,
      clips: [
        videoEl("v", 5),
        { id: "i", type: "image" as const, durationSeconds: 3, volume: 100, media },
        { id: "a", type: "audio" as const, durationSeconds: 2, volume: 100, media, speakers: [], cues: [] },
        { id: "t", type: "title" as const, durationSeconds: 1, volume: 100, title: "Titre" },
      ],
      backgroundTrack: [{ id: "bg", backgroundId: "mer", start: 0, durationSeconds: 4 }],
      soundtrack: { musicId: "m1", volume: 15 },
      showCaptions: false,
    };
    const v2 = convertTimelineV1(v1);
    assert.equal(v2.items.find((item) => item.id === "v")?.track, "video");
    assert.equal(v2.items.find((item) => item.id === "i")?.track, "image");
    assert.equal(v2.items.find((item) => item.id === "a")?.track, "audio");
    assert.equal(v2.items.find((item) => item.id === "t")?.track, "overlay");
    assert.equal(v2.items.find((item) => item.id === "i")?.start, 5);
    assert.equal(v2.items.find((item) => item.id === "a")?.start, 8);
    assert.equal(compositionFrames(v2.items), framesOf(11));
    assert.equal(v2.soundtrack?.musicId, "m1");
    assert.equal(v2.showCaptions, false);
    assert.equal(v2.items.find((item) => item.id === "bg")?.track, "background");
  });
});

describe("diagnostics médias", () => {
  it("explique un remplacement et une indisponibilité sans substitution", () => {
    assert.ok(diagnoseResolve("media_replaced")?.body.includes("explicitement"));
    assert.ok(diagnoseResolve("file_missing"));
    assert.equal(diagnoseResolve("ok"), null);
  });
});

describe("Timeline enregistrée illisible", () => {
  it("signale les refus d'une Timeline stockée invalide", () => {
    assert.deepEqual(unreadableTimeline({ status: "invalid", issues: ["clip 1 : durée invalide"] }), ["clip 1 : durée invalide"]);
  });

  it("ne signale rien pour une Timeline absente ou valide", () => {
    assert.equal(unreadableTimeline({ status: "absent" }), null);
    const valid = readDraft({ compositionFormat: "9:16", items: [videoEl("v1")] });
    assert.equal(valid.status, "valid");
    assert.equal(unreadableTimeline(valid), null);
  });
});
