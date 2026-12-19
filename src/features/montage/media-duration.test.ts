import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TIMELINE_FPS, framesOf } from "../projects/timeline.ts";
import {
  clipExceedsSource,
  clipSecondsWithinSource,
  isUsableDuration,
  snapTimelineSeconds,
  sourceFrameCount,
} from "./media-duration.ts";

describe("durée des médias", () => {
  it("cale sur 30 i/s sans raccourcir à la seconde entière", () => {
    assert.equal(snapTimelineSeconds(8), 8);
    assert.equal(snapTimelineSeconds(12.34), framesOf(12.34) / TIMELINE_FPS);
    assert.equal(isUsableDuration(8.2), true);
    assert.equal(isUsableDuration(0), false);
    assert.equal(isUsableDuration(Infinity), false);
  });

  it("ne dépasse jamais la source en calant au plancher 30 i/s", () => {
    const source = 5.123;
    const clipped = clipSecondsWithinSource(source);
    assert.equal(clipped, 5.1);
    assert.equal(sourceFrameCount(source), 153);
    assert.equal(clipped! * TIMELINE_FPS, 153);
    assert.equal(clipExceedsSource(clipped!, source), false);
    assert.equal(clipExceedsSource(snapTimelineSeconds(source), source), true);
    assert.equal(clipSecondsWithinSource(0.02), null);
  });
});
