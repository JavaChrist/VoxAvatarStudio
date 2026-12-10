import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_CLIP_LAYOUT, readClipLayout, remotionCrop } from "./clip-layout.ts";

describe("placement de clip", () => {
  it("accepte un placement entier et refuse un recadrage trop large", () => {
    const issues: string[] = [];
    const ok = readClipLayout({ x: 40, y: 60, scale: 80, crop: { left: 10, right: 5, top: 0, bottom: 8 } }, issues, "clip");
    assert.equal(issues.length, 0);
    assert.deepEqual(ok?.crop, { left: 10, right: 5, top: 0, bottom: 8 });
    assert.deepEqual(remotionCrop(ok!.crop), { left: 0.1, right: 0.05, top: 0, bottom: 0.08 });
    const bad = readClipLayout({ ...DEFAULT_CLIP_LAYOUT, crop: { left: 50, right: 50, top: 0, bottom: 0 } }, [], "clip");
    assert.equal(bad, undefined);
  });
});
