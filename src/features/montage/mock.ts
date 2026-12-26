import type { MediaLibraryItem, MediaLibraryResponse } from "../projects/media.ts";
import { DEFAULT_APPEARANCE, outfitPose } from "../projects/appearance.ts";
import type { Project } from "../projects/schema.ts";

const topics = [
  "RideCloud présentation",
  "JavaChrist site vitrine",
  "Inès démonstration",
  "Atelier montage mer",
  "Campagne montagne",
  "Capsule campagne",
  "Tutoriel signature",
  "Voix off archive",
  "Lancement boutique : pourquoi vos clients abandonnent leur panier et comment les faire revenir",
  "Webinaire clients",
  "Portrait Chris 01",
  "Portrait Chris 02",
];

function media(projectId: string, file: string): MediaLibraryItem["media"] {
  return { kind: "ref", projectId, storagePath: `projects/${projectId}/${file}` };
}

export function mockMontageLibrary(): MediaLibraryResponse {
  const items: MediaLibraryItem[] = [];
  topics.forEach((topic, index) => {
    const id = `proj${index + 1}abcdefghijklmn`;
    const avatarInfo = {
      character: "Chris",
      thumbnail: outfitPose(DEFAULT_APPEARANCE)?.thumbnail,
      createdAt: `2026-12-${String(20 - index).padStart(2, "0")}T10:00:00.000Z`,
      archived: topic === "Voix off archive",
    };
    items.push({
      id: `avatar:${id}:9:16`,
      category: "avatar",
      label: `Chris 9:16 · ${topic}`,
      clipTypes: ["video"],
      presence: "declared",
      referenceStability: "replaceable",
      timelineRoles: [],
      versionable: true,
      sourceProjectId: id,
      sourceProjectTopic: topic,
      durationSeconds: 8 + index,
      ...avatarInfo,
      bakedCaptions: true,
      media: media(id, "avatar-9x16.mp4"),
    });
    items.push({
      id: `avatar:${id}:1:1`,
      category: "avatar",
      label: `Chris 1:1 · ${topic}`,
      clipTypes: ["video"],
      presence: "declared",
      referenceStability: "replaceable",
      timelineRoles: [],
      versionable: true,
      sourceProjectId: id,
      sourceProjectTopic: topic,
      durationSeconds: 7,
      ...avatarInfo,
      media: media(id, "avatar-1x1.mp4"),
    });
    items.push({
      id: `voice:${id}`,
      category: "voice",
      label: `Voix · ${topic}`,
      clipTypes: ["audio"],
      presence: "declared",
      referenceStability: "replaceable",
      timelineRoles: [],
      versionable: true,
      sourceProjectId: id,
      sourceProjectTopic: topic,
      durationSeconds: 12,
      captionCues:
        index === 0
          ? [{ start: 0, end: 2.4, text: "Voici la démo du logiciel." }]
          : undefined,
      media: media(id, "voice.mp3"),
    });
    items.push({
      id: `insert:${id}:0`,
      category: "insert",
      label: `Image scène 1 · ${topic}`,
      clipTypes: ["image"],
      presence: "declared",
      referenceStability: "distinct_path",
      timelineRoles: [],
      versionable: false,
      sourceProjectId: id,
      sourceProjectTopic: topic,
      media: media(id, "insert-0.png"),
    });
    items.push({
      id: `render:${id}:mp4`,
      category: "render",
      label: `Rendu 9:16 · ${topic}`,
      clipTypes: ["video"],
      presence: "declared",
      referenceStability: "distinct_path",
      timelineRoles: [],
      versionable: false,
      sourceProjectId: id,
      sourceProjectTopic: topic,
      durationSeconds: 14,
      bakedCaptions: true,
      media: media(id, "renders/abcabcabcabcabc.mp4"),
    });
    items.push({
      id: `render:${id}:webm`,
      category: "render",
      label: `Rendu 9:16 · ${topic}`,
      clipTypes: ["video"],
      presence: "declared",
      referenceStability: "distinct_path",
      timelineRoles: [],
      versionable: false,
      sourceProjectId: id,
      sourceProjectTopic: topic,
      durationSeconds: 14,
      media: media(id, "renders/webmwebmwebmwebm.webm"),
    });
  });
  for (let index = 0; index < 24; index += 1) {
    items.push({
      id: `music:m${index}`,
      category: "music",
      label: ["Piano doux", "Guitare calme", "Bed urbain", "Nappe mer"][index % 4] + ` ${index + 1}`,
      clipTypes: [],
      presence: "declared",
      referenceStability: "distinct_path",
      timelineRoles: ["soundtrack"],
      versionable: false,
      durationSeconds: 24 + (index % 8),
    });
  }
  for (let index = 0; index < 18; index += 1) {
    items.push({
      id: `background:b${index}`,
      category: "background",
      label: ["Mer", "Montagne", "Campagne", "Studio"][index % 4] + ` ${index + 1}`,
      clipTypes: [],
      presence: "declared",
      referenceStability: "distinct_path",
      timelineRoles: ["sequence_background"],
      versionable: false,
    });
  }
  for (let index = 0; index < 8; index += 1) {
    const javachrist = index === 0;
    items.push({
      id: `signature:s${index}`,
      category: "signature",
      label: javachrist ? "JavaChrist" : `Signature ${index + 1}`,
      clipTypes: ["signature"],
      presence: "declared",
      referenceStability: "distinct_path",
      timelineRoles: ["signature"],
      versionable: false,
      signatureId: `s${index}`,
      signatureContent: javachrist
        ? {
            displayName: "JavaChrist",
            tagline: "Sites et applications sur mesure",
            website: "javachrist.fr",
            handle: "@javachrist",
            qrUrl: "https://javachrist.fr",
          }
        : {
            displayName: `Signature ${index + 1}`,
            tagline: "",
            website: "",
            handle: "",
            qrUrl: "",
          },
    });
  }
  items.push(
    {
      id: "import:local:video",
      category: "import",
      label: "Démo application.mp4",
      clipTypes: ["video"],
      presence: "declared",
      referenceStability: "distinct_path",
      timelineRoles: [],
      versionable: false,
      durationSeconds: 12,
      media: media("proj1abcdefghijklmn", "imports/demo.mp4"),
    },
    {
      id: "import:local:image",
      category: "import",
      label: "Capture écran.png",
      clipTypes: ["image"],
      presence: "declared",
      referenceStability: "distinct_path",
      timelineRoles: [],
      versionable: false,
      media: media("proj1abcdefghijklmn", "imports/screen.png"),
    },
    {
      id: "import:local:audio",
      category: "import",
      label: "Dialogue.mp3",
      clipTypes: ["audio"],
      presence: "declared",
      referenceStability: "distinct_path",
      timelineRoles: [],
      versionable: false,
      durationSeconds: 10,
      media: media("proj1abcdefghijklmn", "imports/dialogue.mp3"),
    },
  );
  return { presence: "declared", truncated: items.length > 200, items: items.slice(0, 200) };
}

export function mockMontageProject(): Project {
  const library = mockMontageLibrary();
  const current = library.items.find((item) => item.category === "avatar" && item.sourceProjectTopic === "RideCloud présentation");
  const second = library.items.find((item) => item.category === "render" && item.transparent);
  return {
    id: current?.sourceProjectId ?? "proj1abcdefghijklmn",
    topic: "RideCloud présentation",
    notes: "",
    tone: "pedagogique",
    formats: ["9:16"],
    duration: "15-30",
    status: "draft",
    script: null,
    voice: null,
    avatars: {},
    partnerAvatars: {},
    renders: {},
    transparentRenders: {},
    renderLibrary: [],
    showTitle: true,
    showCaptions: true,
    signatureOverride: null,
    inserts: {},
    imports: {},
    appearance: null,
    partner: null,
    animationPrompt: "",
    kind: "montage",
    timeline: {
      status: "valid",
      timeline: {
        version: 1,
        fps: 30,
        compositionFormat: "16:9",
        showCaptions: true,
        soundtrack: { musicId: "m0", volume: 15 },
        clips: [
          {
            id: "c1",
            type: "video",
            durationSeconds: 8,
            volume: 100,
            media: current?.media ?? { kind: "ref", projectId: "p", storagePath: "projects/p/a.mp4" },
          },
          {
            id: "c2",
            type: "video",
            durationSeconds: 6,
            volume: 100,
            media: second?.media ?? { kind: "ref", projectId: "p", storagePath: "projects/p/b.webm" },
          },
          { id: "c3", type: "title", durationSeconds: 3, volume: 100, title: "RideCloud" },
          { id: "c4", type: "signature", durationSeconds: 3, volume: 100, signatureId: "s0" },
        ],
        backgroundTrack: [
          { id: "bg1", backgroundId: "b0", start: 0, durationSeconds: 5, transition: { type: "cut" } },
          { id: "bg2", backgroundId: "b1", start: 5, durationSeconds: 6, transition: { type: "fade", durationSeconds: 0.5 } },
        ],
      },
    },
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-08T00:00:00.000Z",
    folderId: null,
    favorite: false,
    archivedAt: null,
  };
}
