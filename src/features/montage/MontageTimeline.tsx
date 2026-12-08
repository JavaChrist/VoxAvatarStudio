"use client";

import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { Copy, Maximize2, Minus, Plus, Scissors, Trash2, Type, Undo2, Redo2 } from "lucide-react";
import type { TimelineItem, TrackId } from "@/features/projects/timeline";
import { TRACK_GUIDE, derivedCaptions, itemsOnTrack } from "@/features/montage/edit";
import { playheadX } from "@/features/montage/playback";
import { clipTone, clock } from "@/features/montage/time";
import { buttonSecondary } from "@/ui/buttons";

const LABEL_W = 144;

export function MontageTimeline({
  items,
  duration,
  playhead,
  selectedId,
  pixelsPerSecond,
  captionsOn,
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
  onTitleText,
  onDuplicate,
  onSplit,
  onRemove,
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
  onTitleText: (id: string, title: string) => void;
  onDuplicate: () => void;
  onSplit: () => void;
  onRemove: (id: string) => void;
  onUndo: () => void;
  onRedo: () => void;
  onZoom: (next: number) => void;
  onFit: () => void;
}) {
  const span = Math.max(duration, 4);
  const width = Math.max(span * pixelsPerSecond, 1);
  const x = playheadX(playhead, pixelsPerSecond);
  const captionRows = derivedCaptions(items);
  const captions = captionsOn ? captionRows : [];
  const ticks = useMemo(() => {
    const step = pixelsPerSecond >= 72 ? 1 : pixelsPerSecond >= 36 ? 2 : 5;
    return Array.from({ length: Math.ceil(span / step) + 1 }, (_, index) => index * step);
  }, [span, pixelsPerSecond]);
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const axis = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const close = () => setMenu(null);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, []);

  const seekAt = (clientX: number) => {
    const rect = axis.current?.getBoundingClientRect();
    if (!rect) return;
    onPlayhead(Math.max(0, Math.min(span, (clientX - rect.left) / pixelsPerSecond)));
  };

  return (
    <section className="flex flex-col border-t border-line bg-surface">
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
        <button type="button" className={`${buttonSecondary} min-h-7 px-2 text-xs`} disabled={!selectedId} onClick={() => selectedId && onRemove(selectedId)} aria-label="Retirer l'élément">
          <Trash2 className="size-3.5" aria-hidden />
          Retirer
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
      <div className="flex overflow-x-auto overflow-y-hidden">
        <div className="sticky left-0 z-10 shrink-0 bg-surface" style={{ width: LABEL_W }}>
          <div className="h-5 border-b border-line" />
          {TRACK_GUIDE.map((track) => (
            <p key={track.id} className="flex h-7 items-center truncate px-2 text-[10px] text-quiet" title={track.hint}>
              {track.label}
            </p>
          ))}
        </div>
        <div className="relative min-w-0 flex-1">
          <div ref={axis} className="relative" style={{ width }}>
            <div
              className="relative h-5 cursor-ew-resize border-b border-line"
              onPointerDown={(event) => {
                (event.target as HTMLElement).setPointerCapture?.(event.pointerId);
                seekAt(event.clientX);
              }}
              onPointerMove={(event) => {
                if (event.buttons !== 1) return;
                seekAt(event.clientX);
              }}
            >
              {ticks.map((tick) => (
                <span
                  key={tick}
                  className="absolute top-0 h-full border-l border-line-strong pl-1 text-[10px] text-quiet"
                  style={{ left: playheadX(tick, pixelsPerSecond) }}
                >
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
                  onTitleText={onTitleText}
                  onMove={onMove}
                  onResize={onResize}
                  onGestureEnd={onGestureEnd}
                  onDropLibrary={onDropLibrary}
                  onContext={(id, clientX, clientY) => {
                    setMenu({ id, x: clientX, y: clientY });
                    const row = items.find((item) => item.id === id);
                    if (row) onSelect(id, row.start);
                  }}
                />
              );
            })}
            <p className="px-1 py-0.5 text-[10px] text-quiet">
              Sous-titres : {captionRows.length === 0 ? "aucun modifiable" : captionsOn ? "activés" : "masqués"}
            </p>
            <div className="pointer-events-none absolute top-0 bottom-6 w-px bg-accent" style={{ left: x }} aria-hidden />
            <button
              type="button"
              aria-label="Tête de lecture"
              className="absolute top-0 z-20 h-5 w-3 -translate-x-1/2 cursor-ew-resize rounded-sm bg-accent"
              style={{ left: x }}
              onPointerDown={(event) => {
                event.preventDefault();
                event.currentTarget.setPointerCapture(event.pointerId);
                seekAt(event.clientX);
              }}
              onPointerMove={(event) => {
                if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
                seekAt(event.clientX);
              }}
            />
          </div>
        </div>
      </div>
      {menu ? (
        <div
          className="fixed z-50 min-w-40 rounded-lg border border-line bg-surface py-1 shadow-lg"
          style={{ left: menu.x, top: menu.y }}
          onClick={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs hover:bg-hover"
            onClick={() => {
              onSelect(menu.id, items.find((item) => item.id === menu.id)?.start ?? 0);
              onDuplicate();
              setMenu(null);
            }}
          >
            Dupliquer
          </button>
          <button
            type="button"
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs hover:bg-hover"
            onClick={() => {
              onSelect(menu.id, items.find((item) => item.id === menu.id)?.start ?? 0);
              onSplit();
              setMenu(null);
            }}
          >
            Découper
          </button>
          <button
            type="button"
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-danger hover:bg-hover"
            onClick={() => {
              onSelect(menu.id, items.find((item) => item.id === menu.id)?.start ?? 0);
              onRemove(menu.id);
              setMenu(null);
            }}
          >
            Retirer du montage
          </button>
        </div>
      ) : null}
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
  onTitleText,
  onMove,
  onResize,
  onGestureEnd,
  onDropLibrary,
  onContext,
}: {
  track: { id: TrackId; label: string; hint: string };
  items: TimelineItem[];
  labels: Record<string, string>;
  empty: boolean;
  pixelsPerSecond: number;
  selectedId: string | null;
  interactive: boolean;
  onSelect: (id: string, start: number) => void;
  onTitleText: (id: string, title: string) => void;
  onMove: (id: string, start: number) => void;
  onResize: (id: string, start: number, durationSeconds: number) => void;
  onGestureEnd: () => void;
  onDropLibrary: (libraryId: string, track: TrackId, start: number) => void;
  onContext: (id: string, x: number, y: number) => void;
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
          onTitleText={onTitleText}
          onMove={onMove}
          onResize={onResize}
          onGestureEnd={onGestureEnd}
          onContext={onContext}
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
  onTitleText,
  onMove,
  onResize,
  onGestureEnd,
  onContext,
}: {
  item: TimelineItem;
  label: string;
  selected: boolean;
  pixelsPerSecond: number;
  interactive: boolean;
  onSelect: (id: string, start: number) => void;
  onTitleText: (id: string, title: string) => void;
  onMove: (id: string, start: number) => void;
  onResize: (id: string, start: number, durationSeconds: number) => void;
  onGestureEnd: () => void;
  onContext: (id: string, x: number, y: number) => void;
}) {
  const [editing, setEditing] = useState(false);

  const onPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (!interactive || editing) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const localX = event.clientX - rect.left;
    const mode = localX < 8 ? "left" : localX > rect.width - 8 ? "right" : "move";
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
      onDoubleClick={(event) => {
        if (item.type !== "title") return;
        event.preventDefault();
        event.stopPropagation();
        onSelect(item.id, item.start);
        setEditing(true);
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        onContext(item.id, event.clientX, event.clientY);
      }}
      className={`absolute top-0.5 h-6 overflow-hidden rounded text-left text-[10px] font-medium ${clipTone(item.type)} ${selected ? "ring-2 ring-ink" : ""}`}
      style={{ left: playheadX(item.start, pixelsPerSecond), width: Math.max(item.durationSeconds * pixelsPerSecond, 12) }}
    >
      {interactive && !editing ? <span className="absolute inset-y-0 left-0 w-1.5 cursor-ew-resize" /> : null}
      {editing && item.type === "title" ? (
        <input
          autoFocus
          value={item.title ?? ""}
          maxLength={200}
          aria-label="Texte du titre"
          className="h-full w-full bg-transparent px-1 text-[10px] text-ink outline-none"
          onClick={(event) => event.stopPropagation()}
          onPointerDown={(event) => event.stopPropagation()}
          onChange={(event) => {
            const title = event.target.value.slice(0, 200);
            if (!title.trim()) return;
            onTitleText(item.id, title);
          }}
          onBlur={() => setEditing(false)}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === "Escape") {
              event.preventDefault();
              setEditing(false);
            }
          }}
        />
      ) : (
        <span className="block truncate px-2">{label}</span>
      )}
      {interactive && !editing ? <span className="absolute inset-y-0 right-0 w-1.5 cursor-ew-resize" /> : null}
    </button>
  );
}
