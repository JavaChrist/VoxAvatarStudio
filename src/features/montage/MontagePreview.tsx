"use client";

import { useEffect, useRef } from "react";
import { Pause, Play, SkipBack } from "lucide-react";
import type { TimelineItem } from "@/features/projects/timeline";
import { COMPOSITION_SIZE, type CompositionFormat } from "@/features/projects/timeline";
import { itemsAtSeconds, muteBakedVoice, sourceTime, volumeRatio } from "@/features/montage/playback";
import { clock } from "@/features/montage/time";
import { buttonSecondary } from "@/ui/buttons";

export interface PreviewAsset {
  url: string;
  kind: "video" | "image" | "audio";
  expiresAt?: string;
}

export function MontagePreview({
  items,
  playhead,
  playing,
  duration,
  format,
  captionsOn,
  soundtrackUrl,
  soundtrackVolume,
  assets,
  cutoutNote,
  onPlayhead,
  onPlaying,
}: {
  items: TimelineItem[];
  playhead: number;
  playing: boolean;
  duration: number;
  format: CompositionFormat;
  captionsOn: boolean;
  soundtrackUrl?: string;
  soundtrackVolume: number;
  assets: Record<string, PreviewAsset>;
  cutoutNote: string | null;
  onPlayhead: (seconds: number) => void;
  onPlaying: (playing: boolean) => void;
}) {
  const size = COMPOSITION_SIZE[format];
  const active = itemsAtSeconds(items, playhead);
  const videos = active.filter((item) => item.type === "video");
  const images = active.filter((item) => item.type === "image");
  const background = active.find((item) => item.track === "background");
  const titles = active.filter((item) => item.type === "title" && item.track === "overlay");
  const signature = active.find((item) => item.type === "signature");
  const audios = active.filter((item) => item.type === "audio" || item.type === "music");
  const caption = captionsOn
    ? items
        .filter((item) => item.type === "audio")
        .flatMap((item) => (item.cues ?? []).map((cue) => ({ text: cue.text, at: item.start + cue.start, end: item.start + cue.end })))
        .find((cue) => playhead >= cue.at && playhead < cue.end)?.text
    : null;
  const rawAvatar = videos.some((item) => item.media?.storagePath.includes("/avatar-") && !item.media.storagePath.endsWith(".webm"));
  const videoRefs = useRef<Record<string, HTMLVideoElement | null>>({});
  const audioRefs = useRef<Record<string, HTMLAudioElement | null>>({});
  const clockRef = useRef({ playhead, playing, duration });

  useEffect(() => {
    clockRef.current = { playhead, playing, duration };
  }, [playhead, playing, duration]);

  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const elapsed = (now - last) / 1000;
      last = now;
      const next = Math.min(clockRef.current.duration, clockRef.current.playhead + elapsed);
      onPlayhead(next);
      if (next >= clockRef.current.duration && clockRef.current.duration > 0) {
        onPlaying(false);
        return;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, onPlayhead, onPlaying]);

  useEffect(() => {
    for (const item of videos) {
      const node = videoRefs.current[item.id];
      if (!node) continue;
      const time = sourceTime(item, playhead);
      if (Math.abs(node.currentTime - time) > 0.12) node.currentTime = time;
      node.volume = volumeRatio(item.volume);
      node.muted = muteBakedVoice(item, active) || item.volume === 0;
      if (playing) void node.play().catch(() => undefined);
      else node.pause();
    }
    for (const item of audios) {
      const node = audioRefs.current[item.id];
      if (!node) continue;
      const time = sourceTime(item, playhead);
      if (Math.abs(node.currentTime - time) > 0.12) node.currentTime = time;
      node.volume = volumeRatio(item.volume);
      if (playing) void node.play().catch(() => undefined);
      else node.pause();
    }
    const bed = audioRefs.current["soundtrack"];
    if (bed) {
      bed.volume = volumeRatio(soundtrackVolume);
      if (playing) void bed.play().catch(() => undefined);
      else bed.pause();
    }
  }, [active, audios, playhead, playing, soundtrackVolume, videos]);

  return (
    <section className="flex min-h-0 min-w-0 flex-col overflow-hidden">
      <p className="shrink-0 px-3 py-1 text-[11px] text-quiet">4. Prévisualiser — lecture du montage, pas l&apos;export final.</p>
      <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden p-3">
        <div className="relative max-h-full max-w-full bg-black" style={{ aspectRatio: `${size.width} / ${size.height}`, height: "100%", width: "auto" }}>
          {background?.solidColor ? <div className="absolute inset-0" style={{ background: background.solidColor }} /> : null}
          {background && !background.solidColor && assets[background.id]?.url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={assets[background.id]!.url} alt="" className="absolute inset-0 h-full w-full object-cover" />
          ) : null}
          {videos.map((item) =>
            assets[item.id]?.url ? (
              <video
                key={item.id}
                ref={(node) => {
                  videoRefs.current[item.id] = node;
                }}
                src={assets[item.id]!.url}
                className="absolute inset-0 h-full w-full object-contain"
                playsInline
                preload="auto"
              />
            ) : null,
          )}
          {images.map((item) =>
            assets[item.id]?.url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={item.id} src={assets[item.id]!.url} alt="" className="absolute inset-0 h-full w-full object-contain" />
            ) : null,
          )}
          {titles.map((item) => (
            <p key={item.id} className="absolute inset-x-4 top-6 text-center text-lg font-semibold text-white drop-shadow">
              {item.title}
            </p>
          ))}
          {signature ? (
            <p className="absolute inset-x-4 bottom-16 rounded bg-black/70 px-2 py-1 text-center text-xs">Signature</p>
          ) : null}
          {caption ? <p className="absolute inset-x-4 bottom-4 rounded bg-black/70 px-2 py-1 text-center text-sm">{caption}</p> : null}
          {duration === 0 ? <p className="absolute inset-0 grid place-items-center px-4 text-center text-xs text-muted">Ajoute un média pour prévisualiser le montage.</p> : null}
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2 px-3 pb-2">
        <button type="button" className={`${buttonSecondary} min-h-8 px-2 text-xs`} onClick={() => { onPlayhead(0); onPlaying(false); }} aria-label="Retour au début">
          <SkipBack className="size-3.5" aria-hidden />
        </button>
        <button
          type="button"
          className={`${buttonSecondary} min-h-8 px-2 text-xs`}
          onClick={() => onPlaying(!playing)}
          disabled={duration <= 0}
        >
          {playing ? <Pause className="size-3.5" aria-hidden /> : <Play className="size-3.5" aria-hidden />}
          {playing ? "Pause" : "Lecture"}
        </button>
        <p className="text-[11px] text-muted tabular-nums">
          {clock(playhead)} / {clock(duration)}
        </p>
      </div>
      {rawAvatar ? (
        <p className="shrink-0 px-3 pb-2 text-[11px] text-accent">
          {cutoutNote ?? "L'avatar brut n'est pas détouré dans cet aperçu : le fond vert reste visible. Un rendu WebM transparent déjà exporté peut être posé à part, il ne remplace pas l'avatar."}
        </p>
      ) : cutoutNote ? (
        <p className="shrink-0 px-3 pb-2 text-[11px] text-quiet">{cutoutNote}</p>
      ) : null}
      {audios.map((item) =>
        assets[item.id]?.url ? (
          <audio
            key={item.id}
            ref={(node) => {
              audioRefs.current[item.id] = node;
            }}
            src={assets[item.id]!.url}
            preload="auto"
            className="hidden"
          />
        ) : null,
      )}
      {soundtrackUrl ? (
        <audio
          ref={(node) => {
            audioRefs.current.soundtrack = node;
          }}
          src={soundtrackUrl}
          preload="auto"
          className="hidden"
        />
      ) : null}
    </section>
  );
}
