import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { itemsAtSeconds, muteBakedVoice, playheadX, sourceTime } from "./playback.ts";

const media = { kind: "ref" as const, projectId: "p1", storagePath: "projects/p1/avatar-9x16.mp4" };
const voice = { kind: "ref" as const, projectId: "p1", storagePath: "projects/p1/voice.mp3" };

describe("lecture synchronisée", () => {
  it("sélectionne les éléments actifs et calcule l'extrait source", () => {
    const video = { id: "v", track: "video" as const, type: "video" as const, start: 2, durationSeconds: 4, volume: 80, media, trim: { start: 1, end: 5 } };
    const image = { id: "i", track: "image" as const, type: "image" as const, start: 0, durationSeconds: 10, volume: 100, media: { kind: "ref" as const, projectId: "p1", storagePath: "projects/p1/insert-0.png" } };
    assert.deepEqual(itemsAtSeconds([video, image], 3).map((item) => item.id).sort(), ["i", "v"]);
    assert.equal(sourceTime(video, 3), 2);
  });

  it("coupe le son de l'avatar si la voix du même projet est déjà posée", () => {
    const video = { id: "v", track: "video" as const, type: "video" as const, start: 0, durationSeconds: 8, volume: 100, media };
    const audio = { id: "a", track: "audio" as const, type: "audio" as const, start: 0, durationSeconds: 8, volume: 100, media: voice };
    assert.equal(muteBakedVoice(video, [video, audio]), true);
    assert.equal(muteBakedVoice(video, [video]), false);
  });

  it("aligne la tête de lecture et les clips sur le même axe", () => {
    assert.equal(playheadX(2, 48), 96);
    assert.equal(playheadX(0, 48), 0);
  });
});
