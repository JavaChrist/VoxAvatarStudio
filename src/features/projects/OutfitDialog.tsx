"use client";

import { useEffect, useId, useRef, useState, type MouseEvent } from "react";
import Image from "next/image";
import { Check, LoaderCircle, X } from "lucide-react";
import {
  CHARACTERS,
  GUEST_CHARACTERS,
  HOST_CHARACTERS,
  OUTFITS,
  POSES,
  POSE_LABELS,
  appearanceCharacter,
  characterLabel,
  sameAppearance,
  type Appearance,
  type CharacterId,
  type Pose,
} from "@/features/projects/appearance";

interface Props {
  /** Personnage, tenue et pose du projet ; null : rien de choisi. */
  current: Appearance | null;
  /** Choix en cours d'enregistrement. */
  saving: Appearance | null;
  /** Répond vrai quand le choix est pris en compte : la fenêtre se ferme. */
  onPick: (appearance: Appearance) => Promise<boolean>;
  onClose: () => void;
  /** Titre de la fenetre. */
  title?: string;
  /** Personnage deja pris par l'autre role du duo : il n'est pas propose. */
  exclude?: CharacterId;
}

const segment =
  "min-h-9 cursor-pointer rounded-md px-4 text-sm tabular-nums transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50";

/** Fenêtre de choix : le personnage, puis une pose à la fois, avec seulement ses tenues qui existent dans cette pose. */
export function OutfitDialog({ current, saving, onPick, onClose, title = "Choisir le personnage et sa tenue", exclude }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const characters = CHARACTERS.filter((option) => option !== exclude);
  const [character, setCharacter] = useState<CharacterId>(current ? appearanceCharacter(current) : (characters[0] ?? "chris"));
  const [pose, setPose] = useState<Pose>(current?.pose ?? "standing");
  const titleId = useId();
  const outfits = OUTFITS.filter((outfit) => outfit.character === character);
  const countIn = (option: Pose) => outfits.filter((outfit) => outfit.poses[option]).length;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || dialog.open) return;
    dialog.showModal();
    // La tenue actuelle est mise en vue ; sans elle, le choix de la pose.
    (dialog.querySelector<HTMLElement>('[aria-pressed="true"]') ?? dialog.querySelector<HTMLElement>('[aria-checked="true"]'))?.focus();
  }, []);

  // Tout passe par close() : le navigateur rend alors le focus à la carte.
  const close = () => dialogRef.current?.close();

  const handleBackdropClick = (event: MouseEvent<HTMLDialogElement>) => {
    if (event.target === dialogRef.current) close();
  };

  const chooseCharacter = (next: CharacterId) => {
    setCharacter(next);
    // Un personnage sans tenue assise revient debout, plutôt que d'ouvrir une liste vide.
    if (!OUTFITS.some((outfit) => outfit.character === next && outfit.poses[pose])) setPose("standing");
  };

  const pick = async (outfit: string) => {
    if (saving) return;
    if (await onPick({ outfit, pose })) close();
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={handleBackdropClick}
      className="modal m-auto w-[calc(100%-2rem)] max-w-2xl overflow-hidden rounded-xl border border-line bg-surface p-0 text-ink"
    >
      {/* Hauteur fixe : la fenêtre ne bouge pas quand le nombre de tenues change avec la pose. */}
      <div className="flex h-[85dvh] max-h-[40rem] flex-col">
        <div className="flex flex-col gap-3 border-b border-line p-4">
          <div className="flex items-center justify-between gap-3">
            <h2 id={titleId} className="text-lg font-medium tracking-tight">
              {title}
            </h2>
            <button
              type="button"
              onClick={close}
              aria-label="Fermer"
              className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <X className="size-5" aria-hidden />
            </button>
          </div>
          <div className="flex flex-wrap gap-3">
            {characters.length > 1 && (
              <>
                {HOST_CHARACTERS.some((option) => option !== exclude) && (
                <div role="radiogroup" aria-label="Personnage" className="inline-flex flex-wrap rounded-lg border border-line p-0.5">
                  {HOST_CHARACTERS.filter((option) => option !== exclude).map((option) => (
                    <button
                      key={option}
                      type="button"
                      role="radio"
                      aria-checked={character === option}
                      onClick={() => chooseCharacter(option)}
                      className={`${segment} ${character === option ? "bg-hover text-ink" : "text-muted hover:text-ink"}`}
                    >
                      {characterLabel(option)}
                    </button>
                  ))}
                </div>
                )}
                {GUEST_CHARACTERS.some((option) => option !== exclude) && (
                  <div role="radiogroup" aria-label="Invités" className="inline-flex flex-wrap rounded-lg border border-line p-0.5">
                    {GUEST_CHARACTERS.filter((option) => option !== exclude).map((option) => (
                      <button
                        key={option}
                        type="button"
                        role="radio"
                        aria-checked={character === option}
                        onClick={() => chooseCharacter(option)}
                        className={`${segment} ${character === option ? "bg-hover text-ink" : "text-muted hover:text-ink"}`}
                      >
                        {characterLabel(option)}
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
            <div role="radiogroup" aria-label={`Pose de ${characterLabel(character)}`} className="inline-flex rounded-lg border border-line p-0.5">
              {POSES.map((option) => (
                <button
                  key={option}
                  type="button"
                  role="radio"
                  aria-checked={pose === option}
                  disabled={countIn(option) === 0}
                  onClick={() => setPose(option)}
                  className={`${segment} ${pose === option ? "bg-hover text-ink" : "text-muted hover:text-ink"}`}
                >
                  {POSE_LABELS[option]} ({countIn(option)})
                </button>
              ))}
            </div>
          </div>
        </div>

        <ul className="grid min-h-0 flex-1 auto-rows-max grid-cols-2 gap-3 overflow-y-auto overscroll-contain p-4 sm:grid-cols-3">
          {outfits.map((outfit) => {
            const spec = outfit.poses[pose];
            if (!spec) return null;
            const choice: Appearance = { outfit: outfit.id, pose };
            const selected = current !== null && sameAppearance(choice, current);
            return (
              <li key={`${outfit.id}-${pose}`}>
                <button
                  type="button"
                  onClick={() => pick(outfit.id)}
                  aria-pressed={selected}
                  aria-disabled={saving !== null}
                  className={`flex size-full cursor-pointer flex-col overflow-hidden rounded-lg border text-left transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                    selected ? "border-accent" : "border-line hover:border-line-strong"
                  }`}
                >
                  <span className="relative block h-40 bg-hover">
                    <Image src={spec.thumbnail} alt="" fill sizes="200px" className="object-contain object-bottom" />
                    {selected && (
                      <span className="absolute top-2 right-2 inline-flex size-6 items-center justify-center rounded-full bg-accent text-black">
                        <Check className="size-3.5" aria-hidden />
                      </span>
                    )}
                    {saving && sameAppearance(saving, choice) && (
                      <span className="absolute inset-0 flex items-center justify-center bg-black/50">
                        <LoaderCircle className="size-5 animate-spin text-ink" aria-hidden />
                      </span>
                    )}
                  </span>
                  <span className="px-3 py-2 text-sm text-ink">{outfit.name}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </dialog>
  );
}
