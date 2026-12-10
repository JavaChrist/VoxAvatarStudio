/** Inspection locale des médias (MCP inspect_media). Aucun fournisseur payant. */

export const MCP_INSPECT_URL_TTL_SECONDS = 15 * 60;
export const MCP_INSPECT_IMAGE_INLINE_MAX_BYTES = 48 * 1024;
export const MCP_INSPECT_PROBE_BYTES = 1024 * 1024;

export const MCP_INSPECT_PLAYBACK = {
  signedUrlReturned: true,
  chatgptInlinePlaybackVerified: false,
  chatgptAudioListenVerified: false,
  chatgptFullVideoWatchVerified: false,
  note: "L'URL signée est fournie. L'écoute audio et le visionnage intégral dans ChatGPT ne sont pas revendiqués tant qu'ils n'ont pas été testés depuis ChatGPT.",
} as const;

export type InspectImageInfo = {
  width: number;
  height: number;
  format: "png" | "jpeg" | "webp";
};

export type InspectMp4Info = {
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
  hasAudio: boolean;
  hasVideo: boolean;
};

export type TimedLine = { start: number; end: number; text: string };

function u32(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] ?? 0) << 24) | ((bytes[offset + 1] ?? 0) << 16) | ((bytes[offset + 2] ?? 0) << 8) | (bytes[offset + 3] ?? 0);
}

function u16(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0);
}

function fourcc(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(bytes[offset] ?? 0, bytes[offset + 1] ?? 0, bytes[offset + 2] ?? 0, bytes[offset + 3] ?? 0);
}

export function inspectImageHeader(bytes: Uint8Array): InspectImageInfo | null {
  if (
    bytes.length >= 24 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return { width: u32(bytes, 16), height: u32(bytes, 20), format: "png" };
  }
  if (bytes.length >= 12 && fourcc(bytes, 0) === "RIFF" && fourcc(bytes, 8) === "WEBP") {
    const kind = fourcc(bytes, 12);
    if (kind === "VP8X" && bytes.length >= 30) {
      const width = 1 + (bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16));
      const height = 1 + (bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16));
      return { width, height, format: "webp" };
    }
    if (kind === "VP8 " && bytes.length >= 30) {
      return { width: bytes[26]! | ((bytes[27]! & 0x3f) << 8), height: bytes[28]! | ((bytes[29]! & 0x3f) << 8), format: "webp" };
    }
    return { width: 0, height: 0, format: "webp" };
  }
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) {
      i += 1;
      continue;
    }
    const marker = bytes[i + 1] ?? 0;
    if (marker === 0xd8 || marker === 0xd9) {
      i += 2;
      continue;
    }
    const size = u16(bytes, i + 2);
    if (size < 2) break;
    if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) || (marker >= 0xc9 && marker <= 0xcb)) {
      return { width: u16(bytes, i + 7), height: u16(bytes, i + 5), format: "jpeg" };
    }
    i += 2 + size;
  }
  return null;
}

function walkBoxes(bytes: Uint8Array, from: number, to: number, visit: (type: string, start: number, end: number) => void) {
  let offset = from;
  while (offset + 8 <= to) {
    let size = u32(bytes, offset);
    const type = fourcc(bytes, offset + 4);
    let header = 8;
    if (size === 1) {
      if (offset + 16 > to) break;
      const high = u32(bytes, offset + 8);
      const low = u32(bytes, offset + 12);
      if (high !== 0) break;
      size = low;
      header = 16;
    } else if (size === 0) {
      size = to - offset;
    }
    if (size < header || offset + size > to) break;
    visit(type, offset + header, offset + size);
    offset += size;
  }
}

export function inspectMp4Header(bytes: Uint8Array): InspectMp4Info | null {
  if (bytes.length < 16) return null;
  let sawFtyp = false;
  walkBoxes(bytes, 0, bytes.length, (type) => {
    if (type === "ftyp") sawFtyp = true;
  });
  if (!sawFtyp && fourcc(bytes, 4) !== "ftyp") return null;
  let durationSeconds: number | null = null;
  let width: number | null = null;
  let height: number | null = null;
  let hasAudio = false;
  let hasVideo = false;
  walkBoxes(bytes, 0, bytes.length, (type, start, end) => {
    if (type !== "moov") return;
    walkBoxes(bytes, start, end, (moovType, moovStart, moovEnd) => {
      if (moovType === "mvhd" && moovEnd - moovStart >= 20) {
        const version = bytes[moovStart] ?? 0;
        if (version === 0) {
          const timescale = u32(bytes, moovStart + 12);
          const duration = u32(bytes, moovStart + 16);
          if (timescale > 0) durationSeconds = Math.round((duration / timescale) * 1000) / 1000;
        } else if (version === 1 && moovEnd - moovStart >= 32) {
          const timescale = u32(bytes, moovStart + 20);
          const duration = u32(bytes, moovStart + 28);
          if (timescale > 0) durationSeconds = Math.round((duration / timescale) * 1000) / 1000;
        }
      }
      if (moovType !== "trak") return;
      walkBoxes(bytes, moovStart, moovEnd, (trakType, trakStart, trakEnd) => {
        if (trakType === "tkhd" && trakEnd - trakStart >= 84) {
          const version = bytes[trakStart] ?? 0;
          const dimAt = version === 1 ? 88 : 76;
          if (trakStart + dimAt + 8 <= trakEnd) {
            const w = u32(bytes, trakStart + dimAt) >> 16;
            const h = u32(bytes, trakStart + dimAt + 4) >> 16;
            if (w > 0 && h > 0) {
              width = w;
              height = h;
            }
          }
        }
        if (trakType !== "mdia") return;
        walkBoxes(bytes, trakStart, trakEnd, (mdiaType, mdiaStart) => {
          if (mdiaType === "hdlr" && mdiaStart + 16 <= trakEnd) {
            const handler = fourcc(bytes, mdiaStart + 8);
            if (handler === "soun") hasAudio = true;
            if (handler === "vide") hasVideo = true;
          }
        });
      });
    });
  });
  return { durationSeconds, width, height, hasAudio, hasVideo };
}

export function contactSheetUnavailable(durationSeconds: number | null): {
  available: false;
  reason: "ffmpeg_absent_mcp_runtime";
  suggestedSampleTimesSeconds: number[];
  note: string;
} {
  return {
    available: false,
    reason: "ffmpeg_absent_mcp_runtime",
    suggestedSampleTimesSeconds: sampleContactSheetTimes(durationSeconds),
    note: "FFmpeg n'est présent que dans le job GitHub Actions de rendu, pas dans la fonction MCP Vercel. Aucune planche d'images n'est extraite ici.",
  };
}

export function sampleContactSheetTimes(durationSeconds: number | null, min = 6, max = 9): number[] {
  if (!durationSeconds || !(durationSeconds > 0)) return [];
  const count = durationSeconds >= 30 ? max : durationSeconds >= 12 ? 7 : min;
  return Array.from({ length: count }, (_, i) => Math.round(((durationSeconds * (i + 0.5)) / count) * 1000) / 1000);
}

export function transcriptFromAlignment(
  alignment: {
    characters: string[];
    character_start_times_seconds: number[];
    character_end_times_seconds: number[];
  },
  maxWords = 200,
): TimedLine[] {
  const lines: TimedLine[] = [];
  let word = "";
  let start = 0;
  let end = 0;
  const flush = () => {
    const text = word.trim();
    if (text) lines.push({ start, end, text });
    word = "";
  };
  for (let i = 0; i < alignment.characters.length; i += 1) {
    const ch = alignment.characters[i] ?? "";
    const s = alignment.character_start_times_seconds[i] ?? 0;
    const e = alignment.character_end_times_seconds[i] ?? s;
    if (!ch.trim()) {
      flush();
      continue;
    }
    if (!word) start = s;
    word += ch;
    end = e;
    if (lines.length >= maxWords) break;
  }
  flush();
  return lines.slice(0, maxWords);
}

export function transcriptFromScenes(
  scenes: { spokenText: string }[],
  timings: { start: number; end: number }[],
): (TimedLine & { scene: number })[] {
  return scenes.map((scene, index) => ({
    scene: index,
    start: timings[index]?.start ?? 0,
    end: timings[index]?.end ?? 0,
    text: scene.spokenText,
  }));
}
