import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { avatarKey, avatarSpeaker, avatarStoragePath, readAvatarKey, sceneNumber, videoKey, type AvatarVideo } from "./video.ts";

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
  });
});
