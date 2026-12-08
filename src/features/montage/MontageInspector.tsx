"use client";

import type { MediaLibraryItem } from "@/features/projects/media";
import {
  BACKGROUND_TRANSITIONS,
  DEFAULT_TITLE_STYLE,
  TIMELINE_FPS,
  TITLE_FONT_MAX,
  TITLE_FONT_MIN,
  type TimelineItem,
  type TitleAlign,
  type TitlePosition,
} from "@/features/projects/timeline";
import { snapStart, type MontageDraft } from "@/features/montage/edit";
import { mediaTitle } from "@/features/montage/library-groups";
import { clock, displaySeconds } from "@/features/montage/time";
import { buttonSecondary } from "@/ui/buttons";
import { inputClass } from "@/ui/fields";
import { Select } from "@/ui/Select";

export function MontageInspector({
  draft,
  selected,
  captionsOn,
  editableCaptions,
  bakedCaptions,
  items,
  waveformUrl,
  onDraft,
  onItem,
  onRemove,
}: {
  draft: MontageDraft;
  selected: TimelineItem | null;
  captionsOn: boolean;
  editableCaptions: boolean;
  bakedCaptions: boolean;
  items: MediaLibraryItem[];
  waveformUrl?: string;
  onDraft: (draft: MontageDraft) => void;
  onItem: (item: TimelineItem) => void;
  onRemove: () => void;
}) {
  const name = selected ? itemDisplayName(selected, items) : null;

  return (
    <aside className="flex flex-col border-line bg-black lg:border-l">
      <div className="border-b border-line p-3">
        <p className="text-[11px] font-medium tracking-wide text-muted uppercase">3. Personnaliser</p>
        <label className="mt-2 flex items-center justify-between gap-2 text-xs">
          <span>Sous-titres modifiables</span>
          <button
            type="button"
            role="switch"
            aria-checked={captionsOn}
            disabled={!editableCaptions}
            className={`relative h-6 w-11 rounded-full ${!editableCaptions ? "cursor-not-allowed opacity-40" : captionsOn ? "bg-accent" : "bg-hover"}`}
            onClick={() => {
              if (!editableCaptions) return;
              onDraft({ ...draft, showCaptions: !captionsOn });
            }}
          >
            <span className={`absolute top-0.5 size-5 rounded-full bg-white transition ${captionsOn && editableCaptions ? "left-5" : "left-0.5"}`} />
            <span className="sr-only">{editableCaptions ? (captionsOn ? "Activés" : "Désactivés") : "Indisponibles"}</span>
          </button>
        </label>
        {editableCaptions ? (
          <p className="mt-1 text-[11px] text-quiet">{captionsOn ? "Activés" : "Masqués"}. Les répliques et l&apos;alignement vocal restent enregistrés.</p>
        ) : (
          <p className="mt-1 text-[11px] text-quiet">
            Aucun sous-titre modifiable n&apos;est posé (répliques ou alignement vocal d&apos;une voix). Un import SRT/VTT est prévu plus tard.
          </p>
        )}
        {bakedCaptions ? (
          <p className="mt-2 text-[11px] text-quiet">Les sous-titres incrustés dans une vidéo rendue restent dans l&apos;image. Ce bouton ne peut pas les retirer.</p>
        ) : null}
        <p className="mt-3 text-[11px] text-quiet">La musique se règle sur le bloc de la piste Musiques (début, fin, extrait, volume).</p>
      </div>
      <div className="p-3">
        <p className="text-[11px] font-medium tracking-wide text-muted uppercase">Sélection</p>
        {selected ? (
          <ItemFields item={selected} name={name ?? "Élément"} waveformUrl={waveformUrl} onItem={onItem} onRemove={onRemove} />
        ) : (
          <p className="mt-2 text-xs text-muted">Sélectionne un bloc, ou dépose un média sur une piste.</p>
        )}
      </div>
    </aside>
  );
}

function itemDisplayName(item: TimelineItem, items: MediaLibraryItem[]): string {
  if (item.type === "title") return item.title?.trim() || "Titre";
  if (item.type === "signature") return items.find((row) => row.signatureId === item.signatureId)?.label ?? "Signature";
  if (item.solidColor) return `Couleur ${item.solidColor}`;
  if (item.backgroundId) return items.find((row) => row.id === `background:${item.backgroundId}`)?.label ?? "Fond";
  if (item.media) {
    const match = items.find((row) => row.media?.storagePath === item.media?.storagePath && row.media?.projectId === item.media?.projectId);
    if (match) return mediaTitle(match);
  }
  if (item.type === "audio") return "Démo audio";
  if (item.type === "image") return "Image";
  if (item.type === "music") return "Musique";
  return "Vidéo";
}

function SecondsField({
  label,
  value,
  onCommit,
}: {
  label: string;
  value: number;
  onCommit: (seconds: number) => void;
}) {
  return (
    <label className="text-[11px] text-muted">
      {label}
      <input
        type="text"
        inputMode="decimal"
        value={displaySeconds(value)}
        className={`${inputClass} mt-1`}
        onChange={(event) => {
          const next = Number(event.target.value.replace(",", "."));
          if (!Number.isFinite(next)) return;
          onCommit(next);
        }}
      />
    </label>
  );
}

function TitleFields({ item, onItem }: { item: TimelineItem; onItem: (item: TimelineItem) => void }) {
  const style = item.titleStyle ?? DEFAULT_TITLE_STYLE;
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-accent/40 bg-hover/40 p-2">
      <p className="text-xs font-medium text-ink">Propriétés du titre</p>
      <p className="text-[11px] text-quiet">Sélectionne le bloc, ou double-clique-le pour modifier le texte.</p>
      <label className="text-[11px] text-muted">
        Texte
        <input
          id="montage-title-text"
          value={item.title ?? ""}
          maxLength={200}
          className={`${inputClass} mt-1`}
          onChange={(event) => {
            const title = event.target.value.slice(0, 200);
            if (!title.trim()) return;
            onItem({ ...item, title });
          }}
        />
      </label>
      <label className="text-[11px] text-muted">
        Taille {style.fontSize} px
        <input
          type="range"
          min={TITLE_FONT_MIN}
          max={TITLE_FONT_MAX}
          value={style.fontSize}
          className="mt-1 w-full"
          onChange={(event) => onItem({ ...item, titleStyle: { ...style, fontSize: Number(event.target.value) } })}
        />
      </label>
      <label className="text-[11px] text-muted">
        Couleur
        <input
          type="color"
          value={style.color}
          className="mt-1 h-9 w-full"
          onChange={(event) => onItem({ ...item, titleStyle: { ...style, color: event.target.value } })}
        />
      </label>
      <div className="text-[11px] text-muted">
        <p>Alignement</p>
        <Select
          className="mt-1"
          aria-label="Alignement du titre"
          value={style.align}
          onChange={(event) => onItem({ ...item, titleStyle: { ...style, align: event.target.value as TitleAlign } })}
        >
          <option value="left">Gauche</option>
          <option value="center">Centre</option>
          <option value="right">Droite</option>
        </Select>
      </div>
      <div className="text-[11px] text-muted">
        <p>Position</p>
        <Select
          className="mt-1"
          aria-label="Position du titre"
          value={style.position}
          onChange={(event) => onItem({ ...item, titleStyle: { ...style, position: event.target.value as TitlePosition } })}
        >
          <option value="top">Haut</option>
          <option value="center">Milieu</option>
          <option value="bottom">Bas</option>
        </Select>
      </div>
    </div>
  );
}

function ItemFields({
  item,
  name,
  waveformUrl,
  onItem,
  onRemove,
}: {
  item: TimelineItem;
  name: string;
  waveformUrl?: string;
  onItem: (item: TimelineItem) => void;
  onRemove: () => void;
}) {
  return (
    <div className="mt-2 flex flex-col gap-2">
      <p className="text-sm font-medium">{name}</p>
      <p className="text-[11px] text-quiet">
        Début {clock(item.start)} · durée {clock(item.durationSeconds)}
      </p>
      <SecondsField label="Position (s)" value={item.start} onCommit={(start) => onItem({ ...item, start: snapStart(Math.max(0, start)) })} />
      <SecondsField
        label="Durée (s)"
        value={item.durationSeconds}
        onCommit={(durationSeconds) => {
          const next = { ...item, durationSeconds: Math.max(1 / TIMELINE_FPS, durationSeconds) };
          if (item.trim) next.trim = { start: item.trim.start, end: item.trim.start + next.durationSeconds };
          onItem(next);
        }}
      />
      {item.type === "video" || item.type === "audio" || item.type === "music" ? (
        <div className="grid grid-cols-2 gap-2">
          <SecondsField
            label="Début de l'extrait"
            value={item.trim?.start ?? 0}
            onCommit={(start) => {
              onItem({ ...item, trim: { start: Math.max(0, start), end: Math.max(0, start) + item.durationSeconds }, durationSeconds: item.durationSeconds });
            }}
          />
          <SecondsField
            label="Fin de l'extrait"
            value={item.trim?.end ?? item.durationSeconds}
            onCommit={(end) => {
              const start = item.trim?.start ?? 0;
              onItem({ ...item, durationSeconds: Math.max(1 / TIMELINE_FPS, end - start), trim: { start, end } });
            }}
          />
        </div>
      ) : null}
      {item.type === "audio" || item.type === "music" || item.type === "video" ? (
        <label className="text-[11px] text-muted">
          Volume {item.volume} %
          <input type="range" min={0} max={100} value={item.volume} className="mt-1 w-full" onChange={(event) => onItem({ ...item, volume: Number(event.target.value) })} />
        </label>
      ) : null}
      {item.type === "audio" ? <Waveform url={waveformUrl} /> : null}
      {item.type === "title" ? <TitleFields item={item} onItem={onItem} /> : null}
      {item.type === "signature" ? (
        <p className="text-[11px] text-quiet">La carte enregistrée (logo, textes, couleurs) s&apos;affiche dans l&apos;aperçu pendant ce bloc.</p>
      ) : null}
      {item.type === "background" ? <BackgroundFields item={item} onItem={onItem} /> : null}
      {item.type === "audio" ? <AudioFields item={item} onItem={onItem} /> : null}
      {item.type === "video" ? (
        <p className="text-[11px] text-quiet">Une vidéo transparente peut traverser plusieurs fonds. On ne retire pas le décor d&apos;une vidéo opaque.</p>
      ) : null}
      <button type="button" className={buttonSecondary} onClick={onRemove}>
        Retirer de la Timeline
      </button>
    </div>
  );
}

function BackgroundFields({ item, onItem }: { item: TimelineItem; onItem: (item: TimelineItem) => void }) {
  return (
    <>
      <label className="text-[11px] text-muted">
        Couleur unie
        <input
          type="color"
          value={item.solidColor ?? "#1a1a1a"}
          className="mt-1 h-9 w-full"
          onChange={(event) => onItem({ ...item, solidColor: event.target.value, backgroundId: undefined })}
        />
      </label>
      <div className="text-[11px] text-muted">
        <p>Transition</p>
        <Select
          className="mt-1"
          aria-label="Transition"
          value={item.transition?.type ?? "cut"}
          onChange={(event) => {
            const type = event.target.value as (typeof BACKGROUND_TRANSITIONS)[number];
            onItem({ ...item, transition: type === "fade" ? { type: "fade", durationSeconds: 0.3 } : { type: "cut" } });
          }}
        >
          <option value="cut">Directe</option>
          <option value="fade">Fondu</option>
        </Select>
      </div>
      {item.transition?.type === "fade" ? (
        <SecondsField
          label="Durée du fondu (s)"
          value={item.transition.durationSeconds ?? 0.3}
          onCommit={(durationSeconds) => onItem({ ...item, transition: { type: "fade", durationSeconds: Math.max(1 / TIMELINE_FPS, durationSeconds) } })}
        />
      ) : null}
      <p className="text-[11px] text-quiet">Les intervalles sans fond restent vides. Ce fond ne découpe pas la vidéo.</p>
    </>
  );
}

function AudioFields({ item, onItem }: { item: TimelineItem; onItem: (item: TimelineItem) => void }) {
  const speakers = item.speakers ?? [];
  const cues = item.cues ?? [];
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-line p-2">
      <p className="text-xs font-medium">Démonstration audio</p>
      {speakers.map((speaker) => (
        <div key={speaker.id} className="grid grid-cols-[1fr_auto] gap-2">
          <input
            value={speaker.name}
            maxLength={40}
            className={inputClass}
            aria-label="Nom de l'interlocuteur"
            onChange={(event) => onItem({ ...item, speakers: speakers.map((row) => (row.id === speaker.id ? { ...row, name: event.target.value } : row)) })}
          />
          <input
            type="color"
            value={speaker.color}
            aria-label="Couleur"
            onChange={(event) => onItem({ ...item, speakers: speakers.map((row) => (row.id === speaker.id ? { ...row, color: event.target.value } : row)) })}
          />
        </div>
      ))}
      <button
        type="button"
        className={buttonSecondary}
        onClick={() => onItem({ ...item, speakers: [...speakers, { id: `s${speakers.length + 1}`, name: "Interlocuteur", color: "#ff7a1a" }] })}
      >
        Interlocuteur
      </button>
      {cues.map((cue, index) => (
        <div key={`${cue.start}-${index}`} className="flex flex-col gap-1">
          <textarea
            value={cue.text}
            maxLength={500}
            className={`${inputClass} min-h-16 py-2`}
            aria-label="Réplique"
            onChange={(event) => onItem({ ...item, cues: cues.map((row, rowIndex) => (rowIndex === index ? { ...row, text: event.target.value } : row)) })}
          />
          <Select
            value={cue.speakerId ?? ""}
            aria-label="Locuteur"
            onChange={(event) => onItem({ ...item, cues: cues.map((row, rowIndex) => (rowIndex === index ? { ...row, speakerId: event.target.value } : row)) })}
          >
            {speakers.map((speaker) => (
              <option key={speaker.id} value={speaker.id}>
                {speaker.name}
              </option>
            ))}
          </Select>
        </div>
      ))}
      <button
        type="button"
        className={buttonSecondary}
        disabled={speakers.length === 0}
        onClick={() => onItem({ ...item, cues: [...cues, { start: 0, end: Math.min(item.durationSeconds, 1), text: "Réplique", speakerId: speakers[0]!.id }] })}
      >
        Réplique
      </button>
    </div>
  );
}

function Waveform({ url }: { url?: string }) {
  if (!url) return <p className="text-[11px] text-quiet">Forme d&apos;onde : ouvre l&apos;aperçu audio pour l&apos;afficher.</p>;
  return <WaveformCanvas url={url} />;
}

function WaveformCanvas({ url }: { url: string }) {
  return <RealWaveform url={url} />;
}

function RealWaveform({ url }: { url: string }) {
  return (
    <canvas
      className="h-12 w-full rounded bg-black"
      ref={(canvas) => {
        if (!canvas) return;
        const context = canvas.getContext("2d");
        if (!context) return;
        void (async () => {
          try {
            const AudioContextCtor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
            const audio = new AudioContextCtor();
            const buffer = await audio.decodeAudioData(await (await fetch(url)).arrayBuffer());
            const data = buffer.getChannelData(0);
            const width = canvas.width;
            const height = canvas.height;
            context.clearRect(0, 0, width, height);
            context.fillStyle = "#ff7a1a";
            const step = Math.floor(data.length / width);
            for (let x = 0; x < width; x += 1) {
              let max = 0;
              for (let i = 0; i < step; i += 1) max = Math.max(max, Math.abs(data[x * step + i] ?? 0));
              const amp = max * height;
              context.fillRect(x, (height - amp) / 2, 1, Math.max(1, amp));
            }
            await audio.close();
          } catch {
            context.clearRect(0, 0, canvas.width, canvas.height);
          }
        })();
      }}
    />
  );
}
