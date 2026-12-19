// Calques Short réutilisés par la composition Montage : fond, Chris, sous-titres mot à mot.
import type { TikTokPage } from "@remotion/captions";
import { Video } from "@remotion/media";
import type { CSSProperties } from "react";
import { AbsoluteFill, Img, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig, type VolumeProp } from "remotion";
import { FONT_FAMILY } from "./fonts";

export const COLORS = { black: "#0b0b0c", ink: "#ffffff", muted: "#b8b8bd", accent: "#ff7a1a", glow: "#3a1d08" };

export const CAPTION_BOTTOM = 0.025;
export const CAPTION_PAGE_MS = 1200;

export const resolveSrc = (path: string) => {
  if (/^https?:\/\//.test(path) || path.startsWith("/public/")) return path;
  return staticFile(path);
};

type Window = { from: number; until: number };

export function Background({ image, solidColor }: { image: string | null; solidColor?: string | null }) {
  if (image) {
    return (
      <AbsoluteFill>
        <Img src={resolveSrc(image)} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
      </AbsoluteFill>
    );
  }
  if (solidColor) return <AbsoluteFill style={{ backgroundColor: solidColor }} />;
  return (
    <AbsoluteFill style={{ background: `radial-gradient(circle at 50% 38%, ${COLORS.glow} 0%, ${COLORS.black} 62%)` }} />
  );
}

export function Avatar({
  src,
  height,
  windows = [],
  closeUps = [],
  muted = true,
  volume = 1,
  trimBefore,
  durationInFrames,
  crop,
  boxStyle,
}: {
  src: string;
  height: number;
  windows?: Window[];
  closeUps?: Window[];
  muted?: boolean;
  volume?: VolumeProp;
  trimBefore?: number;
  durationInFrames?: number;
  crop?: { left: number; right: number; top: number; bottom: number };
  boxStyle?: CSSProperties;
}) {
  const frame = useCurrentFrame();
  const scale = windowAt(frame, closeUps) ? 1 : avatarScale(frame, windows);
  return (
    <AbsoluteFill style={{ top: "auto", height: `${height * 100}%`, transform: `scale(${scale})`, transformOrigin: "50% 100%", ...boxStyle }}>
      <Video
        src={src}
        muted={muted}
        volume={volume}
        objectFit="contain"
        trimBefore={trimBefore}
        durationInFrames={durationInFrames}
        cropLeft={crop?.left}
        cropRight={crop?.right}
        cropTop={crop?.top}
        cropBottom={crop?.bottom}
        style={{ width: "100%", height: "100%" }}
      />
    </AbsoluteFill>
  );
}

const AVATAR_INSERT_SCALE = 0.62;
const AVATAR_RESIZE_FRAMES = Math.round(0.45 * 30);

function windowAt(frame: number, windows: Window[]) {
  return windows.find(({ from, until }) => frame >= from && frame < until);
}

function avatarScale(frame: number, windows: Window[]): number {
  let scale = 1;
  for (const { from, until } of windows) {
    const value = interpolate(
      frame,
      [from - AVATAR_RESIZE_FRAMES, from, until, until + AVATAR_RESIZE_FRAMES],
      [1, AVATAR_INSERT_SCALE, AVATAR_INSERT_SCALE, 1],
      { extrapolateLeft: "clamp", extrapolateRight: "clamp" },
    );
    scale = Math.min(scale, value);
  }
  return scale;
}

export function CaptionPage({ page, top, size }: { page: TikTokPage; top: number; size: number }) {
  const frame = useCurrentFrame();
  const { fps, height } = useVideoConfig();
  const nowMs = page.startMs + (frame / fps) * 1000;
  const enter = spring({ frame, fps, config: { damping: 200 }, durationInFrames: 6 });
  return (
    <AbsoluteFill style={{ alignItems: "center", height: "auto", bottom: `${CAPTION_BOTTOM * 100}%` }}>
      <div style={{ flex: `0 1 ${Math.round(top * height)}px` }} />
      <div
        style={{
          flexShrink: 0,
          maxWidth: "88%",
          textAlign: "center",
          fontFamily: FONT_FAMILY,
          fontWeight: 700,
          fontSize: size,
          lineHeight: 1.15,
          whiteSpace: "pre-wrap",
          color: COLORS.ink,
          backgroundColor: "rgba(0,0,0,0.55)",
          padding: "0.14em 0.42em 0.2em",
          borderRadius: "0.32em",
          textShadow: "0 0 6px rgba(0,0,0,0.9), 0 4px 14px rgba(0,0,0,0.6)",
          transform: `scale(${interpolate(enter, [0, 1], [0.9, 1])})`,
        }}
      >
        {page.tokens.map((token) => (
          <span key={token.fromMs} style={{ color: nowMs >= token.fromMs && nowMs < token.toMs ? COLORS.accent : COLORS.ink }}>
            {token.text}
          </span>
        ))}
      </div>
    </AbsoluteFill>
  );
}
