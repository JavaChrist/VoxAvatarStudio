import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { itemsAtSeconds, muteBakedVoice, playheadX, rewindWhenFinished, sourceTime, usesLegacySoundtrack } from "./playback.ts";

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

  it("revient au début à la fin de la Timeline, sans relancer", () => {
    assert.equal(rewindWhenFinished(14, 14), true);
    assert.equal(rewindWhenFinished(13.99, 14), false);
    assert.equal(rewindWhenFinished(0, 0), false);
  });

  it("aligne la tête de lecture et les clips sur le même axe", () => {
    assert.equal(playheadX(2, 48), 96);
    assert.equal(playheadX(0, 48), 0);
  });

  it("coupe le bed historique dès qu'un bloc musical est posé", () => {
    const music = { id: "m", track: "music" as const, type: "music" as const, start: 4, durationSeconds: 3, volume: 20, musicId: "m0" };
    const video = { id: "v", track: "video" as const, type: "video" as const, start: 0, durationSeconds: 10, volume: 100, media };
    assert.equal(usesLegacySoundtrack([video]), true);
    assert.equal(usesLegacySoundtrack([video, music]), false);
    assert.equal(itemsAtSeconds([music], 3).length, 0);
    assert.equal(itemsAtSeconds([music], 4.5)[0]?.id, "m");
    assert.equal(itemsAtSeconds([music], 7.1).length, 0);
    assert.equal(sourceTime({ ...music, trim: { start: 1, end: 4 } }, 5), 2);
  });
});
