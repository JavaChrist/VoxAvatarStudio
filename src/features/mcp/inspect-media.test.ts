import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  contactSheetUnavailable,
  inspectImageHeader,
  inspectMp4Header,
  MCP_INSPECT_PLAYBACK,
  MCP_INSPECT_URL_TTL_SECONDS,
  sampleContactSheetTimes,
  transcriptFromAlignment,
  transcriptFromScenes,
} from "./inspect-media.ts";

function box(type: string, payload: Uint8Array): Uint8Array {
  const size = 8 + payload.length;
  const out = new Uint8Array(size);
  out[0] = (size >>> 24) & 0xff;
  out[1] = (size >>> 16) & 0xff;
  out[2] = (size >>> 8) & 0xff;
  out[3] = size & 0xff;
  out[4] = type.charCodeAt(0);
  out[5] = type.charCodeAt(1);
  out[6] = type.charCodeAt(2);
  out[7] = type.charCodeAt(3);
  out.set(payload, 8);
  return out;
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function u32be(value: number): Uint8Array {
  return Uint8Array.of((value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff);
}

describe("inspect_media parsers", () => {
  it("fixe l'URL signée à 15 minutes et ne revendique pas la lecture ChatGPT", () => {
    assert.equal(MCP_INSPECT_URL_TTL_SECONDS, 15 * 60);
    assert.equal(MCP_INSPECT_PLAYBACK.chatgptAudioListenVerified, false);
    assert.equal(MCP_INSPECT_PLAYBACK.chatgptFullVideoWatchVerified, false);
  });

  it("lit largeur et hauteur PNG", () => {
    const png = new Uint8Array(24);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    png.set([0, 0, 0x04, 0xb0], 16);
    png.set([0, 0, 0x07, 0x80], 20);
    const info = inspectImageHeader(png);
    assert.equal(info?.format, "png");
    assert.equal(info?.width, 1200);
    assert.equal(info?.height, 1920);
  });

  it("sonde un MP4 : durée, résolution, audio", () => {
    const mvhd = new Uint8Array(20);
    mvhd[12] = 0;
    mvhd[13] = 0;
    mvhd[14] = 3;
    mvhd[15] = 0xe8;
    mvhd[16] = 0;
    mvhd[17] = 0;
    mvhd[18] = 0x27;
    mvhd[19] = 0x10;
    const tkhd = new Uint8Array(84);
    tkhd.set(u32be(1080 << 16), 76);
    tkhd.set(u32be(1920 << 16), 80);
    const hdlrVideo = new Uint8Array(16);
    hdlrVideo.set([0x76, 0x69, 0x64, 0x65], 8);
    const hdlrAudio = new Uint8Array(16);
    hdlrAudio.set([0x73, 0x6f, 0x75, 0x6e], 8);
    const videoTrak = box("trak", concat(box("tkhd", tkhd), box("mdia", box("hdlr", hdlrVideo))));
    const audioTrak = box("trak", box("mdia", box("hdlr", hdlrAudio)));
    const mp4 = concat(box("ftyp", new Uint8Array([0x69, 0x73, 0x6f, 0x6d])), box("moov", concat(box("mvhd", mvhd), videoTrak, audioTrak)));
    const info = inspectMp4Header(mp4);
    assert.equal(info?.durationSeconds, 10);
    assert.equal(info?.width, 1080);
    assert.equal(info?.height, 1920);
    assert.equal(info?.hasAudio, true);
    assert.equal(info?.hasVideo, true);
  });

  it("propose 6 à 9 instants sans extraire d'images", () => {
    assert.equal(sampleContactSheetTimes(8).length, 6);
    assert.equal(sampleContactSheetTimes(20).length, 7);
    assert.equal(sampleContactSheetTimes(40).length, 9);
    const sheet = contactSheetUnavailable(12);
    assert.equal(sheet.available, false);
    assert.equal(sheet.reason, "ffmpeg_absent_mcp_runtime");
    assert.equal(sheet.suggestedSampleTimesSeconds.length, 7);
  });

  it("reconstruit une transcription horodatée depuis un alignement déjà stocké", () => {
    const lines = transcriptFromAlignment({
      characters: ["B", "o", "n", " ", "j", "o", "u", "r"],
      character_start_times_seconds: [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7],
      character_end_times_seconds: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8],
    });
    assert.deepEqual(lines, [
      { start: 0, end: 0.3, text: "Bon" },
      { start: 0.4, end: 0.8, text: "jour" },
    ]);
    const scenes = transcriptFromScenes([{ spokenText: "Bonjour" }], [{ start: 0, end: 0.8 }]);
    assert.equal(scenes[0]?.text, "Bonjour");
    assert.equal(scenes[0]?.scene, 0);
  });
});
