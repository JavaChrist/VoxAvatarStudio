"use client";

import { useEffect, useRef, useState } from "react";
import { Pause, Play, SkipBack } from "lucide-react";
import type { TimelineItem } from "@/features/projects/timeline";
import { COMPOSITION_SIZE, DEFAULT_TITLE_STYLE, TITLE_FONT_DEFAULT, type CompositionFormat } from "@/features/projects/timeline";
import { COMPOSITION_TYPE_METRICS, clipBoxStyle, type ClipLayout } from "@/features/projects/clip-layout";
import { itemsAtSeconds, muteBakedVoice, rewindWhenFinished, sourceTime, usesLegacySoundtrack, volumeRatio } from "@/features/montage/playback";
import { clock } from "@/features/montage/time";
import { SignatureCard, type PreviewContent } from "@/features/signatures/SignaturePreview";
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
  signatures,
  assets,
  assetErrors,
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
  signatures: Record<string, PreviewContent>;
  assets: Record<string, PreviewAsset>;
  assetErrors: string[];
  cutoutNote: string | null;
  onPlayhead: (seconds: number) => void;
  onPlaying: (playing: boolean) => void;
}) {
  const size = COMPOSITION_SIZE[format];
  const active = itemsAtSeconds(items, playhead);
  const videos = items.filter((item) => item.type === "video");
  const images = active.filter((item) => item.type === "image");
  const background = active.find((item) => item.track === "background");
  const titles = active.filter((item) => item.type === "title" && item.track === "overlay");
  const signature = active.find((item) => item.type === "signature");
  const audios = items.filter((item) => item.type === "audio" || item.type === "music");
  const playLegacyBed = Boolean(soundtrackUrl) && usesLegacySoundtrack(items);
  const caption = captionsOn
    ? items
        .filter((item) => item.type === "audio" && item.showCaptions !== false)
        .flatMap((item) => (item.cues ?? []).map((cue) => ({ text: cue.text, at: item.start + cue.start, end: item.start + cue.end })))
        .find((cue) => playhead >= cue.at && playhead < cue.end)?.text
    : null;
  const metrics = COMPOSITION_TYPE_METRICS[format];
  const mediaBox = (layout: ClipLayout | undefined) => {
    const box = clipBoxStyle(layout);
    const crop = layout?.crop;
    return {
      ...box,
      clipPath: crop ? `inset(${crop.top}% ${crop.right}% ${crop.bottom}% ${crop.left}%)` : undefined,
    };
  };
  const rawAvatar = active.some((item) => item.type === "video" && item.media?.storagePath.includes("/avatar-") && !item.media.storagePath.endsWith(".webm"));
  const videoRefs = useRef<Record<string, HTMLVideoElement | null>>({});
  const audioRefs = useRef<Record<string, HTMLAudioElement | null>>({});
  const clockRef = useRef({ playhead, playing, duration });
  const [playError, setPlayError] = useState<string | null>(null);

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
      const next = clockRef.current.playhead + elapsed;
      if (rewindWhenFinished(next, clockRef.current.duration)) {
        for (const node of Object.values(videoRefs.current)) node?.pause();
        for (const node of Object.values(audioRefs.current)) node?.pause();
        onPlaying(false);
        onPlayhead(0);
        return;
      }
      onPlayhead(next);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, onPlayhead, onPlaying]);

  const syncMedia = (shouldPlay: boolean) => {
    const live = itemsAtSeconds(items, playhead);
    const errors: string[] = [];
    for (const item of videos) {
      const node = videoRefs.current[item.id];
      if (!node) continue;
      const on = live.some((row) => row.id === item.id);
      const time = sourceTime(item, playhead);
      if (on && Math.abs(node.currentTime - time) > 0.12) node.currentTime = time;
      node.volume = volumeRatio(item.volume);
      node.muted = muteBakedVoice(item, live) || item.volume === 0;
      if (shouldPlay && on) void node.play().catch((error: unknown) => errors.push(error instanceof Error ? error.message : "Lecture vidéo refusée."));
      else node.pause();
    }
    for (const item of audios) {
      const node = audioRefs.current[item.id];
      if (!node) {
        if (shouldPlay && live.some((row) => row.id === item.id) && !assets[item.id]?.url) {
          errors.push(`Aucune URL audio pour ce clip. Le fichier n'a pas été résolu.`);
        }
        continue;
      }
      const on = live.some((row) => row.id === item.id);
      const time = sourceTime(item, playhead);
      if (on && Number.isFinite(time) && Math.abs(node.currentTime - time) > 0.12) {
        try {
          node.currentTime = time;
        } catch {
          errors.push("Le curseur audio n'a pas pu être calé.");
        }
      }
      node.volume = volumeRatio(item.volume);
      node.muted = item.volume === 0;
      if (shouldPlay && on) void node.play().catch((error: unknown) => errors.push(error instanceof Error ? error.message : "Lecture audio refusée."));
      else node.pause();
    }
    const bed = audioRefs.current.soundtrack;
    if (bed) {
      bed.volume = volumeRatio(soundtrackVolume);
      if (shouldPlay && playLegacyBed) void bed.play().catch((error: unknown) => errors.push(error instanceof Error ? error.message : "Musique globale refusée."));
      else bed.pause();
    }
    if (errors.length) setPlayError(errors[0] ?? null);
    else if (!shouldPlay) setPlayError(null);
    return errors;
  };

  useEffect(() => {
    const timer = window.setTimeout(() => {
      syncMedia(playing);
    }, 0);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- horloge : playhead change trop souvent pour relister deps médias
  }, [playhead, playing, soundtrackVolume, assets, items]);

  const togglePlay = async () => {
    if (playing) {
      onPlaying(false);
      syncMedia(false);
      return;
    }
    const missing = audios.filter((item) => {
      const span = item.start <= playhead && playhead < item.start + item.durationSeconds;
      return span && !assets[item.id]?.url;
    });
    if (missing.length) {
      setPlayError("Aucune URL signée pour l'audio actif. Vérifie que l'import est bien déclaré, puis relance la lecture.");
    }
    onPlaying(true);
    const errors: string[] = [];
    for (const item of audios) {
      const node = audioRefs.current[item.id];
      const on = playhead >= item.start && playhead < item.start + item.durationSeconds;
      if (!node || !on) continue;
      try {
        node.currentTime = sourceTime(item, playhead);
        node.volume = volumeRatio(item.volume);
        await node.play();
      } catch (error) {
        errors.push(error instanceof Error ? error.message : "Le navigateur a bloqué le son.");
      }
    }
    const bed = audioRefs.current.soundtrack;
    if (bed && playLegacyBed) {
      try {
        await bed.play();
      } catch (error) {
        errors.push(error instanceof Error ? error.message : "Musique globale bloquée.");
      }
    }
    for (const item of videos) {
      const node = videoRefs.current[item.id];
      const on = playhead >= item.start && playhead < item.start + item.durationSeconds;
      if (!node || !on) continue;
      try {
        await node.play();
      } catch (error) {
        errors.push(error instanceof Error ? error.message : "Lecture vidéo bloquée.");
      }
    }
    if (errors.length) setPlayError(errors[0] ?? null);
  };

  return (
    <section className="flex min-w-0 flex-1 flex-col">
      <p className="shrink-0 px-3 py-1 text-[11px] text-quiet" title="Lecture du montage, pas l'export final.">
        4. Aperçu
      </p>
      <div className="grid min-h-[20rem] flex-1 place-items-center p-3">
        <div
          className="relative bg-black [container-type:size]"
          style={{
            aspectRatio: `${size.width} / ${size.height}`,
            width: `min(100%, calc(min(70vh, 40rem) * ${size.width} / ${size.height}))`,
            maxWidth: "100%",
            maxHeight: "min(70vh, 40rem)",
          }}
        >
          <svg width="0" height="0" aria-hidden className="absolute">
            <filter id="vox-chroma" colorInterpolationFilters="sRGB">
              <feColorMatrix type="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  -0.15 1.05 -0.15 0 0" />
            </filter>
          </svg>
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
                className={`object-contain ${active.some((row) => row.id === item.id) ? "" : "hidden"}`}
                style={{
                  ...mediaBox(item.layout),
                  filter: item.media?.storagePath.includes("/avatar-") && item.media.storagePath.endsWith(".mp4") ? "url(#vox-chroma)" : undefined,
                }}
                playsInline
                preload="auto"
              />
            ) : null,
          )}
          {images.map((item) =>
            assets[item.id]?.url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={item.id} src={assets[item.id]!.url} alt="" className="object-contain" style={mediaBox(item.layout)} />
            ) : null,
          )}
          {titles.map((item) => {
            const style = item.titleStyle ?? DEFAULT_TITLE_STYLE;
            const fontSize = `${((metrics.titleSize * (style.fontSize / TITLE_FONT_DEFAULT)) / size.height) * 100}cqh`;
            const free = typeof style.x === "number" && typeof style.y === "number";
            const vertical = style.position === "top" ? "flex-start" : style.position === "bottom" ? "flex-end" : "center";
            const horizontal = style.align === "left" ? "flex-start" : style.align === "right" ? "flex-end" : "center";
            return (
              <div
                key={item.id}
                className={`pointer-events-none absolute inset-0 ${free ? "" : "flex px-[6%] py-[8%]"}`}
                style={free ? undefined : { alignItems: vertical, justifyContent: horizontal }}
              >
                <p
                  className="max-w-[88%] font-semibold drop-shadow"
                  style={{
                    position: free ? "absolute" : "relative",
                    left: free ? `${style.x}%` : undefined,
                    top: free ? `${style.y}%` : undefined,
                    transform: free ? "translate(-50%, -50%)" : undefined,
                    fontSize,
                    color: style.color,
                    textAlign: style.align,
                    lineHeight: 1.15,
                  }}
                >
                  {item.title}
                </p>
              </div>
            );
          })}
          {signature?.signatureId && signatures[signature.signatureId] ? (
            <div className="absolute inset-0 overflow-hidden">
              <SignatureCard
                content={{
                  ...signatures[signature.signatureId]!,
                  logoUrl: assets[signature.id]?.url ?? signatures[signature.signatureId]!.logoUrl,
                }}
              />
            </div>
          ) : null}
          {caption ? (
            <p
              className="pointer-events-none absolute left-[6%] right-[6%] rounded-[0.32em] bg-black/55 px-[0.42em] py-[0.2em] text-center font-bold text-white"
              style={{
                bottom: "2.5%",
                fontSize: `${(metrics.captionSize / size.height) * 100}cqh`,
                lineHeight: 1.15,
                textShadow: "0 0 6px rgba(0,0,0,0.9), 0 4px 14px rgba(0,0,0,0.6)",
              }}
            >
              {caption}
            </p>
          ) : null}
          {duration === 0 ? <p className="absolute inset-0 grid place-items-center px-4 text-center text-xs text-muted">Ajoute un média pour prévisualiser le montage.</p> : null}
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2 px-3 pb-2">
        <button type="button" className={`${buttonSecondary} min-h-8 px-2 text-xs`} onClick={() => { onPlayhead(0); onPlaying(false); }} aria-label="Retour au début">
          <SkipBack className="size-3.5" aria-hidden />
        </button>
        <button type="button" className={`${buttonSecondary} min-h-8 px-2 text-xs`} onClick={() => void togglePlay()} disabled={duration <= 0}>
          {playing ? <Pause className="size-3.5" aria-hidden /> : <Play className="size-3.5" aria-hidden />}
          {playing ? "Pause" : "Lecture"}
        </button>
        <p className="text-[11px] text-muted tabular-nums">
          {clock(playhead)} / {clock(duration)}
        </p>
      </div>
      {playError ? <p className="shrink-0 px-3 pb-2 text-[11px] text-danger">{playError}</p> : null}
      {assetErrors.length ? <p className="shrink-0 px-3 pb-2 text-[11px] text-danger">{assetErrors[0]}</p> : null}
      {rawAvatar ? (
        <p className="shrink-0 px-3 pb-2 text-[11px] text-quiet">
          Aperçu : détourage approximatif. L&apos;export utilise le même filtre FFmpeg que les Shorts.
        </p>
      ) : null}
      {cutoutNote ? <p className="shrink-0 px-3 pb-2 text-[11px] text-quiet">{cutoutNote}</p> : null}
      {audios.map((item) =>
        assets[item.id]?.url ? (
          <audio
            key={item.id}
            ref={(node) => {
              audioRefs.current[item.id] = node;
            }}
            src={assets[item.id]!.url}
            preload="auto"
            className="sr-only"
            onError={() => setPlayError("Le fichier audio n'a pas pu être chargé (réseau ou codec).")}
          />
        ) : null,
      )}
      {playLegacyBed ? (
        <audio
          ref={(node) => {
            audioRefs.current.soundtrack = node;
          }}
          src={soundtrackUrl}
          preload="auto"
          className="sr-only"
          onError={() => setPlayError("La musique globale n'a pas pu être chargée.")}
        />
      ) : null}
    </section>
  );
}
