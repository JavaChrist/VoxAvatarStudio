import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { jobItemFromTimeline, montageDurationSeconds, montageExportIssue, needsAvatarChroma, voiceAlignmentPath } from "./export-job.ts";
import { readTimeline, type TimelineItem } from "./timeline.ts";

const media = { kind: "ref" as const, projectId: "proj1abcdefghijklmn", storagePath: "projects/proj1abcdefghijklmn/imports/a.mp3" };

describe("export montage", () => {
  it("refuse une timeline vide ou Short-only", () => {
    assert.equal(montageExportIssue({ status: "absent" }, "16:9"), "timeline_invalid");
    const empty = readTimeline({ version: 2, fps: 30, items: [], compositionFormat: "16:9" });
    assert.equal(empty.status, "valid");
    if (empty.status === "valid") assert.equal(montageExportIssue(empty, "16:9"), "empty_timeline");
    assert.equal(montageExportIssue(empty, "21:9"), "format_invalid");
  });

  it("accepte 16:9 et le découpage", () => {
    const item: TimelineItem = {
      id: "a1",
      track: "audio",
      type: "audio",
      start: 0,
      durationSeconds: 4,
      volume: 80,
      media,
      trim: { start: 1.2, end: 5.2 },
      waveform: true,
    };
    const read = readTimeline({ version: 2, fps: 30, items: [item], compositionFormat: "16:9" });
    assert.equal(montageExportIssue(read, "16:9"), null);
    assert.equal(montageDurationSeconds([item]), 4);
    const job = jobItemFromTimeline(item, 0, false);
    assert.equal(job.trimStart, 1.2);
    assert.equal(job.waveform, true);
    assert.equal(needsAvatarChroma("projects/p/avatar-9x16.mp4"), true);
    assert.equal(needsAvatarChroma("projects/p/imports/demo.mp4"), false);
    assert.equal(needsAvatarChroma("projects/p/renders/x.webm"), false);
    assert.equal(voiceAlignmentPath("projects/p/voice.mp3"), "projects/p/voice-alignment.json");
    assert.equal(voiceAlignmentPath("projects/p/imports/a.mp3"), null);
    assert.equal(job.showCaptions, undefined);
  });

  it("repère la voix d'un projet et la vidéo avatar qui la contient déjà", () => {
    const voice = jobItemFromTimeline(
      { id: "v", track: "audio", type: "audio", start: 0, durationSeconds: 4, volume: 100, media: { ...media, storagePath: "projects/proj1abcdefghijklmn/voice.mp3" } },
      0,
      false,
    );
    assert.equal(voice.voiceOf, "proj1abcdefghijklmn");
    const avatar = jobItemFromTimeline(
      { id: "a", track: "video", type: "video", start: 0, durationSeconds: 4, volume: 100, media: { ...media, storagePath: "projects/proj1abcdefghijklmn/avatar-16x9.mp4" } },
      1,
      true,
    );
    assert.equal(avatar.bakedVoiceOf, "proj1abcdefghijklmn");
    const imported = jobItemFromTimeline(
      { id: "i", track: "video", type: "video", start: 0, durationSeconds: 4, volume: 100, media: { ...media, storagePath: "projects/proj1abcdefghijklmn/imports/demo.mp4" } },
      2,
      false,
    );
    assert.equal(imported.bakedVoiceOf, undefined);
    assert.equal(imported.voiceOf, undefined);
  });

  it("garde le job Short v1 et ajoute Montage v2", () => {
    const job = readFileSync(new URL("../../../remotion/scripts/render-job.mjs", import.meta.url), "utf8");
    const root = readFileSync(new URL("../../../remotion/src/Root.tsx", import.meta.url), "utf8");
    assert.match(job, /job\.version !== 1/);
    assert.match(job, /kind === "montage"/);
    assert.match(job, /"Montage"/);
    assert.match(job, /"Short"/);
    assert.match(root, /id="Short"/);
    assert.match(root, /id="Montage"/);
    const montage = readFileSync(new URL("../../../remotion/src/Montage.tsx", import.meta.url), "utf8");
    assert.match(montage, /durationInFrames=\{durationInFrames\}/);
    assert.match(montage, /CaptionPage/);
    assert.match(montage, /alignmentToCaptions/);
    assert.match(job, /0:a:0\?/);
    assert.match(job, /CHROMA_FILTER/);
  });
});
