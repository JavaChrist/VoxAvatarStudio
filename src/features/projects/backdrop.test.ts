import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { montageLayers, renderContentType, renderOutputPath, solidHex, SOLID_BACKDROP_DEFAULT } from "./backdrop.ts";

describe("titre et sous-titres", () => {
  it("couvre les quatre combinaisons et laisse les anciens montages incrustés", () => {
    assert.deepEqual(montageLayers({}), { showTitle: true, showCaptions: true });
    assert.deepEqual(montageLayers({ showTitle: false, backdrop: "decor" }), { showTitle: false, showCaptions: true });
    assert.deepEqual(montageLayers({ showCaptions: false, backdrop: "solid" }), { showTitle: true, showCaptions: false });
    assert.deepEqual(montageLayers({ showTitle: false, showCaptions: false, backdrop: "decor" }), { showTitle: false, showCaptions: false });
    assert.deepEqual(montageLayers({ showTitle: true, showCaptions: true, backdrop: "transparent" }), { showTitle: false, showCaptions: false });
  });
});

describe("fond du montage", () => {
  it("accepte un HEX à 6 chiffres et refuse le reste", () => {
    assert.equal(solidHex("#000000"), "#000000");
    assert.equal(solidHex("  #A1B2C3 "), "#a1b2c3");
    assert.equal(SOLID_BACKDROP_DEFAULT, "#000000");
    assert.equal(solidHex("#fff"), null);
    assert.equal(solidHex("noir"), null);
    assert.equal(solidHex("#00000000"), null);
  });

  it("garde le MP4 des rendus classiques et réserve le WebM au transparent", () => {
    assert.equal(renderOutputPath("projet123456", "9:16"), "projects/projet123456/render-9x16.mp4");
    assert.equal(renderOutputPath("projet123456", "4:5", null), "projects/projet123456/render-4x5.mp4");
    assert.equal(renderOutputPath("projet123456", "1:1", "decor"), "projects/projet123456/render-1x1.mp4");
    assert.equal(renderOutputPath("projet123456", "9:16", "solid"), "projects/projet123456/render-9x16.mp4");
    const webm = renderOutputPath("projet123456", "9:16", "transparent");
    const mp4 = renderOutputPath("projet123456", "9:16", "decor");
    assert.equal(webm, "projects/projet123456/render-9x16.webm");
    assert.notEqual(webm, mp4);
    assert.equal(renderContentType(webm), "video/webm");
    assert.equal(renderContentType(mp4), "video/mp4");
    assert.equal(renderContentType(renderOutputPath("projet123456", "9:16", null)), "video/mp4");
  });
});
