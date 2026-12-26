import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  avatarKey,
  avatarSpeaker,
  avatarStoragePath,
  duoClips,
  isDuoStale,
  readAvatarKey,
  sceneNumber,
  videoKey,
  videoStoragePath,
  type AvatarVideo,
} from "./video.ts";
import type { Voice } from "./voice.ts";

const clip = (over: Partial<AvatarVideo>): AvatarVideo =>
  ({
    format: "9:16",
    state: "done",
    requestId: "req",
    submittedAt: "2026-12-25T10:00:00.000Z",
    completedAt: null,
    durationSeconds: null,
    costUsd: null,
    estimatedCostUsd: 1,
    voiceSeconds: 10,
    voiceGeneratedAt: "2026-12-25T09:00:00.000Z",
    character: "chris",
    outfit: "polo-et-jean",
    pose: "standing",
    error: null,
    ...over,
  }) as AvatarVideo;

describe("clé d'un clip", () => {
  it("numérote les répliques à partir de 01", () => {
    assert.equal(sceneNumber(0), "01");
    assert.equal(sceneNumber(11), "12");
  });

  it("garde le format seul pour un clip qui couvre toute la voix", () => {
    assert.equal(avatarKey("9:16", null), "9:16");
    assert.equal(avatarKey("4:5"), "4:5");
    assert.equal(avatarKey("1:1", 2), "1:1#03");
  });

  it("relit la clé renvoyée par le webhook", () => {
    assert.deepEqual(readAvatarKey("9:16"), { format: "9:16", scene: null });
    assert.deepEqual(readAvatarKey("9:16#03"), { format: "9:16", scene: 2 });
  });

  it("refuse une clé que nous n'avons pas écrite", () => {
    assert.equal(readAvatarKey(""), null);
    assert.equal(readAvatarKey("9:16#3"), null);
    assert.equal(readAvatarKey("9:16#00"), null);
    assert.equal(readAvatarKey("9:16#01#02"), null);
    assert.equal(readAvatarKey("9:16#ab"), null);
  });

  it("retrouve la clé et le locuteur d'un clip enregistré", () => {
    assert.equal(videoKey(clip({})), "9:16");
    assert.equal(videoKey(clip({ scene: 0 })), "9:16#01");
    assert.equal(avatarSpeaker(clip({})), "main");
    assert.equal(avatarSpeaker(clip({ scene: 1, speaker: "partner" })), "partner");
  });

  it("range chaque réplique dans son propre fichier", () => {
    assert.equal(avatarStoragePath("proj1", "9:16"), "projects/proj1/avatar-9x16.mp4");
    assert.equal(avatarStoragePath("proj1", "9:16", 0), "projects/proj1/avatar-9x16-scene-01.mp4");
    assert.equal(avatarStoragePath("proj1", "9:16", 1, true), "projects/proj1/avatar-9x16-scene-02-duo.mp4");
    assert.equal(videoStoragePath("proj1", clip({ scene: 1, speaker: "partner", unison: true })), "projects/proj1/avatar-9x16-scene-02-duo.mp4");
  });
});

const VOICE_AT = "2026-12-25T09:00:00.000Z";

const voice = (scenes: { start: number; end: number }[]): Voice =>
  ({
    storagePath: "projects/proj1/voice.mp3",
    alignmentPath: "projects/proj1/voice-alignment.json",
    durationSeconds: scenes.length ? scenes[scenes.length - 1]!.end : 0,
    characters: 100,
    model: "eleven_v3",
    scenes,
    scriptHash: "hash",
    generatedAt: VOICE_AT,
  }) as Voice;

const ready = (over: Partial<AvatarVideo>): AvatarVideo =>
  clip({ completedAt: "2026-12-25T10:05:00.000Z", voiceGeneratedAt: VOICE_AT, ...over });

describe("clips d'un duo", () => {
  const timings = [
    { start: 0, end: 4 },
    { start: 4, end: 9 },
  ];
  const main = { "9:16#01": ready({ scene: 0 }) };
  const partner = {
    "9:16#02": ready({ scene: 1, speaker: "partner", outfit: "tailleur-noir-et-orange" }),
  };

  it("prend le clip du locuteur de chaque r\u00e9plique", () => {
    const clips = duoClips(main, partner, "9:16", ["main", "partner"], voice(timings));
    assert.deepEqual(
      clips?.map(({ scene, speaker, start, end }) => ({ scene, speaker, start, end })),
      [
        { scene: 0, speaker: "main", start: 0, end: 4 },
        { scene: 1, speaker: "partner", start: 4, end: 9 },
      ],
    );
  });

  it("ne monte rien tant qu'une r\u00e9plique n'a pas son clip", () => {
    assert.equal(duoClips(main, {}, "9:16", ["main", "partner"], voice(timings)), null);
    assert.equal(duoClips(main, partner, "4:5", ["main", "partner"], voice(timings)), null);
    assert.equal(duoClips(main, partner, "9:16", ["main", "partner"], null), null);
  });

  it("met deux clips sur une r\u00e9plique dite \u00e0 deux voix", () => {
    const ensemble = { ...partner, "9:16#01": ready({ scene: 0, speaker: "partner", unison: true, outfit: "tailleur-noir-et-orange" }) };
    const clips = duoClips(main, ensemble, "9:16", ["both", "partner"], voice(timings));
    assert.deepEqual(
      clips?.map(({ scene, speaker, start, end }) => ({ scene, speaker, start, end })),
      [
        { scene: 0, speaker: "main", start: 0, end: 4 },
        { scene: 0, speaker: "partner", start: 0, end: 4 },
        { scene: 1, speaker: "partner", start: 4, end: 9 },
      ],
    );
    // Sans le clip du second personnage, la r\u00e9plique \u00e0 deux voix ne se monte pas.
    assert.equal(duoClips(main, partner, "9:16", ["both", "partner"], voice(timings)), null);
  });

  it("compare chaque clip \u00e0 l'apparence de son propre locuteur", () => {
    const clips = duoClips(main, partner, "9:16", ["main", "partner"], voice(timings))!;
    const chris = { outfit: "polo-et-jean", pose: "standing" } as const;
    const ines = { outfit: "tailleur-noir-et-orange", pose: "standing" } as const;
    assert.equal(isDuoStale(clips, voice(timings), chris, ines), false);
    assert.equal(isDuoStale(clips, voice(timings), chris, { outfit: "robe-noire", pose: "standing" }), true);
    assert.equal(isDuoStale(clips, voice(timings), ines, ines), true);
  });
});
