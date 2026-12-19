import type { Caption } from "@remotion/captions";
import { createTikTokStyleCaptions } from "@remotion/captions";
import { Audio, Video } from "@remotion/media";
import { useMemo, type CSSProperties, type ReactNode } from "react";
import { AbsoluteFill, Img, Sequence, interpolate, useCurrentFrame, type CalculateMetadataFunction, type VolumeProp } from "remotion";
import { alignmentToCaptions, type Alignment } from "./captions";
import { END_CARD_LAYOUTS, EndCard, type EndCardSignature } from "./EndCard";
import { FONT_FAMILY } from "./fonts";
import { Avatar, Background, CAPTION_PAGE_MS, CaptionPage, resolveSrc } from "./layers";
import { FORMATS, type Format } from "./Short";

export const MONTAGE_FPS = 30;
export const MONTAGE_FORMATS = {
  "9:16": { width: 1080, height: 1920 },
  "4:5": { width: 1080, height: 1350 },
  "1:1": { width: 1080, height: 1080 },
  "16:9": { width: 1920, height: 1080 },
} as const;

export type MontageFormat = keyof typeof MONTAGE_FORMATS;

export type MontageCue = { start: number; end: number; text: string };

export type MontageLayout = {
  x: number;
  y: number;
  scale: number;
  crop: { left: number; right: number; top: number; bottom: number };
};

export type MontageItemProps = {
  id: string;
  type: string;
  track: string;
  start: number;
  durationSeconds: number;
  volume: number;
  trimStart: number;
  src: string | null;
  chroma: boolean;
  showCaptions?: boolean;
  alignmentSrc?: string | null;
  captions?: Caption[];
  title?: string;
  titleStyle?: { fontSize: number; color: string; align: "left" | "center" | "right"; position: "top" | "center" | "bottom"; x?: number; y?: number };
  layout?: MontageLayout;
  solidColor?: string;
  waveform?: boolean;
  cues?: MontageCue[];
  fadeIn?: number;
  voiceOf?: string;
  bakedVoiceOf?: string;
  signature?: EndCardSignature | null;
};

export type MontageProps = {
  format: MontageFormat;
  durationSeconds: number;
  showCaptions: boolean;
  backdrop: "gradient" | "image" | "solid" | "transparent";
  solidColor: string | null;
  items: MontageItemProps[];
};

const resolve = resolveSrc;
const framesOf = (seconds: number) => Math.round(seconds * MONTAGE_FPS);
const TITLE_FONT_DEFAULT = 32;

function volumeOf(item: MontageItemProps): number {
  return Math.min(1, Math.max(0, item.volume / 100));
}

/**
 * Plages (en secondes) où la voix d'un avatar joue aussi en clip audio séparé : même règle que l'aperçu
 * (muteBakedVoice). Seule une vidéo avatar perd son son, et seulement face à la voix de son propre projet.
 */
function voiceRanges(item: MontageItemProps, items: MontageItemProps[]): Array<[number, number]> {
  if (item.type !== "video" || !item.bakedVoiceOf) return [];
  return items
    .filter((other) => other.type === "audio" && other.id !== item.id && other.voiceOf === item.bakedVoiceOf)
    .map((other) => [other.start, other.start + other.durationSeconds]);
}

/** Volume image par image : le niveau du clip, sauf pendant sa voix jouée à part. `frame` part du début du clip. */
function clipVolume(item: MontageItemProps, items: MontageItemProps[]): VolumeProp {
  const base = volumeOf(item);
  const ranges = voiceRanges(item, items);
  if (!ranges.length || base === 0) return base;
  return (frame: number) => {
    const at = item.start + frame / MONTAGE_FPS;
    return ranges.some(([start, end]) => at >= start && at < end) ? 0 : base;
  };
}

function cropOf(item: MontageItemProps) {
  const crop = item.layout?.crop;
  if (!crop) return undefined;
  return { left: crop.left / 100, right: crop.right / 100, top: crop.top / 100, bottom: crop.bottom / 100 };
}

function boxOf(item: MontageItemProps): CSSProperties {
  const layout = item.layout;
  if (!layout) return { width: "100%", height: "100%" };
  return {
    position: "absolute",
    left: `${layout.x}%`,
    top: `${layout.y}%`,
    width: `${layout.scale}%`,
    height: `${layout.scale}%`,
    transform: "translate(-50%, -50%)",
  };
}

function PhoneDemo() {
  const frame = useCurrentFrame();
  const bars = Array.from({ length: 18 }, (_, index) => 10 + 48 * Math.abs(Math.sin(frame / 5 + index * 0.4)));
  return (
    <div
      style={{
        position: "absolute",
        right: "7%",
        top: "10%",
        width: "26%",
        height: "80%",
        borderRadius: 40,
        border: "12px solid #1c1c22",
        background: "#111216",
        boxShadow: "0 24px 60px rgba(0,0,0,0.45)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <div style={{ display: "flex", alignItems: "flex-end", gap: 5, height: 96 }}>
        {bars.map((height, index) => (
          <div key={index} style={{ width: 7, height, borderRadius: 3, background: "#ff7a1a" }} />
        ))}
      </div>
    </div>
  );
}

function Layer({ item, items, format }: { item: MontageItemProps; items: MontageItemProps[]; format: MontageFormat }) {
  const from = framesOf(item.start);
  const duration = Math.max(1, framesOf(item.durationSeconds));
  const fade = item.fadeIn ? framesOf(item.fadeIn) : 0;
  return (
    <Sequence from={from} durationInFrames={duration} name={item.id} premountFor={MONTAGE_FPS}>
      <Fading fade={fade}>
        <Visual item={item} items={items} format={format} />
      </Fading>
    </Sequence>
  );
}

function Fading({ fade, children }: { fade: number; children: ReactNode }) {
  const frame = useCurrentFrame();
  const opacity = fade > 0 ? interpolate(frame, [0, fade], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }) : 1;
  return <AbsoluteFill style={{ opacity }}>{children}</AbsoluteFill>;
}

function Visual({ item, items, format }: { item: MontageItemProps; items: MontageItemProps[]; format: MontageFormat }) {
  const trimBefore = framesOf(item.trimStart);
  const durationInFrames = Math.max(1, framesOf(item.durationSeconds));
  const muted = item.volume === 0;
  const volume = clipVolume(item, items);
  const metrics = FORMATS[format as Format] ?? FORMATS["16:9"];

  if (item.solidColor) return <Background image={null} solidColor={item.solidColor} />;
  if (item.type === "background" && item.src) {
    if (/\.(mp4|webm|mov)$/i.test(item.src)) {
      return (
        <AbsoluteFill>
          <Video
            src={resolve(item.src)}
            trimBefore={trimBefore}
            durationInFrames={durationInFrames}
            volume={volumeOf(item)}
            muted={item.volume === 0}
            objectFit="cover"
            style={{ width: "100%", height: "100%" }}
          />
        </AbsoluteFill>
      );
    }
    return <Background image={item.src} solidColor={null} />;
  }
  if (item.type === "background") return <Background image={null} solidColor={null} />;
  if (item.type === "image" && item.src) {
    return (
      <AbsoluteFill>
        <Img src={resolve(item.src)} style={{ ...boxOf(item), objectFit: "contain" }} />
      </AbsoluteFill>
    );
  }
  if (item.type === "video" && item.src && item.chroma) {
    return (
      <Avatar
        src={resolve(item.src)}
        height={metrics.avatarHeight}
        muted={muted}
        volume={volume}
        trimBefore={trimBefore}
        durationInFrames={durationInFrames}
        crop={cropOf(item)}
        boxStyle={item.layout ? boxOf(item) : undefined}
      />
    );
  }
  if (item.type === "video" && item.src) {
    return (
      <AbsoluteFill>
        <Video
          src={resolve(item.src)}
          trimBefore={trimBefore}
          durationInFrames={durationInFrames}
          volume={volume}
          muted={muted}
          objectFit="contain"
          cropLeft={cropOf(item)?.left}
          cropRight={cropOf(item)?.right}
          cropTop={cropOf(item)?.top}
          cropBottom={cropOf(item)?.bottom}
          style={boxOf(item)}
        />
      </AbsoluteFill>
    );
  }
  if ((item.type === "audio" || item.type === "music") && item.src) {
    return (
      <>
        <Audio src={resolve(item.src)} trimBefore={trimBefore} durationInFrames={durationInFrames} volume={volumeOf(item)} />
        {item.waveform ? <PhoneDemo /> : null}
      </>
    );
  }
  if (item.type === "title") {
    const style = item.titleStyle ?? { fontSize: TITLE_FONT_DEFAULT, color: "#ffffff", align: "center" as const, position: "top" as const };
    const fontSize = Math.round(metrics.titleSize * (style.fontSize / TITLE_FONT_DEFAULT));
    const free = typeof style.x === "number" && typeof style.y === "number";
    const alignItems = style.position === "top" ? "flex-start" : style.position === "bottom" ? "flex-end" : "center";
    const justify = style.align === "left" ? "flex-start" : style.align === "right" ? "flex-end" : "center";
    return (
      <AbsoluteFill
        style={
          free
            ? { pointerEvents: "none" }
            : { alignItems, justifyContent: justify, padding: "8% 6%", pointerEvents: "none" }
        }
      >
        <div
          style={{
            position: free ? "absolute" : "relative",
            left: free ? `${style.x}%` : undefined,
            top: free ? `${style.y}%` : undefined,
            transform: free ? "translate(-50%, -50%)" : undefined,
            maxWidth: "88%",
            fontSize,
            color: style.color,
            textAlign: style.align,
            fontFamily: FONT_FAMILY,
            fontWeight: 650,
            textShadow: "0 2px 12px rgba(0,0,0,0.6)",
          }}
        >
          {item.title}
        </div>
      </AbsoluteFill>
    );
  }
  if (item.type === "signature" && item.signature) {
    const layout = END_CARD_LAYOUTS[format];
    return <EndCard signature={item.signature} layout={layout} />;
  }
  return null;
}

function captionsForItem(item: MontageItemProps): Caption[] {
  if (item.captions?.length) {
    const shift = Math.round((item.start - item.trimStart) * 1000);
    const fromMs = Math.round(item.trimStart * 1000);
    const toMs = Math.round((item.trimStart + item.durationSeconds) * 1000);
    return item.captions
      .filter((caption) => caption.endMs > fromMs && caption.startMs < toMs)
      .map((caption) => ({
        ...caption,
        startMs: caption.startMs + shift,
        endMs: caption.endMs + shift,
        timestampMs: caption.timestampMs === null ? null : caption.timestampMs + shift,
      }));
  }
  return (item.cues ?? []).map((cue, index) => {
    const startMs = Math.round((item.start + cue.start) * 1000);
    const endMs = Math.round((item.start + cue.end) * 1000);
    const text = cue.text.startsWith(" ") || index === 0 ? cue.text : ` ${cue.text}`;
    return { text, startMs, endMs, timestampMs: Math.round((startMs + endMs) / 2), confidence: null };
  });
}

function CaptionTrack({ items, format, enabled }: { items: MontageItemProps[]; format: MontageFormat; enabled: boolean }) {
  const metrics = FORMATS[format as Format] ?? FORMATS["16:9"];
  const captions = useMemo(
    () => items.filter((item) => item.type === "audio" && item.showCaptions !== false).flatMap(captionsForItem),
    [items],
  );
  const pages = useMemo(
    () => createTikTokStyleCaptions({ captions, combineTokensWithinMilliseconds: CAPTION_PAGE_MS }).pages,
    [captions],
  );
  if (!enabled || captions.length === 0) return null;
  return (
    <>
      {pages.map((page, index) => {
        const from = Math.round((page.startMs / 1000) * MONTAGE_FPS);
        const next = pages[index + 1];
        const endMs = Math.min(next ? next.startMs : Infinity, page.startMs + page.durationMs + 1000);
        const until = Math.round((endMs / 1000) * MONTAGE_FPS);
        if (until <= from) return null;
        return (
          <Sequence key={page.startMs} from={from} durationInFrames={until - from} name="Sous-titre">
            <CaptionPage page={page} top={metrics.captionTop} size={metrics.captionSize} />
          </Sequence>
        );
      })}
    </>
  );
}

export const calculateMontageMetadata: CalculateMetadataFunction<MontageProps> = async ({ props, abortSignal }) => {
  const size = MONTAGE_FORMATS[props.format] ?? MONTAGE_FORMATS["16:9"];
  const items = await Promise.all(
    props.items.map(async (item) => {
      if (!item.alignmentSrc) return item;
      try {
        const response = await fetch(resolve(item.alignmentSrc), { signal: abortSignal });
        if (!response.ok) return item;
        const alignment = (await response.json()) as Alignment;
        return { ...item, captions: alignmentToCaptions(alignment) };
      } catch {
        return item;
      }
    }),
  );
  return {
    width: size.width,
    height: size.height,
    fps: MONTAGE_FPS,
    durationInFrames: Math.max(1, framesOf(props.durationSeconds)),
    props: { ...props, items },
  };
};

export function Montage({ format, backdrop, solidColor, showCaptions, items }: MontageProps) {
  const backgrounds = items.filter((item) => item.track === "background");
  const videos = items.filter((item) => item.type === "video");
  const images = items.filter((item) => item.type === "image");
  const overlays = items.filter((item) => item.track === "overlay");
  const sounds = items.filter((item) => item.type === "audio" || item.type === "music");
  const fill = backdrop === "transparent" ? "transparent" : backdrop === "solid" && solidColor ? solidColor : null;
  return (
    <AbsoluteFill style={{ background: fill ?? undefined, fontFamily: FONT_FAMILY }}>
      {backgrounds.length === 0 ? <Background image={null} solidColor={fill === "transparent" ? null : fill} /> : null}
      {backgrounds.map((item) => (
        <Layer key={item.id} item={item} items={items} format={format} />
      ))}
      {videos.map((item) => (
        <Layer key={item.id} item={item} items={items} format={format} />
      ))}
      {images.map((item) => (
        <Layer key={item.id} item={item} items={items} format={format} />
      ))}
      {overlays.map((item) => (
        <Layer key={item.id} item={item} items={items} format={format} />
      ))}
      {sounds.map((item) => (
        <Layer key={item.id} item={item} items={items} format={format} />
      ))}
      <CaptionTrack items={items} format={format} enabled={showCaptions} />
    </AbsoluteFill>
  );
}
