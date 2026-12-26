import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AVATAR_STALL_AFTER_MS } from "../projects/video.ts";
import { IMMEDIATE_LOCK_MAX_MS, lockVerdict } from "./spend-lock.ts";

const NOW = Date.parse("2026-12-26T10:00:00Z");
const reserved = (ageMs: number) => ({ state: "reserved" as const, updatedAtMs: NOW - ageMs });

describe("verrou d'une opération payante", () => {
  it("reprend un verrou dont la réservation est close ou introuvable", () => {
    for (const state of ["settled", "released", "billing_unknown"] as const) {
      assert.equal(lockVerdict("generate_voice", { state, updatedAtMs: NOW }, NOW), "free");
    }
    assert.equal(lockVerdict("generate_voice", null, NOW), "free");
  });

  it("garde le verrou d'une opération en cours", () => {
    assert.equal(lockVerdict("generate_voice", reserved(60_000), NOW), "held");
    assert.equal(lockVerdict("generate_voice", reserved(IMMEDIATE_LOCK_MAX_MS), NOW), "held");
  });

  it("libère une opération coupée en route", () => {
    assert.equal(lockVerdict("generate_voice", reserved(IMMEDIATE_LOCK_MAX_MS + 1), NOW), "expired");
  });

  it("laisse à un clip Kling, même celui d'une réplique, tout son délai chez fal", () => {
    for (const operation of ["generate_avatar_video:9:16", "generate_avatar_video:9:16#02:partner"]) {
      assert.equal(lockVerdict(operation, reserved(IMMEDIATE_LOCK_MAX_MS + 1), NOW), "held");
      assert.equal(lockVerdict(operation, reserved(AVATAR_STALL_AFTER_MS + 1), NOW), "expired");
    }
  });
});
