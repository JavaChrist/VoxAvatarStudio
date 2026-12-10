import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { VIDEO_FORMATS } from "./schema.ts";
import {
  BACKGROUND_TRACK_MAX_CUES,
  CLIP_VOLUME_DEFAULT,
  COMPOSITION_FORMATS,
  COMPOSITION_SIZE,
  SOUNDTRACK_VOLUME_DEFAULT,
  TIMELINE_FPS,
  backgroundAtFrame,
  backgroundFadeFrom,
  compositionFrames,
  convertTimelineV1,
  framesOf,
  isCompositionFormat,
  isTimelineV1,
  readMediaRef,
  readProjectMontage,
  readTimeline,
  timelineFrames,
  timelineShowsCaptions,
  usesClassicShort,
  type TimelineRead,
  type TimelineV1,
} from "./timeline.ts";

function v1(read: TimelineRead): TimelineV1 {
  assert.equal(read.status, "valid");
  if (read.status !== "valid") throw new Error("invalid");
  assert.equal(read.timeline.version, 1);
  if (!isTimelineV1(read.timeline)) throw new Error("not v1");
  return read.timeline;
}

const media = { kind: "upload", projectId: "projet123", storagePath: "projects/projet123/voix.mp3" };

const audio = {
  id: "demo",
  type: "audio",
  durationSeconds: 2,
  media,
  speakers: [{ id: "client", name: "Client", color: "#ff7a1a" }],
  cues: [{ start: 0, end: 1, text: "Bonjour", speakerId: "client" }],
  waveform: true,
};

describe("timeline", () => {
  it("laisse un ancien projet sans écriture de timeline", () => {
    const read = readProjectMontage({ topic: "Avant" });
    assert.equal(read.kind, null);
    assert.deepEqual(read.timeline, { status: "absent" });
    assert.equal(usesClassicShort(read), true);
  });

  it("lit un projet montage et refuse Short si la timeline manque ou est invalide", () => {
    const missing = readProjectMontage({ kind: "montage" });
    assert.equal(missing.kind, "montage");
    assert.equal(missing.timeline.status, "absent");
    assert.equal(usesClassicShort(missing), false);
    const broken = readProjectMontage({ kind: "montage", timeline: { version: 1, fps: 30, clips: [] } });
    assert.equal(broken.timeline.status, "invalid");
    assert.equal(usesClassicShort(broken), false);
    assert.ok(broken.timeline.status === "invalid" && broken.timeline.issues.length > 0);
  });

  it("valide les cinq types de clips", () => {
    const timeline = {
      version: 1,
      fps: 30,
      clips: [
        { id: "v", type: "video", durationSeconds: 1, media },
        { id: "i", type: "image", durationSeconds: 1, media: { ...media, storagePath: "projects/projet123/image.png" } },
        audio,
        { id: "t", type: "title", durationSeconds: 1, title: "Titre" },
        { id: "s", type: "signature", durationSeconds: 1, signatureId: "sig1" },
      ],
    };
    const read = readTimeline(timeline);
    assert.equal(read.status, "valid");
    assert.equal(v1(read).clips[0]?.volume, CLIP_VOLUME_DEFAULT);
    assert.equal(v1(read).clips.length, 5);
  });

  it("refuse des durées impossibles et compare les extraits en images", () => {
    for (const durationSeconds of [NaN, Infinity, -1, 0]) {
      const read = readTimeline({ version: 1, fps: 30, clips: [{ id: "a", type: "title", durationSeconds, title: "T" }] });
      assert.equal(read.status, "invalid");
    }
    const trim = readTimeline({
      version: 1,
      fps: 30,
      clips: [{ id: "a", type: "video", durationSeconds: 1, media, trim: { start: 0, end: 1 + 1e-8 } }],
    });
    assert.equal(trim.status, "valid");
    const wrong = readTimeline({
      version: 1,
      fps: 30,
      clips: [{ id: "a", type: "video", durationSeconds: 1, media, trim: { start: 1, end: 1 } }],
    });
    assert.equal(wrong.status, "invalid");
  });

  it("refuse un interlocuteur ou une réplique invalide, et un chemin étranger", () => {
    const cue = readTimeline({
      version: 1,
      fps: 30,
      clips: [{ ...audio, cues: [{ start: 0, end: 1, text: "Bonjour", speakerId: "inconnu" }] }],
    });
    assert.equal(cue.status, "invalid");
    const issues: string[] = [];
    assert.equal(readMediaRef({ kind: "ref", projectId: "autre", storagePath: "projects/projet123/voix.mp3" }, issues, "clip"), null);
    assert.ok(issues.length > 0);
  });

  it("borne le nombre de clips et additionne les images sans réarrondir la somme des secondes", () => {
    const clips = Array.from({ length: 31 }, (_, index) => ({ id: `c${index}`, type: "title", durationSeconds: 1, title: "T" }));
    assert.equal(readTimeline({ version: 1, fps: 30, clips }).status, "invalid");
    const seconds = [0.02, 0.02, 0.02];
    assert.equal(timelineFrames(seconds.map((durationSeconds) => ({ durationSeconds }))), seconds.reduce((total, value) => total + framesOf(value), 0));
    assert.notEqual(framesOf(seconds.reduce((total, value) => total + value, 0)), timelineFrames(seconds.map((durationSeconds) => ({ durationSeconds }))));
  });

  it("signale une timeline présente mais invalide sans la confondre avec une timeline absente", () => {
    assert.deepEqual(readTimeline(undefined), { status: "absent" });
    const read = readTimeline({ version: 2, fps: 30, clips: [] });
    assert.equal(read.status, "invalid");
  });

  it("interdit Short sur un projet montage dont la timeline est valide", () => {
    const montage = readProjectMontage({
      kind: "montage",
      timeline: { version: 1, fps: 30, clips: [{ id: "t", type: "title", durationSeconds: 1, title: "Titre" }] },
    });
    assert.equal(montage.kind, "montage");
    assert.equal(montage.timeline.status, "valid");
    assert.equal(usesClassicShort(montage), false);
  });

  it("refuse deux clips du même identifiant", () => {
    const read = readTimeline({
      version: 1,
      fps: 30,
      clips: [
        { id: "meme", type: "title", durationSeconds: 1, title: "Un" },
        { id: "meme", type: "title", durationSeconds: 1, title: "Deux" },
      ],
    });
    assert.equal(read.status, "invalid");
  });

  it("accepte un volume de 0 ou 100 et refuse le reste", () => {
    const clip = { id: "t", type: "title", durationSeconds: 1, title: "Titre" };
    for (const volume of [0, 100]) {
      const read = readTimeline({ version: 1, fps: 30, clips: [{ ...clip, volume }] });
      assert.equal(read.status, "valid");
      if (read.status === "valid") assert.equal(v1(read).clips[0]?.volume, volume);
    }
    for (const volume of [-1, 101, 50.5, NaN, Infinity]) {
      const read = readTimeline({ version: 1, fps: 30, clips: [{ ...clip, volume }] });
      assert.equal(read.status, "invalid");
    }
  });

  it("refuse une traversée de répertoire et un chemin mal formé", () => {
    const reject = (storagePath: string, projectId = "projet123") => {
      const issues: string[] = [];
      assert.equal(readMediaRef({ kind: "ref", projectId, storagePath }, issues, "clip"), null);
      assert.ok(issues.length > 0);
    };
    reject("projects/projet123/../secret.mp3");
    reject("/projects/projet123/voix.mp3");
    reject("projects\\projet123\\voix.mp3");
    reject("projects/projet123/%2e%2e/voix.mp3");
    reject("projects/autre/voix.mp3", "projet123");
  });

  it("accepte 5400 images et refuse 5401", () => {
    const title = (durationSeconds: number) => ({ id: "t", type: "title", durationSeconds, title: "Titre" });
    assert.equal(readTimeline({ version: 1, fps: 30, clips: [title(180)] }).status, "valid");
    assert.equal(framesOf(180), 5400);
    assert.equal(readTimeline({ version: 1, fps: 30, clips: [title(180 + 1 / 30)] }).status, "invalid");
    assert.equal(framesOf(180 + 1 / 30), 5401);
  });
});

describe("01C bis extensions Timeline", () => {
  const clip = { id: "t", type: "title", durationSeconds: 1, title: "Titre" };

  it("lit une timeline v1 sans nouveaux champs", () => {
    const read = readTimeline({ version: 1, fps: 30, clips: [clip] });
    assert.equal(read.status, "valid");
    if (read.status === "valid") {
      const timeline = v1(read);
      assert.equal(timeline.soundtrack, undefined);
      assert.equal(timeline.compositionFormat, undefined);
      assert.equal(timeline.clips[0]?.backgroundId, undefined);
      assert.equal(timeline.showCaptions, undefined);
      assert.equal(timelineShowsCaptions(timeline), true);
    }
  });

  it("accepte une musique globale sans changer la durée", () => {
    const clips = [{ id: "v", type: "video", durationSeconds: 2, media }];
    const plain = readTimeline({ version: 1, fps: 30, clips });
    const withMusic = readTimeline({
      version: 1,
      fps: 30,
      clips,
      soundtrack: { musicId: "m1" },
    });
    assert.equal(plain.status, "valid");
    assert.equal(withMusic.status, "valid");
    if (plain.status === "valid" && withMusic.status === "valid") {
      assert.equal(timelineFrames(v1(plain).clips), timelineFrames(v1(withMusic).clips));
      assert.equal(v1(withMusic).soundtrack?.musicId, "m1");
      assert.equal(v1(withMusic).soundtrack?.volume, SOUNDTRACK_VOLUME_DEFAULT);
    }
  });

  it("accepte un volume musical de 0 ou 100 et refuse le reste", () => {
    for (const volume of [0, 100]) {
      const read = readTimeline({ version: 1, fps: 30, clips: [clip], soundtrack: { musicId: "m1", volume } });
      assert.equal(read.status, "valid");
    }
    for (const volume of [-1, 101, 7.5]) {
      const read = readTimeline({ version: 1, fps: 30, clips: [clip], soundtrack: { musicId: "m1", volume } });
      assert.equal(read.status, "invalid");
    }
    assert.equal(SOUNDTRACK_VOLUME_DEFAULT, 15);
  });

  it("accepte un fond par séquence visuelle et le refuse sur titre ou signature", () => {
    const video = readTimeline({
      version: 1,
      fps: 30,
      clips: [{ id: "v", type: "video", durationSeconds: 1, media, backgroundId: "b1" }],
    });
    const demo = readTimeline({ version: 1, fps: 30, clips: [{ ...audio, backgroundId: "b1" }] });
    const title = readTimeline({ version: 1, fps: 30, clips: [{ ...clip, backgroundId: "b1" }] });
    assert.equal(video.status, "valid");
    assert.equal(demo.status, "valid");
    assert.equal(title.status, "invalid");
  });

  it("conserve une référence historique sans empreinte et refuse une empreinte malformée", () => {
    const issues: string[] = [];
    const historic = readMediaRef(media, issues, "clip");
    assert.equal(historic?.generation, undefined);
    assert.equal(readMediaRef({ ...media, generation: "42" }, [], "clip")?.generation, "42");
    assert.equal(readMediaRef({ ...media, generation: "../x" }, [], "clip"), null);
  });

  it("accepte le 16:9 en composition et refuse de l'ajouter aux générations", () => {
    assert.deepEqual(VIDEO_FORMATS, ["9:16", "4:5", "1:1"]);
    assert.equal((VIDEO_FORMATS as readonly string[]).includes("16:9"), false);
    assert.equal(isCompositionFormat("16:9"), true);
    assert.deepEqual(COMPOSITION_FORMATS, ["9:16", "4:5", "1:1", "16:9"]);
    assert.deepEqual(COMPOSITION_SIZE["16:9"], { width: 1920, height: 1080 });
    assert.deepEqual(COMPOSITION_SIZE["9:16"], { width: 1080, height: 1920 });
    assert.equal(TIMELINE_FPS, 30);
    const ok = readTimeline({ version: 1, fps: 30, compositionFormat: "16:9", clips: [clip] });
    const bad = readTimeline({ version: 1, fps: 30, compositionFormat: "21:9", clips: [clip] });
    assert.equal(ok.status, "valid");
    assert.equal(bad.status, "invalid");
  });

  it("accepte une piste de fonds à plusieurs intervalles sans découper l'avatar", () => {
    const avatar = { id: "chris", type: "video", durationSeconds: 2, media };
    const read = readTimeline({
      version: 1,
      fps: 30,
      clips: [avatar],
      backgroundTrack: [
        { id: "bg2", backgroundId: "bureau", start: 1, durationSeconds: 1, transition: { type: "fade", durationSeconds: 0.2 } },
        { id: "bg1", backgroundId: "plage", start: 0, durationSeconds: 1, transition: { type: "cut" } },
      ],
    });
    assert.equal(read.status, "valid");
    if (read.status !== "valid") return;
    assert.equal(v1(read).clips.length, 1);
    assert.deepEqual(
      v1(read).backgroundTrack?.map((cue) => cue.backgroundId),
      ["plage", "bureau"],
    );
    assert.deepEqual(backgroundAtFrame(v1(read), 0), { backgroundId: "plage", source: "track" });
    assert.deepEqual(backgroundAtFrame(v1(read), 30), { backgroundId: "bureau", source: "track" });
    assert.equal(timelineFrames(v1(read).clips), framesOf(2));
    assert.equal(BACKGROUND_TRACK_MAX_CUES, 30);
    assert.deepEqual(backgroundFadeFrom(v1(read), v1(read).backgroundTrack![0]!), { kind: "empty" });
    assert.deepEqual(backgroundFadeFrom(v1(read), v1(read).backgroundTrack![1]!), {
      kind: "track",
      backgroundId: "plage",
    });
  });

  it("garde le fond unique du clip si la piste est absente, et refuse les chevauchements", () => {
    const clip = { id: "chris", type: "video", durationSeconds: 2, media, backgroundId: "defaut" };
    const unique = readTimeline({ version: 1, fps: 30, clips: [clip] });
    assert.equal(unique.status, "valid");
    if (unique.status === "valid") {
      assert.equal(v1(unique).backgroundTrack, undefined);
      assert.deepEqual(backgroundAtFrame(v1(unique), 10), { backgroundId: "defaut", source: "clip" });
    }
    const overlap = readTimeline({
      version: 1,
      fps: 30,
      clips: [clip],
      backgroundTrack: [
        { id: "a", backgroundId: "un", start: 0, durationSeconds: 1.5 },
        { id: "b", backgroundId: "deux", start: 1, durationSeconds: 1 },
      ],
    });
    const outside = readTimeline({
      version: 1,
      fps: 30,
      clips: [clip],
      backgroundTrack: [{ id: "a", backgroundId: "un", start: 1.5, durationSeconds: 1 }],
    });
    const fadeTooLong = readTimeline({
      version: 1,
      fps: 30,
      clips: [clip],
      backgroundTrack: [{ id: "a", backgroundId: "un", start: 0, durationSeconds: 0.5, transition: { type: "fade", durationSeconds: 2 } }],
    });
    assert.equal(overlap.status, "invalid");
    assert.equal(outside.status, "invalid");
    assert.equal(fadeTooLong.status, "invalid");
    const gapped = readTimeline({
      version: 1,
      fps: 30,
      clips: [clip],
      backgroundTrack: [{ id: "a", backgroundId: "trou", start: 1, durationSeconds: 1, transition: { type: "fade", durationSeconds: 0.2 } }],
    });
    assert.equal(gapped.status, "valid");
    if (gapped.status === "valid") {
      assert.deepEqual(backgroundFadeFrom(v1(gapped), v1(gapped).backgroundTrack![0]!), {
        kind: "clip",
        backgroundId: "defaut",
      });
    }
  });

  it("masque les sous-titres sans effacer les cues existants", () => {
    const hidden = readTimeline({ version: 1, fps: 30, clips: [audio], showCaptions: false });
    const shown = readTimeline({ version: 1, fps: 30, clips: [audio], showCaptions: true });
    const bad = readTimeline({ version: 1, fps: 30, clips: [audio], showCaptions: "non" });
    assert.equal(hidden.status, "valid");
    assert.equal(shown.status, "valid");
    assert.equal(bad.status, "invalid");
    if (hidden.status === "valid") {
      assert.equal(v1(hidden).showCaptions, false);
      assert.equal(timelineShowsCaptions(v1(hidden), true), false);
      assert.equal(v1(hidden).clips[0]?.cues?.length, 1);
      assert.equal(v1(hidden).clips[0]?.speakers?.length, 1);
    }
    if (shown.status === "valid") assert.equal(timelineShowsCaptions(v1(shown), false), true);
    assert.equal(timelineShowsCaptions({}, false), false);
  });
});

describe("Timeline v2", () => {
  it("accepte un brouillon vide et calcule la durée par le maximum des fins", () => {
    const empty = readTimeline({ version: 2, fps: 30, items: [], compositionFormat: "16:9" });
    assert.equal(empty.status, "valid");
    const overlay = readTimeline({
      version: 2,
      fps: 30,
      items: [
        { id: "v", track: "video", type: "video", start: 0, durationSeconds: 10, media },
        { id: "i", track: "image", type: "image", start: 2, durationSeconds: 3, media: { ...media, storagePath: "projects/projet123/image.png" } },
      ],
    });
    assert.equal(overlay.status, "valid");
    if (overlay.status === "valid" && overlay.timeline.version === 2) {
      assert.equal(compositionFrames(overlay.timeline.items), framesOf(10));
    }
    const overlap = readTimeline({
      version: 2,
      fps: 30,
      items: [
        { id: "a", track: "video", type: "video", start: 0, durationSeconds: 5, media },
        { id: "b", track: "video", type: "video", start: 2, durationSeconds: 5, media },
      ],
    });
    assert.equal(overlap.status, "invalid");
  });

  it("convertit une v1 sans changer l'ordre de présentation", () => {
    const sequential = readTimeline({
      version: 1,
      fps: 30,
      clips: [
        { id: "v", type: "video", durationSeconds: 4, media },
        { id: "t", type: "title", durationSeconds: 2, title: "Fin" },
      ],
    });
    assert.equal(sequential.status, "valid");
    if (sequential.status !== "valid" || sequential.timeline.version !== 1) return;
    const converted = convertTimelineV1(sequential.timeline);
    assert.equal(converted.items[0]?.start, 0);
    assert.equal(converted.items[1]?.start, 4);
    assert.equal(converted.items[1]?.track, "overlay");
    assert.equal(compositionFrames(converted.items), framesOf(6));
  });

  it("accepte un placement, des sous-titres par séquence et un titre libre", () => {
    const placed = readTimeline({
      version: 2,
      fps: 30,
      compositionFormat: "16:9",
      items: [
        {
          id: "v",
          track: "video",
          type: "video",
          start: 0,
          durationSeconds: 2,
          media,
          layout: { x: 40, y: 50, scale: 80, crop: { left: 0, right: 0, top: 10, bottom: 0 } },
        },
        {
          id: "a",
          track: "audio",
          type: "audio",
          start: 0,
          durationSeconds: 2,
          media: { ...media, storagePath: "projects/projet123/voice.mp3" },
          showCaptions: false,
          speakers: [{ id: "voix", name: "Voix", color: "#ff7a1a" }],
          cues: [{ start: 0, end: 1, text: "Bonjour", speakerId: "voix" }],
        },
        {
          id: "t",
          track: "overlay",
          type: "title",
          start: 0,
          durationSeconds: 2,
          title: "Offre",
          titleStyle: { fontSize: 40, color: "#ffffff", align: "center", position: "top", x: 30, y: 20 },
        },
      ],
    });
    assert.equal(placed.status, "valid");
    if (placed.status === "valid" && placed.timeline.version === 2) {
      assert.equal(placed.timeline.items[0]?.layout?.scale, 80);
      assert.equal(placed.timeline.items[1]?.showCaptions, false);
      assert.equal(placed.timeline.items[2]?.titleStyle?.x, 30);
    }
  });

  it("conserve le style de titre v2 et ignore un style sur un clip v1", () => {
    const styled = readTimeline({
      version: 2,
      fps: 30,
      items: [
        {
          id: "t",
          track: "overlay",
          type: "title",
          start: 0,
          durationSeconds: 2,
          title: "Bonjour",
          titleStyle: { fontSize: 40, color: "#ff7a1a", align: "left", position: "bottom" },
        },
      ],
    });
    assert.equal(styled.status, "valid");
    if (styled.status === "valid" && styled.timeline.version === 2) {
      assert.deepEqual(styled.timeline.items[0]?.titleStyle, { fontSize: 40, color: "#ff7a1a", align: "left", position: "bottom" });
    }
    const classic = readTimeline({
      version: 1,
      fps: 30,
      clips: [{ id: "t", type: "title", durationSeconds: 1, title: "Fin", titleStyle: { fontSize: 40, color: "#ffffff", align: "center", position: "top" } }],
    });
    assert.equal(classic.status, "valid");
    if (classic.status === "valid" && classic.timeline.version === 1) {
      assert.equal("titleStyle" in (classic.timeline.clips[0] ?? {}), false);
    }
  });
});
