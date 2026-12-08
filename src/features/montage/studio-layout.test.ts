import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  COLLAPSED_PX,
  DEFAULT_LAYOUT,
  MIN_PREVIEW_RATIO,
  applySplitter,
  layoutPixels,
} from "./studio-layout.ts";

describe("disposition des colonnes Studio", () => {
  it("répartit 20 % / 60 % / 20 % et donne le reste à l'aperçu", () => {
    const { libraryPx, inspectorPx } = layoutPixels(DEFAULT_LAYOUT, 1000);
    assert.equal(libraryPx, 200);
    assert.equal(inspectorPx, 200);
    assert.ok(1000 - libraryPx - inspectorPx >= 1000 * MIN_PREVIEW_RATIO);
  });

  it("rend l'espace d'un panneau replié à l'aperçu", () => {
    const both = layoutPixels(DEFAULT_LAYOUT, 1000);
    const folded = layoutPixels({ ...DEFAULT_LAYOUT, inspectorOpen: false }, 1000);
    assert.equal(folded.inspectorPx, COLLAPSED_PX);
    assert.ok(folded.libraryPx + folded.inspectorPx < both.libraryPx + both.inspectorPx);
  });

  it("élargit la bibliothèque quand on tire le séparateur vers la droite", () => {
    const next = applySplitter(DEFAULT_LAYOUT, "library", 80, 1000);
    assert.ok(next.libraryRatio > DEFAULT_LAYOUT.libraryRatio);
    const inspector = applySplitter(DEFAULT_LAYOUT, "inspector", -80, 1000);
    assert.ok(inspector.inspectorRatio > DEFAULT_LAYOUT.inspectorRatio);
  });
});
