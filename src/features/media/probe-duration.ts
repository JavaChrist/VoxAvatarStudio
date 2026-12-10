import { inspectMp4Header } from "../mcp/inspect-media.ts";

const MPEG_BITRATE: Record<string, number[]> = {
  "1-1": [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
  "1-2": [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  "1-3": [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  "2-1": [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  "2-2": [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
  "2-3": [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};

const MPEG_RATES: Record<number, number[]> = {
  3: [44100, 48000, 32000],
  2: [22050, 24000, 16000],
  0: [11025, 12000, 8000],
};

function ascii(bytes: Uint8Array, from: number, to: number): string {
  return String.fromCharCode(...bytes.subarray(from, to));
}

function u32le(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8) | ((bytes[offset + 2] ?? 0) << 16) | ((bytes[offset + 3] ?? 0) << 24);
}

function id3Size(bytes: Uint8Array): number {
  if (bytes.length < 10 || ascii(bytes, 0, 3) !== "ID3") return 0;
  const size =
    ((bytes[6]! & 0x7f) << 21) | ((bytes[7]! & 0x7f) << 14) | ((bytes[8]! & 0x7f) << 7) | (bytes[9]! & 0x7f);
  return 10 + size;
}

function findMpegHeader(bytes: Uint8Array, from: number): number {
  for (let i = from; i + 4 <= bytes.length; i += 1) {
    if (bytes[i] === 0xff && (bytes[i + 1]! & 0xe0) === 0xe0 && (bytes[i + 1]! & 0x06) !== 0) return i;
  }
  return -1;
}

function mpegFrame(bytes: Uint8Array, offset: number): { bitrate: number; sampleRate: number; samples: number; version: number; channels: number } | null {
  if (offset + 4 > bytes.length) return null;
  const b1 = bytes[offset + 1]!;
  const b2 = bytes[offset + 2]!;
  const b3 = bytes[offset + 3]!;
  const versionBits = (b1 >> 3) & 3;
  const layerBits = (b1 >> 1) & 3;
  if (versionBits === 1 || layerBits === 0) return null;
  const version = versionBits === 3 ? 1 : 2;
  const layer = 4 - layerBits;
  const bitrateIndex = b2 >> 4;
  const rateIndex = (b2 >> 2) & 3;
  if (bitrateIndex === 0 || bitrateIndex === 15 || rateIndex === 3) return null;
  const bitrate = (MPEG_BITRATE[`${version}-${layer}`]?.[bitrateIndex] ?? 0) * 1000;
  const sampleRate = MPEG_RATES[versionBits]?.[rateIndex] ?? 0;
  if (!(bitrate > 0) || !(sampleRate > 0)) return null;
  const samples = layer === 1 ? 384 : version === 1 ? 1152 : layer === 3 ? 576 : 1152;
  const channels = ((b3 >> 6) & 3) === 3 ? 1 : 2;
  return { bitrate, sampleRate, samples, version, channels };
}

function xingOffset(frame: { version: number; channels: number }): number {
  if (frame.version === 1) return frame.channels === 1 ? 21 : 36;
  return frame.channels === 1 ? 13 : 21;
}

function readXingFrames(bytes: Uint8Array, header: number, frame: { version: number; channels: number }): number | null {
  const offset = header + 4 + xingOffset(frame);
  if (offset + 8 > bytes.length) return null;
  const tag = ascii(bytes, offset, offset + 4);
  if (tag !== "Xing" && tag !== "Info") return null;
  const flags = (bytes[offset + 4]! << 24) | (bytes[offset + 5]! << 16) | (bytes[offset + 6]! << 8) | bytes[offset + 7]!;
  if ((flags & 1) === 0 || offset + 12 > bytes.length) return null;
  const frames =
    (bytes[offset + 8]! << 24) | (bytes[offset + 9]! << 16) | (bytes[offset + 10]! << 8) | bytes[offset + 11]!;
  return frames > 0 ? frames : null;
}

export function probeMp3DurationSeconds(bytes: Uint8Array, sizeBytes: number): number | null {
  const start = findMpegHeader(bytes, id3Size(bytes));
  if (start < 0) return null;
  const frame = mpegFrame(bytes, start);
  if (!frame) return null;
  const xingFrames = readXingFrames(bytes, start, frame);
  if (xingFrames) return Math.round(((xingFrames * frame.samples) / frame.sampleRate) * 1000) / 1000;
  if (!(sizeBytes > start)) return null;
  return Math.round((((sizeBytes - start) * 8) / frame.bitrate) * 1000) / 1000;
}

export function probeWavDurationSeconds(bytes: Uint8Array, sizeBytes: number): number | null {
  if (bytes.length < 44 || ascii(bytes, 0, 4) !== "RIFF" || ascii(bytes, 8, 12) !== "WAVE") return null;
  let offset = 12;
  let byteRate = 0;
  let dataBytes = 0;
  while (offset + 8 <= bytes.length) {
    const id = ascii(bytes, offset, offset + 4);
    const size = u32le(bytes, offset + 4);
    if (id === "fmt " && offset + 16 <= bytes.length) byteRate = u32le(bytes, offset + 16);
    if (id === "data") dataBytes = size;
    offset += 8 + size + (size % 2);
  }
  if (!(byteRate > 0)) return null;
  const payload = dataBytes > 0 ? dataBytes : Math.max(0, sizeBytes - 44);
  return Math.round((payload / byteRate) * 1000) / 1000;
}

export function probeMediaDurationSeconds(bytes: Uint8Array, contentType: string, sizeBytes: number): number | null {
  if (contentType === "audio/mpeg") return probeMp3DurationSeconds(bytes, sizeBytes);
  if (contentType === "audio/wav") return probeWavDurationSeconds(bytes, sizeBytes);
  if (contentType === "audio/mp4" || contentType === "video/mp4") {
    const mp4 = inspectMp4Header(bytes);
    return mp4?.durationSeconds ?? null;
  }
  return null;
}
