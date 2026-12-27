// Montage d'une vidéo courte : fond, Chris détouré, voix, titre d'ouverture, sous-titres mot à mot
// et, si une signature est choisie, carte de fin de SIGNATURE_SECONDS après la voix. Musique de fond en option.
// Images insérées en option : une carte flottante en haut pendant toute sa scène ; Chris rétrécit vers le bas pour lui laisser la place.
// Plans en option, par scène, avec coupes franches : Chris seul, gros plan sur Chris, carte d'image ou image en plein écran.
import { createTikTokStyleCaptions, type Caption } from "@remotion/captions";
import { Audio } from "@remotion/media";
import { useMemo, type ReactNode } from "react";
import {
  AbsoluteFill,
  Easing,
  Freeze,
  Img,
  Sequence,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
  type CalculateMetadataFunction,
} from "remotion";
import { alignmentToCaptions, type Alignment } from "./captions";
import { duoBoxStyle, duoBoxes, duoCloseUp, duoSpan, type DuoBox, type DuoLayer } from "./duo";
import { END_CARD_LAYOUTS, EndCard, SIGNATURE_SECONDS, type EndCardSignature } from "./EndCard";
import { FONT_FAMILY } from "./fonts";
import { Avatar, Background, COLORS, CAPTION_BOTTOM, CAPTION_PAGE_MS, CaptionPage, resolveSrc } from "./layers";

export type { DuoClip, DuoLayer } from "./duo";

export const FPS = 30;

/** Mêmes formats que l'app ; la vidéo de Chris a déjà le bon ratio (fal suit l'image de référence). */
export const FORMATS = {
  // insertTop et insertHeight : zone de la carte d'image, en fraction de la hauteur. Elle s'arrête au-dessus de la tête
  // de Chris une fois rétréci (sommet à 1 - avatarHeight × AVATAR_INSERT_SCALE), pour que son visage reste visible.
  "9:16": { width: 1080, height: 1920, avatarHeight: 0.86, captionTop: 0.64, titleSize: 68, captionSize: 76, insertTop: 0.06, insertHeight: 0.38 },
  "4:5": { width: 1080, height: 1350, avatarHeight: 0.84, captionTop: 0.66, titleSize: 58, captionSize: 64, insertTop: 0.05, insertHeight: 0.4 },
  "1:1": { width: 1080, height: 1080, avatarHeight: 0.82, captionTop: 0.7, titleSize: 52, captionSize: 58, insertTop: 0.05, insertHeight: 0.41 },
  "16:9": { width: 1920, height: 1080, avatarHeight: 1, captionTop: 0.78, titleSize: 56, captionSize: 48, insertTop: 0.06, insertHeight: 0.42 },
} as const;
export type Format = keyof typeof FORMATS;

/**
 * Pose du personnage (POSES dans src/features/projects/appearance.ts).
 * debout et assis sur une chaise : même cadrage, il rétrécit pendant les cartes.
 * au bureau : la vidéo remplit l'image, taille fixe.
 */
export type Pose = "standing" | "seated" | "desk";

/**
 * Personnage au bureau : la vidéo remplit toute l'image (bureau en bas, d'un bord à l'autre) et le haut reste vide,
 * la tête commençant à head_top de la table DESK de scripts/prepare_outfits.py.
 * La carte occupe ce vide, les sous-titres le bureau.
 */
const DESK_LAYOUTS: Record<Format, { avatarHeight: number; captionTop: number; insertTop: number; insertHeight: number }> = {
  "9:16": { avatarHeight: 1, captionTop: 0.85, insertTop: 0.06, insertHeight: 0.31 },
  "4:5": { avatarHeight: 1, captionTop: 0.89, insertTop: 0.05, insertHeight: 0.26 },
  "1:1": { avatarHeight: 1, captionTop: 0.88, insertTop: 0.04, insertHeight: 0.2 },
  "16:9": { avatarHeight: 1, captionTop: 0.82, insertTop: 0.05, insertHeight: 0.28 },
};

/** Gros plan sur Chris : le fond et Chris sont agrandis ensemble, puis zooment lentement. */
const CLOSE_UP_SCALE = 1.4;
/**
 * Personnage en pied, debout ou sur une chaise : sa tête est plus petite, l'agrandissement est plus fort pour le même
 * gros plan. Rapports mesurés entre les images de référence en pied et les anciennes, cadrées à mi-cuisses (9:16),
 * aux hanches (4:5) et à la taille (1:1).
 */
const FULL_BODY_CLOSE_UP_SCALE: Record<Format, number> = { "9:16": 1.7, "4:5": 2, "1:1": 2.2, "16:9": 1.55 };
const CLOSE_UP_ZOOM = 0.04;
/** Sommet de la tête sur les images de référence debout et assis sur une chaise, en fraction de leur hauteur. */
const STANDING_HEAD_TOP = 0.072;
const DESK_HEAD_TOP: Record<Format, number> = { "9:16": 0.4, "4:5": 0.34, "1:1": 0.26, "16:9": 0.22 };
/** Hauteur où le gros plan place le sommet de la tête : sous le titre d'ouverture. */
const CLOSE_UP_HEAD_TOP: Record<Format, number> = { "9:16": 0.18, "4:5": 0.19, "1:1": 0.21, "16:9": 0.16 };

/** Image en plein écran : au-delà de cette part rognée, elle est montrée entière sur une copie floue d'elle-même. */
const FULL_IMAGE_MAX_CROP = 0.1;
const FULL_IMAGE_ZOOM = 0.05;
/** Image entière : largeur maximale, et haut de sa zone (plus bas sous le titre d'ouverture). */
const FULL_IMAGE_WIDTH = 0.92;
const FULL_IMAGE_TOP = 0.06;
const FULL_IMAGE_TOP_UNDER_TITLE = 0.2;

const CAPTION_TWO_LINES = 2.64;

/** Durée d'affichage du titre d'ouverture. */
const TITLE_SECONDS = 3;
/** Fondu d'entrée et de sortie de la musique, et montée du volume sur la signature. */
const MUSIC_FADE_IN_FRAMES = FPS;
const MUSIC_FADE_OUT_FRAMES = Math.round(1.5 * FPS);
const MUSIC_RISE_FRAMES = Math.round(0.6 * FPS);
/** Sur la signature, la musique monte à trois fois son niveau sous la voix, sans dépasser le volume d'origine. */
const MUSIC_END_CARD_BOOST = 3;

/** Carte d'image : largeur maximale, entrée et sortie, zoom lent sur toute la scène. */
const INSERT_WIDTH = 0.8;
const INSERT_ANIM_FRAMES = Math.round(0.3 * FPS);
const INSERT_ZOOM = 0.03;
/** En dessous, la carte n'aurait pas le temps d'être lue : elle n'est pas montée. */
const INSERT_MIN_FRAMES = Math.round(0.8 * FPS);
/** Taille de Chris pendant une carte, ancré en bas, et durée du passage d'une taille à l'autre. */
const AVATAR_INSERT_SCALE = 0.62;
const AVATAR_RESIZE_FRAMES = Math.round(0.45 * FPS);

type Window = { from: number; until: number };

/**
 * Plages où Chris est réduit. Deux cartes trop proches pour que Chris ait le temps de regrandir
 * sont fusionnées : il reste petit entre les deux au lieu de faire un aller-retour.
 */
function shrinkWindows(cards: Window[]): Window[] {
  const merged: Window[] = [];
  for (const card of [...cards].sort((a, b) => a.from - b.from)) {
    const last = merged.at(-1);
    if (last && card.from - AVATAR_RESIZE_FRAMES <= last.until + AVATAR_RESIZE_FRAMES) last.until = Math.max(last.until, card.until);
    else merged.push({ ...card });
  }
  return merged;
}

/** Chris rétrécit juste avant l'entrée de la carte et regrandit juste après sa sortie. */
function avatarScale(frame: number, windows: Window[]): number {
  let scale = 1;
  for (const { from, until } of windows) {
    const value = interpolate(
      frame,
      [from - AVATAR_RESIZE_FRAMES, from, until, until + AVATAR_RESIZE_FRAMES],
      [1, AVATAR_INSERT_SCALE, AVATAR_INSERT_SCALE, 1],
      { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.inOut(Easing.cubic) },
    );
    scale = Math.min(scale, value);
  }
  return scale;
}

const windowAt = <T extends Window>(frame: number, windows: readonly T[]) =>
  windows.find(({ from, until }) => frame >= from && frame < until);

/** Point fixe de l'agrandissement (fraction de la hauteur) qui amène le sommet de la tête à CLOSE_UP_HEAD_TOP. */
function closeUpOrigin(format: Format, pose: Pose, avatarHeight: number, scale: number): number {
  const head = pose === "desk" ? DESK_HEAD_TOP[format] : 1 - avatarHeight * (1 - STANDING_HEAD_TOP);
  return (scale * head - CLOSE_UP_HEAD_TOP[format]) / (scale - 1);
}

/**
 * Fenêtre de gros plan : elle porte son cadrage, car en duo il change de personnage d'une scène à l'autre.
 * D'une fenêtre à la suivante, le cadrage change d'un coup : coupe franche, pas de mouvement de caméra.
 */
type CloseUpWindow = Window & { scale: number; originX: number; originY: number };

/** Décor et personnages : cadrage normal, ou agrandi pendant les gros plans. */
function Stage({ closeUps, children }: { closeUps: CloseUpWindow[]; children: ReactNode }) {
  const frame = useCurrentFrame();
  const closeUp = windowAt(frame, closeUps);
  if (!closeUp) return <AbsoluteFill>{children}</AbsoluteFill>;
  const zoom = interpolate(frame, [closeUp.from, closeUp.until], [1, 1 + CLOSE_UP_ZOOM]);
  return (
    <AbsoluteFill
      style={{
        transform: `scale(${closeUp.scale * zoom})`,
        transformOrigin: `${closeUp.originX * 100}% ${closeUp.originY * 100}%`,
      }}
    >
      {children}
    </AbsoluteFill>
  );
}

export type ShortProps = {
  format: Format;
  title: string;
  /** Vidéo de Chris détourée (WebM VP9 avec alpha), chemin dans public/ ou URL. Absente en duo. */
  avatar?: string | null;
  /**
   * Duo : un calque par personnage, le principal d'abord, avec ses répliques détourées.
   * Posé côte à côte par duoBoxes ; celui qui écoute reste figé sur sa dernière image.
   */
  duo?: DuoLayer[] | null;
  /**
   * Largeur de l'image d'un personnage quand sa hauteur vaut 1, en fractions de la largeur de la
   * composition. Absente ou 1 : les clips ont le format de la composition. 0,316 : clips 9:16 dans un
   * cadre 16:9, ou les deux personnages restent entiers meme en gros plan.
   */
  duoWidthRatio?: number;
  /** Voix ElevenLabs (MP3). */
  audio: string;
  /**
   * Secondes voix posées par-dessus la voix principale : une réplique dite par les deux personnages à la fois
   * a un MP3 de plus, joué au début de sa scène (start en secondes). Absentes : personne ne parle à deux voix.
   */
  voices?: { src: string; start: number }[];
  /** Alignement ElevenLabs (JSON), d'où viennent les sous-titres. */
  alignment: string;
  durationSeconds: number;
  /** Image de fond (PNG, JPEG ou WebP), chemin dans public/ ou URL ; absente ou null : dégradé, ou couleur unie si solidColor est posé. */
  background?: string | null;
  /** Couleur unie `#rrggbb`. Absente : dégradé quand il n'y a pas d'image. */
  solidColor?: string | null;
  /** Fond transparent : la vidéo ne porte que les personnages et la voix, sans fond ni habillage. */
  transparent?: boolean;
  /** Musique de fond jouée en boucle ; volume sous la voix entre 0 et 1. Absente ou null : pas de musique. */
  music?: { src: string; volume: number } | null;
  /** Pose de la vidéo de Chris ; absente : debout. */
  pose?: Pose;
  /** "full" : Chris debout en pied sur la vidéo ; absent ou null : cadrage d'origine. */
  framing?: "full" | null;
  /** Images des scènes, avec le minutage de la scène dans la voix (secondes). Dimensions remplies par calculateMetadata. */
  inserts?: ShortInsert[];
  /** Plans choisis ; une scène absente garde le cadrage automatique (carte si elle a une image). */
  shots?: ShortShot[];
  /** Carte de fin ; absente ou null : la vidéo s'arrête avec la voix. */
  signature?: EndCardSignature | null;
  /** Absent ou vrai : le titre d'ouverture est incrusté. */
  showTitle?: boolean;
  /** Absent ou vrai : les sous-titres sont incrustés. */
  showCaptions?: boolean;
  /** Rempli par calculateMetadata. */
  captions?: Caption[];
};

export type ShortInsert = { scene?: number; src: string; start: number; end: number; width?: number; height?: number };

/**
 * Mêmes plans que l'app ; start et end (secondes) couvrent la scène jusqu'au début de la suivante.
 * En duo, speaker dit sur qui porte le plan ; absent, c'est le personnage principal.
 */
export type ShortShot = {
  scene: number;
  shot: "chris" | "chris_close" | "chris_image" | "image_close";
  start: number;
  end: number;
  speaker?: "main" | "partner";
};

const resolve = resolveSrc;

/** Durée de la voix en images : l'avatar, l'audio et les sous-titres s'arrêtent là. */
const voiceFrames = (durationSeconds: number) => Math.max(1, Math.ceil(durationSeconds * FPS));

export const calculateShortMetadata: CalculateMetadataFunction<ShortProps> = async ({ props, abortSignal }) => {
  const response = await fetch(resolve(props.alignment), { signal: abortSignal });
  if (!response.ok) throw new Error(`Alignement introuvable (${response.status})`);
  const alignment = (await response.json()) as Alignment;
  const { width, height } = FORMATS[props.format];
  // Taille réelle de chaque image : la carte épouse ses proportions, coins arrondis compris.
  const inserts = await Promise.all((props.inserts ?? []).map(async (insert) => ({ ...insert, ...(await imageSize(resolve(insert.src))) })));
  return {
    width,
    height,
    fps: FPS,
    durationInFrames: voiceFrames(props.durationSeconds) + (props.signature ? SIGNATURE_SECONDS * FPS : 0),
    props: { ...props, inserts, captions: alignmentToCaptions(alignment) },
  };
};

function imageSize(src: string): Promise<{ width: number; height: number }> {
  return new Promise((done, fail) => {
    const image = new Image();
    image.onload = () => done({ width: image.naturalWidth, height: image.naturalHeight });
    image.onerror = () => fail(new Error("Image insérée illisible"));
    image.src = src;
  });
}

/**
 * Volume de la musique à une image donnée : fondu d'entrée, niveau discret sous la voix,
 * montée sur la signature de fin, puis fondu de sortie sur les dernières images.
 */
function musicVolume(frame: number, base: number, voiceEnd: number, total: number): number {
  const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;
  const level =
    total > voiceEnd
      ? interpolate(frame, [voiceEnd, voiceEnd + MUSIC_RISE_FRAMES], [base, Math.min(1, base * MUSIC_END_CARD_BOOST)], clamp)
      : base;
  const fadeIn = interpolate(frame, [0, MUSIC_FADE_IN_FRAMES], [0, 1], clamp);
  const fadeOut = interpolate(frame, [total - MUSIC_FADE_OUT_FRAMES, total], [1, 0], clamp);
  return level * Math.min(fadeIn, fadeOut);
}

/**
 * Carte flottante d'une image de scène, centrée dans la zone au-dessus des sous-titres.
 * Entrée : fondu, léger agrandissement et montée ; sortie inverse ; zoom lent de l'image pendant la scène.
 */
function InsertCard({ src, width, height, box }: { src: string; width: number; height: number; box: { top: number; width: number; height: number } }) {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const anim = Math.max(1, Math.min(INSERT_ANIM_FRAMES, Math.floor(durationInFrames / 3)));
  const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;
  const enter = interpolate(frame, [0, anim], [0, 1], { ...clamp, easing: Easing.out(Easing.cubic) });
  const exit = interpolate(frame, [durationInFrames - anim, durationInFrames], [1, 0], { ...clamp, easing: Easing.in(Easing.cubic) });
  const shown = Math.min(enter, exit);
  const zoom = interpolate(frame, [0, durationInFrames], [1, 1 + INSERT_ZOOM], clamp);
  const scale = Math.min(box.width / width, box.height / height);
  return (
    <AbsoluteFill style={{ top: box.top, height: box.height, bottom: "auto", alignItems: "center", justifyContent: "center" }}>
      <div
        style={{
          width: Math.round(width * scale),
          height: Math.round(height * scale),
          borderRadius: 28,
          overflow: "hidden",
          opacity: shown,
          transform: `translateY(${(1 - shown) * 28}px) scale(${interpolate(shown, [0, 1], [0.92, 1])})`,
          boxShadow: "0 24px 64px rgba(0,0,0,0.55), 0 0 0 2px rgba(255,255,255,0.08)",
          backgroundColor: COLORS.black,
        }}
      >
        <Img src={src} style={{ width: "100%", height: "100%", objectFit: "cover", transform: `scale(${zoom})` }} />
      </div>
    </AbsoluteFill>
  );
}

/**
 * Image d'une scène en grand, à la place de Chris. Si ses proportions sont proches de celles de la vidéo, elle remplit
 * l'écran ; sinon elle est montrée entière au-dessus des sous-titres, sur une copie floue et assombrie d'elle-même.
 */
function FullImage({
  src,
  width,
  height,
  captionTop,
  titleFrames,
}: {
  src: string;
  width: number;
  height: number;
  captionTop: number;
  /** Images pendant lesquelles le titre d'ouverture est encore affiché au début de ce plan. */
  titleFrames: number;
}) {
  const frame = useCurrentFrame();
  const { durationInFrames, width: screenWidth, height: screenHeight, fps } = useVideoConfig();
  const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;
  const zoom = interpolate(frame, [0, durationInFrames], [1, 1 + FULL_IMAGE_ZOOM], clamp);
  const ratio = width / height / (screenWidth / screenHeight);
  const fills = 1 - Math.min(ratio, 1 / ratio) <= FULL_IMAGE_MAX_CROP;
  const cover = { width: "100%", height: "100%", objectFit: "cover" } as const;
  // Voile sombre en haut, pour que le titre reste lisible sur une image claire.
  const veil = titleFrames > 0 ? interpolate(frame, [titleFrames - 0.4 * fps, titleFrames], [1, 0], clamp) : 0;
  const top = (titleFrames > 0 ? FULL_IMAGE_TOP_UNDER_TITLE : FULL_IMAGE_TOP) * screenHeight;
  const boxHeight = (captionTop - 0.02) * screenHeight - top;
  const scale = Math.min((FULL_IMAGE_WIDTH * screenWidth) / width, boxHeight / height);

  return (
    <AbsoluteFill style={{ backgroundColor: COLORS.black, overflow: "hidden" }}>
      {fills ? (
        <Img src={src} style={{ ...cover, transform: `scale(${zoom})` }} />
      ) : (
        <>
          <Img src={src} style={{ ...cover, filter: "blur(40px) brightness(0.5)", transform: "scale(1.15)" }} />
          <AbsoluteFill style={{ top, height: boxHeight, bottom: "auto", alignItems: "center", justifyContent: "center" }}>
            <div
              style={{
                width: Math.round(width * scale),
                height: Math.round(height * scale),
                borderRadius: 28,
                overflow: "hidden",
                boxShadow: "0 24px 64px rgba(0,0,0,0.55)",
              }}
            >
              <Img src={src} style={{ ...cover, transform: `scale(${zoom})` }} />
            </div>
          </AbsoluteFill>
        </>
      )}
      {veil > 0 && (
        <AbsoluteFill style={{ opacity: veil, background: "linear-gradient(to bottom, rgba(0,0,0,0.75) 0%, rgba(0,0,0,0) 36%)" }} />
      )}
    </AbsoluteFill>
  );
}

function Title({ text, size }: { text: string; size: number }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = spring({ frame, fps, config: { damping: 200 } });
  const exit = interpolate(frame, [(TITLE_SECONDS - 0.4) * fps, TITLE_SECONDS * fps], [1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  return (
    <AbsoluteFill style={{ alignItems: "center", paddingTop: "5%", opacity: Math.min(enter, exit) }}>
      <div
        style={{
          maxWidth: "86%",
          textAlign: "center",
          fontFamily: FONT_FAMILY,
          fontWeight: 700,
          fontSize: size,
          lineHeight: 1.1,
          color: COLORS.ink,
          transform: `translateY(${(1 - enter) * -30}px)`,
          textShadow: "0 4px 24px rgba(0,0,0,0.6)",
        }}
      >
        {text}
        <div style={{ height: 8, width: 120, margin: "24px auto 0", borderRadius: 4, background: COLORS.accent }} />
      </div>
    </AbsoluteFill>
  );
}

/** Un personnage du duo : il parle sur ses répliques, et reste figé sur sa dernière image le reste du temps. */
function DuoCharacter({
  layer,
  box,
  voiceEnd,
  fps,
}: {
  layer: DuoLayer;
  box: DuoBox;
  voiceEnd: number;
  fps: number;
}) {
  const style = duoBoxStyle(box);
  const clips = layer.clips
    .map((clip) => {
      const from = Math.max(0, Math.min(Math.round(clip.start * fps), voiceEnd - 1));
      const until = Math.min(Math.round(clip.end * fps), voiceEnd);
      return { src: clip.src, from, frames: Math.max(1, until - from) };
    })
    .sort((a, b) => a.from - b.from);

  // Entre deux répliques, le personnage garde la dernière image de celle qu'il vient de dire ;
  // avant sa première, la première image de celle qu'il va dire.
  const gaps: { from: number; frames: number; src: string; trimBefore: number }[] = [];
  let cursor = 0;
  clips.forEach((clip, index) => {
    const previous = index === 0 ? null : clips[index - 1]!;
    if (clip.from > cursor) {
      gaps.push({
        from: cursor,
        frames: clip.from - cursor,
        src: previous?.src ?? clip.src,
        trimBefore: previous ? previous.frames - 1 : 0,
      });
    }
    cursor = Math.max(cursor, clip.from + clip.frames);
  });
  const last = clips[clips.length - 1];
  if (last && cursor < voiceEnd) {
    gaps.push({ from: cursor, frames: voiceEnd - cursor, src: last.src, trimBefore: last.frames - 1 });
  }

  return (
    <>
      {clips.map((clip) => (
        <Sequence key={`dit-${clip.from}`} from={clip.from} durationInFrames={clip.frames} name="Réplique">
          <Avatar src={resolve(clip.src)} height={1} durationInFrames={clip.frames} boxStyle={style} />
        </Sequence>
      ))}
      {gaps.map((gap) => (
        <Sequence key={`ecoute-${gap.from}`} from={gap.from} durationInFrames={gap.frames} name="Écoute">
          <Freeze frame={0}>
            <Avatar src={resolve(gap.src)} height={1} trimBefore={gap.trimBefore} boxStyle={style} />
          </Freeze>
        </Sequence>
      ))}
    </>
  );
}

/** Les deux personnages côte à côte, pieds sur la même ligne. */
function DuoStage({
  layers,
  boxes,
  voiceEnd,
  fps,
}: {
  layers: DuoLayer[];
  boxes: DuoBox[];
  voiceEnd: number;
  fps: number;
}) {
  return (
    <>
      {layers.map((layer, index) => (
        <DuoCharacter key={layer.speaker} layer={layer} box={boxes[index]!} voiceEnd={voiceEnd} fps={fps} />
      ))}
    </>
  );
}

export function Short({
  format,
  title,
  avatar = null,
  duo = null,
  duoWidthRatio = 1,
  audio,
  voices = [],
  durationSeconds,
  background = null,
  solidColor = null,
  transparent = false,
  music = null,
  inserts = [],
  shots = [],
  pose = "standing",
  framing = null,
  signature,
  captions = [],
  showTitle = true,
  showCaptions = true,
}: ShortProps) {
  const { fps, durationInFrames } = useVideoConfig();
  const voiceEnd = voiceFrames(durationSeconds);
  // En duo, les deux personnages sont debout côte à côte : ni bureau, ni rétrécissement devant une carte.
  const duoLayers = duo && duo.length > 0 ? duo : null;
  const atDesk = !duoLayers && pose === "desk";
  const layout = atDesk ? { ...FORMATS[format], ...DESK_LAYOUTS[format] } : FORMATS[format];
  const duoPlaces = useMemo(
    () => (duoLayers ? duoBoxes(duoLayers, layout.avatarHeight, duoWidthRatio) : null),
    [duoLayers, layout.avatarHeight, duoWidthRatio],
  );
  // Bornes du groupe : un gros plan ne doit pas pousser l'autre personnage hors du cadre.
  const duoGroup = useMemo(
    () => (duoLayers && duoPlaces ? duoSpan(duoLayers, duoPlaces) : undefined),
    [duoLayers, duoPlaces],
  );
  // Les références assises sur une chaise cadrent le corps comme celles en pied : même agrandissement en gros plan.
  const fullBody = framing === "full" || pose === "seated";
  const closeUpScale = !atDesk && fullBody ? FULL_BODY_CLOSE_UP_SCALE[format] : CLOSE_UP_SCALE;
  const pages = useMemo(
    () => createTikTokStyleCaptions({ captions, combineTokensWithinMilliseconds: CAPTION_PAGE_MS }).pages,
    [captions],
  );
  // Cartes montées : plan automatique ou « Chris + image », taille connue et assez de temps à l'écran.
  const shotOf = new Map(shots.map(({ scene, shot }) => [scene, shot]));
  const cards = inserts.flatMap((insert) => {
    const shot = insert.scene === undefined ? undefined : shotOf.get(insert.scene);
    if ((shot && shot !== "chris_image") || !insert.width || !insert.height) return [];
    // La carte attend la fin du titre d'ouverture, qui occupe le haut de l'image.
    const from = Math.max(Math.round(insert.start * fps), TITLE_SECONDS * fps);
    const until = Math.min(voiceEnd, Math.round(insert.end * fps));
    return until - from < INSERT_MIN_FRAMES ? [] : [{ src: insert.src, width: insert.width, height: insert.height, from, until }];
  });
  // Images où chaque plan tient l'écran ; le dernier va jusqu'à la fin de la voix, sans image oubliée avant la signature.
  const timed = shots.flatMap((shot) => {
    const from = Math.round(shot.start * fps);
    const until = shot.end >= durationSeconds ? voiceEnd : Math.min(voiceEnd, Math.round(shot.end * fps));
    return until > from ? [{ ...shot, from, until }] : [];
  });
  // Gros plans : sur le personnage seul, ou en duo sur celui qui parle dans la scène.
  const closeUps: CloseUpWindow[] = timed.flatMap(({ shot, speaker, from, until }) => {
    if (shot !== "chris_close") return [];
    if (!duoLayers || !duoPlaces) {
      const originY = closeUpOrigin(format, pose, layout.avatarHeight, closeUpScale);
      return [{ from, until, scale: closeUpScale, originX: 0.5, originY }];
    }
    const index = duoLayers.findIndex((layer) => layer.speaker === (speaker ?? "main"));
    if (index < 0) return [];
    const place = duoCloseUp(
      duoPlaces[index]!,
      duoLayers[index]!.body,
      layout.avatarHeight,
      FULL_BODY_CLOSE_UP_SCALE[format],
      CLOSE_UP_HEAD_TOP[format],
      duoGroup,
      duoLayers.flatMap((layer, other) => (other === index ? [] : [{ box: duoPlaces[other]!, body: layer.body }])),
    );
    return [{ from, until, ...place }];
  });
  // Sans image sur la scène, « Gros plan sur l'image » laisse Chris en cadrage normal.
  const fullImages = timed.flatMap(({ scene, shot, from, until }) => {
    const image = shot === "image_close" ? inserts.find((insert) => insert.scene === scene) : undefined;
    return image?.width && image.height ? [{ src: image.src, width: image.width, height: image.height, from, until }] : [];
  });
  const box = {
    top: Math.round(layout.insertTop * layout.height),
    width: Math.round(INSERT_WIDTH * layout.width),
    height: Math.round(layout.insertHeight * layout.height),
  };

  return (
    <AbsoluteFill style={transparent ? undefined : { backgroundColor: COLORS.black }}>
      <Stage closeUps={closeUps}>
        {transparent ? null : <Background image={background} solidColor={solidColor} />}
        {duoLayers && duoPlaces ? (
          <DuoStage layers={duoLayers} boxes={duoPlaces} voiceEnd={voiceEnd} fps={fps} />
        ) : avatar ? (
          <Sequence durationInFrames={voiceEnd} name="Chris">
            <Avatar src={resolve(avatar)} height={layout.avatarHeight} windows={atDesk ? [] : shrinkWindows(cards)} closeUps={closeUps} />
          </Sequence>
        ) : null}
      </Stage>
      <Sequence durationInFrames={voiceEnd} name="Voix">
        <Audio src={resolve(audio)} />
      </Sequence>
      {voices.map((track) => {
        // Seconde voix d'une réplique dite à deux : elle démarre avec sa scène et s'arrête avec la voix.
        const from = Math.min(voiceEnd - 1, Math.max(0, Math.round(track.start * fps)));
        return (
          <Sequence key={track.src} from={from} durationInFrames={voiceEnd - from} name="Seconde voix">
            <Audio src={resolve(track.src)} />
          </Sequence>
        );
      })}
      {music && (
        <Audio
          src={resolve(music.src)}
          loop
          // "extend" : l'image passée au volume continue d'avancer d'une boucle à l'autre.
          loopVolumeCurveBehavior="extend"
          volume={(frame) => musicVolume(frame, music.volume, voiceEnd, durationInFrames)}
          name="Musique"
        />
      )}
      {cards.map((card) => (
        <Sequence key={card.src} from={card.from} durationInFrames={card.until - card.from} name="Image">
          <InsertCard src={resolve(card.src)} width={card.width} height={card.height} box={box} />
        </Sequence>
      ))}
      {fullImages.map((image) => (
        <Sequence key={image.src} from={image.from} durationInFrames={image.until - image.from} name="Gros plan image">
          <FullImage
            src={resolve(image.src)}
            width={image.width}
            height={image.height}
            captionTop={Math.min(layout.captionTop, 1 - CAPTION_BOTTOM - (layout.captionSize * CAPTION_TWO_LINES) / layout.height)}
            titleFrames={Math.max(0, TITLE_SECONDS * fps - image.from)}
          />
        </Sequence>
      ))}
      {showTitle ? (
        <Sequence durationInFrames={TITLE_SECONDS * fps} name="Titre">
          <Title text={title} size={layout.titleSize} />
        </Sequence>
      ) : null}
      {showCaptions ? pages.map((page, index) => {
        const from = Math.round((page.startMs / 1000) * fps);
        const next = pages[index + 1];
        // Une page reste affichée jusqu'à la suivante, sans dépasser sa propre durée de plus d'une seconde.
        const endMs = Math.min(next ? next.startMs : Infinity, page.startMs + page.durationMs + 1000);
        const until = Math.min(voiceEnd, Math.round((endMs / 1000) * fps));
        if (until <= from) return null;
        return (
          <Sequence key={page.startMs} from={from} durationInFrames={until - from} name="Sous-titre">
            <CaptionPage page={page} top={layout.captionTop} size={layout.captionSize} />
          </Sequence>
        );
      }) : null}
      {signature && (
        <Sequence from={voiceEnd} durationInFrames={SIGNATURE_SECONDS * fps} name="Signature">
          <EndCard signature={signature} layout={END_CARD_LAYOUTS[format]} />
        </Sequence>
      )}
    </AbsoluteFill>
  );
}
