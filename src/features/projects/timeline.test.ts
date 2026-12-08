import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { framesOf, readMediaRef, readProjectMontage, readTimeline, timelineFrames, usesClassicShort, CLIP_VOLUME_DEFAULT } from "./timeline.ts";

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
    if (read.status === "valid") {
      assert.equal(read.timeline.clips[0]?.volume, CLIP_VOLUME_DEFAULT);
      assert.equal(read.timeline.clips.length, 5);
    }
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
});
