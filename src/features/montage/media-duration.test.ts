import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TIMELINE_FPS, framesOf } from "../projects/timeline.ts";
import { isUsableDuration, snapTimelineSeconds } from "./media-duration.ts";

describe("durée des médias", () => {
  it("cale sur 30 i/s sans raccourcir à la seconde entière", () => {
    assert.equal(snapTimelineSeconds(8), 8);
    assert.equal(snapTimelineSeconds(12.34), framesOf(12.34) / TIMELINE_FPS);
    assert.equal(isUsableDuration(8.2), true);
    assert.equal(isUsableDuration(0), false);
    assert.equal(isUsableDuration(Infinity), false);
  });
});
