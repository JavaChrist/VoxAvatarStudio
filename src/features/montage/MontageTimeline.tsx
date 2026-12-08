"use client";

import { useMemo, useRef, type PointerEvent } from "react";
import { Copy, Maximize2, Minus, Plus, Scissors, Type, Undo2, Redo2 } from "lucide-react";
import type { TimelineItem, TrackId } from "@/features/projects/timeline";
import { TRACK_GUIDE, derivedCaptions, itemsOnTrack } from "@/features/montage/edit";
import { clipTone, clock } from "@/features/montage/time";
import { buttonSecondary } from "@/ui/buttons";

export function MontageTimeline({
  items,
  duration,
  playhead,
  selectedId,
  pixelsPerSecond,
  captionsOn,
  soundtrackLabel,
  labels,
  canUndo,
  canRedo,
  onPlayhead,
  onSelect,
  onMove,
  onResize,
  onGestureEnd,
  onDropLibrary,
  onAddTitle,
  onDuplicate,
  onSplit,
  onUndo,
  onRedo,
  onZoom,
  onFit,
}: {
  items: TimelineItem[];
  duration: number;
  playhead: number;
  selectedId: string | null;
  pixelsPerSecond: number;
  captionsOn: boolean;
  soundtrackLabel: string | null;
  labels: Record<string, string>;
  canUndo: boolean;
  canRedo: boolean;
  onPlayhead: (seconds: number) => void;
  onSelect: (id: string, start: number) => void;
  onMove: (id: string, start: number) => void;
  onResize: (id: string, start: number, durationSeconds: number) => void;
  onGestureEnd: () => void;
  onDropLibrary: (libraryId: string, track: TrackId, start: number) => void;
  onAddTitle: () => void;
  onDuplicate: () => void;
  onSplit: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onZoom: (next: number) => void;
  onFit: () => void;
}) {
  const span = Math.max(duration, 4);
  const width = Math.max(span * pixelsPerSecond, 240);
  const captions = captionsOn ? derivedCaptions(items) : [];
  const ticks = useMemo(() => {
    const step = pixelsPerSecond >= 72 ? 1 : pixelsPerSecond >= 36 ? 2 : 5;
    return Array.from({ length: Math.ceil(span / step) + 1 }, (_, index) => index * step);
  }, [span, pixelsPerSecond]);

  return (
    <section className="flex h-full min-h-0 flex-col border-t border-line bg-surface">
      <div className="flex shrink-0 flex-wrap items-center gap-2 px-3 py-1">
        <p className="mr-auto text-[11px] font-medium text-muted">2. Assembler · {clock(playhead)} / {clock(duration)}</p>
        <button type="button" className={`${buttonSecondary} min-h-7 px-2 text-xs`} onClick={onUndo} disabled={!canUndo}>
          <Undo2 className="size-3.5" aria-hidden />
          Annuler
        </button>
        <button type="button" className={`${buttonSecondary} min-h-7 px-2 text-xs`} onClick={onRedo} disabled={!canRedo}>
          <Redo2 className="size-3.5" aria-hidden />
          Rétablir
        </button>
        <button type="button" className={`${buttonSecondary} min-h-7 px-2 text-xs`} onClick={onAddTitle}>
          <Type className="size-3.5" aria-hidden />
          Titre
        </button>
        <button type="button" className={`${buttonSecondary} min-h-7 px-2 text-xs`} disabled={!selectedId} onClick={onDuplicate}>
          <Copy className="size-3.5" aria-hidden />
          Dupliquer
        </button>
        <button type="button" className={`${buttonSecondary} min-h-7 px-2 text-xs`} disabled={!selectedId} onClick={onSplit}>
          <Scissors className="size-3.5" aria-hidden />
          Découper
        </button>
        <button type="button" className={`${buttonSecondary} min-h-7 px-2 text-xs`} onClick={() => onZoom(Math.max(16, pixelsPerSecond / 1.5))} aria-label="Dézoomer">
          <Minus className="size-3.5" aria-hidden />
        </button>
        <button type="button" className={`${buttonSecondary} min-h-7 px-2 text-xs`} onClick={() => onZoom(Math.min(160, pixelsPerSecond * 1.5))} aria-label="Zoomer">
          <Plus className="size-3.5" aria-hidden />
        </button>
        <button type="button" className={`${buttonSecondary} min-h-7 px-2 text-xs`} onClick={onFit}>
          <Maximize2 className="size-3.5" aria-hidden />
          Tout voir
        </button>
      </div>
      <div className="flex min-h-0 flex-1 overflow-auto">
        <div className="sticky left-0 z-10 w-36 shrink-0 bg-surface">
          <div className="h-5 border-b border-line" />
          {TRACK_GUIDE.map((track) => (
            <p key={track.id} className="flex h-7 items-center truncate px-2 text-[10px] text-quiet" title={track.hint}>
              {track.label}
            </p>
          ))}
        </div>
        <div className="min-w-0 flex-1">
          <div className="relative" style={{ width, minWidth: "100%" }}>
            <div className="relative h-5 border-b border-line">
              {ticks.map((tick) => (
                <span key={tick} className="absolute top-0 h-full border-l border-line-strong pl-1 text-[10px] text-quiet" style={{ left: tick * pixelsPerSecond }}>
                  {clock(tick).slice(0, 5)}
                </span>
              ))}
            </div>
            {TRACK_GUIDE.map((track) => {
              const rows = track.id === "captions" ? captions : itemsOnTrack(items, track.id);
              return (
                <TrackLane
                  key={track.id}
                  track={track}
                  items={rows}
                  labels={labels}
                  empty={rows.length === 0}
                  pixelsPerSecond={pixelsPerSecond}
                  selectedId={selectedId}
                  interactive={track.id !== "captions"}
                  onSelect={onSelect}
                  onMove={onMove}
                  onResize={onResize}
                  onGestureEnd={onGestureEnd}
                  onDropLibrary={onDropLibrary}
                />
              );
            })}
            <p className="px-1 py-0.5 text-[10px] text-quiet">
              {soundtrackLabel ? `Musique globale : ${soundtrackLabel}` : "Musique globale : aucune"}
              {" · "}
              Sous-titres : {captionsOn ? "activés" : "désactivés"}
            </p>
            <div className="pointer-events-none absolute top-0 bottom-6 w-px bg-accent" style={{ left: playhead * pixelsPerSecond }} aria-hidden />
            <input
              type="range"
              min={0}
              max={Math.max(span, 0.01)}
              step={1 / 30}
              value={Math.min(playhead, span)}
              aria-label="Tête de lecture"
              className="mt-0.5 w-full"
              onChange={(event) => onPlayhead(Number(event.target.value))}
            />
          </div>
        </div>
      </div>
    </section>
  );
}

function TrackLane({
  track,
  items,
  labels,
  empty,
  pixelsPerSecond,
  selectedId,
  interactive,
  onSelect,
  onMove,
  onResize,
  onGestureEnd,
  onDropLibrary,
}: {
  track: { id: TrackId; label: string; hint: string };
  items: TimelineItem[];
  labels: Record<string, string>;
  empty: boolean;
  pixelsPerSecond: number;
  selectedId: string | null;
  interactive: boolean;
  onSelect: (id: string, start: number) => void;
  onMove: (id: string, start: number) => void;
  onResize: (id: string, start: number, durationSeconds: number) => void;
  onGestureEnd: () => void;
  onDropLibrary: (libraryId: string, track: TrackId, start: number) => void;
}) {
  const lane = useRef<HTMLDivElement>(null);
  const secondsAt = (clientX: number) => {
    const rect = lane.current?.getBoundingClientRect();
    if (!rect) return 0;
    return Math.max(0, (clientX - rect.left) / pixelsPerSecond);
  };
  return (
    <div
      ref={lane}
      className="relative h-7 border-b border-line/60 bg-black"
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        const libraryId = event.dataTransfer.getData("text/library-id");
        if (libraryId) onDropLibrary(libraryId, track.id, secondsAt(event.clientX));
      }}
    >
      {empty ? <p className="pointer-events-none absolute inset-0 truncate px-2 text-[10px] leading-7 text-quiet">{track.hint}</p> : null}
      {items.map((item) => (
        <Block
          key={item.id}
          item={item}
          label={labels[item.id] ?? fallbackLabel(item)}
          selected={selectedId === item.id}
          pixelsPerSecond={pixelsPerSecond}
          interactive={interactive}
          onSelect={onSelect}
          onMove={onMove}
          onResize={onResize}
          onGestureEnd={onGestureEnd}
        />
      ))}
    </div>
  );
}

function fallbackLabel(item: TimelineItem): string {
  if (item.type === "title") return item.title ?? "Titre";
  if (item.type === "signature") return "Signature";
  if (item.type === "audio") return "Audio";
  if (item.type === "image") return "Image";
  if (item.type === "background") return item.solidColor ? `Couleur ${item.solidColor}` : "Fond";
  if (item.type === "music") return "Musique";
  return "Vidéo";
}

function Block({
  item,
  label,
  selected,
  pixelsPerSecond,
  interactive,
  onSelect,
  onMove,
  onResize,
  onGestureEnd,
}: {
  item: TimelineItem;
  label: string;
  selected: boolean;
  pixelsPerSecond: number;
  interactive: boolean;
  onSelect: (id: string, start: number) => void;
  onMove: (id: string, start: number) => void;
  onResize: (id: string, start: number, durationSeconds: number) => void;
  onGestureEnd: () => void;
}) {
  const onPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (!interactive) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const mode = x < 8 ? "left" : x > rect.width - 8 ? "right" : "move";
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.dataset.drag = JSON.stringify({ mode, originX: event.clientX, start: item.start, duration: item.durationSeconds });
    onSelect(item.id, item.start);
  };

  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const raw = event.currentTarget.dataset.drag;
    if (!raw) return;
    const state = JSON.parse(raw) as { mode: "move" | "left" | "right"; originX: number; start: number; duration: number };
    const delta = (event.clientX - state.originX) / pixelsPerSecond;
    if (state.mode === "move") onMove(item.id, Math.max(0, state.start + delta));
    if (state.mode === "right") onResize(item.id, state.start, Math.max(1 / 30, state.duration + delta));
    if (state.mode === "left") {
      const start = Math.max(0, state.start + delta);
      const duration = Math.max(1 / 30, state.duration - (start - state.start));
      onResize(item.id, start, duration);
    }
  };

  return (
    <button
      type="button"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(event) => {
        delete event.currentTarget.dataset.drag;
        onGestureEnd();
      }}
      onClick={() => onSelect(item.id, item.start)}
      className={`absolute top-0.5 h-6 overflow-hidden rounded text-left text-[10px] font-medium ${clipTone(item.type)} ${selected ? "ring-2 ring-ink" : ""}`}
      style={{ left: item.start * pixelsPerSecond, width: Math.max(item.durationSeconds * pixelsPerSecond, 12) }}
    >
      {interactive ? <span className="absolute inset-y-0 left-0 w-1.5 cursor-ew-resize" /> : null}
      <span className="block truncate px-2">{label}</span>
      {interactive ? <span className="absolute inset-y-0 right-0 w-1.5 cursor-ew-resize" /> : null}
    </button>
  );
}
