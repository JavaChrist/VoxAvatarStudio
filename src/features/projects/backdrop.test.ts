import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { collectRenders, isRenderFilePath, montageLayers, renderArchivePath, renderBackdropLabel, renderContainerLabel, renderContentType, renderOutputPath, solidHex, SOLID_BACKDROP_DEFAULT } from "./backdrop.ts";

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
    assert.equal(renderOutputPath("projet123456", "16:9"), "projects/projet123456/render-16x9.mp4");
    const webm = renderOutputPath("projet123456", "9:16", "transparent");
    const mp4 = renderOutputPath("projet123456", "9:16", "decor");
    assert.equal(webm, "projects/projet123456/render-9x16.webm");
    assert.notEqual(webm, mp4);
    assert.equal(renderContentType(webm), "video/webm");
    assert.equal(renderContentType(mp4), "video/mp4");
    assert.equal(renderContentType(renderOutputPath("projet123456", "9:16", null)), "video/mp4");
    const first = renderArchivePath("projet123456", "abcdEF12_-zzzzzzzz", "decor");
    const second = renderArchivePath("projet123456", "zzzzzzzz_-12abcdEF", "solid");
    const alpha = renderArchivePath("projet123456", "abcdEF12_-zzzzzzzz", "transparent");
    assert.equal(first, "projects/projet123456/renders/abcdEF12_-zzzzzzzz.mp4");
    assert.notEqual(first, second);
    assert.notEqual(first, renderOutputPath("projet123456", "9:16", "decor"));
    assert.equal(alpha.endsWith(".webm"), true);
    assert.equal(renderContainerLabel(first), "MP4");
    assert.equal(renderContainerLabel(alpha), "WebM");
    assert.equal(isRenderFilePath("projet123456", first), true);
    assert.equal(isRenderFilePath("projet123456", "projects/projet123456/render-9x16.mp4"), true);
    assert.equal(isRenderFilePath("projet123456", "projects/projet123456/avatar-9x16.mp4"), false);
    assert.equal(isRenderFilePath("projet123456", "projects/projet123456/voice.mp3"), false);
    assert.equal(isRenderFilePath("autre", first), false);
  });

  it("garde un montage ancien à côté d'un nouveau, sans doublon", () => {
    const legacy = { renderId: "ancienancienancien", format: "9:16" as const, submittedAt: "2026-01-01T00:00:00.000Z", backgroundName: "Bureau" };
    const fresh = { renderId: "nouveaunouveaunouveau", format: "9:16" as const, submittedAt: "2026-12-01T00:00:00.000Z", backdrop: "solid" as const, solidColor: "#112233" };
    const list = collectRenders({ renders: { "9:16": legacy }, renderLibrary: { [fresh.renderId]: fresh, [legacy.renderId]: legacy } });
    assert.deepEqual(list.map((item) => item.renderId), [fresh.renderId, legacy.renderId]);
    assert.equal(renderBackdropLabel(fresh), "#112233");
    assert.equal(renderBackdropLabel(legacy), "Bureau");
    assert.equal(renderBackdropLabel({}), "Dégradé");
    assert.equal(renderBackdropLabel({ backdrop: "transparent" }), "Transparent");
  });
});
