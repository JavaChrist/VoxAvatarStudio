import type { TimelineV2 } from "../projects/timeline.ts";

const videoA = { kind: "ref" as const, projectId: "proj1abcdefghijklmn", storagePath: "projects/proj1abcdefghijklmn/avatar-9x16.mp4" };
const videoB = { kind: "ref" as const, projectId: "proj1abcdefghijklmn", storagePath: "projects/proj1abcdefghijklmn/renders/webmwebmwebmwebm.webm" };
const image = { kind: "ref" as const, projectId: "proj1abcdefghijklmn", storagePath: "projects/proj1abcdefghijklmn/insert-0.png" };
const audio = { kind: "ref" as const, projectId: "proj1abcdefghijklmn", storagePath: "projects/proj1abcdefghijklmn/voice.mp3" };

export const demoDrafts: Record<"classic" | "promo" | "audio" | "slides", TimelineV2> = {
  classic: {
    version: 2,
    fps: 30,
    compositionFormat: "16:9",
    showCaptions: true,
    soundtrack: { musicId: "m0", volume: 15 },
    items: [
      { id: "v1", track: "video", type: "video", start: 0, durationSeconds: 8, volume: 100, media: videoA },
      { id: "v2", track: "video", type: "video", start: 8, durationSeconds: 6, volume: 100, media: videoB },
      {
        id: "ttl",
        track: "overlay",
        type: "title",
        start: 1,
        durationSeconds: 3,
        volume: 100,
        title: "Titre de démo",
        titleStyle: { fontSize: 40, color: "#ffffff", align: "center", position: "top" },
      },
    ],
  },
  promo: {
    version: 2,
    fps: 30,
    compositionFormat: "9:16",
    showCaptions: true,
    items: [
      { id: "chris", track: "video", type: "video", start: 0, durationSeconds: 12, volume: 100, media: videoB },
      { id: "bg1", track: "background", type: "background", start: 0, durationSeconds: 4, volume: 100, backgroundId: "b0", transition: { type: "cut" } },
      { id: "bg2", track: "background", type: "background", start: 4, durationSeconds: 4, volume: 100, backgroundId: "b1", transition: { type: "fade", durationSeconds: 0.4 } },
      { id: "bg3", track: "background", type: "background", start: 8, durationSeconds: 4, volume: 100, solidColor: "#142033" },
      { id: "img", track: "image", type: "image", start: 2, durationSeconds: 3, volume: 100, media: image },
      { id: "ttl", track: "overlay", type: "title", start: 0, durationSeconds: 3, volume: 100, title: "Promo", titleStyle: { fontSize: 36, color: "#ff7a1a", align: "center", position: "top" } },
      { id: "sig", track: "overlay", type: "signature", start: 9, durationSeconds: 4, volume: 100, signatureId: "s0" },
    ],
  },
  audio: {
    version: 2,
    fps: 30,
    compositionFormat: "1:1",
    showCaptions: true,
    items: [
      {
        id: "dlg",
        track: "audio",
        type: "audio",
        start: 1,
        durationSeconds: 8,
        volume: 100,
        media: audio,
        waveform: true,
        speakers: [{ id: "client", name: "Client", color: "#ff7a1a" }],
        cues: [{ start: 0.2, end: 2.5, text: "Voici la démo du logiciel.", speakerId: "client" }],
      },
      { id: "photo", track: "image", type: "image", start: 0, durationSeconds: 10, volume: 100, media: image },
    ],
  },
  slides: {
    version: 2,
    fps: 30,
    compositionFormat: "16:9",
    showCaptions: false,
    items: [
      { id: "s1", track: "image", type: "image", start: 0, durationSeconds: 4, volume: 100, media: image },
      { id: "s2", track: "image", type: "image", start: 3, durationSeconds: 4, volume: 100, media: image },
      { id: "s3", track: "image", type: "image", start: 6, durationSeconds: 4, volume: 100, media: image },
      { id: "mus", track: "music", type: "music", start: 0, durationSeconds: 10, volume: 20, musicId: "m1" },
    ],
  },
};
