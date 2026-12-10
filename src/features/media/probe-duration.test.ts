import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { probeMediaDurationSeconds, probeMp3DurationSeconds, probeWavDurationSeconds } from "./probe-duration.ts";

function wavSeconds(seconds: number, byteRate = 176400): Uint8Array {
  const data = byteRate * seconds;
  const bytes = new Uint8Array(44);
  bytes.set([0x52, 0x49, 0x46, 0x46], 0);
  bytes.set([0x57, 0x41, 0x56, 0x45], 8);
  bytes.set([0x66, 0x6d, 0x74, 0x20], 12);
  bytes[16] = 16;
  bytes[20] = 1;
  bytes[22] = 2;
  bytes[24] = 0x44;
  bytes[25] = 0xac;
  bytes[28] = byteRate & 0xff;
  bytes[29] = (byteRate >> 8) & 0xff;
  bytes[30] = (byteRate >> 16) & 0xff;
  bytes.set([0x64, 0x61, 0x74, 0x61], 36);
  bytes[40] = data & 0xff;
  bytes[41] = (data >> 8) & 0xff;
  bytes[42] = (data >> 16) & 0xff;
  return bytes;
}

describe("durée des médias importés", () => {
  it("lit un WAV d'une seconde", () => {
    const bytes = wavSeconds(1);
    assert.equal(probeWavDurationSeconds(bytes, 44 + 176400), 1);
    assert.equal(probeMediaDurationSeconds(bytes, "audio/wav", 44 + 176400), 1);
  });

  it("estime un MP3 CBR 128 kb/s", () => {
    const bytes = new Uint8Array(32);
    bytes[0] = 0xff;
    bytes[1] = 0xfb;
    bytes[2] = 0x90;
    bytes[3] = 0x00;
    const size = 16000;
    assert.equal(probeMp3DurationSeconds(bytes, size), 1);
    assert.equal(probeMediaDurationSeconds(bytes, "audio/mpeg", size), 1);
  });

  it("ignore un ID3 et trouve la première trame", () => {
    const bytes = new Uint8Array(40);
    bytes.set([0x49, 0x44, 0x33, 0, 0, 0, 0, 0, 0, 10], 0);
    bytes[20] = 0xff;
    bytes[21] = 0xfb;
    bytes[22] = 0x90;
    bytes[23] = 0x00;
    assert.equal(probeMp3DurationSeconds(bytes, 20 + 16000), 1);
  });
});
