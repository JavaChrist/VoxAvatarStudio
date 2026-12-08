import assert from "node:assert/strict";
import { describe, it } from "node:test";
import QRCode from "qrcode";
import { QR_QUIET_ZONE, qrMatrix } from "./qr-matrix.ts";

describe("matrice QR de signature", () => {
  it("encode le même lien que le rendu, au niveau M", () => {
    const url = "https://javachrist.fr";
    const { path, count } = qrMatrix(url);
    const { modules } = QRCode.create(url, { errorCorrectionLevel: "M" });
    assert.equal(count, modules.size);
    assert.ok(path.includes("M"));
    assert.equal(QR_QUIET_ZONE, 3);
    const dark = path.split("h1v1h-1z").length - 1;
    let expected = 0;
    for (let row = 0; row < modules.size; row += 1) {
      for (let col = 0; col < modules.size; col += 1) {
        if (modules.get(row, col)) expected += 1;
      }
    }
    assert.equal(dark, expected);
  });
});
