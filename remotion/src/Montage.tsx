import type { ReactNode } from "react";
import { Audio, Video } from "@remotion/media";
import { AbsoluteFill, Img, Sequence, interpolate, staticFile, useCurrentFrame, type CalculateMetadataFunction } from "remotion";
import { END_CARD_LAYOUTS, EndCard, type EndCardSignature } from "./EndCard";
import { FONT_FAMILY } from "./fonts";

export const MONTAGE_FPS = 30;

export const MONTAGE_FORMATS = {
  "9:16": { width: 1080, height: 1920 },
  "4:5": { width: 1080, height: 1350 },
  "1:1": { width: 1080, height: 1080 },
  "16:9": { width: 1920, height: 1080 },
} as const;

export type MontageFormat = keyof typeof MONTAGE_FORMATS;

export type MontageCue = { start: number; end: number; text: string };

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
  title?: string;
  titleStyle?: { fontSize: number; color: string; align: "left" | "center" | "right"; position: "top" | "center" | "bottom" };
  solidColor?: string;
  waveform?: boolean;
  cues?: MontageCue[];
  fadeIn?: number;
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

const resolve = (path: string) => (/^https?:\/\//.test(path) ? path : staticFile(path));
const framesOf = (seconds: number) => Math.round(seconds * MONTAGE_FPS);

export const calculateMontageMetadata: CalculateMetadataFunction<MontageProps> = async ({ props }) => {
  const size = MONTAGE_FORMATS[props.format] ?? MONTAGE_FORMATS["16:9"];
  return {
    width: size.width,
    height: size.height,
    fps: MONTAGE_FPS,
    durationInFrames: Math.max(1, framesOf(props.durationSeconds)),
  };
};

function volumeOf(item: MontageItemProps): number {
  return Math.min(1, Math.max(0, item.volume / 100));
}

function overlapsAudio(item: MontageItemProps, items: MontageItemProps[]): boolean {
  if (!item.chroma) return false;
  const start = item.start;
  const end = item.start + item.durationSeconds;
  return items.some(
    (other) =>
      other.type === "audio" && other.start < end && other.start + other.durationSeconds > start,
  );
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

function Captions({ items }: { items: MontageItemProps[] }) {
  const frame = useCurrentFrame();
  const seconds = frame / MONTAGE_FPS;
  const text = items
    .flatMap((item) =>
      (item.cues ?? []).map((cue) => ({
        text: cue.text,
        at: item.start + cue.start,
        end: item.start + cue.end,
      })),
    )
    .find((cue) => seconds >= cue.at && seconds < cue.end)?.text;
  if (!text) return null;
  return (
    <div
      style={{
        position: "absolute",
        left: "6%",
        right: "6%",
        bottom: "6%",
        background: "rgba(0,0,0,0.72)",
        color: "#fff",
        padding: 14,
        textAlign: "center",
        fontSize: 34,
        fontFamily: FONT_FAMILY,
        borderRadius: 8,
      }}
    >
      {text}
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
  if (item.solidColor) return <AbsoluteFill style={{ background: item.solidColor }} />;
  if ((item.type === "background" || item.type === "image") && item.src) {
    return <Img src={resolve(item.src)} style={{ width: "100%", height: "100%", objectFit: item.type === "background" ? "cover" : "contain" }} />;
  }
  if (item.type === "video" && item.src) {
    return (
      <Video
        src={resolve(item.src)}
        trimBefore={item.trimStart}
        trimAfter={item.trimStart + item.durationSeconds}
        volume={overlapsAudio(item, items) ? 0 : volumeOf(item)}
        muted={overlapsAudio(item, items) || item.volume === 0}
        objectFit="contain"
        style={{ width: "100%", height: "100%" }}
      />
    );
  }
  if ((item.type === "audio" || item.type === "music") && item.src) {
    return (
      <>
        <Audio src={resolve(item.src)} trimBefore={item.trimStart} trimAfter={item.trimStart + item.durationSeconds} volume={volumeOf(item)} />
        {item.waveform ? <PhoneDemo /> : null}
      </>
    );
  }
  if (item.type === "title") {
    const style = item.titleStyle ?? { fontSize: 32, color: "#ffffff", align: "center" as const, position: "top" as const };
    const alignItems = style.position === "top" ? "flex-start" : style.position === "bottom" ? "flex-end" : "center";
    const justify = style.align === "left" ? "flex-start" : style.align === "right" ? "flex-end" : "center";
    return (
      <AbsoluteFill style={{ alignItems, justifyContent: justify, padding: "8% 6%", pointerEvents: "none" }}>
        <div style={{ maxWidth: "88%", fontSize: style.fontSize, color: style.color, textAlign: style.align, fontFamily: FONT_FAMILY, fontWeight: 650, textShadow: "0 2px 12px rgba(0,0,0,0.6)" }}>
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

export function Montage({ format, backdrop, solidColor, showCaptions, items }: MontageProps) {
  const backgrounds = items.filter((item) => item.track === "background");
  const videos = items.filter((item) => item.type === "video");
  const images = items.filter((item) => item.type === "image");
  const overlays = items.filter((item) => item.track === "overlay");
  const sounds = items.filter((item) => item.type === "audio" || item.type === "music");
  const fill =
    backdrop === "transparent" ? "transparent" : backdrop === "solid" && solidColor ? solidColor : backdrop === "gradient" ? "#0b0b0c" : "#0b0b0c";
  return (
    <AbsoluteFill style={{ background: fill, fontFamily: FONT_FAMILY }}>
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
      {showCaptions ? <Captions items={items} /> : null}
    </AbsoluteFill>
  );
}
