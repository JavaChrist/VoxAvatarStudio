import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { detectImportType, IMPORT_VIDEO_MAX_BYTES, announcedImportKind, normalizeAnnouncedType, sanitizeImportName, sniffImportContent } from "./imports.ts";

describe("imports montage", () => {
  it("reconnaît MP4, WebM, PNG et refuse un type annoncé incohérent", () => {
    const mp4 = new Uint8Array([0, 0, 0, 32, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
    assert.equal(detectImportType(mp4, "video/mp4"), "video/mp4");
    const webm = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0]);
    assert.equal(detectImportType(webm, "video/webm"), "video/webm");
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    assert.equal(detectImportType(png, "image/png"), "image/png");
    assert.equal(detectImportType(png, "video/mp4"), null);
    assert.equal(announcedImportKind("video/mp4"), "video");
    assert.equal(announcedImportKind("audio/mp3"), "audio");
    assert.equal(normalizeAnnouncedType("audio/mp3"), "audio/mpeg");
    const mp3 = new Uint8Array([0x49, 0x44, 0x33, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    assert.equal(sniffImportContent(mp3), "audio/mpeg");
    assert.equal(detectImportType(mp3, "audio/mp3"), "audio/mpeg");
    assert.equal(sanitizeImportName("Entre+Deux+Mondes.mp3"), "Entre+Deux+Mondes.mp3");
    assert.equal(sanitizeImportName("Été 2024 voix.mp3"), "Été 2024 voix.mp3");
    assert.equal(IMPORT_VIDEO_MAX_BYTES, 100 * 1024 * 1024);
  });
});
