import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parsePercent, parseSeconds } from "./time.ts";

describe("saisie des durées", () => {
  it("accepte la virgule, le point et les minutes", () => {
    assert.equal(parseSeconds("12,5"), 12.5);
    assert.equal(parseSeconds(" 12.5 s "), 12.5);
    assert.equal(parseSeconds("1:05,5"), 65.5);
    assert.equal(parseSeconds(".5"), 0.5);
    assert.equal(parseSeconds("8."), 8);
  });

  it("refuse ce qui n'est pas une durée", () => {
    for (const text of ["", "abc", "-3", "1:75", "1,2,3", "1e3"]) assert.equal(parseSeconds(text), null, text);
  });

  it("borne et arrondit un pourcentage", () => {
    assert.equal(parsePercent("42,6 %"), 43);
    assert.equal(parsePercent("250"), 100);
    assert.equal(parsePercent("x"), null);
  });
});
